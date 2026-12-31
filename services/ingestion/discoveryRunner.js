'use strict';
const {makeCandidate}=require('./discoveryCore');
const {reserveQuota}=require('./quota.service');
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function runDiscovery({queries,sources,adapters,quotaModel,claimQuery,releaseQuery,markQueryAttempt,existingUrls,saveCandidate,mode='dry-run',now=Date.now,wait=sleep,maxCandidates=20,deadline=now()+10*60*1000}) {
  if(!['dry-run','discover'].includes(mode))throw new Error('INVALID_MODE');
  const counts={planned:Math.min(20,queries.length),attempted:0,successful:0,failed:0,skippedCooldown:0,quotaDenied:0,rawResults:0,filtered:0,duplicates:0,eligible:0,saved:0};
  const stopped=new Set(), seen=new Set(), sample=[],issues=[],subjectCounts=new Map();
  for(const q of queries.slice(0,20)) {
    if(now()>=deadline || counts.eligible>=Math.min(20,maxCandidates))break;
    if(stopped.has(q.provider)||!adapters[q.provider]||(subjectCounts.get(q.subjectId)||0)>=4)continue;
    // Reserve an exclusive short lease, not a cooldown. Only an actual provider attempt consumes cooldown.
    const token=await claimQuery(q);
    if(!token){counts.skippedCooldown++;continue;}
    let marked=false;
    try{
      const quota=await reserveQuota(quotaModel,q.provider,new Date(now()));
      if(!quota.allowed){counts.quotaDenied++;stopped.add(q.provider);issues.push({stage:'search_'+q.provider,code:'SEARCH_QUOTA_EXHAUSTED'});continue;}
      if(now()>=deadline){counts.skippedCooldown++;continue;}
      marked=await markQueryAttempt(q,token);
      if(!marked){counts.skippedCooldown++;continue;}
    }finally{if(!marked)await releaseQuery(q,token);}
    counts.attempted++;
    let results;
    try {
      results=await adapters[q.provider](q);
      if(!Array.isArray(results))throw new Error('INVALID_RESULTS');
      counts.successful++;
    } catch(err) {
      counts.failed++;
      const code=Number(err?.response?.status);
      stopped.add(q.provider);
      issues.push({stage:'search_'+q.provider,code:code===429?'SEARCH_RATE_LIMIT':code===401||code===403?'SEARCH_AUTH_ERROR':code===402?'SEARCH_BILLING_BLOCKED':code>=500?'SEARCH_PROVIDER_ERROR':'SEARCH_REQUEST_FAILED'});
      break;
    }
    for(const raw of results.slice(0,10)) {
      if(counts.eligible>=Math.min(20,maxCandidates)||(subjectCounts.get(q.subjectId)||0)>=4)break;
      counts.rawResults++;
      const c=makeCandidate(raw||{},q,sources);
      if(!c){counts.filtered++;continue;}
      if(seen.has(c.canonicalUrl)||(c.fileUrl?existingUrls.documents.has(c.fileUrl):existingUrls.pages.has(c.sourcePageUrl))){
        counts.duplicates++;continue;
      }
      seen.add(c.canonicalUrl);
      const saved=await saveCandidate(c,mode);
      if(!saved){counts.duplicates++;continue;}
      counts.eligible++;subjectCounts.set(q.subjectId,(subjectCounts.get(q.subjectId)||0)+1);
      if(mode==='discover')counts.saved++;
      if(sample.length<10)sample.push({title:c.title,sourceId:c.sourceId,subjectHint:c.subjectHint});
    }
    if(now()<deadline)await wait(2000);
  }
  return {counts,providerStops:[...stopped],sample,issues};
}
module.exports={runDiscovery};
