'use strict';

const assert = require('node:assert/strict');
const {test} = require('node:test');
const Batch = require('../extension/auto-batch');
const Bank = require('../extension/bank');
const C = require('../extension/core');
const Community = require('../extension/community');

const first = {stem:'示例题一',type:'single',options:[{text:'甲'},{text:'乙'}]};
const second = {stem:'示例题二',type:'multi',options:[{text:'丙'},{text:'丁'},{text:'戊'}]};
const syntheticCourse = 'synthetic-course';
const point = 'synthetic-point';

async function fixture() {
  const [firstId,secondId] = await Promise.all([first,second].map(Community.questionId));
  const {batch} = await Batch.catalog(Batch.create(),{
    id:point,name:'示例知识点',scanned:{1:{question:first},2:{question:second},3:{question:first}}
  });
  const lookup = Batch.sources({},{},new Map());
  const initial = await Batch.summarize({...batch,stage:'ready'},lookup);
  function answer(payload, ...entries) {
    const {schema,courseId,batchId,round} = payload;
    return {schema,courseId,batchId,round,points:[{pointId:point,answers:entries.map(([questionId,answers])=>({questionId,answers}))}]};
  }
  return {firstId,secondId,initial,lookup,answer};
}

test('answers round-trip with stable normalized question IDs and legacy course scopes', async ()=>{
  const {firstId,secondId,initial,answer,lookup} = await fixture();
  const exchange = Batch.exchange(initial);
  assert.equal(exchange.courseId,exchange.batchId);
  assert.notEqual(exchange.courseId,syntheticCourse);
  assert.deepEqual(exchange.points[0].questionIds,[firstId,secondId]);
  assert.equal(exchange.questions.length,2);
  const shuffled = {...first,stem:'　示例题一　',options:first.options.toReversed()};
  assert.equal(await Community.questionId(shuffled),firstId);

  const file = answer(exchange,[firstId,['　甲　']],[secondId,['戊','丙']]);
  const fenced = '\uFEFF```json\r\n'+JSON.stringify(file)+'\r\n```';
  const imported = Batch.importAnswers(initial,syntheticCourse,fenced);
  assert.equal(imported.stage,'answer');
  assert.deepEqual(imported.answers[point],{[firstId]:['甲'],[secondId]:['丙','戊']});
  assert.deepEqual(await lookup(imported,point,firstId,shuffled),{answers:['甲'],source:'chat'});
  assert.deepEqual((await Batch.summarize(imported,lookup)).counts,{matched:2,unknown:0,communityHits:0});

  const legacy = {...initial,privateExchange:undefined};
  const legacyFile = JSON.stringify({...file,courseId:syntheticCourse});
  assert.deepEqual(Batch.importAnswers(legacy,syntheticCourse,legacyFile).answers,imported.answers);
  assert.throws(()=>Batch.importAnswers(initial,syntheticCourse,legacyFile),/课程、批次或轮次/);
});

test('invalid, ambiguous and cross-round inputs leave accepted data intact', async ()=>{
  const {firstId,initial,answer} = await fixture();
  const exchange = Batch.exchange(initial);
  const file = answer(exchange,[firstId,['甲']]);
  const raw = JSON.stringify(file);
  assert.throws(()=>Batch.importAnswers(initial,syntheticCourse,raw.replace('"answers":["甲"]','"ans\\u0077ers":["乙"],"answers":["甲"]')),
    /无重复字段/);
  assert.throws(()=>Batch.importAnswers(initial,syntheticCourse,JSON.stringify({...file,round:9})),/课程、批次或轮次/);
  assert.throws(()=>Batch.importAnswers(initial,syntheticCourse,JSON.stringify(answer(exchange,[firstId,['A']]))),/选项原文/);
  assert.throws(()=>Batch.importAnswers(initial,syntheticCourse,JSON.stringify(answer(exchange,[firstId,[1]]))),/答案格式/);
  assert.throws(()=>Batch.importAnswers(initial,syntheticCourse,JSON.stringify(answer(exchange,[firstId,['甲']],[firstId,['乙']]))),/重复/);
  assert.throws(()=>Batch.importAnswers(initial,syntheticCourse,JSON.stringify({...file,points:[...file.points,...file.points]})),/重复知识点/);
  assert.throws(()=>Batch.importAnswers(initial,syntheticCourse,JSON.stringify(answer(exchange,['absent',['甲']]))),/错配/);
  assert.throws(()=>Batch.importAnswers({...initial,stage:'answer'},syntheticCourse,raw),/完成本轮/);
  assert.throws(()=>Batch.importAnswers(initial,syntheticCourse,'甲'.repeat(3*1024*1024)),/8 MiB/);
  assert.deepEqual(initial.answers,{});
  assert.deepEqual(C.parseUniqueJSON('{"value":"quoted \\\"field\\\": [value]","items":[{"name":1},{"name":2}]}'),
    {value:'quoted "field": [value]',items:[{name:1},{name:2}]});
});

