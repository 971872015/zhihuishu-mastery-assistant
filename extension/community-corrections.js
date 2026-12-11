'use strict';
((root)=>{
  const Community = typeof module==='undefined' ? root.MSACommunity : require('./community');
  const official = 'https://github.com/971872015/mastery-community-bank';
  const upstream = '971872015/mastery-community-bank';
  const origin = 'https://api.github.com/*';
  const accountName = /^[a-z\d](?:[a-z\d-]{0,37}[a-z\d])?$/i;
  const hex = /^[a-f0-9]{64}$/;
  const tokenFormat = /^(?:github_pat_|ghp_|ghu_)[a-zA-Z0-9_]{20,255}$/;

  function proposal(old, next) {
    if (old?.source!==official || !Number.isSafeInteger(old.version) || old.version<1 ||
        !hex.test(old.answer) || !hex.test(next.question) || !hex.test(next.answer) || old.answer===next.answer) return null;
    return {schema:1,question:next.question,previousAnswer:old.answer,replacement:next,
      catalogVersion:old.version,verification:'platform-incorrect-then-correct'};
  }

  function matches(entry, correction, version) {
    return version===correction.catalogVersion && entry?.question===correction.question && entry.answer===correction.previousAnswer;
  }

  async function submit(correction,{account,token,allowed=async()=>true,fetcher=fetch}) {
    if (!accountName.test(account) || !tokenFormat.test(token)) throw Error('请配置可提交社区纠错 PR 的 GitHub 凭据');
    const repository = account.toLowerCase()+'/mastery-community-bank';
    const suffix = await Community.answerId(correction.question,[correction.previousAnswer,correction.replacement.answer]);
    const branch = 'msa-correction-'+suffix.slice(0,32)+'-v'+correction.catalogVersion;
    const filename = 'corrections/'+suffix.slice(0,32)+'.json';
    const encoded = btoa(JSON.stringify(correction,null,2)+'\n');
    const controller = new AbortController();
    const timeout = setTimeout(()=>controller.abort(),23000);
    async function request(path,method='GET',body,missing=false) {
      if (!await allowed()) throw Object.assign(Error('自动纠错贡献授权已关闭'),{disabled:true});
      const response = await fetcher('https://api.github.com'+path,{
        method,redirect:'error',credentials:'omit',cache:'no-store',referrerPolicy:'no-referrer',signal:controller.signal,
        headers:{Accept:'application/vnd.github+json',Authorization:'Bearer '+token,
          'X-GitHub-Api-Version':'2022-11-28',...(body ? {'Content-Type':'application/json'} : {})},
        ...(body ? {body:JSON.stringify(body)} : {})
      });
      if (missing && response.status===404) return null;
      if (!response.ok) throw Object.assign(Error('GitHub HTTP '+response.status),{status:response.status});
      return response.json();
    }
    const head = encodeURIComponent(account+':'+branch);
    const find = async ()=> (await request('/repos/'+upstream+'/pulls?state=all&base=main&head='+head)).find(pr=>
      pr.head?.ref===branch && pr.head.repo?.full_name?.toLowerCase()===repository);
    try {
      const old = await find();
      if (old) return {number:old.number,state:old.state==='open' ? 'submitted' : 'closed'};
      const fork = await request('/repos/'+repository);
      if (repository!==upstream && (!fork.fork || fork.parent?.full_name?.toLowerCase()!==upstream || fork.private)) {
        throw Error('GitHub 仓库必须是社区答案库的公开 fork');
      }
      const ref = '/repos/'+repository+'/git/ref/heads/'+branch;
      if (!await request(ref,'GET',undefined,true)) {
        // A fork references the upstream commit when its main has synced. Start from that exact
        // commit and never copy unrelated changes from the fork owner's branches into the PR.
        const source = await request('/repos/'+upstream+'/git/ref/heads/main');
        try { await request('/repos/'+repository+'/git/refs','POST',{ref:'refs/heads/'+branch,sha:source.object.sha}); }
        catch (error) {
          if (error.status!==422 || !await request(ref,'GET',undefined,true)) throw error;
        }
      }
      const content = '/repos/'+repository+'/contents/'+filename;
      const existing = await request(content+'?ref='+branch,'GET',undefined,true);
      if (!existing) await request(content,'PUT',{branch,message:'Propose reviewed answer correction',content:encoded});
      else if (existing.encoding!=='base64' || existing.content.replace(/\s+/g,'')!==encoded) {
        throw Object.assign(Error('已存在不同版本的纠错文件，需人工复核'),{conflict:true});
      }
      let pr;
      try {
        pr = await request('/repos/'+upstream+'/pulls','POST',{
          title:'Correct a verified community answer',
          body:'Fingerprint-only proposal. The contributor opted in to public sharing under CC0 1.0. The existing answer was marked incorrect and the replacement was verified in permitted practice. Maintainer review is required.',
          head:account+':'+branch,base:'main',maintainer_can_modify:false
        });
      } catch (error) {
        if (error.status!==422 || !(pr=await find())) throw error;
      }
      return {number:pr.number,state:pr.state==='closed' ? 'closed' : 'submitted'};
    } finally {
      clearTimeout(timeout);
    }
  }

  const api = {official,origin,accountName,tokenFormat,proposal,matches,submit};
  if (typeof module==='undefined') root.MSACorrections=api;
  else module.exports=api;
})(globalThis);
