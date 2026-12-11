'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const Scheduler = require('../extension/scheduler');

function manualClock() {
  let now = 0;
  let timers = [];
  const pacer = Scheduler.create({now:()=>now,sleep:ms=>new Promise(resolve=>timers.push({at:now+ms,resolve}))});
  const settle = () => new Promise(setImmediate);
  async function jump(at) {
    now = at;
    const ready = timers.filter(timer=>timer.at<=at);
    timers = timers.filter(timer=>timer.at>at);
    for (const {resolve} of ready) resolve();
    await settle();
  }
  return {pacer,jump,settle};
}

test('rate changes recalculate an in-flight delay, including a slower setting', async () => {
  const {pacer,jump,settle} = manualClock();
  pacer.configure(0.25);
  const first = pacer.wait('point',()=>true);
  await jump(100);
  pacer.configure(2);
  assert.equal(await first,true);

  let finished = false;
  const second = pacer.wait('point',()=>true).then(value=>{finished = value;});
  await jump(140);
  pacer.configure(0.25);
  await settle();
  await jump(819);
  assert.equal(finished,false);
  await jump(820);
  await second;
  assert.equal(finished,true);
});

test('cancellation interrupts a pending action and clears its ETA', async () => {
  const {pacer} = manualClock();
  pacer.configure(0.25);
  pacer.observe('course-scan','point-a',5,'scan');
  const waiting = pacer.wait('return',()=>true);
  assert.ok(pacer.status().remainingMs>0);
  pacer.cancel();
  assert.equal(await waiting,false);
  assert.equal(pacer.status().remainingMs,null);
});

test('adaptive rate is bounded and recovers with confirmed actions', () => {
  const {pacer} = manualClock();
  assert.equal(pacer.status().effective,1);
  for (const rate of [0.25,0.5,0.75,1,1.5,2,1.37]) assert.equal(Scheduler.validRate(rate),true);
  for (const rate of [0.24,2.01,'1',NaN,Infinity]) assert.equal(Scheduler.validRate(rate),false);
  pacer.configure(1.5);
  pacer.observe('course-answer','point-a',10,'answer');
  const eta = pacer.status().remainingMs;
  pacer.slow();
  assert.deepEqual(pacer.status(),{effective:0.75,slowed:true,remainingMs:10*(2000+1100/0.75)});
  pacer.slow();
  pacer.slow();
  assert.equal(pacer.status().effective,0.25);
  for (let i=0;i<12;i++) pacer.confirmed();
  assert.deepEqual(pacer.status(),{effective:1.5,slowed:false,remainingMs:eta});
});
