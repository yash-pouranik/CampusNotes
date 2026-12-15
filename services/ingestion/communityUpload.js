'use strict';
const axios=require('axios');
const {randomBytes}=require('node:crypto');
const {MAX_NOTE_BYTES,fail}=require('./pdfPolicy');
const {signature}=require('./approvedStorage');
const CONSENT_VERSION='campusnotes-contributor-v1';
function issueIntent(user,account,now=Date.now()){
 if(!user||user.isBlocked||user.isServiceAccount||!(user.verification?.verified||user.roles?.isModerator||user.roles?.isDev||user.roles?.isAdmin))throw fail('UPLOAD_NOT_ALLOWED');
 if(!account?.cloud_name||!account?.api_key||!account?.api_secret||!/^[a-z0-9_-]+$/i.test(account.cloud_name))throw fail('CLOUD_ACCOUNT_REQUIRED');
 const publicId='campusNotes/community/'+String(user._id)+'-'+randomBytes(16).toString('hex')+'.pdf';
 const timestamp=Math.floor(now/1000);
 const params={public_id:publicId,timestamp,overwrite:'false'};
 return {intent:{userId:String(user._id),cloudName:account.cloud_name,publicId,expiresAt:now+15*60*1000},
   payload:{signature:signature(params,account.api_secret),timestamp,cloudName:account.cloud_name,apiKey:account.api_key,publicId,overwrite:'false'}};
}
function validAssetUrl(value,intent){
 try{
   const u=new URL(value);
   if(u.protocol!=='https:'||u.hostname!=='res.cloudinary.com'||u.username||u.password||u.port||u.search||u.hash)return false;
   const prefix='/'+intent.cloudName+'/raw/upload/';
   if(!u.pathname.startsWith(prefix))return false;
   return u.pathname.slice(prefix.length).replace(/^v[0-9]+\//,'')===intent.publicId;
 }catch{return false;}
}
async function verifyCommunityUpload({user,intent,fileUrl,consent,accounts,http=axios,now=Date.now()}){
 if(!user||user.isBlocked||user.isServiceAccount||!(user.verification?.verified||user.roles?.isModerator||user.roles?.isDev||user.roles?.isAdmin))throw fail('UPLOAD_NOT_ALLOWED');
 if(consent!==true)throw fail('CONTRIBUTOR_CONSENT_REQUIRED');
 if(!intent||intent.userId!==String(user._id)||!Number.isFinite(intent.expiresAt)||intent.expiresAt<now||!validAssetUrl(fileUrl,intent))throw fail('UPLOAD_INTENT_INVALID');
 const account=accounts.find(a=>a.cloud_name===intent.cloudName);
 if(!account)throw fail('CLOUD_ACCOUNT_REQUIRED');
 const url='https://api.cloudinary.com/v1_1/'+account.cloud_name+'/resources/raw/upload/'+encodeURIComponent(intent.publicId);
 const {data}=await http.get(url,{auth:{username:account.api_key,password:account.api_secret},timeout:10000,maxRedirects:0,maxContentLength:128*1024});
 if(data?.public_id!==intent.publicId||data.resource_type!=='raw'||data.type!=='upload'||!Number.isSafeInteger(data.bytes)||data.bytes<8||data.bytes>MAX_NOTE_BYTES||!validAssetUrl(data.secure_url,intent)||data.secure_url!==fileUrl)throw fail('UPLOAD_ASSET_INVALID');
 return {fileUrl:data.secure_url,assetKey:intent.cloudName+'/'+intent.publicId,bytes:data.bytes,consentVersion:CONSENT_VERSION,consentedAt:new Date(now)};
}
module.exports={issueIntent,verifyCommunityUpload,validAssetUrl,CONSENT_VERSION};
