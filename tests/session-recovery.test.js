'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const Auth = require('../extension/auth-recovery');

const course = 'synthetic-course';
const origin = 'https://studywisdomh5.zhihuishu.com';
const query = '?recruitAndCourseId='+course;
const home = origin+'/study/mastery'+query;
const route = (origin, target) => origin+'?service='+encodeURIComponent(target);
const center = 'https://login.zhihuishu.com/';
const passport = 'https://passport.zhihuishu.com/login';

test('recognizes the official course login and its SSO continuation', () => {
  assert.deepEqual(Auth.loginRoute(route(center,home)),{page:'center',course});
  const exam = origin+'/exam'+query+'&knowledgeId=point';
  assert.deepEqual(Auth.loginRoute(route(center,exam)),{page:'center',course});
  const result = origin+'/pointOfMastery/c/r/point/map/exam'+query;
  const sso = 'https://cloudapi.polymas.com/oauth/login/ssoLogin?redirect='+encodeURIComponent(result);
  assert.deepEqual(Auth.loginRoute(route(passport,sso)),{page:'passport',course});
});

test('login navigation is associated only with an unambiguous trusted course URL', () => {
  assert.equal(Auth.loginRoute(route('https://fake-login.zhihuishu.com/',home)),null);
  assert.equal(Auth.loginRoute(route('http://login.zhihuishu.com/',home)),null);
  assert.equal(Auth.loginRoute(route(center+'register',home)),null);
  const rejected = [
    center, route(center,origin+'/course'+query), route(center,home+'&recruitAndCourseId=duplicate'),
    route(center,home)+'&redirect='+encodeURIComponent(home),
    route(center,'https://untrusted.example/'+query),
    route(center,'https://untrusted.example/?redirect='+encodeURIComponent(home)),
    route(center,home.replace('https://','https://user:token@'))
  ];
  for (const url of rejected) assert.deepEqual(Auth.loginRoute(url),{page:'center',course:null});
});

test('recovery destination is the saved heatmap of the same course', () => {
  assert.equal(Auth.savedHome(home,course),home);
  assert.equal(Auth.savedHome(home+'&ticket=fixture-artifact&darkMode=1#preview',course),home);
  assert.equal(Auth.savedHome(home,'other-course'),null);
  assert.equal(Auth.savedHome(origin+'/exam'+query,course),null);
  assert.equal(Auth.savedHome(origin+'/study/mastery',course),null);
  assert.equal(Auth.savedHome(route(center,home),course),null);
  assert.equal(Auth.savedHome(home.replace('https://','https://user:token@'),course),null);
});
