(() => {
  'use strict';
  const rt = () => window.__workbenchRuntime;
  const E = value => String(value ?? '').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  function choose() {
    const file = document.createElement('input');
    file.type='file'; file.accept='.json';
    file.onchange = async () => {
      try {
        const source = file.files[0];
        if (!source) return;
        if (source.size>32*1024*1024) throw Error('精读文件超过 32 MB');
        const data = JSON.parse(await source.text());
        const prepared = await BrevessStudyFile.prepare(data);
        const store = SciLLM.createIndexedDbArticleWorkspaceStore(indexedDB);
        for(const f of data.figures) {
          const img=new Image(); img.src=f.image;
          await img.decode();
          if (!img.naturalWidth || img.naturalWidth*img.naturalHeight>60000000) throw Error('无法加载图版');
        }
        rt().modal('核对精读资料', '<div class="study-sheet"><h3>'+E(data.title)+'</h3>'+
          '<p>'+E(data.journal)+' · '+E(data.year)+' · PMID '+E(data.pmid)+'</p><p>'+E(data.url)+'<br>DOI '+E(data.doi)+'</p>'+
          '<p>'+data.paragraphs.length+' 段正文 · '+data.figures.length+' 张图 · '+data.edges.length+' 条单篇关系</p>'+
          '<p>'+E(data.note)+'</p><p>仅导入有权使用的本地文件。文件中的题录、解读及图片未经插件核实。已有或删除过的同址工作区不会被覆盖。</p>'+
          '<div role="status"></div><button class="primary" data-study-save>确认存入文献总库</button></div>', dialog=>{
          const save=dialog.querySelector('[data-study-save]');
          const status=dialog.querySelector('[role=status]');
          save.onclick=async()=>{
            save.disabled=true;
            try {
              await BrevessStudyFile.insert(store,prepared);
              status.textContent='已保存本机研读资料';
              if(dialog.contains(save)) dialog.close();
              await rt().loadGlobalLibrary();
              rt().toast('精读资料已保存 · '+data.title);
            } catch(e) {status.textContent=e.message;save.disabled=false;}
          };
        });
      } catch(e) {rt().toast('精读导入失败 · '+e.message);}
    };
    file.click();
  }

  async function openStudy(index) {
    const {ui,adapter,modal}=rt();
    const entry=ui.libraryEntries.find(r=>r.id===ui.librarySelected);
    const doc=entry?.sourceDocuments?.[index];
    if (!doc?.workspaceId) throw Error('请重选本机版本');
    const snapshot=await adapter.readWorkspace(doc);
    const response=await chrome.runtime.sendMessage({type:'ARTICLE_WORKSPACE_GET_ASSET',workspaceId:doc.workspaceId,relativePath:'annotations/literature-note.json'});
    if (entry.id!==ui.librarySelected || !ui.library || document.querySelector('#modal')?.open) return;
    if (!response?.success || response.data.workspaceGeneration!==doc.workspaceGeneration) throw Error('版本已改变，请刷新总库');
    const note=response.data.asset?.content;
    const labels={research_background:'研究背景',scientific_questions:'科学问题',experimental_design:'研究设计',important_methods:'关键方法',
      main_findings:'主要发现',innovations:'创新点',limitations:'局限',open_questions:'我的质疑',transferable_ideas:'对课题的启发'};
    const seen=new Set();
    const notes=Object.values(note?.valuesByTemplate||{}).flatMap(group=>Object.entries(group)).filter(([,v])=>{
      if(!v||seen.has(v))return false;
      seen.add(v);return true;
    }).map(([key,v])=>'<section><b>'+E(labels[key]||key)+'</b><p>'+E(v)+'</p></section>').join('');
    const rows=adapter.projectResources(snapshot,SciLLM).resources;
    const figures=rows.filter(r=>r.type==='figure');
    const chain=rows.find(r=>r.type==='fragment'&&r.source.resourceId==='mechanism-canvas')?.data;
    const nodes=new Map((chain?.nodes||[]).map(n=>[n.id,n.label]));
    const list=figures.map((r,i)=>{
      const f=r.sourceSnapshot?.inventory;
      const url=f?.analysisImages?.[0]?.dataUrl;
      const blocks=rows.filter(b=>b.type==='block'&&b.figureId===r.figureId);
      return '<article id="study-figure-'+i+'"><h3>'+E(f?.figureLabel||r.figureId)+'</h3>'+
        (/^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/]+=*$/.test(url||'')?'<a href="#study-figure-'+i+'" data-study-zoom><img loading="lazy" src="'+url+'" alt="'+E(f.figureLabel)+'"></a>':'<p>未存本机图像，请核对原文。</p>')+
        '<details><summary>原图注</summary><p>'+E(f?.caption)+'</p></details>'+
        blocks.map(({data:b})=>'<section><b>'+E(b.id)+' · '+E(b.panelIds?.join('、'))+'　'+E(b.title)+'</b>'+
          ['method','observation','conclusion','upstreamContext'].map((key,k)=>'<p><strong>'+['方法','观察','解读','限制'][k]+'</strong>　'+E(b[key]?.value??b[key])+'</p>').join('')+'</section>').join('')+'</article>';
    }).join('');
    const relations=(chain?.edges||[]).map(e=>'<section><div class="study-pair"><span>'+E(nodes.get(e.source??e.from))+'</span><b>'+E(e.label??e.claim)+'</b><span>'+E(nodes.get(e.target??e.to))+'</span></div>'+
      '<p>'+E(e.context?.limit)+'</p>'+(e.evidence||[]).map(b=>{
        const i=figures.findIndex(r=>r.figureId===b.figureId);
        return i<0?'':'<button data-study-ref="'+i+'">'+E(b.blockId||b.figureId)+'</button>';
      }).join(' ')+'</section>').join('');
    modal('单篇精读','<div class="study-sheet"><h3>'+E(entry.title)+'</h3>'+
      '<nav class="actions"><button data-study-tab="0">笔记</button><button data-study-tab="1">解图 · '+figures.length+'</button><button data-study-tab="2">图表梳理 · '+(chain?.edges?.length||0)+'</button>'+
      (doc.hasOfflineSnapshot?'<a class="btn" target="_blank" rel="noopener" href="../offline-reader.html?workspaceId='+encodeURIComponent(doc.workspaceId)+'&amp;generation='+doc.workspaceGeneration+'">打开正文研读 ↗</a>':'')+
      '</nav><div data-study-view>'+(notes||'暂无结构化文献笔记')+'</div><div data-study-view hidden>'+(list||'暂无已保存图解')+'</div><div data-study-view hidden>'+(relations||'暂无单篇关系')+'</div></div>',dialog=>{
      const views=dialog.querySelectorAll('[data-study-view]');
      const show=i=>{
        views.forEach((v,n)=>{v.hidden=i!==n;v.scrollTop=0;});
        dialog.querySelectorAll('[data-study-tab]').forEach((b,n)=>b.classList.toggle('primary',i===n));
      };
      dialog.querySelectorAll('[data-study-tab]').forEach(b=>b.onclick=()=>show(Number(b.dataset.studyTab)));
      dialog.querySelectorAll('[data-study-ref]').forEach(b=>b.onclick=()=>{show(1);dialog.querySelector('#study-figure-'+b.dataset.studyRef).scrollIntoView({block:'start'});});
      dialog.querySelectorAll('[data-study-zoom]').forEach(a=>a.onclick=e=>{e.preventDefault();a.classList.toggle('zoom');});
      show(0);
    });
  }
  document.querySelector('[data-study-import]')?.addEventListener('click',choose);
  document.addEventListener('click',e=>{
    const b=e.target.closest('[data-study-open]');
    if (b) openStudy(Number(b.dataset.studyOpen)).catch(err=>rt().toast(err.message));
  });
})();
