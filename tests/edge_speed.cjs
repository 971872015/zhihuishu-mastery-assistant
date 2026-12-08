'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {performance} = require('node:perf_hooks');
const Core = require('../extension/core');
const fixture = require('./fixture');
const {openFixture} = require('./edge_return.cjs');

const presets = [0.25,0.5,0.75,1,1.5,2];
const custom = 1.25;

async function selectSpeed({evaluate,popup,value,wait},rate) {
  await wait(()=>evaluate(popup,'!document.querySelector("#operation-speed").disabled'));
  await evaluate(popup,`(() => {
    const select = document.querySelector('#operation-speed');
    select.value = ${JSON.stringify(presets.includes(rate) ? String(rate) : 'custom')};
    select.dispatchEvent(new Event('change'));
    if (select.value==='custom') {
      document.querySelector('#speed-multiplier').value = ${rate};
      document.querySelector('#custom-speed').requestSubmit();
    }
    return true;
  })()`);
  return wait(async()=>{
    const {speed} = await value('auto-ui');
    return speed.rate===rate && speed;
  });
}

function answersFor(batch,group) {
  const answers = new Map(group.map(({question,answers})=>[Core.key(question),answers]));
  return JSON.stringify({schema:2,courseId:batch.courseId,batchId:batch.batchId,round:batch.round,points:batch.points.map(point=>({
    pointId:point.id,answers:point.questionIds.map(questionId=>{
      const question = batch.questions.find(row=>row.id===questionId);
      const matching = answers.get(Core.key({...question,options:question.options.map(text=>({text}))}));
      assert.ok(matching);
      return {questionId,answers:matching};
    })
  }))});
}

async function pauseDuringPacing({args,props,read,trace}) {
  const {value,wait,log} = args;
  const pending = await wait(async()=>{
    const run = await read();
    return run.state==='running' && run.active && run;
  });
  assert.equal((await trace()).filter(row=>row.type==='open').length,0);
  const started = performance.now();
  const paused = await value('auto-pause',props);
  const responseMs = Math.round(performance.now()-started);
  assert.equal(paused.state,'paused');
  assert.equal(paused.revision,pending.revision+1);
  assert.deepEqual(paused.active,pending.active);
  await new Promise(resolve=>setTimeout(resolve,800));
  assert.equal((await trace()).filter(row=>row.type==='open').length,0);
  const resumed = await value('auto-start',props);
  assert.equal(resumed.revision,paused.revision+1);
  assert.equal(resumed.active.id,paused.active.id);
  log('speed_pause_pass',{configured:0.25,responseMs,canceledPendingClick:true,resumedCheckpoint:true});
}

async function verifyAdaptivePacing({args,tab,props,read,trace,revision}) {
  const {evaluate,popup,wait,value,log} = args;
  const slowed = await wait(async()=>{
    const status = await value('auto-ui',props);
    return status.pace?.slowed && status;
  },12000);
  assert.equal(slowed.run.revision,revision);
  assert.equal(slowed.speed.rate,2);
  assert.equal(slowed.pace.effective,1);
  assert.ok(slowed.pace.remainingMs>0);
  assert.equal((await trace()).some(row=>row.type==='selection'),false);
  await wait(()=>evaluate(popup,`refresh().then(()=> {
    const text = document.querySelector('#operation-status').textContent;
    return text.includes('自动降速') && text.includes('预计');
  })`));
  await selectSpeed(args,1.5);
  const changed = await wait(async()=>{
    const status = await value('auto-ui',props);
    return status.pace?.effective===0.75 && status;
  });
  assert.equal(changed.run.revision,revision);
  assert.equal(changed.run.state,'running');
  await selectSpeed(args,2);
  assert.equal((await read()).revision,revision);
  assert.ok(await evaluate(tab,'window.msaExamDelay===4000'));
  log('speed_live_pass',{adaptedFrom:2,effective:1,liveEffective:0.75,etaVisible:true,taskRevisionUnchanged:true});
}

