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
