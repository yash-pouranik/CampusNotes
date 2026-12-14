'use strict';
const {randomUUID}=require('node:crypto');
const axios=require('axios');
const Subject=require('../../models/subject');
const Note=require('../../models/note');
const Candidate=require('../../models/discoveryCandidate');
const History=require('../../models/discoveryQuery');
const Quota=require('../../models/ingestionQuota');
const Run=require('../../models/ingestionRun');
const Lease=require('../../models/ingestionLease');
const {getEnabledSources}=require('./sourceRegistry');
const {planQueries,normalizeUrl}=require('./discoveryCore');
const {runDiscovery}=require('./discoveryRunner');
const {createTavilyAdapter}=require('./adapters/tavily.adapter');
const {createZenodoAdapter}=require('./adapters/zenodo.adapter');
const COOLDOWN=30*86400000;
async function plan({env=process.env,now=Date.now()}={}) {
  const sources=getEnabledSources(env.INGESTION_DISABLED_SOURCES);
  const tavilyEnabled=Boolean(env.TAVILY_API_KEY&&env.TAVILY_FREE_PLAN_CONFIRMED==='true');
  const zenodoEnabled=env.INGESTION_ZENODO_ENABLED==='true';
  const subjects=await Subject.find({}).select('_id name').limit(5000).lean();
  const counts=await Note.aggregate([{$match:{isVerified:true}},{$group:{_id:'$subject',coverage:{$sum:1}}}]);
  const bySubject=new Map(counts.map(c=>[String(c._id),c.coverage]));
  const histories=await History.find({lastAttemptAt:{$gte:new Date(now-COOLDOWN)}}).select('_id lastAttemptAt').limit(10000).lean();
  const queries=planQueries(subjects.map(s=>({...s,coverage:bySubject.get(String(s._id))||0})),histories,sources,{now,tavilyEnabled,zenodoEnabled});
  return {queries,sources,tavilyEnabled,zenodoEnabled};
}
async function acquire(owner) {
  try {
    const row=await Lease.findOneAndUpdate({_id:'academic-discovery',expiresAt:{$lte:new Date()}},{$set:{owner,expiresAt:new Date(Date.now()+20*60*1000)}},{upsert:true,new:true});
    return row?.owner===owner;
  } catch(err){if(err?.code===11000)return false;throw err;}
}
async function claimQuery(q) {
  const now=new Date();
  try {
    const row=await History.findOneAndUpdate({_id:q.key,lastAttemptAt:{$lte:new Date(now-COOLDOWN)}},{$set:{lastAttemptAt:now,provider:q.provider,subjectId:q.subjectId,kind:q.kind}},{upsert:true,new:true});
    return Boolean(row);
  } catch(err){if(err?.code===11000)return false;throw err;}
}
async function readExistingUrls() {
  const urls=new Set();
  const cursor=Note.find({}).select('fileUrl provenance.sourcePageUrl provenance.originalFileUrl').lean().cursor();
  let count=0;
  try {
    for await(const n of cursor) {
      // Fail closed rather than silently skip duplicate checking beyond a bounded scan.
      if(++count>25000)throw new Error('NOTE_URL_SCAN_LIMIT');
      for(const value of [n.fileUrl,n.provenance?.sourcePageUrl,n.provenance?.originalFileUrl]){
        const url=normalizeUrl(value);if(url)urls.add(url);
      }
    }
  }finally{await cursor.close();}
  return urls;
}
async function saveCandidate(c,mode) {
  if(mode==='dry-run')return !(await Candidate.exists({_id:c._id}));
  try {
    const result=await Candidate.updateOne({_id:c._id},{$setOnInsert:{...c,createdAt:new Date(),updatedAt:new Date()}},{upsert:true,runValidators:true,timestamps:false});
    return result.upsertedCount===1;
  } catch(err){if(err?.code===11000)return false;throw err;}
}
async function discover({mode='dry-run',env=process.env}={}) {
  if(!['dry-run','discover'].includes(mode))throw new Error('INVALID_MODE');
  if(env.INGESTION_DISCOVERY_ENABLED!=='true')throw new Error('DISCOVERY_DISABLED');
  const owner=randomUUID();
  if(!await acquire(owner))throw new Error('DISCOVERY_ALREADY_RUNNING');
  let run;
  try {
    run=await Run.create({mode,status:'running',startedAt:new Date(),expiresAt:new Date(Date.now()+90*86400000)});
    const p=await plan({env});
    if(!p.tavilyEnabled&&!p.zenodoEnabled)throw new Error('NO_FREE_PROVIDER_ENABLED');
    const capacity=mode==='discover'?Math.max(0,5000-await Candidate.countDocuments()):20;
    if(!capacity)throw new Error('CANDIDATE_CAP_REACHED');
    const adapters={};
    if(p.tavilyEnabled)adapters.tavily=createTavilyAdapter({http:axios,apiKey:env.TAVILY_API_KEY});
    if(p.zenodoEnabled)adapters.zenodo=createZenodoAdapter({http:axios});
    const result=await runDiscovery({queries:p.queries,sources:p.sources,adapters,quotaModel:Quota,claimQuery,existingUrls:await readExistingUrls(),saveCandidate,mode,maxCandidates:Math.min(20,capacity),deadline:Date.now()+10*60*1000});
    const status=result.counts.failed||result.counts.quotaDenied?'partial':'completed';
    await Run.updateOne({_id:run._id},{$set:{status,finishedAt:new Date(),counters:result.counts,providerStops:result.providerStops}});
    return {runId:String(run._id),status,...result};
  }catch(err){
    if(run)await Run.updateOne({_id:run._id},{$set:{status:'failed',finishedAt:new Date(),errorCode:'DISCOVERY_FAILED'}});
    throw err;
  }finally{await Lease.deleteOne({_id:'academic-discovery',owner});}
}
module.exports={plan,discover};
