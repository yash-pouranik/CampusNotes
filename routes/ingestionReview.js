'use strict';
const router=require('express').Router();
const mongoose=require('mongoose');
const Candidate=require('../models/discoveryCandidate');
const Subject=require('../models/subject');
const {LICENSES,authorizeCandidate}=require('../services/ingestion/pdfPolicy');
const {COURSES,SEMESTERS}=require('../services/ingestion/pendingNote.service');
const {canReviewImport}=require('../services/ingestion/noteVisibility');
const csrf=require('../services/ingestion/reviewCsrf');
router.use(csrf.requireReview,(req,res,next)=>canReviewImport(req.user)?next():res.sendStatus(403));
router.get('/',async(req,res,next)=>{
 try{
  const candidates=await Candidate.find({status:{$in:['discovered','review','failed','validated']}}).sort({discoveredAt:-1}).limit(50).lean();
  const subjects=await Subject.find().select('_id name').sort({name:1}).lean();
  res.render('admin/ingestionReview',{title:'Imported resource review',showAds:false,candidates,subjects,courses:COURSES,semesters:SEMESTERS,licenses:Object.keys(LICENSES),csrf:csrf.token(req)});
 }catch(e){next(e);}
});
router.post('/',async(req,res)=>{
 if(!csrf.valid(req))return res.sendStatus(403);
 const b=req.body||{};
 if(typeof b.id!=='string'||!/^[a-f0-9]{64}$/.test(b.id))return res.sendStatus(400);
 try{
   const c=await Candidate.findOne({_id:b.id,status:{$in:['discovered','review','failed','validated']}}).lean();
   if(!c)return res.sendStatus(404);
   const guard={_id:c._id,status:c.status,updatedAt:c.updatedAt};
   if(b.action==='reject'){
     await Candidate.updateOne(guard,{$set:{status:'rejected',rightsStatus:'restricted'}});
   }else if(b.action==='review'){
     if(!Object.hasOwn(LICENSES,b.licenseId)||!mongoose.isValidObjectId(b.subjectId)||!COURSES.includes(b.course)||!SEMESTERS.includes(b.semester)||!await Subject.exists({_id:b.subjectId}))throw new Error('INVALID_MAPPING');
     if(b.permission!=='yes'||b.aiPermission!=='yes'||typeof b.evidenceUrl!=='string'||typeof b.evidenceExcerpt!=='string'||b.evidenceExcerpt.length>2000)throw new Error('REVIEW_REQUIRED');
     const author=typeof b.author==='string'?b.author.trim().slice(0,500):'';
     const fileUrl=typeof b.fileUrl==='string'?b.fileUrl.trim().slice(0,2048):'';
     // A validated candidate cannot be retargeted to different bytes.
     if(c.status==='validated'&&fileUrl!==c.fileUrl)throw new Error('VALIDATED_SOURCE_CHANGED');
     const rightsReview={reviewerId:req.user._id,reviewedAt:new Date(),fetchAllowed:true,redistributionAllowed:true,aiProcessingAllowed:true,licenseId:b.licenseId,licenseUrl:LICENSES[b.licenseId],evidenceUrl:b.evidenceUrl.trim().slice(0,2048),evidenceExcerpt:b.evidenceExcerpt.trim()};
     const updated={...c,fileUrl,originalAuthor:author,rightsStatus:'verified',rightsReview};
     authorizeCandidate(updated,{approvedSources:process.env.INGESTION_APPROVED_FETCH_SOURCES,disabledSources:process.env.INGESTION_DISABLED_SOURCES});
     const result=await Candidate.updateOne(guard,{$set:{fileUrl,originalAuthor:author,rightsStatus:'verified',rightsReview,curriculum:{subjectId:b.subjectId,course:b.course,semester:b.semester,reviewerId:req.user._id,reviewedAt:new Date()},...(c.status==='validated'?{}:{status:'review'})},$unset:{nextProcessingAt:1}},{runValidators:true});
     if(result.modifiedCount!==1)throw new Error('REVIEW_STATE_CHANGED');
   }else return res.sendStatus(400);
   req.flash('success','Review recorded. No note was published.');
 }catch{req.flash('error','Review not saved. Check source permission, license evidence and academic mapping.');}
 return res.redirect(303,'/admin/ingestion-review');
});
module.exports=router;
