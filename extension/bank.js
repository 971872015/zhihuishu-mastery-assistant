(function (root) {
'use strict';
const C = typeof module !== 'undefined' ? require('./core') : root.MSA;
const types = ['single', 'multi', 'judge'];
function describe(question) {
  const {stem, type, options} = question || {};
  if (typeof stem !== 'string' || !C.norm(stem) || stem.length > 4000 ||
      !types.includes(type) || !Array.isArray(options) || options.length < 2 ||
      options.length > 8 || options.some(o => typeof o?.text !== 'string' ||
        o.text.length > 1500 || !C.norm(o.text)) ||
      new Set(options.map(o => C.norm(o.text))).size !== options.length) {
    throw Error('题干、题型或选项格式无效');
  }
  return {stem: C.norm(stem), type, options: options.map(o => ({text: C.norm(o.text)}))};
}
function checked(question, answers, explanation = '') {
  const q = describe(question);
  if (!Array.isArray(answers) || answers.some(item => typeof item !== 'string')) {
    throw Error('答案格式无效');
  }
  if (typeof explanation !== 'string' || explanation.length > 12000) throw Error('解析格式无效或过长');
  const valid = C.valid(q, answers);
  if (!valid) throw Error('答案必须与选项原文及题型匹配');
  const note = C.norm(explanation);
  return note ? [C.key(q), valid.sort(), note] : [C.key(q), valid.sort()];
}
function sameAnswers(left, right) {
  return Array.isArray(left) && Array.isArray(right) &&
    JSON.stringify(left.map(C.norm).sort()) === JSON.stringify(right.map(C.norm).sort());
}
const api = {describe, checked, sameAnswers};
if (typeof module !== 'undefined') module.exports = api;
else root.MSABank = api;
})(globalThis);
