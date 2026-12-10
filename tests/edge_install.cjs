'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {createHash} = require('node:crypto');
const Core = require('../extension/core');
const fixture = require('./fixture');

const courseId = 'msa-upgrade-fixture';
const courseHost = 'studywisdomh5.zhihuishu.com';
const courseURL = 'https://' + courseHost + '/study/mastery?recruitAndCourseId=' + courseId;
const courseKey = 'auto-v2:course:' + courseId;
const supportedOrigins = new Set([
  'https://' + courseHost + '/*', 'https://raw.githubusercontent.com/*',
  'https://login.zhihuishu.com/?*', 'https://passport.zhihuishu.com/login?*'
]);

async function checkPermissions({evaluate,popup}) {
  const permissions = await evaluate(popup,'chrome.permissions.getAll()');
  assert.deepEqual(permissions.permissions.sort(),['alarms','offscreen','storage']);
  assert.ok(permissions.origins.includes('https://' + courseHost + '/*'));
  assert.ok(permissions.origins.includes('https://raw.githubusercontent.com/*'));
  assert.ok(permissions.origins.every(origin=>supportedOrigins.has(origin)),JSON.stringify(permissions.origins));
  const manifest = await evaluate(popup,'chrome.runtime.getManifest()');
  assert.deepEqual(manifest.optional_permissions, ['history']);
  assert.deepEqual(manifest.optional_host_permissions || [],['https://api.github.com/*']);
  assert.ok(!permissions.origins.includes('https://api.github.com/*'));
  assert.deepEqual(manifest.externally_connectable || {},{});
  assert.deepEqual(manifest.web_accessible_resources || [],[]);
  return manifest.version;
}

async function openCourse({open,evaluate,popup,wait}) {
  const tab = await open('about:blank');
  const page = '<!doctype html><meta charset="utf-8"><main class="main-container">' +
    '<h1>掌握度热力图</h1><div>1 知识点总数</div><ul><li class="item-box">' +
    '<div class="item-box-name">合成知识点</div></li></ul>' +
    '<div class="mastery-box-custom-popover" hidden><div class="custom-content">' +
    '<strong class="name">合成知识点</strong><div class="text"><span>0%</span><button>提升掌握度</button></div></div></div></main>';
  tab.on('Fetch.requestPaused',event => {
    const {requestId,request} = event;
    if (request.url !== courseURL) return tab.send('Fetch.failRequest',{requestId,errorReason:'BlockedByClient'});
    return tab.send('Fetch.fulfillRequest',{requestId,responseCode:200,responseHeaders:[
      {name:'Content-Type',value:'text/html; charset=utf-8'}
    ],body:Buffer.from(page).toString('base64')});
  });
  await tab.send('Fetch.enable',{patterns:[{urlPattern:'*'}]});
  await tab.send('Page.navigate',{url:courseURL});
  await tab.activate();
  return wait(()=>evaluate(popup,`chrome.tabs.query({}).then(tabs=>tabs.find(tab=>tab.url===${JSON.stringify(courseURL)})?.id)`));
}

async function fresh(args) {
  const {popup,evaluate,value,log} = args;
  const version = await checkPermissions(args);
  assert.deepEqual(await value('community-status'),{source:'',version:null,updatedAt:null,count:0});
  assert.deepEqual(await evaluate(popup,'chrome.storage.local.get(null)'),{});
  assert.equal((await value('auto-ui')).ready,false);
  const tabId = await openCourse(args);
  const view = await args.wait(async()=>{
    const state = await value('auto-ui',{tabId});
    return state.ready && state;
  });
  assert.equal(view.course,courseId);
  assert.equal(view.run.state,'idle');
  assert.equal(view.owned,false);
  log('install_pass',{version,freshProfile:true,courseRecognized:true,leastPrivilege:true});
  return 1;
}

