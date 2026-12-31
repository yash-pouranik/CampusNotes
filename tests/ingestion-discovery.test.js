'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {SOURCES,sourceForUrl,getEnabledSources}=require('../services/ingestion/sourceRegistry');
const {normalizeUrl,makeCandidate,planQueries}=require('../services/ingestion/discoveryCore');
const {reserveQuota}=require('../services/ingestion/quota.service');
const {runDiscovery}=require('../services/ingestion/discoveryRunner');
const {createTavilyAdapter}=require('../services/ingestion/adapters/tavily.adapter');
const {parseZenodo}=require('../services/ingestion/adapters/zenodo.adapter');
const subject={_id:'507f1f77bcf86cd799439011',name:'Computer Networks',coverage:0};
const query={provider:'tavily',subjectId:subject._id,subjectName:subject.name,key:'query-1'};
const raw={title:'Lecture Notes',sourcePageUrl:'https://ocw.mit.edu/courses/networks/',fileUrl:'https://ocw.mit.edu/notes.pdf',metadataVerified:true};
const quotaModel=()=>({async findOneAndUpdate(){return {used:1};}});

test('normalization preserves meaningful query params and denies unsafe URLs',()=>{
  assert.equal(normalizeUrl('https://ocw.mit.edu/notes?file=1&utm_source=test#chapter'),'https://ocw.mit.edu/notes?file=1');
  assert.equal(normalizeUrl('https://ocw.mit.edu/notes?a=1&b=2'),'https://ocw.mit.edu/notes?a=1&b=2');
  assert.equal(normalizeUrl('file:///etc/passwd'),null);
  assert.equal(normalizeUrl('https://user:pass@ocw.mit.edu/'),null);
});
test('allowlist requires exact HTTPS hosts and cannot authorize PDF hosting',()=>{
  assert.ok(sourceForUrl('https://ocw.mit.edu/'));
  for(const url of ['https://ocw.mit.edu.evil.test/','http://ocw.mit.edu/','https://ocw.mit.edu:8443/','https://evil.test/'])assert.equal(sourceForUrl(url),null);
  assert.ok(SOURCES.every(s=>!s.allowFileFetch&&!s.allowAutoPublish));
  assert.equal(makeCandidate({...raw,fileUrl:'https://evil.test/notes.pdf'},query,SOURCES),null);
  assert.equal(makeCandidate(raw,query,getEnabledSources('mit-ocw')),null);
});
test('candidate IDs are deterministic and all rights remain unverified',()=>{
  const a=makeCandidate(raw,query,SOURCES);
  const b=makeCandidate({...raw,sourcePageUrl:raw.sourcePageUrl+'?utm_medium=test'},query,SOURCES);
  assert.equal(a._id,b._id);
  assert.equal(a.status,'discovered');
  assert.equal(a.rightsStatus,'review_required');
  assert.equal(makeCandidate({title:'University paper',sourcePageUrl:'https://www.rgpv.ac.in/',fileUrl:'https://www.rgpv.ac.in/paper.pdf',metadataVerified:true},query,SOURCES),null);
});
test('query planning favors low coverage, rotates subjects and respects cooldown',()=>{
  const now=Date.now(),subjects=[{...subject,coverage:9},{_id:'507f1f77bcf86cd799439012',name:'DBMS',coverage:0}];
  const first=planQueries(subjects,[],SOURCES,{limit:2,now});
  assert.equal(first.length,2);
  assert.equal(first[0].subjectName,'DBMS');
  assert.notEqual(first[0].subjectId,first[1].subjectId);
  const next=planQueries(subjects,[{_id:first[0].key,lastAttemptAt:new Date(now)}],SOURCES,{now});
  assert.ok(next.every(q=>q.key!==first[0].key));
  assert.deepEqual(planQueries(subjects,[],SOURCES,{tavilyEnabled:false,zenodoEnabled:false}),[]);
});
test('quota reserves atomically and refuses full budget',async()=>{
  let calls=0;
  const model={async findOneAndUpdate(filter,update,options){
    calls++;assert.equal(filter.used.$lt,320);assert.equal(update.$inc.used,1);
    if(options.upsert)throw Object.assign(new Error('duplicate'),{code:11000});
    return null;
  }};
  assert.deepEqual(await reserveQuota(model,'tavily',new Date('2026-12-01')), {allowed:false,limit:320});
  assert.equal(calls,2);
  await assert.rejects(reserveQuota(model,'toString'),/UNKNOWN_PROVIDER/);
});
test('Tavily uses only basic mode, bounded results and fixed endpoint',async()=>{
  const adapter=createTavilyAdapter({apiKey:'test',http:{async post(url,body,opts){
    assert.equal(url,'https://api.tavily.com/search');assert.equal(body.search_depth,'basic');assert.equal(body.auto_parameters,false);assert.equal(body.max_results,10);assert.equal(opts.maxRedirects,0);
    return {data:{results:[null,{title:'PDF',url:'https://commons.wikimedia.org/wiki/File:Network.pdf'},{title:'Category',url:'https://commons.wikimedia.org/wiki/Category:Network'}]}};
  },async get(url,opts){assert.equal(url,'https://commons.wikimedia.org/w/api.php');assert.equal(opts.params.titles,'File:Network.pdf');return {data:commonsFixture()};}}});
  const result=await adapter({...query,query:'Networks',domains:['ocw.mit.edu']});
  assert.equal(result.length,1);assert.equal(result[0].fileUrl,'https://upload.wikimedia.org/wikipedia/commons/a/ab/Network.pdf');
});
test('Zenodo ignores restricted records and non-PDF files',()=>{
  const record={id:123,metadata:{access_right:'open',title:'Notes',license:{id:'cc-by-4.0'},creators:[{name:'Author'}]},files:[{key:'a.pdf',size:12345,links:{self:'https://zenodo.org/api/files/a/a.pdf'}},{key:'a.zip',links:{self:'https://zenodo.org/a.zip'}}]};
  const result=parseZenodo({hits:{hits:[null,record,{...record,id:124,metadata:{...record.metadata,access_right:'restricted'}}]}});
  assert.equal(result.length,1);assert.equal(result[0].licenseHint,'CC-BY-4.0');
  assert.equal(makeCandidate(result[0],{...query,provider:'zenodo'},SOURCES).rightsStatus,'review_required');
});
test('dry run skips existing URLs and duplicates and saves no candidates',async()=>{
  let writes=0;
  const result=await runDiscovery({queries:[query],sources:SOURCES,adapters:{tavily:async()=>[raw,raw,{...raw,fileUrl:'https://ocw.mit.edu/old.pdf'}]},quotaModel:quotaModel(),claimQuery:async()=>true,releaseQuery:async()=>{},markQueryAttempt:async()=>true,existingUrls:{documents:new Set(['https://ocw.mit.edu/old.pdf']),pages:new Set()},saveCandidate:async(c,mode)=>{assert.equal(mode,'dry-run');if(mode==='discover')writes++;return true;},wait:async()=>{}});
  assert.equal(result.counts.eligible,1);assert.equal(result.counts.duplicates,2);assert.equal(result.counts.saved,0);assert.equal(writes,0);
});
test('run honors remaining candidate capacity and stops provider on 429',async()=>{
  const args={sources:SOURCES,quotaModel:quotaModel(),claimQuery:async()=>true,releaseQuery:async()=>{},markQueryAttempt:async()=>true,existingUrls:{documents:new Set(),pages:new Set()},saveCandidate:async()=>true,wait:async()=>{},mode:'discover'};
  const capped=await runDiscovery({...args,queries:[query],maxCandidates:1,adapters:{tavily:async()=>[raw,{...raw,fileUrl:'https://ocw.mit.edu/second.pdf'}]}});
  assert.equal(capped.counts.saved,1);
  let calls=0;
  const stopped=await runDiscovery({...args,queries:[query,{...query,key:'q2'}],adapters:{tavily:async()=>{calls++;throw {response:{status:429}};}}});
  assert.equal(calls,1);assert.deepEqual(stopped.providerStops,['tavily']);
});

