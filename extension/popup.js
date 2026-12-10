'use strict';
const $ = id => document.getElementById(id);
const exchange = id => document.querySelector('[data-id="'+id+'"]');
const defaultCommunitySource = 'https://github.com/971872015/mastery-community-bank';
let activeTab;
let scope;
let autoStatus;
let communityStatus;
let refreshing = false;
let pendingAction = false;
let pickingAnswerFile = false;
let masteryAudit;
const masterySelection = new Set();
let correctionFile;
let speedSetting;

const labels = {idle:'待开始',running:'自动答题中',waiting:'等待导入答案',login:'等待恢复登录',paused:'已暂停',stopped:'已停止',complete:'已完成'};
const message = text => { $('msg').textContent = text; };
const consent = () => ({consent:$('auto-consent').checked,consentCourse:autoStatus?.course});

async function call(kind, args = {}) {
  const response = await chrome.runtime.sendMessage({kind,tabId:activeTab,...args});
  if (!response || response.error) throw Error(response?.error || '后台暂不可用');
  return response.value;
}

const formatSpeed = rate => rate.toLocaleString('zh-CN',{minimumFractionDigits:1,maximumFractionDigits:3})+'×';
function applySpeed(speed) {
  if (!speed || speed.revision < (speedSetting?.revision ?? 0)) return;
  speedSetting = speed;
  const select = $('operation-speed');
  const fixed = [...select.options].some(option=>Number(option.value)===speed.rate);
  select.value = fixed ? String(speed.rate) : 'custom';
  $('speed-multiplier').value = speed.rate;
  $('custom-speed').hidden = fixed;
  select.disabled = false;
}

function showSpeed({speed,pace,run,owned}) {
  if (speed?.revision > (speedSetting?.revision ?? -1)) applySpeed(speed);
  if (!speedSetting) return;
  const running = owned && run?.state==='running';
  const current = running ? pace : null;
  const seconds = current?.remainingMs && Math.ceil(current.remainingMs/1000);
  const eta = seconds ? '预计约 '+(seconds<60 ? seconds+' 秒' : Math.ceil(seconds/60)+' 分钟') : '';
  $('operation-status').textContent = ['有效 '+formatSpeed(current?.effective ?? speedSetting.rate),
    current?.slowed ? '自动降速' : '',eta].filter(Boolean).join(' · ');
}

function showAuto(value) {
  autoStatus = value;
  showSpeed(value);
  const {run,ready,owned,occupied,phase,login,canStart} = value;
  const checked = $('auto-consent').checked;
  const state = run?.state;
  const batch = run?.batch;
  const stage = batch?.stage;
  const remaining = stage==='remaining';
  const waiting = stage==='ready' || remaining;
  const canExchange = !pendingAction && ready && phase==='mastery' && !occupied && (owned || checked) && waiting &&
    (!remaining || batch.remaining > batch.manualReview);
  const canAudit = !pendingAction && value.canScanMastery && !occupied && checked;
  $('mastery-scan').disabled = !canAudit;
  const startCorrection = $('mastery-queue');
  startCorrection.textContent = '开始纠错（'+masterySelection.size+'）';
  startCorrection.disabled = !canAudit || !value.canStartCorrection || !masterySelection.size;
  $('review-open').disabled = !canExchange || !remaining;
  const done = Object.keys(run?.done || {}).length;
  const pending = run?.pendingPoints?.length;
  $('auto-summary').textContent = occupied ? '另一个标签页正在运行' : state==='login' ? labels.login : !ready ? '等待打开获准课程' :
    state==='running' && stage==='scan' ? '正在扫描' :
    state==='waiting' && remaining ? (batch.remaining>batch.manualReview ? '等待补充答案' : '等待历史解析复核') : labels[state] || '待开始';
  $('current-point').textContent = run?.active?.name || (ready ? '当前无正在处理的知识点' : '请打开课程的掌握度热力图');
  $('course-size').textContent = run?.courseTotal || batch?.total ? '课程 '+(run.courseTotal || batch.total)+' 项' : '';
  $('scanned-count').textContent = batch?.scanned ?? 0;
  $('done-count').textContent = done;
  $('remaining-count').textContent = batch?.remaining ?? 0;
  $('local-count').textContent = Math.max(0,(batch?.matched ?? 0)-(batch?.communityHits ?? 0));
  $('community-count').textContent = batch?.communityHits ?? 0;
  $('unknown-count').textContent = batch?.unknown ?? 0;
  $('run-note').textContent = [value.blocked || run?.note,pending ? '待核实 '+pending+' 项' : ''].filter(Boolean).join(' · ');
  $('auto-consent').disabled = !ready || occupied || pendingAction;
  $('auto-batch-start').disabled = pendingAction || !ready || !checked || occupied || Boolean(run?.active?.intent) ||
    Boolean(batch && stage!=='done') || phase!=='mastery' || state==='running';
  $('auto-start').disabled = pendingAction || !canStart || occupied || !checked;
  $('auto-start').classList.toggle('primary',state==='paused' || state==='stopped');
  $('auto-pause').disabled = pendingAction || occupied || !['running','waiting','login'].includes(state);
  $('auto-stop').disabled = pendingAction || occupied || !['running','waiting','login','paused'].includes(state);
  $('login-recovery').hidden = state!=='login' || !owned;
  $('login-action').hidden = !login?.canSubmit;
  if (!login?.canSubmit) $('login-agreement').checked = false;
  $('login-submit').disabled = pendingAction || !login?.canSubmit || !$('login-agreement').checked;
  $('login-note').textContent = login?.challenge ? '请在原标签页完成滑块验证。' : '请在原标签页登录。登录成功后将继续本批次。';
  const contributionReady = state==='complete' || (state==='waiting' && remaining) ||
    (state==='paused' && !run.active);
  $('auto-contribute').disabled = pendingAction || !ready || !run?.canContribute || occupied || (!owned && !checked) ||
    !contributionReady;
  $('exchange-note').textContent = remaining ? (batch.remaining>batch.manualReview ? '下载待补充错题，再导入答案。' :
    '请打开仍需复核的知识点的历史解析。') :
    waiting ? '下载待解答题目，再导入对应答案。' : '';
  for (const id of ['export','import','file','raw']) exchange(id).disabled = !canExchange;
  $('paste').hidden = !waiting;
}