function priorData(isLegacy) {
  const [{question,answers}] = fixture.course(undefined,1);
  const key = Core.key(question);
  const questionId = createHash('sha256').update(key).digest('hex');
  const bank = {[key]:{question,answers}};
  const batch = {id:'previously-imported',stage:'answer',round:2,total:2,
    points:{'native-cafe':{name:'合成知识点',questionIds:[questionId]}},questions:{[questionId]:question},
    answers:{'native-cafe':{[questionId]:answers}},exportPending:false};
  const scanned = {1:{key,question}};
  const active = {id:'native-cafe',name:'合成知识点',attempt:1,total:1,scanned,answers:{[key]:{source:'chat',answers}},
    verified:{1:key},intent:null};
  const done = {'native-abcd':{mastery:100,correct:1,total:1}};
  const checkpoint = {state:'paused',revision:3,home:courseURL,active,done,batch};
  if (!isLegacy) return {bank,[courseKey]:checkpoint, unrelatedFixtureData:{retained:true}};
  return {bank,[courseKey]:{...checkpoint,mode:'api',provider:'api',active:null,chatCheckpoint:active},
    settings:{baseUrl:'http://localhost:11434'},'ollama-test':{state:'error'},'auto-api-v2':{model:'synthetic'}};
}

async function upgrade({extension,profile,withBrowser}) {
  const fromArg = process.env.MSA_PREVIOUS_EXTENSION;
  assert.ok(fromArg,'Set MSA_PREVIOUS_EXTENSION to an extracted prior release');
  const previous = fs.realpathSync(fromArg);
  const fromVersion = JSON.parse(fs.readFileSync(path.join(previous,'manifest.json'),'utf8')).version;
  const isLegacy = fromVersion==='1.3.0';
  assert.ok(isLegacy || fromVersion==='1.4.0','Expected a v1.3.0 or v1.4.0 baseline');
  const directory = fs.mkdtempSync(path.join(path.dirname(profile),'msa-upgrade-'));
  const loaded = path.join(directory,'extension');
  const data = priorData(isLegacy);
  try {
    fs.cpSync(previous,loaded,{recursive:true});
    const previousOrigin = await withBrowser(loaded,async ({origin,popup,evaluate})=>{
      assert.equal(await evaluate(popup,'chrome.runtime.getManifest().version'),fromVersion);
      await evaluate(popup,`chrome.storage.local.set(${JSON.stringify(data)})`);
      return origin;
    });
    // An unpacked install retains its identity when the files at its load path are replaced.
    fs.rmSync(loaded,{recursive:true});
    fs.cpSync(extension,loaded,{recursive:true});
    await withBrowser(loaded,async args=>{
      const {origin,popup,evaluate,value,wait,log} = args;
      assert.equal(origin,previousOrigin);
      const version = await checkPermissions(args);
      assert.notEqual(version,fromVersion);
      await value('community-status');
      const tabId = await openCourse(args);
      const view = await wait(async ()=>{
        const state = await value('auto-ui',{tabId});
        return state.ready && state;
      });
      const stored = await evaluate(popup,'chrome.storage.local.get(null)');
      const prior = data[courseKey];
      assert.deepEqual(stored.bank,data.bank);
      assert.deepEqual(stored[courseKey].batch,prior.batch);
      assert.deepEqual(stored[courseKey].done,prior.done);
      assert.deepEqual(view.run.done,prior.done);
      if (isLegacy) {
        assert.equal(stored[courseKey].mode,'api');
        assert.deepEqual(stored[courseKey].chatCheckpoint,prior.chatCheckpoint);
      }
      assert.deepEqual(view.run.active,isLegacy ? prior.chatCheckpoint : prior.active);
      assert.equal(view.run.batch.stage,'answer');
      assert.equal(view.run.batch.round,2);
      assert.equal(view.run.state,'paused');
      if (isLegacy) {
        for (const key of ['settings','ollama-test','auto-api-v2']) assert.equal(stored[key],undefined);
      } else {
        assert.deepEqual(stored.unrelatedFixtureData,data.unrelatedFixtureData);
      }
      log('upgrade_pass',{from:fromVersion,to:version,sameExtensionIdentity:true,bankPreserved:true,
        importedAnswersPreserved:true,checkpointMigrated:true,masteryHistoryPreserved:true});
    },{reload:true});
  } finally {
    fs.rmSync(directory,{recursive:true});
  }
  return 1;
}

module.exports = {fresh,upgrade};