test('shared source page does not suppress distinct document URLs',async()=>{
 const args={queries:[query],sources:SOURCES,quotaModel:quotaModel(),claimQuery:async()=>true,releaseQuery:async()=>{},markQueryAttempt:async()=>true,existingUrls:{documents:new Set(['https://ocw.mit.edu/a.pdf']),pages:new Set([raw.sourcePageUrl])},saveCandidate:async()=>true,wait:async()=>{}};
 const r=await runDiscovery({...args,adapters:{tavily:async()=>[{...raw,fileUrl:undefined},{...raw,fileUrl:'https://ocw.mit.edu/a.pdf'},{...raw,fileUrl:'https://ocw.mit.edu/b.pdf'}]}});
 assert.equal(r.counts.filtered,1);assert.equal(r.counts.duplicates,1);assert.equal(r.counts.eligible,1);
});
test('quota denial releases claim without marking cooldown or calling provider',async()=>{
 const events=[];
 const r=await runDiscovery({queries:[query],sources:SOURCES,quotaModel:{findOneAndUpdate:async()=>null},claimQuery:async()=>{events.push('claim');return 'token';},releaseQuery:async(q,t)=>{assert.equal(t,'token');events.push('release');},markQueryAttempt:async()=>{events.push('cooldown');return true;},existingUrls:{documents:new Set(),pages:new Set()},adapters:{tavily:async()=>{events.push('provider');return [];}},saveCandidate:async()=>true,wait:async()=>{}});
 assert.equal(r.counts.quotaDenied,1);assert.deepEqual(events,['claim','release']);
});

