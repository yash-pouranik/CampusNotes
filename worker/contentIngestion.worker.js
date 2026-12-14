'use strict';
const {Worker}=require('bullmq');
const redis=require('../config/redis');
const {DISCOVERY_QUEUE,PROCESSING_QUEUE,processingQueue,configureQueues}=require('../queues/contentIngestion.queue');
const {discoveryJob,processingJob}=require('../services/ingestion/orchestrator');
function makeWorker(name,processor){
 const worker=new Worker(name,processor,{connection:redis,concurrency:1,lockDuration:120000,maxStalledCount:1});
 worker.on('error',()=>console.error('Ingestion worker error:',name));
 worker.on('failed',()=>console.warn('Ingestion job failed:',name));
 worker.on('stalled',()=>console.warn('Ingestion job stalled:',name));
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
