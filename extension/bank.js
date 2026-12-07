(function (root) {
'use strict';
const C = typeof module !== 'undefined' ? require('./core') : root.MSA;
const maxBytes = 10 * 1024 * 1024 + 256;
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
function parse(raw) {
  if (typeof raw !== 'string' || new TextEncoder().encode(raw).length > maxBytes) {
    throw Error('题库 JSON 超出浏览器本地存储容量（约 10 MiB）');
  }
  const payload = JSON.parse(raw);
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) throw Error('题库 JSON 格式无效');
  if (payload.schema !== undefined && payload.schema !== 1) throw Error('未知题库版本');
  const bank = payload.schema === 1 ? payload.bank : payload;
  if (!bank || typeof bank !== 'object' || Array.isArray(bank)) throw Error('题库内容格式无效');
  return Object.entries(bank).map(([encoded, entry]) => {
    const parts = JSON.parse(encoded);
    if (!Array.isArray(parts) || parts.length !== 3 || !Array.isArray(parts[2])) throw Error('题目标识无效');
    return checked({stem: parts[0], type: parts[1], options: parts[2].map(text => ({text}))},
      entry?.answers, entry?.explanation);
  });
}
function sameAnswers(left, right) {
  return Array.isArray(left) && Array.isArray(right) &&
    JSON.stringify(left.map(C.norm).sort()) === JSON.stringify(right.map(C.norm).sort());
}
function merge(bank, entries, source = 'user-import') {
  const next = {...bank};
  let added = 0;
  let updated = 0;
  for (const [key, answers, explanation] of entries) {
    if (Object.hasOwn(next, key)) {
      if (!sameAnswers(next[key]?.answers, answers)) {
        throw Error('存在答案冲突，未写入本批次');
      }
      if (explanation && !next[key].explanation) {
        next[key] = {...next[key], explanation};
        updated++;
      }
      continue;
    }
    next[key] = {answers, source, ...(explanation ? {explanation} : {})};
    added++;
  }
  return {next, added, updated, skipped: entries.length - added - updated};
}
function search(bank, query) {
  const term = C.norm(query).slice(0, 100).toLowerCase();
  if (!term) return [];
  const result = [];
  for (const [key, entry] of Object.entries(bank)) {
    let stem, options;
    try { [stem, , options] = JSON.parse(key); } catch { continue; }
    if (typeof stem !== 'string' || !Array.isArray(entry?.answers)) continue;
    if (![stem, ...(Array.isArray(options) ? options : [])].some(text => C.norm(text).toLowerCase().includes(term))) continue;
    result.push({key, stem, answers: entry.answers, explanation:entry.explanation});
    if (result.length === 30) break;
  }
  return result;
}
const api = {describe, checked, parse, sameAnswers, merge, search, maxBytes};
if (typeof module !== 'undefined') module.exports = api;
else root.MSABank = api;
})(globalThis);
