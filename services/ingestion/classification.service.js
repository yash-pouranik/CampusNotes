'use strict';
const fs=require('node:fs/promises');
const os=require('node:os');
const path=require('node:path');
const {randomUUID}=require('node:crypto');
const Candidate=require('../../models/discoveryCandidate');
const Cache=require('../../models/ingestionAiCache');
const ai=require('../ai');
const budget=require('./aiBudget');
const {prepareInput,VERSION}=require('./academicClassification');
const {authorizeCandidate,fail}=require('./pdfPolicy');
const {fetchPdf}=require('./securePdfFetch');
const {inspectPdf}=require('./pdfInspection');
const {rightsSnapshot}=require('./pdfValidation.service');
async function classifyValidated(candidateId,{env=process.env,runId='manual-'+new Date().toISOString().slice(0,10)}={}){
 if(env.INGESTION_AI_ENABLED!=='true'||env.INGESTION_AI_DATA_POLICY_CONFIRMED!=='true')throw fail('AI_DISABLED');
 if(!/^[a-f0-9]{64}$/.test(candidateId))throw fail('INVALID_CANDIDATE_ID');
 const token=randomUUID(),now=new Date();
 const candidate=await Candidate.findOneAndUpdate({_id:candidateId,status:'validated',rightsStatus:'verified',$or:[{'classification.state':{$in:['pending','deferred']}},{'classification.state':{$exists:false}},{'classification.state':'processing','classification.leaseUntil':{$lte:now}}]},{$set:{'classification.state':'processing','classification.token':token,'classification.leaseUntil':new Date(now.getTime()+10*60*1000)}},{new:true}).lean();
 if(!candidate)throw fail('AI_CANDIDATE_NOT_READY');
 const filter={_id:candidateId,status:'validated','classification.token':token};
 let temp;
 try{
   const policy={approvedSources:env.INGESTION_APPROVED_FETCH_SOURCES,disabledSources:env.INGESTION_DISABLED_SOURCES};
   const source=authorizeCandidate(candidate,policy);
   if(candidate.rightsReview?.aiProcessingAllowed!==true)throw fail('AI_DATA_REVIEW_REQUIRED');
   if(candidate.validation?.requiresManualTextReview)throw fail('AI_TEXT_REVIEW_REQUIRED');
   temp=await fs.mkdtemp(path.join(os.tmpdir(),'cn-ai-'));await fs.chmod(temp,0o700);
   const destination=path.join(temp,'source.pdf');
   const downloaded=await fetchPdf({url:candidate.fileUrl,source,destination});
   if(downloaded.fileHash!==candidate.validation?.fileHash||downloaded.bytes!==candidate.validation?.bytes)throw fail('AI_SOURCE_CHANGED');
   const inspected=await inspectPdf(destination);
   if(inspected.textHash!==candidate.validation?.textHash||inspected.requiresManualTextReview)throw fail('AI_TEXT_CHANGED');
   const input=prepareInput(candidate,inspected.textSample);
   const before=await Candidate.findOne(filter).lean();
   if(!before||rightsSnapshot(before)!==rightsSnapshot(candidate)||before.rightsReview?.aiProcessingAllowed!==true)throw fail('AI_RIGHTS_CHANGED');
   authorizeCandidate(before,policy);
   let result=await Cache.findOne({_id:input.cacheKey,version:VERSION,expiresAt:{$gt:new Date()}}).lean();
   const cached=Boolean(result);
   if(!result){
     result=await ai.classifyAcademicResource({input,runId,env,reserve:budget.reserveAttempt,finish:budget.finishAttempt});
     await Cache.updateOne({_id:input.cacheKey},{$set:{version:VERSION,provider:result.provider,model:result.model,classification:result.classification,expiresAt:new Date(Date.now()+30*86400000)}},{upsert:true,runValidators:true});
   }
   const current=await Candidate.findOne(filter).lean();
   if(!current||rightsSnapshot(current)!==rightsSnapshot(candidate)||current.rightsReview?.aiProcessingAllowed!==true||current.validation?.fileHash!==downloaded.fileHash)throw fail('AI_RIGHTS_CHANGED');
   authorizeCandidate(current,policy);
   const updated=await Candidate.updateOne({...filter,updatedAt:current.updatedAt},{$set:{classification:{state:'complete',version:VERSION,provider:result.provider,model:result.model,fileHash:downloaded.fileHash,classifiedAt:new Date(),data:result.classification}}},{runValidators:true});
   if(updated.modifiedCount!==1)throw fail('AI_STATE_LOST');
   return {candidateId,status:'classified',provider:result.provider,model:result.model,cached};
 }catch(e){
   const code=typeof e?.code==='string'&&/^(AI_[A-Z_]+|FETCH_TIMEOUT|DNS_TIMEOUT|PDF_TOO_LARGE|PDF_ACTIVE_OR_ENCRYPTED|PDF_ENCRYPTED|PDF_ACTIVE_CONTENT|PDF_SCAN_TIMEOUT_OR_KILLED|PDF_MALWARE_DETECTED|PDF_SCANNER_ERROR|PDF_QPDF_CHECK_FAILED|PDF_QPDF_METADATA_FAILED|PDF_TEXT_EXTRACTION_FAILED|SCANNER_UNAVAILABLE)$/.test(e.code)?e.code:'AI_CLASSIFICATION_FAILED';
   await Candidate.updateOne(filter,{$set:{'classification.state':'deferred','classification.errorCode':code},$unset:{'classification.token':1,'classification.leaseUntil':1}});
   throw fail(code);
 }finally{if(temp)await fs.rm(temp,{recursive:true,force:true});}
}
module.exports={classifyValidated};
