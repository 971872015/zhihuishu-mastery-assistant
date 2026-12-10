'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const C = require('../extension/core');
const F = require('./fixture');
const Community = require('../extension/community');

async function openFixture({open,popup,evaluate,wait,value}, {points,group,courseId,controls=false,timed=false,analysis=false,reviewQueue=false}) {
  const home = 'https://studywisdomh5.zhihuishu.com/study/mastery?recruitAndCourseId='+courseId;
  const page = `<!doctype html><meta charset="utf-8"><main class="main-container"></main><script>
const home=${JSON.stringify(home)};
const ids=${JSON.stringify(points.map(p=>p.id))};
const group=${JSON.stringify(group)};
const extra=${JSON.stringify(points.at(-1))};
const traceBlockedOpens=${controls};
const timed=${timed};
const enableAnalysis=${JSON.stringify(analysis)};
const reviewQueue=${reviewQueue};
const retryCount={};
const main=document.querySelector('main');
const trace=entry=>sessionStorage.trace=JSON.stringify([...JSON.parse(sessionStorage.trace||'[]'),
  timed?{...entry,at:performance.now()}:entry]);
const scores=JSON.parse(sessionStorage.scores||'{}');
let blockOpen=false;
window.blockMsaOpen=(blocked=true)=>{blockOpen=blocked;};
window.msaExamDelay=0;
window.msaReplacePopover=false;
function heatmap(){
  main.innerHTML='<h1>掌握度热力图</h1><div>'+ids.length+' 知识点总数</div>';
  setTimeout(()=>{
    main.insertAdjacentHTML('beforeend',ids.map(id=>'<li class="item-box"><div class="item-box-name">'+id+'</div></li>'+
      '<div class="mastery-box-custom-popover" hidden><div class="custom-content"><strong class="name">'+id+'</strong>'+
      '<div class="text"><span>'+(scores[id]?.mastery||0)+'%</span><button>提升掌握度</button></div></div></div>').join(''));
    trace({type:'ready'});
    for(const [i,tile] of [...main.querySelectorAll('.item-box-name')].entries()){
      const id=ids[i],popup=tile.parentElement.nextElementSibling;
      const enter=()=>{
        if(blockOpen){if(traceBlockedOpens) trace({type:'blocked-open',id});return;}
        trace({type:'open',id});
        const show=()=>{
          history.pushState(null,'','/exam?name='+id+'&knowledgeId='+id+'&recruitAndCourseId=${courseId}');
          exam(id);
        };
        if(window.msaExamDelay) setTimeout(show,window.msaExamDelay);else show();
      };
      popup.querySelector('button').onclick=enter;
      tile.onmouseenter=()=>{
        if (!window.msaReplacePopover) { popup.hidden=false; return; }
        window.msaReplacePopover=false;
        trace({type:'popover-pending',id});
        setTimeout(()=>{
          const replacement=popup.cloneNode(true);
          replacement.hidden=false;
          replacement.querySelector('button').onclick=enter;
          popup.replaceWith(replacement);
          trace({type:'popover-replaced',id});
        },1800);
      };
    }
  },280);
}
function exam(id){
  if(timed) trace({type:'exam-ready',id});
  const practice = id===extra.id ? [extra,...group.slice(1)] : group;
  main.innerHTML='<div class="exam"><div class="header"><div>测试题目</div><div class="right"><div class="submit">提交</div>'+
    '<div class="close-btn"><img alt="" width="18" height="18"></div></div></div><div class="left-box">'+practice.map(({question:q},i)=>{
      const type={single:'单选题',multi:'多选题',judge:'判断题'}[q.type];
      const options=retryCount[id] ? [...q.options].reverse().map((o,j)=>({...o,key:'ABCDEFGH'[j]})) : q.options;
      return '<div class="exam-item" '+(i?'hidden':'')+'><div>'+type+'</div><div>'+(i+1)+'、</div><div>'+q.stem+(reviewQueue?' '+id:'')+'</div>'+options.map(o=>
        '<div><label><input name="q'+i+'" type="'+(q.type==='multi'?'checkbox':'radio')+'" value="'+o.text+'">'+
        (q.type==='judge'?'':o.key+'. ')+o.text+'</label></div>').join('')+'</div>';
    }).join('')+'</div><div class="up-btn disabled">上一题</div><div class="next-btn">下一题</div>'+
    '<aside class="answer-card">答题卡<div class="list">'+group.map((_,i)=>'<div class="item '+(i===0?'active':'')+'">'+(i+1)+'</div>').join('')+'</div></aside></div>';
  const fields=[...main.querySelectorAll('.exam-item')],card=[...main.querySelectorAll('.item')];
  const prev=main.querySelector('.up-btn'),next=main.querySelector('.next-btn');
  if(timed) main.querySelector('.left-box').onchange=()=>trace({type:'selection',id});
  let index=0;
  const turn=direction=>{
    const target=index+direction;
    if(target<0||target>=fields.length) return;
    if(timed) trace({type:'turn',id});
    fields[index].hidden=true;card[index].classList.remove('active');index=target;
    fields[index].hidden=false;card[index].classList.add('active');
    prev.classList.toggle('disabled',index===0);next.classList.toggle('disabled',index===fields.length-1);
  };
  prev.onclick=()=>turn(-1);next.onclick=()=>turn(1);
  main.querySelector('img').onclick=()=>{trace({type:'exam-close',id});history.back();};
  main.querySelector('.submit').onclick=()=>{
    const selected=fields.map(field=>[...field.querySelectorAll('input:checked')].map(x=>x.value).sort());
    if(enableAnalysis==='paged' && !retryCount[id]) selected[0]=[];
    const correct=fields.filter((field,i)=>JSON.stringify(selected[i])===
      JSON.stringify(practice[i].answers.slice().sort())).length;
    trace({type:'submit',id,correct});
    window.msaResult(id,correct,selected);
  };
}
window.msaResult=(id,correct,selected)=>{
  scores[id]={correct,mastery:correct/group.length*100,selected};sessionStorage.scores=JSON.stringify(scores);
  history.pushState(null,'','/pointOfMastery/c/r/'+id+'/map/exam?nodeName='+id+'&recruitAndCourseId=${courseId}');
  result(id);
};
function result(id){
  main.innerHTML='<div class="point light"><div class="backup"><div class="backup-icon"><svg width="40" height="40" viewBox="0 0 40 40"><path d="M24 20H14" stroke="#604FFD"/></svg></div><div class="backup-title">'+id+'</div></div>'+
    '<div class="point-main"><div class="charts-label-rate">0%</div><div class="charts-label-title">掌握度</div>'+
    '<div class="line1-count"><div class="line1-count-total"><div class="line1-count-total-title">总题数</div><div class="line1-count-total-num">0</div></div>'+
    '<div class="line1-count-total"><div class="line1-count-total-title">已答对</div><div class="line1-count-total-num">0</div></div></div></div></div>';
  main.querySelector('.backup-icon').onclick=()=>{trace({type:'arrow',id});if(id!==ids[2])history.go(-2);};
  setTimeout(()=>{
    const nums=main.querySelectorAll('.line1-count-total-num');
    nums[0].textContent=group.length;nums[1].textContent=scores[id].correct;
    main.querySelector('.charts-label-rate').textContent=scores[id].mastery+'%';
    if(enableAnalysis && scores[id].correct<group.length) {
      const button=document.createElement('button');
      button.textContent='查看作答记录与解析';
      main.querySelector('.point-main').append(button);
      button.onclick=()=>{
        history.pushState(null,'','/examAnalysis?name='+id+'&knowledgeId='+id+'&recruitAndCourseId=${courseId}');
        renderAnalysis(id);
      };
    } else if(id===extra.id && scores[id].correct<group.length) {
      const q=extra.question;
      const type={single:'单选题',multi:'多选题',judge:'判断题'}[q.type];
      const options=q.options.map(option=>option.key+'. '+option.text);
      const expected=q.options.filter(option=>extra.answers.includes(option.text)).map(option=>option.key).join('');
      const review=document.createElement('pre');
      review.textContent=[type,'1、 '+q.stem,...options,'参考答案：'+expected,'答案解析：合成题的审核说明'].join('\\n');
      main.append(review);
    }
    if(timed) trace({type:'score-ready',id});
  },320);
}
function renderAnalysis(id) {
  trace({type:'analysis',id,score:scores[id].mastery,hidden:document.hidden});
  const practice=id===extra.id ? [extra,...group.slice(1)] : group;
  const selected=scores[id].selected;
  const states=[];
  const questions=practice.map(({question:q,answers},i)=>{
      const type={single:'单选题',multi:'多选题',judge:'判断题'}[q.type];
      const correct=JSON.stringify(answers.slice().sort())===JSON.stringify(selected[i]);
      const unanswered=!selected[i].length;
      states.push(unanswered?'':correct?'green':'red');
      const label=q.type==='multi'?'checkbox':'radio';
      const expected=q.options.filter(o=>answers.includes(o.text)).map(o=>q.type==='judge'?o.text:o.key).join('、');
      return '<div class="exam-item"><div class="question-item"><div class="quest-type">'+type+'</div><div class="quest-title">'+
        '<span class="option-index">'+(i+1)+'、</span><p class="option-name">'+q.stem+(reviewQueue?' '+id:'')+'</p></div>'+
        q.options.map(o=>'<label class="el-'+label+' is-disabled '+(selected[i].includes(o.text)?'is-checked':'')+'">'+
          '<span class="el-'+label+'__label"><span>'+(q.type==='judge'?'':o.key+'.')+'</span>'+
          '<span class="preStyle">'+o.text+'</span></span></label>').join('')+
        '<div class="question-result '+(correct||unanswered?'':'error')+'"><p>'+(unanswered?'未作答':correct?'回答正确':'回答错误')+'</p></div>'+
        '<div class="analysis"><p class="html-v-analysis">'+(i===4 && (enableAnalysis==='partial' ||
          reviewQueue && id===ids[1])?'此题需要人工复核。':'正确答案：'+expected+'。')+
        '</p></div></div></div>';
    });
  const paged=enableAnalysis==='paged';
  main.innerHTML='<div class="header"><div class="left"><span class="nodename">'+id+'</span></div>'+
    '<div class="right"><div class="submit"><span>重新答题</span></div></div></div><div class="left-box">'+
    (paged?questions[0]:questions.join(''))+'</div><aside class="answer-card"><div class="list">'+states.map((state,i)=>
      '<div class="item '+state+'">'+(i+1)+'</div>').join('')+'</div></aside>';
  if(paged) {
    const shown=new Set([0]);
    main.querySelectorAll('.answer-card .item').forEach((node,i)=>node.onclick=()=>{
      if(shown.has(i)) return;
      shown.add(i);
      trace({type:'analysis-load',index:i+1,hidden:document.hidden});
      setTimeout(()=>main.querySelector('.left-box').insertAdjacentHTML('beforeend',questions[i]),65);
    });
  }
  main.querySelector('.submit').onclick=()=>{
    trace({type:'retry',id,hidden:document.hidden});
    retryCount[id]=(retryCount[id]||0)+1;
    history.pushState(null,'','/exam?name='+id+'&knowledgeId='+id+'&recruitAndCourseId=${courseId}');
    exam(id);
  };
}
function display(){
  if(location.pathname==='/study/mastery') return heatmap();
  const q=new URL(location.href).searchParams;
  if(location.pathname==='/exam') return exam(q.get('knowledgeId'));
  if(location.pathname==='/examAnalysis') return renderAnalysis(q.get('knowledgeId'));
  result(q.get('nodeName'));
}
window.onpopstate=()=>{trace({type:'history',path:location.pathname});display();};
trace({type:'load',path:location.pathname});display();
</script>`;
  const tab=await open('about:blank');
  let failHeatmap=controls;
  tab.on('Fetch.requestPaused',async event=>{
    const requestId=event.requestId;
    const url = new URL(event.request.url);
    if (event.request.url!==home && !(reviewQueue && url.origin===new URL(home).origin &&
        url.pathname.startsWith('/pointOfMastery/') && url.searchParams.get('recruitAndCourseId')===courseId)) {
      return tab.send('Fetch.failRequest',{requestId,errorReason:'BlockedByClient'});
    }
    if (failHeatmap) {
      failHeatmap=false;
      return tab.send('Fetch.failRequest',{requestId,errorReason:'InternetDisconnected'});
    }
    return tab.send('Fetch.fulfillRequest',{requestId,responseCode:200,responseHeaders:[{name:'Content-Type',value:'text/html; charset=utf-8'},
      {name:'Content-Security-Policy',value:"default-src 'none'; script-src 'unsafe-inline'"}],body:Buffer.from(page).toString('base64')});
  });
  await tab.send('Fetch.enable',{patterns:[{urlPattern:'*'}]});
  const firstLoad = await tab.send('Page.navigate',{url:home});
  if (controls) {
    assert.equal(firstLoad.errorText,'net::ERR_INTERNET_DISCONNECTED');
    assert.equal((await tab.send('Page.navigate',{url:home})).errorText,undefined);
  }
  await tab.activate();
  const tabId=await wait(()=>evaluate(popup,`chrome.tabs.query({}).then(tabs=>tabs.find(tab=>tab.url===${JSON.stringify(home)})?.id)`));
  const props={tabId,consent:true,consentCourse:courseId};
  const read=async()=> (await value('auto-ui',props)).run;
  const trace=()=>evaluate(tab,'JSON.parse(sessionStorage.trace)');
  await wait(async()=>(await value('auto-ui',props)).ready);
  return {tab,props,read,trace};
}

