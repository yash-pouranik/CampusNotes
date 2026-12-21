'use strict';
const {fail}=require('./pdfPolicy');
function cloudUrl(value,allowedNames,{legacy=false}={}){
 const invalid=()=>{throw fail('COMMUNITY_URL_INVALID');};
 // Validate the original path before WHATWG URL normalizes dot segments.
 if(typeof value!=='string'||/[\s\\\x00-\x1f\x7f]/.test(value))invalid();
 const match=/^https:\/\/res\.cloudinary\.com\/([^?#]+)$/.exec(value);
 if(!match)invalid();
 let u;try{u=new URL(value);}catch{invalid();}
 const [account,type,delivery,...path]=match[1].split('/');
 if(!allowedNames.includes(account)||delivery!=='upload'||u.protocol!=='https:'||u.hostname!=='res.cloudinary.com'||u.username||u.password||u.port||u.search||u.hash)invalid();
 const versioned=/^v\d+$/.test(path[0]||'');
 if(versioned)path.shift();
 const folder=path.shift();
 if(!path.length)invalid();
 if(type==='raw'&&folder==='campusNotes'){
   for(let i=0;i<path.length;i++){
     const segment=path[i];
     if(/^[a-zA-Z0-9_.-]+$/.test(segment)&&segment!=='.'&&segment!=='..')continue;
     if(!legacy||i!==path.length-1||!segment.includes('%'))invalid();
     let decoded;try{decoded=decodeURIComponent(segment);}catch{invalid();}
     if(!decoded.trim()||decoded==='.'||decoded==='..'||/[\/\\%?#\p{Cc}\p{Cf}]/u.test(decoded))invalid();
   }
 }else if(legacy&&type==='image'&&versioned&&folder==='trekStay_DEV'&&path.length===1&&/^[a-zA-Z0-9_.-]+\.pdf$/i.test(path[0])){
   // Historic Cloudinary PDF-as-image uploads, never arbitrary image folders or transforms.
 }else invalid();
 return u;
}
function missingFingerprint(){return {$or:[{'fingerprints.fileHash':{$exists:false}},{'fingerprints.fileHash':null},{'fingerprints.fileHash':''}]};}
// Each batch uses the existing retry cooldown and database guards.
async function drainBackfill({runBatch,onBatch=()=>{},maxBatches=500}){
 if(!Number.isSafeInteger(maxBatches)||maxBatches<1||maxBatches>500)throw new Error('INVALID_BATCH_LIMIT');
 const counts={fingerprinted:0,duplicate:0,skipped:0,failed:0};
 const failures=[],seen=new Set();let batches=0,stopReason='batch_limit';
 while(batches<maxBatches){
   const results=await runBatch();
   if(!Array.isArray(results)||results.length>20)throw new Error('INVALID_BATCH_RESULT');
   if(!results.length){stopReason='no_eligible_notes';break;}
   batches++;
   let repeated=false;
   for(const result of results){
     if(!Object.hasOwn(counts,result.status)||typeof result.noteId!=='string')throw new Error('INVALID_BACKFILL_RESULT');
     if(seen.has(result.noteId))repeated=true;
     seen.add(result.noteId);
     counts[result.status]++;
     if(result.status==='failed')failures.push({noteId:result.noteId,code:result.code});
   }
   await onBatch({batch:batches,counts:{...counts}});
   if(repeated){stopReason='repeated_note';break;}
 }
 return {batches,counts,failures,stopReason};
}
module.exports={cloudUrl,missingFingerprint,drainBackfill};