function showCommunity(value) {
  communityStatus = value;
  const {source,version,updatedAt,count} = value || {};
  const date = new Date(updatedAt);
  const timestamp = updatedAt && Number.isFinite(date.getTime()) ? date.toLocaleString() : '';
  $('community-status').textContent = !source || !version ? '答案库尚未同步' :
    ['答案库版本 '+version,'已缓存 '+(count ?? 0)+' 题',timestamp ? '更新于 '+timestamp : ''].filter(Boolean).join(' · ');
}

async function refresh() {
  if (refreshing) return;
  refreshing = true;
  try {
    const [tab] = await chrome.tabs.query({active:true,currentWindow:true});
    activeTab = tab?.id;
    const [auto,community,correction] = await Promise.all([call('auto-ui'),call('community-status'),call('correction-status')]);
    const nextScope = JSON.stringify([activeTab,auto.course]);
    if (scope!==nextScope) {
      scope = nextScope;
      setAudit(null);
      correctionFile = null;
      $('review-form').hidden = true;
      $('login-agreement').checked = false;
      $('auto-correction-enabled').checked = correction.enabled;
      $('auto-correction-account').value = correction.account;
      $('auto-correction-token').value = '';
    }
    if (!pendingAction) {
      $('auto-consent').checked = Boolean(auto.courseAuthorized);
      setAudit(auto.masteryAudit);
    }
    showAuto(auto);
    showCommunity(community);
    showCorrectionSharing(correction);
  } catch (error) { message(error.message); }
  finally { refreshing = false; }
}

async function act(work) {
  if (pendingAction) return;
  message('');
  pendingAction = true;
  if (autoStatus) showAuto(autoStatus);
  try { await work(); }
  catch (error) { message(error.message); }
  finally {
    pendingAction = false;
    if (autoStatus) showAuto(autoStatus);
    await refresh();
  }
}

for (const id of ['auto-batch-start','auto-start','auto-pause','auto-stop']) {
  $(id).onclick = () => act(() => call(id,consent()));
}
$('auto-consent').onchange = () => act(async()=>{
  const courseConsent = consent();
  await call('auto-consent-set',courseConsent);
});
$('login-agreement').onchange = () => autoStatus && showAuto(autoStatus);
$('login-submit').onclick = () => act(async () => {
  await call('auto-login-submit',{agreed:$('login-agreement').checked});
  message('已发起登录，请在课程标签页查看是否需要验证');
});

async function saveSpeed(rate) {
  try {
    applySpeed(await call('operation-speed-set',{rate}));
    await refresh();
  } catch (error) {
    message(error.message);
    applySpeed(speedSetting);
  }
}
$('operation-speed').onchange = event => {
  const selected = event.target.value;
  if (selected === 'custom') {
    $('custom-speed').hidden = false;
    $('speed-multiplier').focus();
  } else void saveSpeed(Number(selected));
};
$('custom-speed').onsubmit = event => {
  event.preventDefault();
  void saveSpeed($('speed-multiplier').valueAsNumber);
};