module.exports = async args => {
  const {root,profile,open,popup,evaluate,wait,value,log,snapshot,mode} = args;
  const points = F.course().slice(0,7);
  const group = points.slice(0,5);
  const courseId = 'msa006returnfixture';
  const home = 'https://studywisdomh5.zhihuishu.com/study/mastery?recruitAndCourseId='+courseId;
  const downloads = path.join(profile,'download-check');
  fs.mkdirSync(downloads);
  await root.send('Browser.setDownloadBehavior',{behavior:'allow',downloadPath:downloads});
  const controls = mode==='controls';
  const {tab,props,read,trace} = await openFixture(args,{points,group,courseId,controls});
  if (controls) return verifyControls({open,tab,evaluate,wait,value,props,read,trace,log});
  await wait(()=>evaluate(popup,'refresh().then(()=>!document.querySelector("#auto-consent").disabled)'));
  await snapshot('ready');
  await value('auto-batch-start',props);
  await wait(async()=>{
    const run=await read();
    if(run.state==='paused') throw Error(run.note);
    return run.batch?.stage==='ready';
  },50000);
  await wait(()=>evaluate(popup,'refresh().then(()=>document.querySelector("#auto-summary").textContent.includes("等待导入答案"))'));
  await snapshot('batch');
  const scanned=await trace();
  assert.equal(scanned.filter(row=>row.type==='exam-close').length,7);
  assert.equal(scanned.filter(row=>row.type==='submit').length,0);
  const data=await value('auto-export',props);
  const bank=new Map([...group,points.at(-1)].map(row=>[C.key(row.question),row.answers]));
  const correct=Object.fromEntries(data.questions.map(q=>[q.id,bank.get(C.key({...q,options:q.options.map(text=>({text}))}))]));
  const answers={schema:2,courseId:data.courseId,batchId:data.batchId,round:data.round,points:data.points.map(point=>({pointId:point.id,
    answers:point.questionIds.map(questionId=>({questionId,answers:correct[questionId]}))}))};
  const bad=answers.points.find(row=>row.pointId===data.points.find(point=>point.name===points[6].id).id);
  const badQuestion=data.questions.find(q=>q.stem===points.at(-1).question.stem);
  const badAnswer=bad.answers.find(row=>row.questionId===badQuestion.id);
  badAnswer.answers=[badQuestion.options.find(text=>!badAnswer.answers.includes(text))];
  await evaluate(tab,'window.blockMsaOpen(); true');
  await value('auto-import',{...props,raw:JSON.stringify(answers)});
  const key='auto-v2:course:'+courseId;
  const storage=()=>evaluate(popup,`chrome.storage.local.get(${JSON.stringify(key)}).then(row=>row[${JSON.stringify(key)}])`);
  await value('auto-pause',props);
  const saved=await storage();
  const first=data.points.find(point=>point.name===points[0].id);
  const positions=Object.fromEntries(group.map((row,i)=>{
    const key=C.key(row.question);
    return [i+1,{key,question:{...row.question,options:row.question.options.map(({text})=>({text}))}}];
  }));
  const active={id:first.id,name:first.name,attempt:1,total:5,knowledge:first.name,intent:'prior-recorded-submit',result:null,
    scanned:positions,answers:Object.fromEntries(group.map(row=>[C.key(row.question),{source:'chat',answers:row.answers}]))};
  const paused={...saved,state:'paused',active,note:'旧版停在结果页'};
  await evaluate(popup,`chrome.storage.local.set(${JSON.stringify({[key]:paused})}).then(()=>true)`);
  await evaluate(tab,`window.msaResult(${JSON.stringify(first.name)},5); true`);
  await wait(async()=>(await value('auto-ui',props)).phase==='result');
  await evaluate(tab,'window.blockMsaOpen(false); true');
  await value('auto-start',{...props,mode:'chat'});

  // This point's arrow intentionally does nothing. Its real result must already be persisted before fallback.
  const third=data.points.find(point=>point.name===points[2].id);
  const atFallback=await wait(async()=>{
    const run=await storage();
    if(run.state==='paused') throw Error(run.note);
    return run.active?.id===third.id && run.active.result && run;
  },45000);
  assert.equal(atFallback.active.result.mastery,100);
  assert.equal(atFallback.active.result.correct,5);
  assert.equal(atFallback.done[third.id],undefined);
  const backgroundCover = await open('about:blank');
  await backgroundCover.activate();
  await wait(()=>evaluate(tab,'document.hidden'));
  const end=await wait(async()=>{
    const run=await storage();
    if(run.state==='paused') throw Error(run.note);
    return run.state==='complete' && run;
  },70000).catch(async error=>{throw Error(error.message+' '+JSON.stringify({run:(await read()).note,trace:(await trace()).slice(-15)}));});
  assert.equal(Object.keys(end.done).length,7);
  assert.equal(end.done[first.id].correct,5);
  assert.equal(end.done[first.id].intent,'prior-recorded-submit');
  assert.ok(Object.values(end.done).every(row=>row.mastery===100 && row.result.mastery===100));
  const last=data.points.find(point=>point.name===points[6].id);
  assert.equal(end.batch.points[last.id].issue,undefined);
  assert.ok(Object.values(end.previousResults).some(row=>row.id===last.id && row.result.correct===4 && row.result.mastery===80));
  const after=(await trace()).slice(scanned.length);
  assert.deepEqual(after.filter(row=>row.type==='submit').map(row=>row.id),[...points.slice(1),points.at(-1)].map(point=>point.id));
  assert.ok(!after.some(row=>row.type==='arrow' && row.id===first.name));
  assert.ok(after.some(row=>row.type==='arrow' && row.id===third.name));
  assert.ok(after.some(row=>row.type==='load' && row.path==='/study/mastery'));
  assert.ok(after.some(row=>row.type==='history' && row.path==='/study/mastery'));
  for (const [index,row] of after.entries()) if (row.type==='open') assert.equal(after[index-1]?.type,'ready');
  assert.equal(await evaluate(tab,'location.pathname'),'/study/mastery');
  assert.equal(fs.existsSync(path.join(downloads,'remaining-questions.json')),false);
  log('msa006_return_pass',{nativeExamClose:7,resumeFromResult:true,consecutiveFullLoops:5,mastered:7,
    nativeArrow:true,browserBack:true,savedHeatmapFallback:true,resultCommittedBeforeReturn:true,waitedForHeatmapCards:true,
    lowScoreCorrectedLocally:true,duplicateSubmissions:0});
  const audit = await value('auto-mastery-scan',props);
  assert.equal(audit.counts.mastered,7);
  assert.equal(audit.counts.partial,0);
  assert.equal(audit.points.find(row=>row.id===last.id).mastery,100);
  assert.equal(end.done[last.id].result.correct,5);
  assert.deepEqual(end.batch.revisions[last.id][0].changes[badQuestion.id],
    {before:badAnswer.answers,after:correct[badQuestion.id],source:'platform',method:'explicit'});
  assert.equal((await trace()).filter(row=>row.type==='submit' && row.id===last.name).length,2);
  const contribution = await value('auto-contribute',{...props,rights:true});
  assert.deepEqual(contribution.entries.find(row=>row.question===badQuestion.id),
    await Community.fingerprint(badQuestion.id,points.at(-1).question,correct[badQuestion.id]));
  log('mastery_correction_pass',{before:80,after:100,feedbackMatched:true,historyPreserved:true,background:true,
    correctedContribution:true});
  return 1;
};
module.exports.openFixture = openFixture;
module.exports.verifyMasteryReview = async args=>{
  const {profile,root,popup,evaluate,wait,value,log,connectWorker} = args;
  const points = F.course().slice(0,5);
  const group = points.map((row,i)=>i===4 ? {...row,question:{...row.question,type:'single',
    options:[{key:'A',text:'赤'},{key:'B',text:'青'},{key:'C',text:'白'}]},answers:['青']} : row);
  points[4] = group[4];
  const courseId = 'msa-mastery-review';
  const key = 'auto-v2:course:'+courseId;
  const {tab,props,read,trace} = await openFixture(args,{points,group,courseId,analysis:true,reviewQueue:true});
  const downloads = path.join(profile,'review-downloads');
  fs.mkdirSync(downloads);
  await root.send('Browser.setDownloadBehavior',{behavior:'allow',downloadPath:downloads});
  const questions = {}, catalog = {}, previousResults = {};
  const ids = [];
  const selected = group.map(({answers},i)=>i===4?['赤']:answers);
  let legacy;
  for (const [i,{id:name}] of points.entries()) {
    if (i===4) await evaluate(tab,`window.msaResult(${JSON.stringify(name)},5,${JSON.stringify(group.map(row=>row.answers))}); true`);
    else await evaluate(tab,`window.msaResult(${JSON.stringify(name)},4,${JSON.stringify(selected)}); true`);
    const url = await evaluate(tab,'location.href');
    if (i===2) legacy = url;
    const id = 'native-'+[...Buffer.from(name)].reduce((hash,byte)=>
      BigInt.asUintN(64,(hash^BigInt(byte))*0x100000001b3n),0xcbf29ce484222325n).toString(16);
    ids.push(id);
    const entries = await Promise.all(group.map(async ({question})=>{
      const row = {...question,stem:question.stem+' '+name};
      return [await Community.questionId(row),row];
    }));
    Object.assign(questions,Object.fromEntries(entries));
    catalog[id] = {name,questionIds:entries.map(([qid])=>qid),...(i===1 ? {
      issue:{reason:'旧批次等待解析',questionIds:[]}} : {})};
    previousResults['prior'+i] = {id,name,knowledge:name,result:{at:Date.now(),correct:i===4?5:4,total:5,
      mastery:i===4?100:80,...(i===2 ? {} : {url})}};
  }
  await evaluate(tab,`history.pushState(null,'','/study/mastery?recruitAndCourseId=${courseId}'); dispatchEvent(new PopStateEvent('popstate')); true`);
  const state = {state:'waiting',revision:1,active:null,courseAuthorized:true,
    done:{[ids[0]]:{mastery:100,attempt:7,at:'old-cached-score'}},previousResults,
    batch:{id:courseId,stage:'remaining',round:2,total:5,points:catalog,questions,answers:{}}};
  await evaluate(popup,'chrome.storage.local.set('+JSON.stringify({[key]:state})+')');
  await wait(()=>evaluate(popup,'refresh().then(()=>!document.querySelector("#mastery-scan").disabled)'));
  await evaluate(popup,'document.querySelector("#mastery-scan").click()');
  await wait(()=>evaluate(popup,'document.querySelector("#mastery-queue").textContent.includes("（4）")'));
  await evaluate(popup,`document.querySelector('#mastery-audit-list input[value="${ids[3]}"]').click()`);
  await evaluate(popup,'document.querySelector("#mastery-only-low").click()');
  assert.equal(await evaluate(popup,'document.querySelector("#mastery-queue").textContent'),'开始纠错（3）');
  assert.equal(await evaluate(popup,'document.querySelector("#mastery-queue").disabled'),false);
  assert.equal((await read()).done[ids[0]],undefined);
  assert.equal((await read()).done[ids[4]].mastery,100);
  const worker = await connectWorker();
  const at = previousResults.prior2.result.at;
  // The test supplies exact history rows without granting access to any host browser history.
  await evaluate(worker,`Object.defineProperty(chrome,'history',{configurable:true,value:{
    search:async({startTime,endTime})=>startTime<${at} && endTime>${at} ?
      [{url:${JSON.stringify(legacy.replace(courseId,'sibling-course'))}},{url:${JSON.stringify(legacy)}}] : [],
    getVisits:async()=>[{visitTime:${at}}]}})`);
  await evaluate(popup,'chrome.permissions.request=async()=>true; true');
  await evaluate(popup,'document.querySelector("#mastery-queue").click()');
  const ended = await wait(async()=>{
    const row = await value('auto-ui',props);
    return row.masteryAudit?.counts.mastered===3 && row.run.state==='waiting' && row;
  },65000).catch(async error=>{throw Error(error.message+' '+JSON.stringify({run:await read(),trace:(await trace()).slice(-18)}));});
  assert.equal(ended.masteryAudit.counts.partial,2);
  assert.match(ended.masteryAudit.points.find(row=>row.id===ids[1]).action,/补充错题/);
  const fixed = (await trace()).filter(row=>row.type==='submit');
  assert.deepEqual(fixed.map(row=>[row.id,row.correct]),[[points[0].id,5],[points[2].id,5]]);
  const report = await wait(()=>fs.readdirSync(downloads).find(name=>name==='remaining-questions.json'));
  const file = JSON.parse(fs.readFileSync(path.join(downloads,report),'utf8'));
  assert.deepEqual(file.points.map(point=>point.id),[ids[1]]);
  assert.equal(file.feedback[0].questions[0].explanation,'此题需要人工复核。');
  assert.deepEqual(file.feedback[0].questions[0].rejectedAnswers,[['赤']]);
  const saved = await evaluate(popup,'chrome.storage.local.get('+JSON.stringify(key)+').then(row=>row['+JSON.stringify(key)+'])');
  assert.equal(saved.masteryHistory[ids[0]][0].attempt,7);
  assert.equal(saved.correctionRun.targets.length,3);
  assert.equal(Object.keys(saved.batch.questions).length,25);
  assert.equal(Object.keys(saved.previousResults).length,8);
  log('mastery_review_pass',{automaticRescan:true,representedLow:4,selected:3,corrected:2,unresolved:1,
    uncheckedUntouched:true,oldCompletionPreserved:true,historyScoped:true});
  return 1;
};
module.exports.verifyAnalysis = async args=>{
  const {open,popup,evaluate,wait,value,send,log,connectWorker} = args;
  const wrong = ({question,answers})=>[question.options.find(option=>!answers.includes(option.text)).text];
  const bankSource = 'https://github.com/971872015/mastery-community-bank';
  const worker = await connectWorker();
  const cases = [{score:80,indices:[4]},{score:60,indices:[0,4]},
    {score:20,indices:[0,1,2,4],partial:true}];
  for (const {score,indices,partial} of cases) {
    const group = F.course().slice(0,5).map((row,index)=>({...row,question:{
      ...row.question,stem:row.question.stem+' 校验 '+score+' '+index,
      ...(index===4 ? {type:'single',options:[{key:'A',text:'赤'},{key:'B',text:'青'},{key:'C',text:'白'}]} : {})
    },...(index===4 ? {answers:['青']} : {})}));
    const questionIds = await Promise.all(group.map(({question})=>Community.questionId(question)));
    const questions = Object.fromEntries(group.map(({question},i)=>[questionIds[i],question]));
    const wrongCommunity = await Community.fingerprint(questionIds[4],group[4].question,wrong(group[4]));
    const courseId = 'msa-analysis-'+score;
    const key = 'auto-v2:course:'+courseId;
    const {tab,props,read,trace} = await openFixture(args,{points:[group[0]],group,courseId,
      analysis:partial?'partial':score===60?'paged':true});
    const pointId = 'native-'+[...Buffer.from(group[0].id)].reduce((hash,byte)=>
      BigInt.asUintN(64,(hash^BigInt(byte))*0x100000001b3n),0xcbf29ce484222325n).toString(16);
    const answers = Object.fromEntries(group.map((row,i)=>[questionIds[i],indices.includes(i)?wrong(row):row.answers]));
    const home = 'https://studywisdomh5.zhihuishu.com/study/mastery?recruitAndCourseId='+courseId;
    const state = {state:partial?'waiting':'paused',revision:1,active:null,done:{},home,
      batch:{id:courseId,stage:partial?'remaining':'answer',round:1,total:1,
      points:{[pointId]:{name:group[0].id,questionIds}},questions,answers:{[pointId]:answers}}};
    const storage = {[key]:state};
    if (score===80) storage['community-cache-v1'] = {source:bankSource,version:7,
      shards:{[questionIds[4].slice(0,2)]:{entries:[wrongCommunity]}}};
    await evaluate(popup,'chrome.storage.local.set('+JSON.stringify(storage)+')');
    if (score===80) {
      await evaluate(worker,'communityLoad = null');
      assert.equal((await value('community-status')).version,7);
    }
    if (partial) {
      const chosen = group.map((row,i)=>indices.includes(i)?wrong(row):row.answers);
      await evaluate(tab,'window.msaResult('+JSON.stringify(group[0].id)+',1,'+JSON.stringify(chosen)+')');
      await wait(async()=>(await value('auto-ui',props)).phase==='result');
    }
    const cover = await open('about:blank');
    if (partial) {
      await tab.activate();
      await wait(()=>evaluate(popup,'refresh().then(()=>autoStatus?.phase==="result" && autoStatus?.canStart)'));
      assert.equal(await evaluate(popup,'document.querySelector("#auto-start").disabled'),true);
      await evaluate(popup,'document.querySelector("#auto-consent").click()');
      await wait(()=>evaluate(popup,'!document.querySelector("#auto-start").disabled'));
      assert.equal((await value('auto-ui',props)).courseAuthorized,true);
      await evaluate(popup,'document.querySelector("#auto-start").click()');
      await cover.activate();
    } else {
      await cover.activate();
      await value('auto-start',props);
    }
    await wait(()=>evaluate(tab,'document.hidden'));
    const after = await wait(async()=>{
      const run = await read();
      if (run.state==='paused') throw Error(run.note);
      if (!partial && run.state==='waiting') throw Error(JSON.stringify({note:run.note,events:await trace()}));
      return run.state===(partial?'waiting':'complete') &&
        (!partial || (await trace()).some(row=>row.type==='analysis')) && run;
    },45000).catch(async error=>{
      const run = await read();
      throw Error(JSON.stringify({error:error.message,score,state:run.state,note:run.note,events:await trace()}));
    });
    const events = await trace();
    assert.deepEqual(events.filter(row=>row.type==='analysis').map(row=>[row.score,row.hidden]),[[score,true]]);
    if (partial) {
      assert.equal(events.filter(row=>row.type==='retry').length,0);
      const file = await value('auto-export',props);
      assert.deepEqual(file.questions.map(q=>q.id),[questionIds[4]]);
      assert.equal(file.feedback[0].questions[0].explanation,'此题需要人工复核。');
      const invalid = {...file.answerFormat.example,points:[{pointId,answers:[{questionId:questionIds[4],answers:wrong(group[4])}]}]};
      assert.match((await send('auto-import',{...props,raw:JSON.stringify(invalid)})).error,/平台已判错/);
      const corrected = {...invalid,points:[{pointId,answers:[{questionId:questionIds[4],answers:group[4].answers}]}]};
      await value('auto-import',{...props,raw:JSON.stringify(corrected)});
      await wait(async()=>(await read()).done[pointId]?.mastery===100,40000);
      assert.deepEqual((await trace()).filter(row=>row.type==='submit').map(row=>row.correct),[5]);
    } else {
      assert.equal(after.done[pointId].mastery,100);
      assert.equal(events.filter(row=>row.type==='retry' && row.hidden).length,1);
      assert.deepEqual(events.filter(row=>row.type==='submit').map(row=>row.correct),[score/20,5]);
    }
    const saved = await evaluate(popup,'chrome.storage.local.get('+JSON.stringify([key,'correction-queue-v1','rejected-answers-v1'])+')');
    const validation = saved[key].batch.points[pointId].validation;
    for (const [i,id] of questionIds.entries()) {
      assert.equal(validation[id].state,indices.includes(i)?'corrected':'correct');
      assert.deepEqual([...validation[id].answers].sort(),[...group[i].answers].sort());
    }
    if (score===80) {
      const sharing = await value('correction-status',props);
      assert.equal(sharing.enabled,false);
      assert.equal(sharing.counts.queued,1);
      assert.equal(sharing.counts.submitted,0);
      const [entry] = Object.values(saved['correction-queue-v1']);
      assert.equal(entry.data.previousAnswer,wrongCommunity.answer);
      assert.equal(entry.data.catalogVersion,7);
      assert.deepEqual(Object.keys(entry.data).sort(),
        ['catalogVersion','previousAnswer','question','replacement','schema','verification']);
    }
    if (score===60) {
      assert.deepEqual(events.filter(row=>row.type==='analysis-load').map(row=>row.index),[2,3,4,5]);
      assert.equal(saved['rejected-answers-v1'][questionIds[0]],undefined);
      assert.equal(saved[key].batch.points[pointId].failed.feedback[questionIds[0]].status,'unanswered');
    }
    log('analysis_pass',{score,corrected:100,background:true,unresolvedExport:partial?1:0,sharingOff:score===80,
      ...(score===60 ? {lazyAnalysisPages:4,blankWasNotRejected:true} : {}),
      ...(partial ? {popupStart:true,authorizedAfterNavigation:true} : {})});
  }
  return cases.length;
};

