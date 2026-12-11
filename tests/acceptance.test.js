'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {observe,format,allowlisted} = require('../scripts/accept-local.cjs');

test('local observer counts new verified results and tracks login without emitting course data', async t => {
  const course = 'privateCourseSynthetic';
  const point = 'syntheticPrivatePoint';
  const question = 'syntheticPrivateQuestion';
  const intent = 'syntheticPrivateAttempt';
  const key = 'auto-v2:course:'+course;
  const home = 'https://studywisdomh5.zhihuishu.com/study/mastery?recruitAndCourseId='+course;
  let tabs = [];
  let run = {state:'running',batch:{id:'syntheticPrivateBatch',stage:'answer',points:{[point]:{}},
    questions:{[question]:{stem:'syntheticPrivateStem'}},answers:{[point]:{[question]:['syntheticPrivateAnswer']}}},done:{}};
  globalThis.chrome = {
    tabs:{query:async () => tabs},
    storage:{local:{get:async requested => {
      assert.equal(requested,key);
      return {[key]:run};
    }}}
  };
  t.after(() => {
    delete globalThis.chrome;
    delete globalThis.msaLocalAcceptance;
  });
  assert.deepEqual(await observe(),{selection:'missing'});
  tabs = [{url:home},{url:home}];
  assert.deepEqual(await observe(),{selection:'multiple'});
  tabs.pop();
  assert.equal((await observe()).newHundred,0);
  tabs = [];
  run = {...run,state:'login'};
  assert.equal((await observe()).login,'waiting');
  run = {...run,state:'complete',done:{[point]:{mastery:100,verifiedBy:'heatmap',intent,result:{correct:2,total:2}}}};
  const resumed = await observe();
  assert.equal(resumed.login,'preserved');
  assert.equal(resumed.newHundred,1);
  assert.equal(resumed.answered,1);
  assert.equal(allowlisted(resumed),true);
  assert.equal(allowlisted({...resumed,login:'syntheticPrivateText'}),false);
  assert.doesNotMatch(JSON.stringify(resumed)+format(resumed),/private|https|synthetic/i);

  run = {...run,state:'login'};
  assert.equal((await observe()).login,'waiting');
  run = {...run,state:'running',batch:{...run.batch,answers:{}}};
  assert.equal((await observe()).login,'changed');
});
