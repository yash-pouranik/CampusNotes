'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {Readable,Writable}=require('node:stream');
const {pipeline}=require('node:stream/promises');
const fs=require('node:fs/promises');
const os=require('node:os');
const path=require('node:path');
const {createHash}=require('node:crypto');
const {MAX_NOTE_BYTES,authorizeCandidate}=require('../services/ingestion/pdfPolicy');
const {sourceForUrl}=require('../services/ingestion/sourceRegistry');
const {publicIPv4,resolvePinned,checkedUrl,byteGuard,fetchPdf}=require('../services/ingestion/securePdfFetch');
const {textFingerprint,containsActiveContent,inspectPdf,sandboxArguments}=require('../services/ingestion/pdfInspection');
const {fingerprintKeys,reserveFingerprints}=require('../services/ingestion/fingerprint.service');
const source=sourceForUrl('https://ocw.mit.edu/');
function candidate(){
  return {sourceId:'mit-ocw',sourcePageUrl:'https://ocw.mit.edu/course',fileUrl:'https://ocw.mit.edu/note.pdf',originalAuthor:'Author',rightsStatus:'verified',
    rightsReview:{reviewerId:'reviewer',reviewedAt:new Date(),fetchAllowed:true,redistributionAllowed:true,licenseId:'CC-BY-4.0',licenseUrl:'https://creativecommons.org/licenses/by/4.0/',evidenceUrl:'https://ocw.mit.edu/rights',evidenceExcerpt:'Example fixture: CC BY 4.0'}};
}
const policy={approvedSources:'mit-ocw'};
const sink=()=>new Writable({write(_chunk,_enc,cb){cb();}});
function response(chunks,headers={},statusCode=200){
  return Object.assign(Readable.from(chunks),{statusCode,headers});
}
async function withTemp(fn){
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'cn-pdf-test-'));
  try{return await fn(path.join(dir,'file.pdf'));}finally{await fs.rm(dir,{recursive:true,force:true});}
}
test('requires explicit item-specific rights, source permission and author',()=>{
  const c=candidate();
  assert.equal(authorizeCandidate(c,policy).id,'mit-ocw');
  assert.throws(()=>authorizeCandidate(c),/SOURCE_FETCH_NOT_APPROVED/);
  assert.throws(()=>authorizeCandidate(c,{...policy,disabledSources:'mit-ocw'}),/SOURCE_FETCH_NOT_APPROVED/);
  assert.throws(()=>authorizeCandidate({...c,rightsStatus:'review_required'},policy),/RIGHTS_REVIEW_REQUIRED/);
  assert.throws(()=>authorizeCandidate({...c,originalAuthor:''},policy),/AUTHOR_REQUIRED/);
  assert.throws(()=>authorizeCandidate({...c,rightsReview:{...c.rightsReview,licenseId:'CC-BY-NC-SA-4.0'}},policy),/LICENSE_EVIDENCE_REQUIRED/);
  assert.throws(()=>authorizeCandidate({...c,rightsReview:{...c.rightsReview,reviewedAt:new Date(0)}},policy),/RIGHTS_REVIEW_REQUIRED/);
});
test('reject private/reserved IPs and unsafe redirect targets',async()=>{
  for(const ip of ['127.0.0.1','10.0.0.1','172.16.0.1','192.168.1.1','169.254.169.254','100.64.0.1','192.0.2.1','198.51.100.1','203.0.113.5','::1','::ffff:127.0.0.1','224.0.0.1'])assert.equal(publicIPv4(ip),false,ip);
  assert.equal(publicIPv4('8.8.8.8'),true);
  await assert.rejects(resolvePinned('ocw.mit.edu',async()=>[{address:'8.8.8.8'},{address:'127.0.0.1'}]),/UNSAFE_DNS/);
  assert.equal(await resolvePinned('ocw.mit.edu',async()=>[{address:'8.8.8.8'}]),'8.8.8.8');
  for(const url of ['http://ocw.mit.edu/a.pdf','https://ocw.mit.edu.evil.test/a.pdf','https://zenodo.org/a.pdf','https://127.0.0.1/a.pdf'])assert.throws(()=>checkedUrl(url,source),/UNSAFE_URL/);
});
test('exact 10 MiB stream accepted, one extra byte rejected',async()=>{
  const data=Buffer.alloc(MAX_NOTE_BYTES,0x20);data.write('%PDF-1.7');
  const guard=byteGuard();
  await pipeline(Readable.from([data.subarray(0,3),data.subarray(3)]),guard.stream,sink());
  assert.deepEqual(guard.result(),{bytes:MAX_NOTE_BYTES,fileHash:createHash('sha256').update(data).digest('hex')});
  const excess=byteGuard();
  await assert.rejects(pipeline(Readable.from([data,Buffer.from('x')]),excess.stream,sink()),/PDF_TOO_LARGE/);
});
test('fetch rejects malicious redirects and non-PDF bytes without real network',async()=>{
  const lookup=async()=>[{address:'8.8.8.8'}];
  await withTemp(async destination=>{
    let calls=0;
    await assert.rejects(fetchPdf({url:'https://ocw.mit.edu/a.pdf',source,destination,lookup,request:async()=>{calls++;return response([],{location:'https://127.0.0.1/a.pdf'},302);}}),/UNSAFE_URL/);
    assert.equal(calls,1);
    await assert.rejects(fetchPdf({url:'https://ocw.mit.edu/a.pdf',source,destination,lookup,request:async()=>response([Buffer.from('<html>error</html>')],{'content-type':'application/pdf'})}),/INVALID_PDF_MAGIC/);
  });
});
test('fetch validates length header and chunked limits independently',async()=>{
  const lookup=async()=>[{address:'8.8.8.8'}];
  await withTemp(async destination=>{
    await assert.rejects(fetchPdf({url:'https://ocw.mit.edu/a.pdf',source,destination,lookup,limit:16,request:async()=>response([],{'content-type':'application/pdf','content-length':'17'})}),/PDF_TOO_LARGE/);
    await assert.rejects(fetchPdf({url:'https://ocw.mit.edu/a.pdf',source,destination,lookup,limit:16,request:async()=>response([Buffer.from('%PDF-1.7'),Buffer.alloc(9)],{'content-type':'application/pdf'})}),/PDF_TOO_LARGE/);
  });
});
test('text hashes normalize whitespace but do not hash empty/short text',()=>{
  const base='Network protocol layering and routing information. '.repeat(20).trim();
  assert.equal(textFingerprint(base),textFingerprint(base.replaceAll(' ','\n  ')));
  assert.notEqual(textFingerprint(base),textFingerprint(base+' changed'));
  assert.equal(textFingerprint(''),null);
  assert.equal(textFingerprint('Short scanned text'),null);
  assert.equal(containsActiveContent({objects:[{'/AA':{}}]}),true);
});
test('inspection fails closed on scanner errors, encrypted or active PDFs',async()=>{
  await assert.rejects(inspectPdf('/fixture.pdf',{run:async()=>{throw new Error('scan failed');}}),/scan failed/);
  for(const [metadata,code] of [[{pages:[{}],encrypt:{encrypted:true}},'PDF_ENCRYPTED'],[{pages:[{}],qpdf:[{'/S':'/JavaScript'}]},'PDF_ACTIVE_CONTENT']]){
    await assert.rejects(inspectPdf('/fixture.pdf',{run:async(_binary,args)=>({stdout:args.includes('--json')?JSON.stringify(metadata):''})}),{code});
  }
  const result=await inspectPdf('/fixture.pdf',{run:async(_binary,args)=>({stdout:args.includes('--json')?JSON.stringify({pages:[{}],encrypt:{encrypted:false}}):''})});
  assert.equal(result.pageCount,1);assert.equal(result.textHash,null);assert.equal(result.requiresManualTextReview,true);
});
test('fingerprint ownership is idempotent and rejects conflicting owners',async()=>{
  const hashes={fileHash:'a'.repeat(64),textHash:'b'.repeat(64)};
  assert.equal(fingerprintKeys(hashes).length,2);
  assert.throws(()=>fingerprintKeys({fileHash:'invalid'}),/INVALID_FINGERPRINT/);
  const data=new Map(),session={};
  const model={findById(id){return {session(s){assert.equal(s,session);return {lean:async()=>data.get(id)};}};},async create(rows,opts){assert.equal(opts.session,session);for(const row of rows)data.set(row._id,row);}};
  await reserveFingerprints(model,hashes,{ownerType:'candidate',ownerId:'first',session});
  await reserveFingerprints(model,hashes,{ownerType:'candidate',ownerId:'first',session});
  assert.equal(data.size,2);
  await assert.rejects(reserveFingerprints(model,hashes,{ownerType:'candidate',ownerId:'second',session}),/DUPLICATE_CONTENT/);
});

