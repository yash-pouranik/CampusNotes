'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {processBatch}=require('../services/ingestion/orchestrationCore');
const {canControl,csrfToken,validCsrf,performAction}=require('../services/ingestion/mqControls');
test('processing is bounded and skips validation for already validated candidate',async()=>{
 const calls=[];
 const counts=await processBatch({candidates:[{_id:'a',status:'validated'},{_id:'b',status:'discovered'},{_id:'c'}],runId:'r',markAttempt:async()=>true,validate:async id=>calls.push('validate:'+id),classify:async id=>calls.push('classify:'+id)});
 assert.deepEqual(calls,['classify:a','validate:b','classify:b']);assert.equal(counts.classified,2);
});
test('duplicate skips AI; quota exhaustion stops batch',async()=>{
 let ai=0;
 const counts=await processBatch({candidates:[{_id:'a'},{_id:'b',status:'validated'}],runId:'r',markAttempt:async()=>true,validate:async()=>{throw {code:'DUPLICATE_CONTENT'};},classify:async()=>{ai++;throw {code:'AI_BUDGET_EXHAUSTED'};}});
 assert.equal(ai,1);assert.equal(counts.duplicates,1);assert.equal(counts.deferred,1);
});
test('pause prevents new stage after validation',async()=>{
 let paused=false,ai=0;
 const counts=await processBatch({candidates:[{_id:'a'}],runId:'r',markAttempt:async()=>true,validate:async()=>{paused=true;},classify:async()=>{ai++;},isPaused:async()=>paused});
 assert.equal(ai,0);assert.equal(counts.deferred,1);
});
test('Dev-only control and session CSRF',()=>{
 assert.equal(canControl({roles:{isAdmin:true}}),false);
 assert.equal(canControl({roles:{isDev:true},isBlocked:true}),false);
 const req={user:{roles:{isDev:true}},session:{},body:{}};
 req.body._csrf=csrfToken(req);assert.equal(validCsrf(req),true);
 req.body._csrf='a'.repeat(63);assert.equal(validCsrf(req),false);
 assert.equal(csrfToken({user:{roles:{isAdmin:true}},session:{}}),null);
});
test('pause both queues; disabled/paused guard; retry is a new bounded discovery',async()=>{
 const calls=[];let paused=false;
 const d={pause:async()=>{paused=true;calls.push('pause:d');},resume:async()=>{paused=false;calls.push('resume:d');},isPaused:async()=>paused};
 const p={pause:async()=>calls.push('pause:p'),resume:async()=>calls.push('resume:p')};
 const args={discoveryQueue:d,processingQueue:p,enabled:true,enqueueManual:async mode=>calls.push(mode),latestFailed:async()=>({mode:'discover'})};
 await performAction('pause',args);await assert.rejects(performAction('discover',args),/INGESTION_PAUSED/);
 await performAction('resume',args);await performAction('retry',args);
 assert.deepEqual(calls,['pause:d','pause:p','resume:p','resume:d','discover']);
 await assert.rejects(performAction('discover',{...args,enabled:false}),/INGESTION_DISABLED/);
});

test('Resume remains available with discovery disabled',async()=>{
 const calls=[];
 const args={enabled:false,discoveryQueue:{resume:async()=>calls.push('discovery')},processingQueue:{resume:async()=>calls.push('processing')}};
 await performAction('resume',args);
 assert.deepEqual(calls,['processing','discovery']);
 for(const action of ['discover','dry-run','retry'])await assert.rejects(performAction(action,args),/INGESTION_DISABLED/);
});

