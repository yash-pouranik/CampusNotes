'use strict';
const https=require('node:https');
const dns=require('node:dns/promises');
const net=require('node:net');
const fs=require('node:fs');
const {Transform}=require('node:stream');
const {pipeline}=require('node:stream/promises');
const {createHash}=require('node:crypto');
const {MAX_NOTE_BYTES,fail}=require('./pdfPolicy');
const {sourceForUrl}=require('./sourceRegistry');
// Conservative IPv4-only policy: deny local/reserved, carrier NAT, documentation,
// benchmark, multicast and future-use ranges. IPv6 is not supported in this phase.
function publicIPv4(ip){
  if(net.isIP(ip)!==4)return false;
  const [a,b,c]=ip.split('.').map(Number);
  return !(a===0||a===10||a===127||a>=224||
    (a===100&&b>=64&&b<=127)||(a===169&&b===254)||(a===172&&b>=16&&b<=31)||
    (a===192&&(b===0||b===168||(b===88&&c===99)))||
    (a===198&&(b===18||b===19||(b===51&&c===100)))||
    (a===203&&b===0&&c===113));
}
function checkedUrl(value,source){
  let u;try{u=new URL(value);}catch{throw fail('UNSAFE_URL');}
  if(sourceForUrl(u.href)?.id!==source.id||!source.hosts.includes(u.hostname))throw fail('UNSAFE_URL');
  return u;
}
async function resolvePinned(host,lookup=dns.lookup){
  let timer;
  const results=await Promise.race([
    Promise.resolve().then(()=>lookup(host,{all:true,family:4,verbatim:true})),
    new Promise((_,reject)=>{timer=setTimeout(()=>reject(fail('DNS_TIMEOUT')),5000);})
  ]).finally(()=>clearTimeout(timer));
  if(!Array.isArray(results)||!results.length||results.some(r=>!publicIPv4(r.address)))throw fail('UNSAFE_DNS');
  return results[0].address;
}
function requestPinned(u,ip,signal,extraHeaders={}){
  return new Promise((resolve,reject)=>{
    const req=https.request(u,{
      method:'GET',agent:false,signal,autoSelectFamily:false,family:4,
      lookup:(_host,opts,cb)=>opts?.all?cb(null,[{address:ip,family:4}]):cb(null,ip,4),
      headers:{'Accept':'application/pdf, application/octet-stream','Accept-Encoding':'identity','User-Agent':'CampusNotesIngestion/1.0 (+https://campusnotes.bitbros.in)',...extraHeaders}
    },resolve);
    req.setTimeout(10000,()=>req.destroy(fail('FETCH_TIMEOUT')));
    req.on('error',reject);req.end();
  });
}
function byteGuard(limit=MAX_NOTE_BYTES){
  if(!Number.isSafeInteger(limit)||limit<1||limit>MAX_NOTE_BYTES)throw fail('INVALID_BYTE_LIMIT');
  let bytes=0,head=Buffer.alloc(0);
  const hash=createHash('sha256');
  const stream=new Transform({transform(chunk,_encoding,cb){
    bytes+=chunk.length;
    if(bytes>limit)return cb(fail('PDF_TOO_LARGE'));
    if(head.length<8)head=Buffer.concat([head,chunk.subarray(0,8-head.length)]);
    hash.update(chunk);cb(null,chunk);
  }});
  return {stream,result(){
    if(bytes<8||head.subarray(0,5).toString('ascii')!=='%PDF-')throw fail('INVALID_PDF_MAGIC');
    return {bytes,fileHash:hash.digest('hex')};
  }};
}
async function fetchPdf({url,source,destination,limit=MAX_NOTE_BYTES,lookup=dns.lookup,request=requestPinned,validateUrl,signal=AbortSignal.timeout(45000)}){
  if(!Number.isSafeInteger(limit)||limit<1||limit>MAX_NOTE_BYTES)throw fail('INVALID_BYTE_LIMIT');
  const check=validateUrl|| (value=>checkedUrl(value,source));
  try {
  let current=check(url);
  for(let redirects=0;redirects<=3;redirects++){
    signal.throwIfAborted();
    // DNS is revalidated and pinned on every hop; no automatic redirects or proxy.
    const ip=await resolvePinned(current.hostname,lookup);
    signal.throwIfAborted();
    const res=await request(current,ip,signal);
    const status=res.statusCode;
    if([301,302,303,307,308].includes(status)){
      res.destroy();
      if(redirects===3||typeof res.headers.location!=='string')throw fail('REDIRECT_LIMIT');
      current=check(new URL(res.headers.location,current).href);continue;
    }
    try{
      if(status!==200)throw fail('PDF_HTTP_ERROR');
      const type=String(res.headers['content-type']||'').split(';')[0].trim().toLowerCase();
      if(!['application/pdf','application/octet-stream'].includes(type))throw fail('PDF_CONTENT_TYPE');
      if(res.headers['content-encoding']&&res.headers['content-encoding']!=='identity')throw fail('PDF_ENCODING');
      const length=res.headers['content-length'];
      if(length!==undefined&&(!/^\d+$/.test(String(length))||Number(length)>limit))throw fail('PDF_TOO_LARGE');
      const guard=byteGuard(limit);
      await pipeline(res,guard.stream,fs.createWriteStream(destination,{flags:'wx',mode:0o600}),{signal});
      const result=guard.result();
      if(length!==undefined&&Number(length)!==result.bytes)throw fail('PDF_LENGTH_MISMATCH');
      return {...result,finalUrl:current.href};
    }catch(err){res.destroy();throw err;}
  }
  throw fail('REDIRECT_LIMIT');
  }catch(err){
    if(signal.aborted&&signal.reason?.name==='TimeoutError'&&(err===signal.reason||err?.name==='AbortError'||err?.code==='ABORT_ERR'))throw fail('FETCH_TIMEOUT');
    throw err;
  }
}
module.exports={publicIPv4,checkedUrl,resolvePinned,byteGuard,fetchPdf,requestPinned};
