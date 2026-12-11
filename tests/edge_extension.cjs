'use strict';
const fs = require('node:fs');
const path = require('node:path');
const {spawn} = require('node:child_process');
const assert = require('node:assert/strict');
const {performance} = require('node:perf_hooks');
const {once} = require('node:events');
const {pipe,evaluate} = require('./browser_cdp.cjs');

const [extensionArg,profileArg] = process.argv.slice(2);
if (!extensionArg || !profileArg) throw Error('Usage: node tests/edge_extension.cjs extension-directory new-profile');
const extension = fs.realpathSync(extensionArg);
const profile = path.resolve(profileArg);
const manifest = JSON.parse(fs.readFileSync(path.join(extension,'manifest.json'),'utf8'));
assert.equal(manifest.background?.service_worker,'worker.js');
assert.ok(!fs.existsSync(path.join(extension,'auto-lab.html')) && !fs.existsSync(path.join(extension,'practice.html')));
fs.mkdirSync(profile);
const installed = [process.env['ProgramFiles(x86)'],process.env.ProgramFiles].filter(Boolean)
  .map(base=>path.join(base,'Microsoft','Edge','Application','msedge.exe')).find(file=>fs.existsSync(file));
const browser = process.env.MSA_BROWSER_EXE || process.env.MSA_EDGE_EXE || installed || 'msedge';
const mode = process.env.MSA_MASTERY_MODE || 'batch';
assert.ok(['batch','return','analysis','mastery-review','recovery','community','controls','install','upgrade','login','speed'].includes(mode),'Unknown MSA_MASTERY_MODE');
const log = (event,fields={})=>console.log(JSON.stringify({event,mode,environment:'Browser with intercepted synthetic course',...fields}));
const sleep = ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function wait(action,timeout=18000) {
  const end = performance.now()+timeout;
  do {
    const result = await action();
    if (result) return result;
    await sleep(200);
  } while (performance.now()<end);
  throw Error('Timed out waiting for browser or extension state');
}
async function withBrowser(loadedExtension, exercise, {reload=false} = {}) {
  const reloadFlags = reload ? ['--enable-unsafe-extension-debugging'] : [];
  const child = spawn(browser,['--headless=new','--remote-debugging-pipe','--no-first-run','--no-default-browser-check',
    '--disable-background-networking','--disable-sync','--disable-session-crashed-bubble',
    '--proxy-server=http://127.0.0.1:9','--proxy-bypass-list=studywisdomh5.zhihuishu.com',
    '--host-resolver-rules=MAP studywisdomh5.zhihuishu.com ~NOTFOUND','--user-data-dir='+profile,
    '--disable-extensions-except='+loadedExtension,'--load-extension='+loadedExtension,...reloadFlags,'about:blank'],
    {windowsHide:true,stdio:['ignore','ignore','pipe','pipe','pipe']});
  let stderr = '';
  child.stderr.on('data',chunk=>{stderr=(stderr+chunk).slice(-2500);});
  child.on('error',error=>{stderr=error.message;});
  let root,transport;
  try {
    transport = pipe(child);
    root = transport.root;
    log('browser',{product:(await root.send('Browser.getVersion')).product});
    const getWorker = excluded => wait(async()=>{
      const {targetInfos} = await root.send('Target.getTargets');
      return targetInfos.find(target=>target.type==='service_worker' && target.targetId!==excluded &&
        /^chrome-extension:\/\/[a-p]{32}\/worker\.js$/.test(target.url));
    });
    let worker = await getWorker();
    const origin = 'chrome-extension://'+new URL(worker.url).hostname;
    const open = async url=>{
      const {targetId} = await root.send('Target.createTarget',{url,background:true});
      const {sessionId} = await root.send('Target.attachToTarget',{targetId,flatten:true});
      return {...transport.scope(sessionId),close:()=>root.send('Target.closeTarget',{targetId}),
        activate:()=>root.send('Target.activateTarget',{targetId})};
    };
    const openPopup = async () => {
      const popup = await open(origin+'/popup.html');
      await wait(()=>evaluate(popup,'document.readyState==="complete" && typeof refresh==="function"'));
      return popup;
    };
    let popup = await openPopup();
    if (reload) {
      const {id} = await root.send('Extensions.loadUnpacked',{path:loadedExtension});
      assert.equal(id,new URL(origin).hostname);
      popup = await openPopup();
      worker = await getWorker(worker.targetId);
    }
    const send = (kind,props={})=>evaluate(popup,'chrome.runtime.sendMessage('+JSON.stringify({kind,...props})+')');
    const value = async (kind,props)=>{
      const response = await send(kind,props);
      assert.equal(response.error,undefined,response.error);
      return response.value;
    };
    const snapshot = async name=>{
      const dir = process.env.MSA_SCREENSHOTS;
      if (!dir) return;
      await popup.send('Emulation.setDeviceMetricsOverride',{width:398,height:800,deviceScaleFactor:1,mobile:false});
      const height = await evaluate(popup,'Math.ceil(document.querySelector("main").getBoundingClientRect().height)');
      const {data} = await popup.send('Page.captureScreenshot',{format:'png',captureBeyondViewport:true,
        clip:{x:0,y:0,width:398,height,scale:1}});
      fs.writeFileSync(path.join(dir,name+'.png'),Buffer.from(data,'base64'));
    };
    const connectWorker = async () => {
      const {sessionId} = await root.send('Target.attachToTarget',{targetId:worker.targetId,flatten:true});
      return transport.scope(sessionId);
    };
    const passes = await exercise({root,profile,origin,open,popup,evaluate,wait,value,send,log,snapshot,connectWorker,mode});
    transport.finish();
    return passes;
  } catch (error) {
    if (stderr) process.stderr.write(stderr);
    throw error;
  } finally {
    try { transport?.finish(); } catch {} // Preserve the exercise's original error while shutting down.
    if (child.pid && child.exitCode === null && child.signalCode === null) {
      const exited = once(child,'exit');
      const timer = setTimeout(()=>child.kill(),3000);
      try {
        if (root) await root.send('Browser.close').catch(()=>{});
        await exited;
      } finally {
        clearTimeout(timer);
      }
    }
  }
}

async function main() {
  log('start',{version:manifest.version});
  let passes;
  if (mode==='upgrade') {
    passes = await require('./edge_install.cjs').upgrade({extension,profile,withBrowser});
  } else if (mode==='speed') {
    const test = require('./edge_speed.cjs');
    passes = await withBrowser(extension,test.exercise);
    passes += await withBrowser(extension,test.restart);
  } else {
    const exercise = mode==='analysis' ? require('./edge_return.cjs').verifyAnalysis :
      mode==='mastery-review' ? require('./edge_return.cjs').verifyMasteryReview :
      mode==='return' || mode==='controls' ? require('./edge_return.cjs') :
      mode==='community' ? require('./edge_community.cjs') :
      mode==='login' ? require('./edge_login.cjs') :
      mode==='install' ? require('./edge_install.cjs').fresh : require('./edge_native.cjs');
    passes = await withBrowser(extension,exercise);
  }
  log('finish',{status:'passed',passes});
}

main().catch(error=>{
  log('finish',{status:'failed',error:error.message});
  console.error(error);
  process.exitCode=1;
});
