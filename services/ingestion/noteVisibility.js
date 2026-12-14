'use strict';
// Preserve previously public legacy records lacking isVerified; explicit new statuses fail closed.
function publicNotes(){
 return {$and:[
   {isVerified:{$ne:false}},
   {$or:[{status:'approved'},{status:{$exists:false}}]},
   {$or:[{'provenance.origin':{$ne:'imported'}},{status:'approved',isVerified:true}]}
 ]};
}
function isPublic(note){
 return Boolean(note&&note.isVerified!==false&&(note.status===undefined||note.status==='approved')&&(note.provenance?.origin!=='imported'||(note.status==='approved'&&note.isVerified===true)));
}
function isImported(note){return note?.provenance?.origin==='imported';}
function canReview(user){return Boolean(user&&!user.isBlocked&&!user.isServiceAccount&&(user.roles?.isDev===true||user.roles?.isAdmin===true||user.roles?.isModerator===true));}
function canReviewImport(user){return Boolean(user&&!user.isBlocked&&(user.roles?.isDev===true||user.roles?.isAdmin===true));}
function pendingNotes(){return {isVerified:false,$or:[{status:'pending'},{status:{$exists:false}}]};}
module.exports={publicNotes,isPublic,isImported,canReview,canReviewImport,pendingNotes};
