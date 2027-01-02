'use strict';
const mongoose=require('mongoose');
const fs=require('node:fs/promises');
const os=require('node:os');
const path=require('node:path');
const Note=require('../../models/note');
const User=require('../../models/user');
const Candidate=require('../../models/discoveryCandidate');
const Fingerprint=require('../../models/contentFingerprint');
const {canReviewImport}=require('./noteVisibility');
const {authorizeCandidate,fail}=require('./pdfPolicy');
const {fetchPdf}=require('./securePdfFetch');
const {inspectPdf}=require('./pdfInspection');
const {rightsSnapshot}=require('./pdfValidation.service');
const {fingerprintKeys}=require('./fingerprint.service');
const {missingFingerprint}=require('./communityFingerprintCore');
const {accountFromEnv,checkUsage,uploadApproved}=require('./approvedStorage');
const STORAGE_CAP=500*1024*1024;
async function approveImport(noteId,token,{env=process.env}={}){
 if(!mongoose.isValidObjectId(noteId)||!/^[a-f0-9]{32}$/.test(token))throw fail('APPROVAL_INPUT_INVALID');
 const filter={_id:noteId,status:'pending',isVerified:false,'provenance.origin':'imported','moderation.approvalToken':token};
 const n=await Note.findOneAndUpdate({...filter,'moderation.approvalState':'queued'},{$set:{'moderation.approvalState':'processing'}},{new:true}).lean();
 if(!n)return {status:'skipped'};
 let temp,uploadStarted=false;
 try{
   if(env.INGESTION_IMPORT_APPROVAL_ENABLED!=='true'||env.INGESTION_SCANNER_ISOLATED_CONFIRMED!=='true'||env.INGESTION_LOCAL_PROCESSOR_ENABLED!=='true')throw fail('APPROVAL_DISABLED');
   const reviewer=await User.findById(n.moderation.reviewerId).select('roles isBlocked').lean();
   if(!canReviewImport(reviewer))throw fail('APPROVER_REVOKED');
   const c=await Candidate.findOne({_id:n.importCandidateId,status:'pending_note',noteId:n._id}).lean();
   if(!c)throw fail('CANDIDATE_NOT_READY');
   const policy={approvedSources:env.INGESTION_APPROVED_FETCH_SOURCES,disabledSources:env.INGESTION_DISABLED_SOURCES};
   const source=authorizeCandidate(c,policy);
   if(n.provenance.rightsStatus!=='verified'||n.provenance.licenseId!==c.rightsReview.licenseId||n.provenance.licenseUrl!==c.rightsReview.licenseUrl||n.provenance.licenseEvidenceUrl!==c.rightsReview.evidenceUrl||String(n.provenance.checkedAt)!==String(c.rightsReview.reviewedAt)||(n.provenance.originalAuthor||'')!==(c.originalAuthor||'')||n.provenance.originalFileUrl!==c.fileUrl||n.provenance.sourcePageUrl!==c.sourcePageUrl||n.fingerprints.fileHash!==c.validation.fileHash||n.fingerprints.textHash!==c.validation.textHash||n.fingerprints.bytes!==c.validation.bytes||String(n.subject)!==String(c.curriculum?.subjectId)||n.course!==c.curriculum?.course||n.semester!==c.curriculum?.semester)throw fail('APPROVAL_SOURCE_CHANGED');
   const account=accountFromEnv(env);
   const totals=await Note.aggregate([{$match:{'provenance.origin':'imported',$or:[{status:'approved'},{'moderation.approvalState':{$in:['processing','reconcile']}}]}},{$group:{_id:null,bytes:{$sum:'$fingerprints.bytes'}}}]);
   if((totals[0]?.bytes||0)>STORAGE_CAP)throw fail('IMPORT_STORAGE_CAP');
   temp=await fs.mkdtemp(path.join(os.tmpdir(),'cn-approve-'));await fs.chmod(temp,0o700);
   const filePath=path.join(temp,'source.pdf');
   const downloaded=await fetchPdf({url:c.fileUrl,source,destination:filePath});
   if(downloaded.fileHash!==n.fingerprints.fileHash||downloaded.bytes!==n.fingerprints.bytes)throw fail('APPROVAL_SOURCE_CHANGED');
   const inspected=await inspectPdf(filePath);
   if(inspected.textHash!==n.fingerprints.textHash||inspected.requiresManualTextReview)throw fail('APPROVAL_TEXT_CHANGED');
   if(await Note.exists({status:{$ne:'rejected'},...missingFingerprint()}))throw fail('LEGACY_FINGERPRINT_BACKFILL_REQUIRED');
   if(await Note.exists({_id:{$ne:n._id},$or:[{'fingerprints.fileHash':n.fingerprints.fileHash},{'fingerprints.textHash':n.fingerprints.textHash}]}))throw fail('DUPLICATE_CONTENT');
   for(const k of fingerprintKeys(n.fingerprints))if(!await Fingerprint.exists({_id:k._id,ownerType:'note',ownerId:String(n._id)}))throw fail('FINGERPRINT_OWNERSHIP_REQUIRED');
   await checkUsage(account);
   const current=await Candidate.findOne({_id:c._id,status:'pending_note',noteId:n._id}).lean();
   if(!current||rightsSnapshot(current)!==rightsSnapshot(c))throw fail('APPROVAL_RIGHTS_CHANGED');
   authorizeCandidate(current,policy);
   const latestReviewer=await User.findById(n.moderation.reviewerId).select('roles isBlocked').lean();
   if(!canReviewImport(latestReviewer))throw fail('APPROVER_REVOKED');
   const publicId='campusNotes/imported/'+String(n._id)+'-'+token+'.pdf';
   const intent=await Note.updateOne({...filter,'moderation.approvalState':'processing'},{$set:{'moderation.assetPublicId':publicId,'moderation.assetCloudName':account.name}});
   if(intent.modifiedCount!==1)throw fail('APPROVAL_STATE_LOST');
   uploadStarted=true;
   const asset=await uploadApproved({account,filePath,publicId,expectedBytes:downloaded.bytes});
   const session=await mongoose.startSession();
   try{
     await session.withTransaction(async()=>{
       const latest=await Candidate.findOne({_id:c._id,status:'pending_note',noteId:n._id}).session(session).lean();
       if(!latest||rightsSnapshot(latest)!==rightsSnapshot(c))throw fail('APPROVAL_RIGHTS_CHANGED');
       authorizeCandidate(latest,policy);
       const saved=await Note.updateOne({...filter,'moderation.approvalState':'processing'},{$set:{fileUrl:asset.fileUrl,status:'approved',isVerified:true,'moderation.approvalState':'complete','moderation.reviewedAt':new Date()},$unset:{'moderation.errorCode':1}},{session,runValidators:true});
       if(saved.modifiedCount!==1)throw fail('APPROVAL_STATE_LOST');
       const done=await Candidate.updateOne({_id:c._id,status:'pending_note'},{$set:{status:'published'}},{session});
       if(done.modifiedCount!==1)throw fail('APPROVAL_STATE_LOST');
     });
   }finally{await session.endSession();}
   if(env.CLOUDINARY_PROTECT_FILES==='true'){
     // Approval stands if this fails; scripts/protect-files.js --apply picks the file up later.
     try{await require('../fileAccess').moveNoteFile(Note,asset.fileUrl,'authenticated');}
     catch{console.warn('Could not protect imported file; run scripts/protect-files.js --apply');}
   }
   return {status:'approved'};
 }catch(e){
   // Do not retry an uncertain upload or discard the asset intent. Operator reconciles by exact account/public ID.
   const errorCode=typeof e?.code==='string'&&/^[A-Z_]{3,60}$/.test(e.code)?e.code:'APPROVAL_FAILED';
   await Note.updateOne({...filter,'moderation.approvalState':'processing'},{$set:{'moderation.approvalState':uploadStarted?'reconcile':'failed','moderation.errorCode':errorCode}});
   throw fail(errorCode);
 }finally{if(temp)await fs.rm(temp,{recursive:true,force:true});}
}
module.exports={approveImport,STORAGE_CAP};
