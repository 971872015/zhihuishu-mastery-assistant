(function (root) {
'use strict';
function endpoint(raw) {
  const value = String(raw ?? '').trim();
  let url;
  try { url = new URL(value); } catch { throw Error('请输入有效的 API Base URL'); }
  const loopback = ['127.0.0.1','localhost'].includes(url.hostname);
  if (url.username || url.password || url.search || url.hash ||
      (url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback))) {
    throw Error('API Base URL 需为 HTTPS 或本机 HTTP，且不含账号、查询参数或片段');
  }
  const path = url.pathname.replace(/\/+$/, '');
  url.pathname = path.endsWith('/chat/completions') ? path : path + '/chat/completions';
  return {url:url.href, permission:url.protocol+'//'+url.hostname+'/*'};
}
const api = {endpoint};
if (typeof module !== 'undefined') module.exports = api;
else root.MSAAnswerAPI = api;
})(globalThis);
