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
const { createHash } = require('node:crypto');
const Community = require('../extension/community');
const MSAChatBatch = require('../extension/auto-batch');
const MSAAnalysisInference = require('../extension/analysis-inference');

const source = readFileSync(join(__dirname,'../extension/auto-worker.js'),'utf8');
const createWorker = vm.runInNewContext(source+'\ncreateAutoWorker',{MSAChatBatch,MSAAnalysisInference,crypto,URLSearchParams});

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
  session.set = async obj => { for (const [key,value] of Object.entries(obj)) Map.prototype.set.call(session,key,value); };
  session.remove = async keys => { for (const key of keys) session.delete(key); };
  const writes = [];
  local.get = async keys=>Array.isArray(keys) ? Object.fromEntries(keys.map(key=>[key,Map.prototype.get.call(local,key)])) :
    Map.prototype.get.call(local,keys);
  const popup = 'chrome-extension://test/popup.html';
  let currentPage = {href,view};
  const chrome = {runtime:{getURL:()=>popup},tabs:{get:async()=>({id:tabId,url:currentPage.href}),
    sendMessage:async (id,message)=>message.kind==='auto-probe' ? currentPage.view : null}};
  const dispatch = createWorker({chrome,C,Study,Auth,Bank,Community,local,session,read:async(area,key)=>area.get(key),
    community:async()=>({entries:new Map()}),speed:async()=>({rate:1,revision:0}),
    write:async(area,key,value)=>{writes.push(key);area.set(key,value);}});
  const run = () => Map.prototype.get.call(local,key);
  const setRun = value=>local.set(key,value);
  const content = (kind,fields)=>{
    const message = {kind:'auto-'+kind,href,view,revision:initial.revision,...fields};
    const url = message.href;
    return dispatch(message,{url,tab:{id:tabId,url},frameId:0});
  };
  const control = (kind,fields)=>dispatch({kind:'auto-'+kind,tabId,...fields},{url:popup});
  const setPage = (href,view)=>{currentPage={href,view};};
  return {active,question,questionKey,writes,run,setRun,content,control,course,setPage,session};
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

test('saved platform feedback resolves known choices and exports only what remains private and ambiguous',async()=>{
  const {course,run,setRun,control,setPage} = setup();
  const href = 'https://studywisdomh5.zhihuishu.com/study/mastery?recruitAndCourseId='+course;
  setPage(href,{course,phase:'mastery',allowed:true});
  const pointA = 'native-111',pointB = 'native-222';
  const options = ['违反安全规定','遵守操作规程','立即重启设备','修改日志记录'].map(text=>({text}));
  const known = {stem:'应如何操作？',type:'single',options};
  const unresolved = {...known,stem:'另一种情况如何处理？'};
  const ids = [known,unresolved].map(q=>createHash('sha256').update(C.key(q)).digest('hex'));
  const point = (id,explanation)=>({name:'Synthetic review',issue:{reason:'待复核',questionIds:[id]},review:[id],questionIds:[id],
    failed:{score:{correct:4,total:5,mastery:80,url:'https://example.test/private'},
      answers:{[id]:['违反安全规定']},feedback:{[id]:{status:'wrong',explanation,rejectedAnswers:[['修改日志记录']]}}}});
  setRun({...run(),courseAuthorized:true,active:null,state:'waiting',
    batch:{id:'batch',stage:'remaining',round:5,points:{
      [pointA]:point(ids[0],'遵守操作规程。'),[pointB]:point(ids[1],'本次解释没有给出适用措施。')
    },questions:{[ids[0]]:known,[ids[1]]:unresolved},answers:{}}});
  const file = await control('export');
  assert.deepEqual(file.questions.map(q=>q.id),[ids[1]]);
  assert.equal(file.feedback[0].score.url,undefined);
  assert.equal(file.feedback[0].questions[0].explanation,'本次解释没有给出适用措施。');
  assert.deepEqual(Array.from(file.feedback[0].questions[0].rejectedAnswers,row=>row[0]),['修改日志记录','违反安全规定']);
  const imported = {...file.answerFormat.example,points:[{pointId:pointB,answers:[{questionId:ids[1],answers:['修改日志记录']}]}]};
  await assert.rejects(control('import',{raw:JSON.stringify(imported)}),/平台已判错/);
  await control('start');
  assert.equal(run().state,'running');
  assert.equal(run().batch.points[pointA].issue,undefined);
  assert.equal(run().batch.points[pointA].validation[ids[0]].answers[0],'遵守操作规程');
  assert.equal(run().batch.revisions[pointA].length,1);
  assert.equal(run().batch.points[pointB].issue.questionIds[0],ids[1]);
});

test('authorized score and analysis pages resume a waiting course while preserving the existing batch',async()=>{
  const {course,run,setRun,control,setPage,session,active} = setup();
  const questionIds = ['a-test-question'];
  const data = {stage:'remaining',round:3,points:{[active.id]:{name:'Sample',questionIds,issue:{questionIds}}},
    answers:{[active.id]:{}},questions:{}};
  setRun({...run(),state:'waiting',active:null,batch:data});
  session.clear();
  const resultURL = 'https://studywisdomh5.zhihuishu.com/pointOfMastery/c/r/point-1/map/exam?nodeName=Sample&recruitAndCourseId='+course;
  const view = {course,phase:'result',point:active.id,name:'Sample',knowledge:active.knowledge,allowed:true};
  setPage(resultURL,view);
  assert.equal((await control('ui')).canStart,true);
  assert.equal((await control('ui')).courseAuthorized,false);
  await control('consent-set',{consent:true,consentCourse:course});
  await control('start');
  assert.equal(run().active.historical,true);
  assert.equal(run().state,'running');
  assert.strictEqual(run().batch.answers,data.answers);
  await control('pause');
  setPage('https://studywisdomh5.zhihuishu.com/examAnalysis?knowledgeId=point-1&name=Sample&recruitAndCourseId='+course,
    {...view,phase:'analysis'});
  assert.equal((await control('ui')).courseAuthorized,true);
  assert.equal((await control('ui')).canStart,true);
  await control('start');
  assert.equal(run().active.historical,true);
  await control('consent-set',{consent:false,consentCourse:course});
  assert.equal(run().state,'paused');
  assert.equal((await control('ui')).courseAuthorized,false);
  await assert.rejects(control('start'),/未同时确认/);
  setRun({...run(),courseAuthorized:true,active:{...active},batch:{...data,stage:'remaining'}});
  setPage('https://studywisdomh5.zhihuishu.com/exam?knowledgeId=point-1&name=Sample&recruitAndCourseId='+course,
    {...view,phase:'exam'});
  assert.equal((await control('ui')).canStart,true);
  await control('start');
  assert.equal(run().active.historical,undefined);
  assert.equal(run().batch.stage,'answer');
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
