
(function (root) {
'use strict';

function mount(container,call,{changed,message,selectionChanged}) {
  const el = id=>container.querySelector('[data-id="'+id+'"]');
  const selected = () => ({mode:el('mode').value,provider:el('provider').value});
  let shownSelection;
  function display() {
    el('exchange').hidden = el('mode').value!=='chat';
    el('config').hidden = el('provider').value!=='compatible';
    container.getElementById('ollama-panel').hidden = el('provider').value!=='ollama';
  }
  function update(run,{canExchange,scope}) {
    const locked = Boolean(run && !['idle','complete'].includes(run.state) && !(run.state==='stopped' && !run.active?.intent));
    el('mode').disabled = el('provider').disabled = locked;
    const saved = JSON.stringify([scope,run?.mode,run?.provider]);
    if (locked || (run && run.state!=='idle' && saved!==shownSelection)) {
      el('mode').value = run.mode;
      el('provider').value = run.provider;
    }
    shownSelection = saved;
    const remaining = run?.batch?.stage==='remaining';
    const waiting = ['ready','remaining'].includes(run?.batch?.stage);
    const note = container.getElementById('exchange-note');
    note.textContent = remaining ? '导出补充题目，导入对应的新轮答案。' :
      waiting ? '将 questions.json 交给 AI，再导入 answers.json。' : '扫描完成后自动下载 questions.json。';
    el('export').textContent = remaining ? '导出补充题目' : '导出题目';
    for (const id of ['export','import','file','raw']) el(id).disabled = !canExchange || !waiting;
    display();
  }
  function action(id,fn) {
    el(id).onclick = async () => {
      try { await fn(); } catch (error) { message(error.message); }
    };
  }
  el('mode').onchange = el('provider').onchange = () => { display(); selectionChanged(); };
  action('save',async () => {
    const baseUrl = el('base').value.trim();
    const origin = root.MSAAnswerAPI.endpoint(baseUrl).permission;
    if (origin.startsWith('https:') && !await chrome.permissions.request({origins:[origin]})) throw Error('API 主机未获授权');
    await call('prefs',{baseUrl,model:el('model').value,apiKey:el('key').value,clearKey:el('clear').checked});
    el('key').value = '';
    el('clear').checked = false;
    el('key').placeholder = (await call('prefs-get')).hasKey ? '已保存' : '';
    message('兼容 API 设置已保存');
  });
  action('export',async () => {
    const data = await call('export');
    const url = URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:'application/json;charset=utf-8'}));
    const link = document.createElement('a');
    link.href = url;
    link.download = data.round>1 ? 'remaining-questions.json' : 'questions.json';
    link.click();
    setTimeout(()=>URL.revokeObjectURL(url),30000);
  });
  const fileName = () => { container.getElementById('answer-file-name').textContent = el('file').files[0]?.name || ''; };
  el('raw').oninput = () => {
    if (el('raw').value.trim()) el('file').value = '';
    fileName();
  };
  el('file').onchange = () => {
    if (el('file').files.length) el('raw').value = '';
    fileName();
  };
  action('import',async () => {
    const file = el('file').files[0];
    if (file?.size>8*1024*1024) throw Error('答案 JSON 最大 8 MiB');
    const raw = el('raw').value.trim() || (file ? await file.text() : '');
    await call('import',{raw});
    el('file').value = '';
    el('raw').value = '';
    fileName();
    message('答案已校验，后台练习已恢复');
    changed();
  });
  call('prefs-get').then(prefs=>{
    el('base').value ||= prefs.baseUrl;
    el('model').value ||= prefs.model;
    el('key').placeholder = prefs.hasKey ? '已保存' : '';
  }).catch(error=>message(error.message));
  display();
  return {selected,update};
}
root.MSAAutoOptions = {mount};
})(globalThis);
