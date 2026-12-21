'use strict';
const {randomUUID}=require('node:crypto');
const ROLES=['discovery','processing','backfill'];
const FRESH_MS=45000;
function heartbeatStatus(row,now=Date.now()){
 if(!row)return 'not_observed';
 const age=now-new Date(row.at).getTime();
 if(!Number.isFinite(age)||age< -5000||age>FRESH_MS)return 'stale';
 if(row.state==='stopped')return 'stopped';
 return row.state==='ready'?'ready':'degraded';
}
function schedulerStatus({enabled,registered,nextAt,paused,worker,now=Date.now()}){
 if(!enabled)return registered?'unexpected_schedule':'disabled';
 if(!registered||!Number.isFinite(new Date(nextAt||'invalid').getTime()))return 'not_registered';
 if(paused)return 'paused';
 if(worker!=='ready')return 'worker_unavailable';
 if(new Date(nextAt).getTime()<now-5*60000)return 'overdue';
 return 'ready';
}
function collection(){return require('mongoose').connection.db.collection('ingestionheartbeats');}
function startHeartbeat(role,check=()=>true){
 if(!ROLES.includes(role))throw new Error('INVALID_HEARTBEAT_ROLE');
 const owner=randomUUID();let stopped=false,pending=null;
 function pulse(){
   if(stopped||pending)return;
   pending=Promise.resolve().then(check).then(ready=>collection().updateOne({_id:role},{$set:{owner,state:ready?'ready':'degraded'},$currentDate:{at:true}},{upsert:true,maxTimeMS:2000})).catch(()=>{}).finally(()=>{pending=null;});
 }
 pulse();const timer=setInterval(pulse,15000);timer.unref();
 return async function stop(){
   stopped=true;clearInterval(timer);
   // A different instance may have taken over. Never overwrite its heartbeat.
   const work=Promise.resolve(pending).then(()=>collection().updateOne({_id:role,owner},{$set:{state:'stopped'},$currentDate:{at:true}},{maxTimeMS:2000})).catch(()=>{});
   let timeout;try{await Promise.race([work,new Promise(resolve=>{timeout=setTimeout(resolve,2500);})]);}finally{clearTimeout(timeout);}
 };
}
async function readHealth(){
 const Note=require('../../models/note');
 const Candidate=require('../../models/discoveryCandidate');
 const {missingFingerprint}=require('./communityFingerprintCore');
 const {pendingHandoff}=require('./communityFingerprint.service');
 const {discoveryQueue,processingQueue,SCHEDULER_ID}=require('../../queues/contentIngestion.queue');
 const Execution=require('../../models/ingestionExecution');
 const base={'provenance.origin':{$ne:'imported'},status:{$ne:'rejected'}};
 const missing={...base,...missingFingerprint()};
 const [rows,total,remaining,errors,handoffs,candidates,scheduler,discoveryPaused,processingPaused,lastScheduled,lastFingerprint,redisMemory]=await Promise.all([
   collection().find({_id:{$in:ROLES}},{projection:{_id:1,at:1,state:1},maxTimeMS:2000}).toArray(),
   Note.countDocuments(base).maxTimeMS(2000),
   Note.countDocuments(missing).maxTimeMS(2000),
   Note.aggregate([{$match:{...missing,fingerprintError:{$type:'string'}}},{$group:{_id:'$fingerprintError',count:{$sum:1}}},{$sort:{count:-1}},{$limit:30}]).option({maxTimeMS:2000}),
   Note.countDocuments(pendingHandoff()).maxTimeMS(2000),
   Candidate.aggregate([{$group:{_id:'$status',count:{$sum:1}}}]).option({maxTimeMS:2000}),
   discoveryQueue.getJobScheduler(SCHEDULER_ID),discoveryQueue.isPaused(),processingQueue.isPaused(),
   Execution.findOne({queue:'discovery',trigger:'scheduled'}).sort({startedAt:-1}).select('status startedAt finishedAt errorCode -_id').maxTimeMS(2000).lean(),
   Note.findOne({...base,'fingerprints.verifiedAt':{$exists:true}}).sort({'fingerprints.verifiedAt':-1}).select('fingerprints.verifiedAt -_id').maxTimeMS(2000).lean(),
   require('../../config/redis').info('memory').catch(()=>null)
 ]);
 const now=Date.now();
 const workers=Object.fromEntries(ROLES.map(role=>{const row=rows.find(r=>r._id===role);return [role,{status:heartbeatStatus(row,now),at:row?.at||null}];}));
 const nextAt=scheduler?.next?new Date(scheduler.next).toISOString():null;
 const scheduleEnabled=process.env.INGESTION_SCHEDULER_ENABLED==='true'&&process.env.INGESTION_DISCOVERY_ENABLED==='true';
 const schedule=schedulerStatus({enabled:scheduleEnabled,registered:!!scheduler,nextAt,paused:discoveryPaused,worker:workers.discovery.status,now});
 const evictionPolicy=typeof redisMemory==='string'?(/^maxmemory_policy:([^\r\n]+)/m.exec(redisMemory)?.[1]||null):null;
 return {capturedAt:new Date(now).toISOString(),redis:{evictionPolicy,healthy:evictionPolicy==='noeviction'},workers,discoveryPaused,processingPaused,scheduler:{status:schedule,nextAt,lastRun:lastScheduled||null},fingerprints:{total,remaining,completed:Math.max(0,total-remaining),errors,handoffs,lastAt:lastFingerprint?.fingerprints?.verifiedAt||null},candidates:Object.fromEntries(candidates.map(c=>[c._id,c.count]))};
}
let pending,cached;
async function healthSnapshot(){
 if(cached&&Date.now()-cached.at<5000)return cached.value;
 if(!pending)pending=readHealth().then(value=>{cached={at:Date.now(),value};return value;}).catch(()=>null).finally(()=>{pending=null;});
 let timer;try{return await Promise.race([pending,new Promise(resolve=>{timer=setTimeout(()=>resolve(null),3000);})]);}finally{clearTimeout(timer);}
}
module.exports={startHeartbeat,heartbeatStatus,schedulerStatus,healthSnapshot};
