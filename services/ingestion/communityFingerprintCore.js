'use strict';
const {fail}=require('./pdfPolicy');
function cloudUrl(value,allowedNames){
 let u;try{u=new URL(value);}catch{throw fail('COMMUNITY_URL_INVALID');}
 const parts=u.pathname.split('/');
 if(u.protocol!=='https:'||u.hostname!=='res.cloudinary.com'||u.username||u.password||u.port||u.search||u.hash||!allowedNames.includes(parts[1])||parts[2]!=='raw'||parts[3]!=='upload'||!parts.slice(4).join('/').startsWith('v')&&!parts.slice(4).join('/').startsWith('campusNotes/')||!/^\/[^/]+\/raw\/upload\/(?:v\d+\/)?campusNotes\/[a-zA-Z0-9_.\/-]+$/.test(u.pathname)||u.pathname.includes('/../'))throw fail('COMMUNITY_URL_INVALID');
 return u;
}
function missingFingerprint(){return {$or:[{'fingerprints.fileHash':{$exists:false}},{'fingerprints.fileHash':null},{'fingerprints.fileHash':''}]};}
module.exports={cloudUrl,missingFingerprint};
