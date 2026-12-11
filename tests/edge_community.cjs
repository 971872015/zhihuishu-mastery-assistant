'use strict';

const assert = require('node:assert/strict');
const {createHash} = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const C = require('../extension/core');
const F = require('./fixture');
const exercise = require('./edge_native.cjs');

const source = 'https://github.com/example/mastery-community-bank';
const remote = 'https://raw.githubusercontent.com/example/mastery-community-bank/main/';
const digest = value => createHash('sha256').update(value).digest('hex');
const questionId = row => digest(C.key(row.question));
function entry(row, answers = row.answers) {
  const question = questionId(row);
  const options = answers.map(text => digest(JSON.stringify(['msa-option-v1', question, C.norm(text)]))).sort();
  return {question,options,answer:digest(JSON.stringify(['msa-answer-v1', question, options]))};
}
function snapshot(version, rows) {
  const groups = Object.groupBy(rows, row => row.question.slice(0, 2));
  const files = Object.fromEntries(Object.entries(groups).map(([prefix, entries]) => [
    'shards/'+prefix+'.json', JSON.stringify({schema:1,entries:entries.slice().sort((a,b) => a.question.localeCompare(b.question))})
  ]));
  files['catalog.json'] = JSON.stringify({schema:1,version,shards:Object.fromEntries(Object.entries(files).map(([file, bytes]) => [
    file.slice(7, 9), digest(bytes)
  ]))});
  return files;
}

