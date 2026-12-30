'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {isPublic,canReview,canReviewImport,publicNotes}=require('../services/ingestion/noteVisibility');
const {issueIntent,validAssetUrl,verifyCommunityUpload}=require('../services/ingestion/communityUpload');
const {hasHeadroom}=require('../services/ingestion/approvedStorage');
const {MAX_NOTE_BYTES}=require('../services/ingestion/pdfPolicy');
test('pending and rejected records cannot be publicly read',()=>{
 for(const status of ['pending','rejected'])for(const isVerified of [true,false,undefined]){
  assert.equal(isPublic({status,isVerified}),false);
  assert.equal(isPublic({status,isVerified,provenance:{origin:'imported'}}),false);
 }
 assert.equal(isPublic({status:'approved',isVerified:true,provenance:{origin:'imported'}}),true);
 assert.equal(isPublic({status:'approved',isVerified:false}),false);
 assert.equal(isPublic({isVerified:true}),true);
 assert.equal(isPublic({}),true);
 assert.equal(isPublic({provenance:{origin:'imported'},isVerified:true}),false);
 assert.equal(publicNotes().$and.length,3);
});
test('moderator cannot approve imported notes; blocked roles cannot review',()=>{
 assert.equal(canReview({roles:{isModerator:true}}),true);
 assert.equal(canReviewImport({roles:{isModerator:true}}),false);
 assert.equal(canReviewImport({roles:{isDev:true}}),true);
 assert.equal(canReviewImport({roles:{isAdmin:true}}),true);
 assert.equal(canReviewImport({isBlocked:true,roles:{isDev:true}}),false);
});
test('storage credit check requires measurable headroom',()=>{
 assert.equal(hasHeadroom({credits:{usage:10,limit:25}}),true);
 assert.equal(hasHeadroom({credits:{usage:20,limit:25}}),false);
 assert.equal(hasHeadroom({}),false);
 assert.equal(hasHeadroom({credits:{usage:0,limit:0}}),false);
 assert.equal(hasHeadroom({credits:{usage:-1,limit:25}}),false);
});
test('community upload binds asset URL to account and user; enforces verified size',async()=>{
 const user={_id:'507f1f77bcf86cd799439011',verification:{verified:true}};
 const account={cloud_name:'testcloud',api_key:'test',api_secret:'test-secret'};
 const {intent,payload}=issueIntent(user,account,1000);
 const fileUrl='https://res.cloudinary.com/testcloud/raw/upload/v123/'+intent.publicId;
 assert.equal(payload.overwrite,'false');
 assert.equal(validAssetUrl(fileUrl,intent),true);
 assert.equal(validAssetUrl(fileUrl.replace('testcloud','other'),intent),false);
 assert.equal(validAssetUrl(fileUrl.replace('res.cloudinary.com','evil.example'),intent),false);
 const http={get:async()=>({data:{public_id:intent.publicId,resource_type:'raw',type:'upload',bytes:MAX_NOTE_BYTES,secure_url:fileUrl}})};
 const args={user,intent,fileUrl,consent:true,accounts:[account],http,now:2000};
 const saved=await verifyCommunityUpload(args);
 assert.equal(saved.bytes,MAX_NOTE_BYTES);
 await assert.rejects(verifyCommunityUpload({...args,consent:false}),/CONTRIBUTOR_CONSENT_REQUIRED/);
 await assert.rejects(verifyCommunityUpload({...args,user:{...user,_id:'another'}}),/UPLOAD_INTENT_INVALID/);
 await assert.rejects(verifyCommunityUpload({...args,now:intent.expiresAt+1}),/UPLOAD_INTENT_INVALID/);
 const oversized={get:async()=>({data:{public_id:intent.publicId,resource_type:'raw',type:'upload',bytes:MAX_NOTE_BYTES+1,secure_url:fileUrl}})};
 await assert.rejects(verifyCommunityUpload({...args,http:oversized}),/UPLOAD_ASSET_INVALID/);
});

test('preflight verifies complete selected Cloudinary account without calling providers',()=>{
 const {spawnSync}=require('node:child_process');
 const path=require('node:path');
 const script=path.join(__dirname,'../scripts/ingestion-preflight.js');
 const env={PATH:process.env.PATH,INGESTION_CLOUDINARY_FREE_CONFIRMED:'true',INGESTION_CLOUDINARY_ACCOUNT:'selected',CLOUD1_NAME:'selected',CLOUD1_KEY:'test-key',CLOUD1_SECRET:'test-secret'};
 for(const [changes,ready] of [[{},true],[{CLOUD1_SECRET:''},false],[{CLOUD1_KEY:''},false],[{INGESTION_CLOUDINARY_ACCOUNT:'other'},false],[{INGESTION_CLOUDINARY_ACCOUNT:'invalid.name',CLOUD1_NAME:'invalid.name'},false]]){
   const r=spawnSync(process.execPath,[script],{encoding:'utf8',env:{...env,...changes},cwd:__dirname,timeout:10000});
   assert.equal(r.status,1); // No DB or Redis credentials: preflight remains blocked.
   const output=JSON.parse(r.stdout);
   assert.equal(output.importStorageConfigured,ready);
   assert.equal(output.blockers.includes('IMPORT_STORAGE_NOT_CONFIGURED'),!ready);
   assert.ok(!r.stdout.includes('test-secret')&&!r.stdout.includes('test-key'));
 }
});

test('Study Hubs apply public visibility to course, keyword and fallback queries',async t=>{
 const router=require('../routes/hubs');
 const Note=require('../models/note');
 const Subject=require('../models/subject');
 const handler=router.stack.find(layer=>layer.route?.path==='/hub/:slug').route.stack[0].handle;
 const queries=[];
 t.mock.method(Note,'find',filter=>{
   queries.push(filter);
   return {populate(){return this;},sort(){return this;},limit(){return this;},lean:async()=>[]};
 });
 t.mock.method(Subject,'find',()=>({select(){return this;},lean:async()=>[]}));
 const res={render(view,data){assert.equal(view,'notes/hub');assert.deepEqual(data.notes,[]);},status(){assert.fail('unexpected error response');}};
 await handler({params:{slug:'btech-cse-notes'}},res);
 await handler({params:{slug:'dbms-notes-pyqs'}},res);
 assert.equal(queries.length,3);
 for(const filter of queries)assert.deepEqual(filter.$and,publicNotes().$and);
 assert.equal(queries[0].course,'B.Tech CSE');
 assert.ok(queries[1].$or.length>0);
 assert.deepEqual(queries[2],publicNotes());
});
