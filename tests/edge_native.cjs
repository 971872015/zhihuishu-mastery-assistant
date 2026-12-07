'use strict';
const assert = require('node:assert/strict');
const C = require('../extension/core');
const F = require('./fixture');
const Bank = require('../extension/bank');
const {createHash} = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const {randomUUID} = require('node:crypto');

module.exports = async args => {
  const mock = args.apiMode==='compatible' ? await compatibleServer(F.course()[0]) : null;
  try { return await exercise({...args,mock}); }
  finally { if (mock) await new Promise(resolve=>mock.server.close(resolve)); }
};

function compatibleServer(first) {
  const key = randomUUID();
  const calls = [];
  const server = http.createServer(async (request,response)=>{
    try {
      let body = '';
      for await (const chunk of request) body += chunk;
      const query = JSON.parse(body);
      const question = JSON.parse(query.messages[1].content);
      if (request.method!=='POST' || request.url!=='/v1/chat/completions' ||
          request.headers.authorization!=='Bearer '+key || query.model!=='test-model' || query.stream!==false ||
          query.response_format?.type!=='json_object' ||
          C.key({...question,options:question.choices.map(text=>({text}))})!==C.key(first.question)) {
        return response.writeHead(400).end();
      }
      calls.push(question.stem);
      if (calls.length===1) return response.writeHead(503).end();
      response.writeHead(200,{'Content-Type':'application/json'}).end(JSON.stringify({
        choices:[{message:{content:JSON.stringify({answers:first.answers})}}]
      }));
    } catch { response.writeHead(400).end(); }
  });
  return new Promise(resolve=>server.listen(0,'127.0.0.1',()=>resolve({server,calls,key,url:'http://127.0.0.1:'+server.address().port+'/v1'})));
}