test('terminal validation failure stops sweep and reports stage',async()=>{
 const calls=[],issues=[];
 const counts=await processBatch({candidates:[{_id:'a'},{_id:'b'}],runId:'r',markAttempt:async()=>true,validate:async id=>{calls.push(id);throw {code:'FETCH_TIMEOUT'};},classify:async()=>assert.fail('AI must not run'),onIssue:i=>issues.push(i)});
 assert.deepEqual(calls,['a']);assert.equal(counts.failed,1);
 assert.deepEqual(issues,[{stage:'pdf_validation',code:'FETCH_TIMEOUT'}]);
});
test('completed work remains counted when pending insertion fails',async()=>{
 const issues=[],calls=[];
 const counts=await processBatch({candidates:[{_id:'a',status:'validated'},{_id:'b',status:'validated'}],runId:'r',markAttempt:async()=>true,validate:async()=>{},classify:async id=>calls.push(id),createPending:async()=>{throw {code:'SERVICE_USER_REQUIRED'};},onIssue:i=>issues.push(i)});
 assert.deepEqual(calls,['a']);assert.equal(counts.classified,1);assert.equal(counts.failed,1);assert.deepEqual(issues,[{stage:'pending_note',code:'SERVICE_USER_REQUIRED'}]);
});

test('health requires fresh observed heartbeat and registered unpaused scheduler',()=>{
 const {heartbeatStatus,schedulerStatus}=require('../services/ingestion/healthMonitor');
 const now=1700000000000;
 assert.equal(heartbeatStatus(null,now),'not_observed');
 assert.equal(heartbeatStatus({at:new Date(now-46000),state:'ready'},now),'stale');
 assert.equal(heartbeatStatus({at:new Date(now),state:'stopped'},now),'stopped');
 assert.equal(heartbeatStatus({at:new Date(now),state:'degraded'},now),'degraded');
 assert.equal(heartbeatStatus({at:new Date(now),state:'ready'},now),'ready');
 const good={enabled:true,registered:true,nextAt:new Date(now+100000),paused:false,worker:'ready',now};
 assert.equal(schedulerStatus(good),'ready');
 assert.equal(schedulerStatus({...good,enabled:false}),'unexpected_schedule');
 assert.equal(schedulerStatus({...good,enabled:false,registered:false}),'disabled');
 assert.equal(schedulerStatus({...good,registered:false}),'not_registered');
 assert.equal(schedulerStatus({...good,paused:true}),'paused');
 assert.equal(schedulerStatus({...good,worker:'stale'}),'worker_unavailable');
 assert.equal(schedulerStatus({...good,nextAt:new Date(now-360000)}),'overdue');
});

test('process-reviewed enqueues no discovery and honors processing controls',async()=>{
 const calls=[];const args={enabled:false,processingEnabled:true,processingQueue:{isPaused:async()=>false},enqueueReviewed:async()=>calls.push('process'),enqueueManual:async()=>assert.fail('No discovery')};
 await performAction('process-reviewed',args);assert.deepEqual(calls,['process']);
 await assert.rejects(performAction('process-reviewed',{...args,processingEnabled:false}),/PROCESSING_DISABLED/);
 await assert.rejects(performAction('process-reviewed',{...args,processingQueue:{isPaused:async()=>true}}),/INGESTION_PAUSED/);
});

test('retry excludes worker events and preserves dry-run mode',async()=>{
 const {latestFailedDiscovery}=require('../services/ingestion/mqControls');
 const Model={findOne(filter){
   assert.deepEqual(filter,{queue:'discovery',jobName:'discover',mode:{$in:['discover','dry-run']},status:{$in:['failed','interrupted']}});
   return {sort(order){assert.deepEqual(order,{startedAt:-1});return this;},select(field){assert.equal(field,'mode');return this;},lean:async()=>({mode:'dry-run'})};
 }};
 const calls=[];
 const args={enabled:true,discoveryQueue:{isPaused:async()=>false},enqueueManual:async mode=>calls.push(mode),latestFailed:()=>latestFailedDiscovery(Model)};
 await performAction('retry',args);
 assert.deepEqual(calls,['dry-run']);
 await assert.rejects(performAction('retry',{...args,latestFailed:async()=>({jobName:'worker-event'})}),/NO_FAILED_DISCOVERY/);
 assert.deepEqual(calls,['dry-run']);
});
