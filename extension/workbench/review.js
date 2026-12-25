/* Local, project-scoped screening register. Only explicit user edits write back.
   Article and graph identity remain owned by the catalog and the workbench. */
(function (root) {
  'use strict';
  const arr = x => Array.isArray(x) ? x : [];
  const str = x => typeof x === 'string' || typeof x === 'number' ? String(x) : '';
  const escape = v => str(v).replace(/[&<>"']/g, c => ({
    '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'
  })[c]);
  function reference(value) {
    try {
      const u = new URL(str(value));
      if (u.protocol === 'https:' && !u.username && !u.password) return u.href;
    } catch {}
    return '';
  }
  const levels = ['原图','预览','图注','正文'];
  const groups = ['纳入','并版','背景','排除','待核'];
  function depth(row) {
    return levels.find(k => arr(row.panels).some(v => v?.level === k)) || (row.hasAbstract ? '摘要' : '题录');
  }
  function select(rows, {term='',status='',level='',topic=''}={}) {
    const tokens = term.toLowerCase().trim().split(/\s+/).filter(Boolean);
    return rows.filter(row => {
      if (status && status !== row.status || topic && topic !== row.topic || level && level !== depth(row)) return false;
      if (!tokens.length) return true;
      const combined = [row.n,row.title,row.doi,row.pmid,row.authors,row.year,row.journal,row.type,
        row.version,row.claim,row.reason,row.limit,row.comment,row.topic,
        ...arr(row.panels).flatMap(p=>[p?.observation,p?.limit])].map(str).join(' ').toLowerCase();
      return tokens.every(t=>combined.includes(t));
    });
  }
  function valid(data) {
    if (data?.version !== 1 || !arr(data.entries).length || data.entries.length>10000) return false;
    const ids = new Set();
    for(const row of data.entries) {
      if (!row || !Number.isSafeInteger(row.n) || row.n<1 || ids.has(row.n) ||
        !str(row.title) || !groups.includes(row.status) || !str(row.reason) ||
        !Array.isArray(row.panels) || row.panels.some(p=>!p||!levels.includes(p.level)||!str(p.observation))) return false;
      ids.add(row.n);
    }
    return true;
  }
  const api={select,depth,reference,valid};
  if (typeof module==='object' && module.exports) module.exports=api;
  if (!root.document) return;

  // The hypothesis frame is replaced on project or hypothesis changes.
  // Keep library links independent of whether that frame is mounted.
  let visibleCount=0;
  function openRegister() {
    if (this === document.getElementById('hypothesis-studio')?.contentDocument?.getElementById('review-open')) open();
  }
  function syncTrigger() {
    const frame=document.getElementById('hypothesis-studio');
    const trigger=frame?.contentDocument?.getElementById('review-open');
    if (!trigger) return;
    trigger.hidden=!visibleCount;
    trigger.textContent='筛选记录 · '+visibleCount;
    trigger.addEventListener('click',openRegister);
  }
  document.addEventListener('load',event=>{
    if(event.target.id==='hypothesis-studio') syncTrigger();
  },true);
  const E = escape;
  const url = (value,label) => reference(value) ?
    '<a target="_blank" rel="noopener noreferrer" href="'+E(reference(value))+'">'+E(label)+' ↗</a>' : '';
  const line = (label,value) => str(value) ? '<p><b>'+E(label)+'</b>'+E(value)+'</p>' : '';
  const action = (kind,value,text) => '<button type="button" data-rv-'+kind+'="'+E(value)+'">'+E(text)+'</button>';
  const pick = (field,label,values) => '<select data-rv-filter="'+field+'" aria-label="'+label+'"><option value="">'+label+'</option>'+
    values.map(x=>'<option>'+E(x)+'</option>').join('')+'</select>';
  let active=null;
  api.update = (p,ui) => {
    const count=arr(p?.literatureReview?.entries).length;
    visibleCount=ui.sharedProject || ui.presentation ? 0 : count;
    syncTrigger();
    if (active && (p?.id !== active.owner || !visibleCount)) active.close();
  };
  function open(n) {
    const rt=root.__workbenchRuntime;
    const owner=rt.project()?.id, review=rt.project()?.literatureReview;
    if (!owner || rt.ui.sharedProject || rt.ui.presentation || !valid(review)) return rt.toast('无有效的筛选记录');
    const rows=review.entries.slice(), chapters=arr(review.chapters).filter(Boolean);
    const state={term:'',level:'',topic:'',status:''};
    let selected=rows.find(r=>r.n===n) || rows[0], targets=[], objectUrl='', generation=0;
    const assets = new Map(rt.project().assets.filter(x=>x.sha256).map(a=>[a.sha256,a]));
    const dispose = () => {generation++;if(objectUrl)URL.revokeObjectURL(objectUrl);objectUrl=''};
    const d=document.createElement('dialog');
    d.className='rv-dialog';d.setAttribute('aria-label','课题筛选记录');d.setAttribute('data-i18n-ignore','');
    document.body.appendChild(d);
    active={owner,close:()=>d.close()};
    d.addEventListener('close',()=>{dispose();active=null;d.remove()},{once:true});
    const q=s=>d.querySelector(s);
    const groupCounts=groups.map(k=>[k,rows.filter(r=>r.status===k).length]).filter(v=>v[1]).map(v=>v.join(' ')).join('　');
    d.innerHTML='<header><div><strong>筛选记录 · '+rows.length+'</strong><small>'+E(groupCounts)+'</small></div>'+
      '<nav>'+action('tab','-1','逐篇复核')+chapters.map((v,i)=>action('tab',i,v.title)).join('')+
      action('close',0,'关闭')+'</nav></header><div class="rv-body"><aside><input type="search" placeholder="标题、编号、作者、PMID 或观察" aria-label="检索筛选记录">'+
      '<div class="rv-filters">'+pick('status','去向',groups)+pick('level','核对层级',[...levels,'摘要','题录'])+
      pick('topic','主题',[...new Set(rows.map(x=>str(x.topic)).filter(Boolean))])+'</div><div class="rv-total"></div>'+
      '<div class="rv-list"></div></aside><section class="rv-detail"></section></div>';
    const body=q('.rv-body'),detail=q('.rv-detail'), list=q('.rv-list');
    function jump(label) {
      const p=rt.project();
      const h=p.hypotheses.find(x=>x.id===p.mainHypothesisId);
      if(!label || !h) return '';
      const nodes=h.nodes.filter(x=>x.label===label);
      if(nodes.length!==1) return '';
      targets.push({h:h.id,id:nodes[0].id});
      return action('target',targets.length-1,'定位 · '+label);
    }
    const marker = n => '#'+str(n).padStart(3,'0');
    const rowButton = r => '<button type="button" data-rv-row="'+r.n+'"><small>'+marker(r.n)+'　'+E(r.year)+'　'+E(r.status)+' · '+depth(r)+'</small><span>'+E(r.title)+'</span></button>';
    function currentRow(){
      list.querySelectorAll('[data-rv-row]').forEach(b=>b.setAttribute('aria-pressed',String(Number(b.dataset.rvRow)===selected?.n)));
    }
    function draw(){
      dispose();detail.scrollTop=0;targets=[];
      currentRow();
      const r=selected;
      if(!r){detail.innerHTML='<p>无匹配记录。请调整筛选条件。</p>';return}
      const link= r.pmid && /^\d+$/.test(r.pmid) ? url('https://pubmed.ncbi.nlm.nih.gov/'+r.pmid+'/','PMID '+r.pmid):'';
      detail.innerHTML='<small>'+marker(r.n)+'　'+E(r.type)+' · '+E(r.status)+' · '+E(r.topic)+'</small><h2>'+E(r.title)+'</h2>'+
        '<small>'+E([r.authors,r.journal,r.year].filter(str).join(' · '))+'</small>'+
        '<div class="rv-links">'+link+url(r.source,'来源')+(r.doi?url('https://doi.org/'+r.doi,r.doi):'')+jump(r.target)+'</div>'+
        line('取舍',r.reason)+line('同源与版本',r.version)+line('主要发现',r.claim)+line('解释边界',r.limit)+line('来自雷达',r.tasks)+
        '<details><summary>课题批注</summary><textarea maxlength="3000" rows="3" aria-label="我的筛选批注">'+E(r.comment)+'</textarea>'+
        action('save',r.n,'保存批注')+' <small role="status"></small></details>'+
        '<h3>图与证据 · '+r.panels.length+'</h3>'+
        (r.panels.map((v,i)=>'<article><div class="rv-links"><strong>'+E(v.fig?'Fig. '+v.fig:'来源')+' '+E(v.panel)+'</strong><small>'+E(v.level)+'</small>'+
          (assets.has(v.assetSha)?action('image',i,'查看原图'):'')+url(v.url,'原文定位')+'</div>'+
          '<div data-rv-plate="'+i+'"></div>'+line('观察',v.observation)+line('限制',v.limit)+'</article>').join('')||
          '<p>没有已核对的图版记录。'+(r.hasAbstract?'仅有题录或摘要层结论。':'未取得摘要。')+'</p>');
    }
    function refresh(){
      const result=select(rows,state);
      q('.rv-total').textContent='匹配 '+result.length+' / '+rows.length+'　·　层级按本条最高核对范围';
      if(!result.includes(selected))selected=result[0];
      list.innerHTML=result.map(rowButton).join('');list.scrollTop=0;draw();
    }
    function tab(i) {
      dispose();targets=[];
      d.querySelectorAll('[data-rv-tab]').forEach(b=>b.setAttribute('aria-pressed',String(i===Number(b.dataset.rvTab))));
      body.classList.toggle('rv-reading',i>=0);
      if(i<0){refresh();q('[data-rv-row][aria-pressed=true]')?.scrollIntoView({block:'nearest'});return}
      const ch=chapters[i];
      detail.innerHTML='<h2>'+E(ch.title)+'</h2><p>'+E(ch.summary)+'</p>'+arr(ch.steps).filter(Boolean).map(s=>
        '<article><h3>'+E(s.name)+'</h3><p>'+E(s.text)+'</p><div class="rv-links">'+jump(s.target)+arr(s.refs).map(n=>
        rows.some(row=>row.n===n)?action('ref',n,marker(n)):'').join('')+'</div></article>').join('');
      detail.scrollTop=0;
    }
    q('input').oninput=e=>{state.term=e.target.value;refresh()};
    d.onchange=e=>{if(e.target.dataset.rvFilter){state[e.target.dataset.rvFilter]=e.target.value;refresh()}};
    d.onclick=async e=>{
      const b=e.target.closest('button');if(!b)return;
      const a=b.dataset;
      try{
        if(a.rvClose)return d.close();
        if(rt.project()?.id!==owner)throw Error('课题已切换');
        if(a.rvTarget){
          const t=targets[Number(a.rvTarget)];d.close();
          await rt.focusReviewTarget(owner,t.h,t.id);return;
        }
        if(a.rvTab)return tab(Number(a.rvTab));
        if(a.rvRow){selected=rows.find(r=>r.n===Number(a.rvRow));return draw()}
        if(a.rvRef){
          selected=rows.find(r=>r.n===Number(a.rvRef));
          for(const k in state)state[k]='';
          d.querySelectorAll('input,select').forEach(el=>el.value='');
          return tab(-1);
        }
        if(a.rvImage){
          const dest=q('[data-rv-plate="'+a.rvImage+'"]'),already=!!dest.firstChild;
          d.querySelectorAll('[data-rv-plate]').forEach(t=>t.replaceChildren());
          dispose();if(already)return;
          const token=generation, panel=selected.panels[Number(a.rvImage)],meta=assets.get(panel.assetSha);
          const value=await rt.session.store.getAsset(owner,meta.id);
          if(token!==generation||owner!==rt.project()?.id)return;
          if(!value?.bytes||!/^image\/(png|jpeg|webp)$/.test(meta.mimeType)||await SciLLM.wbSha256(value.bytes)!==panel.assetSha)
            throw Error('图像不可用，请核对原文');
          if(token!==generation)return;
          const img=new Image();
          objectUrl=URL.createObjectURL(new Blob([value.bytes],{type:meta.mimeType}));
          img.alt='原始图版 '+panel.fig;img.src=objectUrl;dest.append(img);return;
        }
        if(a.rvSave){
          const row=selected, text=q('textarea').value, old=row.comment;
          await rt.session.edit('更新逐篇筛选批注',p=>{
            const current=p.literatureReview?.entries?.find(r=>r.n===row.n);
            if(p.id!==owner||!current||current.uid!==row.uid||current.comment!==old)throw Error('筛选记录有更新，请重新打开');
            current.comment=text;
          });
          if(row===selected && d.open){selected={...row,comment:text};rows[rows.indexOf(row)]=selected;q('[role=status]').textContent='已保存'}
        }
      }catch(err){rt.toast(err.message);if(q('[role=status]'))q('[role=status]').textContent=err.message}
    };
    d.showModal();tab(-1);
  }
  api.match=entry=>{
    const p=root.__workbenchRuntime?.project();
    if(!visibleCount||!p)return;
    return arr(p.literatureReview?.entries).find(row=>Number.isSafeInteger(row?.n)&&
      ((entry.pmid&&String(entry.pmid)===str(row.pmid))||
       (entry.doi&&str(entry.doi).toLowerCase()===str(row.doi).toLowerCase())))?.n;
  };
  api.libraryButton=(review,entry)=>{
    const match=arr(review?.entries).find(row=>Number.isSafeInteger(row?.n) &&
      (entry.pmid && String(entry.pmid)===str(row.pmid) ||
       entry.doi && str(entry.doi).toLowerCase()===str(row.doi).toLowerCase()));
    return match?'<button data-open-review="'+match.n+'">筛选与图版 · '+match.n+'</button>':'';
  };
  document.addEventListener('click',e=>{
    const link=e.target.closest('#library-detail [data-open-review]');
    if(link&&visibleCount)open(Number(link.dataset.openReview));
  });
  root.BrevessReview={...api,open};
})(globalThis);