async function exercise({origin,open,popup,evaluate,wait,value,send,log,root,profile,batchMode,recoveryMode,apiMode,mock}) {
  const course=F.course(undefined,process.env.MSA_BATCH_SMOKE==='1'?8:176);
  const group=course.slice(0,5);
  const points=batchMode || recoveryMode ? course : course.slice(0,3);
  const recoveryQuestions=recoveryMode ? F.course(undefined,825) : [];
  const holdTurn=process.env.MSA_NATIVE_HOLD_TURN==='1';
  const originWeb='https://studywisdomh5.zhihuishu.com';
  const courseId='msa006fixture';
  const heatmap=originWeb+'/study/mastery?recruitAndCourseId='+courseId;
  const html=`<!doctype html><meta charset="utf-8"><main id="body" class="main-container"></main><script>
    const body=document.querySelector('#body');
    const items=${JSON.stringify(points)};
    const group=${JSON.stringify(group)};
    const batchMode=${Boolean(batchMode)};
    const recoveryMode=${Boolean(recoveryMode)};
    const nativeGroups=${JSON.stringify(recoveryQuestions.slice(0,30))};
    const heatmapPath='/study/mastery?recruitAndCourseId=${courseId}';
    const name=id=>batchMode?'知识点 '+id:id;
    const params='recruitAndCourseId=${courseId}';
    let holdTurn=${holdTurn} && !sessionStorage.msaAttempts;
    window.releaseMsaTurn=()=>{holdTurn=false;};
    const completed=new Set(JSON.parse(sessionStorage.msaCompleted || '[]'));
    const mastery=JSON.parse(sessionStorage.msaMastery || '{}');
    if (recoveryMode){
      mastery[items[0].id]=100;
      for (const point of items.slice(6)) completed.add(point.id);
      window.msaSetMastery=(id,score)=>{mastery[id]=score;sessionStorage.msaMastery=JSON.stringify(mastery);heatmap();};
    }
    if (batchMode) completed.add(items.at(-1).id);
    const seen=globalThis.msaTrace={opened:[],submitted:[],turns:[]};
    const append=(key,value)=>{
      const rows=JSON.parse(sessionStorage.getItem(key) || '[]');
      sessionStorage.setItem(key,JSON.stringify([...rows,value]));
    };
    function backLink(){
      return '<a href="'+heatmapPath+'">返回掌握度</a>';
    }
    function bindBack(){
      body.querySelector('a').onclick=event=>{
        append('msaBack',new URL(location.href).searchParams.get('knowledgeId'));
        // Exercise both a same-document route and a full native page load.
        if (JSON.parse(sessionStorage.msaBack).length % 24===0) return;
        event.preventDefault();
        history.replaceState(null,'',heatmapPath);
        heatmap();
      };
    }
    function heatmap(){
      body.innerHTML='<h1>掌握度热力图</h1><p>'+items.length+' 知识点总数</p><ul>'+items.map(point=>
        '<li class="item-box '+((mastery[point.id] || 0)>=80?'green':'')+'"><div class="item-box-name">'+name(point.id)+'</div></li>').join('')+'</ul>'+
        items.map(point=>'<div class="mastery-box-custom-popover" hidden><div class="custom-content"><strong class="name">'+name(point.id)+'</strong><div class="text">掌握度：<span>'+
          (mastery[point.id]==='unknown'?'—':(mastery[point.id] ?? (completed.has(point.id)?100:0))+'%')+
          '</span><button>提升掌握度</button></div></div></div>').join('');
      const panels=[...document.querySelectorAll('.mastery-box-custom-popover')];
      for(const [i,trigger] of [...document.querySelectorAll('.item-box-name')].entries()){
        trigger.onmouseenter=()=>{panels[i].hidden=false;};
        panels[i].querySelector('button').onclick=()=>{
          if (batchMode && i===4 && !sessionStorage.msaScanResumed) return;
          const id=items[i].id;
          seen.opened.push(id);
          if (batchMode || recoveryMode) append('msaOpened',id);
          history.pushState(null,'','/exam?name='+encodeURIComponent(name(id))+'&knowledgeId='+id+'&'+params);
          exam(id);
        };
      }
    }
    function exam(id){
      const index=items.findIndex(point=>point.id===id);
      const reshuffle=batchMode && sessionStorage.msaReshuffle==='yes';
      let practice=batchMode && index>3 ? [items[index]] : group.slice();
      if (recoveryMode) practice=nativeGroups.slice(index*5,(index+1)*5);
      if (batchMode && index===0) practice.push(practice.at(-1));
      if (reshuffle && index===2) practice.splice(1,1,items.at(-1));
      if (reshuffle) practice.reverse();
      const questions=practice.map(({question})=>!reshuffle || question.type==='judge' ? question : {...question,
        options:question.options.slice().reverse().map((option,i)=>({...option,key:String.fromCharCode(65+i)}))});
      body.innerHTML='<header class="header"><div>测试题目</div><div class="submit">提交</div>'+ (batchMode||recoveryMode?backLink():'') +'</header><div class="left-box">'+questions.map((q,i)=>{
        const type={single:'单选题',multi:'多选题',judge:'判断题'}[q.type];
        const widget=q.type==='multi'?'el-checkbox':'el-radio';
        return '<div class="exam-item" '+(i?'hidden':'')+'><ul class="question-item"><li>'+type+'</li><li>'+(i+1)+'、</li><li>'+q.stem+'</li>'+q.options.map(o=>
          '<li><label'+(recoveryMode?' class="'+widget+'"><span class="'+widget+'__input">':'>')+'<input name="'+i+'" type="'+(q.type==='multi'?'checkbox':'radio')+'" value="'+o.text+'">'+(recoveryMode?'</span>':'')+(q.type==='judge'?'':o.key+'. ')+o.text+'</label></li>').join('')+'</ul></div>';
      }).join('')+'</div><div class="up-btn disabled">上一题</div><div class="next-btn">下一题</div>'+
        '<aside class="answer-card"><h2>答题卡</h2><div>客观题</div><div class="list">'+questions.map((_,i)=>
          '<div class="item '+(i===0?'active':'')+'">'+(i+1)+'</div>').join('')+'</div></aside>';
      const fields=[...body.querySelectorAll('.exam-item')];
      const card=[...body.querySelectorAll('.list .item')];
      const prev=body.querySelector('.up-btn'),next=body.querySelector('.next-btn');
      const form=body.querySelector('.left-box'), url=location.href;
      if (batchMode) {
        bindBack();
        form.addEventListener('change',()=>sessionStorage.msaSelections=String(Number(sessionStorage.msaSelections || '0')+1));
      }
      if (recoveryMode) {
        bindBack();
        form.addEventListener('click',event=>{
          const label=event.target.closest('label');
          if (!label) return;
          event.preventDefault();
          const input=label.querySelector('input');
          append('msaWidgetClicks',{id,page:fields.indexOf(label.closest('.exam-item'))+1,value:input.value});
          if (index===3) return;
          const selected=input.type==='radio' || !label.classList.contains('is-checked');
          setTimeout(()=>{
            if (input.type==='radio') for (const other of label.closest('.exam-item').querySelectorAll('label')) {
              other.classList.remove('is-checked');other.firstElementChild.classList.remove('is-checked');
            }
            label.classList.toggle('is-checked',selected);
            setTimeout(()=>label.firstElementChild.classList.toggle('is-checked',selected),80);
          },130);
        });
      }
      let page=0;
      const turn=direction=>{
        const target=page+direction;
        seen.turns.push({from:page+1,to:target+1,reused:prev===body.querySelector('.up-btn') &&
          next===body.querySelector('.next-btn') && form===body.querySelector('.left-box') && url===location.href});
        if (target<0 || target>=questions.length) return;
        if (holdTurn && page===1 && target===2) {
          card[page].classList.remove('active');
          card[target].classList.add('active');
          setTimeout(()=>{card[target].classList.remove('active');card[page].classList.add('active');},120);
          return;
        }
        fields[page].hidden=true;
        card[page].classList.remove('active');
        page=target;
        card[page].classList.add('active');
        if (batchMode || recoveryMode) queueMicrotask(()=>{fields[target].hidden=false;});
        else setTimeout(()=>{fields[target].hidden=false;},120);
        prev.classList.toggle('disabled',page===0);
        next.classList.toggle('disabled',page===questions.length-1);
      };
      prev.onclick=()=>turn(-1);
      next.onclick=()=>turn(1);
      body.querySelector('.submit').onclick=()=>{
        const correct=fields.filter((field,i)=>{
          const picked=Array.from(field.querySelectorAll(recoveryMode?'label.is-checked input':'input:checked')).map(e=>e.value).sort();
          return JSON.stringify(picked)===JSON.stringify(practice[i].answers.slice().sort());
        }).length;
        seen.submitted.push({id,correct});
        if(correct===questions.length){completed.add(id);sessionStorage.msaCompleted=JSON.stringify([...completed]);}
        const attempts=JSON.parse(sessionStorage.msaAttempts || '[]');
        sessionStorage.msaAttempts=JSON.stringify([...attempts,(batchMode||recoveryMode)?{id,correct,total:questions.length}:{...seen,correct}]);
        if (recoveryMode && (index===2 || index===4)) {
          history.replaceState(null,'',heatmapPath);
          window.msaSetMastery(id,index===2?80:'unknown');
          return;
        }
        if (recoveryMode && index===1) {
          body.innerHTML='<h1>测试结果</h1><div>加载结果…</div>'+backLink();bindBack();
          return;
        }
        body.innerHTML='<h1>测试结果</h1><div>总题数</div><div>'+questions.length+'</div><div>已答对</div><div>'+correct+'</div>'+(batchMode?backLink():'');
        if (recoveryMode) {
          body.innerHTML='<h1>测试结果</h1>'+backLink();bindBack();
          setTimeout(()=>body.insertAdjacentHTML('beforeend','<p>答对 '+correct+' / '+questions.length+' 题</p>'),200);
        } else if (batchMode) bindBack();
      };
    }
    heatmap();
  </script>`;
  const tab=await open('about:blank');
  tab.on('Fetch.requestPaused',async ev=>{
    const requestId=ev.requestId;
    if (ev.request.url===heatmap && ev.request.method==='GET') {
      await tab.send('Fetch.fulfillRequest',{requestId,responseCode:200,responseHeaders:[{name:'Content-Type',value:'text/html; charset=utf-8'},
        {name:'Content-Security-Policy',value:"default-src 'none'; script-src 'unsafe-inline'"}],body:Buffer.from(html).toString('base64')});
    } else await tab.send('Fetch.failRequest',{requestId,errorReason:'BlockedByClient'});
  });
  await tab.send('Fetch.enable',{patterns:[{urlPattern:'*'}]});
  await tab.send('Page.navigate',{url:heatmap});
  const tabId=await wait(()=>evaluate(popup,`chrome.tabs.query({}).then(t=>t.find(x=>x.url===${JSON.stringify(heatmap)})?.id)`));
  const props={tabId,consent:true,consentCourse:courseId};
  await wait(async ()=>(await value('auto-ui',{tabId})).ready);
  assert.match((await send('auto-start',{...props,consentCourse:'another-course'})).error,/未同时确认/);
  await evaluate(tab,'document.querySelector("main").insertAdjacentHTML("afterbegin","<iframe title=验证码></iframe>"); true');
  assert.match((await send('auto-start',props)).error,/人机验证/);
  await evaluate(tab,'document.querySelector("iframe").remove(); true');
  await evaluate(tab,'document.querySelector("main").insertAdjacentHTML("afterbegin","<p>本练习禁止自动化作答</p>"); true');
  assert.match((await send('auto-start',props)).error,/禁止自动化/);
  await evaluate(tab,'document.querySelector("main > p").remove(); true');
  await evaluate(tab,'document.querySelector("main").insertAdjacentHTML("afterbegin","<p>本测试计入课程成绩</p>"); true');
  assert.match((await send('auto-start',props)).error,/计入课程成绩/);
  await evaluate(tab,'document.querySelector("main > p").remove(); true');
  if (recoveryMode) return testRecovery({open,popup,tab,evaluate,wait,value,props,points,heatmap,recoveryQuestions,log});
  if (batchMode) {
    return testBatch({origin,open,popup,tab,evaluate,wait,value,send,log,root,profile,props,points,heatmap});
  }
  const useAPI = apiMode==='ollama' || Boolean(mock);
  const stored = useAPI ? group.slice(1) : group;
  const bank=Object.fromEntries(stored.map(point=>[C.key(point.question),{answers:point.answers}]));
  assert.equal((await value('bank-import',{raw:JSON.stringify({schema:1,bank})})).added,stored.length);
  if (mock) {
    await value('auto-prefs',{baseUrl:mock.url,model:'test-model',apiKey:mock.key});
    assert.equal(Object.hasOwn(await value('auto-prefs-get'),'apiKey'),false);
  } else if (useAPI) {
    const settings={model:'qwen3.5:4b',ollamaOrigin:process.env.MSA_OLLAMA_ORIGIN};
    await value('settings',settings);
    const diagnostic=await value('ollama-test',settings);
    assert.equal(diagnostic.state,'ok',diagnostic.error);
    log('ollama_connection',{model:diagnostic.model,realLocalService:true});
  }
  await value('auto-start',{...props,mode:'api',provider:mock?'compatible':'ollama'});
  if (holdTurn) {
    const paused=await wait(async()=>{
      const {run}=await value('auto-ui',{tabId});
      return run?.state==='paused'&&run;
    },20000);
    assert.match(paused.note,/操作后未观察到预期状态（第 2 题 → 第 3 题）/);
    assert.deepEqual(Object.keys(paused.active.scanned),['1','2']);
    assert.equal(paused.active.intent,null);
    const trace=await evaluate(tab,'globalThis.msaTrace');
    assert.deepEqual(trace.turns.map(turn=>turn.to),[2,3]);
    assert.equal(trace.submitted.length,0);
    await evaluate(tab,'window.releaseMsaTurn(); true');
    await value('auto-start',props);
  }
  const complete=await wait(async()=>{
    const {run}=await value('auto-ui',{tabId});
    if(run?.state==='paused') throw Error(run.note);
    return run?.state==='complete'&&run;
  },95000).catch(async error=>{
    const live=await evaluate(tab,'({path:location.pathname,text:document.body.innerText.slice(0,300),trace:globalThis.msaTrace})');
    const snapshot=await value('auto-ui',{tabId});
    throw Error(error.message+' '+JSON.stringify({live,scanned:Object.keys(snapshot.run?.active?.scanned || {})}));
  });
  assert.equal(Object.keys(complete.done).length,3);
  assert.deepEqual(Object.values(complete.done).map(item=>item.mastery),[100,100,100]);
  assert.ok(Object.values(complete.done).every(item=>item.total===group.length && item.questions.length===group.length));
  if (useAPI) {
    const source=mock?'compatible':'model';
    assert.ok(Object.values(complete.done).every(item=>item.sources[0]===source));
    if (mock) assert.equal(mock.calls.length,4);
    log('provider_pass',{provider:apiMode,modelAnsweredPoints:3,temporaryErrorRetried:Boolean(mock),
      endpoint:mock?'loopback test server':'real local Ollama'});
  }
  assert.equal((await evaluate(tab,'JSON.parse(sessionStorage.msaCompleted)')).length,3);
  const attempts=await evaluate(tab,'JSON.parse(sessionStorage.msaAttempts)');
  assert.equal(attempts.length,points.length);
  for (const [index,attempt] of attempts.entries()) {
    assert.ok(attempt.turns.every(turn=>turn.reused));
    const expected=[2,3,4,5,4,3,2,1,2,3,4,5];
    if (holdTurn && index===0) expected.splice(2,0,3);
    assert.deepEqual(attempt.turns.map(turn=>turn.to),expected);
    assert.equal(attempt.correct,group.length);
    assert.equal(attempt.submitted.length,1);
  }
  assert.equal(await evaluate(tab,'location.pathname'),'/study/mastery');
  log('msa006_native_fixture_pass',{isolated:true,courseBound:true,explicitBanBlocked:true,captchaBlocked:true,mastered:3,
    questionsPerGroup:group.length,turns:attempts.flatMap(attempt=>attempt.turns).length,reusedControls:true,
    returnedToHeatmap:true,recoveredStuckTurn:holdTurn});
  return 1;
};

