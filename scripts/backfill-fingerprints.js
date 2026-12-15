'use strict';
require('dotenv').config();
const mongoose=require('mongoose');
const Note=require('../models/note');
const {missingFingerprint,drainBackfill}=require('../services/ingestion/communityFingerprintCore');
const {runBackfill,pendingHandoff}=require('../services/ingestion/communityFingerprint.service');
const {startHeartbeat}=require('../services/ingestion/healthMonitor');
let stopHeartbeat;
async function main(){
 const mode=process.argv[2];
 if(process.argv.length!==3||!['--plan','--apply','--apply-all'].includes(mode)||!process.env.MONGODB_URI)throw new Error('CONFIGURATION_REQUIRED');
 await mongoose.connect(process.env.MONGODB_URI,{serverSelectionTimeoutMS:10000});
 const filter={'provenance.origin':{$ne:'imported'},status:{$ne:'rejected'},...missingFingerprint()};
 const remaining=await Note.countDocuments(filter);
 const descriptionHandoffs=await Note.countDocuments(pendingHandoff());
 if(mode==='--plan'){console.log(JSON.stringify({remaining,descriptionHandoffs,maximumBatch:20}));return;}
 if(process.env.INGESTION_SCANNER_ISOLATED_CONFIRMED!=='true'||process.env.INGESTION_COMMUNITY_FINGERPRINT_ENABLED!=='true')throw new Error('FINGERPRINT_DISABLED');
 stopHeartbeat=startHeartbeat('backfill',()=>mongoose.connection.readyState===1);
 if(mode==='--apply-all'){
   let attempted=0;
   console.log(JSON.stringify({event:'backfill_start',remaining,descriptionHandoffs,maximumBatch:20}));
   const summary=await drainBackfill({
     runBatch:()=>runBackfill({onResult:r=>console.log(JSON.stringify({event:'note',attempted:++attempted,...r}))}),
     onBatch:async b=>console.log(JSON.stringify({event:'batch',...b,remaining:await Note.countDocuments(filter),descriptionHandoffs:await Note.countDocuments(pendingHandoff())}))
   });
   const remainingAfter=await Note.countDocuments(filter);
   const descriptionHandoffsAfter=await Note.countDocuments(pendingHandoff());
   console.log(JSON.stringify({event:'backfill_summary',remainingBefore:remaining,...summary,remainingAfter,descriptionHandoffsAfter},null,2));
   if(summary.counts.failed||remainingAfter||descriptionHandoffsAfter||summary.stopReason!=='no_eligible_notes')process.exitCode=1;
   return;
 }
 const results=await runBackfill();
 console.log(JSON.stringify({remainingBefore:remaining,results,remainingAfter:await Note.countDocuments(filter),descriptionHandoffsAfter:await Note.countDocuments(pendingHandoff())},null,2));
 if(results.some(r=>r.status==='failed'))process.exitCode=1;
}
main().catch(()=>{console.error('Backfill failed; check isolated scanner and configuration');process.exitCode=1;}).finally(async()=>{
 if(stopHeartbeat)await stopHeartbeat();
 const q=require.cache[require.resolve('../queues/description.queue')];
 const r=require.cache[require.resolve('../config/redis')];
 if(q)await q.exports.descriptionQueue.close();
 if(r)r.exports.disconnect();
 await mongoose.disconnect();
});
