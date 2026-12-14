'use strict';
const {SCHEMA,SYSTEM}=require('./academicClassification');
const MODELS=Object.freeze({groq:'openai/gpt-oss-120b',gemini:'gemini-3.1-flash-lite'});
const count=v=>Number.isSafeInteger(v)&&v>=0?v:null;
function createProviders({http,env=process.env}){
 const opts={timeout:45000,maxRedirects:0,maxContentLength:256*1024,maxBodyLength:64*1024};
 const providers={};
 if(env.GROQ_API_KEY&&env.INGESTION_GROQ_FREE_CONFIRMED==='true')providers.groq=async prompt=>{
   const {data}=await http.post('https://api.groq.com/openai/v1/chat/completions',{
     model:MODELS.groq,messages:[{role:'system',content:SYSTEM},{role:'user',content:prompt}],
     reasoning_effort:'low',max_completion_tokens:1200,stream:false,
     response_format:{type:'json_schema',json_schema:{name:'academic_resource',strict:true,schema:SCHEMA}}
   },{...opts,headers:{Authorization:'Bearer '+env.GROQ_API_KEY,'Content-Type':'application/json'}});
   const choice=data?.choices?.[0];
   return {raw:choice?.finish_reason==='stop'?choice.message?.content:null,usage:{input:count(data?.usage?.prompt_tokens),output:count(data?.usage?.completion_tokens),total:count(data?.usage?.total_tokens),reasoning:count(data?.usage?.completion_tokens_details?.reasoning_tokens)}};
 };
 if(env.GEMINI_API_KEY&&env.INGESTION_GEMINI_FREE_CONFIRMED==='true')providers.gemini=async prompt=>{
   const {data}=await http.post('https://generativelanguage.googleapis.com/v1beta/models/'+MODELS.gemini+':generateContent',{
     systemInstruction:{parts:[{text:SYSTEM}]},contents:[{role:'user',parts:[{text:prompt}]}],
     generationConfig:{maxOutputTokens:1200,responseMimeType:'application/json',responseJsonSchema:SCHEMA,thinkingConfig:{thinkingLevel:'MINIMAL'}}
   },{...opts,headers:{'x-goog-api-key':env.GEMINI_API_KEY,'Content-Type':'application/json'}});
   const choice=data?.candidates?.[0],u=data?.usageMetadata||{};
   return {raw:choice?.finishReason==='STOP'?choice.content?.parts?.filter(p=>!p.thought).map(p=>p.text||'').join(''):null,usage:{input:count(u.promptTokenCount),output:count(u.candidatesTokenCount),total:count(u.totalTokenCount),reasoning:count(u.thoughtsTokenCount)}};
 };
 return providers;
}
module.exports={MODELS,createProviders};
