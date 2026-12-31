'use strict';
const mongoose=require('mongoose');
const schema=new mongoose.Schema({
  _id:{type:String,required:true},owner:{type:String,required:true},
  expiresAt:{type:Date,required:true}
},{versionKey:false});
module.exports=mongoose.model('IngestionLease',schema);
