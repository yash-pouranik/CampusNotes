'use strict';
const mongoose=require('mongoose');
const schema=new mongoose.Schema({
  _id:{type:String,required:true},
  kind:{type:String,enum:['file','text'],required:true},
  hash:{type:String,required:true},
  ownerType:{type:String,enum:['candidate','note'],required:true},
  ownerId:{type:String,required:true}
},{timestamps:true});
schema.index({ownerType:1,ownerId:1});
module.exports=mongoose.model('ContentFingerprint',schema);
