'use strict';

function createAutoWorker({chrome, C, Study, Auth, Bank, Community, local, session, read, write, community, speed, armRecovery,
    queueCorrections}) {
  const popupURL = chrome.runtime.getURL('popup.html');
  const verifiedKey = 'verified-fingerprints-v1';
  const rejectedKey = 'rejected-answers-v1';
  const Chat = MSAChatBatch;
  const Inference = MSAAnalysisInference;
  const phases = ['mastery','exam','result','pending-result','analysis'];
  const validId = id => typeof id === 'string' && /^[a-zA-Z0-9][\w-]{0,127}$/.test(id);
  const nativePoint = id => /^native-[0-9a-f]{1,16}$/.test(id || '');
  const validMastery = value => typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 100;
  const fresh = () => ({state:'idle',revision:0,active:null,done:{},note:''});
  const newPoint = (id, attempt = 1, lastResult = null) => ({id, attempt, lastResult, groupId:crypto.randomUUID(),
    scanned:{}, total:null, answers:{}, verified:{}, intent:null, result:null});
  const coverage = active => active?.total > 0 && Object.keys(active.scanned || {}).length === active.total;
  const ordered = active => Array.from({length:active.total},(_,index)=>active.scanned[index+1]);
  const batchWaiting = batch => ['ready','remaining'].includes(batch?.stage);
  const pending = run => Object.keys(run.recovery || {}).filter(id=>!run.recovery[id].resolvedAt);
  function runView(run) {
    const {batch,recovery,previousResults,legacyCheckpoints,loginWait,masteryHistory,masteryAudit,correctionRun,...view} = run;
    if (correctionRun && !correctionRun.finishedAt) view.correctionPending = Object.keys(correctionRun.pending);
    if (view.active?.preLoginScan) {
      const {preLoginScan,...active} = view.active;
      view.active = active;
    }
    const pendingPoints = pending(run);
    const canContribute = !run.active && Object.values(run.done).some(row=>row.contributionIds?.length);
    if (!batch) return {...view,pendingPoints,canContribute};
    const points = Object.entries(batch.points);
    const issues = points.filter(([,point])=>point.issue);
    return {...view,pendingPoints,canContribute,batch:{stage:batch.stage,round:batch.round,total:batch.total,scanned:points.length,
      excluded:(batch.stage==='scan' ? points : issues).map(([id])=>id),remaining:issues.length,
      manualReview:issues.filter(([,point])=>!point.issue.questionIds.length).length,
      exportPending:batch.exportPending,...batch.counts}};
  }

  function migrate(row) {
    if (!row) return fresh();
    if (!Object.hasOwn(row,'mode')) return row;
    const {mode,provider,apiTarget,apiCheckpoint,chatCheckpoint,...run} = row;
    const swapToChat = mode==='api' && chatCheckpoint && !run.active?.intent;
    const suspendedApi = apiCheckpoint || (swapToChat ? run.active : null);
    if (suspendedApi || (chatCheckpoint && !swapToChat)) {
      run.legacyCheckpoints = {api:suspendedApi || null,chat:swapToChat ? null : chatCheckpoint || null};
    }
    if (swapToChat) run.active = chatCheckpoint;
    if (!run.batch && (run.active || ['running','waiting'].includes(run.state))) run.batch = Chat.create();
    return run;
  }

  async function lookup() {
    const [rows,shared] = await Promise.all([local.get(['bank',verifiedKey,rejectedKey]),community()]);
    return Chat.sources(rows.bank || {},rows[verifiedKey] || {},shared.entries,rows[rejectedKey],shared.cache);
  }

  async function cacheVerified(checkpoint) {
    const result = checkpoint.result;
    if (!result || result.correct !== result.total || result.total !== checkpoint.total || !coverage(checkpoint)) return null;
    const rows = ordered(checkpoint);
    if (rows.some(({key},index)=>checkpoint.verified?.[index+1] !== key || !checkpoint.answers?.[key])) return null;
    const stored = await local.get([verifiedKey,rejectedKey]);
    const cache = stored[verifiedKey] || {};
    const ids = new Set();
    for (const {key,question} of rows) {
      const id = await Community.questionId(question);
      const entry = await Community.fingerprint(id,question,checkpoint.answers[key].answers);
      if (!entry) continue;
      const removed = (stored[rejectedKey]?.[id] || []).some(row=>row.fingerprint===cache[id]?.answer);
      if (Object.hasOwn(cache,id) && cache[id]?.answer !== entry.answer && !removed) cache[id] = null;
      else {
        cache[id] = entry;
        ids.add(id);
      }
    }
    return {cache,ids:[...ids]};
  }

  function verifiedPoint(run, checkpoint, ids) {
    const rows = Object.values(checkpoint.scanned || {});
    const known = run.recovery?.[checkpoint.id];
    const at = new Date().toISOString();
    const {resumeAfterAnalysis,...base} = run;
    return {...base,active:run.active?.id===checkpoint.id ? resumeAfterAnalysis || null : run.active,
      ...(known ? {recovery:{...run.recovery,[checkpoint.id]:{...known,resolvedAt:at}}} : {}),
      done:{...run.done,[checkpoint.id]:{mastery:100,at,attempt:checkpoint.attempt,
        correct:checkpoint.result?.correct ?? null,total:checkpoint.result?.total ?? checkpoint.total ?? null,
        questions:rows.map(row=>row.key),sources:rows.map(row=>checkpoint.answers?.[row.key]?.source ?? null),
        ...(ids?.length ? {contributionIds:ids} : {}),
        verifiedBy:'heatmap',...(checkpoint.intent ? {intent:checkpoint.intent} : {}),
        ...(checkpoint.result ? {result:checkpoint.result} : {}),...(checkpoint.notes ? {notes:checkpoint.notes} : {})}}};
  }
  function withoutHistoryRequest(run,point) {
    const queue = {...run.analysisQueue};
    delete queue[point];
    return queue;
  }

  async function applyAnalysis(run,active,view,items,total) {
    if (!Number.isInteger(total) || total<1 || total>50 || !Array.isArray(items) || items.length!==total ||
        (active.result && total!==active.result.total)) return null;
    const scanned = {}, seen = new Set();
    const point = view.point;
    const {batch} = run;
    const before = batch.points[point] || {};
    const stored = await local.get([rejectedKey,verifiedKey]);
    const rejected = stored[rejectedKey] || {};
    const validation = {...before.validation};
    const changes = {}, failedAnswers = {}, feedback = {};
    let correct = 0;
    for (const [index,item] of items.entries()) {
      const question = Bank.describe(item?.question);
      const key = C.key(question);
      const id = await Community.questionId(question);
      if (item.index!==index+1 || seen.has(key) || !['correct','wrong','unanswered'].includes(item.status) ||
          typeof item.explanation!=='string' || item.explanation.length>24000) return null;
      seen.add(key);
      if (active.intent && !Object.values(active.scanned || {}).some(row=>row.key===key)) return null;
      const prior = active.answers?.[key];
      const selected = C.valid(question,item.answers);
      if (item.status==='unanswered' ? item.answers?.length!==0 :
          (!selected || active.intent && !Bank.sameAnswers(prior?.answers,selected))) return null;
      const explanation = item.explanation;
      const current = validation[id];
      const expected = C.valid(question,item.expected);
      scanned[seen.size] = {key,question};
      const verdict = item.status==='correct';
      if (verdict) correct++;
      if (selected) failedAnswers[id] = selected;
      if (verdict) {
        if (expected && !Bank.sameAnswers(expected,selected)) return null;
        validation[id] = {state:current?.state==='corrected' ? 'corrected' : 'correct',answers:selected,explanation};
        continue;
      }
      if (selected && expected && Bank.sameAnswers(selected,expected)) return null;
      const old = item.status==='wrong' && selected && await Community.fingerprint(id,question,selected);
      if (old && !rejected[id]?.some(row=>row.fingerprint===old.answer)) {
        rejected[id] = [...(rejected[id] || []),{answers:selected,fingerprint:old.answer,at:Date.now()}];
      }
      const source = prior?.community;
      const community = source?.answer && source.answer===old?.answer && Bank.sameAnswers(prior.answers,selected) ?
        source : current?.community;
      const rejectedAnswers = (rejected[id] || []).map(row=>row.answers);
      const inferred = Inference.infer(question,{expected,explanation,rejected:rejectedAnswers});
      const previousVerified = ['correct','corrected'].includes(current?.state) && current.answers &&
        !Bank.sameAnswers(selected,current.answers) && !rejectedAnswers.some(row=>Bank.sameAnswers(row,current.answers));
      const certified = await Community.materialize(stored[verifiedKey]?.[id],question);
      const saved = C.valid(question,current?.state==='pending' || before.review?.includes(id) ? batch.answers[point]?.[id] : null);
      const reusable = [certified,saved].find(answer=>answer && !rejectedAnswers.some(row=>Bank.sameAnswers(row,answer)));
      const repaired = previousVerified ? current.answers : expected ? inferred.answers : reusable || inferred.answers;
      const method = inferred.answers && Bank.sameAnswers(inferred.answers,repaired) ? inferred.method : null;
      feedback[id] = {status:item.status,explanation,rejectedAnswers,excluded:inferred.excluded,
        ...(expected && Bank.sameAnswers(expected,repaired) ? {expected} : {})};
      validation[id] = {state:previousVerified ? current.state : repaired ? 'pending' : item.status==='wrong' ? 'wrong' : 'unanswered',
        answers:repaired,previous:selected,explanation,...(method ? {method} : {}),
        ...(community ? {community} : {})};
      if (repaired && !previousVerified) changes[id] = {before:selected,after:repaired,
        source:method ? 'platform' : certified && Bank.sameAnswers(certified,repaired) ? 'bank' : 'chat',
        ...(method ? {method} : {})};
    }
    if (active.result && correct!==active.result.correct) return null;
    const {batch:collected,entries} = await Chat.catalog(batch,{...active,scanned,name:view.name});
    const relevant = entries.map(([id])=>id);
    const unresolved = relevant.filter(id=>!validation[id].answers);
    const canRetry = correct<total && unresolved.length===0 && !active.analysisRetry;
    const answers = {...batch.answers[point]};
    for (const id of relevant) {
      if (validation[id].answers) answers[id] = validation[id].answers;
      else delete answers[id];
    }
    const priorResult = active.result || {correct,total,mastery:null,at:Date.now()};
    const {issue,...record} = collected.points[point];
    const exportable = canRetry || correct===total ? null : unresolved;
    const queued = {...record,validation,review:unresolved,
      ...(run.correctionRun && !run.correctionRun.finishedAt && before.failed ? {
        previousFeedback:[...(before.previousFeedback || []),{...before.failed,at:new Date().toISOString()}]} : {}),
      failed:{score:priorResult,answers:failedAnswers,feedback},
      ...(exportable ? {issue:{reason:exportable.length ? '平台已定位错题，缺少明确的正确选项' : '已达到本轮自动复答上限，待人工复核',
        questionIds:exportable}} : {})};
    const updated = {...collected,answers:{...collected.answers,[point]:answers},points:{...collected.points,[point]:queued}};
    if (Object.keys(changes).length) updated.revisions = {...collected.revisions,[point]:[...(collected.revisions?.[point] || []),
      {at:new Date().toISOString(),round:collected.round,changes}]};
    const filed = {...active,scanned,total,result:{...priorResult,analysis:true},analysisUrl:view.href};
    const history = {...run.previousResults,[active.intent || crypto.randomUUID()]:filed};
    return {rejected,next:{...run,batch:updated,analysisQueue:withoutHistoryRequest(run,point),previousResults:history,
      note:exportable ? queued.issue.reason : '',
      active:{...newPoint(point,(active.attempt || 1)+Number(canRetry),priorResult),name:view.name,knowledge:view.knowledge,
        ...(canRetry ? {analysisRetry:true,retryFromAnalysis:true} : {returning:true})}}};
  }

  async function validateCorrected(batch,active,course) {
    const point = batch?.points[active.id];
    if (!point?.validation || !coverage(active) || !active.result || active.result.correct!==active.result.total) return batch;
    const validation = {...point.validation};
    const proposals = [];
    for (const {key,question} of ordered(active)) {
      const id = await Community.questionId(question);
      const row = validation[id];
      if (!row || !active.answers[key]) continue;
      const used = active.answers[key].answers;
      if (row.state==='unverified') validation[id] = {...row,state:'correct',answers:used};
      if (['wrong','pending','unanswered'].includes(row.state) && !Bank.sameAnswers(used,row.previous)) {
        validation[id] = {...row,state:'corrected',answers:used};
        if (row.community) {
          const newEntry = await Community.fingerprint(id,question,used);
          if (newEntry && row.community.answer!==newEntry.answer) proposals.push({old:row.community,newEntry});
        }
      }
    }
    await queueCorrections?.(course,proposals);
    return {...batch,points:{...batch.points,[active.id]:{...point,validation}}};
  }
  function postpone(run, checkpoint, reason, mastery) {
    const previous = run.recovery?.[checkpoint.id];
    return {...run,active:null,note:(checkpoint.name || checkpoint.id)+' · '+reason,
      recovery:{...run.recovery,[checkpoint.id]:{checkpoint,reason,mastery,at:new Date().toISOString(),
        ...(previous ? {previous} : {})}}};
  }

  const tabKey = tabId => 'auto-owner-tab:'+tabId;
  function courseContext(course, tabId) {
    const key = 'auto-v2:course:' + course;
    return {course,key,ownerKey:'owner:'+key,tabId};
  }
  function context(url, tabId) {
    const course = Study.courseId(url);
    return course && Number.isInteger(tabId) && tabId>=0 ? courseContext(course,tabId) : null;
  }
  async function bound(tabId) {
    if (!Number.isInteger(tabId) || tabId<0) return null;
    const course = await read(session,tabKey(tabId));
    if (typeof course!=='string' || !/^[\w-]{1,128}$/.test(course)) return null;
    const ctx = courseContext(course,tabId);
    return await read(session,ctx.ownerKey)===tabId ? ctx : null;
  }
  async function bind(ctx) {
    await session.set({[ctx.ownerKey]:ctx.tabId,[tabKey(ctx.tabId)]:ctx.course});
    await armRecovery?.();
  }
  async function release(ctx) {
    const reverse = tabKey(ctx.tabId);
    const keys = await read(session,reverse)===ctx.course ? [ctx.ownerKey,reverse] : [ctx.ownerKey];
    await session.remove(keys);
  }
  function authorized(ctx, view) {
    return view?.course === ctx.course && view.allowed === true && phases.includes(view.phase);
  }
  function startMode(run, view) {
    if (!view || view.loading || (run.state==='login' && view.phase!=='mastery')) return null;
    if (!run.batch) return view.phase==='mastery' && ['paused','stopped'].includes(run.state) ? 'legacy-scan' : null;
    const {phase,point,knowledge} = view;
    const active = run.active;
    const matches = active && active.id===point && (!active.knowledge || active.knowledge===knowledge);
    if (phase==='mastery') {
      return run.batch.stage!=='done' && !['idle','complete'].includes(run.state) ? 'mastery' : null;
    }
    if (phase==='result' || phase==='analysis') {
      if (matches && (active.intent || active.historical || active.retryFromAnalysis || active.returning)) return 'review-checkpoint';
      if (active && !matches && run.resumeAfterAnalysis) return null;
      return (matches || run.batch.points?.[point]) ? 'review' : null;
    }
    if (phase==='exam') {
      if (matches && run.batch.stage!=='done') return 'exam-checkpoint';
      const saved = run.batch.points?.[point];
      if (!active && run.batch.stage!=='scan' && !run.done[point] && saved?.questionIds.length && !saved.issue) return 'exam';
    }
    return null;
  }
  async function owner(ctx) {
    const id = await read(session,ctx.ownerKey);
    if (id === ctx.tabId) return id;
    if (!Number.isInteger(id)) return null;
    const tab = await chrome.tabs.get(id).catch(() => null);
    if (!tab) return null;
    if (context(tab.url,id)?.key===ctx.key) return id;
    if ((await bound(id))?.key!==ctx.key) return null;
    // During SSO, the browser may omit the tab URL while its page changes origins.
    const auth = await authMessage(id,'auth-probe');
    return auth?.course===ctx.course || (await courseRun(ctx)).state==='login' ? id : null;
  }
  function authMessage(tabId,kind,fields = {}) {
    return chrome.tabs.sendMessage(tabId,{kind,...fields},{frameId:0}).catch(()=>null);
  }
  async function loginDetected(sender) {
    if (sender.frameId!==0) return null;
    const route = Auth.loginRoute(sender.url);
    const ctx = route?.course ? await bound(sender.tab?.id) : null;
    if (!ctx || route.course!==ctx.course) return null;
    const run = await courseRun(ctx);
    if (!['running','waiting'].includes(run.state) || !Auth.savedHome(run.home,ctx.course)) return null;
    if ((await authMessage(ctx.tabId,'auth-probe'))?.course!==ctx.course) return null;
    const next = {...run,state:'login',revision:run.revision+1,
      loginWait:{previousState:run.state,previousNote:run.note},note:'登录已失效，正在保留断点'};
    await write(local,ctx.key,next);
    return null;
  }
  async function resumeLogin(ctx,run,view,tabUrl,ready,returnHome) {
    const {loginWait,...checkpoint} = run;
    const home = Auth.savedHome(run.home,ctx.course);
    if (run.state!=='login' || !home || !['running','waiting'].includes(loginWait?.previousState)) return null;
    if (ready && (view?.phase==='mastery' || (view?.phase==='result' && run.active?.intent &&
        run.active.id===view.point && (!run.active.knowledge || run.active.knowledge===view.knowledge)))) {
      let {active} = checkpoint;
      if (active) {
        const {reconcileSince,...saved} = active;
        active = saved;
        if (!active.intent && !active.returning && !active.preLoginScan && Object.keys(active.scanned || {}).length) {
          const {scanned,answers,verified,total} = active;
          active.preLoginScan = {scanned,answers,verified,total};
        }
      }
      const next = {...checkpoint,active,state:loginWait.previousState,revision:run.revision+1,
        note:loginWait.previousNote || '已恢复登录前的断点'};
      await write(local,ctx.key,next);
      return {resumed:true};
    }
    const at = Date.now();
    const attempts = loginWait.returnAttempts || 0;
    if (!returnHome || new URL(tabUrl).pathname==='/study/mastery' || attempts>=2 ||
        (attempts && at-loginWait.returnedAt<3000)) return null;
    await write(local,ctx.key,{...run,loginWait:{...loginWait,returnAttempts:attempts+1,returnedAt:at}});
    return {home};
  }
  function checkpoint(run,msg) {
    return run.state === 'running' && run.revision === msg.revision;
  }
  async function courseRun(ctx) {
    return migrate(await read(local,ctx.key));
  }
  async function refreshWaiting(batch) {
    const measured = await Chat.summarize(batch,await lookup());
    if (batch.stage === 'ready') {
      return measured.counts.unknown ? measured : {...measured,stage:'answer',exportPending:false};
    }
    return Chat.reconcileRemaining(measured);
  }
  async function contributions(run) {
    const [verified,shared] = await Promise.all([read(local,verifiedKey),community()]);
    const ids = new Set(Object.values(run.done).flatMap(row=>row.contributionIds || []));
    const entries = [...ids].sort().map(id=>verified?.[id]).filter(entry=>
      entry && shared.entries.get(entry.question)?.answer !== entry.answer);
    if (!entries.length) throw Error('当前课程暂无可贡献的已验证答案');
    if (entries.length > Community.contributionLimit) throw Error('贡献文件超过单批 '+Community.contributionLimit+' 题');
    return {schema:1,entries};
  }
  async function exportBatch(ctx, run) {
    let note = run.note;
    try {
      const rejected = await read(local,rejectedKey) || {};
      const prepared = await recoverStoredAnswers(await reviewBatch(run),rejected);
      const measured = await Chat.summarize(prepared,await lookup());
      await Chat.download(measured);
      note = run.batch.stage === 'remaining' ? '补充题目已下载，等待导入答案' : '待解答题目已下载，等待导入答案';
    } catch {
      note = '下载未能启动，请使用「下载待解答题目」重试';
    }
    const next = {...run,note,batch:{...run.batch,exportPending:false}};
    await write(local,ctx.key,next);
    return runView(next);
  }
  function defer(batch, id, reason, questionIds, forgetAnswers = false) {
    const point = batch.points[id];
    const answers = {...batch.answers};
    if (forgetAnswers) delete answers[id];
    return {...batch,answers,points:{...batch.points,[id]:{...point,issue:{reason,questionIds},
      ...(forgetAnswers ? {review:questionIds} : {})}}};
  }
  function syncMastery(run, rows) {
    const audit = Chat.audit(rows,run.done);
    const done = {...run.done}, masteryHistory = {...run.masteryHistory}, recovery = {...run.recovery};
    const points = {...run.batch?.points};
    for (const row of audit.points) {
      const {id,mastery,status} = row;
      const previous = done[id];
      if (status==='mastered') done[id] = {...previous,mastery:100,at:previous?.at || audit.at,
        verifiedBy:'heatmap',masteryCheckedAt:audit.at};
      else if (previous) {
        masteryHistory[id] = [...(masteryHistory[id] || []),{...previous,recheckedAt:audit.at,observedMastery:mastery,status}];
        delete done[id];
      }
      if (status!=='mastered' && status!=='exempt') continue;
      if (recovery[id] && !recovery[id].resolvedAt) recovery[id] = {...recovery[id],resolvedAt:audit.at};
      const point = points[id];
      if (point?.issue) {
        const {issue,...record} = point;
        points[id] = {...record,resolvedIssues:[...(point.resolvedIssues || []),{...issue,at:audit.at,status}]};
      }
    }
    return {...run,done,masteryHistory,recovery,courseTotal:rows.length,masteryAudit:audit,
      ...(run.batch ? {batch:{...run.batch,total:rows.length,points}} : {})};
  }
  function knownAttempts(run) {
    const latest = new Map();
    for (const entry of [...Object.values(run.previousResults || {}),...Object.values(run.recovery || {}).map(row=>row.checkpoint)]) {
      if (entry?.result && (!latest.has(entry.id) || (entry.result.at || 0)>=(latest.get(entry.id).result.at || 0))) {
        latest.set(entry.id,entry);
      }
    }
    return latest;
  }
  function historyUrl(ctx,row,attempt,url) {
    if (!attempt?.knowledge || Study.courseId(url)!==ctx.course || Study.knowledgeId(url)!==attempt.knowledge) return null;
    const parsed = new URL(url);
    const result = Study.resultPath.test(parsed.pathname);
    const name = parsed.searchParams.getAll(result ? 'nodeName' : 'name');
    return (result || parsed.pathname==='/examAnalysis') && name.length===1 && C.norm(name[0])===C.norm(row.name) ? url : null;
  }
  async function readOldResult(ctx,row,attempt) {
    // Older releases stored the score timestamp and knowledge ID without its result URL.
    const at = attempt?.result?.at;
    if (!attempt?.knowledge || !Number.isFinite(at) || !chrome.history) return null;
    const window = 12000;
    const history = await chrome.history.search({text:'studywisdomh5.zhihuishu.com',startTime:at-window,endTime:at+window,maxResults:200});
    const candidates = [];
    for (const {url} of history) {
      if (!historyUrl(ctx,row,attempt,url)) continue;
      const visits = await chrome.history.getVisits({url});
      const gap = Math.min(...visits.map(visit=>Math.abs(visit.visitTime-at)));
      if (gap<=window) candidates.push({url,gap});
    }
    candidates.sort((a,b)=>a.gap-b.gap);
    return candidates.length && candidates[0].gap!==candidates[1]?.gap ? candidates[0].url : null;
  }
  async function auditOptions(ctx,run) {
    const attempts = knownAttempts(run);
    const resolve = await lookup();
    return Promise.all(run.masteryAudit.points.map(async row=>{
      const {id,status,mastery} = row;
      if (status==='exempt' || status==='mastered') return row;
      if (status==='unknown') return {...row,reason:'平台暂无明确掌握度。刷新热力图后重新扫描。'};
      const point = run.batch?.points[id];
      const attempt = attempts.get(id);
      const ids = point?.questionIds || [];
      const answers = await Promise.all(ids.map(qid=>resolve(run.batch,id,qid,run.batch.questions[qid])));
      const hasAnswers = ids.length>0 && answers.every(Boolean);
      const changed = hasAnswers && ids.some((qid,i)=>{
        const prior = point.failed?.answers?.[qid] || attempt?.answers?.[C.key(run.batch.questions[qid])]?.answers;
        const evidence = point.validation?.[qid];
        return prior && !Bank.sameAnswers(prior,answers[i].answers) &&
          (point.failed?.feedback?.[qid]?.status==='wrong' || point.review?.includes(qid) ||
            ['pending','corrected'].includes(evidence?.state));
      });
      const oldUrl = [attempt?.analysisUrl,attempt?.result?.url].map(url=>historyUrl(ctx,row,attempt,url)).find(Boolean);
      const hasHistory = mastery>0 || attempt?.result?.correct<attempt?.result?.total;
      const plan = changed || (!hasHistory && hasAnswers) ? 'retry' : hasHistory ? 'history' : null;
      const needsHistory = plan==='history' && !oldUrl && Boolean(attempt?.knowledge && Number.isFinite(attempt?.result?.at));
      const reason = point?.issue?.reason || (run.recovery?.[id]?.resolvedAt ? '' : run.recovery?.[id]?.reason) ||
        (!plan ? (ids.length ? '本地答案未匹配齐全，请导入对应答案。' : '没有已采集题组，请使用题目扫描。') : '');
      const action = point?.issue?.questionIds.length ? '下载待补充错题，复核后导入答案。' :
        plan==='history' && point?.issue ? '如仍读不到历史解析，可在平台打开该记录后点「开始或继续」。' :
        reason && plan ? '可重新选中知识点并开始纠错。' : '';
      return {...row,processable:Boolean(plan),needsHistory,reason,action,
        ...(plan ? {plan,oldUrl} : {})};
    }));
  }
  async function prepareReview(run) {
    const view = {...run,batch:{...(run.batch || Chat.create()),stage:'remaining'}};
    const rejected = await read(local,rejectedKey) || {};
    return recoverStoredAnswers(await reviewBatch(view),rejected);
  }
  function masteryRows(rows,expected) {
    return Array.isArray(rows) && rows.length>0 && rows.length<=2000 && rows.length===expected &&
      new Set(rows.map(row=>row?.id)).size===rows.length && rows.every(row=>nativePoint(row?.id) &&
        C.norm(row.name) && C.norm(row.name).length<=300 &&
        (row.mastery===null || validMastery(row.mastery)) && typeof row.exempt==='boolean');
  }
  const unresolvedMastery = audit => audit.counts.unstarted+audit.counts.partial+audit.counts.unknown;

  async function finishCorrection(ctx,run,rows) {
    const {correctionRun} = run;
    const checked = syncMastery(run,rows);
    const batch = checked.batch;
    const audit = await auditOptions(ctx,checked);
    const pending = unresolvedMastery(checked.masteryAudit);
    for (const row of audit) {
      if (!['partial','unstarted','unknown'].includes(row.status) || row.reason) continue;
      const selected = correctionRun.targets.includes(row.id);
      row.reason = selected ? '复查时平台尚未确认达到 100%。' : '本轮未选中。';
      row.action = selected ? '可重新扫描，或选中该项再次纠错。' : '可选中该项并开始纠错。';
    }
    const hasIssues = Object.values(batch.points).some(row=>row.issue);
    const exportable = Object.values(batch.points).some(row=>row.issue?.questionIds.length);
    const canExchange = pending>0 && hasIssues;
    const next = {...checked,revision:run.revision+1,masteryAudit:{...checked.masteryAudit,points:audit},
      correctionRun:{...correctionRun,pending:{},finishedAt:checked.masteryAudit.at},
      state:pending ? canExchange ? 'waiting' : 'paused' : 'complete',
      note:pending ? '已复扫，仍有 '+pending+' 个知识点待处理。请查看「熟练度扫描与纠错」。' : '已复扫，所有非免考知识点均为 100%。',
      batch:{...batch,stage:canExchange?'remaining':'done',round:batch.round+Number(canExchange),exportPending:canExchange && exportable}};
    await write(local,ctx.key,next);
    return runView(next);
  }
  async function correctionInfo(checkpoint) {
    const answers = {};
    const feedback = {};
    for (const {key,question} of Object.values(checkpoint.scanned || {})) {
      const response = checkpoint.answers?.[key]?.answers;
      if (!response) continue;
      const id = await Community.questionId(question);
      answers[id] = response;
      const evidence = checkpoint.result?.feedback?.find(row=>row.key===key);
      if (evidence) feedback[id] = {expected:evidence.expected,explanation:evidence.explanation};
    }
    const {correct,total,mastery} = checkpoint.result || {};
    return {score:{correct,total,mastery},answers,feedback};
  }
  async function reviewBatch(run) {
    const batch = run.batch;
    if (batch.stage!=='remaining') return batch;
    const points = {...batch.points};
    const history = Object.values(run.previousResults || {}).reverse();
    for (const [id,point] of Object.entries(points)) {
      if (!point.review?.length || !point.issue || point.validation) continue;
      const prior = history.find(row=>row.id===id && row.result);
      const failed = point.failed || (prior && await correctionInfo(prior));
      if (!failed) continue;
      const {correct,total} = failed.score;
      const wrong = Object.entries(failed.feedback || {}).filter(([qid,row])=>row.expected &&
        failed.answers[qid] && !Bank.sameAnswers(row.expected,failed.answers[qid])).map(([qid])=>qid);
      if (correct>0 && !Object.values(failed.feedback || {}).some(row=>['wrong','unanswered'].includes(row.status)) &&
          wrong.length!==total-correct) {
        points[id] = {...point,failed,legacyIssue:point.legacyIssue || point.issue,review:[],
          issue:{reason:'旧结果只记录了总分，需读取平台历史解析',questionIds:[]}};
      } else points[id] = {...point,failed};
    }
    return {...batch,points};
  }
  async function recoverStoredAnswers(batch,rejected) {
    if (batch.stage!=='remaining') return batch;
    const points = {...batch.points};
    const answers = {...batch.answers};
    const revisions = {...batch.revisions};
    for (const [pointId,point] of Object.entries(points)) {
      if (!point.issue?.questionIds.length || !point.failed?.feedback) continue;
      const validation = {...point.validation};
      const feedback = {...point.failed.feedback};
      const resolved = {...batch.answers[pointId]};
      const changes = {};
      for (const id of point.issue.questionIds) {
        const question = batch.questions[id];
        const row = feedback[id];
        const current = validation[id];
        if (!question || !row || (!['wrong','unanswered'].includes(row.status) && !row.expected) ||
            ['correct','corrected','pending'].includes(current?.state) && current.answers) continue;
        const previous = point.failed.answers?.[id];
        const oldAnswers = [];
        for (const answer of [...(rejected[id] || []).map(item=>item.answers),...(row.rejectedAnswers || []),
          ...(row.status==='wrong' ? [previous] : [])]) {
          if (C.valid(question,answer) && !oldAnswers.some(old=>Bank.sameAnswers(old,answer))) oldAnswers.push(answer);
        }
        const decision = Inference.infer(question,{...row,rejected:oldAnswers});
        feedback[id] = {...row,rejectedAnswers:oldAnswers,excluded:decision.excluded};
        if (!decision.answers) continue;
        validation[id] = {...current,state:'pending',answers:decision.answers,previous,explanation:row.explanation,method:decision.method};
        resolved[id] = decision.answers;
        changes[id] = {before:previous || null,after:decision.answers,source:'platform',method:decision.method};
      }
      points[pointId] = {...point,validation,failed:{...point.failed,feedback}};
      if (Object.keys(changes).length) {
        answers[pointId] = resolved;
        revisions[pointId] = [...(revisions[pointId] || []),{at:new Date().toISOString(),round:batch.round,changes}];
      }
    }
    return {...batch,points,answers,revisions};
  }
  async function admin(msg, sender) {
    const tab = Number.isInteger(msg.tabId) ? await chrome.tabs.get(msg.tabId).catch(()=>null) : null;
    const native = context(tab?.url,tab?.id);
    const ctx = native || (tab ? await bound(tab.id) : null);
    if (!ctx) {
      if (msg.kind === 'auto-ui') return {ready:false,speed:await speed()};
      throw Error('请打开支持的自动练习页面');
    }
    const [run, lease] = await Promise.all([courseRun(ctx),owner(ctx)]);
    const action = msg.kind;
    const probe = () => native ? chrome.tabs.sendMessage(ctx.tabId,{kind:'auto-probe'},{frameId:0}).catch(()=>null) : null;
    const wake = () => { chrome.tabs.sendMessage(ctx.tabId,{kind:'auto-wake'},{frameId:0}).catch(()=>{}); };
    const savedConsent = run.courseAuthorized ?? (lease===ctx.tabId);
    const explicitConsent = msg.consent === true && msg.consentCourse === ctx.course;
    const consented = () => msg.consent!==false && (!msg.consentCourse || msg.consentCourse===ctx.course) &&
      Boolean(savedConsent || explicitConsent);
    const batch = run.batch;
    if (action === 'auto-ui') {
      const view = await probe();
      const ready = authorized(ctx,view) && !view.loading;
      const login = run.state==='login' && lease===ctx.tabId ? await authMessage(ctx.tabId,'auth-probe') : null;
      const canScanMastery = ready && view.phase==='mastery' && !['running','login'].includes(run.state);
      return {ready,course:ctx.course,phase:view?.phase,blocked:view?.blocked,speed:await speed(),pace:view?.pace,owned:lease===ctx.tabId,
        masteryAudit:run.masteryAudit,canScanMastery,canStartCorrection:canScanMastery && !run.active?.intent &&
          !(run.correctionRun && !run.correctionRun.finishedAt),
        courseAuthorized:Boolean(savedConsent),canStart:ready && Boolean(startMode(run,view)) &&
          !(lease===ctx.tabId && run.state==='running'),
        occupied:lease!==null && lease!==ctx.tabId,login:login?.course===ctx.course &&
          {challenge:login.challenge,canSubmit:login.canSubmit},run:runView(run)};
    }
    if (lease !== null && lease !== ctx.tabId) throw Error('请在启动练习的标签页操作');
    if (action==='auto-consent-set') {
      const view = await probe();
      if (!authorized(ctx,view) || msg.consentCourse!==ctx.course || typeof msg.consent!=='boolean') {
        throw Error('请在同一课程的获准业务页面确认授权');
      }
      const revoked = !msg.consent && ['running','waiting','login'].includes(run.state);
      await write(local,ctx.key,{...run,courseAuthorized:msg.consent,...(revoked ?
        {state:'paused',revision:run.revision+1,note:'已撤销当前课程的自动化授权'} : {})});
      if (revoked && lease===ctx.tabId) {
        await release(ctx);
        await chrome.tabs.sendMessage(ctx.tabId,{kind:'auto-interrupt'},{frameId:0}).catch(()=>{});
      }
      return msg.consent;
    }
    if (action==='auto-mastery-scan' || action==='auto-review-queue') {
      if (!consented() || ['running','login'].includes(run.state)) throw Error('请在当前获准课程暂停运行后操作');
      const snapshot = await chrome.tabs.sendMessage(ctx.tabId,{kind:'mastery-probe'},{frameId:0}).catch(()=>null);
      if (snapshot?.course!==ctx.course || !masteryRows(snapshot.rows,snapshot.total)) {
        throw Error('请在当前获准课程的完整热力图操作');
      }
      const synced = syncMastery(run,snapshot.rows);
      const prepared = await prepareReview(synced);
      const options = await auditOptions(ctx,{...synced,batch:prepared});
      const audit = {...synced.masteryAudit,points:options.map(({oldUrl,...row})=>row)};
      if (action==='auto-mastery-scan') {
        const state = run.state==='complete' && unresolvedMastery(audit) ? 'paused' : run.state;
        await write(local,ctx.key,{...synced,state,masteryAudit:audit});
        return audit;
      }
      if (!run.masteryAudit || run.active?.intent || (run.correctionRun && !run.correctionRun.finishedAt)) {
        throw Error('请先扫描熟练度。已有纠错或提交断点时，请使用「开始或继续」。');
      }
      const selected = new Set(Array.isArray(msg.ids) ? msg.ids : []);
      const attempts = knownAttempts(run);
      const pending = {};
      try {
        for (const row of options) {
          if (!selected.has(row.id) || !row.processable) continue;
          const url = row.oldUrl || (row.needsHistory && msg.useHistory===true &&
            await readOldResult(ctx,row,attempts.get(row.id)).catch(()=>null));
          pending[row.id] = {plan:row.plan,...(url ? {url} : {})};
        }
      } finally {
        if (msg.useHistory===true) await chrome.permissions.remove({permissions:['history']}).catch(()=>{});
      }
      const targets = Object.keys(pending);
      const count = targets.length;
      const withAudit = {...synced,masteryAudit:audit};
      if (count) {
        const points = {...prepared.points};
        for (const id of targets) {
          if (pending[id].plan!=='retry' || !points[id]?.issue) continue;
          const {issue,...record} = points[id];
          points[id] = {...record,resolvedIssues:[...(record.resolvedIssues || []),{...issue,at:audit.at,status:'retry'}]};
        }
        const {resumeAfterAnalysis,...base} = withAudit;
        const checkpoint = run.active || resumeAfterAnalysis || run.correctionRun?.previousCheckpoint;
        await write(local,ctx.key,{...base,home:Auth.savedHome(tab.url,ctx.course),batch:{...prepared,points,stage:'answer',exportPending:false},
          correctionRun:{startedAt:audit.at,targets,pending,...(checkpoint ? {previousCheckpoint:checkpoint} : {})},
          courseAuthorized:true,state:'running',active:null,revision:run.revision+1,note:'正在纠错 '+count+' 个知识点'});
        await bind(ctx);
        wake();
      } else await write(local,ctx.key,withAudit);
      return {count};
    }
    if (action === 'auto-login-submit') {
      if (msg.agreed!==true) throw Error('请先确认已阅读并同意登录页的协议');
      if (run.state!=='login' || lease!==ctx.tabId ||
          !await authMessage(ctx.tabId,'auth-submit',{course:ctx.course,agreed:true})) {
        throw Error('请在当前登录页继续，出现人机验证时请本人完成');
      }
      return true;
    }
    if (action === 'auto-contribute') {
      const view = await probe();
      if (msg.rights !== true || (lease !== ctx.tabId && !consented()) || !authorized(ctx,view) ||
          view.phase !== 'mastery' || run.active || !['complete','paused','waiting'].includes(run.state)) {
        throw Error('请在获准练习的热力图确认分享授权，并在本轮结束后贡献');
      }
      return contributions(run);
    }
    if (action === 'auto-export' || action === 'auto-import') {
      if (!batchWaiting(batch)) throw Error('请先完成本轮扫描或答题');
      const view = await probe();
      if (!authorized(ctx,view) || view.phase !== 'mastery' || (lease !== ctx.tabId && !consented())) {
        throw Error('请在当前已授权课程的热力图操作，必要时重新勾选课程授权');
      }
      const rejected = await read(local,rejectedKey) || {};
      const review = await recoverStoredAnswers(await reviewBatch(run),rejected);
      if (action === 'auto-export') {
        const measured = await Chat.summarize(review,await lookup());
        return Chat.exchange(measured);
      }
      const imported = await Chat.summarize(Chat.importAnswers(review,ctx.course,msg.raw,rejected),await lookup());
      const updated = imported.stage==='remaining' ? Chat.reconcileRemaining(imported) : imported;
      const waiting = batchWaiting(updated);
      const next = {...run,batch:updated,state:waiting?'waiting':'running',revision:run.revision+1,
        courseAuthorized:true,note:waiting?'已保存本次导入的答案，等待本轮剩余答案':''};
      await write(local,ctx.key,next);
      await bind(ctx);
      wake();
      return runView(next);
    }
    if (action === 'auto-start' || action === 'auto-batch-start') {
      const view = await probe();
      if (!consented() || !authorized(ctx,view) || view.loading) {
        throw Error(view?.blocked || '该页面未同时确认非计分及允许自动化');
      }
      const mode = startMode(run,view);
      let nextBatch = batch;
      if (action === 'auto-batch-start' || mode==='legacy-scan') {
        if (view.phase!=='mastery' || run.active?.intent) throw Error('请从掌握度热力图开始扫描');
        if (batch && batch.stage!=='done') throw Error('已有未结束的批次，请使用开始或继续');
        nextBatch = Chat.create();
      } else if (!mode || (lease===ctx.tabId && run.state==='running')) {
        throw Error('当前页面没有可以接续的练习断点或历史记录');
      } else if (mode==='review' || mode==='review-checkpoint' || mode==='exam' ||
          (mode==='exam-checkpoint' && batchWaiting(batch) && !run.active.intent)) {
        nextBatch = {...batch,stage:'answer',exportPending:false};
      } else if (mode==='mastery' && batchWaiting(batch) && !run.active?.intent) {
        const rejected = await read(local,rejectedKey) || {};
        nextBatch = await refreshWaiting(await recoverStoredAnswers(await reviewBatch(run),rejected));
      }
      let active = run.active;
      let resumeAfterAnalysis = run.resumeAfterAnalysis;
      if (mode==='review') {
        if (active && active.id!==view.point) resumeAfterAnalysis = active;
        active = {...newPoint(view.point),name:view.name,knowledge:view.knowledge,historical:true,historyUrl:tab.url};
      }
      if (mode==='exam') active = {...newPoint(view.point),name:view.name,knowledge:view.knowledge};
      if (nativePoint(active?.id) && run.state==='paused' && run.note) {
        active = {...active,notes:[...(active.notes || []),run.note]};
      }
      const home = (view.phase==='mastery' && Auth.savedHome(tab.url,ctx.course)) || Auth.savedHome(run.home,ctx.course) ||
        Auth.savedHome('https://studywisdomh5.zhihuishu.com/study/mastery?'+new URLSearchParams({recruitAndCourseId:ctx.course}),ctx.course);
      const state = batchWaiting(nextBatch) && !active?.intent ? 'waiting' : 'running';
      const {loginWait,...checkpoint} = run;
      const next = {...checkpoint,active,resumeAfterAnalysis,home,batch:nextBatch,state,courseAuthorized:true,
        revision:run.revision+1,note:batchWaiting(nextBatch)?run.note:''};
      await write(local,ctx.key,next);
      await bind(ctx);
      wake();
      return runView(next);
    }
    if (!['auto-pause','auto-stop'].includes(action)) throw Error('未知自动练习操作');
    if (run.state === 'idle' || run.state === 'complete') return run;
    const {loginWait,...checkpoint} = run;
    const next = {...checkpoint,state:action==='auto-pause'?'paused':'stopped',revision:run.revision+1,
      ...(loginWait ? {note:'已保留登录前的断点'} : {})};
    await write(local,ctx.key,next);
    await release(ctx);
    await chrome.tabs.sendMessage(ctx.tabId,{kind:'auto-interrupt'},{frameId:0}).catch(()=>{});
    return runView(next);
  }

  async function runner(msg,sender) {
    const tabUrl = sender.tab?.url;
    // The sender document URL may still be the initial heatmap URL after a same-course SPA navigation.
    if (sender.frameId!==0 || msg.href!==tabUrl || Study.courseId(sender.url)!==Study.courseId(tabUrl)) return null;
    const ctx = context(tabUrl,sender.tab?.id);
    if (!ctx || (!['auto-scope-lost','auto-login-resume'].includes(msg.kind) && !authorized(ctx,msg.view))) return null;
    if (msg.view && msg.view.phase!=='mastery' && Study.knowledgeId(tabUrl)!==msg.view.knowledge) return null;
    const run = await courseRun(ctx);
    const action = msg.kind;
    const lease = await owner(ctx);
    if (action==='auto-login-resume') {
      if (lease!==ctx.tabId || (await bound(ctx.tabId))?.key!==ctx.key || (msg.view && !authorized(ctx,msg.view))) return null;
      return resumeLogin(ctx,run,msg.view,tabUrl,msg.ready===true,msg.returnHome===true);
    }
    if (action === 'auto-scope-lost') {
      if (lease === ctx.tabId && ['running','waiting'].includes(run.state)) {
        const note = msg.reason ? String(msg.reason).slice(0,500) : '当前页未能识别为获准练习，已暂停';
        await write(local,ctx.key,{...run,state:'paused',revision:run.revision+1,note});
      }
      return null;
    }
    if (action === 'auto-state') {
      return lease === ctx.tabId ? {...runView(run),speed:await speed()} : null;
    }
    const batch = run.batch;
    if (action==='auto-batch-download' && lease===ctx.tabId && run.state==='waiting' && msg.view.phase==='mastery' &&
        batchWaiting(batch) && batch.exportPending) return exportBatch(ctx,run);
    if (action==='auto-cancel-intent') {
      const {active} = run;
      const interrupted = lease===null && ['paused','stopped'].includes(run.state) && run.revision===msg.revision+1;
      if (!(interrupted || (lease===ctx.tabId && checkpoint(run,msg))) || msg.view.phase!=='exam' ||
          active?.id!==msg.view.point || active.knowledge!==msg.view.knowledge || active.result ||
          !active.intent || active.intent!==msg.intent) return null;
      const next = {...run,active:{...active,intent:null}};
      await write(local,ctx.key,next);
      return runView(next);
    }
    if (lease !== ctx.tabId || !checkpoint(run,msg)) return null;
    if (action === 'auto-can') return msg.view.phase!=='pending-result' ||
      Boolean(run.active?.intent && run.active.id===msg.view.point);
    const phase = msg.view.phase;
    const point = phase === 'mastery' ? msg.id : msg.view.point;
    const active = run.active;
    let next;
    let verifiedCache;
    let rejected;
    if (action === 'auto-fail') {
      next = {...run,state:'paused',revision:run.revision+1,note:String(msg.reason).slice(0,500)};
    } else if (action === 'auto-claim' && phase === 'mastery') {
      const correction = run.correctionRun?.finishedAt ? null : run.correctionRun;
      const selected = correction?.pending[point];
      const historical = correction ? selected?.plan==='history' : Object.hasOwn(run.analysisQueue || {},point);
      if (!nativePoint(point) || !validMastery(msg.mastery) || msg.mastery === 100 || (!selected && !historical && pending(run).includes(point)) ||
          (active && (active.id !== point || active.intent))) return null;
      if (active) return runView(run);
      if (correction && !selected) return null;
      if (batch && (!['scan','answer'].includes(batch.stage) || !C.norm(msg.name) || C.norm(msg.name).length > 300 ||
          (batch.stage==='scan' && Object.hasOwn(batch.points,point)) || (!selected && !historical && batch.points[point]?.issue))) return null;
      const done = {...run.done};
      const prior = batch?.stage!=='scan' && done[point];
      if (batch?.stage !== 'scan') delete done[point];
      next = {...run,active:{...newPoint(point),...((batch || nativePoint(point)) ? {name:C.norm(msg.name)} : {}),
        ...(historical ? {historical:true,historyUrl:selected?.url || run.analysisQueue?.[point]} : {})},done};
      if (selected) {
        const remaining = {...correction.pending};
        delete remaining[point];
        next.correctionRun = {...correction,pending:remaining};
      }
      if (prior) next.masteryHistory = {...run.masteryHistory,[point]:[...(run.masteryHistory?.[point] || []),prior]};
      if (Number.isInteger(msg.courseTotal) && msg.courseTotal>0 && msg.courseTotal<=2000) {
        next.courseTotal = msg.courseTotal;
        if (batch) next.batch = {...batch,total:msg.courseTotal};
      }
    } else if (action === 'auto-finish' && phase === 'mastery' && !active) {
      if (run.correctionRun && !run.correctionRun.finishedAt) {
        const {rows} = msg;
        if (!masteryRows(rows,msg.ids?.length) ||
            rows.some(row=>Object.hasOwn(run.correctionRun.pending,row.id) && !row.exempt && row.mastery!==null && row.mastery<100)) return null;
        return finishCorrection(ctx,run,rows);
      }
      if (run.resumeAfterAnalysis) {
        const {resumeAfterAnalysis,...base} = run;
        await write(local,ctx.key,{...base,active:resumeAfterAnalysis,analysisQueue:{}});
        return runView({...base,active:resumeAfterAnalysis});
      }
      const ids = msg.ids;
      if (!Array.isArray(ids) || ids.length < 1 || ids.length > 2000 || new Set(ids).size !== ids.length) return null;
      const unresolved = pending(run);
      const unknown = Array.isArray(msg.unknown) ? msg.unknown.filter(id=>ids.includes(id) && !unresolved.includes(id)).length : 0;
      const outstanding = unresolved.length + unknown;
      next = {...run,state:outstanding ? 'paused' : 'complete',revision:run.revision+1,
        note:outstanding ? '本轮可处理项已结束，仍有 '+outstanding+' 个知识点待核实' : ''};
      next.courseTotal = ids.length;
      if (batch) {
        const eligible = msg.eligible;
        if (!Array.isArray(eligible) || eligible.some(id=>!ids.includes(id) ||
            (!unresolved.includes(id) && (batch.stage==='scan' ? !Object.hasOwn(batch.points,id) : !batch.points[id]?.issue)))) return null;
        const measured = await Chat.summarize(batch,await lookup());
        let stage = outstanding ? batch.stage : 'done';
        if (batch.stage==='scan' && Object.keys(batch.points).length) {
          stage = measured.counts.unknown ? 'ready' : 'answer';
          if (stage==='answer') {
            next.state = 'running';
            next.note = '已匹配全部题目，开始连续处理';
          }
        } else if (batch.stage==='answer' && Object.values(batch.points).some(row=>row.issue)) {
          stage = 'remaining';
        }
        const exportPending = stage==='remaining' ? Object.values(batch.points).some(row=>row.issue?.questionIds.length) :
          batchWaiting({stage});
        next.batch = {...measured,stage,total:ids.length,round:batch.round+(stage==='remaining' ? 1 : 0),exportPending};
        if (batchWaiting({stage})) next.state = 'waiting';
        if (stage==='remaining') {
          const rejected = await read(local,rejectedKey) || {};
          next.batch = await refreshWaiting(await recoverStoredAnswers(await reviewBatch(next),rejected));
          if (next.batch.stage==='answer') {
            next.state = 'running';
            next.note = '已依据平台解析修订答案，继续复答';
          } else if (!exportPending) {
            next.note = '可自动处理项已结束，仍有知识点需要打开平台历史解析复核';
          }
        }
      }
    } else if (action === 'auto-heatmap' && phase === 'mastery' && nativePoint(point) && pending(run).includes(point) && msg.mastery===100) {
      const recovered = run.recovery[point].checkpoint;
      verifiedCache = await cacheVerified(recovered);
      next = verifiedPoint(run,recovered,verifiedCache?.ids);
    } else if (action === 'auto-result' && phase === 'result') {
      const pendingCheckpoint = !active && nativePoint(point) && pending(run).includes(point) ? run.recovery[point] : null;
      const target = active?.id===point ? active : pendingCheckpoint?.checkpoint;
      if ((!target?.intent && !target?.historical) || (target.knowledge && target.knowledge!==msg.view.knowledge)) return null;
      if (target.result && !pendingCheckpoint) return runView(run);
      const {correct,total,mastery} = msg;
      const nativeResult = nativePoint(point) && mastery === null;
      if (!Number.isInteger(total) || total<1 || total>50 || !Number.isInteger(correct) || correct < 0 || correct > total ||
          (!target.historical && total !== target.total) || (!validMastery(mastery) && !nativeResult)) return null;
      const feedback = [];
      for (const item of Array.isArray(msg.feedback) ? msg.feedback.slice(0,50) : []) {
        const row = Object.values(target.scanned || {}).find(row=>row.key===item?.key);
        const answers = row && C.valid(row.question,item.expected);
        if (answers && !feedback.some(entry=>entry.key===item.key)) {
          feedback.push({key:item.key,expected:answers,explanation:C.norm(item.explanation).slice(0,2000)});
        }
      }
      const saved = {...target,knowledge:msg.view.knowledge,result:{correct,total,mastery,at:Date.now(),url:tabUrl,
        ...(feedback.length ? {feedback} : {})}};
      next = {...run,active:saved,...(pendingCheckpoint ? {recovery:{...run.recovery,
        [point]:{...pendingCheckpoint,checkpoint:saved,resolvedAt:new Date().toISOString()}}} : {})};
    } else if (!active || active.id !== point) {
      return null;
    } else if (action==='auto-analysis' && phase==='analysis' && batch && !active.retryFromAnalysis && !active.returning &&
        (active.historical || active.intent) && (!active.knowledge || active.knowledge===msg.view.knowledge)) {
      const handled = await applyAnalysis(run,active,{...msg.view,href:tabUrl},msg.rows,msg.total);
      if (!handled) return null;
      ({next,rejected} = handled);
    } else if (action==='auto-analysis-unavailable' &&
        (phase==='analysis' || phase==='result' || (phase==='mastery' && active.historical))) {
      const reason = '未能读取平台逐题解析，保留原答案并等待复核';
      const row = batch?.points[point] || {name:active.name,questionIds:[]};
      const {resumeAfterAnalysis,...base} = run;
      const finished = {...base,active:phase==='mastery' ? resumeAfterAnalysis || null :
        {...newPoint(point),name:active.name,returning:true},note:reason,
        ...(phase!=='mastery' && resumeAfterAnalysis ? {resumeAfterAnalysis} : {}),
        analysisQueue:withoutHistoryRequest(run,point),
        ...(batch ? {batch:{...batch,points:{...batch.points,[point]:{...row,
          issue:{reason,questionIds:row.issue?.questionIds || []}}}}} : {})};
      if (active.intent) finished.previousResults = {...run.previousResults,[active.intent]:active};
      next = finished;
    } else if (action === 'auto-batch-returned' && phase === 'mastery' && active.returning && !active.intent) {
      if (active.selectionFailure) {
        const {returning,selectionFailure,...checkpoint} = active;
        next = active.selectionRetries >= 1 ? postpone(run,active,selectionFailure,msg.mastery) : {...run,
          active:{...checkpoint,scanned:{},total:null,verified:{},batchReady:false,selectionRetries:1,
            notes:[...(active.notes || []),selectionFailure]},note:selectionFailure};
      } else if (batch) {
        const {resumeAfterAnalysis,...base} = run;
        next = {...base,active:resumeAfterAnalysis || null};
      }
      else return null;
    } else if (action === 'auto-selection-failed' && phase === 'exam' && nativePoint(point) && !active.intent) {
      next = {...run,active:{...active,returning:true,selectionFailure:String(msg.reason).slice(0,500)}};
    } else if (action === 'auto-heatmap' && phase === 'mastery' && nativePoint(point) && msg.mastery===100) {
      if (batch?.stage==='scan' && !active.intent) next = {...run,active:null};
      else {
        verifiedCache = await cacheVerified(active);
        next = verifiedPoint(run,active,verifiedCache?.ids);
        if (verifiedCache) next.batch = await validateCorrected(batch,active,ctx.course);
      }
    } else if (action === 'auto-heatmap' && phase === 'mastery' && nativePoint(point) && (active.intent || msg.mastery===null) &&
        (!active.result || !validMastery(msg.mastery) || active.result.mastery===100 ||
          (active.result.mastery===null && active.result.correct===active.result.total))) {
      if (msg.mastery!==null && !validMastery(msg.mastery)) return null;
      if (!active.reconcileSince) next = {...run,active:{...active,reconcileSince:Date.now()}};
      else if (Date.now()-active.reconcileSince < 8000) return runView(run);
      else next = postpone(run,active,msg.mastery===null ? '热力图未显示明确掌握度，待核实' :
        '热力图显示 '+msg.mastery+'%，上次提交仍待核实',msg.mastery);
    } else if (action === 'auto-heatmap' && phase === 'mastery' && active.result) {
      if (!validMastery(msg.mastery)) return null;
      const {correct,total,mastery} = active.result;
      const resultAcceptable = mastery === 100 || (mastery === null && correct === total);
      if (batch && !resultAcceptable) {
        const logged = await Chat.catalog(batch,active);
        const failed = await correctionInfo(active);
        const known = Object.entries(failed.feedback).filter(([id,row])=>
          failed.answers[id] && !Bank.sameAnswers(failed.answers[id],row.expected));
        const allWrong = correct===0 && coverage(active) && Object.keys(failed.answers).length===total;
        const exact = allWrong || (known.length>0 && known.length===total-correct);
        const questionIds = allWrong ? Object.keys(failed.answers) : exact ? known.map(([id])=>id) : [];
        const queued = defer(logged.batch,point,'提交后仅答对 '+correct+'/'+total+'，未取得可确认的逐题反馈',questionIds,exact);
        queued.points[point].failed = failed;
        if (exact) {
          queued.answers[point] = Object.fromEntries(Object.entries(failed.answers).filter(([id])=>!questionIds.includes(id)));
          rejected = await read(local,rejectedKey) || {};
          for (const id of questionIds) {
            const entry = await Community.fingerprint(id,queued.questions[id],failed.answers[id]);
            if (!entry || rejected[id]?.some(row=>row.fingerprint===entry.answer)) continue;
            rejected[id] = [...(rejected[id] || []),{answers:failed.answers[id],fingerprint:entry.answer,at:Date.now()}];
          }
        }
        next = {...run,active:null,previousResults:{...run.previousResults,[active.intent]:active},
          batch:queued};
      } else return runView(run);
    } else if (action === 'auto-scan' && phase === 'exam' && !active.intent) {
      const {rows,total} = msg;
      if (!batch || !['scan','answer'].includes(batch.stage) || active.returning || !validId(msg.scanSession) ||
          (active.knowledge && active.knowledge!==msg.view.knowledge)) return null;
      const current = active.scanSession!==msg.scanSession ?
        {...active,total:null,scanned:{},verified:{},answers:{},batchReady:false,scanSession:msg.scanSession,retryFromAnalysis:false} : active;
      if (!Number.isInteger(total) || total < 1 || total > 50 || (current.total && current.total !== total) ||
          !Array.isArray(rows) || (rows.length !== 1 && rows.length !== total)) return null;
      const scanned = {...current.scanned};
      let changed = current!==active || current.total!==total || !current.knowledge;
      for (const {index,question} of rows) {
        const normalized = Bank.describe(question);
        const key = C.key(normalized);
        if (!Number.isInteger(index) || index < 1 || index > total || (scanned[index] && scanned[index].key !== key)) return null;
        if (!scanned[index]) {
          scanned[index] = {key,question:normalized};
          changed = true;
        }
      }
      if (!changed) return runView(run);
      next = {...run,active:{...current,scanned,total,knowledge:msg.view.knowledge}};
    } else if (action === 'auto-batch-prepare' && phase === 'exam' && batch && !active.intent && coverage(active)) {
      const {preLoginScan,...freshGroup} = active;
      const group = {...freshGroup,name:active.name || C.norm(msg.view.name) || point};
      const {batch:collected,entries} = await Chat.catalog(batch,group);
      if (batch.stage==='scan') {
        next = {...run,batch:collected,active:{...group,returning:true}};
      } else if (batch.stage==='answer') {
        const resolve = await lookup();
        const answers = {};
        const missing = new Set();
        await Promise.all(entries.map(async ([id,question])=>{
          const answer = await resolve(collected,point,id,question);
          if (answer) answers[C.key(question)] = answer;
          else missing.add(id);
        }));
        next = missing.size ? {...run,active:{...group,returning:true},batch:defer(collected,point,
          '题目新增、答案冲突或缺少匹配答案', [...missing].sort())} : {...run,batch:collected,active:{...group,answers,batchReady:true}};
      } else return null;
    } else if (action === 'auto-verify' && phase === 'exam' && !active.intent && coverage(active)) {
      if (!Array.isArray(msg.rows) || (msg.rows.length !== 1 && msg.rows.length !== active.total)) return null;
      const verified = {...active.verified};
      let changed = false;
      for (const [index,key] of msg.rows) {
        if (active.scanned[index]?.key !== key || !Object.hasOwn(active.answers,key)) return null;
        if (verified[index]!==key) {
          verified[index] = key;
          changed = true;
        }
      }
      if (!changed) return runView(run);
      next = {...run,active:{...active,verified}};
    } else if (action === 'auto-intent' && phase === 'exam') {
      if (batch?.stage!=='answer' || active.returning) return null;
      if (active.intent) return null;
      if (!coverage(active) || !ordered(active).every(({key},index)=>active.verified[index+1] === key && Object.hasOwn(active.answers,key))) return null;
      const knowledge=msg.view.knowledge;
      next = {...run,active:{...active,intent:crypto.randomUUID(),...(nativePoint(point) && validId(knowledge) ? {knowledge} : {})}};
      await write(local,ctx.key,next);
      return next.active.intent;
    } else {
      return null;
    }
    if (next.state==='running' && batchWaiting(next.batch) && !next.active) next.state = 'waiting';
    if (verifiedCache || rejected) await local.set({[ctx.key]:next,...(verifiedCache ? {[verifiedKey]:verifiedCache.cache} : {}),
      ...(rejected ? {[rejectedKey]:rejected} : {})});
    else await write(local,ctx.key,next);
    return runView(next);
  }
  return (msg,sender) => {
    if (msg.kind==='auto-login-detected') return loginDetected(sender);
    if (['auto-ui','auto-consent-set','auto-start','auto-batch-start','auto-pause','auto-stop','auto-export','auto-import','auto-contribute','auto-login-submit',
      'auto-mastery-scan','auto-review-queue'].includes(msg.kind)) {
      if (sender.url !== popupURL) throw Error('自动练习控制来源无效');
      return admin(msg,sender);
    }
    return runner(msg,sender);
  };
}
