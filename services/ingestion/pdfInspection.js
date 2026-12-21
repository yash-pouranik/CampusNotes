'use strict';
const {execFile}=require('node:child_process');
const {promisify}=require('node:util');
const {createHash}=require('node:crypto');
const {resolve}=require('node:path');
const {lstat}=require('node:fs/promises');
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
// Ubuntu/Debian merged-/usr runtime. Only fixed tools and a single PDF enter
// the sandbox; no host home, application directory, inherited secrets or network.
function sandboxArguments(binary,args,pdfPath){
  if(!['clamscan','qpdf','pdftotext'].includes(binary)||typeof pdfPath!=='string'||args.filter(a=>a===pdfPath).length!==1)throw fail('PDF_INSPECTION_FAILED');
  const sandbox=[
    '--unshare-all','--unshare-user','--disable-userns','--cap-drop','ALL',
    '--new-session','--die-with-parent','--clearenv',
    '--setenv','PATH','/usr/bin','--setenv','LANG','C.UTF-8','--setenv','HOME','/tmp','--setenv','TMPDIR','/tmp',
    '--ro-bind','/usr','/usr','--symlink','usr/lib','/lib','--symlink','usr/lib64','/lib64',
    '--ro-bind-try','/etc/ld.so.cache','/etc/ld.so.cache',
    '--ro-bind-try','/etc/fonts','/etc/fonts',
    '--proc','/proc','--dev','/dev','--size','67108864','--tmpfs','/tmp',
    // Keep the input inside the private tmpfs for qpdf's AppArmor path rules.
    '--ro-bind',resolve(pdfPath),'/tmp/input.pdf'
  ];
  if(binary==='clamscan')sandbox.push('--ro-bind','/var/lib/clamav','/var/lib/clamav','--ro-bind-try','/etc/clamav/certs','/etc/clamav/certs');
  // Bound temporary disk writes, descriptors, core dumps and per-process
  // address space. These are not a substitute for a host cgroup memory limit.
  sandbox.push('--remount-ro','/','--chdir','/tmp','--','/usr/bin/prlimit',
    '--as=2147483648','--fsize=67108864','--nofile=128','--core=0','--',
    '/usr/bin/'+binary);
  if(binary==='clamscan')sandbox.push('--database=/var/lib/clamav');
  sandbox.push(...args.map(a=>a===pdfPath?'/tmp/input.pdf':a));
  return sandbox;
}
async function command(binary,args,{maxBuffer=4*1024*1024,timeout=20000,pdfPath}={}){
  try{
    if(!(await lstat(pdfPath)).isFile())throw fail('PDF_INSPECTION_FAILED');
    return await exec('/usr/bin/bwrap',sandboxArguments(binary,args,pdfPath),{timeout,maxBuffer,killSignal:'SIGKILL',windowsHide:true,encoding:'utf8',env:{PATH:'/usr/bin',LANG:'C.UTF-8'}});
  }catch(err){
    if(err?.killed||err?.signal==='SIGKILL')throw fail('PDF_SCAN_TIMEOUT_OR_KILLED');
    if(binary==='clamscan'){
      if(err?.code===1&&/\bFOUND\s*$/m.test(String(err.stdout||'')))throw fail('PDF_MALWARE_DETECTED');
      throw fail('PDF_SCANNER_ERROR');
    }
    if(binary==='qpdf')throw fail(args.includes('--check')?'PDF_QPDF_CHECK_FAILED':'PDF_QPDF_METADATA_FAILED');
    throw fail('PDF_TEXT_EXTRACTION_FAILED');
  }
}
// No shell, no API, no unsandboxed fallback. Update signatures on the host.
async function inspectPdf(path,{run=(binary,args,opts)=>command(binary,args,{...opts,pdfPath:path})}={}){
  await run('clamscan',['--no-summary','--infected',path],{timeout:30000,maxBuffer:128*1024});
  await run('qpdf',['--check',path],{timeout:15000,maxBuffer:128*1024});
  const meta=await run('qpdf',['--json','--json-stream-data=none',path],{timeout:15000});
  let parsed;try{parsed=JSON.parse(meta.stdout);}catch{throw fail('PDF_METADATA_INVALID');}
  if(parsed.encrypt?.encrypted===true)throw fail('PDF_ENCRYPTED');
  if(containsActiveContent(parsed))throw fail('PDF_ACTIVE_CONTENT');
  const pageCount=Array.isArray(parsed.pages)?parsed.pages.length:0;
  if(pageCount<1||pageCount>500)throw fail('PDF_PAGE_LIMIT');
  const output=await run('pdftotext',['-enc','UTF-8','-layout','-nopgbrk',path,'-'],{timeout:20000,maxBuffer:2*1024*1024});
  const text=String(output.stdout||'');
  const textHash=textFingerprint(text);
  return {pageCount,textHash,textSample:text.slice(0,10000),requiresManualTextReview:!textHash};
}
module.exports={textFingerprint,containsActiveContent,inspectPdf,sandboxArguments};
