'use strict';
const MAX_PROCESSING_CANDIDATES=2;
const DEFER_MS=48*60*60*1000;
const safeError=err=>typeof err?.code==='string'&&/^[A-Z_]{3,60}$/.test(err.code)?err.code:'INGESTION_STAGE_FAILED';
async function processBatch({candidates,validate,classify,markAttempt,createPending,isPaused=async()=>false,runId}){
 const counts={considered:0,validated:0,classified:0,deferred:0,duplicates:0,failed:0};
 for(const candidate of candidates.slice(0,MAX_PROCESSING_CANDIDATES)){
   if(await isPaused())break;
   counts.considered++;
   if(!await markAttempt(candidate))continue;
   try{
     if(candidate.status!=='validated'){
       await validate(candidate._id);counts.validated++;
     }
     // A pause prevents the next stage; current operation is not forcibly aborted.
     if(await isPaused()){counts.deferred++;break;}
     if(candidate.classification?.state!=='complete'){
       await classify(candidate._id,{runId});counts.classified++;
     }
     if(createPending&&!await isPaused()){
       await createPending(candidate._id);counts.pendingCreated=(counts.pendingCreated||0)+1;
     }
   }catch(err){
     const code=safeError(err);
     if(code==='DUPLICATE_CONTENT')counts.duplicates++;
     else if(code.startsWith('AI_')||code==='CANDIDATE_NOT_READY'||code==='RIGHTS_REVIEW_REQUIRED')counts.deferred++;
     else counts.failed++;
     if(['AI_BUDGET_EXHAUSTED','AI_DISABLED','AI_PROVIDERS_UNAVAILABLE'].includes(code))break;
   }
 }
 return counts;
}
module.exports={MAX_PROCESSING_CANDIDATES,DEFER_MS,safeError,processBatch};
