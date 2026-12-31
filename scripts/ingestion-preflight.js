'use strict';
require('dotenv').config({quiet:true});
const mongoose=require('mongoose');
const Redis=require('ioredis');
const {missingFingerprint}=require('../services/ingestion/communityFingerprintCore');
const {getEnabledSources}=require('../services/ingestion/sourceRegistry');
const {accountFromEnv}=require('../services/ingestion/approvedStorage');
const flags=['INGESTION_DISCOVERY_ENABLED','INGESTION_DISCOVERY_WORKER_ENABLED','INGESTION_SCHEDULER_ENABLED','INGESTION_PROCESSING_QUEUE_ENABLED','INGESTION_LOCAL_PROCESSOR_ENABLED','INGESTION_SCANNER_ISOLATED_CONFIRMED','INGESTION_PDF_VALIDATION_ENABLED','INGESTION_AI_ENABLED','INGESTION_AI_DATA_POLICY_CONFIRMED','INGESTION_PENDING_NOTES_ENABLED','INGESTION_IMPORT_APPROVAL_ENABLED','INGESTION_COMMUNITY_FINGERPRINT_ENABLED','TAVILY_FREE_PLAN_CONFIRMED','INGESTION_ZENODO_ENABLED','INGESTION_GROQ_FREE_CONFIRMED','INGESTION_GEMINI_FREE_CONFIRMED','INGESTION_CLOUDINARY_FREE_CONFIRMED'];
const enabled=k=>process.env[k]==='true';
const configured=k=>Boolean(process.env[k]);
async function main(){
 const checks={flags:Object.fromEntries(flags.map(k=>[k,enabled(k)])),credentials:Object.fromEntries(['MONGODB_URI','REDIS_URL','TAVILY_API_KEY','GROQ_API_KEY','GEMINI_API_KEY','INGESTION_DRIVE_API_KEY','INGESTION_SERVICE_USER_ID','INGESTION_CLOUDINARY_ACCOUNT'].map(k=>[k,configured(k)])),approvedSources: getEnabledSources(process.env.INGESTION_DISABLED_SOURCES).filter(s=>String(process.env.INGESTION_APPROVED_FETCH_SOURCES||'').split(',').map(x=>x.trim()).includes(s.id)&&s.rightsHint!=='link_only_default').map(s=>s.id),mongo:'unavailable',redis:'unavailable',redisEvictionPolicy:null};
 let redis;
 try{
   if(configured('MONGODB_URI')){
     await mongoose.connect(process.env.MONGODB_URI,{serverSelectionTimeoutMS:5000,autoIndex:false,autoCreate:false});
     const db=mongoose.connection.db;
     const notes=db.collection('notes'),base={status:{$ne:'rejected'},'provenance.origin':{$ne:'imported'}};
     const [total,remaining,importBlockers,errors]=await Promise.all([notes.countDocuments(base,{maxTimeMS:5000}),notes.countDocuments({...base,...missingFingerprint()},{maxTimeMS:5000}),notes.countDocuments({status:{$ne:'rejected'},...missingFingerprint()},{maxTimeMS:5000}),notes.aggregate([{$match:{...base,...missingFingerprint(),fingerprintError:{$type:'string'}}},{$group:{_id:'$fingerprintError',count:{$sum:1}}}],{maxTimeMS:5000}).toArray()]);
     checks.mongo='ready';checks.fingerprints={total,remaining,importBlockers,errors};
     if(mongoose.isValidObjectId(process.env.INGESTION_SERVICE_USER_ID||''))checks.serviceUser=Boolean(await db.collection('users').findOne({_id:new mongoose.Types.ObjectId(process.env.INGESTION_SERVICE_USER_ID),isServiceAccount:true,'roles.isDev':{$ne:true},'roles.isAdmin':{$ne:true},'roles.isModerator':{$ne:true}},{projection:{_id:1},maxTimeMS:5000}));
   }
 }catch{checks.mongo='unavailable';}
 try{
   if(configured('REDIS_URL')){
     redis=new Redis(process.env.REDIS_URL,{lazyConnect:true,enableOfflineQueue:false,maxRetriesPerRequest:0,connectTimeout:5000,commandTimeout:5000,retryStrategy:()=>null});
     redis.on('error',()=>{});await redis.connect();checks.redis=(await redis.ping())==='PONG'?'ready':'unavailable';
     const info=await redis.info('memory');checks.redisEvictionPolicy=/^maxmemory_policy:([^\r\n]+)/m.exec(info)?.[1]||null;
   }
 }catch{}finally{redis?.disconnect();}
 const blockers=[];
 if(checks.mongo!=='ready')blockers.push('MONGO_UNAVAILABLE');
 if(checks.redis!=='ready')blockers.push('REDIS_UNAVAILABLE');
 if(checks.redisEvictionPolicy!=='noeviction')blockers.push('REDIS_NOEVICTION_NOT_CONFIRMED');
 if(checks.fingerprints?.importBlockers!==0)blockers.push('FINGERPRINT_COVERAGE_INCOMPLETE');
 if(!checks.serviceUser)blockers.push('SERVICE_USER_NOT_VERIFIED');
 if(!checks.approvedSources.length)blockers.push('NO_APPROVED_FETCH_SOURCE');
 if(!(enabled('TAVILY_FREE_PLAN_CONFIRMED')&&configured('TAVILY_API_KEY')||enabled('INGESTION_ZENODO_ENABLED')))blockers.push('NO_DISCOVERY_PROVIDER');
 if(!(enabled('INGESTION_GROQ_FREE_CONFIRMED')&&configured('GROQ_API_KEY')||enabled('INGESTION_GEMINI_FREE_CONFIRMED')&&configured('GEMINI_API_KEY')))blockers.push('NO_CONFIRMED_AI_PROVIDER');
 for(const flag of ['INGESTION_SCANNER_ISOLATED_CONFIRMED','INGESTION_AI_DATA_POLICY_CONFIRMED','INGESTION_CLOUDINARY_FREE_CONFIRMED'])if(!enabled(flag))blockers.push(flag+'_NOT_CONFIRMED');
 try{accountFromEnv();checks.importStorageConfigured=true;}catch{checks.importStorageConfigured=false;blockers.push('IMPORT_STORAGE_NOT_CONFIGURED');}
 console.log(JSON.stringify({...checks,blockers,configurationReady:blockers.length===0,notice:'Read-only configuration check, not a live provider, scanner, publication or scheduler test.'},null,2));
 if(blockers.length)process.exitCode=1;
}
main().catch(()=>{console.error('Preflight incomplete');process.exitCode=1;}).finally(()=>mongoose.disconnect());