async function testRecovery({open,popup,tab,evaluate,wait,value,props,points,heatmap,recoveryQuestions,log}) {
  function nativeId(name) {
    let hash=0xcbf29ce484222325n;
    for (const byte of Buffer.from(name)) hash=BigInt.asUintN(64,(hash^BigInt(byte))*0x100000001b3n);
    return 'native-'+hash.toString(16);
  }
  const batch={id:'previously-imported',stage:'answer',round:1,total:176,points:{},questions:{},answers:{},exportPending:false};
  const pointIds=[];
  const active={name:points[0].id,attempt:1,groupId:'old-group',total:5,scanned:{},answers:{},verified:{},
    intent:'previous-submit',result:null,scanSession:'old-session',batchReady:true};
  for (let index=0; index<165; index++) {
    const name=points[index]?.id || 'archived-'+index;
    const id=nativeId(name);
    pointIds.push(id);
    const point=batch.points[id]={name,questionIds:[]};
    const values=batch.answers[id]={};
    for (const [position,entry] of recoveryQuestions.slice(index*5,index*5+5).entries()) {
      const question=Bank.describe(entry.question);
      const key=C.key(question);
      const qid=createHash('sha256').update(key).digest('hex');
      batch.questions[qid]=question;
      point.questionIds.push(qid);
      values[qid]=entry.answers.slice().sort();
      if (index===0) {
        active.id=id;
        active.scanned[position+1]={key,question};
        active.verified[position+1]=key;
        active.answers[key]={answers:values[qid],source:'chat'};
      }
    }
  }
  const key='auto-v2:course:'+props.consentCourse;
  const previous={state:'paused',revision:12,mode:'chat',provider:'ollama',active,done:{},home:heatmap,batch,
    note:'上次提交结果未确认，请打开原结果页后恢复'};
  await evaluate(popup,`chrome.storage.local.set(${JSON.stringify({[key]:previous})}).then(()=>true)`);
  const get=()=>evaluate(popup,`chrome.storage.local.get(${JSON.stringify(key)}).then(row=>row[${JSON.stringify(key)}])`);
  const attempts=()=>evaluate(tab,'JSON.parse(sessionStorage.msaAttempts || "[]")');
  await tab.activate();
  await value('auto-start',{...props,mode:'chat'});
  const snapshot=await wait(async()=>{
    const saved=await get();
    if (saved.state==='paused' && !saved.done[pointIds[5]]) throw Error(saved.note);
    return saved.state==='paused' && saved.done[pointIds[5]] && saved;
  },105000).catch(async error=>{
    const s=await get();
    throw Error(error.message+' '+JSON.stringify({note:s.note,active:s.active?.name,state:s.state,attempts:await attempts(),
      opened:await evaluate(tab,'JSON.parse(sessionStorage.msaOpened || "[]")')}));
  });
  assert.equal(snapshot.done[pointIds[0]].mastery,100);
  assert.equal(snapshot.done[pointIds[0]].intent,'previous-submit');
  assert.equal(snapshot.done[pointIds[0]].correct,null);
  assert.match(snapshot.done[pointIds[0]].notes[0],/上次提交结果未确认/);
  assert.equal(snapshot.done[pointIds[1]].correct,null);
  assert.equal(snapshot.done[pointIds[1]].verifiedBy,'heatmap');
  assert.equal(snapshot.done[pointIds[5]].result.correct,5);
  assert.equal(snapshot.recovery[pointIds[2]].mastery,80);
  assert.ok(snapshot.recovery[pointIds[2]].checkpoint.intent);
  assert.match(snapshot.recovery[pointIds[3]].reason,/选中状态未能核实/);
  assert.equal(snapshot.recovery[pointIds[3]].checkpoint.intent,null);
  assert.equal(snapshot.recovery[pointIds[4]].mastery,null);
  assert.match(snapshot.recovery[pointIds[4]].reason,/未显示明确掌握度/);
  assert.deepEqual((await attempts()).map(row=>row.id),['synthetic-002','synthetic-003','synthetic-005','synthetic-006']);
  const opened=await evaluate(tab,'JSON.parse(sessionStorage.msaOpened)');
  assert.deepEqual(opened,['synthetic-002','synthetic-003','synthetic-004','synthetic-004','synthetic-005','synthetic-006']);
  const clicks=await evaluate(tab,'JSON.parse(sessionStorage.msaWidgetClicks)');
  const selected=clicks.filter(row=>row.id==='synthetic-002');
  assert.equal(new Set(selected.map(row=>[row.page,row.value].join('|'))).size,selected.length);
  log('msa006_recovery_pass',{delayedWidgetState:true,legacyIntentRecovered:true,missingResultRecovered:true,
    greenEightyLeftPending:true,unknownMasteryLeftPending:true,selectionFailureRetriedOnce:true,continuedToNextPoint:true,submissions:4});

  await evaluate(tab,'window.msaSetMastery("synthetic-003",100); true');
  const other=await open('about:blank');
  await other.activate();
  await wait(()=>evaluate(tab,'document.visibilityState==="hidden"'));
  await value('auto-start',{...props,mode:'chat'});
  const resumed=await wait(async()=>{
    const saved=await get();
    return saved.state==='paused' && saved.done[pointIds[2]] && saved;
  },25000).catch(async error=>{
    const saved=await get();
    const view=await value('auto-ui',props);
    const actual=await evaluate(tab,'({path:location.pathname,mastery:sessionStorage.msaMastery})');
    throw Error(error.message+' '+JSON.stringify({note:saved.note,state:saved.state,done:Object.keys(saved.done),
      pending:view.run.pendingPoints,phase:view.phase,owned:view.owned,actual}));
  });
  assert.equal(resumed.done[pointIds[2]].mastery,100);
  assert.equal(resumed.done[pointIds[2]].correct,null);
  assert.ok(resumed.recovery[pointIds[2]].resolvedAt);
  assert.equal((await attempts()).length,4);
  assert.equal(resumed.batch.id,previous.batch.id);
  assert.deepEqual(resumed.batch,previous.batch);
  assert.equal(Object.keys(resumed.batch.points).length,165);
  assert.equal(Object.keys(resumed.batch.questions).length,825);
  log('msa006_recovery_preserved',{batchPoints:165,questions:825,answersPreserved:true,lateHundredReconciled:true,
    backgroundResume:true,duplicateSubmissions:0});
  return 2;
}

