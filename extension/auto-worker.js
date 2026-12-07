'use strict';

function createAutoWorker({chrome, C, Study, Bank, O, local, session, read, write, modelTask, cancelModel, localReady}) {
  const popupURL = chrome.runtime.getURL('popup.html');
  const prefsKey = 'auto-api-v2';
  const Chat = MSAChatBatch;
  const phases = ['mastery','exam','result','pending-result'];
  const validId = id => typeof id === 'string' && /^[a-zA-Z0-9][\w-]{0,127}$/.test(id);
  const nativePoint = id => /^native-[0-9a-f]{1,16}$/.test(id || '');
  const validMastery = value => typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 100;
  const fresh = () => ({state:'idle',revision:0,mode:'api',provider:'ollama',active:null,done:{},note:''});
  const newPoint = (id, attempt = 1, lastResult = null) => ({id, attempt, lastResult, groupId:crypto.randomUUID(),
    scanned:{}, total:null, answers:{}, verified:{}, intent:null, result:null});
  const coverage = active => active?.total > 0 && Object.keys(active.scanned).length === active.total;
  const ordered = active => Array.from({length:active.total},(_,index)=>active.scanned[index+1]);
  const prefs = async () => await read(local,prefsKey) || {};
  const activeBatch = run => run.mode === 'chat' ? run.batch : null;
  const batchWaiting = batch => ['ready','remaining'].includes(batch?.stage);
  const pending = run => Object.keys(run.recovery || {}).filter(id=>!run.recovery[id].resolvedAt);
  function runView(run) {
    const {batch,apiCheckpoint,chatCheckpoint,recovery,previousResults,...view} = run;
    const pendingPoints = pending(run);
    if (!activeBatch(run)) return {...view,pendingPoints};
    const points = Object.entries(batch.points);
    const issues = points.filter(([,point])=>point.issue);
    return {...view,pendingPoints,batch:{stage:batch.stage,round:batch.round,total:batch.total,scanned:points.length,
      excluded:(batch.stage==='scan' ? points : issues).map(([id])=>id),remaining:issues.length,
      exportPending:batch.exportPending}};
  }
  function verifiedPoint(run, checkpoint) {
    const rows = Object.values(checkpoint.scanned || {});
    const known = run.recovery?.[checkpoint.id];
    const at = new Date().toISOString();
    return {...run,active:run.active?.id===checkpoint.id ? null : run.active,
      ...(known ? {recovery:{...run.recovery,[checkpoint.id]:{...known,resolvedAt:at}}} : {}),
      done:{...run.done,[checkpoint.id]:{mastery:100,at,attempt:checkpoint.attempt,
        correct:checkpoint.result?.correct ?? null,total:checkpoint.result?.total ?? checkpoint.total ?? null,
        questions:rows.map(row=>row.key),sources:rows.map(row=>checkpoint.answers?.[row.key]?.source ?? null),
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
  async function permitted(endpoint) {
    return chrome.permissions?.contains({origins:[endpoint.permission]});
  }
  async function settings(msg) {
    await localReady;
    const previous = await prefs();
    if (msg.kind === 'auto-prefs-get') return {baseUrl:previous.baseUrl || '',model:previous.model || '',hasKey:Boolean(previous.apiKey)};
    const baseUrl = String(msg.baseUrl ?? '').trim();
    const endpoint = globalThis.MSAAnswerAPI.endpoint(baseUrl);
    const model = String(msg.model ?? '').trim();
    const apiKey = String(msg.apiKey ?? '').trim();
    if (!model || model.length > 200 || /[\r\n]/.test(model) || apiKey.length > 4096 || /[\s\r\n]/.test(apiKey)) {
      throw Error('请输入有效的模型名称和 API Key');
    }
    if (!await permitted(endpoint)) throw Error('尚未授予此 API 主机的访问权限');
    await write(local,prefsKey,{baseUrl,model,endpoint,
      apiKey:msg.clearKey === true ? '' : apiKey || (endpoint.url === previous.endpoint?.url ? previous.apiKey || '' : '')});
    return true;
  }
  async function exportBatch(ctx, run) {
    let note = run.note;
    try {
      await Chat.download(run.batch,ctx.course);
      note = run.batch.stage === 'remaining' ? '补充题目已导出，等待导入答案' : '全课程题目已导出，等待导入答案';
    } catch {
      note = '下载未能启动，请使用「导出全部题目」重试';
    }
    const next = {...run,note,batch:{...run.batch,exportPending:false}};
    await write(local,ctx.key,next);
    return runView(next);
  }
  function defer(batch, id, reason, questionIds, forgetAnswers = false) {
    const point = batch.points[id];
    const answers = {...batch.answers};
    if (forgetAnswers) delete answers[id];
    return {...batch,answers,points:{...batch.points,[id]:{...point,issue:{reason,questionIds}}}};
  }
  async function admin(msg, sender) {
    if (msg.kind === 'auto-prefs' || msg.kind === 'auto-prefs-get') return settings(msg);
    const tab = Number.isInteger(msg.tabId) ? await chrome.tabs.get(msg.tabId).catch(()=>null) : null;
    const ctx = context(tab?.url,tab?.id);
    if (!ctx) {
      if (msg.kind === 'auto-ui') return {ready:false};
      throw Error('请打开支持的自动练习页面');
    }
    const [run, lease] = await Promise.all([read(local,ctx.key).then(row=>row || fresh()),owner(ctx)]);
    const action = msg.kind;
    const probe = () => chrome.tabs.sendMessage(ctx.tabId,{kind:'auto-probe'},{frameId:0}).catch(()=>null);
    const wake = () => { chrome.tabs.sendMessage(ctx.tabId,{kind:'auto-wake'},{frameId:0}).catch(()=>{}); };
    const consented = () => msg.consent === true && msg.consentCourse === ctx.course;
    const batch = activeBatch(run);
    if (action === 'auto-ui') {
      const view = await probe();
      const ready = authorized(ctx,view) && !view.loading;
      return {ready,course:ctx.course,phase:view?.phase,blocked:view?.blocked,owned:lease===ctx.tabId,
        occupied:lease!==null && lease!==ctx.tabId,run:runView(run)};
    }
    if (lease !== null && lease !== ctx.tabId) throw Error('请在启动练习的标签页操作');
    if (action === 'auto-export' || action === 'auto-import') {
      if (!batchWaiting(batch)) throw Error('请先完成本轮扫描或答题');
      const view = await probe();
      if (!authorized(ctx,view) || view.phase !== 'mastery' || (lease !== ctx.tabId && !consented())) {
        throw Error('请在当前已授权课程的热力图操作，必要时重新勾选课程授权');
      }
      if (action === 'auto-export') return Chat.exchange(batch,ctx.course);
      const imported = Chat.importAnswers(batch,ctx.course,msg.raw);
      const next = {...run,batch:imported,state:'running',revision:run.revision+1,note:''};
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
      const forceBatch = action === 'auto-batch-start';
      if (forceBatch || (!batch && run.mode==='chat' && !run.active?.intent) ||
          (['idle','stopped','complete'].includes(run.state) && !batch && msg.mode==='chat')) {
        if (run.active?.intent) throw Error('请先返回并核实上次提交结果');
        if (run.mode==='api' && run.state==='running') throw Error('请先暂停当前 API 任务');
        if (!batch && view.phase!=='mastery' && !(run.mode==='chat' && run.active?.id===view.point)) {
          throw Error('请从掌握度热力图开始全课程扫描');
        }
        if (batch?.stage==='done') throw Error('当前批次已经完成');
        const home = view.phase==='mastery' ? tab.url : run.home;
        const active = batch ? run.active : (run.chatCheckpoint || (run.mode==='chat' && run.active ?
          {...run.active,name:view.name || run.active.name,answers:{},verified:{}} : null));
        const next = {...run,mode:'chat',home,active,batch:run.batch || Chat.create(),
          apiCheckpoint:run.mode==='api' ? run.active : run.apiCheckpoint,chatCheckpoint:null,
          state:batchWaiting(run.batch) ? 'waiting' : 'running',revision:run.revision+1,note:''};
        await write(local,ctx.key,next);
        await write(session,ctx.ownerKey,ctx.tabId);
        wake();
        return runView(next);
      }
      if (batch && run.state==='stopped' && msg.mode==='api' && (view.phase!=='mastery' || run.active?.intent)) {
        throw Error('在热力图上切换模式，先核实待确认的提交');
      }
      if (run.state === 'complete') throw Error('当前练习已完成');
      if (run.state === 'running' && lease === ctx.tabId) return runView(run);
      if (run.state === 'idle' && view.phase !== 'mastery') throw Error('请从掌握度热力图开始');
      const previous = run;
      const configuring = previous.state === 'idle' || (previous.state === 'stopped' && !previous.active?.intent);
      const mode = configuring ? (msg.mode === 'chat' ? 'chat' : 'api') : previous.mode;
      const provider = configuring ? (msg.provider === 'compatible' ? 'compatible' : 'ollama') : previous.provider;
      const configured = mode === 'api' && provider === 'compatible' ? await prefs() : {};
      if (mode === 'api' && provider === 'compatible' && (!configured.endpoint || !await permitted(configured.endpoint))) {
        throw Error('请先保存兼容 API 设置并授予主机访问');
      }
      if (mode==='api' && !configuring && previous.apiTarget && previous.apiTarget !== configured.endpoint?.url) throw Error('恢复需使用原 API 地址');
      const changing = configuring && previous.active && (previous.mode !== mode || previous.provider !== provider || previous.apiTarget !== (configured.endpoint?.url || null));
      let active = batch && mode==='api' ? previous.apiCheckpoint || null : changing ?
        {...previous.active,groupId:crypto.randomUUID(),answers:{},verified:{}} : previous.active;
      if (nativePoint(active?.id) && previous.state==='paused' && previous.note) {
        active = {...active,notes:[...(active.notes || []),previous.note]};
      }
      const home = view.phase==='mastery' && new URL(tab.url).pathname==='/study/mastery' ? tab.url : previous.home;
      const next = {...previous,active,home,mode,provider,apiTarget:configured.endpoint?.url || null,
        ...(batch && mode==='api' ? {chatCheckpoint:previous.active,apiCheckpoint:null} : {}),
        state:previous.state === 'waiting' || (mode==='chat' && batchWaiting(batch)) ? 'waiting' : 'running',revision:run.revision+1,note:''};
      await write(local,ctx.key,next);
      await write(session,ctx.ownerKey,ctx.tabId);
      wake();
      return runView(next);
    }
    if (!['auto-pause','auto-stop'].includes(action)) throw Error('未知自动练习操作');
    if (run.state === 'idle' || run.state === 'complete') return run;
    const next = {...run,state:action==='auto-pause'?'paused':'stopped',revision:run.revision+1};
    await write(local,ctx.key,next);
    cancelModel(ctx.tabId);
    await session.remove(ctx.ownerKey);
    return runView(next);
  }

  async function solve(ctx, run, msg) {
    const row = run.active.scanned[msg.index];
    if (run.mode !== 'api' || !coverage(run.active) || !row || row.key !== msg.key) return null;
    const {question,key} = row;
    const bank = await read(local,'bank') || {};
    const saved = C.valid(question,bank[key]?.answers);
    if (saved && run.active.attempt === 1) return {answers:saved,source:'bank'};
    const valid = async () => {
      const tab = await chrome.tabs.get(ctx.tabId).catch(()=>null);
      return context(tab?.url,ctx.tabId)?.key === ctx.key && checkpoint(await read(local,ctx.key) || fresh(),msg) && await owner(ctx) === ctx.tabId;
    };
    const raw = {...await read(local,'settings'),think:false};
    let compatible;
    if (run.provider === 'compatible') {
      await localReady;
      const configured = await prefs();
      if (!configured.endpoint || configured.endpoint.url !== run.apiTarget || !await permitted(configured.endpoint)) {
        return {error:'兼容 API 地址或授权已变化'};
      }
      raw.model = configured.model;
      compatible = {...configured.endpoint,apiKey:configured.apiKey};
    }
    const result = await modelTask(cancel=>O.answer(raw,question,{cancel,valid,compatible}),ctx.tabId);
    if (!await valid()) return null;
    return result.error ? {error:result.error} : {answers:result.answers,source:compatible?'compatible':'model'};
  }

  async function runner(msg,sender) {
    const tabUrl = sender.tab?.url;
    // The sender document URL may still be the initial heatmap URL after a same-course SPA navigation.
    if (sender.frameId!==0 || msg.href!==tabUrl || Study.courseId(sender.url)!==Study.courseId(tabUrl)) return null;
    const ctx = context(tabUrl,sender.tab?.id);
    if (!ctx || (msg.kind !== 'auto-scope-lost' && !authorized(ctx,msg.view))) return null;
    const run = await read(local,ctx.key) || fresh();
    const action = msg.kind;
    const lease = await owner(ctx);
    if (action === 'auto-scope-lost') {
      if (lease === ctx.tabId && ['running','waiting'].includes(run.state)) {
        const note = msg.reason ? String(msg.reason).slice(0,500) : '当前页未能识别为获准练习，已暂停';
        await write(local,ctx.key,{...run,state:'paused',revision:run.revision+1,note});
        cancelModel(ctx.tabId);
      }
      return null;
    }
    if (action === 'auto-state') {
      return lease === ctx.tabId ? runView(run) : null;
    }
    const batch = activeBatch(run);
    if (action==='auto-batch-download' && lease===ctx.tabId && run.state==='waiting' && msg.view.phase==='mastery' &&
        batchWaiting(batch) && batch.exportPending) return exportBatch(ctx,run);
    if (lease !== ctx.tabId || !checkpoint(run,msg)) return null;
    if (action === 'auto-can') return msg.view.phase!=='pending-result' ||
      Boolean(run.active?.intent && run.active.id===msg.view.point);
    const phase = msg.view.phase;
    const point = phase === 'mastery' ? msg.id : msg.view.point;
    const active = run.active;
    let next;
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
        const count = Object.keys(batch.points).length;
        const stage = batch.stage==='scan' && count ? 'ready' :
          batch.stage==='answer' && Object.values(batch.points).some(row=>row.issue) ? 'remaining' : outstanding ? batch.stage : 'done';
        const exportPending = batchWaiting({stage});
        next.batch = {...batch,stage,total:ids.length,round:batch.round+(stage==='remaining' ? 1 : 0),exportPending};
        if (exportPending) next.state = 'waiting';
      }
    } else if (action === 'auto-heatmap' && phase === 'mastery' && nativePoint(point) && pending(run).includes(point) && msg.mastery===100) {
      next = verifiedPoint(run,run.recovery[point].checkpoint);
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
      next = batch?.stage==='scan' ? {...run,active:null} : verifiedPoint(run,active);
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
      if (msg.mastery === 100 && resultAcceptable) {
        next = {...run,active:null,done:{...run.done,[point]:{correct,total,mastery:msg.mastery,attempt:active.attempt,
          questions:ordered(active).map(row=>row.key),sources:ordered(active).map(row=>active.answers[row.key].source),
          at:new Date().toISOString()}}};
      } else if (batch && !resultAcceptable) {
        const logged = await Chat.catalog(batch,active);
        next = {...run,active:null,previousResults:{...run.previousResults,[active.intent]:active},
          batch:defer(logged.batch,point,'提交后仅答对 '+correct+'/'+total+'，未核验 100% 掌握度',
          logged.batch.points[point].questionIds,true)};
      } else if (resultAcceptable || msg.mastery === 100) {
        return runView(run);
      } else if (active.attempt === 1) {
        next = {...run,active:newPoint(point,2,active.result),note:''};
      } else if (nativePoint(point)) {
        next = postpone(run,active,'两次练习后仍未达到 100%（'+msg.mastery+'%）',msg.mastery);
      } else {
        next = {...run,state:'paused',revision:run.revision+1,note:point+' 在 2 次练习后仍未达到 100%（'+msg.mastery+'%）'};
      }
    } else if (action === 'auto-scan' && phase === 'exam' && !active.intent) {
      const {rows,total} = msg;
      if (batch && (!['scan','answer'].includes(batch.stage) || active.returning || !validId(msg.scanSession))) return null;
      const current = batch && active.scanSession!==msg.scanSession ?
        {...active,total:null,scanned:{},verified:{},answers:{},batchReady:false,scanSession:msg.scanSession} : active;
      if (!Number.isInteger(total) || total < 1 || total > 50 || (current.total && current.total !== total) ||
          !Array.isArray(rows) || (rows.length !== 1 && rows.length !== total)) return null;
      const scanned = {...current.scanned};
      for (const {index,question} of rows) {
        const normalized = Bank.describe(question);
        const key = C.key(normalized);
        if (!Number.isInteger(index) || index < 1 || index > total || (scanned[index] && scanned[index].key !== key) ||
            (!batch && Object.entries(scanned).some(([other,row])=>Number(other)!==index && row.key===key))) return null;
        scanned[index] = {key,question:normalized};
      }
      next = {...run,active:{...current,scanned,total}};
    } else if (action === 'auto-batch-prepare' && phase === 'exam' && batch && !active.intent && coverage(active)) {
      const group = {...active,name:active.name || C.norm(msg.view.name) || point};
      const {batch:collected,entries} = await Chat.catalog(batch,group);
      if (batch.stage==='scan') {
        next = {...run,batch:collected,active:{...group,returning:true}};
      } else if (batch.stage==='answer') {
        const imported = batch.answers[point] || {};
        const answers = {};
        const missing = new Set();
        for (const [id,question] of entries) {
          const values = C.valid(question,imported[id]);
          if (values) answers[C.key(question)] = {answers:values,source:'chat'};
          else missing.add(id);
        }
        next = missing.size ? {...run,active:{...group,returning:true},batch:defer(collected,point,
          '题目新增或变化，或没有匹配的导入答案', [...missing])} : {...run,batch:collected,active:{...group,answers,batchReady:true}};
      } else return null;
    } else if (action === 'auto-solve' && phase === 'exam' && !active.intent) {
      return solve(ctx,run,msg);
    } else if (action === 'auto-answer' && phase === 'exam' && !active.intent && coverage(active) && run.mode === 'api') {
      const row = active.scanned[msg.index];
      if (!row || !['bank','model','compatible'].includes(msg.source)) return null;
      const [key,answers] = Bank.checked(row.question,msg.answers);
      next = {...run,active:{...active,answers:{...active.answers,[key]:{answers,source:msg.source}}}};
    } else if (action === 'auto-verify' && phase === 'exam' && !active.intent && coverage(active)) {
      if (!Array.isArray(msg.rows) || (msg.rows.length !== 1 && msg.rows.length !== active.total)) return null;
      const verified = {...active.verified};
      for (const [index,key] of msg.rows) {
        if (active.scanned[index]?.key !== key || !Object.hasOwn(active.answers,key)) return null;
        verified[index] = key;
      }
      next = {...run,active:{...active,verified}};
    } else if (action === 'auto-intent' && phase === 'exam') {
      if (batch && (batch.stage!=='answer' || active.returning)) return null;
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
    await write(local,ctx.key,next);
    return runView(next);
  }
  return (msg,sender) => {
    if (['auto-ui','auto-start','auto-batch-start','auto-pause','auto-stop','auto-export','auto-import','auto-prefs','auto-prefs-get'].includes(msg.kind)) {
      if (sender.url !== popupURL) throw Error('自动练习控制来源无效');
      return admin(msg,sender);
    }
    return runner(msg,sender);
  };
}
