
'use strict';
const $ = id=>document.getElementById(id);
let activeTab;
let scope;
let autoStatus;
let refreshing = false;
let modelReady = false;
let discovered = false;
let modelSave = Promise.resolve();
const labels = {idle:'待开始',running:'自动答题中',waiting:'等待导入答案',paused:'已暂停',stopped:'已停止',complete:'已完成'};
const message = text => { $('msg').textContent = text; };
const consent = () => ({consent:$('auto-consent').checked,consentCourse:autoStatus?.course});
async function call(kind,args = {}) {
  const response = await chrome.runtime.sendMessage({kind,tabId:activeTab,...args});
  if (!response || response.error) throw Error(response?.error || '后台暂不可用');
  return response.value;
}
const options = globalThis.MSAAutoOptions.mount(document,(action,args)=>call('auto-'+action,{...consent(),...args}),{
  changed:()=>refresh(),message,selectionChanged:()=>autoStatus && showAuto(autoStatus)
});

function showAuto(value) {
  autoStatus = value;
  const {run,ready,owned,occupied,phase} = value;
  const checked = $('auto-consent').checked;
  const state = run?.state;
  const batch = run?.batch;
  const stage = batch?.stage;
  options.update(run,{scope,canExchange:ready && phase==='mastery' && !occupied && (owned || checked)});
  const chat = options.selected().mode==='chat';
  $('auto-summary').textContent = occupied ? '另一个标签页正在运行' : !ready ? '等待打开获准课程' :
    state==='running' && stage==='scan' ? '正在扫描' :
    state==='waiting' && stage==='remaining' ? '等待补充答案' : labels[state] || '待开始';
  $('current-point').textContent = run?.active?.name || (ready ? '当前无正在处理的知识点' : '请打开课程的掌握度热力图');
  $('course-size').textContent = run?.courseTotal || batch?.total ? '课程 '+(run.courseTotal || batch.total)+' 项' : '';
  $('scanned-count').textContent = batch?.scanned ?? (chat ? '0' : '—');
  $('done-count').textContent = Object.keys(run?.done || {}).length;
  $('remaining-count').textContent = batch?.remaining ?? 0;
  const pending = run?.pendingPoints?.length;
  $('run-note').textContent = [value.blocked || run?.note,pending ? '待核实 '+pending+' 项' : ''].filter(Boolean).join(' · ');
  $('auto-consent').disabled = !ready || occupied;
  $('auto-batch-start').hidden = !chat;
  $('auto-batch-start').disabled = !ready || !checked || occupied || Boolean(run?.active?.intent) || Boolean(batch) ||
    (phase!=='mastery' && !(run?.mode==='chat' && run.active)) || (run?.mode==='api' && state==='running');
  $('auto-start').disabled = !ready || occupied || !checked || state==='complete' ||
    (owned && ['running','waiting'].includes(state)) || (chat && state==='idle');
  $('auto-start').classList.toggle('primary',!chat || state==='paused' || state==='stopped');
  $('auto-pause').disabled = occupied || !['running','waiting'].includes(state);
  $('auto-stop').disabled = occupied || !['running','waiting','paused'].includes(state);
}
async function refresh() {
  if (refreshing) return;
  refreshing = true;
  try {
    const [tab] = await chrome.tabs.query({active:true,currentWindow:true});
    activeTab = tab?.id;
    const [config,auto] = await Promise.all([call('get'),call('auto-ui')]);
    const nextScope = JSON.stringify([activeTab,auto.course]);
    if (scope!==nextScope) {
      scope = nextScope;
      $('auto-consent').checked = Boolean(auto.owned);
    }
    showAuto(auto);
    $('bank-summary').textContent = '本地题库 · '+config.bankCount+' 题';
    if (!modelReady) {
      $('model').value ||= config.settings.model;
      $('ollama-origin').value ||= config.settings.ollamaOrigin;
      $('timeout').value = config.settings.timeoutSec;
      $('retry').checked = config.settings.retry;
      modelReady = true;
    }
    const report = config.ollamaTest;
    $('ollama-result').textContent = !report ? '' : report.state==='running' ? '正在诊断…' :
      report.error || '连接成功 · '+report.model;
  } catch (error) { message(error.message); }
  finally { refreshing = false; }
}
async function act(work) {
  message('');
  try { await work(); } catch (error) { message(error.message); }
  await refresh();
}
function bind(id,work) {
  $(id).onclick = ()=>act(async()=>{
    $(id).disabled = true;
    try { await work(); } finally { $(id).disabled = false; }
  });
}
for (const id of ['auto-batch-start','auto-start','auto-pause','auto-stop']) {
  bind(id,()=>call(id,{...consent(),...options.selected()}));
}
$('auto-consent').onchange = ()=>autoStatus && showAuto(autoStatus);

