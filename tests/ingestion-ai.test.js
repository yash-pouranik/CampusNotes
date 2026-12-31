'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {SCHEMA,SYSTEM,prepareInput,validateOutput}=require('../services/ingestion/academicClassification');
const {createProviders,MODELS}=require('../services/ingestion/academicProviders');
const {classifyWithFallback,groqRetryDelay}=require('../services/ingestion/classificationRunner');
const text=('Unit 1: Network protocols and packet routing. Network protocols define communication rules. ').repeat(20);
const input=prepareInput({subjectHint:'Computer Networks',validation:{fileHash:'a'.repeat(64)}},text);
const output={title:'Network protocols',description:'The excerpt describes network protocols and packet routing.',topics:['Network protocols','packet routing'],resourceType:'lecture_notes',language:'English',relevanceScore:0.95,confidence:0.9,unit:1,evidence:['Network protocols define communication rules.']};
const valid=()=>JSON.stringify(output);
test('strict output permits only grounded topics, evidence and explicit unit',()=>{
 const v=validateOutput(valid(),input.sample);assert.equal(v.unit,1);assert.equal(v.requiresReview,true);assert.equal(v.evidence,undefined);
 for(const invalid of [{...output,status:'approved'},{...output,unit:2},{...output,topics:['quantum computing']},{...output,evidence:['made up statement']},{...output,description:'<script>unsafe content</script>'}]){
  assert.throws(()=>validateOutput(JSON.stringify(invalid),input.sample));
 }
});
test('input is bounded, basic contact patterns redacted and cache key contextual',()=>{
 const long=text.repeat(20)+'secret';const c={subjectHint:'Networks',validation:{fileHash:'a'.repeat(64)}};
 const a=prepareInput(c,'student@example.com 9876543210 '+long);assert.ok(a.sample.length<=10000);assert.ok(!a.sample.includes('student@example.com'));assert.ok(!a.sample.includes('9876543210'));assert.ok(!a.sample.includes('secret'));
 assert.notEqual(a.cacheKey,prepareInput({...c,subjectHint:'DBMS'},'student@example.com 9876543210 '+long).cacheKey);
 assert.throws(()=>prepareInput(c,'short'),/AI_TEXT_REVIEW_REQUIRED/);
});
test('both exact models configured only after explicit free tier confirmation',async()=>{
 const env={GROQ_API_KEY:'x',GEMINI_API_KEY:'y'};
 assert.deepEqual(Object.keys(createProviders({env,http:{}})),[]);
 const requests=[];const http={async post(url,body,options){requests.push({url,body,options});return url.includes('groq')?{data:{choices:[{finish_reason:'stop',message:{content:valid()}}],usage:{prompt_tokens:100,completion_tokens:50,total_tokens:150}}}:{data:{candidates:[{finishReason:'STOP',content:{parts:[{text:valid()}]}}],usageMetadata:{promptTokenCount:100,candidatesTokenCount:30,thoughtsTokenCount:20,totalTokenCount:150}}};}};
 const p=createProviders({http,env:{...env,INGESTION_GROQ_FREE_CONFIRMED:'true',INGESTION_GEMINI_FREE_CONFIRMED:'true'}});
 assert.equal((await p.groq(input.prompt)).usage.total,150);assert.equal((await p.gemini(input.prompt)).usage.reasoning,20);
 assert.equal(requests[0].body.model,MODELS.groq);assert.equal(MODELS.groq,'openai/gpt-oss-120b');assert.equal(requests[0].body.response_format.json_schema.strict,true);
 assert.ok(requests[1].url.includes('gemini-3.1-flash-lite:generateContent'));
 for(const req of requests){assert.equal(req.options.maxRedirects,0);assert.equal(req.body.tools,undefined);}
});
test('failed primary and fallback each reserve a separate attempt',async()=>{
 const events=[];const reserve=async provider=>{events.push('reserve:'+provider);return provider;};const finish=async(id,result)=>events.push(id+':'+result.status);
 const r=await classifyWithFallback({input,runId:'run',reserve,finish,providers:{groq:async()=>{throw {response:{status:429}};},gemini:async()=>({raw:valid(),usage:{total:150}})}});
 assert.equal(r.provider,'gemini');assert.deepEqual(events,['reserve:groq','groq:error','reserve:gemini','gemini:success']);
});
test('invalid JSON falls back, but exhausted budget never makes provider call',async()=>{
 let calls=0;
 const r=await classifyWithFallback({input,runId:'run',reserve:async p=>p,finish:async()=>{},providers:{groq:async()=>({raw:'bad'}),gemini:async()=>({raw:valid()})}});assert.equal(r.provider,'gemini');
 await assert.rejects(classifyWithFallback({input,runId:'run',reserve:async()=>null,finish:async()=>{},providers:{groq:async()=>{calls++;}}}),/AI_BUDGET_EXHAUSTED/);assert.equal(calls,0);
});
test('primary success avoids unnecessary fallback',async()=>{
 let fallback=0;
 const r=await classifyWithFallback({input,runId:'run',reserve:async p=>p,finish:async()=>{},providers:{groq:async()=>({raw:valid(),usage:{total:150}}),gemini:async()=>{fallback++;}}});
 assert.equal(r.provider,'groq');assert.equal(fallback,0);
});

