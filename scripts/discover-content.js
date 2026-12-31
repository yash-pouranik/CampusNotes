'use strict';
require('dotenv').config();
const mongoose=require('mongoose');
const {plan,discover}=require('../services/ingestion/discovery.service');
async function main(){
  const args=process.argv.slice(2);
  if(args.length!==1||!['--plan','--dry-run','--discover'].includes(args[0]))throw new Error('MODE_REQUIRED');
  if(!process.env.MONGODB_URI)throw new Error('MONGODB_URI_REQUIRED');
  await mongoose.connect(process.env.MONGODB_URI,{serverSelectionTimeoutMS:10000});
  if(args[0]==='--plan'){
    const p=await plan();
    console.log(JSON.stringify({mode:'plan',providers:{tavily:p.tavilyEnabled,zenodo:p.zenodoEnabled},queries:p.queries.map(q=>({provider:q.provider,subject:q.subjectName,kind:q.kind,query:q.query}))},null,2));
  }else{
    const r=await discover({mode:args[0].slice(2)});
    // No original URLs, author names, API keys, provider payloads or student data in logs.
    console.log(JSON.stringify({runId:r.runId,status:r.status,counts:r.counts,providerStops:r.providerStops},null,2));
  }
}
main().catch(()=>{console.error('Content discovery failed. Check configuration and private run history.');process.exitCode=1;}).finally(()=>mongoose.disconnect());
