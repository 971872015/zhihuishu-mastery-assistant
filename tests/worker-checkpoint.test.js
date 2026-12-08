'use strict';

const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {join} = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const C = require('../extension/core');
const Study = require('../extension/study');
const Bank = require('../extension/bank');

const source = readFileSync(join(__dirname,'../extension/auto-worker.js'),'utf8');
const createWorker = vm.runInNewContext(source+'\ncreateAutoWorker',{MSAChatBatch:{},crypto});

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
  const popup = 'chrome-extension://test/popup.html';
  const chrome = {runtime:{getURL:()=>popup},tabs:{get:async()=>({id:tabId,url:href}),sendMessage:async()=>null}};
  const dispatch = createWorker({chrome,C,Study,Bank,local,session,read:async(area,key)=>area.get(key),
    write:async(area,key,value)=>{writes.push(key);area.set(key,value);}});
  const run = () => local.get(key);
  const content = (kind,fields)=>dispatch({kind:'auto-'+kind,href,view,revision:initial.revision,...fields},
    {url:href,tab:{id:tabId,url:href},frameId:0});
  const control = kind=>dispatch({kind:'auto-'+kind,tabId},{url:popup});
  return {active,question,questionKey,writes,run,content,control};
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

test('rescanning an unchanged page and rechecking its answers do not rewrite the course', async () => {
  const {active,question,questionKey,writes,content,run} = setup();
  assert.ok(await content('scan',{total:1,scanSession:active.scanSession,rows:[{index:1,question}]}));
  assert.ok(await content('verify',{rows:[[1,questionKey]]}));
  assert.equal(writes.length,0);
  assert.strictEqual(run().active,active);
  assert.equal(await content('scan',{total:1,scanSession:active.scanSession,
    rows:[{index:1,question:{...question,stem:'What is 1 + 2?'}}]}),null);
});