async function exercise(args) {
  const {root,profile,popup,evaluate,value,send,wait,log} = args;
  const downloads = path.join(profile,'speed-downloads');
  fs.mkdirSync(downloads);
  await root.send('Browser.setDownloadBehavior',{behavior:'allow',downloadPath:downloads});
  assert.deepEqual((await value('auto-ui')).speed,{rate:1,revision:0});
  assert.match((await send('operation-speed-set',{rate:2.01})).error,/0\.25× 到 2\.0×/);
  const measured = new Map();
  for (const [caseIndex,rate] of [...presets,custom].entries()) {
    const group = fixture.course(undefined,3).map(row=>({
      ...row,question:{...row.question,stem:'速度验证 '+caseIndex+' · '+row.question.stem}
    }));
    const courseId = 'msa-speed-fixture-'+caseIndex;
    const {tab,props,read,trace} = await openFixture(args,{points:group.slice(0,1),group,courseId,timed:true});
    await selectSpeed(args,rate);
    assert.equal(await evaluate(popup,'document.querySelector("#operation-speed").value'),
      presets.includes(rate) ? String(rate) : 'custom');
    if (rate===2) {
      await evaluate(tab,'document.querySelector("main").insertAdjacentHTML("afterbegin","<iframe title=验证码></iframe>"); true');
      assert.match((await send('auto-batch-start',props)).error,/人机验证/);
      assert.equal((await trace()).some(row=>row.type==='open'),false);
      await evaluate(tab,'document.querySelector("iframe").remove(); true');
    }
    await value('auto-batch-start',props);
    if (rate===0.25) await pauseDuringPacing({args,props,read,trace});
    await wait(async()=>{
      const run = await read();
      if (run.state==='paused') throw Error(run.note);
      return run.batch?.stage==='ready';
    },35000);
    assert.equal((await trace()).filter(row=>row.type==='submit').length,0);
    const batch = await value('auto-export',props);
    assert.equal(batch.points.length,1);
    assert.equal(batch.questions.length,group.length);
    if (rate===2) await evaluate(tab,'window.msaExamDelay=4000; true');
    const imported = await value('auto-import',{...props,raw:answersFor(batch,group)});
    if (rate===2) await verifyAdaptivePacing({args,tab,props,read,trace,revision:imported.revision});
    const finished = await wait(async()=>{
      const run = await read();
      if (run.state==='paused') throw Error(run.note);
      return run.state==='complete' && run;
    },50000);
    assert.equal(finished.batch.scanned,1);
    assert.equal(Object.keys(finished.done).length,1);
    const [record] = Object.values(finished.done);
    assert.equal(record.mastery,100);
    assert.equal(record.result.correct,group.length);
    const events = await trace();
    const submissions = events.filter(row=>row.type==='submit');
    assert.equal(submissions.length,1);
    assert.equal(submissions[0].correct,group.length);
    const scored = events.find(row=>row.type==='score-ready');
    const returned = events.find(row=>row.type==='arrow');
    assert.ok(returned.at>=scored.at,'return must wait for the delayed result fields');
    assert.equal(await evaluate(tab,'location.pathname'),'/study/mastery');
    const exam = events.filter(row=>row.type==='exam-ready').at(-1);
    measured.set(rate,submissions[0].at-exam.at);
    log('speed_loop_pass',{rate,scanned:1,questions:group.length,submissions:1,mastery:100,
      answerWindowMs:Math.round(measured.get(rate))});
    await tab.close();
  }
  assert.ok(measured.get(0.25)>measured.get(1.5)+500,'paced operations must be observably slower at 0.25×');
  return measured.size;
}

async function restart({evaluate,popup,value,wait,log}) {
  const status = await value('auto-ui');
  assert.equal(status.speed.rate,custom);
  await wait(()=>evaluate(popup,`document.querySelector('#operation-speed').value==='custom' &&
    document.querySelector('#speed-multiplier').valueAsNumber===${custom}`));
  log('speed_restart_pass',{rate:custom,profileRestarted:true});
  return 1;
}

module.exports = {exercise,restart};
