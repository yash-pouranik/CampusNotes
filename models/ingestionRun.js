'use strict';
const mongoose=require('mongoose');
const schema=new mongoose.Schema({
  mode:{type:String,enum:['dry-run','discover'],required:true},
  status:{type:String,enum:['running','completed','partial','failed'],default:'running'},
  startedAt:{type:Date,required:true},
  finishedAt:Date,
  expiresAt:{type:Date,required:true},
  counters:{type:Map,of:Number},
  providerStops:{type:[String],default:[]},
  errorCode:String
},{timestamps:true});
schema.index({expiresAt:1},{expireAfterSeconds:0});
schema.index({startedAt:-1});
module.exports=mongoose.model('IngestionRun',schema);
