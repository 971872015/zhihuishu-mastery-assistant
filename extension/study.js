
(function (root) {
'use strict';

function courseId(href) {
  try {
    const url = new URL(href);
    if (url.origin !== 'https://studywisdomh5.zhihuishu.com') return null;
    const ids = url.searchParams.getAll('recruitAndCourseId');
    return ids.length === 1 && /^[\w-]{1,128}$/.test(ids[0]) ? ids[0] : null;
  } catch {
    return null;
  }
}

const resultPath = /^\/pointOfMastery\/(?:[\w-]{1,128}\/){4}[\w-]{1,128}\/?$/;
function knowledgeId(href) {
  if (!courseId(href)) return null;
  const url = new URL(href);
  if (resultPath.test(url.pathname)) return url.pathname.split('/')[4];
  if (!['/exam','/examAnalysis'].includes(url.pathname)) return null;
  const ids = url.searchParams.getAll('knowledgeId');
  return ids.length === 1 && /^[\w-]{1,128}$/.test(ids[0]) ? ids[0] : null;
}

const api = {courseId,knowledgeId,resultPath};
if (typeof module !== 'undefined') module.exports = api;
else root.MSAStudy = api;
})(globalThis);
