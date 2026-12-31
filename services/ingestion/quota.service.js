'use strict';
const LIMITS=Object.freeze({tavily:320,zenodo:80});
// Reserve before every request, including failed requests. No refunds or hidden retries.
async function reserveQuota(Model,provider,now=new Date()) {
  const limit=LIMITS[provider];
  if (!Object.hasOwn(LIMITS,provider)) throw new Error('UNKNOWN_PROVIDER');
  const key=provider+':'+now.toISOString().slice(0,7);
  const expiresAt=new Date(Date.UTC(now.getUTCFullYear(),now.getUTCMonth()+3,1));
  try {
    const row=await Model.findOneAndUpdate({_id:key,used:{$lt:limit}},{$inc:{used:1},$setOnInsert:{provider,expiresAt}},{upsert:true,new:true,setDefaultsOnInsert:false});
    return row?{allowed:true,used:row.used,limit}:{allowed:false,limit};
  } catch (err) {
    // A concurrent first insert or a full budget can produce duplicate _id.
    // Try update once without upsert; never grant a credit without an atomic increment.
    if(err?.code!==11000)throw err;
    const row=await Model.findOneAndUpdate({_id:key,used:{$lt:limit}},{$inc:{used:1}},{new:true});
    return row?{allowed:true,used:row.used,limit}:{allowed:false,limit};
  }
}
module.exports={LIMITS,reserveQuota};