test('partial follow-up answers preserve the checkpoint and same-round compatibility', async ()=>{
  const {firstId,secondId,initial,answer,lookup} = await fixture();
  const issue = {reason:'需要补充',questionIds:[firstId,secondId]};
  const awaiting = {...initial,stage:'remaining',round:2,points:{[point]:{...initial.points[point],issue,review:issue.questionIds}}};
  const exportFile = Batch.exchange(awaiting);
  const importFile = async (batch,file) => Batch.reconcileRemaining(await Batch.summarize(
    Batch.importAnswers(batch,syntheticCourse,JSON.stringify(file)),lookup));
  const partial = await importFile(awaiting,answer(exportFile,[firstId,['甲']]));
  assert.equal(partial.stage,'remaining');
  assert.equal(partial.round,2);
  assert.deepEqual(partial.points[point].issue,issue);
  assert.deepEqual(partial.answers[point][firstId],['甲']);
  assert.deepEqual(Batch.exchange(partial).points[0].questionIds,[secondId]);
  const complete = await importFile(partial,answer(exportFile,[firstId,['甲']],[secondId,['丙','戊']]));
  assert.equal(complete.stage,'answer');
  assert.equal(complete.points[point].issue,undefined);
  assert.deepEqual(complete.points[point].review,issue.questionIds);
  assert.deepEqual(complete.answers[point][secondId],['丙','戊']);
});

test('legacy and community matching handles conflicts and missing fingerprints safely', async ()=>{
  const {firstId,secondId,initial} = await fixture();
  const [key,answers] = Bank.checked(first,['甲']);
  const legacy = {[key]:{answers}};
  const remote = await Community.fingerprint(firstId,first,['乙']);
  const community = new Map([[firstId,remote]]);
  const conflicting = Batch.sources(legacy,{},community);
  assert.equal(await conflicting(initial,point,firstId,first),null);
  const imported = {...initial,answers:{[point]:{[firstId]:['甲']}}};
  assert.deepEqual(await conflicting(imported,point,firstId,first),{answers:['甲'],source:'chat'});
  const invalid = Batch.sources(legacy,{[firstId]:{...remote,question:secondId}},new Map());
  assert.deepEqual(await invalid(initial,point,firstId,first),{answers:['甲'],source:'bank'});
  const quarantined = Batch.sources(legacy,{[firstId]:null},community);
  assert.equal(await quarantined(initial,point,firstId,first),null);
  const malformed = Batch.sources({[key]:{answers:[null]}},{},new Map());
  assert.equal(await malformed(initial,point,firstId,first),null);
});

test('question text can include words used by the answer feedback controls', ()=>{
  const [question] = C.parse('单选题\n1、请选择处理方式\nA. 回答错误后可以重试\nB. 回答正确后进入下一步\n回答正确！\n正确答案：B');
  assert.deepEqual(question.options.map(option=>option.text),['回答错误后可以重试','回答正确后进入下一步']);
  assert.deepEqual(C.fromReference(question),['回答正确后进入下一步']);
  assert.equal(C.valid({type:'single',options:[{text:'1'},{text:'2'}]},[1]),null);
});

test('a mastery audit distinguishes unknown and exempt from 80% and preserves prior completion', ()=>{
  const prior = {b:{mastery:100}};
  const records = [{id:'a',mastery:0},{id:'b',mastery:80},{id:'c',mastery:100},
    {id:'d',mastery:null,exempt:true},{id:'e',mastery:null}];
  const audit = Batch.audit(records,prior);
  assert.deepEqual(audit.counts,{unstarted:1,partial:1,mastered:1,exempt:1,unknown:1});
  assert.equal(audit.review,2);
  assert.equal(audit.points[1].discrepancy,true);
  assert.equal(prior.b.mastery,100);
});

test('an explicitly rejected answer cannot be reused from community, local cache or import', async ()=>{
  const {firstId,initial}=await fixture();
  const wrong=['甲'];
  const previous=await Community.fingerprint(firstId,first,wrong);
  const imported={...initial,answers:{[point]:{[firstId]:wrong}}};
  const lookup=Batch.sources({[C.key(first)]:{answers:wrong}},{[firstId]:previous},new Map([[firstId,previous]]),
    {[firstId]:[{answers:wrong}]});
  assert.equal(await lookup(imported,point,firstId,first),null);
  const corrected={...imported,answers:{[point]:{[firstId]:['乙']}}};
  assert.deepEqual(await lookup(corrected,point,firstId,first),{answers:['乙'],source:'chat'});
  const replacement = await Community.fingerprint(firstId,first,['乙']);
  const synced = Batch.sources({}, {[firstId]:previous},new Map([[firstId,replacement]]),{[firstId]:[{answers:wrong}]});
  assert.deepEqual(await synced(imported,point,firstId,first),{answers:['乙'],source:'community'});
});

test('a platform-verified cache entry takes priority over an AI revision until it has been marked wrong', async()=>{
  const {firstId,initial}=await fixture();
  const verified=await Community.fingerprint(firstId,first,['甲']);
  const batch={...initial,points:{...initial.points,[point]:{...initial.points[point],review:[firstId]}},
    answers:{[point]:{[firstId]:['乙']}}};
  const catalog={[firstId]:verified};
  assert.deepEqual(await Batch.sources({},catalog,new Map())(batch,point,firstId,first),{answers:['甲'],source:'bank'});
  const rejected={[firstId]:[{answers:['甲']}]};
  assert.deepEqual(await Batch.sources({},catalog,new Map(),rejected)(batch,point,firstId,first),{answers:['乙'],source:'chat'});
});