test('transient Groq failure retries once after five seconds with separate reservation',async()=>{
 const events=[];let calls=0;
 const r=await classifyWithFallback({input,runId:'r',reserve:async(p,id)=>{assert.equal(id,'r');events.push('reserve:'+p);return String(events.length);},finish:async(id,out)=>events.push(out.status),wait:async ms=>events.push('wait:'+ms),providers:{groq:async()=>{if(++calls===1)throw {code:'ECONNRESET'};return {raw:valid(),usage:{total:150}};},gemini:async()=>assert.fail('unexpected fallback')}});
 assert.equal(r.provider,'groq');assert.deepEqual(events,['reserve:groq','error','wait:5000','reserve:groq','success']);
});
test('two transient Groq failures fall back once to Gemini',async()=>{
 const reserved=[],waits=[];let calls=0;
 const r=await classifyWithFallback({input,runId:'r',reserve:async p=>{reserved.push(p);return String(reserved.length);},finish:async()=>{},wait:async ms=>waits.push(ms),providers:{groq:async()=>{calls++;throw {response:{status:503}};},gemini:async()=>({raw:valid()})}});
 assert.equal(r.provider,'gemini');assert.equal(calls,2);assert.deepEqual(reserved,['groq','groq','gemini']);assert.deepEqual(waits,[5000]);
});
test('retry cannot bypass exhausted attempt budget',async()=>{
 let reserved=0,calls=0,fallback=0;
 await assert.rejects(classifyWithFallback({input,runId:'r',reserve:async()=>++reserved===1?'first':null,finish:async()=>{},wait:async()=>{},providers:{groq:async()=>{calls++;throw {code:'ETIMEDOUT'};},gemini:async()=>{fallback++;}}}),/AI_BUDGET_EXHAUSTED/);
 assert.equal(calls,1);assert.equal(fallback,0);
});
test('permanent errors and rate limits do not retry Groq',async()=>{
 for(const status of [400,401,402,403,404,422,429]){
  const providersCalled=[];
  const r=await classifyWithFallback({input,runId:'r',reserve:async p=>p,finish:async()=>{},wait:async()=>assert.fail('unexpected retry delay'),providers:{groq:async()=>{providersCalled.push('groq');throw {response:{status}};},gemini:async()=>{providersCalled.push('gemini');return {raw:valid()};}}});
  assert.equal(r.provider,'gemini');assert.deepEqual(providersCalled,['groq','gemini']);
 }
});
test('retry delay respects bounded Retry-After and avoids excessive waits',()=>{
 assert.equal(groqRetryDelay({response:{status:503,headers:{'retry-after':'3'}}}),5000);
 assert.equal(groqRetryDelay({response:{status:503,headers:{'retry-after':'60'}}}),null);
 assert.equal(groqRetryDelay({response:{status:429,headers:{'retry-after':'1'}}}),null);
 assert.equal(groqRetryDelay({response:{status:503,headers:{'retry-after':'invalid'}}}),null);
 assert.equal(groqRetryDelay({code:'ERR_CANCELED'}),null);
});

test('unit labels require a complete whole number',()=>{
 const decimal=input.sample.replaceAll('Unit 1:','Unit 1.5:');
 assert.throws(()=>validateOutput(valid(),decimal),/AI_UNGROUNDED_UNIT/);
 assert.equal(validateOutput(JSON.stringify({...output,unit:null}),decimal).unit,null);
 assert.equal(validateOutput(valid(),input.sample).unit,1);
});

test('provider evidence schema and prompt match validation limits',()=>{
 const evidence=SCHEMA.properties.evidence;
 assert.equal(evidence.minItems,1);assert.equal(evidence.maxItems,3);
 assert.equal(evidence.items.minLength,8);assert.equal(evidence.items.maxLength,180);
 assert.match(SYSTEM,/1 to 3 exact contiguous quotes/);
 const quote='Network protocols define communication rules.';
 assert.doesNotThrow(()=>validateOutput(JSON.stringify({...output,evidence:[quote,quote,quote]}),input.sample));
 assert.throws(()=>validateOutput(JSON.stringify({...output,evidence:[quote,quote,quote,quote]}),input.sample),/AI_UNGROUNDED_EVIDENCE/);
 assert.throws(()=>validateOutput(JSON.stringify({...output,evidence:[text.slice(0,181)]}),input.sample),/AI_UNGROUNDED_EVIDENCE/);
});
