'use strict';
const {fail}=require('./pdfPolicy');
const validHash=h=>typeof h==='string'&&/^[a-f0-9]{64}$/.test(h);
function fingerprintKeys({fileHash,textHash}){
  if(!validHash(fileHash)|| (textHash!=null&&!validHash(textHash)))throw fail('INVALID_FINGERPRINT');
  return [{_id:'file:'+fileHash,kind:'file',hash:fileHash},...(textHash?[{_id:'text:'+textHash,kind:'text',hash:textHash}]:[])];
}
// Caller owns a Mongo transaction; two hashes and state transition commit together.
async function reserveFingerprints(Model,hashes,{ownerType,ownerId,session}){
  if(!session||!['candidate','note'].includes(ownerType)||!ownerId)throw fail('FINGERPRINT_OWNER_REQUIRED');
  for(const key of fingerprintKeys(hashes)){
    const existing=await Model.findById(key._id).session(session).lean();
    if(existing&&(existing.ownerType!==ownerType||existing.ownerId!==String(ownerId)))throw fail('DUPLICATE_CONTENT');
    if(!existing)await Model.create([{...key,ownerType,ownerId:String(ownerId)}],{session});
  }
}
module.exports={validHash,fingerprintKeys,reserveFingerprints};