function settings() {
  return {ollamaOrigin:$('ollama-origin').value,model:$('model').value,timeoutSec:Number($('timeout').value),retry:$('retry').checked};
}
function saveModel() {
  const next = settings();
  modelSave = modelSave.catch(()=>{}).then(()=>call('settings',next));
  return modelSave;
}
for (const id of ['ollama-origin','model','timeout','retry']) $(id).onchange = ()=>act(saveModel);
bind('ollama-test',async()=>{
  await saveModel();
  const result = await call('ollama-test',settings());
  if (result.error) throw Error(result.error);
});
bind('discover',async()=>{
  $('models-status').textContent = '正在查询本机模型…';
  try {
    const result = await call('ollama-models');
    if (result.error) throw Error(result.error);
    $('models').replaceChildren(...result.models.map(model=>new Option('',model.name)));
    $('models-status').textContent = result.models.length ? '发现 '+result.models.length+' 个模型' : '本机尚无已安装模型';
    discovered = true;
  } catch (error) { $('models-status').textContent = error.message; }
});
$('api-panel').ontoggle = ()=>{
  if ($('api-panel').open && !discovered && !$('ollama-panel').hidden) $('discover').click();
};

function summarize({added,updated,skipped}) {
  message('新增 '+added+' 题，更新 '+updated+' 题，重复 '+skipped+' 题');
}
async function search() {
  const query = $('bank-query').value.trim();
  if (!query) throw Error('请输入要查找的题干或选项');
  const results = await call('bank-search',{query});
  $('bank-results').replaceChildren(...results.map(({key,stem,answers,explanation})=>{
    const item = document.createElement('li');
    item.textContent = [stem,answers.join('、'),explanation].filter(Boolean).join(' · ');
    const remove = document.createElement('button');
    remove.textContent = '删除';
    remove.onclick = ()=>{
      if (remove.textContent==='删除') { remove.textContent='确认删除'; return; }
      remove.disabled = true;
      act(async()=>{
        try { await call('bank-remove',{key,expected:answers}); await search(); }
        finally { remove.disabled=false; }
      });
    };
    item.append(remove);
    return item;
  }));
  message(results.length ? '显示 '+results.length+' 条匹配（最多 30 条）' : '没有匹配的题目');
}
bind('search',search);
bind('bank-import',async()=>{
  const file = $('bank-file').files[0];
  if (!file || file.size>10*1024*1024+256) throw Error('请选择约 10 MiB 以内的题库 JSON');
  summarize(await call('bank-import',{raw:await file.text()}));
  $('bank-file').value = '';
});
bind('bank-export',async()=>{
  const data = await call('bank-export');
  const url = URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:'application/json;charset=utf-8'}));
  const link = document.createElement('a');
  link.href = url;
  link.download = 'msa-bank.json';
  link.click();
  setTimeout(()=>URL.revokeObjectURL(url),30000);
  message('已发起下载，共 '+Object.keys(data.bank).length+' 题');
});
refresh();
setInterval(refresh,1500);
