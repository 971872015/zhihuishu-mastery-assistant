'use strict';

const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {join} = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const C = require('../extension/core');
const Study = require('../extension/study');
const Bank = require('../extension/bank');
const Auth = require('../extension/auth-recovery');
const Community = require('../extension/community');
const MSAChatBatch = require('../extension/auto-batch');

const source = readFileSync(join(__dirname,'../extension/auto-worker.js'),'utf8');
const createWorker = vm.runInNewContext(source+'\ncreateAutoWorker',{MSAChatBatch,crypto});

function setup() {
  const course = 'fixture';
  const key = 'auto-v2:course:'+course;
  const tabId = 17;
  const view = {course,phase:'exam',point:'native-123',knowledge:'point-1',allowed:true};
  const href = 'https://studywisdomh5.zhihuishu.com/exam?recruitAndCourseId='+course+'&knowledgeId='+view.knowledge;
  const question = {stem:'What is 1 + 1?',type:'single',options:[{text:'2'},{text:'3'}]};
  const questionKey = C.key(question);
  const active = {id:view.point,knowledge:view.knowledge,total:1,scanSession:'a-session',scanned:{1:{key:questionKey,question}},
    answers:{[questionKey]:{answers:['2'],source:'chat'}},verified:{1:questionKey}};
  const initial = {state:'running',revision:5,active,batch:{stage:'answer',points:{}},done:{}};
  const local = new Map([[key,initial]]);
  const session = new Map([['owner:'+key,tabId],['auto-owner-tab:'+tabId,course]]);
  session.remove = async keys => { for (const key of keys) session.delete(key); };
  const writes = [];
  local.get = async keys=>Array.isArray(keys) ? Object.fromEntries(keys.map(key=>[key,Map.prototype.get.call(local,key)])) :
    Map.prototype.get.call(local,keys);
  const popup = 'chrome-extension://test/popup.html';
  const chrome = {runtime:{getURL:()=>popup},tabs:{get:async()=>({id:tabId,url:href}),sendMessage:async()=>null}};
  const dispatch = createWorker({chrome,C,Study,Auth,Bank,Community,local,session,read:async(area,key)=>area.get(key),
    community:async()=>({entries:new Map()}),
    write:async(area,key,value)=>{writes.push(key);area.set(key,value);}});
  const run = () => Map.prototype.get.call(local,key);
  const setRun = value=>local.set(key,value);
  const content = (kind,fields)=>{
    const message = {kind:'auto-'+kind,href,view,revision:initial.revision,...fields};
    const url = message.href;
    return dispatch(message,{url,tab:{id:tabId,url},frameId:0});
  };
  const control = kind=>dispatch({kind:'auto-'+kind,tabId},{url:popup});
  return {active,question,questionKey,writes,run,setRun,content,control,course};
}

test('pausing while an unclicked submission is pending preserves answers and clears only its exact intent', async () => {
  const {active,run,content,control} = setup();
  const intent = await content('intent');
  assert.equal(typeof intent,'string');
  await control('pause');
  assert.equal(run().state,'paused');
  assert.equal(await content('cancel-intent',{intent:'another-attempt'}),null);
  assert.equal(run().active.intent,intent);
  await content('cancel-intent',{intent});
  assert.equal(run().active.intent,null);
  assert.strictEqual(run().active.answers,active.answers);
  assert.strictEqual(run().active.verified,active.verified);
  assert.equal(run().state,'paused');
});

test('a course with only unreadable historical results remains waiting without an export',async()=>{
  const {course,run,setRun,content} = setup();
  const href = 'https://studywisdomh5.zhihuishu.com/study/mastery?recruitAndCourseId='+course;
  const id = 'native-123';
  const point = {name:'Synthetic practice',questionIds:[],issue:{reason:'逐题反馈不可读',questionIds:[]}};
  setRun({...run(),active:null,batch:{stage:'answer',round:2,points:{[id]:point}}});
  const finished = await content('finish',{href,view:{course,phase:'mastery',allowed:true},ids:[id],eligible:[id],unknown:[]});
  assert.equal(finished.state,'waiting');
  assert.equal(finished.batch.stage,'remaining');
  assert.equal(finished.batch.manualReview,1);
  assert.equal(finished.batch.exportPending,false);
  assert.match(finished.note,/历史解析/);
});

test('rescanning an unchanged page and rechecking its answers do not rewrite the course', async () => {
  const {active,question,questionKey,writes,content,run} = setup();
  assert.ok(await content('scan',{total:1,scanSession:active.scanSession,rows:[{index:1,question}]}));
  assert.ok(await content('verify',{rows:[[1,questionKey]]}));
  assert.equal(writes.length,0);
  assert.strictEqual(run().active,active);
  assert.equal(await content('scan',{total:1,scanSession:active.scanSession,
    rows:[{index:1,question:{...question,stem:'What is 1 + 2?'}}]}),null);
});

test('a login interruption before submission retains the partial scan while rechecking the current group', async () => {
  const {active,question,questionKey,run,setRun,content,course} = setup();
  const home = 'https://studywisdomh5.zhihuishu.com/study/mastery?recruitAndCourseId='+course;
  setRun({...run(),state:'login',home,loginWait:{previousState:'running'},active:{...active,total:2}});
  assert.equal((await content('login-resume',{href:home,ready:true,view:{course,phase:'mastery',allowed:true}}))?.resumed,true);
  const replacement = {...question,stem:'A newly loaded question'};
  const scanned = await content('scan',{revision:run().revision,scanSession:'fresh-browser-page',total:2,
    rows:[{index:1,question:replacement}]});
  assert.equal(scanned.active.scanned[1].key,C.key(replacement));
  assert.equal(scanned.active.preLoginScan,undefined);
  assert.equal(run().active.preLoginScan.scanned[1].key,questionKey);
  assert.strictEqual(run().active.preLoginScan.answers,active.answers);
  assert.strictEqual(run().active.preLoginScan.verified,active.verified);
  assert.equal(await content('intent',{revision:run().revision}),null);
});
