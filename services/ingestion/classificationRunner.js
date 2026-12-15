'use strict';
const {validateOutput}=require('./academicClassification');
const {MODELS}=require('./academicProviders');
const {fail}=require('./pdfPolicy');
const {setTimeout:sleep}=require('node:timers/promises');
const GROQ_RETRY_DELAY_MS=5000;
const TRANSIENT_NETWORK_CODES=new Set(['ECONNABORTED','ETIMEDOUT','ECONNRESET','ECONNREFUSED','EPIPE','EAI_AGAIN','ERR_NETWORK']);
function groqRetryDelay(error,now=Date.now()){
 const status=Number(error?.response?.status);
 const transient=Number.isFinite(status)?status===408||(status>=500&&status<=599):TRANSIENT_NETWORK_CODES.has(error?.code);
 if(!transient)return null;
 const headers=error?.response?.headers;
 const raw=headers?.['retry-after']??headers?.get?.('retry-after');
 if(raw==null)return GROQ_RETRY_DELAY_MS;
 const value=String(raw).trim();
 const until=/^\d+(?:\.\d+)?$/.test(value)?Number(value)*1000:Date.parse(value)-now;
 if(!Number.isFinite(until)||until>GROQ_RETRY_DELAY_MS)return null;
 return GROQ_RETRY_DELAY_MS;
}
async function classifyWithFallback({input,providers,reserve,finish,runId,wait=sleep}){
 for(const provider of ['groq','gemini']){
   if(typeof providers[provider]!=='function')continue;
   const maxAttempts=provider==='groq'?2:1;
   for(let attempt=0;attempt<maxAttempts;attempt++){
     const id=await reserve(provider,runId);
     if(!id)throw fail('AI_BUDGET_EXHAUSTED');
     let response,classification;
     try{response=await providers[provider](input.prompt);}
     catch(e){
       const status=Number(e?.response?.status);
       const code=status===429?'AI_RATE_LIMIT':status===402?'AI_BILLING_BLOCKED':status===401||status===403?'AI_AUTH_ERROR':'AI_PROVIDER_ERROR';
       await finish(id,{status:'error',errorCode:code});
       const delay=provider==='groq'&&attempt===0?groqRetryDelay(e):null;
       if(delay!==null){await wait(delay);continue;}
       break;
     }
     try{classification=validateOutput(response?.raw,input.sample);}
     catch(e){await finish(id,{status:'invalid',usage:response?.usage,errorCode:e.code||'AI_INVALID_OUTPUT'});break;}
     await finish(id,{status:'success',usage:response.usage});
     return {classification,provider,model:MODELS[provider]};
   }
 }
 throw fail('AI_PROVIDERS_UNAVAILABLE');
}
module.exports={classifyWithFallback,groqRetryDelay};
