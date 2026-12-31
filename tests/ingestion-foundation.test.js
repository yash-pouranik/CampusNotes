'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {canViewMq, requireMqAccess} = require('../services/ingestion/access');
const {createMonitor} = require('../services/ingestion/mqMonitor');
const {safeHttpUrl, publicAttribution} = require('../services/ingestion/provenance');

test('MQ authorization: dev/admin only; blocked user denied', () => {
  assert.equal(canViewMq({roles:{isDev:true}}), true);
  assert.equal(canViewMq({roles:{isAdmin:true}}), true);
  for (const user of [null, {}, {roles:{isModerator:true}}, {roles:{isDev:'true'}}, {roles:{isAdmin:true},isBlocked:true}]) assert.equal(canViewMq(user), false);
});
test('middleware fails closed and sets no-store', () => {
  for (const [authenticated,user,status] of [[false,{roles:{isDev:true}},401],[true,{roles:{isModerator:true}},403],[true,{roles:{isAdmin:true}},200]]) {
    let actual=200; const headers={}; let next=false;
    const res={set(k,v){headers[k]=v;return this},status(n){actual=n;return this},send(){return this}};
    requireMqAccess({isAuthenticated:()=>authenticated,user},res,()=>{next=true});
    assert.equal(actual,status);assert.equal(next,status===200);assert.equal(headers['Cache-Control'],'private, no-store');
  }
});
test('monitor reports counts only, caches and coalesces requests', async () => {
  let calls=0; const q={async getJobCounts(){calls++;return {waiting:2,failed:1,otp:'secret',email:'private'}}};
  const monitor=createMonitor([{name:'otpEmailQueue',queue:q},{name:'future',queue:null}]);
  const [a,b]=await Promise.all([monitor.snapshot(),monitor.snapshot()]);
  assert.deepEqual(a,b);assert.equal(calls,1);assert.equal(a.queues[0].counts.waiting,2);assert.equal(a.queues[1].status,'not_configured');assert.ok(!JSON.stringify(a).includes('secret'));await monitor.snapshot();assert.equal(calls,1);
});
test('monitor errors and hung calls never expose raw error or start duplicate hung reads', async () => {
  let calls=0;
  const monitor=createMonitor([{name:'bad',queue:{getJobCounts(){throw new Error('secret')}}},{name:'hung',queue:{getJobCounts(){calls++;return new Promise(()=>{})}}}],{ttlMs:0,timeoutMs:10});
  const a=await monitor.snapshot();await monitor.snapshot();assert.equal(calls,1);assert.equal(a.queues[0].status,'unavailable');assert.equal(a.queues[1].counts,null);assert.ok(!JSON.stringify(a).includes('secret'));
});
test('legacy and unverified notes are not relicensed',()=>{
  assert.equal(publicAttribution().license,'License not verified');
  assert.equal(publicAttribution({origin:'user_upload',licenseId:'CampusNotes',rightsStatus:'unknown'}).license,'License not verified');
  assert.equal(publicAttribution({origin:'imported',licenseId:'CC BY',rightsStatus:'verified'}).license,'License not verified');
});
test('verified external attribution retains original license; unsafe href rejected',()=>{
  const a=publicAttribution({origin:'imported',sourceName:'University',sourcePageUrl:'https://example.edu/notes',licenseId:'CC BY 4.0',licenseUrl:'https://creativecommons.org/licenses/by/4.0/',licenseEvidenceUrl:'https://example.edu/license',rightsStatus:'verified'});
  assert.equal(a.license,'CC BY 4.0');assert.equal(a.sourceName,'University');assert.equal(safeHttpUrl('javascript:alert(1)'),null);assert.equal(safeHttpUrl('https://user:pass@example.com'),null);
});
