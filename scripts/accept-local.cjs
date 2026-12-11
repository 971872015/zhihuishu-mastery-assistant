'use strict';

const fs = require('node:fs');
const path = require('node:path');
const {spawn} = require('node:child_process');
const {once} = require('node:events');
const {createInterface} = require('node:readline');
const {setTimeout: sleep} = require('node:timers/promises');
const {parseArgs} = require('node:util');

const usage = 'node scripts/accept-local.cjs --browser <浏览器可执行文件> --extension <候选包解压目录> --profile <仓库之外的本机专用配置目录>';
const states = ['idle','running','waiting','paused','stopped','complete','login'];
const stages = ['scan','ready','answer','remaining','done'];

// This function runs inside the extension service worker. The course key, attempt
// identifiers and the stored records stay there. Only counters and flags cross CDP.
async function observe() {
  const safeStates = ['idle','running','waiting','paused','stopped','complete','login'];
  const safeStages = ['scan','ready','answer','remaining','done'];
  const observer = globalThis.msaLocalAcceptance ??= {};
  if (!observer.courseKey) {
    const tabs = await chrome.tabs.query({url:'https://studywisdomh5.zhihuishu.com/study/mastery*'});
    const courses = tabs.flatMap(tab => {
      if (typeof tab.url !== 'string') return [];
      const url = new URL(tab.url);
      const ids = url.searchParams.getAll('recruitAndCourseId');
      if (url.pathname !== '/study/mastery' || ids.length !== 1 || !/^[\w-]{1,128}$/.test(ids[0])) return [];
      return ['auto-v2:course:' + ids[0]];
    });
    if (courses.length !== 1) return {selection:courses.length ? 'multiple' : 'missing'};
    observer.courseKey = courses[0];
  }
  const {courseKey} = observer;
  const run = (await chrome.storage.local.get(courseKey))[courseKey];
  const done = Object.entries(run?.done || {});
  const batch = run?.batch;
  const answers = Object.entries(batch?.answers || {});
  const state = safeStates.includes(run?.state) ? run.state : 'idle';
  const stage = safeStages.includes(batch?.stage) ? batch.stage : null;
  const token = row => row.intent || row.at || null;
  observer.initialDone ??= new Map(done.map(([id,row]) => [id,token(row)]));
  const attempts = done.filter(([id,row]) => token(row) !== observer.initialDone.get(id));
  const hundred = attempts.filter(([,row]) => row.mastery === 100 && row.verifiedBy === 'heatmap' &&
    row.intent && Number.isInteger(row.result?.total) && row.result.total > 0 &&
    row.result.correct === row.result.total).length;
  if (state === 'login' && !observer.loginCheckpoint) {
    observer.loginCheckpoint = {
      batchId:batch?.id,
      points:Object.keys(batch?.points || {}),
      questions:Object.keys(batch?.questions || {}),
      answers:answers.map(([id,rows]) => [id,Object.keys(rows)]),
      done:done.map(([id]) => id)
    };
    observer.loginOutcome = 'waiting';
  } else if (state !== 'login' && observer.loginCheckpoint) {
    const checkpoint = observer.loginCheckpoint;
    const hasAll = (keys,rows) => keys.every(id => Object.hasOwn(rows || {},id));
    const preserved = checkpoint.batchId === batch?.id && hasAll(checkpoint.points,batch?.points) &&
      hasAll(checkpoint.questions,batch?.questions) && hasAll(checkpoint.done,run?.done) &&
      checkpoint.answers.every(([id,rows]) => hasAll(rows,batch?.answers?.[id]));
    observer.loginOutcome = preserved ? 'preserved' : 'changed';
    observer.loginCheckpoint = null;
  }
  return {
    selection:'attached', state, stage, scanned:Object.keys(batch?.points || {}).length,
    knownQuestions:Object.keys(batch?.questions || {}).length,
    answered:answers.reduce((count,[,rows]) => count+Object.keys(rows).length,0),
    complete:done.length, newHundred:hundred,
    pending:Object.values(run?.recovery || {}).filter(row => !row.resolvedAt).length,
    login:observer.loginOutcome || 'unobserved'
  };
}