function download(data, filename) {
  const indent = data.schema===2 ? undefined : 2;
  const url = URL.createObjectURL(new Blob([JSON.stringify(data,null,indent)],{type:'application/json;charset=utf-8'}));
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url),30000);
}

exchange('export').onclick = () => act(async () => {
  const data = await call('auto-export',consent());
  download(data,data.round>1 ? 'remaining-questions.json' : 'questions.json');
});

async function importAnswers() {
  const file = exchange('file').files[0];
  if (file?.size>8*1024*1024) throw Error('答案 JSON 最大 8 MiB');
  const raw = exchange('raw').value.trim() || (file ? await file.text() : '');
  const run = await call('auto-import',{...consent(),raw});
  exchange('file').value = '';
  exchange('raw').value = '';
  $('paste').open = false;
  message(run.state === 'waiting' ? '答案已保存，可继续导入本轮剩余答案' : '答案已校验，后台练习已恢复');
}
exchange('raw').oninput = () => {
  if (exchange('raw').value.trim()) exchange('file').value = '';
};
exchange('file').onchange = () => {
  if (exchange('file').files.length) exchange('raw').value = '';
  if (pickingAnswerFile && exchange('file').files.length) void act(importAnswers);
  pickingAnswerFile = false;
};
exchange('file').addEventListener('cancel', () => { pickingAnswerFile = false; });
exchange('import').onclick = () => {
  if (exchange('file').files.length || exchange('raw').value.trim()) return act(importAnswers);
  pickingAnswerFile = true;
  exchange('file').click();
};

function showAudit() {
  const names = {unstarted:'未完成',partial:'部分掌握',mastered:'100%',exempt:'免考',unknown:'无法识别'};
  $('mastery-audit-status').textContent = masteryAudit ? [
    ...Object.entries(masteryAudit.counts).map(([key,count])=>names[key]+' '+count),
    '待纠错 '+masteryAudit.review,
    ...(masteryAudit.counts.unknown ? ['无法识别的知识点可取消筛选后查看'] : [])
  ].join(' · ') : '';
  $('mastery-audit-list').replaceChildren(...(masteryAudit?.points || []).flatMap(row=>{
    const low = ['unstarted','partial'].includes(row.status);
    if ($('mastery-only-low').checked && !low) return [];
    const label = document.createElement('label');
    label.className = 'check';
    if (row.processable) {
      const pick = document.createElement('input');
      pick.type = 'checkbox';
      pick.value = row.id;
      pick.checked = masterySelection.has(row.id);
      pick.onchange = () => {
        if (pick.checked) masterySelection.add(row.id);
        else masterySelection.delete(row.id);
        if (autoStatus) showAuto(autoStatus);
      };
      label.append(pick);
    }
    label.append([row.name,row.mastery===null || row.status==='exempt' ? names[row.status] : row.mastery+'%',
      row.discrepancy ? '已保留此前的完成记录' : '',row.reason,row.action].filter(Boolean).join(' · '));
    return [label];
  }));
}
function setAudit(audit) {
  if (masteryAudit?.at===audit?.at) return;
  masteryAudit = audit;
  masterySelection.clear();
  for (const row of audit?.points || []) {
    if (row.processable) masterySelection.add(row.id);
  }
  showAudit();
}
$('mastery-only-low').onchange = showAudit;
$('mastery-scan').onclick = () => act(async()=>{
  setAudit(await call('auto-mastery-scan',consent()));
});
$('mastery-queue').onclick = () => act(async()=>{
  const ids = [...masterySelection];
  if (!ids.length) throw Error('请选择要复核的知识点');
  const needsHistory = masteryAudit.points.some(row=>masterySelection.has(row.id) && row.needsHistory);
  const history = {permissions:['history']};
  const useHistory = needsHistory && await chrome.permissions.request(history);
  try {
    const {count} = await call('auto-review-queue',{...consent(),ids,useHistory});
    message(count ? '已开始纠错 '+count+' 个知识点，结束后自动复扫' : '所选知识点已达到 100% 或暂无可用的解析与答案');
  } finally {
    if (useHistory) await chrome.permissions.remove(history);
  }
});

