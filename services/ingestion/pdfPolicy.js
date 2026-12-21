'use strict';
const MAX_NOTE_BYTES=10*1024*1024;
const {sourceForUrl}=require('./sourceRegistry');
const {safeHttpUrl}=require('./provenance');
const LICENSES=Object.freeze({
  'CC0-1.0':'https://creativecommons.org/publicdomain/zero/1.0/',
  'CC-BY-4.0':'https://creativecommons.org/licenses/by/4.0/',
  'CC-BY-SA-4.0':'https://creativecommons.org/licenses/by-sa/4.0/'
});
function fail(code){return Object.assign(new Error(code),{code});}
// Explicit operator authorization is distinct from search allowlisting.
// No automated inference of permission from metadata or licenseHint.
function authorizeCandidate(candidate,{approvedSources='',disabledSources='',now=Date.now()}={}){
  const allowed=new Set(String(approvedSources).split(',').map(v=>v.trim()).filter(Boolean));
  const disabled=new Set(String(disabledSources).split(',').map(v=>v.trim()).filter(Boolean));
  const source=sourceForUrl(candidate.fileUrl);
  const pageSource=sourceForUrl(candidate.sourcePageUrl);
  if(!source||!pageSource||source.id!==candidate.sourceId||pageSource.id!==source.id||!allowed.has(source.id)||disabled.has(source.id))throw fail('SOURCE_FETCH_NOT_APPROVED');
  if(source.rightsHint==='link_only_default')throw fail('SOURCE_LINK_ONLY');
  const r=candidate.rightsReview||{};
  const reviewed=new Date(r.reviewedAt).getTime();
  if(candidate.rightsStatus!=='verified'||r.fetchAllowed!==true||r.redistributionAllowed!==true||!r.reviewerId||!Number.isFinite(reviewed)||reviewed>now||now-reviewed>30*86400000)throw fail('RIGHTS_REVIEW_REQUIRED');
  if(!Object.hasOwn(LICENSES,r.licenseId)||safeHttpUrl(r.licenseUrl)!==LICENSES[r.licenseId]||!safeHttpUrl(r.evidenceUrl)||!String(r.evidenceExcerpt||'').trim())throw fail('LICENSE_EVIDENCE_REQUIRED');
  if(r.licenseId!=='CC0-1.0'&&!String(candidate.originalAuthor||'').trim())throw fail('AUTHOR_REQUIRED');
  return source;
}
module.exports={MAX_NOTE_BYTES,LICENSES,authorizeCandidate,fail};
