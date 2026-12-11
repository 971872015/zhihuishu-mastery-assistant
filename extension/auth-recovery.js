(function (root) {
'use strict';

const Study = typeof module !== 'undefined' ? require('./study') : root.MSAStudy;

function urlFrom(value) {
  try {
    const url = new URL(value);
    return url.username || url.password ? null : url;
  } catch {
    return null;
  }
}

function targetCourse(value) {
  let url = urlFrom(value);
  if (url?.origin === 'https://cloudapi.polymas.com' && url.pathname === '/oauth/login/ssoLogin') {
    const redirects = url.searchParams.getAll('redirect');
    url = redirects.length === 1 ? urlFrom(redirects[0]) : null;
  }
  const course = Study.courseId(url?.href);
  if (!course) return null;
  return ['/study/mastery','/exam','/examAnalysis'].includes(url.pathname) || Study.resultPath.test(url.pathname) ? course : null;
}

function loginRoute(href) {
  const url = urlFrom(href);
  if (!url) return null;
  const page = url.origin === 'https://login.zhihuishu.com' && url.pathname === '/' ? 'center' :
    url.origin === 'https://passport.zhihuishu.com' && url.pathname === '/login' ? 'passport' : null;
  if (!page) return null;
  const targets = [...url.searchParams.getAll('service'),...url.searchParams.getAll('redirect')];
  return {page, course:targets.length === 1 ? targetCourse(targets[0]) : null};
}

function savedHome(href, course) {
  const url = urlFrom(href);
  if (!course || url?.pathname!=='/study/mastery' || Study.courseId(url.href)!==course) return null;
  return url.origin+'/study/mastery?'+new URLSearchParams({recruitAndCourseId:course});
}

const api = {loginRoute,savedHome};
if (typeof module !== 'undefined') module.exports = api;
else root.MSAAuthRecovery = api;
})(globalThis);
