'use strict';
((root)=>{
  const C = typeof module==='undefined' ? root.MSA : require('./core');
  const same = (a,b) => Array.isArray(a) && Array.isArray(b) &&
    JSON.stringify(a.map(C.norm).sort())===JSON.stringify(b.map(C.norm).sort());
  const plain = text => C.norm(text).toLowerCase().replace(/[\s\p{P}\p{S}]/gu,'');
  const tidy = text => plain(text)
    .replace(/建筑物/g,'建筑')
    .replace(/优美(?=流畅|舒展|自然)/g,'')
    .replace(/(?:的|之)(?=\p{Script=Han})/gu,'')
    .replace(/表达(?:画家|作者|人物|人们|个人)(?:的)?(情感|感情|思想)/g,'$1表达');

  function parts(option) {
    return option.split(/[,，、]|以及|并且|与|和(?!谐|平|睦)/).flatMap(part=>{
      const normalized = tidy(part);
      const core = normalized.replace(/^(?:加强|增强|促进|提升|提高|丰富|富有|注重|强调|着重|体现|表现|对)/,'')
        .replace(/^(?:作品|画家|作者)(?=.{3,})/,'');
      return [normalized,...(core!==normalized && core.length>=3 ? [core] : [])];
    }).filter(term=>term.length>=3).sort((a,b)=>b.length-a.length);
  }

  const leftNegative = /(?:并非|并不|不是|不属于|不能|不应|不选|不要选|没有|排除|错误的是|缺乏)(?:主要|直接|完全|所谓|具有|具备|表现|强调|体现|选项|选择)?$/;
  const rightNegative = /^(?:并非|(?:并)?不(?:是|属于|符合|成立|适用|(?:直接)?相关)|无关|是错误的)/;
  const unrelated = /^(?:这(?:一项|一点)?|其)?(?:与|和).{1,22}(?:并不|不|没有)(?:直接)?(?:相关|关联|关系)$/;
  const asksNegative = /哪[^,，。?？]{0,14}?(?:不(?:是|属于|能|包括|符合|正确|适合|相关)|有误|错误)|(?:不属于|不符合|不正确|不包括|除外)[?？:：。]?$/;

  function signals(options, explanation) {
    const clauses = C.norm(explanation).split(/[。！？!?;；,，\n]+/).map(tidy).filter(Boolean);
    const evidence = new Map(options.map(text=>[text,new Set()]));
    const probes = options.map(text=>[text,[...new Set([tidy(text),...parts(text)])].filter(Boolean)]);
    for (const [index,clause] of clauses.entries()) {
      const hits = probes.flatMap(([text,terms])=>{
        const term = terms.find(part=>clause.includes(part));
        if (!term) return [];
        if (term.length===1 && clause!==term) return [];
        if (term.length<=2 && !/^[\p{Script=Han}]+$/u.test(term)) return [];
        const at = clause.indexOf(term);
        const before = clause.slice(Math.max(0,at-18),at);
        const after = clause.slice(at+term.length,at+term.length+14);
        return [{text,at,negative:leftNegative.test(before) || rightNegative.test(after),
          uncertain:/(?:不一定|未必|不只是|不仅|不单是)$/.test(before)}];
      });
      const sharedNegation = hits.length===1 && unrelated.test(clauses[index+1] || '');
      for (const hit of hits) {
        if (!hit.uncertain) evidence.get(hit.text).add(hit.negative || sharedNegation ? -1 : 1);
      }
    }
    return evidence;
  }

  function infer(question,{expected,explanation='',rejected=[]} = {}) {
    const previous = rejected.filter(row=>C.valid(question,row));
    const options = question.options.map(({text})=>C.norm(text));
    const single = question.type==='single' || question.type==='judge';
    const ruledOut = new Set(single ? previous.map(row=>C.norm(row[0])) : []);
    const usable = answers => answers && !previous.some(row=>same(row,answers)) && !answers.some(x=>ruledOut.has(x));
    const explicit = C.valid(question,expected);
    if (explicit) return {answers:usable(explicit)?explicit:null,excluded:[...ruledOut],method:usable(explicit)?'explicit':null};
    if (!single) return {answers:null,excluded:[],method:null};
    const sign = asksNegative.test(C.norm(question.stem)) ? -1 : 1;
    const evidence = signals(options,explanation);
    const supported = [];
    const conflicting = new Set();
    for (const [option,values] of evidence) {
      if (values.size>1) conflicting.add(option);
      else if (values.has(-sign)) ruledOut.add(option);
      else if (values.has(sign)) supported.push(option);
    }
    const remaining = options.filter(option=>!ruledOut.has(option));
    const candidates = supported.filter(option=>!ruledOut.has(option));
    const winner = candidates.length===1 && !remaining.some(option=>conflicting.has(option)) ? candidates[0] :
      remaining.length===1 && !conflicting.has(remaining[0]) ? remaining[0] : null;
    return {answers:winner?[winner]:null,excluded:[...ruledOut],
      method:winner ? (candidates.length===1 ? (sign===-1 ? 'negative' : 'text') : 'elimination') : null};
  }

  const api = {infer};
  if (typeof module==='undefined') root.MSAAnalysisInference=api;
  else module.exports=api;
})(globalThis);
