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

test('legacy Cloudinary URLs permit encoded filenames and versioned historic PDF paths only',()=>{
 const base='https://res.cloudinary.com/test/';
 const encoded=base+'raw/upload/v123/campusNotes/Unit%201%20%E2%80%93%20SQL.pdf';
 const historic=base+'image/upload/v123/trekStay_DEV/old.pdf';
 for(const v of [encoded,historic]){
   assert.equal(cloudUrl(v,['test'],{legacy:true}).href,v);
   assert.throws(()=>cloudUrl(v,['test']),/COMMUNITY_URL_INVALID/);
   assert.throws(()=>cloudUrl(v,['other'],{legacy:true}),/COMMUNITY_URL_INVALID/);
 }
 for(const tail of ['raw/upload/v123/campusNotes/%2e%2e/x.pdf','raw/upload/v123/campusNotes/sub/../x.pdf','raw/upload/v123/campusNotes/x%2Fy.pdf','raw/upload/v123/campusNotes/x%5Cy.pdf','raw/upload/v123/campusNotes/x%252fy.pdf','raw/upload/v123/campusNotes/x%00.pdf','raw/upload/v123/campusNotes/x%ZZ.pdf','raw/upload/v123/campusNotes/x%3Fy.pdf','image/upload/v123/trekStay_DEV/old.jpg','image/upload/trekStay_DEV/old.pdf','image/upload/v123/avatars/old.pdf','image/upload/f_pdf/v123/trekStay_DEV/old.pdf','image/upload/v123/trekStay_DEV/sub/old.pdf']){
   assert.throws(()=>cloudUrl(base+tail,['test'],{legacy:true}),/COMMUNITY_URL_INVALID/);
 }
 assert.throws(()=>cloudUrl('https://drive.google.com/file/d/abc/view',['test'],{legacy:true}),/COMMUNITY_URL_INVALID/);
});

test('drain backfill continues across failures and stops on empty eligible batch',async()=>{
 const {drainBackfill}=require('../services/ingestion/communityFingerprintCore');
 const queue=[[{noteId:'a',status:'fingerprinted'},{noteId:'b',status:'failed',code:'COMMUNITY_URL_INVALID'}],[{noteId:'c',status:'duplicate'}],[]];
 const progress=[];
 const result=await drainBackfill({runBatch:async()=>queue.shift(),onBatch:b=>progress.push(b)});
 assert.equal(result.batches,2);
 assert.equal(result.stopReason,'no_eligible_notes');
 assert.deepEqual(result.counts,{fingerprinted:1,duplicate:1,skipped:0,failed:1});
 assert.deepEqual(result.failures,[{noteId:'b',code:'COMMUNITY_URL_INVALID'}]);
 assert.equal(progress.length,2);
});
test('drain backfill stops on repeated record or bounded batch count',async()=>{
 const {drainBackfill}=require('../services/ingestion/communityFingerprintCore');
 const repeated=await drainBackfill({runBatch:async()=>[{noteId:'a',status:'skipped'}]});
 assert.equal(repeated.batches,2);
 assert.equal(repeated.stopReason,'repeated_note');
 const limited=await drainBackfill({maxBatches:1,runBatch:async()=>[{noteId:'b',status:'fingerprinted'}]});
 assert.equal(limited.stopReason,'batch_limit');
});

test('legacy Drive downloads require exact reviewed note and never forward credentials to redirects',()=>{
 const {driveFile,driveDownload}=require('../services/ingestion/legacyDrive');
 const id='abc1234567890',note={_id:'note1',fileUrl:'https://drive.google.com/file/d/'+id+'/view?usp=sharing&resourcekey=key123',provenance:{origin:'legacy_unknown'}};
 assert.equal(driveFile(note.fileUrl).id,id);
 assert.throws(()=>driveDownload(note,{}),/LEGACY_DRIVE_REVIEW_REQUIRED/);
 const d=driveDownload(note,{INGESTION_DRIVE_LEGACY_NOTE_IDS:'note1',INGESTION_DRIVE_API_KEY:'test'});
 assert.equal(d.url.href,'https://www.googleapis.com/drive/v3/files/'+id+'?alt=media');
 assert.equal(d.headers['X-Goog-Api-Key'],'test');
 assert.equal(d.headers['X-Goog-Drive-Resource-Keys'],id+'/key123');
 assert.throws(()=>d.validateUrl('https://evil.example/'),/COMMUNITY_REDIRECT_DENIED/);
 assert.throws(()=>driveFile('https://drive.google.com.evil.example/file/d/'+id+'/view'),/LEGACY_DRIVE_URL_INVALID/);
 assert.throws(()=>driveDownload({...note,provenance:{origin:'user_upload'}},{INGESTION_DRIVE_LEGACY_NOTE_IDS:'note1',INGESTION_DRIVE_API_KEY:'test'}),/LEGACY_DRIVE_REVIEW_REQUIRED/);
});

test('description handoff retries retained failed BullMQ IDs and preserves active deduplication',async()=>{
 const {ensureHandoffScheduled}=require('../services/ingestion/descriptionHandoff');
 let retries=0;
 const job={getState:async()=> 'failed',retry:async(state,opts)=>{assert.equal(state,'failed');assert.deepEqual(opts,{resetAttemptsMade:true,resetAttemptsStarted:true});retries++;}};
 await ensureHandoffScheduled(job);
 assert.equal(retries,1);
 for(const state of ['waiting','active','delayed','prioritized','paused','completed'])await ensureHandoffScheduled({...job,getState:async()=>state});
 assert.equal(retries,1);
 await assert.rejects(ensureHandoffScheduled({...job,getState:async()=> 'unknown'}),/DESCRIPTION_HANDOFF_STATE_UNKNOWN/);
});

test('description handoff tolerates concurrent recovery but does not acknowledge retry failure',async()=>{
 const {ensureHandoffScheduled}=require('../services/ingestion/descriptionHandoff');
 let states=['failed','active'];
 const failure=new Error('retry failed');
 const job={getState:async()=>states.shift(),retry:async()=>{throw failure;}};
 await ensureHandoffScheduled(job);
 states=['failed','failed'];
 await assert.rejects(ensureHandoffScheduled(job),failure);
});

test('fingerprint description write only replaces the placeholder at commit time',async()=>{
 const {PLACEHOLDER,saveHandoffDescription}=require('../services/ingestion/descriptionHandoff');
 const note={_id:'note',fileUrl:'https://example.test/file.pdf',description:PLACEHOLDER};
 const row={...note,description:'Student edit'};
 const Note={async updateOne(filter,update,opts){
   assert.deepEqual(filter,{_id:note._id,fileUrl:note.fileUrl,description:PLACEHOLDER,'provenance.origin':'user_upload',status:{$in:['pending','approved']},'fingerprints.scanState':'passed'});
   assert.equal(opts.runValidators,true);
   if(row.description!==filter.description)return {modifiedCount:0};
   row.description=update.$set.description;
   return {modifiedCount:1};
 }};
 assert.equal(await saveHandoffDescription(Note,note,'AI text'),false);
 assert.equal(row.description,'Student edit');
 row.description=PLACEHOLDER;
 assert.equal(await saveHandoffDescription(Note,note,' AI text '),true);
 assert.equal(row.description,'AI text');
});