function format(snapshot) {
  if (snapshot.selection === 'missing') return '等待读取唯一的课程掌握度热力图';
  if (snapshot.selection === 'multiple') return '检测到多张课程热力图，请只保留本次验收的一张';
  const state = {idle:'待开始',running:'运行中',waiting:'等待答案',paused:'已暂停',
    stopped:'已停止',complete:'已完成',login:'等待恢复登录'}[snapshot.state];
  const stage = {scan:'扫描',ready:'等待导入',answer:'答题',remaining:'等待补充',done:'结束'}[snapshot.stage] || '无';
  const login = {unobserved:'未观察',waiting:'登录等待中',preserved:'恢复后批次和已有记录仍在',
    changed:'恢复后的批次或记录发生变化，请本机核对'}[snapshot.login];
  return [
    state, '阶段 ' + stage, '已扫描 ' + snapshot.scanned, '已采集题目 ' + snapshot.knownQuestions,
    '已导入答案 ' + snapshot.answered, '已完成 ' + snapshot.complete,
    '本次新增满分且热力图 100% ' + snapshot.newHundred, '待核实 ' + snapshot.pending, '登录恢复 ' + login
  ].join(' · ');
}

function allowlisted(value) {
  if (value?.selection === 'missing' || value?.selection === 'multiple') return true;
  const counters = ['scanned','knownQuestions','answered','complete','newHundred','pending'];
  return value?.selection === 'attached' && states.includes(value.state) &&
    (value.stage === null || stages.includes(value.stage)) &&
    ['unobserved','waiting','preserved','changed'].includes(value.login) &&
    counters.every(key => Number.isSafeInteger(value[key]) && value[key] >= 0);
}

