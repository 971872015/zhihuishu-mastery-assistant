'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {infer} = require('../extension/analysis-inference');
const question = (stem,options,type='single') => ({stem,type,options:options.map(text=>({text}))});

test('categorical wording and explicit text support uniquely matched options',()=>{
  const q = question('哪项体现园林设计特点？',['道路完全笔直','强调空间的层次感','以全玻璃结构为主','地面全部留白']);
  assert.deepEqual(infer(q,{explanation:'布局能够营造空间层次感。',rejected:[['道路完全笔直']]}),
    {answers:['强调空间的层次感'],excluded:['道路完全笔直'],method:'text'});
  assert.equal(infer(q,{explanation:'道路完全笔直，地面全部留白。'}).answers,null);
  assert.equal(infer(q,{explanation:'强调空间的层次感。空间层次感并不是这个设计的特点。'}).answers,null);
});

test('negative questions use affirmative counterexamples and a scoped rejection',()=>{
  const q = question('哪一项不是雨天常规安全措施？',['降低车速','保持车距','持续开启远光灯','开启近光灯']);
  const decision = infer(q,{explanation:'应降低车速、保持车距和开启近光灯。持续开启远光灯并不是正确措施。'});
  assert.deepEqual(decision.answers,['持续开启远光灯']);
  assert.equal(decision.method,'negative');
  assert.equal(infer(q,{explanation:'有时需要参考实际环境。',rejected:[['降低车速']]}).answers,null);
});

test('history excludes exact answers and never extrapolates a multi-choice combination',()=>{
  const multi = question('选出奇数。',['甲','乙','丙','丁'],'multi');
  assert.equal(infer(multi,{explanation:'甲、乙属于所选类别。',rejected:[['甲']]}).answers,null);
  assert.deepEqual(infer(multi,{expected:['甲','乙'],rejected:[['乙','丙']]}).answers,['甲','乙']);
  assert.equal(infer(multi,{expected:['甲','乙'],rejected:[['乙','甲']]}).answers,null);
  const judge = question('此命题成立。',['对','错'],'judge');
  assert.equal(infer(judge,{rejected:[['对']]}).method,'elimination');
  assert.deepEqual(infer(judge,{rejected:[['对']]}).answers,['错']);
});
