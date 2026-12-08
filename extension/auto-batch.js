/* Course-wide question exchange for the authorized conversation-AI workflow. */
'use strict';
const MSAChatBatch = (() => {
  const C = typeof module === 'undefined' ? globalThis.MSA : require('./core');
  const Bank = typeof module === 'undefined' ? globalThis.MSABank : require('./bank');
  const Community = typeof module === 'undefined' ? globalThis.MSACommunity : require('./community');
  const encoder = new TextEncoder();
  const inputLimit = 8 * 1024 * 1024;

  function parse(raw) {
    if (typeof raw !== 'string' || !raw.trim() || encoder.encode(raw).length > inputLimit) {
      throw Error('请选择或粘贴不超过 8 MiB 的答案 JSON');
    }
    const source = raw.trim();
    const fenced = source.match(/^```(?:json)?[^\S\r\n]*\r?\n([\s\S]*?)\r?\n```$/i);
    try { return C.parseUniqueJSON(fenced ? fenced[1].trim() : source); }
    catch { throw Error('答案必须是一份无重复字段的有效 JSON，可直接粘贴 JSON 或单个 JSON 代码块'); }
  }

  function create() {
    return {id:crypto.randomUUID(),privateExchange:true,stage:'scan',round:1,total:0,points:{},questions:{},answers:{}};
  }

  async function catalog(batch, active) {
    const entries = await Promise.all(Object.values(active.scanned).map(async ({question}) =>
      [await Community.questionId(question),question]));
    const questionIds = [...new Set(entries.map(([id])=>id))];
    const questions = {...batch.questions,...Object.fromEntries(entries)};
    const point = {...batch.points[active.id],name:active.name,questionIds};
    return {batch:{...batch,questions,points:{...batch.points,[active.id]:point}},entries};
  }

  function sources(legacy, certified, community) {
    const memo = new Map();
    async function saved(id, question) {
      if (certified[id] === null) return null;
      const entry = certified[id];
      const verified = entry?.question === id ? await Community.materialize(entry,question) : null;
      const local = verified || C.valid(question,legacy[C.key(question)]?.answers);
      const remote = await Community.materialize(community.get(id),question);
      if (local && remote && !Bank.sameAnswers(local,remote)) return null;
      return remote ? {answers:remote,source:'community'} : local && {answers:local,source:'bank'};
    }
    return async (batch, point, id, question) => {
      const imported = C.valid(question,batch.answers[point]?.[id]);
      if (batch.points[point]?.review?.includes(id)) return imported && {answers:imported,source:'chat'};
      if (!memo.has(id)) memo.set(id,saved(id,question));
      return await memo.get(id) || (imported && {answers:imported,source:'chat'});
    };
  }

  async function summarize(batch, lookup) {
    const states = new Map();
    const missing = {};
    await Promise.all(Object.entries(batch.points).map(async ([point,row])=>{
      const absent = await Promise.all(row.questionIds.map(async id=>{
        const answer = await lookup(batch,point,id,batch.questions[id]);
        const previous = states.get(id);
        if (!answer || previous === undefined || (previous !== null && answer.source === 'community')) {
          states.set(id,answer?.source ?? null);
        }
        return answer ? null : id;
      }));
      const unknown = [...new Set(absent.filter(Boolean))];
      if (unknown.length) missing[point] = unknown;
    }));
    const counts = {matched:0,unknown:0,communityHits:0};
    for (const source of states.values()) {
      if (source) counts.matched++;
      else counts.unknown++;
      if (source === 'community') counts.communityHits++;
    }
    return {...batch,missing,counts};
  }

  function reconcileRemaining(batch) {
    let canContinue = false;
    const points = Object.fromEntries(Object.entries(batch.points).map(([id,point])=>{
      const {issue,...resolved} = point;
      if (!issue || issue.questionIds.some(qid=>batch.missing[id]?.includes(qid))) return [id,point];
      canContinue = true;
      return [id,resolved];
    }));
    return {...batch,points,...(canContinue ? {stage:'answer',exportPending:false} : {})};
  }

  function exchange(batch) {
    const courseId = batch.id;
    const remaining = batch.stage === 'remaining';
    if (!remaining && batch.stage !== 'ready') throw Error('请先完成本轮扫描或答题');
    const points = [];
    for (const [id,point] of Object.entries(batch.points)) {
      const questionIds = remaining
        ? point.issue?.questionIds.filter(qid=>!batch.missing || batch.missing[id]?.includes(qid))
        : batch.missing?.[id];
      if (questionIds?.length) points.push({id,name:point.name,questionIds,...(point.issue ? {reason:point.issue.reason} : {})});
    }
    if (!points.length) throw Error('没有待解答题目，可以开始或继续');
    const ids = new Set(points.flatMap(point=>point.questionIds));
    const questions = [...ids].map(id=>{
      const {stem,type,options} = batch.questions[id];
      return {id,stem,type,options:options.map(option=>option.text)};
    });
    return {schema:2,courseId,batchId:batch.id,round:batch.round,points,questions,answerFormat:{
      instructions:[
        '生成 UTF-8 的 answers.json，只输出 JSON。保留 schema、courseId、batchId 和 round。',
        '按 points 列出各知识点答案。pointId 使用知识点 id，questionId 使用该知识点的 questionIds 中的标识。',
        'answers 填写选项原文数组，单选题和判断题填一项。勿使用 A/B/C 代替选项。',
        '不确定的题可省略，会进入补充队列。相同题目出现在多个知识点时，分别列在对应知识点下。'
      ],
      example:{schema:2,courseId,batchId:batch.id,round:batch.round,points:[
        {pointId:'知识点 id',answers:[{questionId:'题目 id',answers:['选项原文']}]}
      ]}
    }};
  }

  function importAnswers(batch, courseId, raw) {
    if (!['ready','remaining'].includes(batch.stage)) throw Error('请先完成本轮扫描或答题');
    const data = parse(raw);
    const scope = data?.courseId === batch.id || (!batch.privateExchange && data?.courseId === courseId);
    if (data?.schema !== 2 || !scope || data.batchId !== batch.id || data.round !== batch.round ||
        !Array.isArray(data.points) || !data.points.length) throw Error('答案的课程、批次或轮次与本次导出不符');
    const answers = {...batch.answers};
    const seen = new Set();
    for (const row of data.points) {
      const id = row?.pointId;
      const point = typeof id === 'string' && Object.hasOwn(batch.points,id) && batch.points[id];
      const allowed = batch.stage === 'remaining' ? point?.issue?.questionIds : point?.questionIds;
      if (!allowed || seen.has(id) || !Array.isArray(row.answers) || !row.answers.length) {
        throw Error('答案包含不属于本轮的知识点、重复知识点或空答案');
      }
      seen.add(id);
      const pointAnswers = {...answers[id]};
      const answered = new Set();
      for (const item of row.answers) {
        const qid = item?.questionId;
        if (!allowed.includes(qid) || answered.has(qid)) throw Error(point.name+' 含未知、错配或重复的题目标识');
        try { [,pointAnswers[qid]] = Bank.checked(batch.questions[qid],item.answers); }
        catch (error) { throw Error(point.name+' 的题目 '+qid.slice(0,8)+'：'+error.message); }
        answered.add(qid);
      }
      answers[id] = pointAnswers;
    }
    return {...batch,stage:batch.stage === 'ready' ? 'answer' : 'remaining',answers,exportPending:false};
  }

  async function download(batch) {
    const page = 'batch-download.html';
    const contexts = await chrome.runtime.getContexts({contextTypes:['OFFSCREEN_DOCUMENT'],documentUrls:[chrome.runtime.getURL(page)]});
    if (!contexts.length) await chrome.offscreen.createDocument({url:page,reasons:['BLOBS'],
      justification:'Create a local question JSON download when the extension popup is closed.'});
    const filename = batch.stage === 'remaining' ? 'remaining-questions.json' : 'questions.json';
    const text = JSON.stringify(exchange(batch),null,2);
    const reply = await chrome.runtime.sendMessage({kind:'batch-download-file',filename,text});
    if (!reply?.started) throw Error('下载页面未响应');
  }

  return {create,catalog,sources,summarize,reconcileRemaining,exchange,importAnswers,download};
})();

if (typeof module !== 'undefined') module.exports = MSAChatBatch;
