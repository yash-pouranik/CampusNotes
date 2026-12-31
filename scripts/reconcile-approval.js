'use strict';
require('dotenv').config();
const mongoose=require('mongoose');
const axios=require('axios');
const Note=require('../models/note');
const {recoveryIntent}=require('../services/ingestion/approvalRecovery');
const {accountFromEnv,signature}=require('../services/ingestion/approvedStorage');
async function main(){
 const [id,mode,...rest]=process.argv.slice(2);
 if(rest.length||!mongoose.isValidObjectId(id)||!['--inspect','--reset-no-asset','--remove-orphan'].includes(mode)||!process.env.MONGODB_URI)throw new Error('INVALID_CONFIGURATION');
 await mongoose.connect(process.env.MONGODB_URI,{serverSelectionTimeoutMS:10000});
 const n=await Note.findById(id).lean(),intent=recoveryIntent(n);
 // For mutations, stop all processing workers, drain in-flight requests and pause queue.
 // This explicit flag records the operator assertion, not an automatic verification.
 if(mode!=='--inspect'&&process.env.INGESTION_RECOVERY_WORKERS_STOPPED!=='true')throw new Error('STOP_WORKERS_FIRST');
 let exists=false,account;
 if(intent.publicId){
   account=accountFromEnv();
   if(account.name!==intent.cloudName)throw new Error('RECOVERY_ACCOUNT_MISMATCH');
   const url='https://api.cloudinary.com/v1_1/'+account.name+'/resources/raw/upload/'+encodeURIComponent(intent.publicId);
   const {status,data}=await axios.get(url,{auth:{username:account.key,password:account.secret},timeout:10000,maxRedirects:0,maxContentLength:128*1024,validateStatus:s=>s===200||s===404});
   if(status===200){
     if(data.public_id!==intent.publicId||data.resource_type!=='raw'||data.type!=='upload')throw new Error('RECOVERY_ASSET_MISMATCH');
     exists=true;
   }
 }
 console.log(JSON.stringify({noteId:id,state:n.moderation.approvalState,assetRecorded:Boolean(intent.publicId),assetExists:exists,mode}));
 if(mode==='--inspect')return;
 if(mode==='--reset-no-asset'&&exists)throw new Error('ORPHAN_REQUIRES_REVIEW');
 if(mode==='--remove-orphan'&&!exists)throw new Error('NO_ORPHAN');
 const guard={_id:id,status:'pending',isVerified:false,'moderation.approvalToken':intent.token,'moderation.approvalState':n.moderation.approvalState,updatedAt:n.updatedAt};
 if(!await Note.exists(guard))throw new Error('RECOVERY_STATE_CHANGED');
 if(exists){
   // Only delete the exact asset recorded for this pending note, never across all accounts.
   const params={public_id:intent.publicId,timestamp:Math.floor(Date.now()/1000),invalidate:'true'};
   const body=new URLSearchParams({...params,api_key:account.key,signature:signature(params,account.secret)});
   const {data}=await axios.post('https://api.cloudinary.com/v1_1/'+account.name+'/raw/destroy',body,{timeout:15000,maxRedirects:0,maxContentLength:128*1024});
   if(!['ok','not found'].includes(data?.result))throw new Error('ORPHAN_DELETE_UNCONFIRMED');
 }
 const result=await Note.updateOne(guard,{$set:{'moderation.approvalState':'failed','moderation.errorCode':'RECOVERY_RESET'},$unset:{'moderation.approvalToken':1,'moderation.assetPublicId':1,'moderation.assetCloudName':1}});
 if(result.modifiedCount!==1)throw new Error('RECOVERY_STATE_CHANGED');
 console.log('Pending note reset; fresh manual acceptance required.');
}
main().catch(()=>{console.error('Recovery not confirmed; inspect state before retry');process.exitCode=1;}).finally(()=>mongoose.disconnect());
