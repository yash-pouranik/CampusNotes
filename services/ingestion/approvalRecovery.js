'use strict';
const {fail}=require('./pdfPolicy');
function recoveryIntent(note){
 const m=note?.moderation||{};
 if(note?.status!=='pending'||note.isVerified!==false||note.provenance?.origin!=='imported'||!['queued','processing','reconcile'].includes(m.approvalState)||note.fileUrl)throw fail('RECOVERY_NOT_ELIGIBLE');
 if(!/^[a-f0-9]{24}$/.test(String(note._id))||!/^[a-f0-9]{32}$/.test(m.approvalToken||''))throw fail('RECOVERY_INTENT_INVALID');
 const expected='campusNotes/imported/'+String(note._id)+'-'+m.approvalToken+'.pdf';
 if(Boolean(m.assetPublicId)!==Boolean(m.assetCloudName)||m.assetPublicId&&m.assetPublicId!==expected)throw fail('RECOVERY_INTENT_INVALID');
 return {publicId:m.assetPublicId||null,cloudName:m.assetCloudName||null,token:m.approvalToken};
}
module.exports={recoveryIntent};
