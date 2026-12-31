'use strict';
const mongoose=require('mongoose');
const schema=new mongoose.Schema({
 _id:{type:String,required:true},provider:{type:String,enum:['groq','gemini'],required:true},model:String,
 runId:{type:String,required:true},month:{type:String,required:true},
 status:{type:String,enum:['reserved','success','invalid','error'],default:'reserved'},
 usage:{input:Number,output:Number,total:Number,reasoning:Number},
 errorCode:String,expiresAt:{type:Date,required:true}
},{timestamps:true});
schema.index({month:1,provider:1});schema.index({expiresAt:1},{expireAfterSeconds:0});
module.exports=mongoose.model('IngestionAiAttempt',schema);
