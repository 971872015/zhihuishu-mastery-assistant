/* The original Wisdom Tree controls for this course's mastery and practice pages. */
(() => {
'use strict';
const C = globalThis.MSA;
const Study = globalThis.MSAStudy;
const idFor = name => {
  const text = C.norm(name);
  if (!text || text.length > 300) return null;
  let hash = 0xcbf29ce484222325n;
  for (const byte of new TextEncoder().encode(text)) hash = BigInt.asUintN(64,(hash ^ BigInt(byte))*0x100000001b3n);
  return 'native-'+hash.toString(16);
};
const totalFrom = text => Number(C.norm(text).match(/(\d+)\s*知识点总数/)?.[1]);
const rendered = element => Boolean(element?.isConnected && element.getClientRects().length &&
  !element.closest('[hidden],[inert],[aria-hidden="true"]') && getComputedStyle(element).visibility==='visible');
function shown(element) {
  if (!rendered(element)) return false;
  for (let current=element; current; current=current.parentElement) {
    if (Number(getComputedStyle(current).opacity) === 0) return false;
  }
  return true;
}
function restriction(root) {
  if (root.querySelector('[data-msa-graded],[data-msa-restricted]')) return '页面标记了计分或限制自动化';
  if ([...root.querySelectorAll('iframe')].some(frame=>shown(frame) && /captcha|验证码|人机验证/i.test(
    (frame.title || '')+' '+(frame.getAttribute('src') || '')))) return '平台显示人机验证';
  const text = root.innerText || '';
  if (/(?:访问|请求|操作)(?:过于|太)频繁|请勿频繁(?:访问|操作)|已达到(?:访问|请求)频率上限/.test(text)) return '平台提示访问频率限制';
  if (/[^\n]{0,25}(?:禁止|严禁|不得|不允许)[^\n。]{0,30}(?:自动(?:化|答题|提交)|脚本|代答|外挂)/.test(text)) return '页面明确禁止自动化';
  if (/(?:本次|本练习|本测试|本题组|此测试|本测验)[^\n。]{0,18}(?<!(?:不|未))计入[^\n。]{0,12}(?:课程成绩|总评|学分)/.test(text)) return '页面明确提示计入课程成绩';
  return null;
}
function inspect(course) {
  const root = document.body;
  const path = location.pathname;
  const text = root.innerText || '';
  const blocked = restriction(root);
  if (path === '/study/mastery') {
    const loading = !text.includes('掌握度热力图') || !root.querySelector('li.item-box .item-box-name');
    return {root,native:true,offline:false,view:{course,phase:'mastery',point:null,allowed:!blocked,blocked,loading}};
  }
  const onResult = Study.resultPath.test(path);
  const onAnalysis = path === '/examAnalysis';
  if (path !== '/exam' && !onResult && !onAnalysis) return null;
  const params = new URL(location.href).searchParams;
  const nameParam = onResult ? 'nodeName' : 'name';
  const names = params.getAll(nameParam);
  const name = C.norm(names[0]);
  const point = idFor(name);
  const knowledge = Study.knowledgeId(location.href);
  if (names.length!==1 || !point || !knowledge) return null;
  if (onAnalysis) {
    const title = C.norm(root.querySelector('.header .nodename')?.textContent);
    const mismatch = Boolean(title && name!==title);
    return {root,native:true,offline:false,view:{course,point,name,knowledge,phase:'analysis',
      loading:!title || !root.querySelector('.answer-card .list .item'),allowed:!blocked && !mismatch,
      blocked:blocked || (mismatch ? '解析页知识点与课程导航记录不一致' : null)}};
  }
  if (onResult) {
    const panel = resultPanel(root);
    const titles = [...root.querySelectorAll('.backup-title')].filter(rendered);
    const title = C.norm(titles.length===1 ? titles[0].textContent : '');
    const mismatch = Boolean(title && title!==name);
    const labels = C.lines(text);
    const recognizable = title===name && (panel ||
      (labels.includes('总题数') && labels.includes('已答对') && labels.includes('掌握度')));
    return {root,native:true,offline:false,view:{course,point,name,knowledge,
      phase:recognizable ? 'result' : 'pending-result',loading:!recognizable,allowed:!blocked && !mismatch,
      blocked:blocked || (mismatch ? '结果页知识点与课程导航记录不一致' : null)}};
  }
  const liveForm = root.querySelector('.exam-item') && root.querySelector('.answer-card');
  const state = liveForm ? 'exam' : C.state(text);
  const resultHeading = !liveForm && C.lines(text).some(line=>/^(?:测试|练习|答题)结果$/.test(line));
  const phase = liveForm ? 'exam' : state==='result' || state==='review' || resultHeading ? 'result' : 'pending-result';
  return {root,native:true,offline:false,view:{course,phase,point,name,knowledge,loading:phase==='pending-result',allowed:!blocked,blocked}};
}
function cards(root) {
  const summaries = new Map();
  const named = new Set();
  let exemptPanels = 0;
  const exemptLabel = C.norm('该知识点为免考知识点，不计入掌握度。');
  for (const panel of root.querySelectorAll('.mastery-box-custom-popover .custom-content')) {
    const name = C.norm(panel.querySelector('strong.name')?.textContent);
    if (name) named.add(name);
    else if (C.norm(panel.querySelector(':scope > div.name')?.textContent) === exemptLabel) exemptPanels++;
    const match = C.norm(panel.querySelector('.text > span')?.textContent).match(/^(\d{1,3}(?:\.\d+)?)\s*%$/);
    if (!name || !match || Number(match[1]) > 100) continue;
    if (summaries.has(name)) throw Error('真实热力图存在重名的掌握度记录');
    summaries.set(name,{mastery:Number(match[1]),panel});
  }
  const list = [...root.querySelectorAll('li.item-box')].filter(rendered).map(card=>{
    const trigger = card.querySelector('.item-box-name');
    const name = C.norm(trigger?.textContent);
    const data = summaries.get(name);
    if (!idFor(name)) throw Error('真实热力图有卡片缺少知识点名称');
    return {id:idFor(name),trigger,name,mastery:data?.mastery ?? null,panel:data?.panel};
  });
  const exemptCards = list.filter(({trigger,name})=>!named.has(name) && trigger.closest('li.item-box').classList.contains('blue'));
  if (exemptCards.length && exemptCards.length === exemptPanels) {
    const metrics = [...root.querySelectorAll('.basicInfo-box .mastery-data-ul > li')].filter(row=>
      rendered(row) && C.norm(row.querySelector('.text')?.textContent) === '免考个数');
    const reported = metrics.length === 1 ? C.norm(metrics[0].querySelector('.num')?.textContent) : '';
    // The platform assigns blue to exempt cards and omits their named score popovers.
    if (/^\d+$/.test(reported) && Number(reported) === exemptCards.length) {
      for (const card of exemptCards) card.exempt = true;
    }
  }
  return {list,total:totalFrom(root.innerText)};
}
function pointButton(card) {
  const entries = [...(card?.panel?.querySelectorAll('button') || [])].filter(button=>shown(button) && !button.disabled &&
    C.norm(button.innerText)==='提升掌握度');
  return entries.length===1 ? entries[0] : null;
}
function labelled(root, labels) {
  if (!root) return null;
  const match = node=>labels.includes(C.norm(node.textContent)) && shown(node) &&
    !node.matches('.disabled,:disabled,[aria-disabled=true]');
  const controls = [...root.querySelectorAll('button,a,[role=button],.submit')].filter(match);
  if (controls.length) return controls.length===1 ? controls[0] : null;
  const nodes = [...root.querySelectorAll('div,span')].filter(match);
  const outer = nodes.filter(node=>!nodes.some(other=>node!==other && other.contains(node)));
  return outer.length===1 ? outer[0] : null;
}
const analysisLabels = ['查看作答记录与解析','查看答题记录与解析','查看答案解析','查看解析'];
const openAnalysis = root => labelled(resultPanel(root) || root,analysisLabels);
const pointAnalysis = card => labelled(card?.panel,[...analysisLabels,'查看作答记录','查看答题记录']);
const retryAnalysis = root => labelled(root.querySelector('.header .right'),['重新答题']);
function analysisSnapshot(root) {
  const fields = [...root.querySelectorAll('.left-box .exam-item .question-item')].filter(rendered);
  const card = answerCard(root);
  if (card.length>50) return null;
  const types = {'单选题':'single','多选题':'multi','判断题':'judge'};
  const rows = fields.map(field=>{
    const index = Number(C.norm(field.querySelector('.option-index')?.textContent).match(/^(\d+)[、.]?$/)?.[1]);
    const stem = C.norm(field.querySelector('.option-name')?.textContent);
    const type = types[C.norm(field.querySelector('.quest-type')?.textContent)];
    const result = field.querySelector('.question-result');
    const message = C.norm(result?.querySelector('p')?.textContent);
    if (!Number.isInteger(index) || index<1 || index>card.length || !stem || !type) return null;
    const labels = [...field.querySelectorAll('label.el-radio,label.el-checkbox')];
    const options = labels.map(label=>{
      const caption = label.querySelector('.el-radio__label,.el-checkbox__label');
      const prefix = C.norm(caption?.firstElementChild?.textContent).match(/^([A-H])[.、]$/)?.[1];
      const text = C.norm(caption?.querySelector('.preStyle')?.textContent) || optionText(caption,type);
      return {key:prefix || (type==='judge' ? text : null),text};
    });
    if (options.length<2 || options.length>8 || options.some(row=>!row.key || !row.text) ||
        new Set(options.map(row=>row.key)).size!==options.length || new Set(options.map(row=>row.text)).size!==options.length) return null;
    const selections = labels.map(label=>{
      const input = label.querySelector('input[type=radio],input[type=checkbox]');
      return input ? selected(input) : label.classList.contains('is-checked');
    });
    if (selections.includes(null)) return null;
    const answers = options.filter((_,j)=>selections[j]).map(row=>row.text);
    const green = card[index-1].classList.contains('green');
    const red = card[index-1].classList.contains('red');
    if (green && red) return null;
    const positive = /^(?:回答正确|答对)/.test(message);
    const negative = /^(?:回答错误|答错)/.test(message);
    const blank = /^(?:未作答|尚未作答|没有作答|未回答)/.test(message);
    const valid = C.valid({type,options},answers);
    const status = green && positive && valid ? 'correct' : red && negative && valid ? 'wrong' :
      !green && !answers.length && (blank || !red && !message &&
        labels.every(label=>label.matches('.is-disabled') || label.querySelector('input:disabled'))) ? 'unanswered' : null;
    if (!status) return null;
    const question = {stem,type,options};
    const explanation = field.querySelector('.html-v-analysis')?.textContent.trim() || '';
    const explicit = C.lines(field.innerText).map(line=>line.match(/^(?:正确答案|参考答案)\s*:\s*(.+)$/)?.[1]).filter(Boolean);
    const marked = labels.flatMap((label,j)=>label.classList.contains('is-correct') ||
      label.getAttribute('data-correct')==='true' ? [options[j].text] : []);
    const mentions = [...explanation.matchAll(/(?:^|[。!])\s*(?:(?:本题)?(?:正确答案|参考答案)(?:\s*:|\s*是|\s*为)|(?:因此|所以)?故选|本题应选)\s*([^。!]+)(?=[。!]|$)/g)]
      .map(hit=>hit[1].trim());
    const references = [...new Set([...explicit,...mentions].map(text=>text.replace(/[。!]$/,'')))];
    const reference = references.length===1 ? references[0] : '';
    const stated = reference && (C.fromReference({...question,reference}) ||
      C.valid(question,[reference.replace(/^[「『“"]|[」』”"]$/g,'')]));
    const exact = !references.length && C.valid(question,[explanation.replace(/[。!]$/,'')]);
    const expected = references.length>1 ? null : marked.length ?
      ((!stated || marked.length===stated.length && marked.every(x=>stated.includes(x))) ? C.valid(question,marked) : null) :
      stated || exact || null;
    return {index,question,answers,status,expected,explanation};
  }).filter(Boolean);
  if (new Set(rows.map(row=>row.index)).size!==rows.length) return null;
  return {total:card.length,rows};
}
function revealAnalysis(root, index) {
  const current = answerCard(root)[index-1];
  if (!shown(current)) return false;
  current.scrollIntoView({block:'nearest',inline:'nearest'});
  current.click();
  const next = [...root.querySelectorAll('.left-box .exam-item .option-index')].find(item=>
    Number(C.norm(item.textContent).match(/^\d+/)?.[0])===index);
  (next || root.querySelector('.left-box .exam-item:last-child'))?.scrollIntoView({block:'end',inline:'nearest'});
  return true;
}
function revealPoint(card) {
  if (!shown(card?.trigger)) return false;
  card.trigger.scrollIntoView({block:'nearest',inline:'nearest'});
  const rect=card.trigger.getBoundingClientRect();
  const coords={clientX:rect.x+rect.width/2,clientY:rect.y+rect.height/2,view:window};
  for (const name of ['pointerover','pointerenter','mouseover','mouseenter']) {
    const EventType=name.startsWith('pointer')?PointerEvent:MouseEvent;
    card.trigger.dispatchEvent(new EventType(name,{...coords,pointerType:'mouse',bubbles:name.endsWith('over')}));
  }
  return true;
}
function answerCard(root) {
  const nodes=[...root.querySelectorAll('.answer-card .list .item')].filter(rendered);
  if (!nodes.length || !nodes.every((node,i)=>C.norm(node.innerText)===String(i+1))) {
    throw Error('真实答题卡题号不连续或无法识别');
  }
  return nodes;
}
function form(root) {
  const allFields=[...root.querySelectorAll('.left-box .exam-item')];
  const fields=allFields.filter(rendered);
  const card=answerCard(root);
  const totals=card.length;
  if (fields.length!==1 || allFields.length!==totals) {
    throw Error('真实题组的题目与答题卡数量不一致');
  }
  const active=card.filter(node=>node.classList.contains('active'));
  if (active.length!==1) throw Error('答题卡未显示唯一的当前题号');
  const index=card.indexOf(active[0]);
  if (fields[0]!==allFields[index]) throw Error('题面与答题卡的当前题号不一致');
  return {form:fields[0].parentElement,fields,total:totals,page:index+1};
}
function button(root, name) {
  const selectors={prev:'.up-btn',next:'.next-btn',submit:'.header .submit'};
  const labels={prev:'上一题',next:'下一题',submit:'提交'};
  const nodes=[...root.querySelectorAll(selectors[name])].filter(node=>shown(node) &&
    !node.matches('.disabled,:disabled,[aria-disabled="true"]') && C.norm(node.innerText)===labels[name]);
  return nodes.length===1?nodes[0]:null;
}
function incomplete(root) {
  return [...root.querySelectorAll('[role=alert],[role=dialog],.el-message,.el-message-box')].some(element=>
    shown(element) && C.state(element.innerText)==='incomplete');
}
function resultPanel(root) {
  const panels = [...root.querySelectorAll('.point')].filter(panel=>shown(panel) &&
    panel.querySelector(':scope > .backup > .backup-title') && panel.querySelector('.point-main .line1-count'));
  return panels.length===1 ? panels[0] : null;
}
function historyReturns(home, steps) {
  const history = window.navigation;
  const from = history?.currentEntry?.index;
  if (!Number.isInteger(from)) return false;
  const to = history.entries().find(entry=>entry.index===from-steps)?.url;
  return to===home;
}
function masteryBack(root, home) {
  const panel = resultPanel(root);
  if (panel && historyReturns(home,2)) {
    const arrows = [...panel.querySelectorAll(':scope > .backup > .backup-icon')].filter(arrow=>shown(arrow) && arrow.querySelector('svg'));
    if (arrows.length===1) return arrows[0];
  }
  if (location.pathname==='/exam' && historyReturns(home,1)) {
    const controls = [...root.querySelectorAll('.exam > .header > .right > .close-btn > img')].filter(shown);
    if (controls.length===1) return controls[0];
  }
  const links = [...root.querySelectorAll('a[href]')].filter(link=>shown(link) && link.href===home &&
    C.norm(link.innerText || link.getAttribute('aria-label'))==='返回掌握度');
  return links.length===1 ? links[0] : null;
}
function optionText(label,type) {
  const text=C.norm(label?.textContent);
  return type === 'judge' ? text : text.match(/^[A-H][.、]\s*(.*)$/)?.[1];
}
function selected(input) {
  const label = input.closest('label.el-radio,label.el-checkbox');
  if (!label) return input.checked;
  const indicator = input.closest('.el-radio__input,.el-checkbox__input');
  const checked = label.classList.contains('is-checked');
  // The component model updates both indicators after the browser's input event.
  if (indicator && indicator.classList.contains('is-checked') !== checked) return null;
  return checked;
}
// textContent is also available on questions hidden by the current page.
const questionText = field => C.norm(field.textContent);
function completeCard(root, active, verifiedText) {
  const fields=[...root.querySelectorAll('.left-box .exam-item')];
  const card = answerCard(root);
  return fields.length===active.total && card.length===active.total && fields.every((field,index)=>{
    const scanned=active.scanned[index+1];
    if (!scanned || verifiedText.get(index+1)!==questionText(field)) return false;
    const expected=C.valid(scanned.question,active.answers[scanned.key]?.answers);
    if (card[index].matches('.unanswered,[data-status=unanswered]') ||
        /未作答|尚未作答/.test(card[index].getAttribute('aria-label') || '')) return false;
    const inputs = [...field.querySelectorAll('input[type=radio],input[type=checkbox]')];
    const options = inputs.map(input=>({text:optionText(input.closest('label'),scanned.question.type),state:selected(input)}));
    return Boolean(expected && options.length===scanned.question.options.length &&
      new Set(options.map(({text})=>text)).size===options.length &&
      options.every(({text,state})=>scanned.question.options.some(option=>option.text===text) && state===expected.includes(text)));
  });
}
function result(root) {
  const panel = resultPanel(root);
  if (panel) {
    const totals = [...panel.querySelectorAll('.line1-count .line1-count-total')];
    const count = label => {
      const readable = totals.filter(row=>shown(row) && C.norm(row.querySelector('.line1-count-total-title')?.innerText)===label);
      const value = readable.length===1 && C.norm(readable[0].querySelector('.line1-count-total-num')?.innerText);
      return /^\d+$/.test(value) ? Number(value) : null;
    };
    const pct = C.norm(panel.querySelector('.charts-label-rate')?.innerText).match(/^(\d{1,3}(?:\.\d+)?)\s*%$/);
    return {total:count('总题数'),correct:count('已答对'),mastery:pct && Number(pct[1])<=100 ? Number(pct[1]) : null};
  }
  const lines=C.lines(root.innerText);
  const count=labels=>{
    const values = lines.flatMap((text,index)=>{
      const row = text.match(new RegExp('^(?:'+labels+')[ :]*(\\d+)?\\s*(?:道?题|道)?$'));
      const hit = row && (row[1] || lines[index+1]?.match(/^(\d+)\s*(?:道?题|道)?$/)?.[1]);
      return hit ? [Number(hit)] : [];
    });
    return values.length && values.every(value=>value===values[0]) ? values[0] : null;
  };
  const mastery=lines.map(line=>line.match(/^掌握度\s*:?\s*(\d+(?:\.\d+)?)%$/)?.[1]).filter(Boolean);
  const fractions=lines.map(line=>line.match(/^(?:已答对|答对|正确题数)\s*:?\s*(\d+)\s*\/\s*(\d+)\s*(?:道?题|道)?$/)).filter(Boolean);
  const correct = count('已答对|答对|正确题数');
  const total = count('总题数|共|总计');
  const fraction = fractions.length===1 ? fractions[0] : null;
  return {correct:correct ?? (fraction ? Number(fraction[1]) : null),total:total ?? (fraction ? Number(fraction[2]) : null),
    mastery:mastery.length===1 && Number(mastery[0])<=100 ? Number(mastery[0]) : null};
}
function feedback(root) {
  return C.parse(root.innerText).flatMap(question=>{
    const expected = C.fromReference(question);
    return expected ? [{key:C.key(question),expected,explanation:C.norm(question.explanation).slice(0,2000)}] : [];
  }).slice(0,50);
}
globalThis.MSANativeCourse={inspect,restriction,cards,pointButton,revealPoint,form,button,incomplete,masteryBack,historyReturns,
  selected,questionText,completeCard,result,feedback,openAnalysis,pointAnalysis,retryAnalysis,analysisSnapshot,revealAnalysis};
})();
