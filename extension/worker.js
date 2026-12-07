
importScripts('core.js', 'study.js', 'bank.js', 'ollama.js', 'answer-api.js', 'auto-batch.js', 'auto-worker.js');

const C = globalThis.MSA;
const Study = globalThis.MSAStudy;
const Bank = globalThis.MSABank;
const O = globalThis.MSAOllama;
const local = chrome.storage.local;
const session = chrome.storage.session;
const localReady = Promise.resolve(local.setAccessLevel({accessLevel:'TRUSTED_CONTEXTS'}));
const read = async (area,key) => (await area.get(key))[key];
const write = (area,key,value) => area.set({[key]:value});
let mutations = Promise.resolve();
let modelRequest = null;

function modelTask(work, tabId) {
  if (modelRequest) throw Error('已有模型请求，请稍后再试');
  const controller = new AbortController();
  modelRequest = {controller,tabId};
  return Promise.resolve().then(()=>work(controller.signal)).finally(()=>{ modelRequest = null; });
}
function cancelModel(tabId) {
  if (Number.isInteger(tabId) && modelRequest?.tabId===tabId) modelRequest.controller.abort();
}
const automatic = createAutoWorker({chrome,C,Study,Bank,O,local,session,read,write,modelTask,cancelModel,localReady});

async function diagnostic(settings) {
  const initial = {state:'running',model:settings.model,at:new Date().toISOString()};
  await write(local,'ollama-test',initial);
  let result = await O.prompt({...settings,think:false});
  if (!result.error && result.content.trim()!=='2') result = {...result,error:'固定算术自测未返回 2'};
  const report = {...initial,...result,state:result.error ? 'error' : 'ok',finishedAt:new Date().toISOString()};
  await write(local,'ollama-test',report);
  return report;
}

async function handle(message, sender) {
  if (sender.id!==chrome.runtime.id) throw Error('来源无效');
  await localReady;
  if (message.kind.startsWith('auto-')) return automatic(message,sender);
  if (sender.url!==chrome.runtime.getURL('popup.html')) throw Error('仅限扩展弹窗');

  switch (message.kind) {
    case 'get': {
      const rows = await local.get(['settings','bank','ollama-test']);
      const report = rows['ollama-test'];
      const ollamaTest = report?.state==='running' && !modelRequest ?
        {...report,state:'error',error:'上次诊断中断，可重新测试'} : report;
      return {settings:O.config(rows.settings),bankCount:Object.keys(rows.bank || {}).length,ollamaTest};
    }
    case 'bank-export':
      return {schema:1,bank:await read(local,'bank') || {}};
    case 'bank-search':
      return Bank.search(await read(local,'bank') || {},message.query);
    case 'bank-remove': {
      const bank = await read(local,'bank') || {};
      if (!Object.hasOwn(bank,message.key) || !Bank.sameAnswers(bank[message.key]?.answers,message.expected)) {
        throw Error('题库条目已变化，请重新搜索');
      }
      delete bank[message.key];
      await write(local,'bank',bank);
      return true;
    }
    case 'bank-import': {
      const bank = await read(local,'bank') || {};
      const {next,...result} = Bank.merge(bank,Bank.parse(message.raw));
      if (result.added || result.updated) await write(local,'bank',next);
      return result;
    }
    case 'settings':
      await write(local,'settings',{...await read(local,'settings'),...O.config({...message,think:false})});
      return true;
    case 'ollama-models':
      return O.models(await read(local,'settings'));
    case 'ollama-test':
      return modelTask(()=>diagnostic(O.config(message)));
    default:
      throw Error('未知操作');
  }
}

const reads = new Set(['get','bank-export','bank-search','ollama-models','ollama-test','auto-ui','auto-prefs-get','auto-export','auto-solve','auto-can']);
chrome.runtime.onMessage.addListener((message,sender,reply) => {
  if (!message || typeof message.kind!=='string' || message.kind==='batch-download-file') return false;
  const run = ()=>handle(message,sender);
  const task = reads.has(message.kind) ? run() : mutations.then(run);
  if (!reads.has(message.kind)) mutations = task.catch(()=>{});
  task.then(value=>reply({value}),error=>reply({error:String(error.message || error)}));
  return true;
});
chrome.tabs.onRemoved.addListener(cancelModel);
