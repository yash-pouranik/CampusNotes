'use strict';
const router=require('express').Router();
const mongoose=require('mongoose');
const Candidate=require('../models/discoveryCandidate');
const Subject=require('../models/subject');
const Note=require('../models/note');
const {LICENSES,authorizeCandidate}=require('../services/ingestion/pdfPolicy');
const {COURSES,SEMESTERS}=require('../services/ingestion/pendingNote.service');
const {canReviewImport}=require('../services/ingestion/noteVisibility');
const csrf=require('../services/ingestion/reviewCsrf');
router.use(csrf.requireReview,(req,res,next)=>canReviewImport(req.user)?next():res.sendStatus(403));
router.get('/',async(req,res,next)=>{
 try{
  const filter={status:{$in:['discovered','review','failed','validated','pending_note']}};
  if(req.query.id!==undefined){if(typeof req.query.id!=='string'||!/^[a-f0-9]{64}$/.test(req.query.id))return res.sendStatus(400);filter._id=req.query.id;}
  const legacy=req.query.legacy==='1';
  if(!legacy&&!req.query.id)filter.$or=[{metadataVerified:true},{status:{$in:['review','validated','pending_note']}}];
  const candidates=await Candidate.find(filter).sort({discoveredAt:-1}).limit(50).lean();
  const subjects=await Subject.find().select('_id name').sort({name:1}).lean();
  res.render('admin/ingestionReview',{title:'Imported resource review',showAds:false,candidates,legacy,subjects,courses:COURSES,semesters:SEMESTERS,licenses:Object.keys(LICENSES),csrf:csrf.token(req)});
 }catch(e){next(e);}
});
router.post('/',async(req,res)=>{
 if(!csrf.valid(req))return res.sendStatus(403);
 const b=req.body||{};
 if(typeof b.id!=='string'||!/^[a-f0-9]{64}$/.test(b.id))return res.sendStatus(400);
 try{
   const c=await Candidate.findOne({_id:b.id,status:{$in:['discovered','review','failed','validated','pending_note']}}).lean();
   if(!c)return res.sendStatus(404);
   const guard={_id:c._id,status:c.status,updatedAt:c.updatedAt};
   if(b.action==='reject'){
     if(c.status==='pending_note')throw new Error('USE_PENDING_NOTE_REVIEW');
     const result=await Candidate.updateOne(guard,{$set:{status:'rejected',rightsStatus:'restricted'}});
     if(result.modifiedCount!==1)throw new Error('REVIEW_STATE_CHANGED');
   }else if(b.action==='review'){
     if(!Object.hasOwn(LICENSES,b.licenseId)||!mongoose.isValidObjectId(b.subjectId)||!COURSES.includes(b.course)||!SEMESTERS.includes(b.semester)||!await Subject.exists({_id:b.subjectId}))throw new Error('INVALID_MAPPING');
     if(b.permission!=='yes'||b.aiPermission!=='yes'||typeof b.evidenceUrl!=='string'||typeof b.evidenceExcerpt!=='string'||b.evidenceExcerpt.length>2000)throw new Error('REVIEW_REQUIRED');
     const author=typeof b.author==='string'?b.author.trim().slice(0,500):'';
     const fileUrl=typeof b.fileUrl==='string'?b.fileUrl.trim().slice(0,2048):'';
     // A validated candidate cannot be retargeted to different bytes.
     if(['validated','pending_note'].includes(c.status)&&fileUrl!==c.fileUrl)throw new Error('VALIDATED_SOURCE_CHANGED');
     const rightsReview={reviewerId:req.user._id,reviewedAt:new Date(),fetchAllowed:true,redistributionAllowed:true,aiProcessingAllowed:true,licenseId:b.licenseId,licenseUrl:LICENSES[b.licenseId],evidenceUrl:b.evidenceUrl.trim().slice(0,2048),evidenceExcerpt:b.evidenceExcerpt.trim()};
     const updated={...c,fileUrl,originalAuthor:author,rightsStatus:'verified',rightsReview};
     authorizeCandidate(updated,{approvedSources:process.env.INGESTION_APPROVED_FETCH_SOURCES,disabledSources:process.env.INGESTION_DISABLED_SOURCES});
     if(c.status==='pending_note'){
       // Renewal cannot change the approved academic mapping or the validated file.
       if(String(c.curriculum?.subjectId)!==b.subjectId||c.curriculum?.course!==b.course||c.curriculum?.semester!==b.semester||!c.noteId||!c.validation?.fileHash)throw new Error('RENEWAL_IDENTITY_CHANGED');
       const session=await mongoose.startSession();
       try{
         await session.withTransaction(async()=>{
           const result=await Candidate.updateOne(guard,{$set:{originalAuthor:author,rightsStatus:'verified',rightsReview}},{session,runValidators:true});
           if(result.modifiedCount!==1)throw new Error('REVIEW_STATE_CHANGED');
           const synced=await Note.updateOne({_id:c.noteId,importCandidateId:c._id,status:'pending',isVerified:false,'provenance.origin':'imported','provenance.originalFileUrl':c.fileUrl,'fingerprints.fileHash':c.validation.fileHash,'fingerprints.textHash':c.validation.textHash,'fingerprints.bytes':c.validation.bytes,subject:c.curriculum.subjectId,course:c.curriculum.course,semester:c.curriculum.semester,'moderation.approvalState':{$nin:['queued','processing','reconcile']}},{$set:{'provenance.originalAuthor':author,'provenance.rightsStatus':'verified','provenance.licenseId':rightsReview.licenseId,'provenance.licenseUrl':rightsReview.licenseUrl,'provenance.licenseEvidenceUrl':rightsReview.evidenceUrl,'provenance.checkedAt':rightsReview.reviewedAt}},{session,runValidators:true});
           if(synced.modifiedCount!==1)throw new Error('RENEWAL_NOTE_BUSY_OR_CHANGED');
         });
       }finally{await session.endSession();}
     }else{
       const result=await Candidate.updateOne(guard,{$set:{fileUrl,originalAuthor:author,rightsStatus:'verified',rightsReview,curriculum:{subjectId:b.subjectId,course:b.course,semester:b.semester,reviewerId:req.user._id,reviewedAt:new Date()},...(c.status==='validated'?{}:{status:'review'})},$unset:{nextProcessingAt:1}},{runValidators:true});
       if(result.modifiedCount!==1)throw new Error('REVIEW_STATE_CHANGED');
     }
   }else return res.sendStatus(400);
   req.flash('success','Review recorded. No note was published.');
 }catch(e){req.flash('error',e.message==='REVIEW_STATE_CHANGED'?'Review state changed. Refresh and try again.':e.message==='RENEWAL_NOTE_BUSY_OR_CHANGED'?'Linked note is busy or changed. Resolve approval state before renewing rights.':'Review not saved. Check source permission, license evidence and academic mapping.');}
 return res.redirect(303,'/admin/ingestion-review');
});
module.exports=router;
