(function(root){
  'use strict';
  const Merge=root.BrevessPaperMerge,A=root.BrevessProjectMechanism;
  async function open({adapter,reader,project,active,modal,guard,E,request,save}){
    guard();
    let box,epoch=0;
    modal('从单篇图加入假说','<section class="paper-merge"><p>正在读取本机文献目录…</p></section>',d=>{box=d.querySelector('.paper-merge');});
    const $=s=>box.querySelector(s),all=s=>[...box.querySelectorAll(s)];
    const check=()=>{
      if(!box.isConnected||!box.closest('dialog[open]'))throw Error('已取消合并');
      guard();
    };
    const error=e=>{const el=$('[role=alert]')||box;el.textContent=e.message||'无法读取来源，请重新选择。';};
    let records;
    try{records=await reader.snapshot({includeRadarRead:false});check();}
    catch(e){return error(e);}
    // Resolve through today's personal library even when the request originated
    // in an imported project. Never trust a workspace path embedded by a share.
    function personalEntries({records,catalog}){
    const apply=root.BrevessKnowledge.bibliographyView(catalog);
    const entries=[];
    for(const row of records){
      if(row.sourceKind!=='local'||row.inventoryOnly)continue;
      for(const source of row.sourceDocuments||[]){
        if(!source.workspaceId||!source.workspaceGeneration||source.inventoryOnly)continue;
        const view=apply(row,source.workspaceId);
        if(!view)continue;
        const doc=A.bibliography({...view,...(source.url?{url:source.url}:{})});
        if(view.identityConflict)doc.identityConflict=true;
        entries.push({source,doc});
      }
    }
    return entries;
    }
    const entries=personalEntries(records);
    const batch=(discovery,initial)=>root.BrevessKnowledgeMerge.batch({
      project,active,box,E,check,save,read,entries,label,list,discovery,initial,
      reload:async()=>personalEntries(await reader.snapshot({includeRadarRead:false}))
    }).catch(error);
    const label=({source,doc})=>[doc.doi,doc.pmid&&'PMID '+doc.pmid,doc.articleVersion,source.sourceKind,
      source.workspaceId.slice(-8)+' / '+source.workspaceGeneration].filter(Boolean).join(' · ');
    function list(message=''){
      box.onchange=null;epoch++;
      box.innerHTML=`<div class="pm-tools"><input type="search" data-merge-search placeholder="搜索本机文献的题名、作者、DOI 或 PMID" aria-label="搜索本机文献"><button data-merge-many>多篇整合</button></div>
        <p role="alert">${E(message)}</p><div class="pm-items"></div>`;
      const search=$('[data-merge-search]');
      function show(){
        const q=search.value.trim().toLowerCase();
        const items=$('.pm-items');
        let cursor=0;
        items.innerHTML='';
        function more(){
          items.querySelector('[data-next-papers]')?.remove();
          const lines=[];
          while(cursor<entries.length&&lines.length<100){
            const i=cursor++,item=entries[i],d=item.doc;
            if(q&&![d.title,d.authors,d.doi,d.pmid].join(' ').toLowerCase().includes(q))continue;
            lines.push(`<button data-merge-paper="${i}"><strong>${E(d.title)}</strong><small>${E(label(item))}</small></button>`);
          }
          if(cursor<entries.length)lines.push('<button data-next-papers>继续显示篇目</button>');
          items.insertAdjacentHTML('beforeend',lines.join(''));
          if(!items.children.length)items.textContent='暂无匹配的本机版本。请先在阅读页保存论文或生成图表梳理。';
          const next=items.querySelector('[data-next-papers]');
          if(next)next.onclick=more;
        }
        more();
      }
      show();search.oninput=show;search.focus();
      $('[data-merge-many]').onclick=()=>batch();
      $('.pm-items').onclick=e=>{
        const b=e.target.closest('[data-merge-paper]');
        if(b)load(entries[Number(b.dataset.mergePaper)]);
      };
    }
    async function read(entry,batchOnly=false){
      if(entry.doc.identityConflict)throw Error('原文与总库的论文标识冲突，请先核对题录。');
      const snapshot=await adapter.readWorkspace(entry.source);
      check();
      const all=adapter.projectResources(snapshot,root.SciLLM).resources;
      // Batch review uses figures, the saved graph and bibliography only.
      // Avoid retaining every paragraph across a large collection.
      const resources=batchOnly?all.filter(r=>r.type!=='paragraph'):all;
      return Merge.prepare({resources,doc:entry.doc});
    }
    async function load(entry,focus){
      const seq=++epoch;
      box.innerHTML='<p>正在读取已保存的图表梳理和素材…</p>';
      try{
        const input=await read(entry);
        if(seq===epoch)draw(input,entry,focus);
      }catch(e){if(seq===epoch)list('无法读取单篇版本 · '+e.message);}
    }
    function draw(input,entry,focus){
      const {nodes,edges,materials,doc}=input;
      const fromArticle=request.fromArticle&&Merge.same(entry.source,request.source);
      const stale=fromArticle&&request.source.revision!==input.canvasRevision;
      const selection=fromArticle&&request.selection;
      const checked=(kind,id)=>stale?false:selection?(kind==='node'?selection.nodes:selection.edges)?.includes(id):!focus||focus===id;
      const blocks=[...materials.values()].filter(item=>item.resource.type==='block');
      const missed=blocks.filter(item=>!item.used);
      const nodeName=id=>nodes.find(n=>n.id===id)?.label||'端点失效';
      const edgeName=e=>[nodeName(e.from),e.label||'关联',nodeName(e.to)].join('  ');
      const line=(r,i,kind)=>{
        const id=kind==='node'?r.label:edgeName(r);
        const info=kind==='node'?[r.caption,r.parentId&&'上级 '+nodeName(r.parentId)].filter(Boolean).join(' · '):Merge.statement(r.context);
        const locators=r.refs.map(b=>materials.get(b.sourceId)?.resource.mechanismSource?.locator||'待核对');
        const suggested={support:'支持',against:'反对',limit:'限定',unknown:'待判断'}[r.context?.stance];
        const description=[info,suggested&&'原判断 '+suggested,r.context?.dependency&&'数据组 '+r.context.dependency,
          ...r.refs.map(b=>b.note)].filter(Boolean).join(' · ');
        return `<label class="pm-line"><input data-pick="${kind}" value="${i}" type="checkbox" ${checked(kind,r.id)?'checked':''}>
          <span><b>${E(id)}</b><small>${E([description,locators.join('、')].filter(Boolean).join(' · '))}</small></span></label>`;
      };
      const suggestedName=doc.title.length>48 ? doc.title.slice(0,45).trim()+'…' : doc.title;
      const targets=project.hypotheses.map(h=>`<option value="${E(h.id)}" ${active===h.id?'selected':''}>${E(h.name)}</option>`);
      box.innerHTML=`<div class="pm-tools"><button data-papers>‹ 换一篇</button><button data-merge-many>多篇整合</button>
        <select data-merge-target aria-label="目标假说"><option value="">＋ 新建假说</option>${targets.join('')}</select>
        <input data-name aria-label="新假说名称" maxlength="240" value="${E(suggestedName)}"></div>
        <header><small>目标课题 · ${E(project.name)}</small><b>${E(doc.title)}</b><small>${E(label(entry))} · 修订 ${input.revision}</small></header>
        <div class="pm-columns"><section class="pm-items">
        <div class="pm-tools"><button data-all>整图</button><button data-clear>清空选择</button><small>选线自动带入端点与证据</small></div>
        ${stale?'<p>已保存版本与阅读页不一致，请按当前内容重新选择。</p>':''}
        ${focus&&![...nodes,...edges].some(r=>r.id===focus)?'<p>原条目已从单篇移除，课题保留快照。</p>':''}
        ${nodes.length?`<details open><summary>关系 · ${edges.length}</summary>${edges.map((r,i)=>line(r,i,'edge')).join('')}</details>
          <details ${!edges.length||nodes.some(n=>n.id===focus)?'open':''}><summary>节点 · ${nodes.length}</summary>${nodes.map((r,i)=>line(r,i,'node')).join('')}</details>`:'<p>本篇尚无图表梳理，可单独选择素材。</p>'}
        <details data-assets ${!nodes.length?'open':''}><summary>另选素材与正文</summary>
          <select data-destination aria-label="素材挂接位置"></select>
          <div class="pm-tools"><input type="search" placeholder="输入图号、正文或笔记关键词" aria-label="筛选素材"></div>
          <div class="pm-tools"><button data-notes>查本文笔记</button><button data-history>查跨篇笔记与解图</button></div>
          <small data-note-status>跨篇检索含批注、划线及问答。仅勾选的摘录随课题保存和导出。</small><div data-excerpts></div><div data-resources></div>
        </details>
        </section><section class="pm-review">
          <strong>合并预览</strong><p data-counts aria-live="polite"></p><div data-picked></div>
          ${blocks.length?`<details><summary>单篇已挂接 ${blocks.length-missed.length} / ${blocks.length} 块</summary>
          ${missed.map(x=>`<p>${E(x.resource.mechanismSource.locator)} · ${E(x.reason||'未挂接，原因待核')}</p>`).join('')||'<p>每个块至少挂接一处。未核实的挂接仍需复核。</p>'}</details>`:''}
          <details data-pair><summary>跨篇对应实体</summary><small>核对物种、区室和终点后再指定对应。关系按来源并列。</small><div data-pairs></div></details>
          <label data-refresh><input data-update type="checkbox"> 更新无本地改动的内容与材料版本</label>
          <div data-log></div><p role="alert"></p>
        </section></div>
        <div class="pm-tools"><small>保留原画布位置与人工解释。挂接数不代表独立实验。</small><button class="primary" data-merge-apply>确认加入</button></div>`;
      const target=$('[data-merge-target]'),name=$('[data-name]'),confirm=$('[data-merge-apply]'),destination=$('[data-destination]');
      const current=()=>project.hypotheses.find(h=>h.id===target.value);
      function targetChanged(){
        const h=current();
        name.hidden=!!h;
        $('[data-update]').checked=false;
        const option=(n,title)=>`<option value="${E(n.id)}">${E(title)}</option>`;
        destination.innerHTML='<option value="">存入假说证据库，暂不挂接</option>'+(h?[...h.nodes.map(n=>option(n,'节点 · '+n.label)),
          ...h.edges.map(e=>option(e,[h.nodes.find(n=>n.id===e.source)?.label,e.claim,h.nodes.find(n=>n.id===e.target)?.label].join(' ')))].join(''):'')+
          edges.map((e,i)=>option({id:'edge:'+i},'单篇关系 · '+edgeName(e))).join('')+
          nodes.map((n,i)=>option({id:'node:'+i},'单篇节点 · '+n.label)).join('');
        $('[data-pair]').hidden=!h?.nodes.length||!nodes.length;
        $('[data-pairs]').innerHTML=h?nodes.map((r,i)=>{
          if(h.nodes.some(n=>Merge.origins(n).some(s=>Merge.same(s,input.owner)&&s.id===r.id)))return '';
          const choices=h.nodes.filter(n=>!Merge.origins(n).some(s=>Merge.same(s,input.owner)));
          return `<label>${E(r.label)}<select data-pair-index="${i}"><option value="">独立保留</option>
            ${choices.map(n=>option(n,[n.label,n.condition,n.paperOrigin?.doi].filter(Boolean).join(' · '))).join('')}</select></label>`;
        }).join(''):'';
      }
      const keys=[],filter=$('[data-assets] input[type=search]');
      function add(keysToAdd){
        for(const key of keysToAdd){
          const item=materials.get(key),s=item.resource.mechanismSource;
          const i=keys.push(key)-1,bib=item.resource.bibliography;
          const el=document.createElement('label');
          el.className='pm-line';
          el.innerHTML=`<input type="checkbox" data-pick="material" value="${i}"><span>${item.excerpt?`<small>${E([bib.title,bib.doi||bib.pmid,bib.articleVersion].filter(Boolean).join(' · '))}</small>`:''}<b>${E(s.locator)}</b> ${E(s.title)}
            <small>${E([s.summary===s.title?'':s.summary,item.reason||(!item.used&&s.kind==='block'?'未挂接 · 原因待核':'')].filter(Boolean).join(' · '))}</small></span>`;
          $(item.excerpt?'[data-excerpts]':'[data-resources]').append(el);
        }
      }
      add(materials.keys());
      filter.oninput=()=>{
        for(const el of all('[data-resources] label,[data-excerpts] label'))el.hidden=!el.textContent.normalize('NFKC').toLowerCase().includes(filter.value.normalize('NFKC').trim().toLowerCase());
      };
      let sequence=0;
      async function search(cross){
        const seq=++sequence,status=$('[data-note-status]'),query=filter.value.trim();
        if(!query){status.textContent='请先输入关键词。';return;}
        status.textContent='正在检索…';
        try{
          const hits=await Merge.searchNotes(adapter,query,cross);
          check();
          if(!status.isConnected||seq!==sequence)return;
          const added=await Merge.addNotes(input,hits,{entries,cross,query});
          if(!status.isConnected)return;
          add(added);filter.oninput();
          status.textContent=(cross?'其他论文':'本篇')+' · 新增 '+added.length+' 条摘录。已选摘录随课题导出。';
        }catch(e){status.textContent=e.message;}
      }
      $('[data-notes]').onclick=()=>search(false);
      $('[data-history]').onclick=()=>search(true);
      const picks=(kind,items)=>all('[data-pick="'+kind+'"]:checked').map(el=>items[Number(el.value)].id);
      let result,chosenNotes;
      function preview(){
        confirm.disabled=true;
        $('[role=alert]').textContent='';
        try{
          check();
          const pairs=new Map(all('[data-pair-index]').filter(el=>el.value).map(el=>[nodes[Number(el.dataset.pairIndex)].id,el.value]));
          const selected=all('[data-pick=material]:checked').map(el=>keys[Number(el.value)]);
          chosenNotes=selected.map(k=>materials.get(k)).filter(item=>item.excerpt);
          $('[data-picked]').innerHTML=chosenNotes.map(({resource})=>`<small>已选摘录 · ${E(resource.bibliography.title)} · ${E(resource.title)}</small>`).join('');
          const [type,i]=destination.value.split(':');
          const sourceTarget=i?{type,id:(type==='node'?nodes:edges)[Number(i)].id}:null;
          result=Merge.preview(project,input,{hypothesisId:target.value,name:name.value,pairs,attachTo:destination.value,sourceTarget,
            update:$('[data-update]').checked,nodes:picks('node',nodes),edges:picks('edge',edges),
            materials:selected});
          const {counts:c,conflicts,diff,alerts}=result;
          $('[data-counts]').textContent=`新增 ${c.nodes} 节点、${c.edges} 关系、${c.linked} 挂接、${c.recorded} 素材 · 复用 ${c.reused} · 更新 ${c.updated}`;
          $('[data-refresh]').hidden=!diff.length;
          $('[data-log]').innerHTML=[['冲突与边界',conflicts],['来源变化',diff],['待核实',alerts]].map(([label,rows])=>
            `<details ${rows.length?'open':''}><summary>${label} · ${rows.length}</summary>${rows.map(r=>`<p>${E(r)}</p>`).join('')}</details>`).join('');
          confirm.disabled=!result.changed;confirm.textContent=result.changed?'确认加入':'没有待加入内容';
        }catch(e){error(e);}
      }
      $('[data-papers]').onclick=()=>list();
      $('[data-merge-many]').onclick=()=>batch(null,entry);
      for(const [button,checked] of [['[data-all]',true],['[data-clear]',false]])$(button).onclick=()=>{
        for(const el of all('[data-pick]'))el.checked=checked&&el.dataset.pick!=='material';
        box.querySelector('.pm-items > details').open=true;
        preview();
      };
      box.onchange=e=>{if(e.target===target)targetChanged();preview();};
      name.oninput=preview;
      confirm.onclick=async()=>{
        const proposed=result;
        box.inert=true;
        try{
          check();
          const latestEntries=personalEntries(await reader.snapshot({includeRadarRead:false}));
          if(!latestEntries.some(e=>Merge.same(e.source,entry.source)&&JSON.stringify(e.doc)===JSON.stringify(entry.doc)))
            throw Error('题录或工作区已变化，请重新选择并预览。');
          if(chosenNotes.length){
            check();
            await Merge.checkNotes(adapter,chosenNotes,latestEntries);
            check();
          }
          const latest=await read(entry);
          if(input.version!==latest.version)throw Error('单篇内容已更新，请重新选择并预览。');
          check();
          await save(proposed,check);
        }catch(e){error(e);}finally{box.inert=false;}
      };
      targetChanged();preview();
      if(focus||selection)$('[data-pick]:checked')?.scrollIntoView({block:'center'});
    }
    const requested=request.source&&entries.find(e=>Merge.same(e.source,request.source));
    if(request.discovery)await batch(request.discovery);
    else if(requested)await load(requested,request.target&&request.source.id);
    else list(request.source?'原工作区或版本不可用，保留课题快照。':'');
  }
  root.BrevessPaperMergeUI={open};
})(globalThis);
