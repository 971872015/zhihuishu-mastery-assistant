'use strict';
const fs = require('node:fs');
const path = require('node:path');
const {spawn} = require('node:child_process');
const assert = require('node:assert/strict');
const {performance} = require('node:perf_hooks');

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
const edge = process.env.MSA_EDGE_EXE || installed || 'msedge';
const mode = process.env.MSA_MASTERY_MODE || 'batch';
assert.ok(['batch','return','recovery','community'].includes(mode),'Unknown MSA_MASTERY_MODE');
const log = (event,fields={})=>console.log(JSON.stringify({event,mode,environment:'Edge with intercepted synthetic course',...fields}));
const sleep = ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function wait(action,timeout=18000) {
  const end = performance.now()+timeout;
  do {
    const result = await action();
    if (result) return result;
    await sleep(200);
  } while (performance.now()<end);
  throw Error('Timed out waiting for Edge or extension state');
}
function pipe(child) {
  let id = 0;
  let buffer = Buffer.alloc(0);
  let closed;
  const pending = new Map();
  const events = new Map();
  const close = error => {
    closed = error;
    for (const callback of pending.values()) callback({error});
  };
  child.once('error', close);
  child.once('exit', code => close(Error('Edge exited with status '+code)));
  child.stdio[3].on('error', close);
  child.stdio[4].on('error', close);
  child.stdio[4].on('data', chunk => {
    buffer = Buffer.concat([buffer,chunk]);
    let end;
    while ((end=buffer.indexOf(0)) !== -1) {
      const data = JSON.parse(buffer.subarray(0,end).toString('utf8'));
      buffer = buffer.subarray(end+1);
      pending.get(data.id)?.(data);
      events.get(JSON.stringify([data.sessionId,data.method]))?.(data.params);
    }
  });
  const scope = sessionId => ({
    on:(event, handler) => events.set(JSON.stringify([sessionId,event]), handler),
    send:(method, params = {}) => new Promise((resolve,reject) => {
      if (closed) {reject(closed);return;}
      const call = ++id;
      const timeout = setTimeout(() => {pending.delete(call);reject(Error('CDP timeout: '+method));}, 35000);
      pending.set(call, data => {
        clearTimeout(timeout);
        pending.delete(call);
        if (data.error) reject(Error(data.error.message));
        else resolve(data.result);
      });
      child.stdio[3].write(JSON.stringify({id:call,method,params,sessionId})+'\0');
    })
  });
  return {root:scope(), scope};
}
async function evaluate(client, expression) {
  const out = await client.send('Runtime.evaluate', {expression,awaitPromise:true,returnByValue:true});
  if (out.exceptionDetails) throw Error(out.exceptionDetails.exception?.description || out.exceptionDetails.text);
  return out.result.value;
}


async function main() {
  const child = spawn(edge,['--headless=new','--remote-debugging-pipe','--no-first-run','--no-default-browser-check',
    '--disable-background-networking','--disable-sync','--disable-session-crashed-bubble',
    '--proxy-server=http://127.0.0.1:9','--proxy-bypass-list=studywisdomh5.zhihuishu.com',
    '--host-resolver-rules=MAP studywisdomh5.zhihuishu.com ~NOTFOUND','--user-data-dir='+profile,
    '--disable-extensions-except='+extension,'--load-extension='+extension,'about:blank'],
    {windowsHide:true,stdio:['ignore','ignore','pipe','pipe','pipe']});
  let stderr = '';
  child.stderr.on('data',chunk=>{stderr=(stderr+chunk).slice(-2500);});
  child.on('error',error=>{stderr=error.message;});
  log('start',{version:manifest.version});
  try {
    const transport = pipe(child);
    const {root} = transport;
    log('browser',{product:(await root.send('Browser.getVersion')).product});
    const worker = await wait(async()=>{
      const {targetInfos} = await root.send('Target.getTargets');
      return targetInfos.find(target=>target.type==='service_worker' && /^chrome-extension:\/\/[a-p]{32}\/worker\.js$/.test(target.url));
    });
    const origin = 'chrome-extension://'+new URL(worker.url).hostname;
    const open = async url=>{
      const {targetId} = await root.send('Target.createTarget',{url,background:true});
      const {sessionId} = await root.send('Target.attachToTarget',{targetId,flatten:true});
      return {...transport.scope(sessionId),close:()=>root.send('Target.closeTarget',{targetId}),
        activate:()=>root.send('Target.activateTarget',{targetId})};
    };
    const popup = await open(origin+'/popup.html');
    await wait(()=>evaluate(popup,'document.readyState==="complete" && typeof refresh==="function"'));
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
    const args = {root,profile,origin,open,popup,evaluate,wait,value,send,log,snapshot,connectWorker};
    const passes = mode==='return' ? await require('./edge_return.cjs')(args) :
      mode==='community' ? await require('./edge_community.cjs')(args) : await require('./edge_native.cjs')({...args,mode});
    log('finish',{status:'passed',passes});
  } catch (error) {
    log('finish',{status:'failed',error:error.message});
    if (error.stack) process.stderr.write(error.stack+'\n');
    if (stderr) process.stderr.write(stderr);
    process.exitCode = 1;
  } finally {
    child.kill();
  }
}

main().catch(error=>{console.error(error);process.exitCode=1;});
