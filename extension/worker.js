importScripts('core.js', 'study.js', 'auth-recovery.js', 'bank.js', 'community.js', 'scheduler.js', 'auto-batch.js', 'auto-worker.js');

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
let communityLoad;
let synchronization;
let mutations = Promise.resolve();
let speedLoad;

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
  local,session,read,write,community,speed,armRecovery});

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
  throw Error('未知操作');
}

const reads = new Set(['auto-ui','auto-state','auto-export','auto-contribute','community-status','community-sync','operation-timer']);
chrome.runtime.onMessage.addListener((message,sender,reply) => {
  if (!message || typeof message.kind!=='string' || message.kind==='batch-download-file') return false;
  const run = ()=>handle(message,sender);
  const task = reads.has(message.kind) ? run() : mutations.then(run);
  if (!reads.has(message.kind)) mutations = task.catch(()=>{});
  task.then(value=>reply({value}),error=>reply({error:String(error.message || error)}));
  return true;
});
