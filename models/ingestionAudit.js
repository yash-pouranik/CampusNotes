'use strict';
const mongoose=require('mongoose');
const schema=new mongoose.Schema({
 actorId:{type:mongoose.Schema.Types.ObjectId,ref:'User',required:true},
 action:{type:String,enum:['discover','dry-run','pause','resume','retry','process-reviewed'],required:true},
 status:{type:String,enum:['requested','success','failed'],required:true},
 expiresAt:{type:Date,required:true}
},{timestamps:true});
schema.index({expiresAt:1},{expireAfterSeconds:0});
module.exports=mongoose.model('IngestionAudit',schema);