async function testBatch({origin,open,popup,tab,evaluate,wait,value,send,log,root,profile,props,points,heatmap}) {
  const eligible=points.length-1;
  const downloads=path.join(profile,'download-check');
  fs.mkdirSync(downloads);
  await root.send('Browser.setDownloadBehavior',{behavior:'allow',downloadPath:downloads});
  const other=await open('about:blank');
  await other.activate();
  await wait(()=>evaluate(tab,'document.visibilityState==="hidden"'));
  const ui=async ()=>(await value('auto-ui',props)).run;
  const openPopup=()=>open(origin+'/popup.html');
  const status=async client=>(await evaluate(client,`chrome.runtime.sendMessage(${JSON.stringify({kind:'auto-ui',...props})})`)).value;
  const read=key=>evaluate(tab,`JSON.parse(sessionStorage.getItem(${JSON.stringify(key)}) || '[]')`);
  const findFile=name=>wait(()=>{
    try { return JSON.parse(fs.readFileSync(path.join(downloads,name),'utf8')); }
    catch { return null; }
  },eligible<10?25000:200000).catch(async error=>{
    const monitor=await openPopup();
    await wait(()=>evaluate(monitor,'Boolean(chrome.runtime?.sendMessage)'));
    const live=await status(monitor);
    const {state,note,active,batch}=live?.run || {};
    throw Error(name+' '+error.message+' '+JSON.stringify({phase:live?.phase,owned:live?.owned,opened:(await read('msaOpened')).length,
      state,note,active:active?.id,returning:active?.returning,scanned:batch?.scanned,exportPending:batch?.exportPending}));
  });

  await value('auto-batch-start',props);
  await wait(async()=>{
    const run=await ui();
    if (run.state==='paused') throw Error(run.note);
    return run.batch?.scanned>=4;
  },35000);
  const stopped=await value('auto-stop',props);
  assert.equal(stopped.state,'stopped');
  assert.ok(stopped.batch.scanned>=4 && stopped.batch.scanned<eligible);
  assert.deepEqual(await read('msaAttempts'),[]);
  await evaluate(tab,'sessionStorage.msaScanResumed="yes"; true');
  await tab.send('Page.navigate',{url:heatmap});
  await wait(async()=>(await value('auto-ui',props)).phase==='mastery');
  assert.equal((await ui()).batch.scanned,stopped.batch.scanned);
  await popup.close();
  const reopened=await openPopup();
  await tab.activate();
  await wait(()=>evaluate(reopened,`typeof refresh==='function' && refresh().then(()=>!document.querySelector('#auto-course').hidden)`));
  assert.equal(await evaluate(reopened,'document.querySelector("[data-id=mode]").value'),'chat');
  await evaluate(reopened,'document.querySelector("#auto-consent").click(); document.querySelector("#auto-start").click(); true');
  await wait(async()=>(await status(reopened)).run.mode==='chat' && (await status(reopened)).run.state!=='stopped');
  await reopened.close();
  await other.activate();

  const exported=await findFile('questions.json');
  assert.equal(exported.schema,2);
  assert.equal(exported.courseId,props.consentCourse);
  assert.equal(exported.points.length,eligible);
  assert.equal(exported.questions.length,eligible);
  const firstPoint=exported.points.find(point=>point.name==='知识点 synthetic-001');
  assert.equal(firstPoint.questionIds.length,5);
  assert.equal(exported.round,1);
  const opened=await read('msaOpened');
  assert.equal(new Set(opened).size,eligible);
  assert.ok(!opened.includes(points.at(-1).id));
  assert.equal(new Set(await read('msaBack')).size,eligible);
  assert.equal(await evaluate(tab,'Number(sessionStorage.msaSelections || 0)'),0);
  assert.deepEqual(await read('msaAttempts'),[]);
  assert.equal(await evaluate(tab,'location.pathname'),'/study/mastery');
  log('msa006_batch_scanned',{coursePoints:points.length,scanned:eligible,already100:1,uniqueQuestions:eligible,
    checkpoint:stopped.batch.scanned,background:true,popupClosed:true,submissions:0,automaticDownload:'questions.json'});

  const grading=new Map(points.map(({question,answers})=>[C.key(question),answers]));
  const build=(data,firstPass=false)=>({schema:2,courseId:data.courseId,batchId:data.batchId,round:data.round,
    points:data.points.map(({id,name,questionIds})=>({pointId:id,answers:questionIds.map(questionId=>{
      const {type,stem,options}=data.questions.find(question=>question.id===questionId);
      let answers=grading.get(C.key({type,stem,options:options.map(text=>({text}))}));
      assert.ok(answers);
      if (firstPass && name.endsWith('002') && type==='single') answers=[options.find(option=>!answers.includes(option))];
      return {questionId,answers};
    }).filter((_,index)=>!(firstPass && name.endsWith('004') && index===0))}))});
  const initial=build(exported,true);
  let bridge=await openPopup();
  await tab.activate();
  await wait(()=>evaluate(bridge,'document.readyState==="complete"'));
  const scopeKey='owner:auto-v2:course:'+props.consentCourse;
  await evaluate(bridge,`chrome.storage.session.remove(${JSON.stringify(scopeKey)}).then(()=>true)`);
  const importMessage=(raw,authorized=true)=>evaluate(bridge,`chrome.runtime.sendMessage(${JSON.stringify({kind:'auto-import',...props,consent:authorized,raw})})`);
  assert.match((await importMessage(JSON.stringify(initial),false)).error,/重新勾选/);
  assert.match((await importMessage(JSON.stringify({...initial,courseId:'wrong-course'}))).error,/课程、批次或轮次/);
  const wrongPoint=structuredClone(initial);
  const foreign=exported.questions.find(question=>!firstPoint.questionIds.includes(question.id));
  wrongPoint.points.find(point=>point.pointId===firstPoint.id).answers[0].questionId=foreign.id;
  assert.match((await importMessage(JSON.stringify(wrongPoint))).error,/错配/);
  assert.equal((await status(bridge)).run.batch.stage,'ready');
  assert.deepEqual(await read('msaAttempts'),[]);
  await evaluate(tab,'sessionStorage.msaReshuffle="yes"; true');
  const answerFile=path.join(downloads,'answers.json');
  fs.writeFileSync(answerFile,JSON.stringify(initial),'utf8');
  const prepareUI=async()=>{
    await tab.activate();
    await wait(()=>evaluate(bridge,`typeof refresh==='function' && refresh().then(()=>!document.querySelector('#auto-course').hidden &&
      !document.querySelector('[data-id=exchange]').hidden)`));
    await evaluate(bridge,'{const field=document.querySelector("#auto-consent");if(!field.checked) field.click();} true');
    await wait(()=>evaluate(bridge,'!document.querySelector("[data-id=import]").disabled'));
  };
  await prepareUI();
  const {root:{nodeId}}=await bridge.send('DOM.getDocument');
  const fileInput=await bridge.send('DOM.querySelector',{nodeId,selector:'[data-id=file]'});
  await bridge.send('DOM.setFileInputFiles',{nodeId:fileInput.nodeId,files:[answerFile]});
  await evaluate(bridge,'document.querySelector("[data-id=import]").click(); true');
  await wait(async()=>{
    const {run}=await status(bridge);
    if (run.state==='paused') throw Error(run.note);
    return run.batch.stage==='answer';
  });
  await bridge.close();
  await other.activate();

  const remaining=await findFile('remaining-questions.json');
  assert.equal(remaining.round,2);
  const firstAttempts=await read('msaAttempts');
  assert.equal(firstAttempts.length,eligible-2);
  assert.equal(firstAttempts.find(row=>row.id==='synthetic-002').correct,3);
  assert.ok(firstAttempts.filter(row=>row.id!=='synthetic-002').every(row=>row.correct===row.total));
  assert.deepEqual(remaining.points.map(point=>point.name).sort(),['知识点 synthetic-002','知识点 synthetic-003','知识点 synthetic-004']);
  assert.match(remaining.points.find(point=>point.name.endsWith('002')).reason,/仅答对/);
  assert.equal(remaining.points.find(point=>point.name.endsWith('003')).questionIds.length,1);
  assert.equal(remaining.points.find(point=>point.name.endsWith('004')).questionIds.length,1);
  assert.equal(await evaluate(tab,'location.pathname'),'/study/mastery');
  log('msa006_batch_answers',{fileImported:true,resumedWithoutStart:true,reshuffled:true,firstPassMastered:eligible-3,
    wrongAnswer:1,newQuestion:1,omittedAnswer:1,automaticDownload:'remaining-questions.json'});

  bridge=await openPopup();
  await prepareUI();
  assert.match((await importMessage(JSON.stringify(initial))).error,/课程、批次或轮次/);
  const fenced='\uFEFF```json\r\n'+JSON.stringify(build(remaining))+'\r\n```';
  await evaluate(bridge,`(() => {const field=document.querySelector('[data-id=raw]'); field.value=${JSON.stringify(fenced)};
    field.dispatchEvent(new Event('input')); document.querySelector('[data-id=import]').click(); return true;})()`);
  const complete=await wait(async()=>{
    const {run}=await status(bridge);
    if (run.state==='paused') throw Error(run.note);
    return run.state==='complete'&&run;
  },35000);
  assert.equal(Object.keys(complete.done).length,eligible);
  assert.ok(Object.values(complete.done).every(row=>row.mastery===100 && row.sources.every(source=>source==='chat')));
  assert.equal((await read('msaCompleted')).length,points.length);
  assert.equal(await evaluate(tab,'location.pathname'),'/study/mastery');
  log('msa006_batch_complete',{pointsAt100:points.length,automatedPoints:eligible,supplementMastered:3,markdownPasteImported:true,
    oldRoundRejected:true,returnedToHeatmap:true});
  return 3;
}