async function verifyControls({open,tab,evaluate,wait,value,props,read,trace,log}) {
  await evaluate(tab,`(() => {
    document.querySelector('.item-box-name').dispatchEvent(new MouseEvent('mouseenter'));
    document.querySelector('.mastery-box-custom-popover button').click();
    document.querySelector('.exam-item > div:nth-child(3)').textContent='请计算总题数，并确认已答对的题量。';
    return true;
  })()`);
  const phase = (await value('auto-ui',props)).phase;
  assert.equal(phase,'exam','ordinary question text must not classify the page as a result');
  await evaluate(tab,'history.back(); true');
  await wait(async()=>(await value('auto-ui',props)).phase==='mastery' && (await value('auto-ui',props)).ready);

  const other = await open('about:blank');
  await other.activate();
  await wait(()=>evaluate(tab,'document.visibilityState==="hidden"'));
  await evaluate(tab,'window.blockMsaOpen(true); true');
  await value('auto-batch-start',props);
  const started = await wait(async()=>{
    const run = await read();
    return (await trace()).some(row=>row.type==='blocked-open') && run.state==='running' && run.active && run;
  });
  const paused = await value('auto-pause',props);
  assert.equal(paused.state,'paused');
  assert.equal(paused.revision,started.revision+1);
  assert.deepEqual(paused.active,started.active);
  const pausedTrace = await trace();
  await new Promise(resolve=>setTimeout(resolve,1250));
  assert.deepEqual(await trace(),pausedTrace);
  assert.equal((await read()).state,'paused');

  await value('auto-start',props);
  const timedOut = await wait(async()=>{
    const run = await read();
    return run.state==='paused' && run;
  },25000);
  assert.equal(timedOut.active.id,paused.active.id);
  assert.match(timedOut.note,/未观察到预期状态/);
  const stopped = await value('auto-stop',props);
  assert.equal(stopped.state,'stopped');
  assert.deepEqual(stopped.active,timedOut.active);
  await evaluate(tab,'window.blockMsaOpen(false); true');
  const stoppedTrace = await trace();
  await new Promise(resolve=>setTimeout(resolve,1250));
  assert.deepEqual(await trace(),stoppedTrace);

  await evaluate(tab,`document.querySelectorAll('.mastery-box-custom-popover').forEach(popup=>popup.hidden=true);
    window.msaReplacePopover=true; true`);
  await value('auto-start',props);
  const recovered = await wait(async()=>{
    const run = await read();
    if (run.state==='paused') throw Error(run.note);
    return run.batch?.stage==='ready' && run;
  },75000);
  assert.equal(recovered.batch.scanned,7);
  assert.equal(recovered.active,null);
  assert.equal((await trace()).filter(row=>row.type==='submit').length,0);
  const entries=await trace();
  const replacement=entries.findIndex(row=>row.type==='popover-replaced');
  assert.ok(replacement>0 && entries.slice(replacement+1).some(row=>
    row.type==='open' && row.id===entries[replacement].id));
  assert.equal(await evaluate(tab,'location.pathname'),'/study/mastery');
  log('controls_pass',{networkLoadRecovered:true,examWithResultWords:true,background:true,pausedWithoutAction:true,
    navigationTimeoutPaused:true,stoppedWithoutAction:true,checkpointResumed:true,replacedPopover:true,scanned:7,submissions:0});
  return 1;
}