async function run() {
  const {values} = parseArgs({options:{
    help:{type:'boolean',short:'h'}, browser:{type:'string'}, extension:{type:'string'}, profile:{type:'string'}
  }});
  if (values.help) {
    process.stdout.write(usage+'\n');
    return;
  }
  if (!values.browser || !values.extension || !values.profile || !process.stdin.isTTY) {
    process.stderr.write(usage+'\n请在本机交互式终端运行。\n');
    process.exitCode = 2;
    return;
  }
  const repository = fs.realpathSync(path.join(__dirname,'..'));
  const requestedProfile = path.resolve(values.profile);
  const under = (parent,child) => {
    const relativePath = path.relative(parent,child);
    return relativePath === '' || (!path.isAbsolute(relativePath) && relativePath !== '..' &&
      !relativePath.startsWith('..'+path.sep));
  };
  const extension = fs.realpathSync(values.extension);
  const manifest = JSON.parse(fs.readFileSync(path.join(extension,'manifest.json'),'utf8'));
  if (manifest.name !== 'Mastery Study Assistant' || manifest.background?.service_worker !== 'worker.js') {
    throw Error('指定目录不是掌握度学习助手的候选扩展。');
  }
  if ([repository,extension].some(parent => under(parent,requestedProfile))) {
    throw Error('浏览器专用配置应放在仓库和候选扩展目录之外。');
  }
  fs.mkdirSync(requestedProfile,{recursive:true,mode:0o700});
  const profile = fs.realpathSync(requestedProfile);
  if ([repository,extension].some(parent => under(parent,profile))) {
    throw Error('浏览器专用配置应放在仓库和候选扩展目录之外。');
  }
  const {pipe,evaluate} = require('../tests/browser_cdp.cjs');
  const terminal = createInterface({input:process.stdin,output:process.stdout});
  let finished = false;
  let browser;
  let root;
  let summary;
  const finish = () => { finished = true; };
  process.on('SIGINT',finish);
  terminal.on('SIGINT',finish);
  terminal.on('close',finish);
  terminal.on('line',line => { if (line.trim().toLowerCase() === 'q') finish(); });
  try {
    process.stdout.write('本机观察仅用于已经获准自动化的非计分练习。\n');
    browser = spawn(values.browser,[
      '--remote-debugging-pipe','--no-first-run','--no-default-browser-check',
      '--user-data-dir='+profile,'--disable-extensions-except='+extension,'--load-extension='+extension,'about:blank'
    ],{stdio:['ignore','ignore','ignore','pipe','pipe']});
    const cdp = pipe(browser);
    root = cdp.root;
    process.stdout.write('请在新打开的窗口打开一次扩展弹窗，随后登录并打开本次课程热力图。\n');
    process.stdout.write('看到已接入提示后，从扩展弹窗操作。结束时先停止任务，再回到终端输入 q。\n');
    let client;
    const deadline = Date.now()+90000;
    while (!finished && !client && Date.now() < deadline) {
      const {targetInfos} = await root.send('Target.getTargets',{filter:[{type:'service_worker'}]});
      const target = targetInfos.find(info => /^chrome-extension:\/\/[a-p]{32}\/worker\.js$/.test(info.url));
      if (target) {
        const {sessionId} = await root.send('Target.attachToTarget',{targetId:target.targetId,flatten:true});
        const scope = cdp.scope(sessionId);
        const correct = await evaluate(scope,`globalThis.chrome?.runtime?.getManifest?.()?.name === "Mastery Study Assistant" &&
          chrome.runtime.getManifest().version === ${JSON.stringify(manifest.version)}`);
        if (correct) client = scope;
        else await root.send('Target.detachFromTarget',{sessionId});
      }
      if (!client) await sleep(250);
    }
    if (finished) return;
    if (!client) throw Error('浏览器未载入候选扩展。请使用支持命令行加载解压扩展的浏览器。');
    let previous;
    while (!finished) {
      const snapshot = await evaluate(client,`(${observe.toString()})()`);
      if (!allowlisted(snapshot)) throw Error('扩展返回了无法识别的验收状态。');
      const current = format(snapshot);
      if (current !== previous) {
        if (!summary && snapshot.selection === 'attached') process.stdout.write('已接入课程，验收计数从当前进度开始。\n');
        process.stdout.write(current+'\n');
        previous = current;
      }
      if (snapshot.selection === 'attached') summary = snapshot;
      await sleep(1500);
    }
  } finally {
    process.off('SIGINT',finish);
    terminal.close();
    if (browser?.pid && browser.exitCode === null && browser.signalCode === null) {
      const exited = once(browser,'exit');
      const timer = setTimeout(() => browser.kill(),3000);
      try {
        await root?.send('Browser.close').catch(() => {});
        await exited;
      } finally { clearTimeout(timer); }
    }
  }
  if (summary?.newHundred > 0) process.stdout.write('已观察到真实题组全对、记录结果并在热力图核验为 100%。\n');
  else {
    process.stdout.write('本次尚未观察到完整真实答题闭环。\n');
    process.exitCode = 3;
  }
}

if (require.main === module) {
  run().catch(error => {
    // Browser and protocol exception text can contain page or profile details.
    const publicMessages = new Set([
      '指定目录不是掌握度学习助手的候选扩展。',
      '浏览器专用配置应放在仓库和候选扩展目录之外。',
      '浏览器未载入候选扩展。请使用支持命令行加载解压扩展的浏览器。',
      '扩展返回了无法识别的验收状态。'
    ]);
    process.stderr.write((publicMessages.has(error.message) ? error.message :
      '本机验收观察提前结束。请检查浏览器路径、候选目录、专用配置占用情况和浏览器窗口。')+'\n');
    process.exitCode = 1;
  });
}

module.exports = {observe,format,allowlisted};
