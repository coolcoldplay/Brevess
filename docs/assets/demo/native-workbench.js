/* Use the real workbench, its editing session, canvas and material projection. */
(() => {
 const demo=window.__websiteDemo,d=window.BV_DEMO_DATA;
 const t=value=>BV_I18N.text(value,parent.document.documentElement.lang);
 const start=async()=>{
  const r=window.__workbenchRuntime;if(!r){setTimeout(start,50);return;}
  try{
   if(document.documentElement.hasAttribute('data-bv-fast'))document.getElementById('literature-radar-frame').src=new URL('../fast/literature-radar/index.html?bv='+chrome.runtime.getManifest().version,demo.base).href;
   const M=window.Workbench,p=M.project(t('AlphaFold · 可靠性与验证'),t('如何依据结构预测的置信度安排实验验证？'));
   const h=M.hypothesis(t('从结构预测到实验验证'));
   const narrow=parent.matchMedia('(max-width:760px)').matches;
   h.nodes=[[t('序列与 MSA'),'输入',50,80],[t('预测结构与置信度'),'模型',350,80],[t('实验验证优先级'),'待检验假说',650,80]].map(([label,kind,x,y],i)=>({
     id:M.uid('node'),label,kind:'bio',x:narrow?80:x,y:narrow?35+i*138:y,w:210,h:narrow?64:90,color:['#e3eefb','#dff3eb','#fff1d8'][i]
   }));
   h.edges=[{id:M.uid('edge'),source:h.nodes[0].id,target:h.nodes[1].id,claim:t('提供共进化信息'),condition:t('序列与同源信息'),status:'pending',bindings:[]},{id:M.uid('edge'),source:h.nodes[1].id,target:h.nodes[2].id,claim:t('提出可检验的问题'),condition:t('需要独立实验验证'),status:'pending',bindings:[]}];
   const pl=M.plan(t('结构可靠性验证方案')),f=M.figure(t('从预测到验证'));
   f.question=t('如何独立核对结构预测的适用边界？');
   f.panels=[[t('MSA 深度与精度'),t('按序列信息深度分组'),50],[t('置信度与局部误差'),t('比较置信度和实验结构'),350],[t('实验验证'),t('为低置信区域设计对照'),650]].map(([title,purpose,x],i)=>({
     ...M.panel(title,{x:narrow?80:x,y:narrow?40+144*i:80}),...(narrow?{w:254,h:126}:{}),
     color:h.nodes[i].color,purpose,experiment:t('研究规划示例，非原论文实验结果'),status:'planned'
   }));
   pl.figures=[f];pl.hypothesisIds=[h.id];p.hypotheses=[h];p.plans=[pl];
   // Seed the example through the same paper projection as the material picker.
   const {items}=await r.globalLibraryReader.query({page:1,pageSize:1});
   const entry=items?.[0],doc=entry?.sourceDocuments?.[0];
   if(doc){
     const snapshot=await r.adapter.readWorkspace(doc);
     const rows=M.versionedResources(r.adapter.projectResources(snapshot,SciLLM).resources,entry.title);
     const paper=rows.find(row=>row.type==='paper');
     const figure=rows.find(row=>row.type==='figure'&&/Fig(?:ure)?[. ]*5\b/i.test([row.title,row.data?.figureId,row.source?.figureId].join(' ')));
     if(paper&&figure){
       figure.paperId=paper.id;
       p.resources.push(paper,figure);
       const note=parent.document.documentElement.lang==='en'?'Fig. 5a compares prediction accuracy across MSA depths.':'Fig. 5a 比较不同 MSA 深度下的预测精度。';
       p.materialLinks=[M.materialLink({hypothesisId:h.id,targetType:'edge',targetId:h.edges[0].id,materialType:'figure',sourceKind:'library',resourceId:figure.id,sourceSnapshot:figure.source,stance:'neutral',note})];
       f.panels[0].references=[{resourceId:figure.id,borrow:'实验设计',note,sourceSnapshot:structuredClone(figure.source)}];
     }
   }
   await r.session.create(p);await r.navigate({mode:'hypothesis',hypothesisId:h.id});
   r.ui.view={zoom:.8,x:20,y:60,selection:[]};r.ui.inspectorCollapsed=true;r.render();
   await r.loadGlobalLibrary();
   demo.receiveReading=async reading=>{
     demo.reading=structuredClone(reading);await r.loadGlobalLibrary();
     if(r.ui.materialPaperEntry)await r.loadMaterialPaper(r.ui.materialPaperEntry);
     if (reading.figures?.length||reading.annotations?.length||Object.keys(reading.notes||{}).length||reading.chat?.length) r.toast(t('论文、图解与阅读记录已更新到体验文献库'));
   };
   addEventListener('message',e=>{if(e.source!==parent||e.origin!==location.origin||e.data?.source!=='brevess-website')return;const m=e.data;
     if(m.type==='reading')void demo.receiveReading(m.reading);
     if(m.type==='language'){SciLLM.setInterfaceLanguage(m.language,document);document.getElementById('literature-radar-frame')?.contentWindow?.postMessage(m,location.origin);}
     if(m.type==='module')document.querySelector(`[data-action="mode-${m.module}"]`)?.click();
   });
   // Browser-only services and account actions are deliberately kept outside this demo.
   document.addEventListener('click',e=>{
     const a=e.target.closest('a');if(a?.href===d.source){e.preventDefault();demo.send('jump',{id:'abstract'});}
     const action=e.target.closest('[data-action]')?.dataset.action;
     if(action?.startsWith('mode-')){demo.send('workbench-module',{module:action.slice(5)});if(action==='mode-figure'&&!parent.matchMedia('(max-width:760px)').matches)requestAnimationFrame(()=>document.querySelector('[data-action=fit]')?.click());}
   });
   const status=document.getElementById('save-status');
   const updateStatus=()=>{const label=t('体验中 · 仅本页保存');if(status&&status.textContent!==label)status.textContent=label;const title=t('刷新页面将重置示例；不会写入已安装插件或本地文件夹。');if(status&&status.title!==title)status.title=title;};
   document.addEventListener('brevess-demo-languagechange',updateStatus);
   new MutationObserver(updateStatus).observe(status,{childList:true});updateStatus();
   document.querySelector('[data-action=mode-radar]').click();
   demo.ready=true;BV_I18N.activate();demo.send('ready',{surface:'workbench'});
  }catch(e){demo.errors.push(e.stack);console.error(e);}
 };void start();
})();
