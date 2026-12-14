'use strict';
const mongoose=require('mongoose');
const Candidate=require('../../models/discoveryCandidate');
const Note=require('../../models/note');
const Subject=require('../../models/subject');
const User=require('../../models/user');
const Fingerprint=require('../../models/contentFingerprint');
const {authorizeCandidate,MAX_NOTE_BYTES,fail}=require('./pdfPolicy');
const {fingerprintKeys}=require('./fingerprint.service');
const {createNoteSlug}=require('../../utils/slugify');
const COURSES=['B.Tech CSE','B.Tech IT','B.Tech ECE','B.Tech ME','MBA','BBA','MCA','BCA'];
const SEMESTERS=['I','II','III','IV','V','VI','VII','VIII','IX','X'];
function validateMapping(m){
 return Boolean(m?.subjectId&&COURSES.includes(m.course)&&SEMESTERS.includes(m.semester)&&m.reviewerId&&m.reviewedAt);
}
async function createPendingNote(candidateId,{env=process.env}={}){
 if(env.INGESTION_PENDING_NOTES_ENABLED!=='true')throw fail('PENDING_IMPORT_DISABLED');
 if(!/^[a-f0-9]{64}$/.test(candidateId)||!mongoose.isValidObjectId(env.INGESTION_SERVICE_USER_ID))throw fail('IMPORT_CONFIGURATION_REQUIRED');
 const session=await mongoose.startSession();
 let noteId;
 try{
   await session.withTransaction(async()=>{
     const existing=await Note.findOne({importCandidateId:candidateId}).session(session).select('_id').lean();
     if(existing){noteId=String(existing._id);return;}
     const c=await Candidate.findOne({_id:candidateId,status:'validated','classification.state':'complete'}).session(session).lean();
     if(!c)throw fail('IMPORT_NOT_READY');
     authorizeCandidate(c,{approvedSources:env.INGESTION_APPROVED_FETCH_SOURCES,disabledSources:env.INGESTION_DISABLED_SOURCES});
     const v=c.validation||{},a=c.classification||{},m=c.curriculum||{},r=c.rightsReview||{};
     if(r.aiProcessingAllowed!==true||a.fileHash!==v.fileHash||a.data?.lowConfidence!==false||v.requiresManualTextReview||!v.textHash||!Number.isSafeInteger(v.bytes)||v.bytes<1||v.bytes>MAX_NOTE_BYTES||!validateMapping(m))throw fail('IMPORT_REVIEW_REQUIRED');
     if(!await Subject.exists({_id:m.subjectId}).session(session))throw fail('CURRICULUM_NOT_FOUND');
     if(!await User.exists({_id:env.INGESTION_SERVICE_USER_ID,isServiceAccount:true,'roles.isDev':{$ne:true},'roles.isAdmin':{$ne:true},'roles.isModerator':{$ne:true}}).session(session))throw fail('SERVICE_USER_REQUIRED');
     // No silent bypass of incomplete legacy dedupe coverage.
     if(await Note.exists({status:{$ne:'rejected'},$or:[{'fingerprints.fileHash':{$exists:false}},{'fingerprints.fileHash':null},{'fingerprints.fileHash':''}]}).session(session))throw fail('LEGACY_FINGERPRINT_BACKFILL_REQUIRED');
     if(await Note.exists({$or:[{'fingerprints.fileHash':v.fileHash},{'fingerprints.textHash':v.textHash}]}).session(session))throw fail('DUPLICATE_CONTENT');
     for(const key of fingerprintKeys(v)){
       if(!await Fingerprint.exists({_id:key._id,ownerType:'candidate',ownerId:candidateId}).session(session))throw fail('FINGERPRINT_OWNERSHIP_REQUIRED');
     }
     const baseTitle=String(a.data.title||'').trim();
     if(!baseTitle||baseTitle.length>180)throw fail('IMPORT_TITLE_INVALID');
     let title=baseTitle;
     // Preserve the readable title when available; deterministic suffixes distinguish distinct PDFs.
     for(let i=0;await Note.exists({title}).session(session);i++){
       if(i>=10)throw fail('IMPORT_TITLE_COLLISION');
       const suffix=' ['+candidateId.slice(0,16)+(i?'-'+i:'')+']';
       title=baseTitle.slice(0,180-suffix.length)+suffix;
     }
     const slug=createNoteSlug(title,m.course,m.semester)+'-'+candidateId.slice(0,12);
     const [note]=await Note.create([{title,slug,description:a.data.description,subject:m.subjectId,course:m.course,semester:m.semester,uploadedBy:env.INGESTION_SERVICE_USER_ID,status:'pending',isVerified:false,importCandidateId:candidateId,
       provenance:{origin:'imported',rightsStatus:'verified',originalTitle:c.title,originalAuthor:c.originalAuthor,sourceName:c.sourceName,sourcePageUrl:c.sourcePageUrl,originalFileUrl:c.fileUrl,licenseId:r.licenseId,licenseUrl:r.licenseUrl,licenseEvidenceUrl:r.evidenceUrl,checkedAt:r.reviewedAt},
       fingerprints:{fileHash:v.fileHash,textHash:v.textHash,bytes:v.bytes,verifiedAt:v.validatedAt}}],{session});
     const moved=await Fingerprint.updateMany({_id:{$in:fingerprintKeys(v).map(k=>k._id)},ownerType:'candidate',ownerId:candidateId},{$set:{ownerType:'note',ownerId:String(note._id)}},{session});
     if(moved.modifiedCount!==fingerprintKeys(v).length)throw fail('FINGERPRINT_OWNERSHIP_REQUIRED');
     const result=await Candidate.updateOne({_id:candidateId,status:'validated'},{$set:{status:'pending_note',noteId:note._id}},{session});
     if(result.modifiedCount!==1)throw fail('IMPORT_STATE_LOST');
     noteId=String(note._id);
   });
   return {noteId,status:'pending'};
 }finally{await session.endSession();}
}
module.exports={createPendingNote,validateMapping,COURSES,SEMESTERS};
