'use strict';
const mongoose=require('mongoose');
const fs=require('node:fs/promises');
const os=require('node:os');
const path=require('node:path');
const Note=require('../../models/note');
const Fingerprint=require('../../models/contentFingerprint');
const {cloudUrl,missingFingerprint}=require('./communityFingerprintCore');
const {isProtected,readableUrl}=require('../fileAccess');
const {fetchPdf,requestPinned}=require('./securePdfFetch');
const {driveDownload}=require('./legacyDrive');
const {inspectPdf}=require('./pdfInspection');
const {fingerprintKeys}=require('./fingerprint.service');
const {fail}=require('./pdfPolicy');
function allowedAccounts(env){return [env.CLOUD1_NAME,env.CLOUD2_NAME,env.CLOUD3_NAME,env.CLOUD_NAME].filter(Boolean);}
const {PLACEHOLDER}=require('./descriptionHandoff');
function pendingHandoff(){
 return {'provenance.origin':'user_upload',status:{$in:['pending','approved']},'fingerprints.scanState':'passed',description:PLACEHOLDER,descriptionHandoffAt:{$exists:false}};
}
async function handoffDescription(id){
 const guard={_id:id,...pendingHandoff()};
 const n=await Note.findOne(guard).select('_id').lean();
 if(!n)return false;
 const {addDescriptionJob}=require('../../queues/description.queue');
 let timer;
 try{
   await Promise.race([addDescriptionJob(n._id,0,{fingerprintHandoff:true}),new Promise((_,reject)=>{timer=setTimeout(()=>reject(fail('DESCRIPTION_HANDOFF_TIMEOUT')),5000);})]);
 }finally{clearTimeout(timer);}
 await Note.updateOne(guard,{$set:{descriptionHandoffAt:new Date()},$unset:{fingerprintError:1,fingerprintRetryAt:1}});
 return true;
}
async function fingerprintNote(id,{env=process.env}={}){
 if(env.INGESTION_SCANNER_ISOLATED_CONFIRMED!=='true'||env.INGESTION_COMMUNITY_FINGERPRINT_ENABLED!=='true')throw fail('FINGERPRINT_DISABLED');
 const n=await Note.findOne({_id:id,'provenance.origin':{$ne:'imported'},status:{$ne:'rejected'},...missingFingerprint()}).lean();
 if(!n)return {status:'skipped',descriptionQueued:await handoffDescription(id)};
 const names=allowedAccounts(env),legacy=!n.provenance?.origin||n.provenance.origin==='legacy_unknown';
 let isDrive=false;try{isDrive=new URL(n.fileUrl).hostname==='drive.google.com';}catch{}
 const drive=isDrive?driveDownload(n,env):null;
 const signed=isProtected(n.fileUrl)?new URL(readableUrl(n.fileUrl)):null;
 const url=drive?drive.url:signed||cloudUrl(n.fileUrl,names,{legacy});
 let temp;
 try{
   temp=await fs.mkdtemp(path.join(os.tmpdir(),'cn-backfill-'));await fs.chmod(temp,0o700);
   const destination=path.join(temp,'source.pdf');
   const downloaded=await fetchPdf({url:url.href,destination,...(drive?{validateUrl:drive.validateUrl,request:(u,ip,signal)=>requestPinned(u,ip,signal,drive.headers)}:{validateUrl:v=>{const next=signed?new URL(v):cloudUrl(v,names,{legacy});if(next.href!==url.href)throw fail('COMMUNITY_REDIRECT_DENIED');return next;}})});
   if(n.fingerprints?.bytes&&n.fingerprints.bytes!==downloaded.bytes)throw fail('COMMUNITY_SIZE_CHANGED');
   const inspected=await inspectPdf(destination);
   const hashes={fileHash:downloaded.fileHash,textHash:inspected.textHash};
   const session=await mongoose.startSession();
   let duplicate=false;
   try{
     await session.withTransaction(async()=>{
       duplicate=false;
       const current=await Note.findOne({_id:n._id,fileUrl:n.fileUrl,status:{$ne:'rejected'},...missingFingerprint()}).session(session).lean();
       if(!current)throw fail('FINGERPRINT_STATE_CHANGED');
       for(const key of fingerprintKeys(hashes)){
         const owner=await Fingerprint.findById(key._id).session(session).lean();
         if(owner){
           if(owner.ownerType!=='note'||owner.ownerId!==String(n._id))duplicate=true;
         }else await Fingerprint.create([{...key,ownerType:'note',ownerId:String(n._id)}],{session});
       }
       const query=[{'fingerprints.fileHash':hashes.fileHash}];if(hashes.textHash)query.push({'fingerprints.textHash':hashes.textHash});
       if(await Note.exists({_id:{$ne:n._id},$or:query}).session(session))duplicate=true;
       const saved=await Note.updateOne({_id:n._id,fileUrl:n.fileUrl,...missingFingerprint()},{$set:{fingerprints:{...hashes,bytes:downloaded.bytes,verifiedAt:new Date(),scanState:'passed',duplicateDetected:duplicate}},$unset:{fingerprintError:1,fingerprintRetryAt:1}},{session,runValidators:true});
       if(saved.modifiedCount!==1)throw fail('FINGERPRINT_STATE_CHANGED');
     });
   }finally{await session.endSession();}
   return {status:duplicate?'duplicate':'fingerprinted',descriptionQueued:await handoffDescription(id)};
 }finally{if(temp)await fs.rm(temp,{recursive:true,force:true});}
}
async function runBackfill({env=process.env,limit=20,onResult=()=>{}}={}){
 if(env.INGESTION_SCANNER_ISOLATED_CONFIRMED!=='true'||env.INGESTION_COMMUNITY_FINGERPRINT_ENABLED!=='true')throw fail('FINGERPRINT_DISABLED');
 const notes=await Note.find({'provenance.origin':{$ne:'imported'},status:{$ne:'rejected'},$and:[{$or:[missingFingerprint(),pendingHandoff()]},{$or:[{fingerprintRetryAt:{$exists:false}},{fingerprintRetryAt:{$lte:new Date()}}]}]}).select('_id').sort({_id:1}).limit(Math.max(1,Math.min(20,limit))).lean();
 const results=[];
 for(const n of notes){
   try{results.push({noteId:String(n._id),...await fingerprintNote(n._id,{env})});}
   catch(e){
     const code=typeof e?.code==='string'&&/^[A-Z_]{3,60}$/.test(e.code)?e.code:'FINGERPRINT_FAILED';
     await Note.updateOne({_id:n._id,$or:[missingFingerprint(),pendingHandoff()]},{$set:{fingerprintError:code,fingerprintRetryAt:new Date(Date.now()+86400000)}});
     results.push({noteId:String(n._id),status:'failed',code});
   }
   await onResult(results[results.length-1]);
 }
 return results;
}
module.exports={fingerprintNote,runBackfill,pendingHandoff,handoffDescription};
