'use strict';
const axios=require('axios');
const {createHash}=require('node:crypto');
const fs=require('node:fs/promises');
const {MAX_NOTE_BYTES,fail}=require('./pdfPolicy');
function accountFromEnv(env=process.env){
 if(env.INGESTION_CLOUDINARY_FREE_CONFIRMED!=='true')throw fail('CLOUD_FREE_PLAN_UNCONFIRMED');
 const name=env.INGESTION_CLOUDINARY_ACCOUNT;
 for(let i=1;i<=3;i++){
   if(name&&env['CLOUD'+i+'_NAME']===name&&/^[a-z0-9_-]+$/i.test(name)&&env['CLOUD'+i+'_KEY']&&env['CLOUD'+i+'_SECRET'])return {name,key:env['CLOUD'+i+'_KEY'],secret:env['CLOUD'+i+'_SECRET']};
 }
 throw fail('CLOUD_ACCOUNT_REQUIRED');
}
function signature(params,secret){
 return createHash('sha1').update(Object.keys(params).sort().map(k=>k+'='+params[k]).join('&')+secret).digest('hex');
}
function hasHeadroom(usage){
 const c=usage?.credits;
 // Unknown plan/usage shape = no upload. Require at least 20% remaining plus 0.02 credit margin.
 return typeof c?.usage==='number'&&typeof c?.limit==='number'&&Number.isFinite(c.usage)&&Number.isFinite(c.limit)&&c.usage>=0&&c.limit>0&&c.usage+0.02<=c.limit*0.8;
}
const opts={timeout:30000,maxRedirects:0,maxContentLength:256*1024};
function endpoint(a,suffix){return 'https://api.cloudinary.com/v1_1/'+a.name+'/'+suffix;}
async function checkUsage(a,http=axios){
 const {data}=await http.get(endpoint(a,'usage'),{...opts,auth:{username:a.key,password:a.secret}});
 if(!hasHeadroom(data))throw fail('CLOUD_QUOTA_UNAVAILABLE');
}
async function uploadApproved({account:a,filePath,publicId,expectedBytes,http=axios}){
 const bytes=await fs.readFile(filePath);
 if(bytes.length!==expectedBytes||bytes.length<1||bytes.length>MAX_NOTE_BYTES)throw fail('CLOUD_FILE_SIZE_INVALID');
 if(!/^campusNotes\/imported\/[a-f0-9]{24}-[a-f0-9]{32}\.pdf$/.test(publicId))throw fail('CLOUD_PUBLIC_ID_INVALID');
 const params={public_id:publicId,timestamp:Math.floor(Date.now()/1000),overwrite:'false'};
 const form=new FormData();
 for(const [key,val] of Object.entries(params))form.append(key,String(val));
 form.append('file',new Blob([bytes],{type:'application/pdf'}),'note.pdf');form.append('api_key',a.key);form.append('signature',signature(params,a.secret));
 const {data}=await http.post(endpoint(a,'raw/upload'),form,{...opts,maxBodyLength:MAX_NOTE_BYTES+65536});
 const expectedSignature=signature({public_id:data?.public_id,version:data?.version},a.secret);
 let url;try{url=new URL(data.secure_url);}catch{throw fail('CLOUD_RESPONSE_INVALID');}
 if(data.public_id!==publicId||data.bytes!==expectedBytes||data.resource_type!=='raw'||data.signature!==expectedSignature||url.protocol!=='https:'||url.hostname!=='res.cloudinary.com'||url.username||url.password||url.port||!url.pathname.startsWith('/'+a.name+'/raw/upload/'))throw fail('CLOUD_RESPONSE_INVALID');
 return {fileUrl:url.href,publicId,cloudName:a.name};
}
module.exports={accountFromEnv,signature,hasHeadroom,checkUsage,uploadApproved};
