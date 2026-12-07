importScripts('core.js', 'study.js', 'bank.js', 'community.js', 'auto-batch.js', 'auto-worker.js');

const local = chrome.storage.local;
const session = chrome.storage.session;
const localReady = (async ()=>{
  await local.setAccessLevel({accessLevel:'TRUSTED_CONTEXTS'});
  await local.remove(['settings','ollama-test','auto-api-v2']);
})();
const read = async (area,key) => (await area.get(key))[key];
const write = (area,key,value) => area.set({[key]:value});
const communityKey = 'community-cache-v1';
let communityLoad;
let synchronization;
let mutations = Promise.resolve();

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

const automatic = createAutoWorker({chrome,C:MSA,Study:MSAStudy,Bank:MSABank,Community:MSACommunity,
  local,session,read,write,community});

async function handle(message, sender) {
  if (sender.id!==chrome.runtime.id) throw Error('来源无效');
  await localReady;
  if (message.kind.startsWith('auto-')) return automatic(message,sender);
  if (sender.url!==chrome.runtime.getURL('popup.html')) throw Error('仅限扩展弹窗');
  if (message.kind === 'community-status') return communityStatus(await community());
  if (message.kind === 'community-sync') return syncCommunity(message.source);
  throw Error('未知操作');
}

const reads = new Set(['auto-ui','auto-state','auto-can','auto-export','auto-contribute','community-status','community-sync']);
chrome.runtime.onMessage.addListener((message,sender,reply) => {
  if (!message || typeof message.kind!=='string' || message.kind==='batch-download-file') return false;
  const run = ()=>handle(message,sender);
  const task = reads.has(message.kind) ? run() : mutations.then(run);
  if (!reads.has(message.kind)) mutations = task.catch(()=>{});
  task.then(value=>reply({value}),error=>reply({error:String(error.message || error)}));
  return true;
});
