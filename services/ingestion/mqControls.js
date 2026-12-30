'use strict';
const {randomBytes,timingSafeEqual}=require('node:crypto');
const ACTIONS=['discover','dry-run','pause','resume','retry','process-reviewed'];
function canControl(user){return Boolean(user&&!user.isBlocked&&user.roles?.isDev===true);}
function csrfToken(req){
 if(!canControl(req.user)||!req.session)return null;
 if(!req.session.ingestionCsrf)req.session.ingestionCsrf=randomBytes(32).toString('hex');
 return req.session.ingestionCsrf;
}
function validCsrf(req){
 const supplied=req.body?._csrf,expected=req.session?.ingestionCsrf;
 if(typeof supplied!=='string'||typeof expected!=='string'||!/^[a-f0-9]{64}$/.test(supplied)||!/^[a-f0-9]{64}$/.test(expected))return false;
 return timingSafeEqual(Buffer.from(supplied),Buffer.from(expected));
}
function latestFailedDiscovery(Execution){
 return Execution.findOne({queue:'discovery',jobName:'discover',mode:{$in:['discover','dry-run']},status:{$in:['failed','interrupted']}}).sort({startedAt:-1}).select('mode').lean();
}
async function performAction(action,{discoveryQueue,processingQueue,enqueueManual,latestFailed,enabled,processingEnabled=false,enqueueReviewed}){
 if(!ACTIONS.includes(action))throw new Error('INVALID_ACTION');
 if(action==='pause'){
   await discoveryQueue.pause();await processingQueue.pause();return;
 }
 if(action==='resume'){
   await processingQueue.resume();await discoveryQueue.resume();return;
 }
 if(action==='process-reviewed'){
   if(!processingEnabled||typeof enqueueReviewed!=='function')throw new Error('PROCESSING_DISABLED');
   if(await processingQueue.isPaused())throw new Error('INGESTION_PAUSED');
   await enqueueReviewed();return;
 }
 if(!enabled)throw new Error('INGESTION_DISABLED');
 if(await discoveryQueue.isPaused())throw new Error('INGESTION_PAUSED');
 if(action==='retry'){
   const last=await latestFailed();
   if(!['discover','dry-run'].includes(last?.mode))throw new Error('NO_FAILED_DISCOVERY');
   await enqueueManual(last.mode);return;
 }
 await enqueueManual(action);
}
module.exports={ACTIONS,canControl,csrfToken,validCsrf,performAction,latestFailedDiscovery};
