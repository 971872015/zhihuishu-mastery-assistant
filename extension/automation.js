/* Runs authorized practice in the course tab. */
(() => {
'use strict';
const C = globalThis.MSA;
const Study = globalThis.MSAStudy;
const Auth = globalThis.MSAAuthRecovery;
const Native = globalThis.MSANativeCourse;
const idPattern = /^[a-zA-Z0-9][\w-]{0,127}$/;

function visible(element) {
  return Boolean(element?.isConnected && element.getClientRects().length &&
    !element.closest('[hidden],[inert],[aria-hidden="true"]') && getComputedStyle(element).visibility === 'visible');
}
function actionable(element) {
  return visible(element) && !element.matches(':disabled,[aria-disabled="true"]');
}
function inspect() {
  const course = Study.courseId(location.href);
  return course && window===window.top ? Native.inspect(course) : null;
}

function questions(surface, batch = false) {
  const {fields,total,page} = Native.form(surface.root);
  if (!fields.length || !Number.isInteger(total) || total < 1 || total > 50 ||
      (fields.length !== total && fields.length !== 1)) throw Error('答题表单未完整显示');
  const result = fields.map((field, index) => {
    const [question, extra] = C.parse(field.innerText);
    if (!question || extra || !Number.isInteger(question.index) || question.index < 1 || question.index > total ||
        (fields.length === total && question.index !== index+1) || (page && question.index !== page) ||
        !['single','multi','judge'].includes(question.type)) {
      throw Error('无法唯一识别第 ' + (index+1) + ' 题');
    }
    const type = question.type === 'multi' ? 'checkbox' : 'radio';
    const inputs = [...field.querySelectorAll('input[type=radio],input[type=checkbox]')].filter(actionable);
    const options = question.options.map(option => {
      const matches = inputs.filter(input => input.type === type && [...input.labels].some(label => {
        const text = C.norm(label.innerText);
        if (!visible(label)) return false;
        return question.type === 'judge' ? text === option.text :
          text.match(/^([A-H])[.、]\s*(.*)$/)?.slice(1).every((part,i)=>part === [option.key,option.text][i]);
      }));
      if (matches.length !== 1) throw Error('选项控件无法唯一匹配');
      return {input:matches[0], press:matches[0].closest('label'), text:option.text};
    });
    if (inputs.length !== options.length || new Set(options.map(option=>option.input)).size !== inputs.length) {
      throw Error('题目存在多余或重复的选项控件');
    }
    return {question, key:C.key(question), options, field};
  });
  if (!batch && new Set(result.map(row=>row.key)).size !== fields.length) throw Error('同组存在不可区分的重复题');
  return {rows:result,total,paged:fields.length!==total};
}

const validScore = ({correct,total}, expected) => Number.isInteger(total) && total>0 && total===expected &&
  Number.isInteger(correct) && correct>=0 && correct<=total;
function validMasteryCards({list,total}) {
  const ids = list.map(card=>card.id);
  return ids.length>0 && ids.length<=2000 && ids.length===total && new Set(ids).size===ids.length && ids.every(id=>idPattern.test(id));
}

function reached(surface, target) {
  const {course,phase,point} = surface.view;
  if (course !== target.course || phase !== target.phase || point !== target.point ||
      (target.knowledge && surface.view.knowledge !== target.knowledge)) return false;
  // A question panel or its answer card can update before the rest of the view.
  try {
    if (phase === 'exam') {
      const {rows,total,paged} = questions(surface,target.batch);
      if (!target.question) return true;
      const {index,fromKey,key} = target.question;
      const [row] = rows;
      return paged && total === target.total && row.question.index === index && (target.batch || row.key !== fromKey) && (!key || row.key === key);
    }
    if (phase === 'result') {
      const score = Native.result(surface.root);
      return validScore(score,target.total ?? score.total);
    }
    if (phase==='analysis') return !surface.view.loading && Boolean(Native.analysisSnapshot(surface.root)?.total);
    if (phase==='mastery') return !surface.view.loading && validMasteryCards(Native.cards(surface.root));
    return true;
  } catch {
    return false;
  }
}

async function call(kind, view, fields = {}) {
  const response = await chrome.runtime.sendMessage({kind:'auto-' + kind,view,href:location.href,...fields});
  if (!response || response.error) throw Error(response?.error || '后台暂不可用');
  return response.value;
}

function mount() {
  // A hidden course tab can have its DOM timers batched by Chromium.
  const sleep = ms=>document.hidden ?
    chrome.runtime.sendMessage({kind:'operation-timer',ms}).then(reply=>{
      if (!reply?.value) throw Error(reply?.error || '后台计时暂不可用');
    }) : new Promise(resolve=>setTimeout(resolve,ms));
  const pacer = globalThis.MSAScheduler.create({sleep});
  let speedRevision = -1;
  let pacingCourse;
  let scanSession;
  let examScope;
  let verifiedText = new Map();
  let busy = false;
  let queued = false;
  let nextPoll = 0;
  let navigation;
  let resultWait;
  let masteryLoadingSince;
  let examLoadingSince;
  let missingMasterySince;
  let scopeMissingSince;
  let scopeReported = false;
  let loginResultSince;
  let analysisCapture;
  let pollPending = false;
  function schedulePoll() {
    if (pollPending) return;
    pollPending = true;
    // The worker timer is independent of the course tab's throttled and suspended timers.
    const wait = chrome.runtime.sendMessage({kind:'operation-timer',ms:1000});
    Promise.resolve(wait).catch(()=>null).finally(()=>{
      pollPending = false;
      void tick();
    });
  }
  function configureSpeed(speed) {
    if (speed?.revision >= speedRevision) {
      speedRevision = speed.revision;
      pacer.configure(speed.rate);
    }
  }
  const current = surface => {
    if (surface.epoch!==pacer.epoch()) return false;
    const now = inspect();
    return now?.root === surface.root && now.view.allowed && now.view.course === surface.view.course &&
      now.view.phase === surface.view.phase && now.view.point === surface.view.point && now.view.knowledge === surface.view.knowledge;
  };
  async function can(surface, run) {
    return current(surface) && await call('can', surface.view, {revision:run.revision}) && current(surface);
  }
  async function paced(action,surface,run) {
    return await pacer.wait(action,()=>current(surface)) && await can(surface,run);
  }
  function expectNavigation(surface, run, target) {
    const at = Date.now();
    navigation = {...target,course:surface.view.course,revision:run.revision,until:at+10000,slowAfter:at+1500};
  }
  async function navigate(find, surface, run, target, stillExpected = () => true, waitForControl = true) {
    if (!current(surface) || !stillExpected()) return false;
    if (waitForControl && !await settle(surface,()=>!stillExpected() || actionable(find()))) {
      if (!current(surface) || !stillExpected()) return false;
      throw Error('等待页面控件就绪失败（'+target.note+'）');
    }
    if (!stillExpected() || !await can(surface, run) || !stillExpected()) return false;
    const button = find();
    if (!actionable(button)) return false;
    expectNavigation(surface,run,target);
    button.click();
    return true;
  }
  async function settle(surface, read) {
    const started = Date.now();
    let slowed = false;
    while (current(surface)) {
      if (read()) return true;
      const elapsed = Date.now()-started;
      if (!slowed && elapsed>=700) {
        pacer.slow();
        slowed = true;
      }
      if (elapsed>=4000) break;
      let observer;
      try {
        const mutation = new Promise(resolve=>{
          observer = new MutationObserver(resolve);
          observer.observe(document.body,{subtree:true,childList:true,attributes:true});
        });
        await Promise.race([mutation,sleep(100)]);
      } finally { observer?.disconnect(); }
    }
    return false;
  }
  const masteryRows = cards => cards.map(({id,name,mastery,exempt})=>({id,name,mastery,exempt:exempt===true}));
  async function mastery(surface, run, send) {
    const {list,total} = Native.cards(surface.root);
    const ids = list.map(card=>card.id);
    if (surface.view.loading || !validMasteryCards({list,total})) {
      masteryLoadingSince ??= Date.now();
      if (Date.now()-masteryLoadingSince < 8000) return;
      throw Error('知识点清单不完整或标识重复');
    }
    masteryLoadingSince = undefined;
    const pending = new Set(run.pendingPoints);
    for (const {id,mastery} of list) {
      if (pending.has(id) && mastery===100) {
        if (await send('heatmap',{id,mastery})) queued = true;
        return;
      }
    }
    const unknown = list.filter(card=>card.mastery===null && !card.exempt).map(card=>card.id);
    const eligible = list.filter(card=>!card.exempt && card.mastery!==null && card.mastery<100).map(card=>card.id);
    const excluded = new Set([...(run.batch?.excluded || []),...pending]);
    const history = eligible.filter(id=>Object.hasOwn(run.analysisQueue || {},id));
    const correction = run.correctionPending;
    const remaining = correction ? eligible.filter(id=>correction.includes(id)) :
      [...history,...eligible.filter(id=>!history.includes(id) && !excluded.has(id) && id!==run.active?.id)];
    const id = run.active?.id || remaining[0];
    pacer.observe(JSON.stringify([surface.view.course,run.revision,run.batch?.stage]),id ?? null,
      remaining.length+Number(Boolean(run.active)),run.batch?.stage);
    if (!id) {
      if (unknown.length) {
        missingMasterySince ??= Date.now();
        if (Date.now()-missingMasterySince < 8000) return;
      }
      const completed = await send('finish',{ids,eligible,unknown,...(correction ? {rows:masteryRows(list)} : {})});
      if (completed?.batch?.exportPending) queued = true;
      return;
    }
    missingMasterySince = undefined;
    const card = list[ids.indexOf(id)];
    const mastery = card?.mastery ?? null;
    if (run.active && mastery===100) {
      const next = await send('heatmap',{id,mastery});
      if (next && !next.active) queued = true;
      return;
    }
    if (run.active?.returning) {
      if (await send('batch-returned',{id,mastery})) queued = true;
      return;
    }
    if (run.active && (run.active.result || run.active.intent || mastery===null)) {
      const next = await send('heatmap',{id,mastery});
      if (next?.state==='running' && !next.active) queued = true;
      return;
    }
    const claimed = await send('claim',{id,mastery:card.mastery,name:card.name,courseTotal:total});
    if (!claimed) return;
    if (!await paced('point',surface,run)) return;
    const historical = claimed.active?.historical;
    if (historical) {
      const url = claimed.active.historyUrl;
      if (Study.courseId(url)===surface.view.course && Study.knowledgeId(url)) {
        expectNavigation(surface,run,{phase:Study.resultPath.test(new URL(url).pathname) ? 'result' : 'analysis',point:id,
          knowledge:Study.knowledgeId(url),note:'载入已有作答记录',analysisTarget:id});
        location.assign(url);
        return;
      }
      let seen;
      const control = () => {
        const match = Native.cards(surface.root).list.find(item=>item.id===id);
        const button = Native.pointAnalysis(match);
        if (button) return button;
        if (match && (match.trigger!==seen?.trigger || document.hidden!==seen.hidden) && Native.revealPoint(match)) {
          seen = {trigger:match.trigger,hidden:document.hidden};
        }
        return null;
      };
      if (await settle(surface,()=>actionable(control())) && await navigate(control,surface,run,
        {phase:'analysis',point:id,note:'查看已有作答记录',analysisTarget:id},undefined,false)) return;
      if (current(surface)) await send('analysis-unavailable',{id});
      return;
    }
    let revealed;
    const pointButton = () => {
      const fresh = Native.cards(surface.root).list.find(item=>item.id===id && item.mastery!==null && item.mastery<100);
      const ready = Native.pointButton(fresh);
      if (ready) return ready;
      if (fresh && (fresh.trigger!==revealed?.trigger || document.hidden!==revealed.hidden) && Native.revealPoint(fresh)) {
        revealed = {trigger:fresh.trigger,hidden:document.hidden};
      }
      return null;
    };
    await navigate(pointButton,surface,run,{phase:'exam',point:id,batch:Boolean(run.batch),note:'进入所选知识点题组'});
  }
  async function exam(surface, run, send) {
    const {root,view} = surface;
    let active = run.active;
    if (active?.id !== view.point) throw Error('当前答题页与持久化知识点不一致');
    if (active.knowledge && active.knowledge!==view.knowledge) throw Error('答题页知识点标识与断点不一致');
    if (active.returning) {
      await returnToMastery(surface,run);
      return;
    }
    if (active.intent) {
      return recoverResult(surface,run);
    }
    if (Native.incomplete(root)) throw Error('页面提示未答完，已暂停');
    const readPage = () => questions(surface,Boolean(run.batch));
    let pageState;
    try {
      pageState = readPage();
    } catch (error) {
      examLoadingSince ??= Date.now();
      if (Date.now()-examLoadingSince < 8000) return;
      throw error;
    }
    examLoadingSince = undefined;
    const {rows,total,paged} = pageState;
    const keys = rows.map(row=>row.key);
    const page = rows[0].question.index;
    const matchesPage = candidate => candidate.total === total && candidate.rows.length === keys.length &&
      candidate.rows.every((row,index)=>row.key === keys[index] && row.question.index === rows[index].question.index);
    const samePage = () => {
      try { return matchesPage(readPage()); } catch { return false; }
    };
    const turn = async (direction, stillExpected = samePage) => {
      if (!await paced('turn',surface,run)) return false;
      const index = page + direction;
      return navigate(()=>Native.button(root,direction < 0 ? 'prev' : 'next'),surface,run,{
        phase:'exam',point:view.point,knowledge:view.knowledge,total,batch:Boolean(run.batch),
        question:{index,fromKey:keys[0],key:active.scanned[index]?.key},
        note:'第 '+page+' 题 → 第 '+index+' 题'
      },stillExpected);
    };
    const scanned = await send('scan',{total,scanSession,rows:rows.map(({question})=>({index:question.index,question}))});
    if (!scanned) throw Error('题目编号或内容发生变化，未提交');
    active = scanned.active;
    const missing = Array.from({length:total},(_,i)=>i+1).find(index=>!active.scanned[index]);
    if (missing) {
      await turn(missing < page ? -1 : 1);
      return;
    }
    if (run.batch && !active.batchReady) {
      const prepared = await send('batch-prepare');
      if (!prepared) return;
      active = prepared.active;
      if (active.returning) {
        await returnToMastery(surface,run);
        return;
      }
    }
    const previous = active.verified || {};
    if ((active.total && active.total !== total) ||
        rows.some(({question,key})=>Object.hasOwn(previous,question.index) && previous[question.index] !== key)) {
      throw Error('答题期间题目发生变化');
    }
    if (paged && page > 1 && !Object.hasOwn(previous,page-1)) {
      await turn(-1);
      return;
    }
    if (!await can(surface, run)) return;
    const currentPage = () => {
      try {
        const candidate = readPage();
        return matchesPage(candidate) ? candidate : null;
      } catch { return null; }
    };
    const selected = () => currentPage()?.rows.every(row=>row.options.every(({input,text})=>
      Native.selected(input) === active.answers[row.key].answers.includes(text)));
    async function selectionFailed(index) {
      const reason = '第 '+index+' 题选中状态未能核实';
      const next = await send('selection-failed',{reason});
      if (next?.active?.returning) await returnToMastery(surface,run);
    }
    for (const [index,row] of rows.entries()) {
      const answers = C.valid(row.question, active.answers[row.key].answers);
      if (!answers) throw Error('匹配到的答案无法校验');
      for (const {text} of row.options) {
        const desired = answers.includes(text);
        const option = () => currentPage()?.rows[index].options.find(candidate=>candidate.text===text);
        const state = () => {
          const currentOption = option();
          return currentOption ? Native.selected(currentOption.input) : null;
        };
        if (row.question.type!=='multi' && !desired) continue;
        if (!await settle(surface,()=>state()!==null)) return selectionFailed(row.question.index);
        if (state()===desired) continue;
        if (!await paced('answer',surface,run)) return;
        const control = option();
        if (!control || !actionable(control.input) || !actionable(control.press)) return selectionFailed(row.question.index);
        const before = Native.selected(control.input);
        if (before===desired) continue;
        if (before===null) return selectionFailed(row.question.index);
        control.press.click();
        if (!await settle(surface,()=>state()===desired)) return selectionFailed(row.question.index);
        pacer.confirmed();
      }
    }
    if (!await settle(surface,selected)) return selectionFailed(page);
    const confirmed = currentPage();
    if (!confirmed) return selectionFailed(page);
    for (const {question,field} of confirmed.rows) verifiedText.set(question.index,Native.questionText(field));
    const updated = await send('verify',{rows:rows.map(({question,key})=>[question.index,key]),total});
    if (!updated) throw Error('题号或已校验选项与断点不一致');
    const verification = updated.active.verified;
    if (paged && page < total) {
      await turn(1,selected);
      return;
    }
    const completeCard = ()=>Native.completeCard(root,active,verifiedText);
    if (!await settle(surface,completeCard)) return selectionFailed(page);
    const submit = () => Native.button(root,'submit');
    if (!await settle(surface,()=>actionable(submit()))) {
      if (!current(surface)) return;
      throw Error('无法唯一识别提交按钮');
    }
    const orderedKeys = Array.from({length:total},(_,index)=>verification?.[index+1]);
    if (!orderedKeys.every(Boolean)) throw Error('题组存在未经核对的题目');
    const ready = () => completeCard() && selected();
    if (!ready() || !actionable(submit()) || !await can(surface,run)) return;
    const intent = await send('intent');
    if (intent && !await navigate(submit,surface,run,{phase:'result',point:view.point,knowledge:view.knowledge,total,note:'等待提交结果'},ready,false)) {
      await call('cancel-intent',view,{revision:run.revision,intent});
    }
  }
  async function result(surface, run, send) {
    const {view} = surface;
    const active = run.active?.id===view.point ? run.active : null;
    if (active?.returning) return returnToMastery(surface,run);
    let saved = active;
    if ((!Object.hasOwn(run.done,view.point) || active?.historical) && !active?.result) {
      const score = Native.result(surface.root);
      const expected = active?.total ?? (active?.historical || run.pendingPoints?.includes(view.point) ? score.total : undefined);
      if (!validScore(score,expected)) return recoverResult(surface,run);
      const next = await send('result',{...score,feedback:Native.feedback(surface.root)});
      if (!next) throw Error('结果页与待确认的提交不一致');
      saved = next.active;
    }
    if (saved?.result?.correct < saved?.result?.total) {
      const control = () => Native.openAnalysis(surface.root);
      if (await paced('turn',surface,run) && await settle(surface,()=>actionable(control())) &&
          await navigate(control,surface,run,{phase:'analysis',point:view.point,knowledge:view.knowledge,
            note:'查看作答记录与解析',analysisTarget:view.point},undefined,false)) return;
      if (!current(surface)) return;
      if (saved.result.correct!==0 && !saved.result.feedback?.length && await send('analysis-unavailable')) {
        await returnToMastery(surface,run);
        return;
      }
    }
    await returnToMastery(surface,run);
  }
  async function analysis(surface,run,send) {
    const {view,root} = surface;
    if (run.active?.id!==view.point) return;
    if (run.active.returning) return returnToMastery(surface,run);
    let active = run.active;
    if (!active.retryFromAnalysis) {
      if (analysisCapture?.href!==location.href || analysisCapture.revision!==run.revision) {
        analysisCapture = {href:location.href,revision:run.revision,rows:new Map(),reveals:new Map(),since:Date.now()};
      }
      const capture = analysisCapture;
      let observed;
      try { observed = Native.analysisSnapshot(root); } catch {}
      if (observed && (!capture.total || capture.total===observed.total)) {
        capture.total = observed.total;
        for (const row of observed.rows) capture.rows.set(row.index,row);
      }
      const rows = capture.total===capture.rows.size ?
        Array.from({length:capture.total},(_,i)=>capture.rows.get(i+1)) : null;
      const next = rows?.every(Boolean) && await send('analysis',{total:capture.total,rows});
      if (!next) {
        const limit = Math.min(45000,8000+700*(capture.total || 0));
        if (Date.now()-capture.since<limit) {
          if (observed && !rows) {
            const missing = Array.from({length:capture.total},(_,i)=>i+1).find(index=>
              !capture.rows.has(index) && (capture.reveals.get(index)?.count || 0)<2 &&
              Date.now()-(capture.reveals.get(index)?.at || 0)>1200);
            if (missing && await paced('turn',surface,run) && Native.revealAnalysis(root,missing)) {
              capture.reveals.set(missing,{count:(capture.reveals.get(missing)?.count || 0)+1,at:Date.now()});
            }
          }
          return;
        }
        if (await send('analysis-unavailable')) await returnToMastery(surface,run);
        return;
      }
      analysisCapture = undefined;
      active = next.active;
    }
    if (active.returning) return returnToMastery(surface,run);
    if (await paced('turn',surface,run) && await settle(surface,()=>actionable(Native.retryAnalysis(root))) &&
      await navigate(()=>Native.retryAnalysis(root),surface,run,{phase:'exam',point:view.point,knowledge:view.knowledge,
        note:'使用修订后答案重新答题',analysisTarget:view.point},undefined,false)) return;
    if (current(surface) && await send('analysis-unavailable')) await returnToMastery(surface,run);
  }
  async function recoverResult(surface, run, expired = false) {
    const {active} = run;
    if (!active?.intent || active.id!==surface.view.point) return;
    if (resultWait?.intent!==active.intent) resultWait = {intent:active.intent,since:Date.now()};
    if (expired || Date.now()-resultWait.since>=7000) await returnToMastery(surface,run);
  }
  async function returnToMastery(surface, run, step = 0) {
    const {root,view} = surface;
    const target = {phase:'mastery',point:null,note:'返回掌握度热力图'};
    if (await paced('return',surface,run)) {
      if (Study.courseId(run.home) !== view.course || new URL(run.home).pathname !== '/study/mastery') {
        throw Error('缺少已授权课程的原生热力图地址');
      }
      if (step===0 && view.phase!=='mastery' &&
          await navigate(()=>Native.masteryBack(root,run.home),surface,run,{...target,returnStep:1,note:'点击原生返回'},undefined,false)) return;
      if (!await can(surface,run)) return;
      if (step<=1 && view.phase!=='mastery' && Native.historyReturns(run.home,1)) {
        expectNavigation(surface,run,{...target,returnStep:2,note:'浏览器后退'});
        history.back();
        return;
      }
      if (step>2) throw Error('已尝试返回，仍未读取到本课程的完整掌握度热力图');
      expectNavigation(surface,run,{...target,returnStep:3,note:'打开已保存的掌握度热力图'});
      location.assign(run.home);
    }
  }
  async function recoverLogin(surface,run) {
    const {phase,point,course} = surface.view;
    let ready = false;
    let returnHome = phase!=='mastery';
    if (phase==='mastery') {
      ready = !surface.view.loading && validMasteryCards(Native.cards(surface.root));
    } else if (run.active?.intent && run.active.id===point && ['result','pending-result'].includes(phase)) {
      loginResultSince ??= Date.now();
      ready = phase==='result' && validScore(Native.result(surface.root),run.active.total);
      returnHome = !ready && Date.now()-loginResultSince>=7000;
    }
    if (!ready && !returnHome) return;
    const next = await call('login-resume',surface.view,{ready,returnHome});
    if (next?.resumed) queued = true;
    else if (next?.home && current(surface) && Auth.savedHome(next.home,course)===next.home) location.assign(next.home);
  }
  async function tick() {
    if (busy) return;
    if (Date.now() < nextPoll) return schedulePoll();
    const surface = inspect();
    if (surface && !surface.view.allowed) {
      nextPoll = Date.now()+1500;
      if (!scopeReported) {
        scopeReported = true;
        pacer.cancel();
        call('scope-lost',null,{reason:surface.view.blocked}).catch(()=>{scopeReported=false;});
      }
      return;
    }
    if (!surface) {
      const course = Study.courseId(location.href);
      if (!course) return;
      scopeMissingSince ??= Date.now();
      if (!scopeReported && Date.now()-scopeMissingSince >= 10000) {
        scopeReported = true;
        const href = location.href;
        const path = location.pathname;
        call('login-resume',null,{returnHome:['/exam','/examAnalysis'].includes(path) || Study.resultPath.test(path)}).then(async next=>{
          if (next?.home && location.href===href && Auth.savedHome(next.home,course)===next.home) location.assign(next.home);
          else await call('scope-lost',null);
        }).catch(()=>{scopeReported=false;});
      }
      return;
    }
    scopeMissingSince = undefined;
    scopeReported = false;
    const {course,phase,point,knowledge} = surface.view;
    if (phase!=='analysis') analysisCapture = undefined;
    if (course !== pacingCourse) {
      pacer.cancel();
      pacer.resetBackoff();
      pacingCourse = course;
    }
    surface.epoch = pacer.epoch();
    const scope = phase === 'exam' ? JSON.stringify([course,point,knowledge]) : null;
    if (scope && scope!==examScope) {
      scanSession = crypto.randomUUID();
      verifiedText = new Map();
      examLoadingSince = undefined;
    }
    if (scope || ['mastery','result','analysis'].includes(phase)) examScope = scope;
    busy = true;
    let run;
    try {
      run = await call('state',surface.view);
      configureSpeed(run?.speed);
      if (run?.state==='login' && current(surface)) {
        nextPoll = Date.now()+1000;
        await recoverLogin(surface,run);
        return;
      }
      loginResultSince = undefined;
      if (run?.state === 'waiting' && run.batch?.exportPending && surface.view.phase === 'mastery' && current(surface)) {
        await call('batch-download',surface.view);
      }
      if (run?.state !== 'running' || !current(surface)) {
        nextPoll = Date.now()+1500;
        return;
      }
      if (navigation) {
        if (navigation.phase==='result' && phase==='exam' && run.active?.intent && Native.incomplete(surface.root)) {
          navigation = undefined;
          const revision = run.revision;
          const cleared = await call('cancel-intent',surface.view,{revision,intent:run.active.intent});
          if (cleared && current(surface) && await call('selection-failed',surface.view,
            {revision,reason:'平台显示题组仍有未作答项，已停止本次提交'})) await returnToMastery(surface,run);
          return;
        }
        const returningAfterSubmit = navigation.phase==='result' && surface.view.phase==='mastery';
        const stale = navigation.revision !== run.revision || navigation.course !== surface.view.course;
        const arrived = !stale && (returningAfterSubmit || reached(surface,navigation));
        if (!stale && !navigation.slow && Date.now()>=navigation.slowAfter) {
          pacer.slow();
          navigation.slow = true;
        }
        if (stale || arrived) {
          if (!stale && !navigation.slow) pacer.confirmed();
          navigation = undefined;
        } else {
          if (Date.now() >= navigation.until) {
            if (navigation.phase==='result' && run.active?.intent && run.active.id===surface.view.point) {
              navigation = undefined;
              await recoverResult(surface,run,true);
              return;
            }
            if (navigation.returnStep) {
              const step = navigation.returnStep;
              navigation = undefined;
              await returnToMastery(surface,run,step);
              return;
            }
            if (navigation.analysisTarget && ['mastery','result','analysis'].includes(phase)) {
              const id = navigation.analysisTarget;
              navigation = undefined;
              if (await call('analysis-unavailable',surface.view,{id,revision:run.revision}) && phase!=='mastery') {
                await returnToMastery(surface,run);
              }
              return;
            }
            throw Error('操作后未观察到预期状态（'+navigation.note+'）');
          }
          return;
        }
      }
      const send = (kind, fields) => current(surface) ? call(kind,surface.view,{revision:run.revision,...fields}) : null;
      const steps = {mastery,exam,result,analysis,'pending-result':(surface,run)=>recoverResult(surface,run)};
      await steps[surface.view.phase](surface, run, send);
    } catch (error) {
      nextPoll = Date.now()+1000;
      if (run?.state === 'running' && current(surface)) {
        try {
          await call('fail',surface.view,{revision:run.revision,reason:error.message});
        } catch {}
      }
    } finally {
      busy = false;
      if (queued) { queued = false; queueMicrotask(tick); }
      if (['running','waiting','login'].includes(run?.state)) schedulePoll();
    }
  }
  function wake() {
    nextPoll = 0;
    if (busy) queued = true;
    else tick();
  }
  chrome.runtime.onMessage.addListener((message, sender, reply) => {
    if (sender.id !== chrome.runtime.id) return;
    if (message?.kind === 'auto-probe') {
      const view = inspect()?.view;
      reply(view ? {...view,pace:pacer.status()} : null);
    }
    if (message?.kind === 'mastery-probe' && !sender.tab) {
      const surface = inspect();
      if (!surface?.view.allowed || surface.view.phase!=='mastery' || surface.view.loading) return reply(null);
      const cards = Native.cards(surface.root);
      return reply(validMasteryCards(cards) ? {course:surface.view.course,total:cards.total,rows:masteryRows(cards.list)} : null);
    }
    if (message?.kind === 'auto-wake') wake();
    if (message?.kind === 'auto-interrupt') {
      pacer.cancel();
      navigation = undefined;
      analysisCapture = undefined;
      reply(true);
      wake();
    }
    if (message?.kind === 'operation-speed') configureSpeed(message.speed);
  });
  const observer = new MutationObserver(records => {
    if (records.some(record=>record.target===document.body ||
        record.target.closest?.('.left-box,.answer-card,.main-container,.point,.mastery-box-custom-popover,.item-box'))) wake();
  });
  observer.observe(document.body,{childList:true,subtree:true,attributes:true,characterData:true,
    attributeFilter:['data-msa-graded','data-msa-restricted','hidden','class','style']});
  document.addEventListener('visibilitychange',wake);
  document.addEventListener('resume',wake);
  window.addEventListener('pageshow',wake);
  window.addEventListener('popstate',wake);
  wake();
}
mount();
})();
