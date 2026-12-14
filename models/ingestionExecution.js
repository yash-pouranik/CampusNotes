'use strict';
const mongoose=require('mongoose');
const schema=new mongoose.Schema({
 _id:{type:String,required:true},queue:{type:String,enum:['discovery','processing'],required:true},
 jobId:{type:String,required:true},runId:String,mode:String,
 status:{type:String,enum:['running','completed','partial','failed','interrupted','skipped'],required:true},
 startedAt:Date,finishedAt:Date,expiresAt:{type:Date,required:true},
 counters:{type:Map,of:Number},errorCode:String
},{timestamps:true});
schema.index({startedAt:-1});schema.index({expiresAt:1},{expireAfterSeconds:0});
module.exports=mongoose.model('IngestionExecution',schema);
