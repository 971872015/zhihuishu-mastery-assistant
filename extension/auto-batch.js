/* Course-wide question exchange for the authorized conversation-AI workflow. */
'use strict';
const MSAChatBatch = (() => {
  const C = globalThis.MSA;
  const Bank = globalThis.MSABank;
  const encoder = new TextEncoder();
  const inputLimit = 8 * 1024 * 1024;

  function parse(raw) {
    if (typeof raw !== 'string' || !raw.trim() || encoder.encode(raw).length > inputLimit) {
      throw Error('请选择或粘贴不超过 8 MiB 的答案 JSON');
    }
    const source = raw.trim();
    const fenced = source.match(/^```(?:json)?[^\S\r\n]*\r?\n([\s\S]*?)\r?\n```$/i);
    try { return JSON.parse(fenced ? fenced[1].trim() : source); }
    catch { throw Error('答案必须是一份有效 JSON，可直接粘贴 JSON 或单个 JSON 代码块'); }
  }

  function create() {
    return {id:crypto.randomUUID(),stage:'scan',round:1,total:0,points:{},questions:{},answers:{}};
  }

  async function catalog(batch, active) {
    const entries = await Promise.all(Object.values(active.scanned).map(async ({key,question}) => {
      const bytes = await crypto.subtle.digest('SHA-256',encoder.encode(key));
      const id = Array.from(new Uint8Array(bytes),byte=>byte.toString(16).padStart(2,'0')).join('');
      return [id,question];
    }));
    const questionIds = [...new Set(entries.map(([id])=>id))];
    const questions = {...batch.questions,...Object.fromEntries(entries)};
    const point = {name:active.name,questionIds};
    return {batch:{...batch,questions,points:{...batch.points,[active.id]:point}},entries};
  }

  function exchange(batch, courseId) {
    const remaining = batch.stage === 'remaining';
    if (!remaining && batch.stage !== 'ready') throw Error('请先完成本轮扫描或答题');
    const points = Object.entries(batch.points).filter(([,point])=>!remaining || point.issue).map(([id,point])=>({
      id,name:point.name,questionIds:remaining ? point.issue.questionIds : point.questionIds,
      ...(point.issue ? {reason:point.issue.reason} : {})
    }));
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
    const data = parse(raw);
    if (data?.schema !== 2 || data.courseId !== courseId || data.batchId !== batch.id || data.round !== batch.round ||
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
    const points = Object.fromEntries(Object.entries(batch.points).map(([id,point])=>[
      id, seen.has(id) ? {name:point.name,questionIds:point.questionIds} : point
    ]));
    return {...batch,stage:'answer',answers,points,exportPending:false};
  }

  async function download(batch, courseId) {
    const page = 'batch-download.html';
    const contexts = await chrome.runtime.getContexts({contextTypes:['OFFSCREEN_DOCUMENT'],documentUrls:[chrome.runtime.getURL(page)]});
    if (!contexts.length) await chrome.offscreen.createDocument({url:page,reasons:['BLOBS'],
      justification:'Create a local question JSON download when the extension popup is closed.'});
    const filename = batch.stage === 'remaining' ? 'remaining-questions.json' : 'questions.json';
    const text = JSON.stringify(exchange(batch,courseId),null,2);
    const reply = await chrome.runtime.sendMessage({kind:'batch-download-file',filename,text});
    if (!reply?.started) throw Error('下载页面未响应');
  }

  return {parse,create,catalog,exchange,importAnswers,download};
})();
