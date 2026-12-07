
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

const api = {courseId};
if (typeof module !== 'undefined') module.exports = api;
else root.MSAStudy = api;
})(globalThis);