function showCorrection() {
  const point = correctionFile.points.find(row=>row.id===$('review-point').value);
  const evidence = correctionFile.feedback?.find(row=>row.pointId===point.id);
  const questions = new Map(correctionFile.questions.map(row=>[row.id,row]));
  $('review-evidence').textContent = evidence?.score?.total ? '上次答对 '+evidence.score.correct+'/'+evidence.score.total+'。只有页面明确显示的反馈才会标出。' : point.reason || '';
  $('review-questions').replaceChildren(...point.questionIds.map(id=>{
    const question = questions.get(id);
    const observed = evidence?.questions.find(row=>row.questionId===id);
    const field = document.createElement('fieldset');
    field.dataset.questionId = id;
    const title = document.createElement('legend');
    title.textContent = question.stem;
    field.append(title);
    if (observed?.previous || observed?.explanation || observed?.expected) {
      const note = document.createElement('p');
      note.textContent = [observed.previous?.length ? '上次选择 '+observed.previous.join('、') : '',
        observed.expected?.length ? '平台参考答案 '+observed.expected.join('、') : '',observed.explanation].filter(Boolean).join(' · ');
      field.append(note);
    }
    for (const option of question.options) {
      const label = document.createElement('label');
      label.className = 'check';
      const input = document.createElement('input');
      input.type = question.type==='multi' ? 'checkbox' : 'radio';
      input.name = id;
      input.value = option;
      label.append(input,option);
      field.append(label);
    }
    return field;
  }));
}
$('review-open').onclick = () => act(async()=>{
  correctionFile = await call('auto-export',consent());
  $('review-point').replaceChildren(...correctionFile.points.map(row=>new Option(row.name,row.id)));
  showCorrection();
  $('review-form').hidden = false;
});
$('review-point').onchange = showCorrection;
$('review-form').onsubmit = event=>{
  event.preventDefault();
  void act(async()=>{
    const {schema,courseId,batchId,round} = correctionFile;
    const answers = [...$('review-questions').querySelectorAll('fieldset')].flatMap(field=>{
      const chosen = [...field.querySelectorAll('input:checked')].map(input=>input.value);
      return chosen.length ? [{questionId:field.dataset.questionId,answers:chosen}] : [];
    });
    if (!answers.length) throw Error('请选择至少一题的修正答案');
    const raw = JSON.stringify({schema,courseId,batchId,round,points:[{pointId:$('review-point').value,answers}]});
    await call('auto-import',{...consent(),raw});
    $('review-form').hidden = true;
    message('修订已保存');
  });
};

for (const button of document.querySelectorAll('[data-close]')) button.onclick = () => $(button.dataset.close).close();

$('community-sync').onclick = () => {
  $('community-source').value = communityStatus?.source || defaultCommunitySource;
  $('community-error').textContent = '';
  $('community-dialog').showModal();
};
$('community-form').onsubmit = async event => {
  event.preventDefault();
  const confirm = $('community-confirm');
  if (confirm.disabled) return;
  confirm.disabled = true;
  $('community-error').textContent = '正在同步，请保留此弹窗…';
  try {
    showCommunity(await call('community-sync',{source:$('community-source').value.trim()}));
    $('community-dialog').close();
    message('已完成社区答案库同步');
    await refresh();
  } catch (error) { $('community-error').textContent = error.message; }
  finally { confirm.disabled = false; }
};

function showCorrectionSharing({counts}) {
  $('auto-correction-status').textContent = [
    '待提交 '+counts.queued,'已发 PR '+(counts.submitted+counts.closed),
    ...(counts.stale ? ['版本冲突 '+counts.stale] : []),
    ...(counts.blocked ? ['待配置权限或重试 '+counts.blocked] : [])
  ].join(' · ');
}
$('auto-correction-form').onsubmit = async event=>{
  event.preventDefault();
  const save = $('auto-correction-save');
  if (save.disabled) return;
  save.disabled = true;
  const field = $('auto-correction-token');
  const token = field.value.trim();
  try {
    if (token && !await chrome.permissions.request({origins:['https://api.github.com/*']})) {
      throw Error('GitHub API 权限未授予，待贡献内容仍保存在本地');
    }
    const data = await call('correction-set',{...consent(),enabled:$('auto-correction-enabled').checked,
      account:$('auto-correction-account').value.trim(),token});
    showCorrectionSharing(data);
    message('社区纠错贡献设置已保存');
  } catch (error) { message(error.message); }
  finally { field.value = ''; save.disabled = false; }
};

$('auto-contribute').onclick = () => {
  $('contribute-rights').checked = false;
  $('contribute-error').textContent = '';
  $('contribute-dialog').showModal();
};
$('contribute-form').onsubmit = async event => {
  event.preventDefault();
  const confirm = $('contribute-confirm');
  if (confirm.disabled || !$('contribute-rights').checked) return;
  confirm.disabled = true;
  try {
    const data = await call('auto-contribute',{...consent(),rights:true});
    download(data,'msa-contribution.json');
    $('contribute-dialog').close();
    message('贡献文件已下载，可通过 GitHub PR 自愿提交');
  } catch (error) { $('contribute-error').textContent = error.message; }
  finally { confirm.disabled = false; }
};

refresh();
setInterval(refresh,1500);
