'use strict';
const {MAX_NOTE_BYTES,LICENSES}=require('./pdfPolicy');
const {normalizeUrl}=require('./discoveryCore');
function commonsTitle(value){
 const url=normalizeUrl(value);if(!url)return null;
 const u=new URL(url);let name;
 try{
   if(u.hostname==='commons.wikimedia.org'&&u.pathname.startsWith('/wiki/File:'))name=decodeURIComponent(u.pathname.slice(6));
   else if(u.hostname==='upload.wikimedia.org'&&/^\/wikipedia\/commons\/[a-f0-9]\/[a-f0-9]{2}\/[^/]+$/i.test(u.pathname))name='File:'+decodeURIComponent(u.pathname.split('/').at(-1));
 }catch{return null;}
 return name&&/^File:[^|{}\x00-\x1f/\\]+\.pdf$/i.test(name)&&name.length<350?name:null;
}
function plain(value,max=500){
 return typeof value==='string'?value.replace(/<[^>]*>/g,' ').replace(/[\x00-\x1f]/g,' ').replace(/\s+/g,' ').trim().slice(0,max):'';
}
function licenseId(value){
 const v=String(value||'').trim().replace(/^http:/,'https:').replace(/\/$/,'');
 return Object.keys(LICENSES).find(id=>id.toLowerCase()===v.toLowerCase()||LICENSES[id].replace(/\/$/,'')===v)||null;
}
function parseCommons(data){
 if(!Array.isArray(data?.query?.pages))throw new Error('INVALID_COMMONS_RESPONSE');
 const out=[];
 for(const page of data.query.pages.slice(0,10)){
   const f=page.imageinfo?.[0],m=f?.extmetadata||{};
   if(!f||page.missing||f.mime!=='application/pdf'||!Number.isSafeInteger(f.size)||f.size<8||f.size>MAX_NOTE_BYTES)continue;
   const id=licenseId(m.LicenseUrl?.value)||licenseId(m.License?.value);
   if(!id)continue;
   const fileUrl=normalizeUrl(f.url),sourcePageUrl=normalizeUrl(f.descriptionurl);
   if(!fileUrl||!sourcePageUrl||new URL(fileUrl).hostname!=='upload.wikimedia.org'||!commonsTitle(fileUrl)||new URL(sourcePageUrl).hostname!=='commons.wikimedia.org'||!commonsTitle(sourcePageUrl))continue;
   const originalAuthor=plain(m.Artist?.value);
   if(id!=='CC0-1.0'&&!originalAuthor)continue;
   out.push({title:plain(page.title?.replace(/^File:/,'').replace(/_/g,' ').replace(/\.pdf$/i,'')),fileUrl,sourcePageUrl,originalAuthor,licenseHint:id,metadataEvidenceUrl:sourcePageUrl,metadataEvidenceExcerpt:'Commons item metadata reports '+id+'; verify the file page and attribution before approving.',metadataVerified:true,metadataBytes:f.size});
 }
 return out;
}
async function resolveCommons(http,rows){
 const titles=[...new Set(rows.map(r=>commonsTitle(r?.url)).filter(Boolean))].slice(0,10);
 if(!titles.length)return [];
 const {data}=await http.get('https://commons.wikimedia.org/w/api.php',{params:{action:'query',prop:'imageinfo',iiprop:'url|mime|size|extmetadata',iiextmetadatafilter:'License|LicenseUrl|Artist',titles:titles.join('|'),redirects:1,format:'json',formatversion:2},headers:{'User-Agent':'CampusNotesDiscovery/1.0 (+https://campusnotes.bitbros.in)',Accept:'application/json'},timeout:12000,maxRedirects:0,maxContentLength:1024*1024});
 return parseCommons(data);
}
module.exports={commonsTitle,plain,licenseId,parseCommons,resolveCommons};
