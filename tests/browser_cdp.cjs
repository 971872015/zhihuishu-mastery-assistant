'use strict';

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
  child.once('exit', code => close(Error('Browser exited with status '+code)));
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

module.exports = {pipe,evaluate};