test('whole-fetch deadline maps to FETCH_TIMEOUT but unrelated errors survive',async()=>{
 const lookup=async()=>[{address:'8.8.8.8'}];
 await withTemp(async destination=>{
   const controller=new AbortController();
   controller.abort(new DOMException('deadline','TimeoutError'));
   await assert.rejects(fetchPdf({url:'https://ocw.mit.edu/a.pdf',source,destination,lookup,signal:controller.signal}),{code:'FETCH_TIMEOUT'});
   const requestError=Object.assign(new Error('disk or request failure'),{code:'EIO'});
   const active=new AbortController();
   await assert.rejects(fetchPdf({url:'https://ocw.mit.edu/a.pdf',source,destination,lookup,signal:active.signal,request:async()=>{active.abort(new DOMException('deadline','TimeoutError'));throw requestError;}}),e=>e===requestError);
   const during=new AbortController();
   await assert.rejects(fetchPdf({url:'https://ocw.mit.edu/a.pdf',source,destination,lookup,signal:during.signal,request:async()=>{during.abort(new DOMException('deadline','TimeoutError'));throw Object.assign(new Error('aborted'),{name:'AbortError',code:'ABORT_ERR'});}}),{code:'FETCH_TIMEOUT'});
 });
});

test('sandbox mounts only the input file and required runtime, with no network or inherited env',()=>{
 const fixture=path.resolve('/tmp/test.pdf');
 const args=sandboxArguments('clamscan',['--no-summary','--infected',fixture],fixture);
 for(const flag of ['--unshare-all','--unshare-user','--disable-userns','--clearenv','--die-with-parent','--remount-ro','--as=2147483648'])assert.ok(args.includes(flag),flag);
 assert.ok(!args.includes('--share-net'));
 assert.ok(!args.includes('--bind'));
 assert.ok(!args.includes('/home'));
 assert.ok(!args.includes(process.cwd()+'/.env'));
 assert.deepEqual(args.slice(args.indexOf(fixture)-1,args.indexOf(fixture)+2),['--ro-bind',fixture,'/tmp/input.pdf']);
 assert.equal(args.at(-1),'/tmp/input.pdf');
 assert.ok(args.includes('--database=/var/lib/clamav'));
 const parser=sandboxArguments('pdftotext',['-enc','UTF-8',fixture,'-'],fixture);
 assert.ok(!parser.includes('/var/lib/clamav'));
 assert.throws(()=>sandboxArguments('bash',[fixture],fixture),/PDF_INSPECTION_FAILED/);
 assert.throws(()=>sandboxArguments('qpdf',['--check','/other.pdf'],fixture),/PDF_INSPECTION_FAILED/);
});
