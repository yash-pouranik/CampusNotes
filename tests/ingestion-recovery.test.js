'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {cloudUrl,missingFingerprint}=require('../services/ingestion/communityFingerprintCore');
const {recoveryIntent}=require('../services/ingestion/approvalRecovery');
test('community fingerprint fetch allows only configured Cloudinary raw paths',()=>{
 const valid='https://res.cloudinary.com/test/raw/upload/v123/campusNotes/a.pdf';
 assert.equal(cloudUrl(valid,['test']).href,valid);
 for(const v of [valid.replace('test','other'),valid.replace('https:','http:'),valid.replace('res.cloudinary.com','evil.example'),valid+'?x=1',valid.replace('/raw/','/image/'),valid.replace('campusNotes','avatars'),valid.replace('a.pdf','%2e%2e/secret.pdf')])assert.throws(()=>cloudUrl(v,['test']),/COMMUNITY_URL_INVALID/);
 assert.equal(missingFingerprint().$or.length,3);
});
test('recovery targets only pending import and its own recorded asset',()=>{
 const id='a'.repeat(24),token='b'.repeat(32);
 const note={_id:id,status:'pending',isVerified:false,provenance:{origin:'imported'},moderation:{approvalState:'reconcile',approvalToken:token,assetPublicId:'campusNotes/imported/'+id+'-'+token+'.pdf',assetCloudName:'test'}};
 assert.equal(recoveryIntent(note).publicId,note.moderation.assetPublicId);
 assert.throws(()=>recoveryIntent({...note,status:'approved'}),/RECOVERY_NOT_ELIGIBLE/);
 assert.throws(()=>recoveryIntent({...note,fileUrl:'https://example.org/a.pdf'}),/RECOVERY_NOT_ELIGIBLE/);
 assert.throws(()=>recoveryIntent({...note,moderation:{...note.moderation,assetPublicId:'campusNotes/community/a.pdf'}}),/RECOVERY_INTENT_INVALID/);
});
