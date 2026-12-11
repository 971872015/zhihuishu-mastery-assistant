'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const Community = require('../extension/community');
const Corrections = require('../extension/community-corrections');

async function example() {
  const question = {stem:'2 + 2 = ?',type:'single',options:[{text:'4'},{text:'5'}]};
  const id = await Community.questionId(question);
  const wrong = await Community.fingerprint(id,question,['5']);
  const right = await Community.fingerprint(id,question,['4']);
  return {wrong,right,data:Corrections.proposal({source:Corrections.official,version:8,answer:wrong.answer},right)};
}

test('correction targets one versioned public entry and contains only fingerprints',async()=>{
  const {wrong,right,data} = await example();
  assert.equal(Corrections.matches(wrong,data,8),true);
  assert.equal(Corrections.matches(right,data,8),false);
  assert.equal(Corrections.matches(wrong,data,9),false);
  assert.equal(Corrections.proposal({source:Corrections.official,version:8,answer:right.answer},right),null);
  assert.equal(Corrections.proposal({source:'https://github.com/example/other',version:8,answer:wrong.answer},right),null);
  const suffix = await Community.answerId(data.question,[wrong.answer,right.answer]);
  const name = suffix.slice(0,32);
  const branch = 'msa-correction-'+name+'-v8';
  const opts = {account:'example',token:'github_pat_'+'x'.repeat(25)};
  const calls = [];
  let previous;
  const fetcher = async(url,request)=>{
    const {pathname,search} = new URL(url);
    assert.equal(new URL(url).origin,'https://api.github.com');
    assert.equal(request.redirect,'error');
    const body = request.body ? JSON.parse(request.body) : null;
    calls.push({pathname,method:request.method});
    if (pathname.endsWith('/pulls') && request.method==='GET') {
      assert.ok(search.includes('state=all'));
      return Response.json(previous?[previous]:[]);
    }
    if (pathname==='/repos/example/mastery-community-bank') {
      return Response.json({fork:true,private:false,parent:{full_name:'971872015/mastery-community-bank'}});
    }
    if (pathname.endsWith('/git/ref/heads/main')) return Response.json({object:{sha:'a'.repeat(40)}});
    if (pathname.endsWith('/git/ref/heads/'+branch)) return new Response(null,{status:404});
    if (pathname.endsWith('/git/refs')) {
      assert.equal(body.ref,'refs/heads/'+branch);
      return Response.json({});
    }
    if (pathname.endsWith('/contents/corrections/'+name+'.json')) {
      if (request.method==='GET') return new Response(null,{status:404});
      assert.equal(body.branch,branch);
      assert.deepEqual(JSON.parse(atob(body.content)),data);
      assert.doesNotMatch(atob(body.content),/course|explanation|account/);
      return Response.json({});
    }
    if (pathname.endsWith('/pulls')) {
      assert.equal(body.head,'example:'+branch);
      assert.equal(body.base,'main');
      assert.match(body.body,/opted in to public sharing under CC0 1.0/);
      previous = {number:28,state:'open',head:{ref:branch,repo:{full_name:'example/mastery-community-bank'}}};
      return Response.json(previous,{status:201});
    }
    throw Error('Unexpected transport call '+pathname);
  };
  assert.deepEqual(await Corrections.submit(data,{...opts,fetcher}),{number:28,state:'submitted'});
  const checkpoint = calls.length;
  assert.deepEqual(await Corrections.submit(data,{...opts,fetcher}),{number:28,state:'submitted'});
  assert.equal(calls.length,checkpoint+1);
  await assert.rejects(Corrections.submit(data,{...opts,fetcher,allowed:async()=>false}),/授权已关闭/);
  assert.equal(calls.length,checkpoint+1);
});
