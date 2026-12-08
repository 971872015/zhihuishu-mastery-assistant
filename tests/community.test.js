'use strict';
const assert = require('node:assert/strict');
const {test} = require('node:test');
const {createHash} = require('node:crypto');
const Community = require('../extension/community');

const source = 'https://github.com/example/mastery-community-bank';
const question = {stem:'  Ａ 加 Ｂ？ ',type:'multi',options:[{text:' ２ '},{text:'3'},{text:' ７ '}]};
const sha = value => createHash('sha256').update(value).digest('hex');

async function fixture() {
  const id = await Community.questionId(question);
  const item = await Community.fingerprint(id,question,['7','2']);
  const name = id.slice(0,2);
  const shard = JSON.stringify({schema:1,entries:[item]});
  const catalog = version => JSON.stringify({schema:1,version,shards:{[name]:sha(shard)}});
  return {id,item,name,shard,catalog};
}

test('question and answer fingerprints survive Unicode normalization and ordering', async ()=>{
  const {id,item} = await fixture();
  const revised = {stem:'A 加 B?',type:'multi',options:[{text:'3'},{text:'7'},{text:'2'}]};
  assert.equal(id,sha(JSON.stringify(['A 加 B?','multi',['2','3','7']])));
  assert.equal(await Community.questionId(revised),id);
  assert.deepEqual(await Community.fingerprint(id,revised,['2','7']),item);
  assert.deepEqual((await Community.materialize(item,revised)).sort(),['2','7']);
  assert.equal(await Community.materialize(item,{...revised,type:'single'}),null);
  assert.equal(await Community.materialize(item,{...revised,options:[{text:'3'},{text:'7'}]}),null);
});

test('malformed cached fingerprints fall through without blocking answer matching', async () => {
  const {item} = await fixture();
  for (const damaged of [
    {...item,options:null},
    {...item,options:[item.options[0],item.options[0]]},
    {...item,answer:'0'.repeat(64)},
  ]) assert.equal(await Community.materialize(damaged,question),null);
});

test('sync uses private GET requests, keeps unchanged shards, and removes withdrawn shards', async ()=>{
  const {id,item,name,shard,catalog} = await fixture();
  const urls = [];
  let current = catalog(1);
  const fetcher = async (url,options)=>{
    assert.equal(options.method,'GET');
    assert.equal(options.credentials,'omit');
    assert.equal(options.redirect,'error');
    assert.equal(options.referrerPolicy,'no-referrer');
    assert.equal(options.body,undefined);
    urls.push(url);
    return new Response(url.endsWith('/catalog.json') ? current : shard);
  };
  const v1 = await Community.synchronize(source,null,fetcher);
  assert.equal(v1.version,1);
  assert.deepEqual(Community.index(v1).get(id),item);
  assert.deepEqual(urls.map(url=>new URL(url).pathname.split('/').at(-1)),['catalog.json',name+'.json']);
  current = catalog(2);
  const v2 = await Community.synchronize(source,v1,fetcher);
  assert.deepEqual(v2.shards,v1.shards);
  assert.equal(urls.length,3);
  current = JSON.stringify({schema:1,version:3,shards:{}});
  assert.equal(Community.index(await Community.synchronize(source,v2,fetcher)).size,0);
  assert.equal(await Community.synchronize(source,v2,()=>new Response(catalog(2))),v2);
  await assert.rejects(Community.synchronize(source,v2,()=>new Response(catalog(1))),/回退/);
});

test('sync rejects obsolete or malicious catalogs without requesting unrelated hosts', async ()=>{
  const malicious = ['https://github.com.evil.invalid/owner/bank','https://github.com/owner/bank?token=test',
    'https://github.com/owner/bank/../private','https://github.com/owner/bank.git','https://github.com@evil.invalid/owner/bank'];
  for (const url of malicious) await assert.rejects(Community.synchronize(url,null,()=>assert.fail('No fetch expected')),/地址/);
  const duplicate = '{"schema":1,"version":10,"version":1,"shards":{}}';
  await assert.rejects(Community.synchronize(source,null,()=>new Response(duplicate)),/JSON/);
  await assert.rejects(Community.synchronize(source,null,()=>new Response(' '.repeat(33 * 1024))),/大小/);
});

test('a failed shard cancels sibling downloads and leaves the previous cache usable for retry', async () => {
  const {id,item,name,shard,catalog} = await fixture();
  const cached = await Community.synchronize(source,null,url=>new Response(url.endsWith('/catalog.json') ? catalog(1) : shard));
  const otherName = name === 'ff' ? 'fe' : 'ff';
  const nextCatalog = JSON.stringify({schema:1,version:2,shards:{[name]:'1'.repeat(64),[otherName]:'2'.repeat(64)}});
  let siblingSignal;
  let siblingCanceled = false;
  let requests = 0;
  const failing = async (url,{signal}) => {
    requests++;
    if (url.endsWith('/catalog.json')) return new Response(nextCatalog);
    if (url.endsWith('/'+name+'.json')) return new Response(null,{status:503});
    siblingSignal = signal;
    return new Promise((resolve,reject) => {
      signal.addEventListener('abort',()=>{
        siblingCanceled = true;
        reject(signal.reason);
      },{once:true});
    });
  };
  await assert.rejects(Community.synchronize(source,cached,failing),/503/);
  assert.equal(requests,3);
  assert.equal(siblingSignal.aborted,true);
  assert.equal(siblingCanceled,true);
  assert.deepEqual(Community.index(cached).get(id),item);
  const withdrawn = JSON.stringify({schema:1,version:2,shards:{}});
  const refreshed = await Community.synchronize(source,cached,()=>new Response(withdrawn));
  assert.equal(refreshed.version,2);
  assert.equal(Community.index(refreshed).size,0);
});

test('a higher catalog version replaces a corrected answer without mutating earlier snapshots', async () => {
  const {id,item,name,shard,catalog} = await fixture();
  const cached = await Community.synchronize(source,null,url=>new Response(url.endsWith('/catalog.json') ? catalog(1) : shard));
  const correction = await Community.fingerprint(id,question,['2','3']);
  const correctedShard = JSON.stringify({schema:1,entries:[correction]});
  const correctedCatalog = JSON.stringify({schema:1,version:2,shards:{[name]:sha(correctedShard)}});
  const updated = await Community.synchronize(source,cached,url=>
    new Response(url.endsWith('/catalog.json') ? correctedCatalog : correctedShard));
  assert.deepEqual(Community.index(cached).get(id),item);
  const answer = Community.index(updated).get(id);
  assert.deepEqual(answer,correction);
  assert.deepEqual((await Community.materialize(answer,question)).sort(),['2','3']);
});
