'use strict';
require('dotenv').config();
const mongoose=require('mongoose');
const Note=require('../models/note');
const {missingFingerprint}=require('../services/ingestion/communityFingerprintCore');
const {runBackfill,pendingHandoff}=require('../services/ingestion/communityFingerprint.service');
async function main(){
 const mode=process.argv[2];
 if(process.argv.length!==3||!['--plan','--apply'].includes(mode)||!process.env.MONGODB_URI)throw new Error('CONFIGURATION_REQUIRED');
 await mongoose.connect(process.env.MONGODB_URI,{serverSelectionTimeoutMS:10000});
 const filter={'provenance.origin':{$ne:'imported'},status:{$ne:'rejected'},...missingFingerprint()};
 const remaining=await Note.countDocuments(filter);
 const descriptionHandoffs=await Note.countDocuments(pendingHandoff());
 if(mode==='--plan'){console.log(JSON.stringify({remaining,descriptionHandoffs,maximumBatch:20}));return;}
 const results=await runBackfill();
 console.log(JSON.stringify({remainingBefore:remaining,results,remainingAfter:await Note.countDocuments(filter),descriptionHandoffsAfter:await Note.countDocuments(pendingHandoff())},null,2));
 if(results.some(r=>r.status==='failed'))process.exitCode=1;
}
main().catch(()=>{console.error('Backfill failed; check isolated scanner and configuration');process.exitCode=1;}).finally(async()=>{
 const q=require.cache[require.resolve('../queues/description.queue')];
 const r=require.cache[require.resolve('../config/redis')];
 if(q)await q.exports.descriptionQueue.close();
 if(r)r.exports.disconnect();
 await mongoose.disconnect();
});
