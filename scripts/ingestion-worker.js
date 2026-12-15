'use strict';
require('dotenv').config();
const mongoose=require('mongoose');
const redis=require('../config/redis');
const {discoveryQueue,processingQueue}=require('../queues/contentIngestion.queue');
const {startProcessingWorker}=require('../worker/contentIngestion.worker');
let worker,closing=false;
async function shutdown(){
 if(closing)return;closing=true;
 if(worker)await worker.close();
 await Promise.all([discoveryQueue.close(),processingQueue.close()]);
 await mongoose.disconnect();await redis.quit();
}
async function main(){
 if(!process.env.MONGODB_URI||process.env.INGESTION_LOCAL_PROCESSOR_ENABLED!=='true')throw new Error('WORKER_DISABLED');
 await mongoose.connect(process.env.MONGODB_URI,{serverSelectionTimeoutMS:10000});
 worker=await startProcessingWorker();
 process.once('SIGINT',()=>shutdown().catch(()=>{process.exitCode=1;}));
 process.once('SIGTERM',()=>shutdown().catch(()=>{process.exitCode=1;}));
 console.log('Private content processing worker started');
}
main().catch(async()=>{console.error('Private worker startup failed');process.exitCode=1;await shutdown().catch(()=>{});});
