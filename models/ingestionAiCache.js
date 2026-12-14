'use strict';
const mongoose=require('mongoose');
const schema=new mongoose.Schema({
 _id:{type:String,required:true},version:String,provider:String,model:String,
 classification:{title:String,description:String,topics:[String],resourceType:String,language:String,relevanceScore:Number,confidence:Number,unit:Number,requiresReview:Boolean,lowConfidence:Boolean},
 expiresAt:{type:Date,required:true}
},{timestamps:true});
schema.index({expiresAt:1},{expireAfterSeconds:0});
module.exports=mongoose.model('IngestionAiCache',schema);
