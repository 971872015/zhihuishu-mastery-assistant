'use strict';
const assert = require('node:assert/strict');
const {course:fixtureCourse} = require('./fixture');

module.exports = async ({root,profile,open,popup,evaluate,wait,value,send,log}) => {
  const course = 'msa-login-recovery-fixture';
  const base = 'https://studywisdomh5.zhihuishu.com';
  const query = '?recruitAndCourseId='+course;
  const home = base+'/study/mastery'+query;
  const points = fixtureCourse(undefined,2);
  const examBase = base+'/exam'+query;
  const originalExam = examBase+'&name='+points[0].id+'&knowledgeId='+points[0].id;
  const loginFor = target => 'https://login.zhihuishu.com/?origin=zhs&service='+encodeURIComponent(target);
  const login = loginFor(originalExam);
  const alternateLogin = loginFor(originalExam.replace(course,'another-login-fixture'));
  const sso = 'https://cloudapi.polymas.com/oauth/login/ssoLogin?redirect='+encodeURIComponent(originalExam);
  const passport = 'https://passport.zhihuishu.com/login?service='+encodeURIComponent(sso);
  const callback = originalExam+'&fixtureLogin=verified';
  const coursePage = `<!doctype html><meta charset="utf-8"><main class="main-container"></main><script>
const points=${JSON.stringify(points)};
const home=${JSON.stringify(home)};
const examBase=${JSON.stringify(examBase)};
const login=${JSON.stringify(login)};
const main=document.querySelector('main');
const scores=JSON.parse(sessionStorage.scores || '{}');
function trace(event,id) {
  sessionStorage.trace=JSON.stringify([...JSON.parse(sessionStorage.trace || '[]'),{event,id}]);
}
function heatmap() {
  trace('heatmap');
  main.innerHTML='<h1>掌握度热力图</h1><div class="basicInfo-box"><ul class="mastery-data-ul">'+
    '<li><span class="num">3</span><span class="text">知识点总数</span></li>'+
    '<li><span class="num">1</span><span class="text">免考个数</span></li></ul></div><ul>'+points.map(({id})=>
    '<li class="item-box"><span class="item-box-name">'+id+'</span></li>').join('')+
    '<li class="item-box blue"><span class="item-box-name">免考示例</span></li></ul>'+
    points.map(({id})=>'<div class="mastery-box-custom-popover" hidden><div class="custom-content">'+
      '<strong class="name">'+id+'</strong><div class="text"><span>'+(scores[id] || 0)+
      '%</span><button>提升掌握度</button></div></div></div>').join('')+
    '<div class="mastery-box-custom-popover" hidden><div class="custom-content">'+
    '<div class="name">该知识点为免考知识点，不计入掌握度。</div></div></div>';
  const panels=[...main.querySelectorAll('.mastery-box-custom-popover')];
  for (const [index,tile] of [...main.querySelectorAll('.item-box-name')].entries()) {
    tile.onmouseenter=()=>{panels[index].hidden=false;};
    if (!points[index]) continue;
    panels[index].querySelector('button').onclick=()=>{
      const point=points[index];
      trace('enter',point.id);
      history.pushState(null,'',examBase+'&name='+point.id+'&knowledgeId='+point.id);
      detail(point);
    };
  }
}
function result(correct) {
  main.innerHTML='<h1>测试结果</h1><div>总题数</div><div>1</div><div>已答对</div><div>'+correct+
    '</div><a href="'+home+'">返回掌握度</a>';
}
function detail(point) {
  const q=point.question;
  main.innerHTML='<header class="header"><div>测试题目</div><div class="submit">提交</div>'+
    '<a href="'+home+'">返回掌握度</a></header><div class="left-box"><div class="exam-item"><div>'+
    (q.type==='multi'?'多选题':'单选题')+'</div><div>1、</div><div>'+q.stem+'</div>'+q.options.map(option=>
      '<div><label><input name="q1" type="'+(q.type==='multi'?'checkbox':'radio')+'" value="'+option.text+'">'+
      option.key+'. '+option.text+'</label></div>').join('')+'</div></div>'+
    '<aside class="answer-card"><div class="list"><div class="item active">1</div></div></aside>';
  main.querySelector('.submit').onclick=()=>{
    trace('submit',point.id);
    const selected=[...main.querySelectorAll('input:checked')].map(input=>input.value).sort();
    const correct=Number(JSON.stringify(selected)===JSON.stringify(point.answers.slice().sort()));
    scores[point.id]=correct*100;
    sessionStorage.scores=JSON.stringify(scores);
    if (point===points[0] && !sessionStorage.signedInAgain) location.assign(login);
    else result(correct);
  };
}
const params=new URL(location.href).searchParams;
if (params.get('fixtureLogin')==='verified') {
  sessionStorage.signedInAgain='yes';
  trace('callback');
}
if (location.pathname==='/study/mastery') heatmap();
else detail(points.find(point=>point.id===params.get('knowledgeId')));
</script>`;
  const passportPage = '<!doctype html><meta charset="utf-8"><title>统一登录</title><h1>登录处理中</h1>';
  const loginPage = `<!doctype html><meta charset="utf-8"><title>登录中心</title>
<div id="login_center_app"><div class="login-center login-form">
  <form><label>账号<input type="text" name="mobile"></label><label>密码<input type="password"></label></form>
  <label class="privacy-checkbox"><input type="checkbox">我已阅读并同意登录协议</label>
  <button type="button" class="btn-block__grandient_login">登录</button>
</div></div>
<div id="use-captcha-container" hidden><button id="fixture-verify">完成模拟滑块验证</button></div>
<script>
window.loginClicks=0;
const checkbox=document.querySelector('.privacy-checkbox input');
const challenge=document.querySelector('#use-captcha-container');
document.querySelector('.btn-block__grandient_login').onclick=()=>{
  window.loginClicks++;
  if (checkbox.checked) challenge.hidden=false;
};
document.querySelector('#fixture-verify').onclick=()=>location.assign(${JSON.stringify(callback)});
</script>`;

  await root.send('Browser.setDownloadBehavior',{behavior:'allow',downloadPath:profile});
  const intercept = async () => {
    const tab = await open('about:blank');
    tab.on('Fetch.requestPaused',async ({requestId,request})=>{
      const html = [login,alternateLogin].includes(request.url) ? loginPage :
        request.url===passport ? passportPage : [home,callback].includes(request.url) ? coursePage : null;
      if (!html || request.method!=='GET') return tab.send('Fetch.failRequest',{requestId,errorReason:'BlockedByClient'});
      await tab.send('Fetch.fulfillRequest',{requestId,responseCode:200,responseHeaders:[
        {name:'Content-Type',value:'text/html; charset=utf-8'},
        {name:'Content-Security-Policy',value:"default-src 'none'; script-src 'unsafe-inline'"}
      ],body:Buffer.from(html).toString('base64')});
    });
    await tab.send('Fetch.enable',{patterns:[{urlPattern:'*'}]});
    return tab;
  };
  const tab = await intercept();
  await tab.send('Page.navigate',{url:home});
  const findTab = (href, excluded = null) => wait(()=>evaluate(popup,`chrome.tabs.query({}).then(tabs=>
    tabs.find(tab=>tab.url===${JSON.stringify(href)} && tab.id!==${JSON.stringify(excluded)})?.id)`));
  const tabId = await findTab(home);
  const props = {tabId,consent:true,consentCourse:course};
  const status = () => value('auto-ui',{tabId});
  const key = 'auto-v2:course:'+course;
  const saved = () => evaluate(popup,`chrome.storage.local.get(${JSON.stringify(key)}).then(rows=>rows[${JSON.stringify(key)}])`);
  await wait(async()=> (await status()).ready);
  await value('auto-batch-start',props);
  await wait(async()=> (await saved())?.state==='waiting');
  const exported = await value('auto-export',props);
  const byId = new Map(exported.questions.map(question=>[
    question.id, points.find(point=>point.question.stem===question.stem).answers
  ]));
  const {schema,courseId,batchId,round} = exported;
  const raw = JSON.stringify({schema,courseId,batchId,round,points:exported.points.map(point=>({pointId:point.id,
    answers:point.questionIds.map(questionId=>({questionId,answers:byId.get(questionId)}))}))});
  await value('auto-import',{...props,raw});

  const waiting = await wait(async()=>{
    const run = await saved();
    if (run.state==='paused') throw Error(run.note);
    return run.state==='login' && run;
  });
  assert.ok(waiting.active.intent);
  assert.ok(Object.keys(waiting.active.scanned).length);
  assert.equal(Object.keys(waiting.batch.points).length,2);
  assert.equal(Object.keys(waiting.batch.answers).length,2);
  assert.equal((await status()).owned,true);

  const competing = await intercept();
  await competing.send('Page.navigate',{url:home});
  const otherId = await findTab(home,tabId);
  const other = await wait(async()=>{
    const row = await value('auto-ui',{tabId:otherId});
    return row.ready && row;
  });
  assert.equal(other.occupied,true);
  await competing.send('Page.navigate',{url:login});
  await wait(()=>evaluate(competing,'typeof loginClicks==="number"'));
  assert.notEqual((await value('auto-ui',{tabId:otherId})).owned,true);
  assert.ok((await send('auto-login-submit',{tabId:otherId,agreed:true})).error);
  assert.equal(await evaluate(competing,'loginClicks'),0);
  await competing.close();

  await tab.send('Page.navigate',{url:alternateLogin});
  await wait(()=>evaluate(tab,'typeof loginClicks==="number"'));
  assert.notEqual((await status()).login?.canSubmit,true);
  assert.ok((await send('auto-login-submit',{tabId,agreed:true})).error);
  assert.equal(await evaluate(tab,'loginClicks'),0);
  assert.deepEqual((await saved()).active,waiting.active);
  await tab.send('Page.navigate',{url:passport});
  await wait(()=>evaluate(tab,'document.title==="统一登录"'));
  const onPassport = await wait(async()=>{
    const row = await status();
    return row.login && row;
  });
  assert.equal(onPassport.owned,true);
  assert.equal(onPassport.login.canSubmit,false);
  assert.deepEqual((await saved()).active,waiting.active);
  await tab.send('Page.navigate',{url:login});
  await wait(()=>evaluate(tab,'typeof loginClicks==="number"'));
  assert.match((await send('auto-login-submit',{tabId})).error,/协议|授权/);
  assert.equal(await evaluate(tab,'loginClicks'),0);
  await value('auto-login-submit',{tabId,agreed:true});
  assert.equal(await evaluate(tab,'loginClicks'),1);
  assert.equal(await evaluate(tab,'document.querySelector(".privacy-checkbox input").checked'),true);
  assert.equal(await evaluate(tab,'!document.querySelector("#use-captcha-container").hidden'),true);
  await wait(async()=> (await status()).login?.challenge===true);
  assert.ok((await send('auto-login-submit',{tabId,agreed:true})).error);
  assert.equal(await evaluate(tab,'loginClicks'),1);
  const atChallenge = await saved();
  assert.equal(atChallenge.state,'login');
  assert.deepEqual(atChallenge.active,waiting.active);
  assert.deepEqual(atChallenge.batch,waiting.batch);
  assert.deepEqual(atChallenge.done,waiting.done);

  // The fixture advances the verification UI through an explicit user action.
  await evaluate(tab,'document.querySelector("#fixture-verify").click(); true');
  const completed = await wait(async()=>{
    const run = await saved();
    if (run.state==='paused') throw Error(run.note);
    return run.state==='complete' && run;
  });
  assert.deepEqual(completed.batch.answers,waiting.batch.answers);
  assert.equal(completed.courseTotal,3);
  assert.equal(Object.keys(completed.done).length,2);
  assert.ok(Object.values(completed.done).every(record=>record.mastery===100));
  assert.ok(Object.values(completed.done).some(record=>record.intent===waiting.active.intent));
  assert.equal(await evaluate(tab,'location.pathname'),'/study/mastery');
  const trace = await evaluate(tab,'JSON.parse(sessionStorage.trace)');
  assert.deepEqual(trace.filter(row=>row.event==='submit').map(row=>row.id),points.map(point=>point.id));
  const resumed = trace.findIndex(row=>row.event==='callback');
  assert.equal(trace[resumed+1]?.event,'heatmap');

  const exemptMetric = '.mastery-data-ul > li:last-child .num';
  await evaluate(tab,`document.querySelector(${JSON.stringify(exemptMetric)}).textContent='0'; true`);
  await value('auto-batch-start',props);
  const ambiguous = await wait(async()=>{
    const run = await saved();
    return run.state==='paused' && run;
  });
  assert.match(ambiguous.note,/1 个知识点待核实/);
  assert.deepEqual(ambiguous.done,completed.done);
  await evaluate(tab,`document.querySelector(${JSON.stringify(exemptMetric)}).textContent='1'; true`);
  await value('auto-start',props);
  await wait(async()=> (await saved()).state==='complete');

  await evaluate(tab,'sessionStorage.removeItem("scores"); true');
  await tab.send('Page.reload');
  await wait(async()=> (await status()).ready);
  await value('auto-batch-start',props);
  await tab.send('Page.navigate',{url:login});
  const pendingStop = await wait(async()=>{
    const run = await saved();
    return run.state==='login' && run;
  });
  const stopped = await value('auto-stop',{tabId});
  assert.equal(stopped.state,'stopped');
  assert.deepEqual((await saved()).done,pendingStop.done);
  assert.notEqual((await status()).owned,true);
  await evaluate(tab,`document.querySelector('.privacy-checkbox input').click();
    document.querySelector('.btn-block__grandient_login').click();
    document.querySelector('#fixture-verify').click(); true`);
  await wait(()=>evaluate(tab,'location.pathname==="/exam" && document.querySelector(".exam-item")!==null'));
  assert.equal((await saved()).state,'stopped');
  assert.deepEqual((await saved()).batch,pendingStop.batch);
  assert.deepEqual((await saved()).done,pendingStop.done);

  log('msa_login_recovery_pass',{checkpointPreserved:true,challengeWait:true,competingTabExcluded:true,alternateTargetRefused:true,ssoLeasePreserved:true,
    heatmapRestored:true,stopCancelsRecovery:true,mastered:2,exemptSkipped:1,conflictingExemptionPaused:true,duplicateSubmissions:0});
  return 1;
};