test('terminal search failure stops even another provider and reports safe code',async()=>{
 let second=0;
 const result=await runDiscovery({queries:[query,{...query,key:'second',provider:'zenodo'}],sources:SOURCES,adapters:{tavily:async()=>{throw {response:{status:503}};},zenodo:async()=>{second++;return [];}},quotaModel:quotaModel(),claimQuery:async()=>true,releaseQuery:async()=>{},markQueryAttempt:async()=>true,existingUrls:{documents:new Set(),pages:new Set()},saveCandidate:async()=>true,wait:async()=>{}});
 assert.equal(second,0);assert.equal(result.counts.failed,1);assert.deepEqual(result.issues,[{stage:'search_tavily',code:'SEARCH_PROVIDER_ERROR'}]);
});

function commonsFixture(){
 return {query:{pages:[{title:'File:Network.pdf',imageinfo:[{mime:'application/pdf',size:10000,url:'https://upload.wikimedia.org/wikipedia/commons/a/ab/Network.pdf',descriptionurl:'https://commons.wikimedia.org/wiki/File:Network.pdf',extmetadata:{LicenseUrl:{value:'https://creativecommons.org/licenses/by/4.0/'},Artist:{value:'<b>Author</b>'}}}]}]}};
}
test('Commons metadata rejects missing, non-PDF, oversized and restricted files',()=>{
 const {parseCommons,commonsTitle}=require('../services/ingestion/resourceMetadata');
 const valid=commonsFixture();
 assert.equal(parseCommons(valid)[0].licenseHint,'CC-BY-4.0');
 assert.equal(commonsTitle('https://commons.wikimedia.org/wiki/File:Network.pdf'),'File:Network.pdf');
 assert.equal(commonsTitle('https://upload.wikimedia.org/wikipedia/commons/a/ab/Network.pdf?x=1'),'File:Network.pdf');
 assert.equal(commonsTitle('https://commons.wikimedia.org/wiki/Category:Network'),null);
 for(const change of [{mime:'text/html'},{size:11000000},{extmetadata:{LicenseUrl:{value:'https://creativecommons.org/licenses/by-nc/4.0/'}}},{url:'https://evil.example/a.pdf'}]){
   const data=commonsFixture();Object.assign(data.query.pages[0].imageinfo[0],change);assert.deepEqual(parseCommons(data),[]);
 }
 assert.equal(makeCandidate({...raw,fileUrl:undefined},query,SOURCES),null);
});
test('planner reserves Zenodo opportunity and ignores generic subject labels',()=>{
 const plans=planQueries([subject,{...subject,_id:'other',name:'All subjects'}],[],SOURCES,{zenodoEnabled:true});
 assert.equal(plans[0].provider,'zenodo');
 assert.ok(plans.some(q=>q.provider==='tavily'));
 assert.ok(plans.every(q=>q.subjectName!=='All subjects'));
});
test('candidate cap limits one subject to four saved documents',async()=>{
 const r=await runDiscovery({queries:[query],sources:SOURCES,adapters:{tavily:async()=>Array.from({length:10},(_,i)=>({...raw,fileUrl:'https://ocw.mit.edu/'+i+'.pdf'}))},quotaModel:quotaModel(),claimQuery:async()=>true,releaseQuery:async()=>{},markQueryAttempt:async()=>true,existingUrls:{documents:new Set(),pages:new Set()},saveCandidate:async()=>true,wait:async()=>{},mode:'discover'});
 assert.equal(r.counts.saved,4);
});

