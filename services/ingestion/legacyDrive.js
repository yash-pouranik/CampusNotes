'use strict';
const {fail}=require('./pdfPolicy');
function driveFile(value){
 let u;try{u=new URL(value);}catch{throw fail('LEGACY_DRIVE_URL_INVALID');}
 if(u.protocol!=='https:'||u.hostname!=='drive.google.com'||u.username||u.password||u.port||u.hash)throw fail('LEGACY_DRIVE_URL_INVALID');
 const match=/^\/file\/d\/([a-zA-Z0-9_-]{10,200})(?:\/view|\/preview)?\/?$/.exec(u.pathname);
 const id=match?.[1]||(['/open','/uc'].includes(u.pathname)?u.searchParams.get('id'):null);
 if(!id||!/^[a-zA-Z0-9_-]{10,200}$/.test(id)||u.searchParams.getAll('id').length>1||u.searchParams.getAll('resourcekey').length>1)throw fail('LEGACY_DRIVE_URL_INVALID');
 const resourceKey=u.searchParams.get('resourcekey');
 if(resourceKey&&!/^[a-zA-Z0-9_-]{1,200}$/.test(resourceKey))throw fail('LEGACY_DRIVE_URL_INVALID');
 return {id,resourceKey};
}
function driveDownload(note,env){
 const approved=new Set(String(env.INGESTION_DRIVE_LEGACY_NOTE_IDS||'').split(',').map(s=>s.trim()).filter(Boolean));
 if(!approved.has(String(note._id))||!env.INGESTION_DRIVE_API_KEY||!['legacy_unknown',undefined,null].includes(note.provenance?.origin))throw fail('LEGACY_DRIVE_REVIEW_REQUIRED');
 const {id,resourceKey}=driveFile(note.fileUrl);
 const url=new URL('https://www.googleapis.com/drive/v3/files/'+id+'?alt=media');
 const headers={'X-Goog-Api-Key':env.INGESTION_DRIVE_API_KEY,...(resourceKey?{'X-Goog-Drive-Resource-Keys':id+'/'+resourceKey}:{})};
 return {url,headers,validateUrl(value){const next=new URL(value);if(next.href!==url.href)throw fail('COMMUNITY_REDIRECT_DENIED');return next;}};
}
module.exports={driveFile,driveDownload};
