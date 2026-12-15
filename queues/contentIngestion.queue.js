'use strict';
const {Queue}=require('bullmq');
const redis=require('../config/redis');
const DISCOVERY_QUEUE='contentIngestionQueue';
const PROCESSING_QUEUE='contentValidationQueue';
const SCHEDULER_ID='academic-discovery-48h';
const INTERVAL_MS=48*60*60*1000;
const options={attempts:1,removeOnComplete:{age:7*86400,count:100},removeOnFail:{age:14*86400,count:100}};
const discoveryQueue=new Queue(DISCOVERY_QUEUE,{connection:redis,defaultJobOptions:options});
const processingQueue=new Queue(PROCESSING_QUEUE,{connection:redis,defaultJobOptions:options});
async function configureQueues({schedule=false}={}){
 await discoveryQueue.setGlobalConcurrency(1);
 await processingQueue.setGlobalConcurrency(1);
 if(schedule)await discoveryQueue.upsertJobScheduler(SCHEDULER_ID,{every:INTERVAL_MS},{name:'discover',data:{mode:'discover',trigger:'scheduled'},opts:options});
 else await discoveryQueue.removeJobScheduler(SCHEDULER_ID);
}
async function enqueueProcessing(runId){
 return processingQueue.add('process',{runId},{deduplication:{id:'academic-processing-sweep'}});
}
async function enqueueManual(mode,now=Date.now()){
 if(!['discover','dry-run'].includes(mode))throw new Error('INVALID_MODE');
 // Stable bucket prevents repeated clicks and request replay from creating many jobs.
 const jobId='manual-'+Math.floor(now/(15*60*1000));
 return discoveryQueue.add('discover',{mode,trigger:'manual'},{jobId,deduplication:{id:'academic-manual-discovery'}});
}
async function enqueueApproval(noteId,token){
 return processingQueue.add('approve-import',{noteId,token},{jobId:'approve-'+noteId+'-'+token});
}
async function enqueueFingerprint(noteId){
 return processingQueue.add('fingerprint-community',{noteId},{deduplication:{id:'community-fingerprint-'+noteId}});
}
module.exports={enqueueFingerprint,enqueueApproval,DISCOVERY_QUEUE,PROCESSING_QUEUE,SCHEDULER_ID,INTERVAL_MS,discoveryQueue,processingQueue,configureQueues,enqueueProcessing,enqueueManual};
