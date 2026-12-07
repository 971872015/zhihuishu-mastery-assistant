'use strict';
const test=require('node:test'), assert=require('node:assert/strict');
const O=require('../extension/ollama.js');
const API=require('../extension/answer-api.js');
const m=[{role:'user',content:'Reply with 2'}];
const ok=()=>({ok:true,json:async()=>({message:{content:'2'}})});
const fail=status=>({ok:false,status});
test('request is fixed to loopback and disallows redirects and credentials',async()=>{
 const r=await O.request({},m,{model:'ignored',stream:true,format:'json'},{fetcher:async(url,req)=>{
  assert.equal(url,'http://127.0.0.1:11434/api/chat');assert.equal(req.redirect,'error');assert.equal(req.credentials,'omit');
  const b=JSON.parse(req.body);assert.equal(b.model,'qwen3.5:4b');assert.equal(b.stream,false);assert.equal(b.format,'json');return ok();
 }});
 assert.deepEqual(r,{content:'2',attempts:1});
});
test('403, 404 and invalid model response never retry',async()=>{
 for(const [response,message] of [[fail(403),/403/],[fail(404),/404/],[{ok:true,json:async()=>({})},/未返回有效文本/]]){
  let calls=0;
  const r=await O.request({},m,{}, {fetcher:async()=>{calls++;return response;},wait:async()=>{}});
  assert.equal(calls,1);assert.match(r.error,message);assert.equal(r.attempts,1);
 }
});
test('temporary failure retries once within total budget',async()=>{
 let clock=0,calls=0,limits=[];
 const r=await O.request({},m,{}, {now:()=>clock,signal:ms=>{limits.push(ms);return new AbortController().signal;},wait:async ms=>{clock+=ms;},fetcher:async()=>{calls++;if(calls===1){clock+=15000;return fail(503);}return ok();}});
 assert.deepEqual(limits,[25000,11000]);assert.deepEqual(r,{content:'2',attempts:2});
});
test('full 25s timeout does not start a second attempt',async()=>{
 let clock=0,calls=0;
 const r=await O.request({},m,{}, {now:()=>clock,fetcher:async()=>{calls++;clock+=25000;throw new DOMException('timeout','TimeoutError');}});
 assert.equal(calls,1);assert.match(r.error,/超时/);
});
test('stop cancels an in-flight fetch without retry',async()=>{
 const parent=new AbortController();let calls=0;
 const r=await O.request({},m,{}, {cancel:parent.signal,fetcher:async(_,{signal})=>{calls++;parent.abort();assert.equal(signal.aborted,true);throw signal.reason;}});
 assert.equal(calls,1);assert.match(r.error,/取消/);
});
test('compatible endpoints permit HTTPS and loopback HTTP without URL credentials',()=>{
 assert.deepEqual(API.endpoint('https://models.example/v1/'),{
  url:'https://models.example/v1/chat/completions',permission:'https://models.example/*'
 });
 assert.equal(API.endpoint('http://127.0.0.1:9000/v1/chat/completions').url,
  'http://127.0.0.1:9000/v1/chat/completions');
 for(const url of ['http://models.example/v1','https://user:pass@models.example/v1',
  'https://models.example/v1?token=x','file:///tmp/model']) assert.throws(()=>API.endpoint(url));
});
test('compatible client rejects redirects, limits retries, and reports errors without credentials',async()=>{
 const target=API.endpoint('https://models.example/v1');
 const apiKey=require('node:crypto').randomUUID();
 let calls=0;
 const failure=await O.request({model:'practice-model'},m,{}, {
  compatible:{...target,apiKey},wait:async()=>{},fetcher:async(url,options)=>{
   calls++;
   assert.equal(url,target.url);
   assert.equal(options.redirect,'error');
   assert.equal(options.credentials,'omit');
   assert.equal(options.headers.Authorization,'Bearer '+apiKey);
   assert.equal(JSON.parse(options.body).response_format.type,'json_object');
   if(calls===1) return {ok:false,status:503};
   throw Error(apiKey);
  }
 });
 assert.equal(calls,2);
 assert.ok(!failure.error.includes(apiKey));
});
