'use strict';
const mongoose=require('mongoose');
const schema=new mongoose.Schema({
  _id:{type:String,required:true},provider:{type:String,required:true},
  subjectId:{type:mongoose.Schema.Types.ObjectId,ref:'Subject'},
  kind:String,lastAttemptAt:Date,claimToken:String,claimUntil:Date
},{timestamps:true});
schema.index({lastAttemptAt:1},{expireAfterSeconds:90*86400});
module.exports=mongoose.model('DiscoveryQuery',schema);
