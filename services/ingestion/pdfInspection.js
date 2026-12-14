'use strict';
const {execFile}=require('node:child_process');
const {promisify}=require('node:util');
const {createHash}=require('node:crypto');
const {fail}=require('./pdfPolicy');
const exec=promisify(execFile);
const ACTIVE_KEYS=new Set(['/JavaScript','/JS','/Launch','/EmbeddedFiles','/EmbeddedFile','/RichMedia','/XFA','/OpenAction','/AA','/SubmitForm','/ImportData']);
function containsActiveContent(value){
  if(Array.isArray(value))return value.some(containsActiveContent);
  if(value&&typeof value==='object')return Object.entries(value).some(([key,v])=>ACTIVE_KEYS.has(key)||containsActiveContent(v));
  return typeof value==='string'&&ACTIVE_KEYS.has(value);
}
function textFingerprint(text){
  const normalized=String(text||'').normalize('NFC').replace(/\s+/gu,' ').trim();
  // Very short/scanned PDFs must not share an empty or boilerplate text hash.
  if(normalized.length<300|| (normalized.match(/[\p{L}\p{N}]/gu)||[]).length<100)return null;
  return createHash('sha256').update(normalized).digest('hex');
}
async function command(binary,args,{maxBuffer=4*1024*1024,timeout=20000}={}){
  try{return await exec(binary,args,{timeout,maxBuffer,killSignal:'SIGKILL',windowsHide:true,encoding:'utf8',env:{PATH:process.env.PATH||'/usr/bin:/bin',LANG:'C.UTF-8'}});}
  catch{throw fail('PDF_INSPECTION_FAILED');}
}
// No shell, no API, no fallback on scanner/parser failure. Install these tools
// and keep signatures/packages updated in the isolated worker environment.
async function inspectPdf(path,{run=command}={}){
  await run('clamscan',['--no-summary','--infected',path],{timeout:30000,maxBuffer:128*1024});
  await run('qpdf',['--check',path],{timeout:15000,maxBuffer:128*1024});
  const meta=await run('qpdf',['--json','--json-stream-data=none',path],{timeout:15000});
  let parsed;try{parsed=JSON.parse(meta.stdout);}catch{throw fail('PDF_METADATA_INVALID');}
  if(parsed.encrypt?.encrypted===true||containsActiveContent(parsed))throw fail('PDF_ACTIVE_OR_ENCRYPTED');
  const pageCount=Array.isArray(parsed.pages)?parsed.pages.length:0;
  if(pageCount<1||pageCount>500)throw fail('PDF_PAGE_LIMIT');
  const output=await run('pdftotext',['-enc','UTF-8','-layout','-nopgbrk',path,'-'],{timeout:20000,maxBuffer:2*1024*1024});
  const text=String(output.stdout||'');
  const textHash=textFingerprint(text);
  return {pageCount,textHash,textSample:text.slice(0,10000),requiresManualTextReview:!textHash};
}
module.exports={textFingerprint,containsActiveContent,inspectPdf};
