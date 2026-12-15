'use strict';
const {randomBytes,timingSafeEqual}=require('node:crypto');
const {canReview}=require('./noteVisibility');
function token(req){
 if(!req.session||!canReview(req.user))return null;
 if(!req.session.noteReviewCsrf)req.session.noteReviewCsrf=randomBytes(32).toString('hex');
 return req.session.noteReviewCsrf;
}
function valid(req){
 const a=req.body?._csrf,b=req.session?.noteReviewCsrf;
 return typeof a==='string'&&typeof b==='string'&&/^[a-f0-9]{64}$/.test(a)&&/^[a-f0-9]{64}$/.test(b)&&timingSafeEqual(Buffer.from(a),Buffer.from(b));
}
function requireReview(req,res,next){
 res.set('Cache-Control','private, no-store');res.set('X-Robots-Tag','noindex, nofollow');
 if(!req.isAuthenticated?.()||!canReview(req.user))return res.sendStatus(403);
 return next();
}
module.exports={token,valid,requireReview};
