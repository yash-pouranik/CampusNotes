'use strict';
const mongoose=require('mongoose');
const schema=new mongoose.Schema({
  _id:{type:String,required:true},
  canonicalUrl:{type:String,required:true,unique:true,maxlength:2048},
  sourcePageUrl:{type:String,required:true,maxlength:2048},
  fileUrl:{type:String,maxlength:2048},
  title:{type:String,required:true,maxlength:300},
  sourceId:{type:String,required:true},
  sourceName:String,
  provider:{type:String,enum:['tavily','zenodo'],required:true},
  subjectHint:String,subjectId:{type:mongoose.Schema.Types.ObjectId,ref:'Subject'},
  queryKey:String,originalAuthor:String,licenseHint:String,providerRecordId:String,
  metadataVerified:Boolean,metadataBytes:Number,metadataEvidenceUrl:String,metadataEvidenceExcerpt:String,
  status:{type:String,enum:['discovered','processing','validated','pending_note','rejected','duplicate','review','approved','published','failed'],default:'discovered'},
  rightsStatus:{type:String,enum:['review_required','verified','restricted','unknown'],default:'review_required'},
  deliveryHint:{type:String,enum:['external','undecided'],default:'undecided'},
  rightsReview:{
    reviewerId:{type:mongoose.Schema.Types.ObjectId,ref:'User'},
    reviewedAt:Date, fetchAllowed:Boolean, redistributionAllowed:Boolean, aiProcessingAllowed:Boolean,
    licenseId:String, licenseUrl:String, evidenceUrl:String,
    evidenceExcerpt:{type:String,maxlength:2000}
  },
  validation:{
    bytes:Number, pageCount:Number, fileHash:String, textHash:String,
    finalUrl:String, validatedAt:Date, requiresManualTextReview:Boolean,
    existingFingerprintCoverageIncomplete:Boolean
  },
  classification:{
    state:{type:String,enum:['pending','processing','complete','deferred']},
    token:String, leaseUntil:Date, version:String, provider:String, model:String,
    fileHash:String, classifiedAt:Date, errorCode:String,
    data:{
      title:String,description:String,topics:[String],resourceType:String,language:String,
      relevanceScore:Number,confidence:Number,unit:Number,requiresReview:Boolean,lowConfidence:Boolean
    }
  },
  processingToken:String, processingLeaseUntil:Date,
  nextProcessingAt:Date,
  curriculum:{subjectId:{type:mongoose.Schema.Types.ObjectId,ref:'Subject'},course:String,semester:String,reviewerId:{type:mongoose.Schema.Types.ObjectId,ref:'User'},reviewedAt:Date},
  noteId:{type:mongoose.Schema.Types.ObjectId,ref:'Note'},
  validationError:String,
  discoveredAt:{type:Date,required:true}
},{timestamps:true});
schema.index({status:1,discoveredAt:-1});
schema.index({sourceId:1,status:1});
module.exports=mongoose.model('DiscoveryCandidate',schema);
