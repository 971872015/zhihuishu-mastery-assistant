'use strict';

(function (root) {
  const C = typeof module === 'undefined' ? root.MSA : require('./core');
  const encoder = new TextEncoder();
  const hex = /^[0-9a-f]{64}$/;
  const prefix = /^[0-9a-f]{2}$/;
  const catalogLimit = 32 * 1024;
  const shardLimit = 256 * 1024;
  const totalLimit = 4 * 1024 * 1024;
  const contributionLimit = 1000;
  const keyTokens = /"(?:\\.|[^"\\])*"(?:\s*(:))?/gs;
  const digest = async bytes => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)),
    byte => byte.toString(16).padStart(2, '0')).join('');
  const hash = value => digest(encoder.encode(value));
  const questionId = question => hash(C.key(question));
  const optionId = (question, option) => hash(JSON.stringify(['msa-option-v1', question, C.norm(option)]));
  const answerId = (question, options) => hash(JSON.stringify(['msa-answer-v1', question, options]));

  function exact(value, keys) {
    return Boolean(value && typeof value === 'object' && !Array.isArray(value) &&
      Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key)));
  }

  function source(value) {
    const match = typeof value === 'string' && value.trim().match(
      /^https:\/\/github\.com\/([a-z\d](?:[a-z\d-]{0,37}[a-z\d])?)\/([a-z\d_][a-z\d_.-]{0,99})\/?$/i);
    if (!match || match[2].endsWith('.') || /\.git$/i.test(match[2])) throw Error('请输入公共 GitHub 数据仓库的主页地址');
    const project = match.slice(1).join('/').toLowerCase();
    return {url: 'https://github.com/' + project, raw: 'https://raw.githubusercontent.com/' + project + '/main/'};
  }

  async function fingerprint(id, question, answers) {
    const valid = C.valid(question, answers);
    if (!valid) return null;
    const options = (await Promise.all(valid.map(option => optionId(id, option)))).sort();
    return {question: id, options, answer: await answerId(id, options)};
  }

  async function materialize(entry, question) {
    if (!entry) return null;
    const options = await Promise.all(question.options.map(async ({text}) => [await optionId(entry.question, text), text]));
    const text = new Map(options);
    return C.valid(question, entry.options.map(id => text.get(id)));
  }

  async function readBytes(url, limit, signal, fetcher) {
    const response = await fetcher(url, {method:'GET', credentials:'omit', redirect:'error', cache:'no-store',
      referrerPolicy:'no-referrer', signal});
    if (!response.ok || !response.body) throw Error('社区库下载失败（HTTP ' + response.status + '）');
    const reader = response.body.getReader();
    const chunks = [];
    let length = 0;
    try {
      for (;;) {
        const {value,done} = await reader.read();
        if (done) break;
        length += value.length;
        if (length > limit) throw Error('社区库文件超出大小限制');
        chunks.push(value);
      }
    } finally {
      if (length > limit) await reader.cancel().catch(()=>{});
      reader.releaseLock();
    }
    const bytes = new Uint8Array(length);
    let position = 0;
    for (const chunk of chunks) {
      bytes.set(chunk,position);
      position += chunk.length;
    }
    return bytes;
  }

  function json(bytes) {
    try {
      const source = new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(bytes);
      const data = JSON.parse(source);
      const count = value => [...value.matchAll(keyTokens)].filter(match=>match[1]).length;
      if (count(source) !== count(JSON.stringify(data))) throw Error('duplicate keys');
      return data;
    }
    catch { throw Error('社区库包含无效的 UTF-8 JSON'); }
  }

  async function shardEntries(bytes, shard, expected) {
    if (await digest(bytes) !== expected) throw Error('社区库分片校验失败：' + shard);
    const data = json(bytes);
    if (!exact(data,['schema','entries']) || data.schema !== 1 || !Array.isArray(data.entries) || !data.entries.length) {
      throw Error('社区库分片格式无效：' + shard);
    }
    let last = '';
    for (const entry of data.entries) {
      const valid = exact(entry,['question','options','answer']) && typeof entry.question === 'string' &&
        hex.test(entry.question) && entry.question.startsWith(shard) && entry.question > last &&
        Array.isArray(entry.options) && entry.options.length >= 1 && entry.options.length <= 8 &&
        entry.options.every((option,index)=>typeof option === 'string' && hex.test(option) &&
          (index === 0 || option > entry.options[index-1])) && typeof entry.answer === 'string' && hex.test(entry.answer);
      if (!valid || await answerId(entry.question,entry.options) !== entry.answer) {
        throw Error('社区库含无效、重复或冲突答案：' + shard);
      }
      last = entry.question;
    }
    return data.entries;
  }

  async function synchronize(value, previous, fetcher = fetch) {
    const target = source(value);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(Error('社区库下载超时，请重试')), 25000);
    try {
      return await downloadCatalog(target,previous,controller.signal,fetcher);
    } finally {
      clearTimeout(timer);
      controller.abort();
    }
  }

  async function downloadCatalog(target, previous, signal, fetcher) {
    const data = json(await readBytes(target.raw+'catalog.json',catalogLimit,signal,fetcher));
    if (!exact(data,['schema','version','shards']) || data.schema !== 1 ||
        !Number.isSafeInteger(data.version) || data.version < 1 ||
        !data.shards || typeof data.shards !== 'object' || Array.isArray(data.shards)) {
      throw Error('社区库目录格式或版本无效');
    }
    const shards = Object.entries(data.shards).sort(([a],[b])=>a.localeCompare(b));
    if (shards.some(([name,id])=>!prefix.test(name) || typeof id !== 'string' || !hex.test(id))) {
      throw Error('社区库分片目录无效');
    }
    const identity = await hash(JSON.stringify(shards));
    const existing = previous?.source === target.url ? previous : null;
    if (existing && (data.version < existing.version || (data.version === existing.version && identity !== existing.identity))) {
      throw Error('社区库版本回退或同版本的数据发生变化，已保留本地缓存');
    }
    if (existing?.version === data.version) return existing;
    const result = {};
    let size = 0;
    for (let start = 0; start < shards.length; start += 6) {
      const changed = await Promise.all(shards.slice(start,start+6).map(async ([name,id])=>{
        const old = existing?.shards[name];
        if (old?.id === id) return [name,old];
        const bytes = await readBytes(target.raw+'shards/'+name+'.json',shardLimit,signal,fetcher);
        return [name,{id,bytes:bytes.length,entries:await shardEntries(bytes,name,id)}];
      }));
      for (const [name,row] of changed) {
        size += row.bytes;
        if (size > totalLimit) throw Error('社区库超过本地缓存大小限制');
        result[name] = row;
      }
    }
    signal.throwIfAborted();
    return {source:target.url,version:data.version,identity,updatedAt:new Date().toISOString(),shards:result};
  }

  function index(cache) {
    return new Map(Object.values(cache?.shards || {}).flatMap(shard=>shard.entries.map(entry=>[entry.question,entry])));
  }

  const api = {questionId,optionId,answerId,fingerprint,materialize,synchronize,index,contributionLimit};
  if (typeof module === 'undefined') root.MSACommunity = api;
  else module.exports = api;
})(globalThis);