test('exhausted local quota skips only that provider and releases claim',async()=>{
 const queries=[query,{...query,key:'other-tavily'},{...query,key:'zenodo',provider:'zenodo'}];
 const events=[];
 const result=await runDiscovery({queries,sources:SOURCES,quotaModel:{async findOneAndUpdate(filter){return filter._id.startsWith('zenodo:')?{used:1}:null;}},claimQuery:async q=>{events.push('claim:'+q.key);return q.key;},releaseQuery:async(q,t)=>{assert.equal(q.key,t);events.push('release:'+t);},markQueryAttempt:async q=>{events.push('mark:'+q.key);return true;},existingUrls:{documents:new Set(),pages:new Set()},adapters:{tavily:async()=>{assert.fail('exhausted provider called');},zenodo:async()=>{events.push('zenodo');return [];}},saveCandidate:async()=>true,wait:async()=>{}});
 assert.deepEqual(events,['claim:query-1','release:query-1','claim:zenodo','mark:zenodo','zenodo']);
 assert.equal(result.counts.quotaDenied,1);
 assert.equal(result.counts.successful,1);
 assert.deepEqual(result.providerStops,['tavily']);
});

test('Commons accepts digit-first hash paths in both direct and file-page results',async()=>{
 const {commonsTitle,parseCommons,resolveCommons}=require('../services/ingestion/resourceMetadata');
 const file='https://upload.wikimedia.org/wikipedia/commons/8/8b/Network.pdf';
 const page='https://commons.wikimedia.org/wiki/File:Network.pdf';
 assert.equal(commonsTitle(file),'File:Network.pdf');
 assert.equal(commonsTitle(file.replace('/8/','/g/')),null);
 assert.equal(commonsTitle(file.replace('upload.wikimedia.org','upload.wikimedia.org.evil.test')),null);
 const fixture=commonsFixture();
 fixture.query.pages[0].imageinfo[0].url=file;
 assert.equal(parseCommons(fixture)[0].fileUrl,file);
 const http={get:async(url,opts)=>{assert.equal(opts.params.titles,'File:Network.pdf');return {data:fixture};}};
 for(const candidateUrl of [file,page])assert.equal((await resolveCommons(http,[{url:candidateUrl}]))[0].fileUrl,file);
});
