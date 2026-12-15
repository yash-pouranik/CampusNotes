'use strict';
const {randomBytes}=require('node:crypto');
const Execution=require('../../models/ingestionExecution');
const Attempt=require('../../models/ingestionAiAttempt');
const Audit=require('../../models/ingestionAudit');
const Quota=require('../../models/ingestionQuota');
const {discoveryQueue,processingQueue,enqueueManual,enqueueProcessing,SCHEDULER_ID}=require('../../queues/contentIngestion.queue');
const {performAction}=require('./mqControls');
function enabled(){return process.env.INGESTION_DISCOVERY_ENABLED==='true'&&process.env.INGESTION_DISCOVERY_WORKER_ENABLED==='true';}
function processingEnabled(){return process.env.INGESTION_PROCESSING_QUEUE_ENABLED==='true';}
function timeout(p,ms=5000){
 let timer;return Promise.race([p,new Promise((_,reject)=>{timer=setTimeout(()=>reject(new Error('COMMAND_TIMEOUT')),ms);})]).finally(()=>clearTimeout(timer));
}
let cached, pending;
async function summary(){
 if(cached&&Date.now()-cached.at<15000)return cached.value;
 if(!pending)pending=(async()=>{
   const month=new Date().toISOString().slice(0,7);
   const [scheduler,discoveryPaused,processingPaused,runs,quota,lastSuccess,recentIssues,recentAiIssues]=await Promise.all([
     discoveryQueue.getJobScheduler(SCHEDULER_ID),discoveryQueue.isPaused(),processingQueue.isPaused(),
     Execution.find({}).select('queue mode status startedAt finishedAt counters errorCode -_id').sort({startedAt:-1}).limit(15).maxTimeMS(2000).lean(),
     Quota.find({_id:{$in:['tavily:'+month,'zenodo:'+month]}}).select('provider used -_id').maxTimeMS(2000).lean(),
     Execution.findOne({queue:'discovery',mode:'discover',status:'completed'}).sort({finishedAt:-1}).select('finishedAt -_id').maxTimeMS(2000).lean(),
     Execution.find({$or:[{status:{$in:['partial','failed','interrupted']}},{'issues.0':{$exists:true}},{status:'running',startedAt:{$lt:new Date(Date.now()-30*60*1000)}}]}).select('queue jobName status startedAt finishedAt errorCode issues -_id').sort({updatedAt:-1}).limit(20).maxTimeMS(2000).lean(),
     Attempt.find({status:{$in:['error','invalid']}}).select('provider status errorCode createdAt updatedAt -_id').sort({updatedAt:-1}).limit(20).maxTimeMS(2000).lean()
   ]);
   const value={recentIssues,recentAiIssues,lastSuccessfulRunAt:lastSuccess?.finishedAt||null,enabled:enabled(),processingEnabled:processingEnabled(),scheduleEnabled:process.env.INGESTION_SCHEDULER_ENABLED==='true',nextAt:scheduler?.next?new Date(scheduler.next).toISOString():null,discoveryPaused,processingPaused,runs,quota:['tavily','zenodo'].map(provider=>({provider,used:quota.find(q=>q.provider===provider)?.used||0,limit:provider==='tavily'?320:80}))};
   cached={at:Date.now(),value};return value;
 })().finally(()=>{pending=null;});
 try{return await timeout(pending,2500);}catch{return null;}
}
let activeCommand;
async function control(action,actorId){
 if(activeCommand)throw new Error('COMMAND_IN_PROGRESS');
 const work=(async()=>{
   const audit=await Audit.create({actorId,action,status:'requested',expiresAt:new Date(Date.now()+90*86400000)});
   try{
     await performAction(action,{discoveryQueue,processingQueue,enqueueManual,enabled:enabled(),processingEnabled:processingEnabled(),enqueueReviewed:()=>enqueueProcessing(randomBytes(32).toString('hex')),latestFailed:()=>Execution.findOne({queue:'discovery',status:{$in:['failed','interrupted']}}).sort({startedAt:-1}).select('mode').lean()});
     await Audit.updateOne({_id:audit._id},{$set:{status:'success'}});cached=null;
   }catch(e){await Audit.updateOne({_id:audit._id},{$set:{status:'failed'}});cached=null;throw e;}
 })();
 activeCommand=work;
 work.then(()=>{activeCommand=null;},()=>{activeCommand=null;});
 // A timeout means outcome unknown, not a definitive failure. Command remains in flight.
 return timeout(work);
}
module.exports={summary,control};
