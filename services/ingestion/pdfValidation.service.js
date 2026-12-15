'use strict';
const os=require('node:os');
const path=require('node:path');
const fs=require('node:fs/promises');
const {randomUUID}=require('node:crypto');
const mongoose=require('mongoose');
const Candidate=require('../../models/discoveryCandidate');
const Note=require('../../models/note');
const Fingerprint=require('../../models/contentFingerprint');
const {authorizeCandidate,fail}=require('./pdfPolicy');
const {fetchPdf}=require('./securePdfFetch');
const {inspectPdf}=require('./pdfInspection');
const {reserveFingerprints,fingerprintKeys}=require('./fingerprint.service');
const KNOWN_CODES=new Set(['SOURCE_FETCH_NOT_APPROVED','SOURCE_LINK_ONLY','RIGHTS_REVIEW_REQUIRED','LICENSE_EVIDENCE_REQUIRED','AUTHOR_REQUIRED','UNSAFE_URL','UNSAFE_DNS','DNS_TIMEOUT','FETCH_TIMEOUT','PDF_TOO_LARGE','INVALID_PDF_MAGIC','REDIRECT_LIMIT','PDF_HTTP_ERROR','PDF_CONTENT_TYPE','PDF_ENCODING','PDF_LENGTH_MISMATCH','PDF_INSPECTION_FAILED','PDF_SCAN_TIMEOUT_OR_KILLED','PDF_MALWARE_DETECTED','PDF_SCANNER_ERROR','PDF_QPDF_CHECK_FAILED','PDF_QPDF_METADATA_FAILED','PDF_TEXT_EXTRACTION_FAILED','PDF_ENCRYPTED','PDF_ACTIVE_CONTENT','PDF_METADATA_INVALID','PDF_ACTIVE_OR_ENCRYPTED','PDF_PAGE_LIMIT','DUPLICATE_CONTENT','PROCESSING_LEASE_LOST','RIGHTS_CHANGED']);
function safeCode(err){return KNOWN_CODES.has(err?.code)?err.code:'VALIDATION_FAILED';}
async function claim(candidateId,token){
  return Candidate.findOneAndUpdate({_id:candidateId,rightsStatus:'verified',$or:[
    {status:{$in:['discovered','review','failed']}},
    {status:'processing',processingLeaseUntil:{$lte:new Date()}}
  ]},{$set:{status:'processing',processingToken:token,processingLeaseUntil:new Date(Date.now()+10*60*1000)},$unset:{validationError:1}},{new:true}).lean();
}
function rightsSnapshot(candidate){
  const r=candidate.rightsReview||{};
  return JSON.stringify([candidate.sourceId,candidate.fileUrl,candidate.sourcePageUrl,candidate.originalAuthor,candidate.rightsStatus,String(r.reviewerId),String(r.reviewedAt),r.fetchAllowed,r.redistributionAllowed,r.licenseId,r.licenseUrl,r.evidenceUrl,r.evidenceExcerpt]);
}
async function processCandidate(candidateId,{env=process.env}={}){
  if(env.INGESTION_PDF_VALIDATION_ENABLED!=='true')throw fail('PDF_VALIDATION_DISABLED');
  if(!/^[a-f0-9]{64}$/.test(candidateId))throw fail('INVALID_CANDIDATE_ID');
  const token=randomUUID();
  const candidate=await claim(candidateId,token);
  if(!candidate)throw fail('CANDIDATE_NOT_READY');
  let temp;
  const claimFilter={_id:candidateId,status:'processing',processingToken:token};
  try{
    const source=authorizeCandidate(candidate,{approvedSources:env.INGESTION_APPROVED_FETCH_SOURCES,disabledSources:env.INGESTION_DISABLED_SOURCES});
    temp=await fs.mkdtemp(path.join(os.tmpdir(),'cn-pdf-'));
    await fs.chmod(temp,0o700);
    const destination=path.join(temp,'source.pdf');
    const downloaded=await fetchPdf({url:candidate.fileUrl,source,destination});
    const inspected=await inspectPdf(destination);
    const hashes={fileHash:downloaded.fileHash,textHash:inspected.textHash};
    const session=await mongoose.startSession();
    let validation;
    try{
      await session.withTransaction(async()=>{
        const current=await Candidate.findOne({...claimFilter,processingLeaseUntil:{$gt:new Date()}}).session(session).lean();
        if(!current)throw fail('PROCESSING_LEASE_LOST');
        if(rightsSnapshot(current)!==rightsSnapshot(candidate))throw fail('RIGHTS_CHANGED');
        authorizeCandidate(current,{approvedSources:env.INGESTION_APPROVED_FETCH_SOURCES,disabledSources:env.INGESTION_DISABLED_SOURCES});
        const conditions=[{'fingerprints.fileHash':hashes.fileHash}];
        if(hashes.textHash)conditions.push({'fingerprints.textHash':hashes.textHash});
        if(await Note.exists({$or:conditions}).session(session))throw fail('DUPLICATE_CONTENT');
        // Existing notes without fingerprints are explicitly flagged, not assumed unique.
        const incomplete=Boolean(await Note.exists({$or:[{'fingerprints.fileHash':{$exists:false}},{'fingerprints.fileHash':null},{'fingerprints.fileHash':''}]}).session(session));
        await reserveFingerprints(Fingerprint,hashes,{ownerType:'candidate',ownerId:candidateId,session});
        validation={...hashes,bytes:downloaded.bytes,pageCount:inspected.pageCount,finalUrl:downloaded.finalUrl,validatedAt:new Date(),requiresManualTextReview:inspected.requiresManualTextReview,existingFingerprintCoverageIncomplete:incomplete};
        const result=await Candidate.updateOne(claimFilter,{$set:{status:'validated',validation},$unset:{processingToken:1,processingLeaseUntil:1,validationError:1}},{session,runValidators:true});
        if(result.modifiedCount!==1)throw fail('PROCESSING_LEASE_LOST');
      });
    }catch(err){
      if(err?.code===11000){
        const conflict=await Fingerprint.exists({_id:{$in:fingerprintKeys(hashes).map(k=>k._id)},$or:[{ownerType:{$ne:'candidate'}},{ownerId:{$ne:candidateId}}]});
        if(conflict)throw fail('DUPLICATE_CONTENT');
      }
      throw err;
    }finally{await session.endSession();}
    // Text sample remains in process memory for future AI stage; never print or persist it.
    return {candidateId,status:'validated',validation,textSample:inspected.textSample};
  }catch(err){
    const code=safeCode(err);
    await Candidate.updateOne(claimFilter,{$set:{status:code==='DUPLICATE_CONTENT'?'duplicate':'failed',validationError:code},$unset:{processingToken:1,processingLeaseUntil:1}});
    throw fail(code);
  }finally{if(temp)await fs.rm(temp,{recursive:true,force:true});}
}
module.exports={processCandidate,rightsSnapshot};
