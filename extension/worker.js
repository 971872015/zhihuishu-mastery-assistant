importScripts('core.js', 'study.js', 'auth-recovery.js', 'bank.js', 'community.js', 'community-corrections.js', 'analysis-inference.js',
  'scheduler.js', 'auto-batch.js', 'auto-worker.js');

const local = chrome.storage.local;
const session = chrome.storage.session;
const localReady = (async ()=>{
  await local.setAccessLevel({accessLevel:'TRUSTED_CONTEXTS'});
  await local.remove(['settings','ollama-test','auto-api-v2']);
})();
const read = async (area,key) => (await area.get(key))[key];
const write = (area,key,value) => area.set({[key]:value});
const communityKey = 'community-cache-v1';
const speedKey = 'operation-speed-v1';
const practiceAlarm = 'practice-recovery';
const correctionAlarm = 'community-corrections';
const correctionChoices = 'correction-sharing-v1';
const correctionQueue = 'correction-queue-v1';
const credentialKey = 'correction-github-session';
let communityLoad;
let synchronization;
let mutations = Promise.resolve();
let speedLoad;
let uploading;

function serialize(work) {
  const next = mutations.then(work);
  mutations = next.catch(()=>{});
  return next;
}

async function queueCorrections(course,proposals) {
  if (!proposals.length) return;
  const queue = await read(local,correctionQueue) || {};
  let changed = false;
  for (const {old,newEntry} of proposals) {
    const data = MSACorrections.proposal(old,newEntry);
    if (!data) continue;
    const id = [data.question,data.previousAnswer,data.replacement.answer].join('.');
    if (!queue[id]) {
      queue[id] = {course,data,attempts:0,state:'queued'};
      changed = true;
    }
  }
  if (changed) await write(local,correctionQueue,queue);
  await armCorrections();
}

async function armCorrections() {
  const [choices,queue,credentials] = await Promise.all([
    read(local,correctionChoices),read(local,correctionQueue),read(session,credentialKey)
  ]);
  if (credentials && Object.values(queue || {}).some(row=>choices?.[row.course] && row.state==='queued') &&
      await chrome.permissions.contains({origins:[MSACorrections.origin]})) {
    if (!await chrome.alarms.get(correctionAlarm)) await chrome.alarms.create(correctionAlarm,{periodInMinutes:0.5});
  } else await chrome.alarms.clear(correctionAlarm);
}

async function correctionStatus(course) {
  const [choices,queue,credentials] = await Promise.all([
    read(local,correctionChoices),read(local,correctionQueue),read(session,credentialKey)
  ]);
  const counts = {queued:0,submitted:0,closed:0,stale:0,blocked:0};
  for (const row of Object.values(queue || {})) if (row.course===course) counts[row.state]++;
  return {enabled:Boolean(choices?.[course]),account:credentials?.account || '',counts};
}

async function setCorrection(message,course) {
  const {enabled,account,token} = message;
  if (!course) throw Error('请在当前获准课程设置贡献授权');
  const choices = await read(local,correctionChoices) || {};
  if (!enabled) delete choices[course];
  else choices[course] = true;
  if (token && (!MSACorrections.accountName.test(account) || !MSACorrections.tokenFormat.test(token))) {
    throw Error('GitHub 账号或提交令牌格式有误');
  }
  if (token && !await chrome.permissions.contains({origins:[MSACorrections.origin]})) {
    throw Error('GitHub API 权限未授予，贡献仍保存在本地');
  }
  await write(local,correctionChoices,choices);
  if (token) {
    await write(session,credentialKey,{account,token});
    const queue = await read(local,correctionQueue) || {};
    for (const row of Object.values(queue)) {
      if (row.course===course && row.state==='blocked') {
        row.state = 'queued';
        row.attempts = row.after = 0;
      }
    }
    await write(local,correctionQueue,queue);
  }
  await armCorrections();
  return correctionStatus(course);
}

async function uploadOneCorrection() {
  const choices = await read(local,correctionChoices);
  const credentials = await read(session,credentialKey);
  if (!credentials || !await chrome.permissions.contains({origins:[MSACorrections.origin]})) return;
  const jobs = Object.entries(await read(local,correctionQueue) || {});
  const job = jobs.find(([,row])=>row.state==='queued' && choices?.[row.course] && !(row.after>Date.now()));
  if (!job) return;
  const [id,row] = job;
  const allowed = async()=>Boolean((await read(local,correctionChoices))?.[row.course]) &&
    (await read(session,credentialKey))?.token===credentials.token &&
    await chrome.permissions.contains({origins:[MSACorrections.origin]});
  let result;
  try {
    const saved = (await community()).cache;
    const current = await MSACommunity.synchronize(MSACorrections.official,saved);
    const existing = MSACommunity.index(current).get(row.data.question);
    result = MSACorrections.matches(existing,row.data) && current.version>=row.data.catalogVersion ?
      await MSACorrections.submit(row.data,{...credentials,allowed}) : {state:'stale'};
  } catch (error) {
    if (error.disabled) return;
    const attempts = row.attempts+1;
    const state = error.conflict ? 'stale' : [401,403,404,422].includes(error.status) || attempts>=5 ? 'blocked' : 'queued';
    result = {state,attempts,after:Date.now()+30000*2**attempts};
  }
  await serialize(async()=>{
    const queue = await read(local,correctionQueue) || {};
    if (queue[id]?.state==='queued') await write(local,correctionQueue,{...queue,[id]:{...queue[id],...result}});
  });
}

function speed() {
  speedLoad ??= read(local,speedKey).then(value=>MSAScheduler.validRate(value?.rate) && Number.isSafeInteger(value.revision) ?
    value : {rate:MSAScheduler.defaultRate,revision:0}).catch(error=>{speedLoad = null;throw error;});
  return speedLoad;
}

