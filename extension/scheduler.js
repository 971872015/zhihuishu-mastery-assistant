/* Paces native interactions. Readiness checks use their own deadlines. */
(function (root) {
'use strict';

const minimum = 0.25;
const maximum = 2;
const defaultRate = 1;
const intervals = {point:180, turn:90, answer:100, return:160};
const validRate = value => typeof value==='number' && Number.isFinite(value) && value>=minimum && value<=maximum;

function create({now = () => performance.now(), sleep = ms => new Promise(resolve=>setTimeout(resolve,ms))} = {}) {
  let rate = defaultRate;
  let backoff = 0;
  let stable = 0;
  let notify;
  let epoch = 0;
  let progress;
  const effective = () => Math.max(minimum,rate / 2**backoff);

  function configure(value) {
    const next = validRate(value) ? value : defaultRate;
    if (rate === next) return;
    rate = next;
    notify?.();
  }
  function cancel() {
    epoch++;
    progress = undefined;
    notify?.();
  }
  function slow() {
    backoff = Math.min(backoff+1,3);
    stable = 0;
    notify?.();
  }
  function confirmed() {
    if (backoff && ++stable===4) {
      backoff--;
      stable = 0;
      notify?.();
    }
  }
  function resetBackoff() {
    backoff = 0;
    stable = 0;
    notify?.();
  }

  async function wait(action, current) {
    const started = now();
    const startedEpoch = epoch;
    const base = intervals[action];
    while (startedEpoch===epoch && current()) {
      const elapsed = now()-started;
      const remaining = base/effective()-elapsed;
      if (remaining<=0) {
        if (progress?.point) {
          progress.paced += elapsed;
          progress.base += base;
        }
        return true;
      }
      const changed = new Promise(resolve=>{notify = resolve;});
      try { await Promise.race([changed,sleep(Math.ceil(remaining))]); }
      finally { notify = undefined; }
    }
    return false;
  }

  function observe(scope, point, remaining, phase) {
    const at = now();
    if (progress?.scope !== scope) progress = {scope,point:null,remaining:0,phase};
    if (point !== progress.point) {
      if (progress.point && progress.base) {
        const sample = {base:progress.base,fixed:Math.max(0,at-progress.started-progress.paced)};
        const previous = progress.average;
        progress.average = previous ? {base:(3*previous.base+sample.base)/4,fixed:(3*previous.fixed+sample.fixed)/4} : sample;
      }
      Object.assign(progress,{point,started:at,base:0,paced:0});
    }
    progress.remaining = remaining;
  }
  function status() {
    const speed = effective();
    let remainingMs = null;
    if (progress?.remaining) {
      const sample = progress.average || (progress.phase==='scan' ? {base:550,fixed:1500} : {base:1100,fixed:2000});
      const perPoint = sample.fixed+sample.base/speed;
      const elapsed = progress.point ? Math.min(perPoint, now()-progress.started) : 0;
      remainingMs = Math.max(1000,progress.remaining*perPoint-elapsed);
    }
    return {effective:speed,slowed:speed<rate,remainingMs};
  }

  return {configure,cancel,slow,confirmed,resetBackoff,wait,observe,status,epoch:()=>epoch};
}

const api = {minimum,maximum,defaultRate,validRate,create};
if (typeof module !== 'undefined') module.exports = api;
else root.MSAScheduler = api;
})(globalThis);
