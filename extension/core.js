/* Original implementation; no upstream source copied. */
(function(root){
  'use strict';
  const norm = x => String(x ?? '').normalize('NFKC').replace(/\s+/g,' ').trim();
  const lines = t => String(t??'').split(/\r?\n/).map(norm).filter(Boolean);
  const key = q => JSON.stringify([norm(q.stem),q.type,q.options.map(o=>norm(o.text)).sort()]);
  const jsonKeyTokens = /"(?:\\.|[^"\\])*"(?:\s*(:))?/gs;
  function parseUniqueJSON(source) {
    const data = JSON.parse(source);
    const keyCount = text => {
      let count = 0;
      for (const token of text.matchAll(jsonKeyTokens)) if (token[1]) count++;
      return count;
    };
    if (keyCount(source) !== keyCount(JSON.stringify(data))) throw Error('JSON has duplicate object keys');
    return data;
  }
  function parse(text){
    const out=[]; let q=null, type='unknown', opt=null, reading=null;
    const finish=()=>{if(q && q.stem && q.options.length>=2 && new Set(q.options.map(o=>o.key)).size===q.options.length && new Set(q.options.map(o=>norm(o.text))).size===q.options.length && q.options.every(o=>o.text)) {q.explanation=norm(q.explanation);out.push(q);} q=null; opt=null; reading=null;};
    for(const l of lines(text)){
      if (/^(单选题|多选题|判断题)$/.test(l)){finish();type=({'单选题':'single','多选题':'multi','判断题':'judge'})[l];continue;}
      const m=l.match(/^(\d+|NaN)[、.．]\s*(.*)$/);
      if(m){finish();q={index:m[1]==='NaN'?null:Number(m[1]),type,stem:m[2],options:[],reference:'',explanation:''};continue;}
      if(!q)continue;
      if (/^(答题卡|客观题|上一题|下一题|提交|重新答题|已作答|未作答|答对|答错|返回|关闭|完成)$/.test(l)){finish();continue;}
      const a=l.match(/^(?:参考答案|正确答案)\s*(?:[:：]\s*(.*))?$/); if(a){q.reference=a[1]||'';opt=null;reading='reference';continue;}
      const e=l.match(/^(?:答案解析|题目解析)\s*(?:[:：]\s*(.*))?$/); if(e){q.explanation=e[1]||'';opt=null;reading='explanation';continue;}
      if(/^(?:回答(?:正确|错误)|答对了|答错了)[!。！]?$/.test(l)){opt=null;continue;}
      if(reading==='reference'){if(!q.reference)q.reference=l;continue;}
      if(reading==='explanation'){q.explanation+=' '+l;continue;}
      const o=l.match(/^([A-H])[.．、]\s*(.*)$/);
      if(o){opt={key:o[1],text:o[2]};q.options.push(opt);continue;}
      if(q.type==='judge' && /^(对|错|正确|错误)$/.test(l)){opt={key:l,text:l};q.options.push(opt);continue;}
      if(opt) opt.text=norm(opt.text+' '+l);
      else if(!q.options.length) q.stem=norm(q.stem+' '+l);
    }
    finish();return out;
  }
  function valid(q,answers){
    if(!Array.isArray(answers)||!answers.length||answers.some(answer=>typeof answer!=='string')||
       !['single','multi','judge'].includes(q.type))return null;
    const a=answers.map(norm);if(new Set(a).size!==a.length || (q.type!=='multi'&&a.length!==1))return null;
    if(a.some(x=>!q.options.some(o=>norm(o.text)===x)))return null;
    return a;
  }
  function fromReference(q){
    if(!q.reference)return null;
    const s=norm(q.reference).toUpperCase();
    if(q.type==='judge') {const m=q.options.find(o=>norm(o.text)===s||o.key===s);return m?valid(q,[m.text]):null;}
    if(!/^[A-H](?:[\s,、，;；|]*[A-H])*$/.test(s))return null;
    const ks=s.match(/[A-H]/g);return valid(q,ks.map(k=>q.options.find(o=>o.key===k)?.text));
  }
  function state(text){
    if(/还有\s*\d+\s*道题未作答/.test(text))return 'incomplete';
    if(/重新答题/.test(text)&&/答案解析|题目解析|参考答案|正确答案/.test(text))return 'review';
    if(/总题数/.test(text)&&/已答对/.test(text))return 'result';
    if(/答题卡/.test(text)&&/测试题目/.test(text))return 'exam';
    if(/掌握度热力图/.test(text))return 'mastery';return 'unknown';
  }
  const api={norm,lines,key,parse,parseUniqueJSON,valid,fromReference,state};if(typeof module!=='undefined')module.exports=api;else root.MSA=api;
})(globalThis);
