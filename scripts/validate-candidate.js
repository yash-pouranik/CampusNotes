'use strict';
require('dotenv').config();
const mongoose=require('mongoose');
const {processCandidate}=require('../services/ingestion/pdfValidation.service');
async function main(){
  const [candidateId,...rest]=process.argv.slice(2);
  if(rest.length||!candidateId||!process.env.MONGODB_URI)throw new Error('INVALID_CONFIGURATION');
  await mongoose.connect(process.env.MONGODB_URI,{serverSelectionTimeoutMS:10000});
  const r=await processCandidate(candidateId);
  const v=r.validation;
  console.log(JSON.stringify({candidateId:r.candidateId,status:r.status,bytes:v.bytes,pageCount:v.pageCount,requiresManualTextReview:v.requiresManualTextReview,existingFingerprintCoverageIncomplete:v.existingFingerprintCoverageIncomplete},null,2));
}
main().catch(err=>{console.error('Candidate validation failed:',/^[A-Z_]+$/.test(err?.code||'')?err.code:'VALIDATION_FAILED');process.exitCode=1;}).finally(()=>mongoose.disconnect());
