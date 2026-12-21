'use strict';
require('dotenv').config();
const mongoose=require('mongoose');
const {randomBytes}=require('node:crypto');
const User=require('../models/user');
async function main(){
 if(process.argv.length!==3||process.argv[2]!=='--apply'||!process.env.MONGODB_URI)throw new Error('EXPLICIT_APPLY_REQUIRED');
 await mongoose.connect(process.env.MONGODB_URI,{serverSelectionTimeoutMS:10000});
 const username='campusnotes-imports',email='campusnotes-imports@example.invalid';
 let user=await User.findOne({$or:[{username},{email}]});
 if(user&&(!user.isServiceAccount||user.roles?.isDev||user.roles?.isAdmin||user.roles?.isModerator||user.username!==username||user.email!==email))throw new Error('SERVICE_IDENTITY_CONFLICT');
 if(!user)user=await User.create({username,email,name:'CampusNotes Imports',course:'B.Tech CSE',password:randomBytes(48).toString('hex'),isServiceAccount:true,roles:{isDev:false,isAdmin:false,isModerator:false}});
 console.log('INGESTION_SERVICE_USER_ID='+String(user._id));
}
main().catch(()=>{console.error('Service identity setup failed');process.exitCode=1;}).finally(()=>mongoose.disconnect());
