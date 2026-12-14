'use strict';
const {validateOutput}=require('./academicClassification');
const {MODELS}=require('./academicProviders');
const {fail}=require('./pdfPolicy');
async function classifyWithFallback({input,providers,reserve,finish,runId}){
 for(const provider of ['groq','gemini']){
   if(typeof providers[provider]!=='function')continue;
   const id=await reserve(provider,runId);
   if(!id)throw fail('AI_BUDGET_EXHAUSTED');
   let response,classification;
   try{response=await providers[provider](input.prompt);}
   catch(e){
     const status=Number(e?.response?.status);
     const code=status===429?'AI_RATE_LIMIT':status===402?'AI_BILLING_BLOCKED':status===401||status===403?'AI_AUTH_ERROR':'AI_PROVIDER_ERROR';
     await finish(id,{status:'error',errorCode:code});continue;
   }
   try{classification=validateOutput(response?.raw,input.sample);}
   catch(e){await finish(id,{status:'invalid',usage:response?.usage,errorCode:e.code||'AI_INVALID_OUTPUT'});continue;}
   await finish(id,{status:'success',usage:response.usage});
   return {classification,provider,model:MODELS[provider]};
 }
 throw fail('AI_PROVIDERS_UNAVAILABLE');
}
module.exports={classifyWithFallback};
