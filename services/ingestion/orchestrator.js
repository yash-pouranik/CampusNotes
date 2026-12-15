'use strict';
const {createHash}=require('node:crypto');
const Execution=require('../../models/ingestionExecution');
const Candidate=require('../../models/discoveryCandidate');
const {discover}=require('./discovery.service');
const {processBatch,MAX_PROCESSING_CANDIDATES,DEFER_MS,safeError}=require('./orchestrationCore');
const {discoveryQueue,processingQueue,enqueueProcessing}=require('../../queues/contentIngestion.queue');
function executionId(queue,jobId){return createHash('sha256').update(queue+'|'+String(jobId)).digest('hex');}
async function execute(queue,job,work){
 const id=executionId(queue,job.id);
 try{
   await Execution.create({_id:id,queue,jobId:String(job.id),runId:id,mode:job.data?.mode,...(['scheduled','manual'].includes(job.data?.trigger)?{trigger:job.data.trigger}:{}),jobName:['discover','process','fingerprint-community','approve-import'].includes(job.name)?job.name:'unknown',status:'running',startedAt:new Date(),expiresAt:new Date(Date.now()+90*86400000)});
 }catch(e){
   if(e?.code!==11000)throw e;
   // At-least-once delivery: never repeat an uncertain external request batch.
   // Durable candidate state is picked up by a later sweep.
   await Execution.updateOne({_id:id,status:'running'},{$set:{status:'interrupted',finishedAt:new Date(),errorCode:'REDELIVERED_JOB',issues:[{stage:'worker',code:'REDELIVERED_JOB',at:new Date()}]}});
   return {status:'already_recorded'};
 }
 try{
   const result=await work(id);
   const issues=(result.issues||[]).slice(0,10).map(i=>({stage:i.stage,code:i.code,at:new Date()}));
   await Execution.updateOne({_id:id,status:'running'},{$set:{status:result.status,finishedAt:new Date(),counters:result.counters||{},issues,...(issues.length?{errorCode:issues[0].code}:{})}});
   return {status:result.status,counters:result.counters||{}};
 }catch(e){
   await Execution.updateOne({_id:id,status:'running'},{$set:{status:'failed',finishedAt:new Date(),errorCode:safeError(e),issues:[{stage:job.name==='fingerprint-community'?'community_fingerprint':job.name==='approve-import'?'import_approval':queue,code:safeError(e),at:new Date()}]}});
   // No URLs, provider payloads or PDF text in Redis failedReason.
   throw new Error(safeError(e));
 }
}
async function discoveryJob(job){
 if(job.name!=='discover'||!['discover','dry-run'].includes(job.data?.mode))throw new Error('INVALID_INGESTION_JOB');
 return execute('discovery',job,async id=>{
   if(process.env.INGESTION_DISCOVERY_ENABLED!=='true'||(job.data.trigger==='scheduled'&&process.env.INGESTION_SCHEDULER_ENABLED!=='true'))return {status:'skipped'};
   const r=await discover({mode:job.data.mode});
   if(r.status==='completed'&&job.data.mode==='discover'&&process.env.INGESTION_PROCESSING_QUEUE_ENABLED==='true'&&!await discoveryQueue.isPaused())await enqueueProcessing(id);
   return {status:r.status,counters:r.counts,issues:r.issues};
 });
}
async function processingJob(job){
 if(job.name==='fingerprint-community'){
   if(!/^[a-f0-9]{24}$/.test(job.data?.noteId||''))throw new Error('INVALID_NOTE_ID');
   return execute('processing',job,async()=>{
     const {fingerprintNote}=require('./communityFingerprint.service');
     const r=await fingerprintNote(job.data.noteId);
     return {status:'completed',counters:{descriptionQueued:r.descriptionQueued?1:0,fingerprinted:r.status==='fingerprinted'?1:0,duplicates:r.status==='duplicate'?1:0}};
   });
 }
 if(job.name==='approve-import'){
   return execute('processing',job,async()=>{
     const {approveImport}=require('./importApproval.service');
     const r=await approveImport(job.data?.noteId,job.data?.token);
     return {status:r.status==='approved'?'completed':'skipped',counters:{approved:r.status==='approved'?1:0}};
   });
 }
 if(job.name!=='process'||!/^[a-f0-9]{64}$/.test(job.data?.runId||''))throw new Error('INVALID_PROCESSING_JOB');
 return execute('processing',job,async id=>{
   if(process.env.INGESTION_LOCAL_PROCESSOR_ENABLED!=='true'||process.env.INGESTION_SCANNER_ISOLATED_CONFIRMED!=='true'||process.env.INGESTION_PDF_VALIDATION_ENABLED!=='true'||process.env.INGESTION_AI_ENABLED!=='true'||process.env.INGESTION_AI_DATA_POLICY_CONFIRMED!=='true')return {status:'skipped'};
   // Only a locally configured, isolated scanner worker can execute these stages.
   const {processCandidate}=require('./pdfValidation.service');
   const {classifyValidated}=require('./classification.service');
   const {createPendingNote}=require('./pendingNote.service');
   const now=new Date();
   const eligible={rightsStatus:'verified','rightsReview.aiProcessingAllowed':true,'curriculum.subjectId':{$exists:true},'rightsReview.reviewedAt':{$gte:new Date(now-30*86400000),$lte:now},fileUrl:{$type:'string'},$and:[
     {$or:[{nextProcessingAt:{$exists:false}},{nextProcessingAt:{$lte:now}}]},
     {$or:[
       {status:{$in:['discovered','review','failed']}},
       {status:'processing',processingLeaseUntil:{$lte:now}},
       {status:'validated','validation.requiresManualTextReview':{$ne:true},$or:[
         {'classification.state':{$exists:false}},
         {'classification.state':{$in:['pending','deferred']}},
         ...(process.env.INGESTION_PENDING_NOTES_ENABLED==='true'?[{'classification.state':'complete','classification.data.lowConfidence':false}]:[]),
         {'classification.state':'processing','classification.leaseUntil':{$lte:now}}
       ]}
     ]}
   ]};
   const candidates=await Candidate.find(eligible).select('_id status classification.state').sort({discoveredAt:1,_id:1}).limit(MAX_PROCESSING_CANDIDATES).lean();
   const issues=[];
   const counts=await processBatch({candidates,onIssue:i=>issues.push(i),runId:job.data.runId,validate:processCandidate,classify:classifyValidated,createPending:process.env.INGESTION_PENDING_NOTES_ENABLED==='true'?createPendingNote:undefined,isPaused:()=>processingQueue.isPaused(),markAttempt:async c=>{
     const result=await Candidate.updateOne({_id:c._id,...eligible},{$set:{nextProcessingAt:new Date(Date.now()+DEFER_MS)}});
     return result.modifiedCount===1;
   }});
   return {status:counts.failed||counts.deferred?'partial':'completed',counters:counts,issues};
 });
}
module.exports={discoveryJob,processingJob,executionId};
