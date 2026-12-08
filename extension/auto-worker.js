'use strict';

function createAutoWorker({chrome, C, Study, Bank, Community, local, session, read, write, community}) {
  const popupURL = chrome.runtime.getURL('popup.html');
  const verifiedKey = 'verified-fingerprints-v1';
  const Chat = MSAChatBatch;
  const phases = ['mastery','exam','result','pending-result'];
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
    const {batch,recovery,previousResults,legacyCheckpoints,...view} = run;
    const pendingPoints = pending(run);
    const canContribute = !run.active && Object.values(run.done).some(row=>row.contributionIds?.length);
    if (!batch) return {...view,pendingPoints,canContribute};
    const points = Object.entries(batch.points);
    const issues = points.filter(([,point])=>point.issue);
    return {...view,pendingPoints,canContribute,batch:{stage:batch.stage,round:batch.round,total:batch.total,scanned:points.length,
      excluded:(batch.stage==='scan' ? points : issues).map(([id])=>id),remaining:issues.length,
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
    const [rows,shared] = await Promise.all([local.get(['bank',verifiedKey]),community()]);
    return Chat.sources(rows.bank || {},rows[verifiedKey] || {},shared.entries);
  }

  async function cacheVerified(checkpoint) {
    const result = checkpoint.result;
    if (!result || result.correct !== result.total || result.total !== checkpoint.total || !coverage(checkpoint)) return null;
    const rows = ordered(checkpoint);
    if (rows.some(({key},index)=>checkpoint.verified?.[index+1] !== key || !checkpoint.answers?.[key])) return null;
    const cache = await read(local,verifiedKey) || {};
    const ids = new Set();
    for (const {key,question} of rows) {
      const id = await Community.questionId(question);
      const entry = await Community.fingerprint(id,question,checkpoint.answers[key].answers);
      if (!entry) continue;
      if (Object.hasOwn(cache,id) && cache[id]?.answer !== entry.answer) cache[id] = null;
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
    return {...run,active:run.active?.id===checkpoint.id ? null : run.active,
      ...(known ? {recovery:{...run.recovery,[checkpoint.id]:{...known,resolvedAt:at}}} : {}),
      done:{...run.done,[checkpoint.id]:{mastery:100,at,attempt:checkpoint.attempt,
        correct:checkpoint.result?.correct ?? null,total:checkpoint.result?.total ?? checkpoint.total ?? null,
        questions:rows.map(row=>row.key),sources:rows.map(row=>checkpoint.answers?.[row.key]?.source ?? null),
        ...(ids?.length ? {contributionIds:ids} : {}),
        verifiedBy:'heatmap',...(checkpoint.intent ? {intent:checkpoint.intent} : {}),
        ...(checkpoint.result ? {result:checkpoint.result} : {}),...(checkpoint.notes ? {notes:checkpoint.notes} : {})}}};
  }
  function postpone(run, checkpoint, reason, mastery) {
    const previous = run.recovery?.[checkpoint.id];
    return {...run,active:null,note:(checkpoint.name || checkpoint.id)+' · '+reason,
      recovery:{...run.recovery,[checkpoint.id]:{checkpoint,reason,mastery,at:new Date().toISOString(),
        ...(previous ? {previous} : {})}}};
  }

  function context(url, tabId) {
    if (!Number.isInteger(tabId) || tabId < 0) return null;
    const course = Study.courseId(url);
    if (!course) return null;
    const key = 'auto-v2:course:' + course;
    return {course,key,ownerKey:'owner:'+key,tabId};
  }
  function authorized(ctx, view) {
    return view?.course === ctx.course && view.allowed === true && phases.includes(view.phase);
  }
  async function owner(ctx) {
    const id = await read(session,ctx.ownerKey);
    if (id === ctx.tabId) return id;
    if (!Number.isInteger(id)) return null;
    const tab = await chrome.tabs.get(id).catch(() => null);
    return context(tab?.url,id)?.key === ctx.key ? id : null;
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
      await Chat.download(run.batch);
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
  async function admin(msg, sender) {
    const tab = Number.isInteger(msg.tabId) ? await chrome.tabs.get(msg.tabId).catch(()=>null) : null;
    const ctx = context(tab?.url,tab?.id);
    if (!ctx) {
      if (msg.kind === 'auto-ui') return {ready:false};
      throw Error('请打开支持的自动练习页面');
    }
    const [run, lease] = await Promise.all([courseRun(ctx),owner(ctx)]);
    const action = msg.kind;
    const probe = () => chrome.tabs.sendMessage(ctx.tabId,{kind:'auto-probe'},{frameId:0}).catch(()=>null);
    const wake = () => { chrome.tabs.sendMessage(ctx.tabId,{kind:'auto-wake'},{frameId:0}).catch(()=>{}); };
    const consented = () => msg.consent === true && msg.consentCourse === ctx.course;
    const batch = run.batch;
    if (action === 'auto-ui') {
      const view = await probe();
      const ready = authorized(ctx,view) && !view.loading;
      return {ready,course:ctx.course,phase:view?.phase,blocked:view?.blocked,owned:lease===ctx.tabId,
        occupied:lease!==null && lease!==ctx.tabId,run:runView(run)};
    }
    if (lease !== null && lease !== ctx.tabId) throw Error('请在启动练习的标签页操作');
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
      if (action === 'auto-export') {
        const measured = batch.stage === 'ready' ? await Chat.summarize(batch,await lookup()) : batch;
        return Chat.exchange(measured);
      }
      const imported = await Chat.summarize(Chat.importAnswers(batch,ctx.course,msg.raw),await lookup());
      const updated = imported.stage==='remaining' ? Chat.reconcileRemaining(imported) : imported;
      const waiting = batchWaiting(updated);
      const next = {...run,batch:updated,state:waiting?'waiting':'running',revision:run.revision+1,
        note:waiting?'已保存本次导入的答案，等待本轮剩余答案':''};
      await write(local,ctx.key,next);
      await write(session,ctx.ownerKey,ctx.tabId);
      wake();
      return runView(next);
    }
    if (action === 'auto-start' || action === 'auto-batch-start') {
      const view = await probe();
      if (!consented() || !authorized(ctx,view) || view.loading) {
        throw Error(view?.blocked || '该页面未同时确认非计分及允许自动化');
      }
      let nextBatch = batch;
      if (action === 'auto-batch-start' || !batch) {
        if (view.phase!=='mastery' || run.active?.intent) throw Error('请从掌握度热力图开始扫描');
        if (batch && batch.stage!=='done') throw Error('已有未结束的批次，请使用开始或继续');
        nextBatch = Chat.create();
      } else if (batch.stage === 'done' || run.state === 'complete') {
        throw Error('当前练习已完成，可重新扫描');
      } else if (batchWaiting(batch) && !run.active?.intent) {
        if (view.phase !== 'mastery') throw Error('请返回热力图接续本批次');
        nextBatch = await refreshWaiting(batch);
      }
      let active = run.active;
      if (nativePoint(active?.id) && run.state==='paused' && run.note) {
        active = {...active,notes:[...(active.notes || []),run.note]};
      }
      const home = view.phase==='mastery' && new URL(tab.url).pathname==='/study/mastery' ? tab.url : run.home;
      const state = batchWaiting(nextBatch) && !active?.intent ? 'waiting' : 'running';
      const next = {...run,active,home,batch:nextBatch,state,
        revision:run.revision+1,note:batchWaiting(nextBatch)?run.note:''};
      await write(local,ctx.key,next);
      await write(session,ctx.ownerKey,ctx.tabId);
      wake();
      return runView(next);
    }
    if (!['auto-pause','auto-stop'].includes(action)) throw Error('未知自动练习操作');
    if (run.state === 'idle' || run.state === 'complete') return run;
    const next = {...run,state:action==='auto-pause'?'paused':'stopped',revision:run.revision+1};
    await write(local,ctx.key,next);
    await session.remove(ctx.ownerKey);
    return runView(next);
  }

  async function runner(msg,sender) {
    const tabUrl = sender.tab?.url;
    // The sender document URL may still be the initial heatmap URL after a same-course SPA navigation.
    if (sender.frameId!==0 || msg.href!==tabUrl || Study.courseId(sender.url)!==Study.courseId(tabUrl)) return null;
    const ctx = context(tabUrl,sender.tab?.id);
    if (!ctx || (msg.kind !== 'auto-scope-lost' && !authorized(ctx,msg.view))) return null;
    if (msg.view && msg.view.phase!=='mastery' && Study.knowledgeId(tabUrl)!==msg.view.knowledge) return null;
    const run = await courseRun(ctx);
    const action = msg.kind;
    const lease = await owner(ctx);
    if (action === 'auto-scope-lost') {
      if (lease === ctx.tabId && ['running','waiting'].includes(run.state)) {
        const note = msg.reason ? String(msg.reason).slice(0,500) : '当前页未能识别为获准练习，已暂停';
        await write(local,ctx.key,{...run,state:'paused',revision:run.revision+1,note});
      }
      return null;
    }
    if (action === 'auto-state') {
      return lease === ctx.tabId ? runView(run) : null;
    }
    const batch = run.batch;
    if (action==='auto-batch-download' && lease===ctx.tabId && run.state==='waiting' && msg.view.phase==='mastery' &&
        batchWaiting(batch) && batch.exportPending) return exportBatch(ctx,run);
    if (lease !== ctx.tabId || !checkpoint(run,msg)) return null;
    if (action === 'auto-can') return msg.view.phase!=='pending-result' ||
      Boolean(run.active?.intent && run.active.id===msg.view.point);
    const phase = msg.view.phase;
    const point = phase === 'mastery' ? msg.id : msg.view.point;
    const active = run.active;
    let next;
    let verifiedCache;
    if (action === 'auto-fail') {
      next = {...run,state:'paused',revision:run.revision+1,note:String(msg.reason).slice(0,500)};
    } else if (action === 'auto-claim' && phase === 'mastery') {
      if (!nativePoint(point) || !validMastery(msg.mastery) || msg.mastery === 100 || pending(run).includes(point) ||
          (active && (active.id !== point || active.intent))) return null;
      if (active) return runView(run);
      if (batch && (!['scan','answer'].includes(batch.stage) || !C.norm(msg.name) || C.norm(msg.name).length > 300 ||
          (batch.stage==='scan' && Object.hasOwn(batch.points,point)) || batch.points[point]?.issue)) return null;
      const done = {...run.done};
      if (batch?.stage !== 'scan') delete done[point];
      next = {...run,active:{...newPoint(point),...((batch || nativePoint(point)) ? {name:C.norm(msg.name)} : {})},done};
      if (Number.isInteger(msg.courseTotal) && msg.courseTotal>0 && msg.courseTotal<=2000) {
        next.courseTotal = msg.courseTotal;
        if (batch) next.batch = {...batch,total:msg.courseTotal};
      }
    } else if (action === 'auto-finish' && phase === 'mastery' && !active) {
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
        const exportPending = batchWaiting({stage});
        next.batch = {...measured,stage,total:ids.length,round:batch.round+(stage==='remaining' ? 1 : 0),exportPending};
        if (exportPending) next.state = 'waiting';
      }
    } else if (action === 'auto-heatmap' && phase === 'mastery' && nativePoint(point) && pending(run).includes(point) && msg.mastery===100) {
      const recovered = run.recovery[point].checkpoint;
      verifiedCache = await cacheVerified(recovered);
      next = verifiedPoint(run,recovered,verifiedCache?.ids);
    } else if (action === 'auto-result' && phase === 'result') {
      const pendingCheckpoint = !active && nativePoint(point) && pending(run).includes(point) ? run.recovery[point] : null;
      const target = active?.id===point ? active : pendingCheckpoint?.checkpoint;
      if (!target?.intent || (target.knowledge && target.knowledge!==msg.view.knowledge)) return null;
      if (target.result && !pendingCheckpoint) return runView(run);
      const {correct,total,mastery} = msg;
      const nativeResult = nativePoint(point) && mastery === null;
      if (!Number.isInteger(correct) || correct < 0 || correct > total || total !== target.total || (!validMastery(mastery) && !nativeResult)) return null;
      const saved = {...target,result:{correct,total,mastery,at:Date.now()}};
      next = {...run,active:saved,...(pendingCheckpoint ? {recovery:{...run.recovery,
        [point]:{...pendingCheckpoint,checkpoint:saved,resolvedAt:new Date().toISOString()}}} : {})};
    } else if (!active || active.id !== point) {
      return null;
    } else if (action === 'auto-batch-returned' && phase === 'mastery' && active.returning && !active.intent) {
      if (active.selectionFailure) {
        const {returning,selectionFailure,...checkpoint} = active;
        next = active.selectionRetries >= 1 ? postpone(run,active,selectionFailure,msg.mastery) : {...run,
          active:{...checkpoint,scanned:{},total:null,verified:{},batchReady:false,selectionRetries:1,
            notes:[...(active.notes || []),selectionFailure]},note:selectionFailure};
      } else if (batch) next = {...run,active:null};
      else return null;
    } else if (action === 'auto-selection-failed' && phase === 'exam' && nativePoint(point) && !active.intent) {
      next = {...run,active:{...active,returning:true,selectionFailure:String(msg.reason).slice(0,500)}};
    } else if (action === 'auto-heatmap' && phase === 'mastery' && nativePoint(point) && msg.mastery===100) {
      if (batch?.stage==='scan' && !active.intent) next = {...run,active:null};
      else {
        verifiedCache = await cacheVerified(active);
        next = verifiedPoint(run,active,verifiedCache?.ids);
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
        next = {...run,active:null,previousResults:{...run.previousResults,[active.intent]:active},
          batch:defer(logged.batch,point,'提交后仅答对 '+correct+'/'+total+'，未核验 100% 掌握度',
          logged.batch.points[point].questionIds,true)};
      } else return runView(run);
    } else if (action === 'auto-scan' && phase === 'exam' && !active.intent) {
      const {rows,total} = msg;
      if (!batch || !['scan','answer'].includes(batch.stage) || active.returning || !validId(msg.scanSession) ||
          (active.knowledge && active.knowledge!==msg.view.knowledge)) return null;
      const current = active.scanSession!==msg.scanSession ?
        {...active,total:null,scanned:{},verified:{},answers:{},batchReady:false,scanSession:msg.scanSession} : active;
      if (!Number.isInteger(total) || total < 1 || total > 50 || (current.total && current.total !== total) ||
          !Array.isArray(rows) || (rows.length !== 1 && rows.length !== total)) return null;
      const scanned = {...current.scanned};
      for (const {index,question} of rows) {
        const normalized = Bank.describe(question);
        const key = C.key(normalized);
        if (!Number.isInteger(index) || index < 1 || index > total || (scanned[index] && scanned[index].key !== key)) return null;
        scanned[index] = {key,question:normalized};
      }
      next = {...run,active:{...current,scanned,total,knowledge:msg.view.knowledge}};
    } else if (action === 'auto-batch-prepare' && phase === 'exam' && batch && !active.intent && coverage(active)) {
      const group = {...active,name:active.name || C.norm(msg.view.name) || point};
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
      for (const [index,key] of msg.rows) {
        if (active.scanned[index]?.key !== key || !Object.hasOwn(active.answers,key)) return null;
        verified[index] = key;
      }
      next = {...run,active:{...active,verified}};
    } else if (action === 'auto-intent' && phase === 'exam') {
      if (batch?.stage!=='answer' || active.returning) return null;
      if (active.intent) return null;
      if (!coverage(active) || !ordered(active).every(({key},index)=>active.verified[index+1] === key && Object.hasOwn(active.answers,key))) return null;
      const knowledge=msg.view.knowledge;
      next = {...run,active:{...active,intent:crypto.randomUUID(),...(nativePoint(point) && validId(knowledge) ? {knowledge} : {})}};
      await write(local,ctx.key,next);
      return next.active.intent;
    } else if (action === 'auto-cancel-intent' && phase === 'exam' && nativePoint(point) && active.intent===msg.intent && !active.result) {
      next = {...run,active:{...active,intent:null}};
    } else {
      return null;
    }
    if (next.state==='running' && batchWaiting(next.batch) && !next.active) next.state = 'waiting';
    if (verifiedCache) await local.set({[ctx.key]:next,[verifiedKey]:verifiedCache.cache});
    else await write(local,ctx.key,next);
    return runView(next);
  }
  return (msg,sender) => {
    if (['auto-ui','auto-start','auto-batch-start','auto-pause','auto-stop','auto-export','auto-import','auto-contribute'].includes(msg.kind)) {
      if (sender.url !== popupURL) throw Error('自动练习控制来源无效');
      return admin(msg,sender);
    }
    return runner(msg,sender);
  };
}