async function setSpeed(rate) {
  if (!MSAScheduler.validRate(rate)) throw Error('倍速须在 0.25× 到 2.0× 之间');
  const previous = await speed();
  if (rate===previous.rate) return previous;
  const next = {rate,revision:previous.revision+1};
  await write(local,speedKey,next);
  speedLoad = Promise.resolve(next);
  const tabs = await chrome.tabs.query({url:'https://studywisdomh5.zhihuishu.com/*'}).catch(()=>[]);
  for (const {id} of tabs) chrome.tabs.sendMessage(id,{kind:'operation-speed',speed:next},{frameId:0}).catch(()=>{});
  return next;
}

function prepare(cache) {
  return {cache, entries:MSACommunity.index(cache)};
}

function community() {
  communityLoad ??= read(local,communityKey).then(prepare).catch(error=>{
    communityLoad = null;
    throw error;
  });
  return communityLoad;
}

function communityStatus({cache,entries}) {
  return {source:cache?.source ?? '',version:cache?.version ?? null,updatedAt:cache?.updatedAt ?? null,count:entries.size};
}

async function syncCommunity(source) {
  if (synchronization) throw Error('社区库正在同步');
  synchronization = (async ()=>{
    const previous = await community();
    const cache = await MSACommunity.synchronize(source,previous.cache);
    if (cache === previous.cache) return communityStatus(previous);
    await write(local,communityKey,cache);
    const next = prepare(cache);
    communityLoad = Promise.resolve(next);
    return communityStatus(next);
  })();
  try { return await synchronization; }
  finally { synchronization = null; }
}

async function armRecovery() {
  if (!await chrome.alarms.get(practiceAlarm)) await chrome.alarms.create(practiceAlarm,{periodInMinutes:0.5});
}

async function nudge(tabId) {
  const course = await read(session,'auto-owner-tab:'+tabId);
  if (!course || await read(session,'owner:auto-v2:course:'+course)!==tabId) return false;
  const task = await read(local,'auto-v2:course:'+course);
  if (!['running','waiting','login'].includes(task?.state)) return false;
  const tab = await chrome.tabs.get(tabId).catch(()=>null);
  if (!tab) return false;
  if (!tab.discarded && !tab.frozen && MSAStudy.courseId(tab.url)===course) {
    await chrome.tabs.sendMessage(tabId,{kind:'auto-wake'},{frameId:0}).catch(()=>null);
  }
  return true;
}

chrome.alarms.onAlarm.addListener(alarm=>{
  if (alarm.name===correctionAlarm) {
    uploading ??= uploadOneCorrection().catch(()=>{}).finally(()=>{uploading=null; void armCorrections().catch(()=>{});});
    return;
  }
  if (alarm.name!==practiceAlarm) return;
  void session.get(null).then(async all=>{
    const tabs = Object.keys(all).filter(key=>/^auto-owner-tab:\d+$/.test(key)).map(key=>Number(key.slice(15)));
    if (!(await Promise.all(tabs.map(nudge))).some(Boolean)) await chrome.alarms.clear(practiceAlarm);
  }).catch(()=>{});
});
chrome.tabs.onUpdated.addListener((tabId,change)=>{
  if (change.status==='complete' || change.frozen===false) void nudge(tabId).catch(()=>{});
});

const automatic = createAutoWorker({chrome,C:MSA,Study:MSAStudy,Auth:MSAAuthRecovery,Bank:MSABank,Community:MSACommunity,
  local,session,read,write,community,speed,armRecovery,queueCorrections});

async function handle(message, sender) {
  if (sender.id!==chrome.runtime.id) throw Error('来源无效');
  await localReady;
  if (message.kind==='operation-timer') {
    if (sender.frameId!==0 || !MSAStudy.courseId(sender.url) || !Number.isInteger(message.ms) || message.ms<1 || message.ms>1000) {
      throw Error('无效的操作间隔');
    }
    await new Promise(resolve=>setTimeout(resolve,message.ms));
    return true;
  }
  if (message.kind.startsWith('auto-')) return automatic(message,sender);
  if (sender.url!==chrome.runtime.getURL('popup.html')) throw Error('仅限扩展弹窗');
  if (message.kind === 'operation-speed-set') return setSpeed(message.rate);
  if (message.kind === 'community-status') return communityStatus(await community());
  if (message.kind === 'community-sync') return syncCommunity(message.source);
  if (message.kind==='correction-status' || message.kind==='correction-set') {
    const tab = Number.isInteger(message.tabId) ? await chrome.tabs.get(message.tabId).catch(()=>null) : null;
    const course = MSAStudy.courseId(tab?.url);
    if (message.kind==='correction-status') return correctionStatus(course);
    const view = tab && await chrome.tabs.sendMessage(tab.id,{kind:'auto-probe'},{frameId:0}).catch(()=>null);
    if (message.enabled && (!course || view?.course!==course || !view.allowed || message.consentCourse!==course ||
        message.consent!==true)) throw Error('请先确认课程允许自动化，并确认有权分享所选内容');
    return setCorrection(message,course);
  }
  throw Error('未知操作');
}

const reads = new Set(['auto-ui','auto-state','auto-export','auto-contribute','community-status','community-sync','operation-timer',
  'correction-status']);
chrome.runtime.onMessage.addListener((message,sender,reply) => {
  if (!message || typeof message.kind!=='string' || message.kind==='batch-download-file') return false;
  const run = ()=>handle(message,sender);
  const task = reads.has(message.kind) ? run() : serialize(run);
  task.then(value=>reply({value}),error=>reply({error:String(error.message || error)}));
  return true;
});
