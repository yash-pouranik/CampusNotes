'use strict';
const PLACEHOLDER='AI is analyzing this document to generate a high-quality description... Please check back shortly.';
const ACCEPTED_STATES=new Set(['waiting','active','delayed','prioritized','waiting-children','paused','completed']);
async function ensureHandoffScheduled(job){
 const state=await job.getState();
 if(state==='failed'){
   try{
     await job.retry('failed',{resetAttemptsMade:true,resetAttemptsStarted:true});
   }catch(err){
     // Another recovery may have moved the same ID; never enqueue a duplicate.
     if(!ACCEPTED_STATES.has(await job.getState()))throw err;
   }
 }else if(!ACCEPTED_STATES.has(state)){
   throw Object.assign(new Error('DESCRIPTION_HANDOFF_STATE_UNKNOWN'),{code:'DESCRIPTION_HANDOFF_STATE_UNKNOWN'});
 }
}
async function saveHandoffDescription(Note,note,description){
 const result=await Note.updateOne({_id:note._id,fileUrl:note.fileUrl,description:PLACEHOLDER,'provenance.origin':'user_upload',status:{$in:['pending','approved']},'fingerprints.scanState':'passed'},{$set:{description:description.trim()}},{runValidators:true});
 return result.modifiedCount===1;
}
module.exports={PLACEHOLDER,ensureHandoffScheduled,saveHandoffDescription};
