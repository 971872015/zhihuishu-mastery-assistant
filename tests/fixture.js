(function (root) {
'use strict';
const seed = 20261206;
function course(initial = seed, count = 176) {
  let state = initial >>> 0;
  const random = () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
  const points = [];
  for (let index = 0; index < count; index++) {
    const n = index + 2;
    const type = ['single', 'multi', 'judge'][index % 3];
    const truth = n % 2 === 0;
    const template = {
      single: {
        stem: 'Compute ' + n + ' + 3.',
        options: [n + 2, n + 3, n + 4, n + 5].map(String),
        answers: [String(n + 3)]
      },
      multi: {
        stem: 'Select every multiple of ' + n + ' from the choices.',
        options: [n, n + 1, 2 * n, 2 * n + 1].map(String),
        answers: [String(n), String(2 * n)]
      },
      judge: {
        stem: n + ' is an even number. True or false?',
        options: ['对', '错'],
        answers: [truth ? '对' : '错']
      }
    }[type];
    for (let i = template.options.length - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1));
      [template.options[i], template.options[j]] = [template.options[j], template.options[i]];
    }
    points.push({
      id: 'synthetic-' + String(index + 1).padStart(3, '0'),
      delayMs: 8 + Math.floor(random() * 17),
      question: {type, stem: template.stem, options: template.options.map((text, i) => ({
        text, key: type === 'judge' ? text : String.fromCharCode(65 + i)
      }))},
      answers: template.answers
    });
  }
  return points;
}
function group(points, index) {
  return index === 0 ? [points[0],points[1]] : [points[index]];
}
const api = {seed, course, group};
if (typeof module !== 'undefined') module.exports = api;
else root.MSAFixture = api;
})(globalThis);
