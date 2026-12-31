'use strict';
const mongoose=require('mongoose');
const {randomUUID}=require('node:crypto');
const Quota=require('../../models/ingestionQuota');
const Attempt=require('../../models/ingestionAiAttempt');
const {MODELS}=require('./academicProviders');
const LIMITS=Object.freeze({month:160,day:10,run:10});
async function reserveAttempt(provider,runId,now=new Date()){
 if(!Object.hasOwn(MODELS,provider)||typeof runId!=='string'||!/^[a-zA-Z0-9_-]{1,100}$/.test(runId))throw new Error('INVALID_AI_ATTEMPT');
 const month=now.toISOString().slice(0,7),day=now.toISOString().slice(0,10),id=randomUUID();
 const expiresAt=new Date(Date.UTC(now.getUTCFullYear(),now.getUTCMonth()+3,1));
 const keys=[['ai:'+month,LIMITS.month],['ai-day:'+day,LIMITS.day],['ai-run:'+runId,LIMITS.run]];
 const session=await mongoose.startSession();
 try{
   await session.withTransaction(async()=>{
     for(const [_id,limit] of keys){
       const row=await Quota.findOneAndUpdate({_id,used:{$lt:limit}},{$inc:{used:1},$setOnInsert:{provider:'ai',expiresAt}},{session,upsert:true,new:true,setDefaultsOnInsert:false});
       if(!row)throw Object.assign(new Error('AI_BUDGET_EXHAUSTED'),{code:'AI_BUDGET_EXHAUSTED'});
     }
     await Attempt.create([{_id:id,provider,model:MODELS[provider],runId,month,status:'reserved',expiresAt}],{session});
   });
   return id;
 }catch(e){if(e?.code===11000||e?.code==='AI_BUDGET_EXHAUSTED')return null;throw e;}
 finally{await session.endSession();}
}
async function finishAttempt(id,{status,usage,errorCode}){
 const result=await Attempt.updateOne({_id:id,status:'reserved'},{$set:{status,...(usage?{usage}:{}),...(errorCode?{errorCode}:{})}});
 if(result.modifiedCount!==1)throw new Error('AI_ATTEMPT_STATE_LOST');
}
async function summary(now=new Date()){
 const month=now.toISOString().slice(0,7);
 const rows=await Attempt.aggregate([{$match:{month}},{$group:{_id:'$provider',attempts:{$sum:1},success:{$sum:{$cond:[{$eq:['$status','success']},1,0]}},input:{$sum:'$usage.input'},output:{$sum:'$usage.output'},reasoning:{$sum:'$usage.reasoning'},total:{$sum:'$usage.total'},unknownUsage:{$sum:{$cond:[{$eq:[{$ifNull:['$usage.total',null]},null]},1,0]}}}}]).option({maxTimeMS:2000});
 return {month,limit:LIMITS.month,used:rows.reduce((sum,r)=>sum+r.attempts,0),providers:rows.map(({_id,...r})=>({provider:_id,...r}))};
}
module.exports={LIMITS,reserveAttempt,finishAttempt,summary};