module.exports = async (args) => {
  const {root,profile,popup,evaluate,wait,value,send,log,connectWorker} = args;
  const points = F.course(undefined, 5);
  const [trusted,local,conflicting,unknown,extra] = points;
  const wrong = conflicting.question.options.find(({text}) => !conflicting.answers.includes(text));
  const initial = [entry(trusted),entry(conflicting, [wrong.text])];
  const good = snapshot(2, [...initial,entry(extra)]);
  let files = snapshot(1, initial);
  let offline = false;
  const requests = [];
  const worker = await connectWorker();
  worker.on('Fetch.requestPaused', event => {
    const {requestId,request} = event;
    requests.push(request);
    const name = request.url.startsWith(remote) && request.url.slice(remote.length);
    if (!name || offline) {
      return worker.send('Fetch.failRequest',{requestId,errorReason:offline?'InternetDisconnected':'BlockedByClient'});
    }
    if (!Object.hasOwn(files,name)) return worker.send('Fetch.fulfillRequest',{requestId,responseCode:404});
    return worker.send('Fetch.fulfillRequest',{requestId,responseCode:200,
      responseHeaders:[{name:'Content-Type',value:'application/json; charset=utf-8'}],
      body:Buffer.from(files[name]).toString('base64')});
  });
  await worker.send('Fetch.enable',{patterns:[{urlPattern:remote+'*'}]});
  const useSource = () => value('community-sync',{source});
  const checkStatus = () => value('community-status');
  assert.match((await send('community-sync',{source:'https://example.invalid/data'})).error,/GitHub|地址/i);
  assert.equal(requests.length,0);
  await evaluate(popup,`(() => {
    document.querySelector('#community-sync').click();
    const field=document.querySelector('#community-source');
    field.value=${JSON.stringify(source)};
    field.dispatchEvent(new Event('input',{bubbles:true}));
    document.querySelector('#community-confirm').click();
    return true;
  })()`);
  await wait(async()=> (await checkStatus()).count===2);
  assert.equal((await checkStatus()).version,1);

  const start = requests.length;
  files = good;
  const v2 = await useSource();
  assert.equal(v2.version,2);
  assert.equal(v2.count,3);
  assert.ok(Number.isFinite(Date.parse(v2.updatedAt)));
  assert.deepEqual(requests.slice(start).map(({url})=>url).sort(),[remote+'catalog.json',
    remote+'shards/'+questionId(extra).slice(0,2)+'.json'].sort());
  for (const tampered of [
    snapshot(2, initial),
    snapshot(1, initial),
    snapshot(3, [...initial,entry(extra),entry(conflicting)]),
    snapshot(3, [...initial,{...entry(extra),courseId:'must not be stored'}]),
    snapshot(3, [...initial,{...entry(extra),answer:'0'.repeat(64)}]),
  ]) {
    files = tampered;
    assert.ok((await send('community-sync',{source})).error);
    assert.deepEqual(await checkStatus(),v2);
  }
  const badHash = snapshot(3, initial);
  const catalog = JSON.parse(badHash['catalog.json']);
  catalog.shards[questionId(trusted).slice(0,2)] = '0'.repeat(64);
  badHash['catalog.json'] = JSON.stringify(catalog);
  files = badHash;
  assert.ok((await send('community-sync',{source})).error);
  assert.deepEqual(await checkStatus(),v2);
  files = good;
  log('community_download',{versions:[1,2],count:v2.count,unchangedShardsReused:true,
    invalidSourceRejected:true,rollbackRejected:true,sameVersionRewriteRejected:true,duplicatesRejected:true,
    unexpectedFieldsRejected:true,invalidAnswerFingerprintRejected:true,invalidShardHashRejected:true});

  const downloads = path.join(profile,'download-check');
  fs.mkdirSync(downloads);
  await root.send('Browser.setDownloadBehavior',{behavior:'allow',downloadPath:downloads});
  const readFile = name => wait(() => {
    try { return JSON.parse(fs.readFileSync(path.join(downloads,name),'utf8')); }
    catch { return null; }
  },35000);
  const seedBank = async rows => {
    const bank = Object.fromEntries(rows.map(row=>[C.key(row.question),{answers:row.answers,source:'user-import'}]));
    await evaluate(popup,`chrome.storage.local.set({bank:${JSON.stringify(bank)}}).then(()=>true)`);
  };
  await seedBank([local,conflicting]);
  const partialId = 'msa140-community-partial';
  const attempts = tab => evaluate(tab,'JSON.parse(sessionStorage.msaAttempts || "[]")');
  const status = props => value('auto-ui',props).then(row => row.run);
  const complete = props => wait(async()=> {
    const run = await status(props);
    if (run.state==='paused') throw Error(run.note);
    return run.state==='complete' && run;
  },50000);
  await exercise({...args,community:{points:points.slice(0,4),courseId:partialId,exercise:async ({props,tab})=>{
    await tab.activate();
    await value('auto-batch-start',props);
    const exchange = await readFile('questions.json');
    const ready = await status(props);
    assert.equal(ready.batch.stage,'ready');
    assert.equal(ready.batch.communityHits,1);
    assert.equal(ready.batch.matched,2);
    assert.equal(ready.batch.unknown,2);
    assert.equal(exchange.courseId,exchange.batchId);
    assert.ok(!JSON.stringify(exchange).includes(partialId));
    assert.deepEqual(exchange.questions.map(row=>row.id).sort(),[questionId(conflicting),questionId(unknown)].sort());
    assert.deepEqual(await attempts(tab),[]);
    const grading = new Map([conflicting,unknown].map(row=>[questionId(row),row.answers]));
    const {schema,courseId,batchId,round} = exchange;
    const answerFile = {schema,courseId,batchId,round,points:exchange.points.map(point=>({pointId:point.id,
      answers:point.questionIds.map(questionId=>({questionId,answers:grading.get(questionId)}))}))};
    await evaluate(tab,'sessionStorage.msaReshuffle="yes"; true');
    await value('auto-import',{...props,raw:JSON.stringify(answerFile)});
    const completed = await complete(props);
    assert.equal(Object.keys(completed.done).length,4);
    assert.ok(Object.values(completed.done).every(row=>row.mastery===100));
    const graded = await attempts(tab);
    assert.deepEqual(graded.map(row=>row.correct),[1,1,1,1]);
    assert.equal(await evaluate(tab,'location.pathname'),'/study/mastery');
    assert.ok((await send('auto-contribute',props)).error);
    const contribution = await value('auto-contribute',{...props,rights:true});
    assert.equal(contribution.schema,1);
    assert.deepEqual(Object.keys(contribution).sort(),['entries','schema']);
    assert.ok(!JSON.stringify(contribution).includes(partialId));
    const hashes=contribution.entries.map(row=>row.question);
    assert.ok(hashes.includes(questionId(unknown)));
    assert.ok(!hashes.includes(questionId(trusted)));
    assert.ok(!hashes.includes(questionId(conflicting)));
    for (const row of contribution.entries) {
      const matched=points.find(point=>questionId(point)===row.question);
      assert.ok(matched);
      assert.deepEqual(row,entry(matched));
    }
    await wait(()=>evaluate(popup,'refresh().then(()=>!document.querySelector("#auto-contribute").disabled)'));
    await evaluate(popup,`(() => {
      document.querySelector('#auto-contribute').click();
      document.querySelector('#contribute-rights').click();
      document.querySelector('#contribute-confirm').click();
      return true;
    })()`);
    assert.deepEqual(await readFile('msa-contribution.json'),contribution);
    log('community_partial',{points:4,cacheMatches:2,communityHits:1,unknown:2,localCommunityConflictExported:true,
      importedWithoutRestart:true,reshuffled:true,mastered:4,contributionEntries:hashes.length,contributionRequiresRights:true});
  }}});

  offline = true;
  assert.ok((await send('community-sync',{source})).error);
  assert.deepEqual(await checkStatus(),v2);
  const beforeOfflineRun = requests.length;
  const full = [trusted,local,extra];
  await exercise({...args,community:{points:full,courseId:'msa140-community-full',exercise:async ({props,tab,heatmap})=>{
    const key = 'auto-v2:course:'+props.consentCourse;
    const legacyHistory = {historical:{mastery:100,correct:1,total:1}};
    const legacyRun = {state:'stopped',mode:'api',provider:'ollama',home:heatmap,revision:8,active:null,done:legacyHistory};
    await evaluate(popup,`chrome.storage.local.set(${JSON.stringify({[key]:legacyRun})}).then(()=>true)`);
    await tab.activate();
    await evaluate(tab,'sessionStorage.msaReshuffle="yes"; true');
    await value('auto-start',props);
    const completed = await complete(props);
    assert.deepEqual(completed.done.historical,legacyHistory.historical);
    assert.equal(Object.keys(completed.done).length,4);
    assert.equal(completed.batch.communityHits,2);
    assert.equal(completed.batch.unknown,0);
    assert.deepEqual((await attempts(tab)).map(row=>row.correct),[1,1,1]);
    assert.deepEqual(fs.readdirSync(downloads).sort(),['msa-contribution.json','questions.json']);
    assert.equal(requests.length,beforeOfflineRun);
    assert.equal(await evaluate(tab,'location.pathname'),'/study/mastery');
    log('community_cached_full',{points:3,communityHits:2,localBankHit:1,legacyRunPreserved:true,
      automatic:true,noNewExport:true,networkDuringRun:0});
  }}});
  const legacyPoint = F.course(undefined, 8)[7];
  await exercise({...args,community:{points:[legacyPoint],courseId:'msa140-legacy-exchange',exercise:async ({props,tab,heatmap})=>{
    const id='native-'+pointHash('知识点 '+legacyPoint.id);
    const question=questionId(legacyPoint);
    const batch={id:'legacy-exchange-file',stage:'ready',round:1,total:1,
      points:{[id]:{name:'知识点 '+legacyPoint.id,questionIds:[question]}},
      questions:{[question]:legacyPoint.question},answers:{},exportPending:false};
    const key='auto-v2:course:'+props.consentCourse;
    const run={state:'waiting',mode:'chat',home:heatmap,revision:10,active:null,done:{},batch};
    await evaluate(popup,`chrome.storage.local.set(${JSON.stringify({[key]:run})}).then(()=>true)`);
    await tab.activate();
    const legacyFile={schema:2,courseId:props.consentCourse,batchId:batch.id,round:batch.round,
      points:[{pointId:id,answers:[{questionId:question,answers:legacyPoint.answers}]}]};
    await value('auto-import',{...props,raw:JSON.stringify(legacyFile)});
    const completed=await complete(props);
    assert.equal(completed.done[id].mastery,100);
    assert.deepEqual((await attempts(tab)).map(row=>row.correct),[1]);
    assert.equal(requests.length,beforeOfflineRun);
    log('legacy_exchange_import',{usedPreviouslyExportedCourseId:true,mastered:1,duplicateSubmissions:0});
  }}});

  offline = false;
  files = snapshot(3,[entry(conflicting),entry(extra)]);
  const correctionStart = requests.length;
  const corrected = await useSource();
  assert.equal(corrected.version,3);
  assert.equal(corrected.count,2);
  const previousCatalog = JSON.parse(good['catalog.json']);
  const correctedCatalog = JSON.parse(files['catalog.json']);
  const changed = Object.keys(correctedCatalog.shards).filter(id=>previousCatalog.shards[id]!==correctedCatalog.shards[id]);
  assert.deepEqual(requests.slice(correctionStart).map(({url})=>url).sort(),
    [remote+'catalog.json',...changed.map(id=>remote+'shards/'+id+'.json')].sort());
  const cached = await evaluate(popup,`chrome.storage.local.get('community-cache-v1').then(data=>
    Object.values(data['community-cache-v1'].shards).flatMap(shard=>shard.entries))`);
  assert.deepEqual(cached.sort((a,b)=>a.question.localeCompare(b.question)),
    [entry(conflicting),entry(extra)].sort((a,b)=>a.question.localeCompare(b.question)));
  await exercise({...args,community:{points:[conflicting,extra],courseId:'msa-community-corrected',exercise:async ({props,tab})=>{
    await tab.activate();
    await value('auto-batch-start',props);
    const completed = await complete(props);
    assert.equal(completed.batch.communityHits,2);
    assert.equal(Object.keys(completed.done).length,2);
    assert.ok(Object.values(completed.done).every(row=>row.mastery===100));
    assert.deepEqual((await attempts(tab)).map(row=>row.correct),[1,1]);
    log('community_corrected',{version:3,changedShards:changed.length,withdrawn:1,mastered:2});
  }}});
  for (const request of requests) {
    assert.equal(request.method,'GET');
    assert.equal(request.postData,undefined);
    assert.ok(request.url.startsWith(remote));
    assert.ok(!Object.keys(request.headers).some(header=>['cookie','authorization'].includes(header.toLowerCase())));
    assert.ok(!request.url.includes(partialId));
  }
  return 5;
};

function pointHash(name) {
  let hash=0xcbf29ce484222325n;
  for (const byte of Buffer.from(name)) hash=BigInt.asUintN(64,(hash^BigInt(byte))*0x100000001b3n);
  return hash.toString(16);
}
