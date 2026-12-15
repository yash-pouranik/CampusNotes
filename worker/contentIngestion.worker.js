'use strict';
const {Worker}=require('bullmq');
const redis=require('../config/redis');
const {DISCOVERY_QUEUE,PROCESSING_QUEUE,processingQueue,configureQueues}=require('../queues/contentIngestion.queue');
const {discoveryJob,processingJob,executionId}=require('../services/ingestion/orchestrator');
const Execution=require('../models/ingestionExecution');
const {startHeartbeat}=require('../services/ingestion/healthMonitor');
function makeWorker(name,processor){
 const worker=new Worker(name,processor,{connection:redis,concurrency:1,lockDuration:120000,maxStalledCount:1});
 const queue=name===DISCOVERY_QUEUE?'discovery':'processing';
 // Separate event records cover errors before a job execution record could be written.
 // Coalesce worker infrastructure errors by minute and avoid unbounded pending writes.
 let reporting=false;
 async function recordEvent(code,jobId){
   if(reporting&&code==='WORKER_ERROR')return;
   if(code==='WORKER_ERROR')reporting=true;
   try{
     const now=new Date();
     if(jobId!=null&&code==='JOB_FAILED'){
       const existing=await Execution.findById(executionId(queue,jobId)).select('status').maxTimeMS(2000).lean();
       if(existing?.status==='failed')return;
     }
     const id=executionId(queue,code+'-'+(jobId==null?Math.floor(now.getTime()/60000):String(jobId)));
     await Execution.updateOne({_id:id},{$setOnInsert:{queue,jobId:id,runId:id,jobName:'worker-event',status:code==='JOB_STALLED'?'interrupted':'failed',startedAt:now,finishedAt:now,errorCode:code,issues:[{stage:'worker',code,at:now}],expiresAt:new Date(now.getTime()+90*86400000)}},{upsert:true});
   }catch{console.warn('Ingestion monitor event unavailable:',queue,code);}
   finally{if(code==='WORKER_ERROR')reporting=false;}
 }
 worker.on('error',()=>{console.error('Ingestion worker error:',name);void recordEvent('WORKER_ERROR');});
 worker.on('failed',job=>{console.warn('Ingestion job failed:',name);void recordEvent('JOB_FAILED',job?.id);});
 worker.on('stalled',jobId=>{console.warn('Ingestion job stalled:',name);void recordEvent('JOB_STALLED',jobId);});
 const stopHeartbeat=startHeartbeat(queue,()=>redis.status==='ready'&&worker.isRunning());
 worker.once('closed',()=>{void stopHeartbeat();});
 return worker;
}
async function startDiscoveryWorker(){
 if(process.env.INGESTION_DISCOVERY_WORKER_ENABLED!=='true')return null;
 await configureQueues({schedule:process.env.INGESTION_SCHEDULER_ENABLED==='true'&&process.env.INGESTION_DISCOVERY_ENABLED==='true'});
 return makeWorker(DISCOVERY_QUEUE,discoveryJob);
}
async function startProcessingWorker(){
 if(process.env.INGESTION_LOCAL_PROCESSOR_ENABLED!=='true'||process.env.INGESTION_SCANNER_ISOLATED_CONFIRMED!=='true')throw new Error('LOCAL_PROCESSOR_DISABLED');
 await processingQueue.setGlobalConcurrency(1);
 return makeWorker(PROCESSING_QUEUE,processingJob);
}
module.exports={startDiscoveryWorker,startProcessingWorker};
