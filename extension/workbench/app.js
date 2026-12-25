/* Formal extension workbench. Agent commands use the same local session and CAS stores. */
(() => {
  'use strict';
  const M=window.Workbench,S=window.SciLLM,$=id=>document.getElementById(id),E=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const T=value=>S.translateInterfaceText?.(value)||String(value??'');
  const U=(value,fallback='')=>value?'<bdi data-i18n-ignore>'+E(value)+'</bdi>':E(fallback);
  S.bootstrapInterfaceLanguage?.();
  const ui={presentation:false,presentationBefore:null,dragCancel:null,radar:false,library:false,contentPlan:false,progress:false,progressCollapsed:new Set(),tool:'select',view:{zoom:1,x:80,y:80,selection:[]},scopeKey:null,story:false,tab:'paper',resourceTabGeneration:0,libraryMode:'library',materialSource:'library',materialPaperEntry:null,materialFigureId:null,materialPlanOpen:false,materialResources:[],materialLoading:false,libraryEntries:[],librarySelected:null,libraryLoading:false,libraryQuery:'',libraryScope:'all',librarySort:'saved',libraryPage:1,libraryPages:1,libraryDetailTab:'overview',libraryWarnings:[],query:'',resources:[],articles:[],page:1,pages:1,loading:false,sourceState:new Map(),images:new Map(),leftCollapsed:false,libraryCollapsed:false,inspectorCollapsed:false,paneProjectId:undefined,paneGeneration:0,grid:false,snapAssist:false,routeEditingId:null,drag:null,clipboard:null,libraryEpoch:0,materialLinks:null,writeScope:null,audit:[]};
  const safeImage=value=>typeof value==='string'&&/^(data:image\/(?:png|jpeg|webp|svg\+xml)[;,]|blob:)/i.test(value)?value:'';
  const authorText=value=>{const rows=Array.isArray(value)?value:value?[value]:[];return rows.map(row=>typeof row==='string'?row:row&&typeof row==='object'?(row.name||row.fullName||row.displayName||row.collectiveName||''):'').map(item=>String(item).normalize('NFKC').replace(/\s+/gu,' ').trim()).filter(Boolean).join(', ');};
  const call=async message=>{if(!window.chrome?.runtime?.sendMessage)throw Error('请从 BREVESS 扩展的课题工作台入口打开');const result=await chrome.runtime.sendMessage(message);if(result?.success===false)throw Object.assign(Error(result.error?.message||result.error?.code||'操作未完成'),{code:result.error?.code});return result;};
  const unpack=result=>result?.success===true?result.data:result;
  const directoryResult=(result,open=false)=>{if(!result||typeof result.created!=='boolean'||typeof result.relativePath!=='string'||!result.relativePath||open&&result.opened!==true)throw Object.assign(Error('目录服务未返回有效回执'),{code:'WORKBENCH_DATA_DIRECTORY_INVALID_RECEIPT'});return result;};
  const adapter=S.createResearchWorkbenchResourceAdapter({call});
  const radarLibraryStore=window.BrevessRadar?.createRadarStore?.();
  const libraryImportStore=window.BrevessWorkbenchLibraryImport?.createLibraryImportStore?.();
  const catalogStore=window.BrevessLibraryCatalog?.createLibraryCatalogStore?.();
  const attachmentStore=window.BrevessLibraryAttachments.createLibraryAttachmentStore({async readWorkspaceAsset(locator){
    const data=unpack(await call({type:'ARTICLE_WORKSPACE_GET_ASSET',workspaceId:locator.workspaceId,relativePath:locator.relativePath}));
    const asset=data?.asset;
    if(!asset||data.workspaceGeneration!==locator.workspaceGeneration||asset.relativePath!==locator.relativePath)throw Error('附件已移动或更新');
    let content=asset.content;
    if(typeof content==='string'&&/^data:[^,]*;base64,/i.test(content)){
      content=Uint8Array.from(atob(content.slice(content.indexOf(',')+1)),c=>c.charCodeAt(0));
    }else if(typeof content!=='string')throw Error('无法读取附件原件');
    return {...locator,blob:new Blob([content])};
  }});
  const catalogActions=window.BrevessLibraryCatalogActions.createCatalogActions({catalogStore,attachmentStore,getURL:path=>window.chrome?.runtime?.getURL?.(path)||new URL('../'+path,location.href).href});
  const projectStore=S.createResearchWorkbenchStore();
  const globalLibraryReader=window.BrevessWorkbenchLibrary?.createCatalogLibraryReader?.({adapter,radarStore:radarLibraryStore,importStore:libraryImportStore,catalogStore,projectStore});
  const groupLibrary=window.createGroupLibraryUI?.({document,client:window.BrevessSharingClient,call,toast,renderPersonalDetail:renderLibraryDetail});
  const propertyOwners=new WeakMap();
  let toastTimer,renderFrame,session,agentPanel,agentRunner,agentCancel,sharedProjectsUI;let r20OwnerChanged=()=>{};
  function toast(message){$('toast').textContent=message;$('toast').classList.add('show');clearTimeout(toastTimer);toastTimer=setTimeout(()=>$('toast').classList.remove('show'),5000);}
  function run(fn){return Promise.resolve().then(fn).catch(error=>{toast(error.message||error.code||'操作未完成');console.error('[workbench]',error);});}
  function modal(title,html,bind){const d=$('modal');d.innerHTML=`<div class="dialog-top"><h2>${E(title)}</h2><button data-close aria-label="关闭">×</button></div>${html}`;d.querySelector('[data-close]').onclick=()=>d.close();if(!d.open)d.showModal();bind?.(d);}
  function close(){ $('modal').close(); }
  function download(value,name){const url=URL.createObjectURL(new Blob([typeof value==='string'?value:JSON.stringify(value,null,2)],{type:'application/json'}));const a=document.createElement('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),5000);}
  let projectStatus=['empty'], canvasStatus='';
  function status(kind,error){
    projectStatus=[kind,error];
    if(canvasStatus){kind=canvasStatus;error=null;}
    const labels={localSaved:'已保存到本机',pendingDir:'本机已存 · 目录待同步',synced:'本机与目录已存',failed:'保存或同步失败',viewFailed:'视图尚未保存',empty:'暂无课题',canvasPending:'正在保存图…',canvasUnknown:'图修改未确认'};
    const node=$('save-status');node.textContent=labels[kind]||kind;
    node.dataset.state=kind;
    node.title=canvasStatus ? labels[kind] : error?.message||error?.code||(kind==='localSaved'||kind==='pendingDir'?'已保存到本机 · 目录待同步。点击查看详情。':'查看保存与目录同步状态');
  }
  async function sync(id){try{await call({type:'RESEARCH_WORKBENCH_SYNC',projectId:id});const result=await session.store.getSyncStatus(id);if(session.state.row?.id===id)status(result.state);}catch(error){if(session.state.row?.id===id){const result=await session.store.getSyncStatus(id);status(result.state==='failed'?'failed':'pendingDir',error);}}}
  const project=()=>session.state.row?.deleted?undefined:session.state.row?.project,sel=()=>session.state.selection.selection,hyp=()=>project()?.hypotheses.find(h=>h.id===sel().hypothesisId),plan=()=>project()?.plans.find(p=>p.id===sel().planId),fig=()=>plan()?.figures.find(f=>f.id===sel().figureId);
  const scope=()=>sel().mode==='hypothesis'&&hyp()?{kind:'hypothesis',id:hyp().id}:sel().mode==='figure'&&fig()?{kind:'figure',planId:plan().id,id:fig().id}:null;
  const objects=()=>sel().mode==='hypothesis'?hyp()?.nodes||[]:fig()?.panels||[];
  const selected=()=>objects().filter(o=>ui.view.selection.includes(o.id));
  const edges=()=>hyp()?.edges.filter(e=>ui.view.selection.includes(e.id))||[];
  const resource=id=>[...(project()?.resources||[]),...(project()?.assets||[]),...ui.resources,...ui.materialResources].find(r=>r.id===id);
  function imageFor(r){return ui.images.get(r?.id)||safeImage(r?.image)||'';}
  function sourceStatus(r){return ui.sourceState.get(r?.id)||r?.availability||(r?.source?'local':'unavailable');}
  const resourceBadge=r=>({demonstration:'演示来源',unavailable:'来源暂不可用',review:'来源变化 · 待复核',local:'已保存来源'})[sourceStatus(r)]||'来源待核对';
  async function withPdfPanelPreview(row) {
    if (!row?.pdfPanelHash || row.pdfPanelPreview) return row;
    const preview = await S.pdfPanelReference(row);
    return preview ? {...row,pdfPanelPreview:preview} : row;
  }
  function panelReferenceImage(row) {
    if (!row || row.type!=='panel' || row.sourceMismatch) return '';
    const local=row.webPanelPreview;
    if (local && local.resourceId===row.id && local.figureId===row.figureId && local.panelId===row.panelId)
      return safeImage(local.image);
    const preview = row.pdfPanelPreview;
    if (preview && (preview.figureId!==row.figureId || String(preview.label).toUpperCase()!==String(row.panelId).toUpperCase())) return '';
    return preview?.documentHash === row?.pdfPanelHash ? safeImage(preview?.image) : '';
  }
  function captureResource(p,r){p.resources||=[];const prior=p.resources.find(x=>x.id===r.id);if(prior && !panelReferenceImage(prior) && panelReferenceImage(r)){
      if(r.pdfPanelPreview)prior.pdfPanelPreview=M.clone(r.pdfPanelPreview);
      if(r.webPanelPreview)prior.webPanelPreview=M.clone(r.webPanelPreview);
    }if(!p.resources.some(x=>x.id===r.id)){const copy=M.clone(r);if(copy.image?.startsWith('blob:'))delete copy.image;p.resources.push(copy);}for(const id of [r.parentResourceId,r.paperId]){const parent=resource(id);if(parent&&!p.resources.some(x=>x.id===parent.id))captureResource(p,parent);}}
  function current(p){return sel().mode==='hypothesis'?p.hypotheses.find(h=>h.id===sel().hypothesisId):p.plans.find(pl=>pl.id===sel().planId)?.figures.find(f=>f.id===sel().figureId);}
  async function edit(label,fn,options={}){if(ui.sharedProject)throw Error('共享课题为只读，请先返回我的课题。');if(ui.presentation)throw Object.assign(Error('演示模式只允许平移和缩放'),{code:'WORKBENCH_PRESENTATION_READ_ONLY'});await session.edit(label,p=>{if(ui.presentation)throw Object.assign(Error('演示模式只允许平移和缩放'),{code:'WORKBENCH_PRESENTATION_READ_ONLY'});fn(p);},options);}
  async function persistViewport(){if(ui.sharedProject||ui.presentation)return;const s=scope();if(s)await session.saveEntityView(s,{...M.clone(ui.view),mode:ui.story?'story':'board',lastVisited:Date.now()});}
  function lastFigure(pl){if(!pl)return null;const recent=[...session.state.scopes.values()].filter(v=>v.kind==='figure'&&v.planId===pl.id&&pl.figures.some(f=>f.id===v.id)).sort((a,b)=>(b.view.lastVisited||0)-(a.view.lastVisited||0));return recent[0]?.id||pl.figures[0]?.id||null;}
  window.addEventListener('popstate',event=>{
    const target=event.state?.hypothesis;
    if(target && !ui.presentation && !ui.sharedProject && !ui.library && !ui.radar &&
       project()?.id===target.projectId && project().hypotheses.some(h=>h.id===target.id))
      run(()=>navigate({mode:'hypothesis',hypothesisId:target.id},true));
  });
  async function navigate(patch,fromHistory=false){if(ui.sharedProject)throw fault('WORKBENCH_SHARED_READ_ONLY','共享课题只读');cancelPanelOrder();ui.dragCancel?.();ui.radar=false;ui.library=false;ui.contentPlan=false;ui.progress=false;if(scope())await persistViewport();const next={...sel(),...patch};
    const previous=sel();
    await session.select(next);
    if(!fromHistory && previous.mode==='hypothesis'&&next.mode==='hypothesis'&&
        previous.hypothesisId && previous.hypothesisId!==next.hypothesisId &&
        sel().hypothesisId===next.hypothesisId && previous.projectId===project()?.id){
      const route=id=>({...window.history.state,hypothesis:{projectId:previous.projectId,id}});
      window.history.replaceState(route(previous.hypothesisId),'');
      window.history.pushState(route(next.hypothesisId),'');
    }
    ui.scopeKey=null;render();
  }
  // Bind edits to the field's rendered owner, even when selection changes before change fires.
  function propertyContext(p,owner){
    if(p.id!==owner.projectId)throw Object.assign(Error('属性所属课题已切换，请在原课题重新编辑'),{code:'WORKBENCH_PROPERTY_PROJECT_CHANGED'});
    const context=owner.mode==='overview'?p:owner.mode==='hypothesis'?p.hypotheses.find(h=>h.id===owner.hypothesisId):p.plans.find(pl=>pl.id===owner.planId)?.figures.find(f=>f.id===owner.figureId);
    if(!context)throw Object.assign(Error('属性所属对象已移除，请重新选择'),{code:'WORKBENCH_PROPERTY_TARGET_MISSING'});
    return context;
  }
  function commitPropertyInput(){const active=document.activeElement;if(active?.closest?.('#properties')&&active.matches('input,textarea,select'))active.blur();}
  function field(label,key,value,type='text'){return `<label class="field"><span>${E(label)}</span>${type==='textarea'?`<textarea data-field="${key}">${E(value)}</textarea>`:`<input data-field="${key}" type="${type}" value="${E(value)}">`}</label>`;}
  const button=(action,text,extra='')=>`<button data-action="${action}" ${extra}>${text}</button>`;
  function empty(title,text,actions='',userContent=false){return `<div class="empty"><p class="muted">BREVESS / 课题工作台</p>${title?`<h1 ${userContent?'data-i18n-ignore':''}>${E(title)}</h1>`:''}<p ${userContent?'data-i18n-ignore':''}>${E(text)}</p><div class="actions">${actions}</div></div>`;}
  function thumbnail(f,cls=''){const b=M.bounds(f.panels),pad=16;return `<svg class="${cls}" viewBox="${b.x-pad} ${b.y-pad} ${b.w+pad*2} ${b.h+pad*2}" aria-label="${E(f.title)} 布局缩略图">${f.panels.map(p=>{const r=M.rect(p);return `<rect x="${r.x}" y="${r.y}" width="${r.w}" height="${r.h}" fill="${window.BrevessPainter.sample(p,true).color}" stroke="#aaa" stroke-width="3"/>${p.ownAssetId&&imageFor(resource(p.ownAssetId))?`<image href="${E(imageFor(resource(p.ownAssetId)))}" x="${r.x+5}" y="${r.y+5}" width="${r.w-10}" height="${r.h-10}"/>`:''}`;}).join('')}</svg>`;}
  function restorePaneView(){
    const id=project()?.id||null;if(session.state.viewProjectId!==id||ui.paneProjectId===id)return;ui.paneProjectId=id;ui.paneGeneration++;
    const panes=session.state.view.view?.panes;
    for(const key of ['--left','--right','--strip','--library']){document.documentElement.style.removeProperty(key);if(panes&&typeof panes[key]==='string')document.documentElement.style.setProperty(key,panes[key]);}
    ui.leftCollapsed=panes?.leftCollapsed===true;ui.rightCollapsed=panes?.rightCollapsed===true;ui.libraryCollapsed=panes?.libraryCollapsed===true;ui.inspectorCollapsed=panes?.inspectorCollapsed===true;
  }
  function renderPaneState(){
    $('contextbar').querySelector('[data-action="plan-tools"]')?.setAttribute('aria-expanded',String(!ui.rightCollapsed));
    document.body.classList.toggle('left-collapsed',!!ui.leftCollapsed);document.body.classList.toggle('right-collapsed',!!ui.rightCollapsed);
    for(const side of ['left','right'])window.BrevessPanes.sync(side,ui[side+'Collapsed']);
    $('inspector').hidden=ui.library;const right=$('right');right.classList.toggle('library-collapsed',ui.libraryCollapsed);right.classList.toggle('inspector-collapsed',ui.inspectorCollapsed);
    $('library-content').hidden=ui.libraryCollapsed;$('properties').hidden=ui.inspectorCollapsed;$('property-split').hidden=ui.libraryCollapsed||ui.inspectorCollapsed;
    for(const [name,label]of [['library','文献与素材'],['inspector','属性']]){const collapsed=ui[name+'Collapsed'],button=document.querySelector('[data-action="collapse-'+name+'"]');button.setAttribute('aria-expanded',String(!collapsed));button.title=(collapsed?'展开':'收起')+label;}
  }
  async function savePanePatch(patch){if(ui.sharedProject)return;const id=project()?.id,generation=++ui.paneGeneration;await session.savePanes(patch);if(project()?.id===id&&generation===ui.paneGeneration){ui.paneProjectId=undefined;restorePaneView();renderPaneState();}}
  async function togglePane(name){commitPropertyInput();ui[name+'Collapsed']=!ui[name+'Collapsed'];renderPaneState();if(project())await savePanePatch({[name+'Collapsed']:ui[name+'Collapsed']});}
  function r20SyncNavigation(clear=false){let nav=document.querySelector('.r20-subnav');if(!nav){nav=document.createElement('div');nav.className='r20-subnav';nav.append(document.createElement('div'));const trigger=document.querySelector('[data-action="mode-figure"]'),group=document.createElement('div');group.className='r20-figure-nav';trigger.before(group);group.append(trigger,nav);new ResizeObserver(()=>{if(nav.classList.contains('open'))nav.style.width=(Math.ceil(nav.firstChild.getBoundingClientRect().width)+1)+'px';}).observe(nav.firstChild);}const open=!ui.library&&!ui.radar&&sel().mode==='figure'&&!!plan();const segment=$('contextbar').querySelector('.segmented');if(open&&!clear&&segment)nav.firstChild.replaceChildren(...segment.children);nav.classList.toggle('open',open);nav.inert=!open;nav.setAttribute('aria-hidden',String(!open));nav.style.width=open?(Math.ceil(nav.firstChild.getBoundingClientRect().width)+1)+'px':'0px';for(const button of nav.querySelectorAll('button'))button.setAttribute('aria-pressed',String(button.classList.contains('active')));
    const select=!clear&&$('entity-select');if(open&&select){select.hidden=true;const details=document.createElement('details');details.className='r20-plan-selector';const summary=document.createElement('summary');summary.textContent=plan()?.name||'选择方案';details.append(summary);const list=document.createElement('div');for(const pl of project().plans){const b=document.createElement('button');b.textContent=pl.name;b.onclick=()=>run(()=>navigate({mode:'figure',planId:pl.id,figureId:lastFigure(pl)}));list.append(b);}details.append(list);details.addEventListener('toggle',()=>{if(!details.open)return;const r=summary.getBoundingClientRect();details.style.setProperty('--r20-menu-left',Math.max(10,Math.min(r.left,innerWidth-510))+'px');details.style.setProperty('--r20-menu-top',Math.max(10,Math.min(r.bottom,innerHeight/2))+'px');});select.after(details);}}
  let r20PlanClick;
  document.addEventListener('click',e=>{const add=e.target.closest('[data-add-to-plan]'),management=e.target.closest('[data-r20-manage-plan]'),nav=e.target.closest('[data-nav-plan]');if(add){e.preventDefault();e.stopImmediatePropagation();const projectId=project()?.id,id=add.dataset.addToPlan,supp=add.dataset.supplementary==='true';return run(async()=>{const pl=project()?.plans.find(p=>p.id===id);if(!pl||project()?.id!==projectId)throw Error('方案已变化');document.querySelectorAll('.r20-plan-add[open]').forEach(d=>d.open=false);await navigate({mode:'figure',planId:id,figureId:lastFigure(pl)});await newEntity('figure',supp);});}if(management){e.preventDefault();e.stopImmediatePropagation();document.querySelectorAll('.r20-plan-add[open]').forEach(d=>d.open=false);return manage('plan',management.dataset.r20ManagePlan);}if(nav){e.preventDefault();e.stopImmediatePropagation();clearTimeout(r20PlanClick);const id=nav.dataset.navPlan,projectId=project()?.id;r20PlanClick=setTimeout(()=>{if(project()?.id!==projectId)return;const pl=project()?.plans.find(p=>p.id===id);if(pl)run(()=>navigate({mode:'figure',planId:id,figureId:lastFigure(pl)}));},230);}},true);
  document.addEventListener('dblclick',e=>{const button=e.target.closest('[data-nav-plan]');if(!button||ui.sharedProject)return;clearTimeout(r20PlanClick);e.preventDefault();e.stopImmediatePropagation();const id=button.dataset.navPlan,projectId=project()?.id,pl=project()?.plans.find(p=>p.id===id);if(!pl)return;const input=document.createElement('input');input.className='r20-plan-rename';input.setAttribute('aria-label','方案名称');input.value=pl.name;button.replaceWith(input);input.focus();input.select();let settled=false;const finish=async save=>{if(settled)return;const name=input.value.trim();if(save&&!name){input.setCustomValidity('方案名称不能为空');input.reportValidity();return;}settled=true;if(save)await edit('重命名方案',p=>{if(p.id!==projectId)throw Error('课题已切换');const target=p.plans.find(p=>p.id===id);if(!target)throw Error('方案已移除');target.name=name;});renderTree();};input.addEventListener('keydown',event=>{if(event.isComposing||event.keyCode===229)return;if(event.key==='Enter'){event.preventDefault();run(()=>finish(true));}if(event.key==='Escape'){event.preventDefault();void finish(false);}});input.addEventListener('blur',()=>void finish(false));},true);
  function renderTree(){const p=project();const directoryTitle=document.querySelector('#directory .pane-title strong');if(directoryTitle)directoryTitle.textContent=ui.library?'文献库导航':'课题目录';if(ui.library){const scopes=[['all','全部资料'],['unclassified','未分类'],['literature','仅文献'],['web','仅非文献网页'],['research-session','跨页问答记录'],['radar','雷达已读'],['local','有本地条目'],['metadata-only','仅元数据'],['partial','部分离线'],['missing','无本地全文']];const tree=$('tree'), focus=document.activeElement;
      const searchFocus=focus?.matches('[data-filter-tags-search]'), searchPosition=searchFocus&&focus.selectionStart;
      const tagFocus=focus?.dataset.filterTag, listScroll=tree.querySelector('.library-tag-options')?.scrollTop||0;
      tree.innerHTML=`<div class="tree-section">文献范围</div>${scopes.map(([scope,label])=>`<div class="tree-row"><button class="tree-main ${ui.libraryScope===scope?'selected':''}" data-library-scope="${scope}"><span>${label}</span><small>${ui.libraryScopeCounts?.[scope]??'—'}</small></button></div>`).join('')}${window.BrevessLibraryCatalogUI.tagFilter(ui)}<div class="tree-section">所属课题</div>${session.state.rows.filter(r=>!r.deleted).map(r=>`<div class="tree-row"><button class="tree-main ${ui.libraryScope==='project:'+r.id?'selected':''}" data-library-scope="project:${E(r.id)}">${U(r.project.name)}<small>${ui.libraryScopeCounts?.['project:'+r.id]??'—'}</small></button></div>`).join('')}<div class="tree-section">课题目录</div>${p?`<div class="tree-row">${button('overview',U(p.name),'class="tree-main"')}</div>${p.hypotheses.map(h=>`<div class="tree-row"><button class="tree-main" data-nav-hyp="${h.id}">${h.id===p.mainHypothesisId?'★ ':''}${U(h.name)}<small>${h.nodes.length} 节点 · ${h.edges.length} 联系</small></button></div>`).join('')}${p.plans.map(pl=>`<div class="tree-row"><button class="tree-main" data-nav-plan="${pl.id}">${U(pl.name)}<small>${pl.figures.length} 张 Figure</small></button></div>`).join('')}`:''}`;const choices=tree.querySelector('.library-tag-options');choices.scrollTop=listScroll;
      if(searchFocus){const input=tree.querySelector('[data-filter-tags-search]');input.focus({preventScroll:true});input.setSelectionRange(searchPosition,searchPosition);}
      else if(tagFocus!==undefined)Array.from(choices.children).find(b=>b.dataset.filterTag===tagFocus)?.focus({preventScroll:true});
      return;}
    $('tree').innerHTML=p?`<div class="tree-row">${button('overview',U(p.name),'class="tree-main '+(sel().mode==='overview'?'selected':'')+'"')}<button class="tree-menu" data-manage="project" data-id="${p.id}" aria-label="管理课题">⋯</button></div><div class="tree-section">假说梳理${button('new-hypothesis','＋','title="新建假说"')}</div>${button('merge-paper','＋ 从单篇图加入','class="tree-main merge-paper"')}${p.hypotheses.map(h=>`<div class="tree-row"><button class="tree-main ${sel().mode==='hypothesis'&&h.id===sel().hypothesisId?'selected':''}" data-nav-hyp="${h.id}">${U(h.name)}<small>${h.nodes.length} 节点 · ${h.edges.length} 联系</small></button><button class="tree-menu" data-manage="hypothesis" data-id="${h.id}" aria-label="管理 ${E(h.name)}">⋯</button></div>`).join('')}${sel().mode==='hypothesis'?'':`<div class="tree-section">组图规划${button('new-plan','＋','title="新建方案"')}</div>${p.plans.map(pl=>`<div class="tree-row"><button class="tree-main ${sel().mode==='figure'&&pl.id===sel().planId?'selected':''}" data-nav-plan="${pl.id}">${U(pl.name)}<small>${pl.figures.length} 张 Figure</small></button><details class="r20-plan-add menu"><summary data-plan-add="${pl.id}" aria-label="添加 Figure 到 ${E(pl.name)}">＋</summary><div><button data-add-to-plan="${pl.id}" data-supplementary="false">添加 Figure</button><button data-add-to-plan="${pl.id}" data-supplementary="true">添加补充 Figure</button><button data-r20-manage-plan="${pl.id}">管理方案</button></div></details></div>${pl.id===sel().planId&&sel().mode==='figure'?pl.figures.map((f,i)=>`<div class="tree-row"><button class="tree-main tree-sub ${f.id===sel().figureId?'selected':''}" data-nav-figure="${f.id}" data-figure-order="${f.id}" title="长按拖动排序；Alt + 上下键调整">${E(M.figureLabel(pl,f.id))} · ${U(f.title)}</button><button class="tree-menu" data-manage="figure" data-parent="${pl.id}" data-id="${f.id}" aria-label="管理 ${E(M.figureLabel(pl,f.id))}">⋯</button></div>`).join(''):''}`).join('')}`}<div class="tree-section">课题管理</div>${session.state.rows.length>1?button('switch-project','切换课题','class="tree-main"'):''}${button('recycle','回收站','class="tree-main"')}`:'<p class="muted">创建课题后，在这里组织假说与组图方案。</p>';}
  for(const [action,icon,label] of [['zoom-out','minus','缩小'],['zoom-in','plus','放大'],['fit','fit','适应画布']]){
    const control=$('viewport-controls').querySelector('[data-action="'+action+'"]');
    control.innerHTML=M.canvasGlyph(icon);
    control.title=label;
    control.setAttribute('aria-label',label);
    control.dataset.actionIcon='none';
  }
  const syncPlanAgent=()=>M.syncCanvasAgent(document.querySelector('#plan-actions [data-action="agent"]'),$('agent-status'));
  new MutationObserver(syncPlanAgent).observe($('agent-status'),{childList:true,subtree:true,characterData:true});
  $('plan-colors').innerHTML=M.PANEL_STATUS_OPTIONS.map(s=>'<span><i style="background:'+s.color+'"></i>'+E(s.label)+'</span>').join('');
  function planIcon(action,name,label,tool,title=label){
    const active=tool===ui.tool;
    return button(action,M.canvasGlyph(name),'type="button" class="plan-icon'+(active?' active':'')+'" data-action-icon="none" title="'+title+'" aria-label="'+label+'" '+(tool?'aria-pressed="'+active+'"':''));
  }
  function planRail(){
    return planIcon('tool-select','pointer','选择 / 拖动对象','select','选择 / 拖动对象 · 空白处按住拖动框选，双指滑动平移，捏合缩放')+
      planIcon('tool-multi','multi','多选 Panel','multi')+window.BrevessPainter.button+
      planIcon('tool-pan','move','平移画布','pan','平移画布 · 中键拖动或双指滑动平移，捏合缩放')+'<hr>'+
      planIcon('new-panel','node','添加 Panel')+'<hr>'+
      planIcon('auto-panels','arrange','自动排布 Panel · 再点换一种排法');
  }
  function planActions(){
    const board=scope()&&!ui.story&&!ui.contentPlan&&!ui.progress;
    const icons=(board?'<div id="board-search"></div>'+planIcon('presentation','present','全屏演示')+
      planIcon('panel-export','download','导出图片'):'')+planIcon('plan-help','help','操作说明');
    const layout='<details class="menu"><summary class="canvas-icon" aria-label="布局" title="布局">'+M.canvasGlyph('layout')+'</summary><div>'+
      (board?button('layout','预览自动排版')+button('reorder-panels','按点击顺序重排 Panel')+
      button('snap-assist','辅助对齐','aria-pressed="'+ui.snapAssist+'" title="边缘、中心、等宽等高与等间距吸附"')+
      button('grid',ui.grid?'关闭网格吸附':'开启网格吸附'):'')+
      button('branch','复制方案分支')+button('history','方案版本')+'</div></details>';
    return '<div id="plan-actions"><div class="canvas-actions">'+icons+'</div><div class="canvas-actions">'+layout+
      button('plan-tools',M.canvasGlyph('panelRight'),'type="button" data-action-icon="none" data-icon="panelRight" class="canvas-icon" title="材料与属性" aria-label="材料与属性" aria-controls="right" aria-expanded="'+!ui.rightCollapsed+'"')+
      button('agent',M.canvasGlyph('figureChat'),'type="button" data-action-icon="none" class="canvas-icon" title="Agent 辅助" aria-label="Agent 辅助"')+'</div></div>';
  }
  let removePlanSearch;
  function mountPlanActions(){
    syncPlanAgent();
    const container=$('board-search');
    if(!container)return;
    removePlanSearch=window.MechanismStudio.installBoardSearch({container,panels:true,state:fig,choose(_,id){
      const panel=fig()?.panels.find(row=>row.id===id);
      if(!panel||ui.panelOrder||ui.presentation||ui.dragCancel)return toast('请先完成当前编辑。');
      const stage=$('stage'), bounds=M.rect(panel);
      const zoom=Math.min(Math.max(ui.view.zoom,0.95),M.fit([panel],stage.clientWidth,stage.clientHeight).zoom);
      ui.view={zoom,selection:[id],x:stage.clientWidth/2-(bounds.x+bounds.w/2)*zoom,
        y:stage.clientHeight/2-(bounds.y+bounds.h/2)*zoom};
      renderCanvas();
      renderProperties();
      stage.focus({preventScroll:true});
      run(persistViewport);
    }});
  }
  // Convert the live, scrollable HTML table to vector cells for portable SVG
  // and a canvas-safe PNG. Never include editing handles or the viewport.
  function exportTable(table,box){
    const vector=document.createElementNS('http://www.w3.org/2000/svg','svg');
    for(const key of ['x','y','width','height'])vector.setAttribute(key,box.getAttribute(key));
    let y=1;
    const rows=[];
    for(const [i,row] of M.tableRows(table).entries()){
      const width=(Number(box.getAttribute('width'))-2)/row.length;
      const lines=row.map(value=>M.panelLines(value,width-12,'node-title',20));
      const height=11+19*Math.max(1,...lines.map(cell=>cell.length));
      lines.forEach((cell,j)=>{
        const x=1+j*width,head=(i===0&&table.showColumnNames)||(j===0&&table.showRowNames);
        rows.push('<rect x="'+x+'" y="'+y+'" width="'+width+'" height="'+height+'" fill="'+(head?'#eff2f4':'#fff')+'" stroke="#b8bec1"/>');
        cell.forEach((s,k)=>rows.push('<text x="'+(x+6)+'" y="'+(y+19+19*k)+'" font-size="13" fill="#222">'+E(s)+'</text>'));
      });
      y+=height;
    }
    vector.innerHTML=rows.join('');
    box.replaceWith(vector);
  }
  async function savePlan(format){
    const figure=fig(),root=$('canvas').cloneNode(false);
    const b=M.bounds(figure.panels),width=Math.ceil(b.w)+32,height=Math.ceil(b.h)+32;
    root.setAttribute('width',width);root.setAttribute('height',height);
    root.setAttribute('viewBox',[b.x-16,b.y-16,width,height].join(' '));
    root.append($('canvas').querySelector('defs').cloneNode(true));
    const style=document.createElementNS(root.namespaceURI,'style');
    style.textContent='text{font-family:system-ui,sans-serif}.node-title{font-size:15px;font-weight:600}.panel-body{font-size:14px}.object-subtitle{font-size:13px}.reference-outline{fill:none;stroke:#888;stroke-dasharray:6 4}';
    root.append(style);
    const name=String(figure.title||'主图').replace(/[\\/:*?"<>|]/g,'-').slice(0,100);
    for(const [i,p] of figure.panels.entries()){
      const group=document.createElementNS(root.namespaceURI,'g');
      group.innerHTML=panelMarkup(p,i,true);
      const panel=group.firstElementChild;
      panel.classList.remove('selected');
      panel.removeAttribute('data-object');
      panel.setAttribute('fill',panel.style.getPropertyValue('--panel-ink'));
      const box=panel.querySelector('.object-box');
      box.setAttribute('fill',panel.style.getPropertyValue('--panel-fill'));
      box.setAttribute('stroke','#87969c');
      const table=panel.querySelector('foreignObject');
      if(table)exportTable(p.groupTable,table);
      root.append(panel);
    }
    for(const img of root.querySelectorAll('image')){
      const url=img.getAttribute('href');
      if(url.startsWith('data:image/'))continue;
      if(!url.startsWith('blob:'))throw Error('请先将图片保存到本机');
      const blob=await (await fetch(url)).blob();
      img.setAttribute('href',await new Promise((resolve,reject)=>{
        const reader=new FileReader();
        reader.onload=()=>resolve(reader.result);
        reader.onerror=()=>reject(reader.error);
        reader.readAsDataURL(blob);
      }));
    }
    await M.saveCanvasImage({svg:new XMLSerializer().serializeToString(root),width,height},name,format);
  }
  function exportPlan(){
    if(!fig()?.panels.length)return toast('先添加一些 Panel');
    modal('导出图片','<p>导出整张主图，包含画板上可见的文献参考图。</p><div class="modal-actions"><button data-format="svg">SVG 矢量图</button><button class="primary" data-format="png">PNG 图片</button></div>',
      d=>d.querySelectorAll('[data-format]').forEach(b=>b.onclick=()=>run(async()=>{close();await savePlan(b.dataset.format);})));
  }
  function planHelp(){
    modal('操作说明','<p>双击空白处新建 Panel，双击标题改名。</p>'+
      '<p>左键拖框多选，中键拖动画布。</p>'+
      '<p>左侧自动排布会调整位置和大小，可用顶部撤销。</p>'+
      '<p>不想移动的 Panel，在属性中勾选「自动排版时保留此布局」。</p>');
  }
  function renderContext(){
    removePlanSearch?.();
    removePlanSearch=null;
    r20SyncNavigation(true);if(ui.library){$('contextbar').innerHTML='<strong>文献总库</strong><span class="spacer"></span>'+button('library-to-material','去假说材料库')+button('merge-library','加入假说');$('tool-rail').innerHTML='';$('viewport-controls').hidden=true;$('gesture-hint').hidden=true;return;}if(ui.radar){$('contextbar').replaceChildren();return;}const s=sel(),active=s.mode==='hypothesis'?hyp():plan();$('contextbar').innerHTML=!project()?'<strong>开始一个课题</strong>':s.mode==='overview'?`<strong>课题概览</strong><span class="spacer"></span>${button('agent','Agent 辅助')}`:`<select id="entity-select" aria-label="当前${s.mode==='figure'?'方案':'假说'}"><option value="">选择${s.mode==='figure'?'方案':'假说'}</option>${(s.mode==='figure'?project().plans:project().hypotheses).map(o=>`<option data-i18n-ignore value="${o.id}" ${o.id===active?.id?'selected':''}>${E(o.name)}</option>`).join('')}</select>${s.mode==='hypothesis'?'<span class="relation-legend" aria-label="联系类型图例"><i class="main">主线</i><i class="branch">分支</i><i class="feedback">↺ 反馈</i></span>':''}${s.mode==='figure'&&plan()?`<div class="segmented">${button('board','画板','class="'+(!ui.story&&!ui.contentPlan&&!ui.progress?'active':'')+'"')}${button('story','总览','class="'+(ui.story?'active':'')+'"')}${button('content-plan','逻辑','class="'+(ui.contentPlan?'active':'')+'"')}${button('progress','进度','class="'+(ui.progress?'active':'')+'"')}</div>`:''}<span class="spacer"></span>${s.mode==='figure'&&plan()?planActions():button('agent','Agent 辅助')}`;
    mountPlanActions();
    const railVisible=scope()&&!ui.story&&!ui.contentPlan&&!ui.progress;
    const toolRailMarkup=!railVisible?'':s.mode==='figure'?planRail():
      planIcon('tool-select','pointer','选择 / 拖动对象','select')+planIcon('tool-pan','move','平移画布','pan')+
      '<hr>'+planIcon('new-node','node','添加生物学节点')+planIcon('layout-hypothesis','arrange','整理节点布局');
    if($('tool-rail').innerHTML!==toolRailMarkup)$('tool-rail').innerHTML=toolRailMarkup;
    $('viewport-controls').hidden=!scope()||ui.story;$('gesture-hint').hidden=true;r20SyncNavigation();}
  function svgText(text,x,y,cls,max=26,userContent=false,maxWidth=Infinity){
    const value=String(userContent?(text??''):T(text??'')),chars=Array.from(value);let count=Math.min(chars.length,max);
    const displayed=n=>chars.slice(0,n).join('')+(n<chars.length?'…':'');
    if(Number.isFinite(maxWidth)&&M.measureWorkbenchText){let low=0,high=count;while(low<high){const middle=Math.ceil((low+high)/2);if(M.measureWorkbenchText(displayed(middle),cls)<=Math.max(0,maxWidth))low=middle;else high=middle-1;}count=low;}
    return `<text x="${x}" y="${y}" class="${cls}" aria-label="${E(value)}" ${userContent?'data-i18n-ignore':''}>${E(displayed(count))}</text>`;
  }
  function nodeMarkup(n){const r=M.rect(n),chosen=!ui.presentation&&ui.view.selection.includes(n.id),marks=typeof materialMarksMarkup==='function'?materialMarksMarkup(materialLinksFor('node',n.id),14,-18,n.id):'';return `<g class="node ${chosen?'selected':''} ${n.kind==='paper'?'paper':''}" data-object="${n.id}" transform="translate(${r.x},${r.y})"><title data-i18n-ignore>${E(n.label||n.title)}</title><rect class="object-box" width="${r.w}" height="${r.h}" rx="${n.kind==='paper'?3:8}"/><foreignObject x="14" y="12" width="${Math.max(12,r.w-28)}" height="${Math.max(12,r.h-24)}"><div xmlns="http://www.w3.org/1999/xhtml" class="node-copy"><strong class="node-copy-title" data-i18n-ignore>${E(n.label||n.title)}</strong><span class="node-copy-condition" data-i18n-ignore>${E(n.kind==='paper'?T('文献引用 · 不等同因果证据'):n.condition||'')}</span></div></foreignObject>${marks}${M.SIDES.map(side=>{const p=M.port({...n,x:0,y:0},{side,offset:.5});return `<circle class="node-port" data-port="${side}" data-node="${n.id}" cx="${p.x}" cy="${p.y}" r="5"/>`;}).join('')}</g>`;}
  function groupTableMarkup(table,editing=false){if(!table)return '';const t=M.validateGroupTable(table);if(editing)return '<h4 class="section-title">实验分组表格</h4><div class="classifications">'+[['showRowNames','显示行名'],['showColumnNames','显示列名']].map(([key,label])=>'<label><input type="checkbox" data-table-visibility="'+key+'" '+(t[key]?'checked':'')+'>'+label+'</label>').join('')+'</div><div class="group-table-editor"><table><thead><tr><th>行 / 列</th>'+t.columns.map(c=>'<th><input data-table-column-name="'+E(c.id)+'" value="'+E(c.name)+'" aria-label="列名"><button data-table-action="remove_column" data-column-id="'+E(c.id)+'" aria-label="删除列">×</button></th>').join('')+'</tr></thead><tbody>'+t.rows.map(r=>'<tr><th><input data-table-row-name="'+E(r.id)+'" value="'+E(r.name)+'" aria-label="行名"><button data-table-action="remove_row" data-row-id="'+E(r.id)+'" aria-label="删除行">×</button></th>'+t.columns.map(c=>'<td><textarea rows="2" data-table-cell="'+E(r.id)+'" data-column-id="'+E(c.id)+'" aria-label="分组单元格">'+E(t.cells[r.id]?.[c.id]||'')+'</textarea></td>').join('')+'</tr>').join('')+'</tbody></table></div><div class="actions"><button data-table-action="add_row">增加行</button><button data-table-action="add_column">增加列</button><button data-table-action="remove_table">移除表格</button></div>';return '<table class="panel-group-table" data-i18n-ignore>'+(t.showColumnNames?'<thead><tr>'+(t.showRowNames?'<th></th>':'')+t.columns.map(c=>'<th>'+E(c.name)+'</th>').join('')+'</tr></thead>':'')+'<tbody>'+t.rows.map(r=>'<tr>'+(t.showRowNames?'<th>'+E(r.name)+'</th>':'')+t.columns.map(c=>'<td>'+E(t.cells[r.id]?.[c.id]||'')+'</td>').join('')+'</tr>').join('')+'</tbody></table>';}
  function panelPurpose(row){
    const purpose=row?.data?.purpose ?? row?.data?.fields?.find(field=>field.key==='purpose')?.value;
    return String(typeof purpose==='string'?purpose:purpose?.value||'').trim();
  }
  function panelMedia(p) {
    const own=imageFor(resource(p.ownAssetId));
    if(own || p.ownAssetId || ui.presentation)return {url:own};
    const ref=(p.references||[]).map(r=>resource(typeof r==='string'?r:r.resourceId)).find(panelReferenceImage);
    return {url:panelReferenceImage(ref),ref};
  }
  function lineMarkup(lines,x,y,cls,limit){
    const count=Math.max(0,Math.floor(limit));
    return lines.slice(0,count).map((text,i)=>{
      const value=i===count-1&&lines.length>count?text.slice(0,-1)+'…':text;
      return '<text data-i18n-ignore x="'+x+'" y="'+(y+i*20)+'" class="'+cls+'">'+E(value)+'</text>';
    }).join('');
  }
  function panelMarkup(p,i,preview=false){
    const r=M.rect(p),chosen=!preview&&!ui.presentation&&ui.view.selection.includes(p.id);
    const letter=M.panelLetter(fig().panels.filter(p=>!p.kind||p.kind==='panel').findIndex(row=>row.id===p.id));
    const state=M.panelStatus(p),custom=window.BrevessPainter.validColor(p.color);
    const fill=custom?p.color:state.color,ink=window.BrevessPainter.ink(fill);
    const attrs='class="panel '+(chosen?'selected':'')+'" data-status="'+state.value+'" style="--panel-fill:'+fill+';--panel-ink:'+ink+'" '+(custom?'data-custom-fill="true" ':'')+'data-object="'+E(p.id)+'" transform="translate('+r.x+','+r.y+')"';
    if(p.kind==='arrow'||p.kind==='annotation')return '<g '+attrs+'><rect class="object-box" width="'+r.w+'" height="'+r.h+'" fill-opacity="'+(custom?'1':'.08')+'"/><path d="M 12 '+r.h/2+' H '+(r.w-16)+'" stroke="'+(custom?ink:'#444')+'" stroke-width="2" marker-end="url(#arrow-main)"/>'+svgText(p.text||'',12,14,'object-subtitle',Math.floor(r.w/10),true,r.w-24)+'</g>';
    let out='<g '+attrs+'><title data-i18n-ignore>'+E(p.title)+' · '+E(state.label)+'</title><rect class="object-box" width="'+r.w+'" height="'+r.h+'" rx="3"/>';
    if(p.kind==='text')return out+lineMarkup(M.panelLines(p.text||p.title,r.w-24),12,21,'panel-body',(r.h-6)/20)+'</g>';
    if(p.references?.length&&!p.ownAssetId&&!String(p.result||'').trim())
      out+='<rect class="reference-outline" x="-4" y="-4" width="'+(r.w+8)+'" height="'+(r.h+8)+'" rx="6"/>';
    const {url,ref}=panelMedia(p),m=M.panelMetrics(p,r.w,letter,0);
    const reserve=(p.groupTable?42:0)+(url?56:0);
    const heading=Math.max(1,Math.min(m.heading.length,Math.floor((r.h-16-reserve)/20)));
    out+=lineMarkup(m.heading,12,22,'node-title',heading);
    let y=heading*20+18;
    const available=Math.max(0,r.h-y-10);
    const body=m.lines.length?m.lines:reserve?[]:[T('添加实验计划或自己的结果')];
    const count=Math.max(0,Math.min(body.length,Math.floor((available-reserve-6)/20)));
    if(count){
      out+=lineMarkup(body,12,y+14,'panel-body',count);
      y+=count*20+6;
    }
    const space=Math.max(0,r.h-y-10);
    const tableHeight=Math.min(m.tableHeight,Math.max(0,space-(url?60:0)));
    const photo=space-tableHeight;
    if(url&&photo>12){
      const label=ref?T('文献参考')+' '+(ref.locator||ref.panelId)+(ref.webPanelPreview?.needsReview||ref.pdfPanelPreview?.needsReview?' · 待核对':''):'';
      out+='<g class="'+(ref?'plan-reference-badge':'panel-image')+'"><image href="'+E(url)+'" x="12" y="'+y+'" width="'+(r.w-24)+'" height="'+Math.max(1,photo-(ref?20:0))+'" preserveAspectRatio="xMidYMid meet"/>';
      if(ref)out+=svgText(label,12,y+photo-4,'object-subtitle',80,true,r.w-24);
      out+='</g>';y+=photo;
    }
    if(p.groupTable&&tableHeight>0)out+='<foreignObject x="8" y="'+y+'" width="'+(r.w-16)+'" height="'+tableHeight+'"><div xmlns="http://www.w3.org/1999/xhtml" class="panel-table-scroll">'+groupTableMarkup(p.groupTable)+'</div></foreignObject>';
    return out+'</g>';
  }
  // Keep edit handles above every object so overlapping nodes/Panel cannot steal a resize.
  function resizeHandlesMarkup(rows){if(ui.presentation)return '';const size=14/ui.view.zoom;return rows.filter(o=>!o.locked&&ui.view.selection.includes(o.id)).map(o=>{const r=M.rect(o);return '<rect class="resize-handle" data-resize="'+E(o.id)+'" x="'+(r.x+r.w-size/2)+'" y="'+(r.y+r.h-size/2)+'" width="'+size+'" height="'+size+'"/>';}).join('');}
  function previewObjects(rows){return rows.map(row=>ui.geometryPreview?.get(row.id)||row);}
  // Reconcile SVG in place: a selection redraw must not remove the native
  // double-click target, pointer target or an unchanged scrolling text element.
  function syncCanvasMarkup(markup){
    const next=document.createElement('div');next.innerHTML=markup;
    const identity=n=>n.nodeType===1?n.tagName+':'+(n.getAttribute('id')||n.getAttribute('data-object')||n.getAttribute('data-edge')||n.getAttribute('data-edge-label')||n.getAttribute('data-resize')||''):n.nodeType;
    function sync(current,desired){const children=Array.from(desired.childNodes);children.forEach((child,index)=>{const old=current.childNodes[index];
      if(!old){current.appendChild(child.cloneNode(true));return;}if(identity(old)!==identity(child)){current.replaceChild(child.cloneNode(true),old);return;}
      if(child.nodeType!==1){if(old.nodeValue!==child.nodeValue)old.nodeValue=child.nodeValue;return;}
      for(const a of Array.from(old.attributes))if(!child.hasAttribute(a.name))old.removeAttribute(a.name);
      for(const a of Array.from(child.attributes))if(old.getAttribute(a.name)!==a.value)old.setAttribute(a.name,a.value);
      sync(old,child);
    });while(current.childNodes.length>children.length)current.lastChild.remove();}
    sync($('stage'),next);
  }
  function renderCanvas(){const s=sel();if(s.mode==='figure'&&ui.progress){renderProgress();return;}if(s.mode==='figure'&&ui.contentPlan){renderContentPlan();return;}if(!project()){$('stage').innerHTML=empty('','从一个空课题开始，整理假说、绑定文献证据，再规划可编辑的 Figure。',button('new-project','新建课题','class="primary"')+button('import','导入已有方案')+button('demo','浏览演示课题'));return;}if(s.mode==='overview'){$('stage').innerHTML=empty(project().name,project().question||T('填写研究问题，建立假说与组图方案。'),button('new-hypothesis','新建假说','class="primary"')+button('new-plan','新建组图方案'),true);return;}if(s.mode==='hypothesis'&&!hyp()){$('stage').innerHTML=empty('建立第一条假说','从生物学节点和联系开始；文献引用与因果证据分别记录。',button('new-hypothesis','新建假说','class="primary"'));return;}if(s.mode==='figure'&&(!plan()||!fig())&&!ui.story){$('stage').innerHTML=empty(plan()?'方案中还没有 Figure':'创建组图方案','允许从空方案开始，逐步添加论证目标和 Panel。',button(plan()?'new-figure':'new-plan',plan()?'新建 Figure':'新建方案','class="primary"'));return;}if(s.mode==='figure'&&ui.story){$('stage').innerHTML=`<div class="story-view">${plan()?.figures.map((f,i)=>`<article class="story-card" data-figure-order="${f.id}" tabindex="0" aria-label="${E(M.figureLabel(plan(),f.id))}，长按拖动排序"><small>${E(M.figureLabel(plan(),f.id))}</small>${thumbnail(f)}<h3>${U(f.title)}</h3><p>${U(f.question,'尚未填写论证目标')}</p><button data-nav-figure="${f.id}">打开画板</button></article>`).join('')||button('new-figure','新建 Figure')}</div>`;return;}
    const v=ui.view;let markup='',labelWarning=false;
    if(s.mode==='hypothesis'){
      ui.routes=M.routeAll(previewObjects(hyp().nodes),hyp().edges);
      const paths=[],leaders=[],captions=[],handles=[];
      for(const e of hyp().edges){
        const r=ui.routes[e.id],chosen=!ui.presentation&&ui.view.selection.includes(e.id),kind=['branch','feedback'].includes(e.kind)?e.kind:'main';
        if(r.blocked){const a=r.a||M.rect(hyp().nodes.find(n=>n.id===e.source)||{});paths.push(`<g data-edge="${E(e.id)}">${svgText('⚠ '+r.reason,a.x,a.y-20,'edge-label blocked-label',40)}</g>`);continue;}
        paths.push(`<g class="edge ${chosen?'selected':''} kind-${kind}" data-edge="${E(e.id)}"><title data-i18n-ignore>${E(T(kind==='feedback'?'反馈回路':kind==='branch'?'条件分支':'主线'))} · ${E(e.claim||T('待检验联系'))}${r.labelHidden?' · '+E(T('标签空间不足，请调整路线')):''}</title><path class="edge-hit" d="${r.path}"/><path class="edge-line" d="${r.path}" marker-end="url(#arrow-${kind})"/></g>`);
        if(r.labelHidden)labelWarning=true;
        else{
          const label=r.label,info=r.labelInfo,box=r.labelBox,types=new Set((e.bindings||[]).flatMap(b=>b.types||[]));
          if(r.labelDetached&&r.labelAnchor){const a=r.labelAnchor,b={x:Math.max(box.x,Math.min(box.x+box.w,a.x)),y:Math.max(box.y,Math.min(box.y+box.h,a.y))};leaders.push(`<path d="M ${a.x} ${a.y} L ${b.x} ${b.y}" fill="none" stroke="#aaa" stroke-width="1" pointer-events="none"/>`);}
          const edgeMarks=typeof materialMarksMarkup==='function'?materialMarksMarkup(materialLinksFor('edge',e.id),box.x+8,box.y+box.h+7,e.id):'';
          captions.push(`<g class="edge-label-group kind-${kind}" data-edge-label="${E(e.id)}"><title data-i18n-ignore>${E(e.claim||T('待检验联系'))}</title><rect x="${box.x}" y="${box.y}" width="${box.w}" height="${box.h}" rx="3" fill="#f4f5f6"/>${svgText(info.text,box.x+8,label.y+4,'edge-label',100,true)}${types.has('sufficient')?`<circle cx="${box.x+box.w-14}" cy="${label.y-7}" r="3" fill="#b94343"/>`:''}${types.has('necessary')?`<circle cx="${box.x+box.w-6}" cy="${label.y-7}" r="3" fill="#366bb0"/>`:''}${edgeMarks}</g>`);
        }
        if(chosen&&ui.routeEditingId===e.id){
          const radius=6/ui.view.zoom;
          handles.push(...r.points.slice(1,-1).map((p,i)=>'<circle class="route-handle" data-bend="'+(i+1)+'" data-edge-id="'+E(e.id)+'" cx="'+p.x+'" cy="'+p.y+'" r="'+radius+'"/>'));
          handles.push(...r.points.slice(1).map((p,i)=>'<circle class="route-handle segment-handle" data-segment="'+i+'" data-edge-id="'+E(e.id)+'" cx="'+((p.x+r.points[i].x)/2)+'" cy="'+((p.y+r.points[i].y)/2)+'" r="'+radius+'"/>'));
        }
        if(chosen)handles.push(`<circle class="route-handle" data-reconnect="source" data-edge-id="${E(e.id)}" cx="${r.a.x}" cy="${r.a.y}" r="${9/ui.view.zoom}"/><circle class="route-handle" data-reconnect="target" data-edge-id="${E(e.id)}" cx="${r.b.x}" cy="${r.b.y}" r="${9/ui.view.zoom}"/>`);
      }
      // Every stroke is below every caption, irrespective of edge array order.
      markup=paths.join('')+leaders.join('')+previewObjects(hyp().nodes).map(nodeMarkup).join('')+captions.join('')+handles.join('');
    }else markup=previewObjects(fig().panels).map((p,i)=>panelMarkup(p,i)).join('');
    syncCanvasMarkup(`<svg id="canvas" xmlns="http://www.w3.org/2000/svg"><defs><marker id="arrow-main" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto" markerUnits="userSpaceOnUse"><path d="M0 0 L8 4 L0 8 Z" fill="#666"/></marker><marker id="arrow-branch" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto" markerUnits="userSpaceOnUse"><path d="M0 0 L8 4 L0 8 Z" fill="#b18b1e"/></marker><marker id="arrow-feedback" markerWidth="9" markerHeight="9" refX="7.5" refY="4.5" orient="auto" markerUnits="userSpaceOnUse"><path d="M0 0 L9 4.5 L0 9 L2.7 4.5 Z" fill="#9f5d57"/></marker></defs><g id="world" transform="translate(${v.x},${v.y}) scale(${v.zoom})">${markup}${resizeHandlesMarkup(previewObjects(objects()))}${snapGuidesMarkup(ui.snapPreview)}</g>${labelWarning?svgText('部分联系标签空间不足，请调整路线',68,26,'edge-label blocked-label',40):''}</svg>`);$('zoom-label').textContent=Number((v.zoom*100).toPrecision(3))+'%';renderPanelOrder();}
  function snapGuidesMarkup(result){
    if(!result?.guides.length)return '';const p=result.preview;
    return '<g class="snap-guides"><rect x="'+p.x+'" y="'+p.y+'" width="'+p.width+'" height="'+p.height+'"/>'+result.guides.map(g=>'<path d="'+S.canvasSnapGuidePath(g,p)+'"/>').join('')+'</g>';
  }
  function referenceMarkup(ref,index){const r=resource(typeof ref==='string'?ref:ref.resourceId),badge=resourceBadge(r);const preview=panelReferenceImage(r);return `<div class="ref">${preview?`<img class="plan-panel-reference" src="${E(preview)}" alt="${E(r.figureId+' '+r.panelId)}"><small>文献参考 · ${r.pdfPanelPreview ? "PDF 第 "+E(r.pdfPanelPreview.page)+" 页" : E(r.locator||r.figureId+" "+r.panelId)}</small>`:''}<button data-locate="${E(r?.id||'')}">${U(r?.title,'来源暂不可用')}</button><small class="source-status"> · ${E(badge)}</small><textarea data-ref-note="${index}" aria-label="借鉴内容与条件差异">${U(ref.note,'')}</textarea><select data-ref-borrow="${index}" aria-label="参考用途">${['实验设计','展示方式','对照','统计','背景'].map(x=>`<option ${ref.borrow===x?'selected':''}>${x}</option>`).join('')}</select><button data-remove-ref="${index}" title="移除此 Panel 的引用">移除引用</button></div>`;}
  function portFields(edge){const defaults=M.autoPorts(hyp().nodes.find(n=>n.id===edge.source),hyp().nodes.find(n=>n.id===edge.target));return '<h4 class="section-title">连接端口</h4>'+['source','target'].map(end=>{const value=edge[end+'Port']||{side:'auto',offset:.5};return `<div class="field-row"><label class="field"><span>${end==='source'?'起点':'终点'}方向</span><select data-port-side="${end}">${[['auto','自动'],['top','上'],['right','右'],['bottom','下'],['left','左']].map(([v,n])=>`<option value="${v}" ${value.side===v?'selected':''}>${n}</option>`).join('')}</select></label><label class="field"><span>边上位置（0–1）</span><input data-port-offset="${end}" type="number" min="0" max="1" step="0.1" value="${M.finite(value.offset,.5)}" ${value.side==='auto'?'disabled':''}></label></div>`;}).join('');}
  function planSources(link) {
    if (!Array.isArray(link.sourceVersions) || !link.sourceVersions.length) return '';
    const n=document.createElement('div');
    n.id='source-'+M.uid('plan');
    const exact=link.sourceVersions;
    BrevessKnowledge.search().then(({rows,errors})=>{
      const el=$(n.id);
      if (!el) return;
      const changed=exact.filter(s=>!rows.some(r=>r.workspaceId===s.workspaceId && r.generation===s.generation &&
        r.resourceId===s.resourceId && r.id===s.id && r.fingerprint===s.fingerprint));
      el.textContent=errors.length?'检索未完成，来源待核':changed.length?changed.length+' 处上游图证已修订或不可用，请回到原线复核。':'来源内容与规划时一致';
    });
    return '<details><summary>规划时的依据 · '+exact.length+'</summary>'+exact.map(s=>
      '<p>'+E([s.title,s.doi||s.pmid,s.figure,(s.panels||[]).join('、'),'r'+s.revision].filter(Boolean).join(' · '))+'</p>').join('')+
      '</details><small class="source-status" id="'+n.id+'">正在核对本地版本</small>';
  }
  function renderProperties(){const s=sel(),items=selected(),es=s.mode==='hypothesis'?edges():[],one=items.length===1?items[0]:null,owner={...s,objectId:one?.id||null,edgeId:es.length===1&&!items.length?es[0].id:null},key=JSON.stringify([owner,ui.view.selection]),properties=$('properties');if(ui.propertiesKey===key&&properties.contains(document.activeElement)&&document.activeElement.matches('input,textarea,select'))return;commitPropertyInput();$('selection-count').textContent=items.length+es.length?`${items.length+es.length} 个对象`:'';let html='';if(!project()){html='<p class="muted">开始一个课题后，这里显示所选对象的内容、依据和布局。</p>';}else if(s.mode==='overview'){html=field('课题名称','name',project().name)+field('研究问题','question',project().question,'textarea');}else if(es.length===1&&!items.length){const e=es[0];html=field('联系判断','claim',e.claim)+field('适用条件','condition',e.condition,'textarea')+'<details class="edge-layout-details"><summary>布局与连接端口</summary>'+portFields(e)+'</details>'+`<label class="field"><span>检验状态</span><select data-field="status"><option value="pending" ${e.status==='pending'?'selected':''}>待验证</option><option value="tested" ${e.status==='tested'?'selected':''}>已有结果</option></select></label><div class="actions">${button('design','为联系规划实验')}${button('manual-route','调整路线')}${button('auto-route','恢复自动路线')}${button('delete-selection','删除联系')}</div><h4 class="section-title">联系的证据</h4><p class="muted">拖入证据块或 Panel；充分性和必要性可同时选择。</p>${(e.bindings||[]).map((b,i)=>`<div class="ref"><button data-locate="${E(b.resourceId)}">${U(resource(b.resourceId)?.title,'来源暂不可用')}</button><small class="source-status"> · ${E(resourceBadge(resource(b.resourceId)))}</small><div class="classifications">${[['sufficient','充分'],['necessary','必要'],['correlation','相关']].map(([v,t])=>`<label class="${v}"><input type="checkbox" data-binding-type="${i}" value="${v}" ${(b.types||[]).includes(v)?'checked':''}>${t}</label>`).join('')}</div><textarea data-binding-note="${i}" aria-label="证据判断与适用条件">${U(b.judgement,'')}</textarea><label><input type="checkbox" data-binding-contrary="${i}" ${b.contrary?'checked':''}>相反结果</label><button data-remove-binding="${i}">移除绑定</button></div>`).join('')}${(e.papers||[]).length?'<h4 class="section-title">背景论文引用</h4>'+e.papers.map(id=>`<div class="ref"><button data-locate="${E(id)}">${U(resource(id)?.title||id)}</button><p>引用身份保留；不自动计为因果证据。</p><button data-remove-edge-paper="${E(id)}" data-edge-id="${E(e.id)}">移除引用</button></div>`).join(''):''}`;
    }else if(es.length>1){html=`<p>已选择 ${es.length} 条联系。</p><div class="actions">${button('design','为联系规划实验')}${button('delete-selection','删除所选')}</div>`;}else if(one){if(s.mode==='hypothesis'){html=field(one.kind==='paper'?'论文卡标题':'节点名称','label',one.label)+field('条件 / 说明','condition',one.condition,'textarea')+button('fit-node-text','适应文字高度')+(one.resourceId?`<button data-locate="${E(one.resourceId)}">查看来源</button><p class="muted">论文卡与生物学节点分别记录。</p>`:'');}else{html=field('标题','title',one.title)+(one.kind==='text'?field('文本内容','text',one.text,'textarea'):(one.kind==='arrow'||one.kind==='annotation')?field('标注文本','text',one.text,'textarea'):`<label class="field"><span>实验状态</span><select data-field="status">${M.PANEL_STATUS_OPTIONS.map(({value:v,label:n})=>`<option value="${v}" ${M.panelStatus(one).value===v?'selected':''}>${n}</option>`).join('')}</select></label>${M.panelStatus(one).legacy?'<p class="muted">旧状态 ready 显示为待复核，原值和结果保留。</p>':''}${one.groupTable?groupTableMarkup(one.groupTable,true):'<h4 class="section-title">实验分组表格</h4><button data-table-action="create_table">创建分组表格</button>'}`+scheduleFields(one)+field('要回答的问题','purpose',one.purpose,'textarea')+field('实验与比较组','experiment',one.experiment,'textarea')+field('计划中的论断','claim',one.claim,'textarea')+field('关键读出','readout',one.readout)+field('支持 / 限制 / 反对当前解释的结果','expectedResult',one.expectedResult,'textarea')+field('已有实验结果','result',one.result,'textarea')+field('尚需确定的条件','gap',one.gap,'textarea')+`<h4 class="section-title">自己的图片</h4>${one.ownAssetId?`<p class="muted">${U(resource(one.ownAssetId)?.title,'素材暂不可用')}</p>`:'<p class="muted">从自有素材拖入，或上传图片。参考与用途说明会保留。</p>'}<div class="actions">${button('upload','上传 / 替换图片')}${one.ownAssetId?button('remove-image','移除本 Panel 图片'):''}</div><h4 class="section-title">参考来源</h4>${(one.references||[]).map(referenceMarkup).join('')||'<p class="muted">从文库拖入参考，区分实验设计与展示方式。</p>'}<h4 class="section-title">关联假说</h4>${(one.links||[]).map((l,i)=>{const h=project().hypotheses.find(h=>h.id===l.hypothesisId);return `<div class="ref"><button data-link-hyp="${E(l.hypothesisId)}" data-link-edge="${E(l.edgeId)}">${U(h?edgeDescription(h,h.edges.find(e=>e.id===l.edgeId))||h.name:'假说已移入回收站')}</button>${planSources(l)}<select data-link-role="${i}">${[['test','检验'],['support','支持'],['exclude','排除竞争解释']].map(([v,t])=>`<option value="${v}" ${l.role===v?'selected':''}>${t}</option>`).join('')}</select>${l.needsReview||!h||l.revision!==h.revision?'<p class="source-status">论断已变化，需要复核。</p>'+`<button data-review-link="${i}">已复核当前论断</button>`:''}</div>`;}).join('')}<div class="actions">${button('link-hypothesis','关联另一假说联系')}</div>`);}
      html+=`<h4 class="section-title">位置与尺寸</h4>${s.mode==='figure'?`<label class="field"><span><input type="checkbox" data-field="manual" ${one.manual?'checked':''}>自动排版时保留此布局</span></label>`:''}<div class="field-row">${field('X','x',M.rect(one).x,'number')}${field('Y','y',M.rect(one).y,'number')}${field('宽度','w',M.rect(one).w,'number')}${field('高度','h',M.rect(one).h,'number')}</div><div class="actions">${button('copy','复制')}${button('duplicate','创建副本')}${button('delete-selection','删除')}${s.mode==='figure'?button('move-panel','移动到其他 Figure'):''}</div>`;
    }else if(items.length>1){html=`<p>已选择 ${items.length} 个对象</p><h4 class="section-title">对齐与分布</h4><div class="selection-actions" role="toolbar" aria-label="多选对象操作"><div class="action-group">${[['align-left','左对齐'],['align-center-x','水平居中对齐'],['align-right','右对齐'],['align-top','顶对齐'],['align-center-y','垂直居中对齐'],['align-bottom','底对齐'],['distribute-horizontal','水平边缘等间距'],['distribute-vertical','垂直边缘等间距'],['distribute-horizontal-centers','水平中心等距'],['distribute-vertical-centers','垂直中心等距']].map(([a,n])=>M.iconButton(a,n)).join('')}</div>${s.mode==='figure'?'<div class="action-group">'+M.iconButton('group','组合')+M.iconButton('ungroup','解组')+'</div>':''}<div class="action-group">${M.iconButton('copy','复制')}${M.iconButton('duplicate','创建副本')}${M.iconButton('delete-selection','删除')}</div></div>`;}else if(s.mode==='figure'&&fig()){html=field('Figure 标题','title',fig().title)+field('论证目标','question',fig().question,'textarea')+field('与下一张图的逻辑','transition',fig().transition,'textarea')+`<div class="actions">${button('new-panel','添加 Panel')}${button('layout','排版预览')}${button('manage-figure','管理 Figure')}</div>`;}else if(s.mode==='hypothesis'&&hyp()){html=field('假说名称','name',hyp().name)+`<div class="classifications"><span class="sufficient">● 充分</span><span class="necessary">● 必要</span><span class="correlation">● 相关</span></div>`;}else html='<p class="muted">从课题目录选择对象。</p>';if(s.mode==='figure'&&items.length){
      const colors=new Set(items.map(item=>window.BrevessPainter.sample(item,true).color));
      html='<div class="panel-palette"><label>填充颜色 <input id="panel-color" type="color" value="'+[...colors][0]+'"></label>'+
        (colors.size>1?'多种颜色':'')+button('reset-panel-color','恢复状态色')+'</div>'+html;
    }
    if(project()&&['overview','figure'].includes(s.mode))html+='<h4 class="section-title">本地数据目录</h4><div class="actions">'+button('data-directory','创建 / 打开文件夹')+'</div>';if(ui.propertiesKey!==key)properties.scrollTop=0;properties.innerHTML=html;ui.propertiesKey=key;for(const el of properties.querySelectorAll('input,textarea,select,[data-table-action]'))propertyOwners.set(el,owner);decorateMaterialInspector();}
  function renderResourcesLegacy(){const mode=ui.libraryMode,tabs={paper:'论文',figure:'Figure',block:'证据块',panel:'Panel',fragment:'片段'};$('source-tabs').innerHTML=mode==='assets'?'':Object.entries(tabs).map(([id,title])=>`<button data-resource-tab="${id}" class="${ui.tab===id?'active':''}">${title}</button>`).join('');if(ui.loading){$('resource-list').innerHTML='<p class="muted">正在读取已保存文献与来源版本…</p>';return;}let html='';if(mode==='library'&&ui.tab==='paper'){html=ui.articles.flatMap((a,i)=>(a.sourceDocuments?.length?a.sourceDocuments:[null]).map((doc,di)=>`<article class="resource" ${doc?`data-resource="library-paper:${i}:${di}"`:''}><strong>${U(a.title||a.displayTitle||a.paperId)}</strong><p>${U(a.authors||a.authorText,'')}</p><small>${a.sourceDocuments?.length||0} 个已保存文档版本</small><div class="resource-actions"><button data-open-paper="${i}">浏览 Figure 与证据 →</button></div>${doc?`<small>${U(doc.title||doc.sourceKind,'已保存版本')} · 拖入画布或联系</small>`:''}</article>`)).join('');if(ui.articles.length)html+=`<div class="actions">${button('library-prev','上一页',ui.page<=1?'disabled':'')}<small>${ui.page} / ${ui.pages}</small>${button('library-next','下一页',ui.page>=ui.pages?'disabled':'')}</div>`;}
    const list=mode==='assets'?(project()?.assets||[]):mode==='used'?(project()?.resources||[]):ui.resources;const q=ui.query.toLowerCase();html+=list.filter(r=>(mode==='assets'||r.type===ui.tab)&&(!q||[r.title,r.subtitle,r.detail].join(' ').toLowerCase().includes(q))).map(r=>`<article class="resource" draggable="true" data-resource="${E(r.id)}"><small>${mode==='assets'?'自有素材':E(resourceBadge(r))}</small><strong>${U(r.title,'未命名来源')}</strong><p>${U(r.subtitle||r.detail?.slice(0,100)||'')}</p>${imageFor(r)?`<img src="${E(imageFor(r))}" alt="${E(r.title||'来源')} 预览" draggable="false">`:r.type==='panel'||r.type==='figure'?'<small>本地图像暂不可用</small>':''}<div class="resource-actions"><small>⠿ 拖入画布或所选对象</small>${r.type==='asset'?'':`<button data-locate="${E(r.id)}">来源</button>`}</div></article>`).join('');$('resource-list').innerHTML=html||'<p class="muted">暂无匹配资源。可以搜索已保存论文，或切换到本课题来源。</p>';}
  function materialBreadcrumb(items){
    return `<div class="material-breadcrumb">${items.map((item,index)=>`${index?'<span>›</span>':''}${item.action?`<button data-material-level="${E(item.action)}">${item.builtin?E(item.label):U(item.label)}</button>`:`<span class="current">${item.builtin?E(item.label):U(item.label)}</span>`}`).join('')}</div>`;
  }
  function materialFigureTitle(row){
    const source=row.sourceSnapshot?.inventory;
    return String(source?.sourceTitle||source?.caption?.split(/Open in a new tab|\n/i)[0]||source?.figureLabel||row.title).trim().slice(0,240);
  }
  function attachButton(){
    return ui.view.selection.length===1?'<button data-attach-material>附加到选中对象</button>':'';
  }
  function renderMaterialHierarchy(){
    const host=$('resource-list');if(!host)return;
    $('material-source').value=ui.materialSource;
    if(ui.materialLoading){host.innerHTML='<p class="muted">正在读取该论文的 Figure / Panel…</p>';return;}
    if(ui.materialSource==='plan'){
      const pl=plan(),figure=pl?.figures[0];
      $('source-tabs').innerHTML=materialBreadcrumb([{label:'组图规划',builtin:true,action:'plan-root'},...(ui.materialPlanOpen?[{label:figure?.title||'Figure'}]:[])]);
      if(!ui.materialPlanOpen){
        host.innerHTML=figure?`<article class="resource material-figure-root"><strong>${U(figure.title)}</strong><p>${figure.panels.length} 个 Panel</p><small>组图规划 · 自有内容</small><div class="resource-actions"><button data-material-plan-figure="${E(figure.id)}">展开 Panel / 证据块 →</button></div></article>`:'<p class="muted">本方案还没有 Figure。</p>';
      }else{
        const completed=figure?.panels.filter(p=>p.status==='complete')||[],blocks=figure?.evidenceBlocks||[];
        host.innerHTML=`<div class="material-level-title">已完成 Panel</div>${completed.map(panel=>`<article class="resource drag-material" draggable="true" data-resource="${E(panel.id)}" data-material-link="plan" data-material-payload="${E(JSON.stringify({id:panel.id,title:panel.title,type:'panel',sourceKind:'plan',resourceId:panel.id,panelId:panel.id}))}"><strong>${U(panel.title)}</strong><p>${U(panel.purpose,'')}</p><small>组图自有 · 已完成</small></article>`).join('')||'<p class="muted">还没有已完成 Panel。</p>'}<div class="material-level-title">证据块</div>${blocks.map(block=>`<article class="resource drag-material" draggable="true" data-resource="${E(block.id)}" data-material-link="plan" data-material-payload="${E(JSON.stringify({id:block.id,title:block.title,type:'evidence-block',sourceKind:'plan',resourceId:block.id,blockId:block.id}))}"><strong>${U(block.title)}</strong><p>${U(block.summary,'')}</p><small>${block.panelIds.length} 个 Panel · ${block.status==='complete'?'已完成':'草稿'}</small></article>`).join('')||'<p class="muted">还没有证据块。</p>'}`;
      }
      return;
    }
    const entry=ui.materialPaperEntry;
    if(!entry){
      $('source-tabs').innerHTML=materialBreadcrumb([{label:'全部论文',builtin:true}]);
      host.innerHTML=ui.articles.length?ui.articles.map((article,index)=>`<article class="resource" draggable="${article.sourceDocuments?.length?'true':'false'}" data-material-link="library" data-resource="${article.sourceDocuments?.length?`library-paper:${index}:0`:''}"><strong><button class="material-title-button" data-material-paper-index="${index}">${U(article.title||article.displayTitle||article.paperId)}</button></strong><p>${U(authorText(article.authors||article.authorText))}</p><small>${article.sourceDocuments?.length||0} 个本地版本 · ${(article.sourceDocuments||[]).length?'可查看 Figure':'仅题录'}</small><div class="resource-actions"><button data-material-paper-index="${index}">查看 Figure →</button></div></article>`).join(''):'<p class="muted">没有已保存论文。</p>';
      if(ui.articles.length)host.innerHTML+=`<div class="actions">${button('library-prev','上一页',ui.page<=1?'disabled':'')}<small>${ui.page} / ${ui.pages}</small>${button('library-next','下一页',ui.page>=ui.pages?'disabled':'')}</div>`;
      return;
    }
    const versionIndex=ui.materialVersionIndex||0,paper=entry.sourceDocuments?.[versionIndex];
    const versions=(entry.sourceDocuments||[]).length>1?'<label>文献版本 <select data-material-version>'+entry.sourceDocuments.map((v,i)=>'<option value="'+i+'" '+(i===versionIndex?'selected':'')+'>'+E([v.sourceKind?.toUpperCase(),v.url||v.canonicalUrl||v.workspaceId].filter(Boolean).join(' · '))+'</option>').join('')+'</select></label>':'';
    const figures=ui.materialResources.filter(r=>r.type==='figure');
    figures.sort((a,b)=>window.BrevessPaperLibrary.compareFigureLabels(
      a.locator || a.figureId || a.title, b.locator || b.figureId || b.title));
    const figure=figures.find(r=>r.id===ui.materialFigureId);
    $('source-tabs').innerHTML=materialBreadcrumb([{label:'全部论文',builtin:true,action:'papers'},{label:entry.title,action:figure?'paper':undefined},...(figure?[{label:figure.title}]:[])]);
    if(!figure){
      host.innerHTML=versions+`<article class="resource material-paper-chip" draggable="${paper?'true':'false'}" data-material-link="library" data-resource="${paper?`library-paper:${ui.articles.indexOf(entry)}:${versionIndex}`:''}"><strong>整篇论文 · 拖入</strong><p>${U(entry.title)}</p></article>${figures.length?figures.map(r=>`<article class="resource drag-material" draggable="true" data-material-link="library" data-resource="${E(r.id)}"><strong><button class="material-title-button" data-material-figure="${E(r.id)}">${U(materialFigureTitle(r))}</button></strong>${attachButton()}<small>具体 Figure · 拖入或展开 Panel</small><div class="resource-actions"><button data-material-figure="${E(r.id)}">查看证据块与 Panel →</button></div></article>`).join(''):'<p class="muted">这篇论文尚无已保存 Figure；可拖整篇论文。</p>'}`;
      return;
    }
    const children=ui.materialResources.filter(r=>r.parentResourceId===figure.id||r.figureId===figure.figureId);
    const panels=children.filter(r=>r.type==='panel'),blocks=children.filter(r=>r.type==='block'||r.type==='evidence-block');
    const members=r=>r.data?.panelIds||r.panelIds||[];
    const grouped=new Set(blocks.flatMap(members));
    const card=(r,label,detail)=>`<article class="resource drag-material" draggable="true" data-material-link="library" data-resource="${E(r.id)}"><strong>${U(label)}</strong>${detail?'<p>'+U(detail)+'</p>':''}${attachButton()}</article>`;
    const panelCard=r=>card(r,'Panel '+r.panelId,r.data?.localInference?.value||r.data?.localInference||r.detail);
    host.innerHTML=card(figure,materialFigureTitle(figure),'')+
      blocks.map(r=>`<details class="material-block"><summary>证据块 · ${U(members(r).join('、'))}</summary>${card(r,r.data?.displayName||r.data?.title||r.title,r.data?.groupConclusion||r.data?.conclusion)}${panels.filter(p=>members(r).includes(p.panelId)).map(panelCard).join('')}</details>`).join('')+
      panels.filter(r=>!grouped.has(r.panelId)).map(panelCard).join('');
  }
  let picker=null;
  function mountPlanLibrary(){
    const owner=project().id;
    if (picker?.owner!==owner){
      const check=()=>{if(project()?.id!==owner)throw Error('课题已切换，请重新选择材料');};
      const host=hypothesisStudio.panelLibrary(check);
      const rows=new Map();
      const library=window.BrevessPaperLibrary.create(host,{
        panelsOnly:true,
        add(items,[doc],resources){
          rows.clear();
          const panels=new Map(items.map(s=>[s.id,s]));
          for(const row of resources||[]){
            if(row.type==='figure')rows.set(row.id,row);
            const item=panels.get(row.id);
            if(!item || row.type!=='panel')continue;
            const id=row.planPanelId?'plan:'+row.planId+':'+row.planPanelId:row.id;
            rows.set(row.id,{...row,id,locator:item.locator,bibliography:doc,title:item.title||item.locator});
          }
        },
        select(id){
          const row=rows.get(id);
          if(!row || !fig())return toast('请先选择要放入的 Figure');
          const rect=$('stage').getBoundingClientRect(),start=M.world(ui.view,{x:0,y:0}),end=M.world(ui.view,{x:rect.width,y:rect.height});
          const point=M.insertionPoint(fig().panels,{w:250,h:190},{x:(start.x+end.x)/2,y:(start.y+end.y)/2},{left:start.x,right:end.x,top:start.y,bottom:end.y});
          const guard=ownerGuard();
          run(()=>placeReference(row,{point},guard));
        }
      });
      picker={owner,library,rows};
    }
    picker.library.mount($('plan-materials'));
  }
  function renderResources(){
    if(picker && picker.owner!==project()?.id) {
      picker=null;
      $('plan-materials').replaceChildren();
    }
    const planning=!!project() && sel().mode==='figure' && !!hypothesisStudio;
    const show=planning && ui.libraryMode!=='assets';
    $('plan-assets').hidden=!planning;
    $('plan-assets').textContent=show?'自有素材':'文献材料';
    $('library-search').placeholder=planning?'搜索自有素材':'搜索材料';
    $('plan-materials').hidden=!show;
    $('library-content').classList.toggle('plan-picker',show);
    $('library-content').classList.toggle('plan-assets',planning&&!show);
    if(show)return mountPlanLibrary();
    const hint=document.querySelector('.material-drag-hint');if(hint)hint.textContent=sel().mode==='figure'?'拖 Panel 到画板空白处，新建计划占位；拖到已有 Panel 上附加参考':'按论文、Figure、证据块和 Panel 查找材料，可拖到节点或联系';if(ui.libraryMode!=='library')return renderResourcesLegacy();return renderMaterialHierarchy();}
  async function selectMaterialPaper(index){const entry=ui.articles[index];if(!entry)return;await loadMaterialPaper(entry);}

  function materialLinksFor(type,id){return (project()?.materialLinks||[]).filter(link=>link.hypothesisId===hyp()?.id&&link.targetType===type&&link.targetId===id);}
  function materialSourceInfo(link){
    const item=resource(link.resourceId),parent=resource(item?.parentResourceId);
    const figureId=item?.figureId||parent?.figureId||'',panelId=item?.panelId||'';
    const figureLabel=String(figureId).replace(/^Figure[\s_-]*/i,'Fig ').replace(/^Fig[\s_-]*(?=\d)/i,'Fig ');
    const short=figureLabel+(panelId?' '+panelId:'');
    const paper=[item?.subtitle,parent?.subtitle,resource(item?.paperId)?.title].find(value=>typeof value==='string'&&value.trim())||'';
    return {item,parent,short,paper:paper.replace(/ · Figure 全图预览$/,'')};
  }
  function materialLinkTitle(link){
    const info=materialSourceInfo(link);if(info.item)return [info.short,info.item.title!==info.item.panelId?info.item.title:''].filter(Boolean).join(' · ')||info.item.title||'素材';
    for(const plan of project()?.plans||[])for(const figure of plan.figures||[]){
      const panel=figure.panels.find(item=>item.id===link.resourceId);if(panel)return panel.title;
      const block=(figure.evidenceBlocks||[]).find(item=>item.id===link.resourceId);if(block)return block.title;
    }
    return '来源暂不可用';
  }
  function r20Marker(link){const type=['paper','figure','panel','evidence-block'].includes(link.materialType)?link.materialType:'unknown',stance=type!=='unknown'&&['support','oppose'].includes(link.stance)?link.stance:'neutral',fill={support:'#2878ad',oppose:'#b74c3e',neutral:'#737a80'}[stance];const shape=type==='paper'?'<path d="M1 0h5l3 3v8H1z M6 0v3h3"/>':type==='figure'?'<path d="M0 0h11v11H0z"/><path d="M5.5 1v9M1 5.5h9" fill="none" stroke="white" stroke-width=".8"/>':type==='panel'?'<circle cx="5.5" cy="5.5" r="5.5"/>':type==='unknown'?'<path d="M5.5 0 11 5.5 5.5 11 0 5.5z"/>':'<path d="M2 0h7l3 5.5-3 5.5H2l-3-5.5z"/>';return {type,stance,fill,shape,label:({paper:'论文',figure:'Figure',panel:'Panel','evidence-block':'证据块',unknown:'未知材料'}[type])+' · '+({support:'支持',oppose:'反对',neutral:'待确定'}[stance])};}
  function materialMarkShape(link,index){const m=r20Marker(link),info=materialSourceInfo(link),title=materialLinkTitle(link)+' · '+m.label,short=info.short||({paper:'论文','evidence-block':'证据块'}[link.materialType])||'素材';return '<g role="button" tabindex="0" data-material-preview="'+E(link.id)+'" data-marker-type="'+m.type+'" data-marker-stance="'+m.stance+'" aria-label="'+E(title)+'" transform="translate('+((index%3)*92)+','+(Math.floor(index/3)*26)+')"><title>'+E(title)+'</title><rect x="-4" y="-6" width="88" height="24" rx="7" fill="white" stroke="#dedee3"/><g fill="'+m.fill+'">'+m.shape+'</g><text x="16" y="9" fill="#414248" font-size="11" font-family="system-ui">'+E(short.length>10?short.slice(0,9)+'…':short)+'</text></g>';}
  function materialMarksMarkup(links,x,y,key){if(!links.length)return '';return '<g class="material-marks" data-material-marks="'+E(key)+'" transform="translate('+x+','+y+')">'+links.slice(0,6).map(materialMarkShape).join('')+'</g>';}
  function r20InlineMarker(link){const m=r20Marker(link);return '<svg class="r20-material-icon" viewBox="-1 -1 13 13" role="img" aria-label="'+E(m.label)+'" fill="'+m.fill+'">'+m.shape+'</svg>';}
  function decorateMaterialMarks(){/* Marks are rendered with the SVG so pan/zoom/selection cannot clear them. */}

  function renderStrip(){/* Retained runtime hook; the bottom strip has been removed. */}
  function scheduleFields(panel){
    const schedule=panel.schedule||{};
    return '<h4 class="section-title">排期与进度</h4><div class="field-row">'+
      [['start','开始日期'],['end','结束日期']].map(([key,label])=>`<label class="field"><span>${label}</span><input type="date" data-schedule="${key}" value="${E(schedule[key]||'')}"></label>`).join('')+
      `</div><label class="field"><span>负责人</span><input data-schedule="owner" maxlength="200" value="${E(schedule.owner||'')}"></label><label class="field"><span>完成比例（%）</span><input type="number" min="0" max="100" step="1" data-schedule="progress" value="${E(schedule.progress??'')}"></label>`;
  }
  function logicFigurePicker(){
    return `<label class="logic-figure-picker"><span>当前 Figure</span><select id="logic-figure">${(plan()?.figures||[]).map(f=>`<option data-i18n-ignore value="${E(f.id)}" ${f.id===fig()?.id?'selected':''}>${E(M.figureLabel(plan(),f.id))} · ${E(f.title)}</option>`).join('')}</select></label>`;
  }
  function renderContentPlan(){
    const figure=fig(),blocks=figure?.evidenceBlocks||[];
    const h=project()?.hypotheses.find(item=>item.id===sel().hypothesisId)||project()?.hypotheses[0];
    const relations=(h?.edges||[]).filter(edge=>edge.kind==='branch'||edge.kind==='feedback');
    const panelName=id=>{const panels=figure?.panels.filter(p=>!p.kind||p.kind==='panel')||[],index=panels.findIndex(p=>p.id===id);return index>=0?M.panelLetter(index)+' · '+panels[index].title:T('Panel 已移除');};
    $('stage').innerHTML=`<div class="content-plan-view logic-view"><header><h1>逻辑</h1><p>把共同回答一个问题的 Panel 组成证据块，记录方法、观察和结论。</p>${logicFigurePicker()}${button('create-evidence-block','新建证据块','class="primary" '+(!figure?'disabled':''))}</header>
      <div class="logic-steps"><span>① 选择 Panel</span><span>② 填写方法、观察与结论</span><span>③ 保存证据块</span></div>
      <section class="logic-blocks">${blocks.length?blocks.map(block=>`<article class="content-plan-block"><header><span class="badge">${block.status==='complete'?'已完成':'草稿'}</span><h2>${U(block.title)}</h2><button data-edit-evidence="${E(block.id)}">编辑证据块</button></header><div class="logic-members">${block.panelIds.map(id=>`<span class="badge">${U(panelName(id))}</span>`).join('')}</div>
        ${[['method','方法与对照'],['observation','观察结果'],['conclusion','结论']].map(([key,label])=>`<div class="logic-detail"><strong>${label}</strong><p>${U(block[key]??(key==='conclusion'?block.summary:''),'未填写')}</p></div>`).join('')}
        <button class="logic-remove" data-delete-evidence="${E(block.id)}">删除证据块</button></article>`).join(''):'<div class="empty-card"><h2>还没有证据块</h2><p>点击“新建证据块”，直接勾选当前 Figure 的 Panel。未完成的实验也能先保存为草稿。</p></div>'}</section>
      <p class="muted">证据块只做逻辑分组，不改变画板排布。保存后，可从假说梳理的材料库「组图规划证据」拖到节点或联系。</p>
      <details class="logic-relations"><summary>分支与反馈</summary>${h?`<p>${U(h.name)}</p>`:''}${relations.map(edge=>`<article class="content-plan-relation"><strong>${edge.kind==='feedback'?'↺ 反馈':'⌁ 分支'} · ${U(edge.claim,'待检验联系')}</strong><p>${U(edge.condition,'')}</p></article>`).join('')||'<p class="muted">当前假说还没有显式分支或反馈联系。在假说梳理中选中联系并设置类型。</p>'}${h?`<button data-nav-hyp="${E(h.id)}">假说梳理</button>`:''}</details></div>`;
  }
  function renderProgress(){
    const timeline=M.panelTimeline(plan()),date=day=>new Date(day*86400000).toISOString().slice(0,10);
    const tickCount=Math.min(6,timeline.days),ticks=Array.from({length:tickCount},(_,i)=>timeline.start+Math.round(i*(timeline.days-1)/Math.max(1,tickCount-1)));
    $('stage').innerHTML=`<div class="progress-view"><header><h1>进度</h1><p>按 Figure 展开实验 Panel；点击一行，在右侧修改排期与实验状态。</p><p class="muted">${timeline.scheduled?'日期范围':'尚无已排期 Panel'} <span data-i18n-ignore>${date(timeline.start)} — ${date(timeline.end)}</span></p></header>
      <div class="gantt"><div class="gantt-axis"><strong>Figure / Panel</strong><div>${ticks.map(day=>`<span style="left:${(day-timeline.start)/Math.max(1,timeline.days-1)*100}%">${date(day).slice(5)}</span>`).join('')}</div></div>
      ${timeline.groups.map((group,index)=>`<details class="gantt-group" data-progress-group="${E(group.id)}" ${ui.progressCollapsed.has(group.id)?'':'open'}><summary><strong>${E(M.figureLabel(plan(),group.id))} · ${U(group.title)}</strong><span>${group.panels.length} Panel</span></summary>${group.panels.length?group.panels.map(panel=>`<button class="gantt-row ${fig()?.id===group.id&&ui.view.selection.includes(panel.id)?'selected':''}" data-progress-panel="${E(panel.id)}" data-progress-figure="${E(group.id)}"><span class="gantt-label"><strong>${U(panel.title)}</strong><small>${E(T(panel.status.label))}${panel.owner?' · '+U(panel.owner):''} · ${panel.progress===null?T('未填比例'):panel.progress+'%'}</small></span><span class="gantt-track">${panel.scheduled?`<span class="gantt-bar" style="left:${panel.left}%;width:${panel.width}%;--bar-color:${panel.status.color}" title="${date(panel.start)} — ${date(panel.end)}"><i style="width:${panel.progress??0}%"></i><span data-i18n-ignore>${date(panel.start).slice(5)} — ${date(panel.end).slice(5)}</span></span>`:`<span class="gantt-unscheduled">${panel.start!==null||panel.end!==null?'日期待补全':'未排期'}</span>`}</span></button>`).join(''):'<p class="muted">此 Figure 还没有实验 Panel</p>'}</details>`).join('')||'<p class="muted">先添加 Figure 和 Panel，再安排实验进度。</p>'}</div></div>`;
  }


  // Blurring a property field commits it asynchronously. Keep the pointer target
  // mounted through click so the next action is delivered once to its owner.
  let holdActionRender=false;
  document.addEventListener('pointerdown',event=>{
    if(!document.activeElement?.closest('#properties')||!event.target.closest('button,[data-object]'))return;
    holdActionRender=true;commitPropertyInput();
  },true);
  const releaseActionRender=()=>{if(holdActionRender)setTimeout(()=>{holdActionRender=false;scheduleRender();},0);};
  document.addEventListener('pointerup',releaseActionRender,true);
  document.addEventListener('pointercancel',releaseActionRender,true);
  window.addEventListener('blur',releaseActionRender);
  let surfaceHashReady = !['#library','#radar'].includes(location.hash);
  function syncWorkbenchSurfaceHash() {
    if (!surfaceHashReady) return;
    const hash = ui.library ? '#library' : ui.radar ? '#radar' : '';
    if (location.hash !== hash && (hash || ['#library','#radar'].includes(location.hash))) {
      const url = new URL(location.href);
      url.hash = hash;
      window.history.replaceState(window.history.state, '', url);
      if (window === window.top && globalThis.chrome?.runtime?.id) {
        void chrome.runtime.sendMessage({type:'R20_WORKBENCH_SURFACE_CHANGED'}).catch(()=>{});
      }
    }
  }
  function mergePaper(request={}){
    const row=session.state.row;
    if(!row||!project())return toast('请先打开课题');
    const guard=()=>{
      if(ui.sharedProject||ui.presentation||project()?.id!==row.id||session.state.row.revision!==row.revision)
        throw Error('当前课题或修订已改变，请重新打开预览。');
      if(canvasStatus||document.body.classList.contains('studio-mode')&&$('hypothesis-studio')?.contentWindow?.readyToMerge?.()===false)
        throw Error('请先完成当前画布编辑。');
    };
    return run(()=>window.BrevessPaperMergeUI.open({adapter,reader:globalLibraryReader,project:project(),
      active:hyp()?.id,modal,guard,E,request,toast,async save(result,precondition){
        await edit(result.dismissed?'驳回本地候选':'从单篇图加入假说',p=>Object.assign(p,result.project),{precondition});
        close();
        if(project()?.id!==row.id)return;
        await navigate({mode:'hypothesis',hypothesisId:result.hypothesisId});
        toast(result.dismissed?'已驳回候选，可通过画布撤销。':'已加入假说，可通过画布撤销。');
      }}));
  }
  let hypothesisStudio;
  function syncHypothesisStudio() {
    if (!hypothesisStudio) {
      hypothesisStudio = window.BrevessHypothesisHost.create({
        saveState:kind=>{if(canvasStatus!==kind){canvasStatus=kind;status(...projectStatus);}},
        row:()=>session.state.row,hyp:()=>hyp()?.id,
        searchNotes:q=>window.BrevessPaperMerge.searchNotes(adapter,q,true),
        readLocalPlate:row=>S.readEvidencePlate(row,adapter),
        readAbstractSources:source=>adapter.readAbstractSources(source),
        readEvidenceAsset:(projectId,id)=>session.store.getAsset(projectId,id),
        revealEvidence:(hypothesisId,targetId)=>{
          hypothesisStudio.focusTarget(project().id,hypothesisId,targetId);
          return run(()=>navigate({mode:'hypothesis',hypothesisId}));
        },
        enabled:()=>!!project() && sel().mode==='hypothesis' && !ui.library && !ui.radar && !ui.sharedProject && !ui.presentation,
        history:()=>({canUndo:!!session.state.undo.length,canRedo:!!session.state.redo.length}),
        locate:id=>locate(id),mergePaper,
        snapshot:()=>globalLibraryReader.snapshot({includeRadarRead:true}),query:(options,snapshot)=>globalLibraryReader.query(options,{sourceSnapshot:snapshot,metadataOnly:true}),readWorkspace:source=>adapter.readWorkspace(source),
        projectResources:snapshot=>adapter.projectResources(snapshot,S),versioned:M.versionedResources,
        edit:(label,mutate,guard)=>edit(label,mutate,{precondition:guard}),
        travel:(redo,guard)=>session[redo?'redo':'undo']({precondition:guard}),render
      });
      window.connectHypothesisStudio=(key,frame)=>hypothesisStudio.connect(key,frame);
    }
    hypothesisStudio.mount();
  }
  function render(){
    if(!session||holdActionRender)return;
    syncWorkbenchSurfaceHash();
    if(!session.state.busy)syncHypothesisStudio();
    const projectCanvas = !ui.library && !ui.radar && !ui.sharedProject;
    document.body.classList.toggle('plan-mode',projectCanvas && sel().mode==='figure' && !!plan());
    document.body.classList.toggle('hypothesis-mode',projectCanvas && sel().mode==='hypothesis');
    document.body.classList.toggle('overview-mode',projectCanvas && (sel().mode==='overview' || !project()));
    document.body.classList.toggle('shared-project-mode',!!ui.sharedProject);
    if(ui.sharedProject){sharedProjectsUI?.syncOptions();$('context-status').textContent='共享课题 · 只读';return;}
    if(session.state.busy)return;
    restorePaneView();renderPaneState();
    document.body.classList.toggle('presentation-mode',ui.presentation);
    if(ui.panelOrder){try{ui.panelOrder.guard();}catch{cancelPanelOrder();toast('画布或版本已变化，Panel 排序已取消，原顺序保留。');}}
    document.body.classList.toggle('radar-mode',ui.radar);
    document.body.classList.toggle('library-mode',ui.library);
    document.body.classList.toggle('content-plan-mode',(ui.contentPlan||ui.progress)&&!ui.library&&!ui.radar&&sel().mode==='figure');
    $('radar-view').hidden=!ui.radar;
    $('library-view').hidden=!ui.library;
    $('library-detail').hidden=!ui.library;
    $('canvas-shell').hidden=ui.library;
    if(ui.library){$('library').hidden=true;$('property-split').hidden=true;$('inspector').hidden=true;}
    else{$('library').hidden=false;$('property-split').hidden=ui.libraryCollapsed||ui.inspectorCollapsed;$('inspector').hidden=false;}
    if(ui.radar&&!$('literature-radar-frame').getAttribute('src'))$('literature-radar-frame').src='../literature-radar/index.html';
    $('workbench-open-tab').hidden=window.top===window;
    document.querySelector('[data-action="manage-project"]').disabled=!project();
    const s=sel(),sc=scope(),key=sc?session.scopeKey(sc):null;
    if(key!==ui.scopeKey){ui.scopeKey=key;ui.view=sc?M.clone(session.entityView(sc)):{zoom:1,x:80,y:80,selection:[]};ui.view.zoom=M.finite(ui.view.zoom,1)||1;ui.view.selection||=[];ui.story=!ui.presentation&&s.mode==='figure'&&(ui.view.mode||plan()?.view?.mode)==='story';}
    const valid=new Set([...objects(),...(s.mode==='hypothesis'?hyp()?.edges||[]:[])].map(o=>o.id));
    ui.view.selection=ui.view.selection.filter(id=>valid.has(id));
    document.body.classList.toggle('left-collapsed',ui.leftCollapsed);
    $('project-select').innerHTML='<option value="">选择课题</option>'+session.state.rows.map(r=>`<option data-i18n-ignore value="${r.id}" ${r.id===project()?.id?'selected':''}>${E(r.project.name)}</option>`).join('');sharedProjectsUI?.syncOptions();
    document.querySelectorAll('[data-action="mode-radar"],[data-action="mode-library"],[data-action="mode-hypothesis"],[data-action="mode-figure"]').forEach(b=>{const active=b.dataset.action===(ui.library?'mode-library':ui.radar?'mode-radar':'mode-'+s.mode);b.classList.toggle('active',active);b.setAttribute('aria-pressed',String(active));});
    document.querySelector('[data-action="undo"]').disabled=!session.state.undo.length||!!session.state.proposal;
    document.querySelector('[data-action="redo"]').disabled=!session.state.redo.length||!!session.state.proposal;
    $('conflict').hidden=!session.state.error;
    $('conflict').innerHTML=session.state.error?`修改尚未完成：${E(session.state.error.code||session.state.error.message)}。当前提案已保留。${button('export-proposal','导出当前提案')}${session.state.proposal?.hypotheses?button('fork-proposal','另存新课题'):''}${button('reload','重新载入已保存版本')}`:'';
    window.BrevessReview?.update(project(),ui);
    renderTree();renderContext();
    // The studio owns the visible board, properties and material list. Avoid a
    // second layout of the hidden legacy canvas on every acknowledged edit.
    if(!document.body.classList.contains('studio-mode')){
      if(projectCanvas && hyp() && s.mode==='hypothesis' && !ui.presentation){const b=document.createElement('button');b.textContent='机制图绘制';b.onclick=()=>hypothesisStudio.open();$('contextbar').append(b);}
      if(ui.library)renderLibraryView();else if(projectCanvas){renderCanvas();requestAnimationFrame(decorateMaterialMarks);}
      renderProperties();renderResources();
    }
    renderPresentationControls();renderPanelOrder();panelPainter.sync();
    const replayProject=projectCanvas && s.mode==='hypothesis'&&hyp()?.edges.some(e=>e.watch?.replay?.length);
    if(replayProject&&!document.body.dataset.watchTitle)document.body.dataset.watchTitle=document.title;
    if(replayProject)document.title=project().name+' · BREVESS '+(globalThis.chrome?.runtime?.getManifest?.()?.version_name||'');
    else if(document.body.dataset.watchTitle){document.title=document.body.dataset.watchTitle;delete document.body.dataset.watchTitle;}
    $('context-status').innerHTML=ui.library?'文献总库 · 全局文献与雷达已读':ui.radar?'文献雷达 · 本机追踪任务':project()?`${U(project().name)} · <span>修订 ${session.state.row.revision}</span> · <span>${s.mode==='figure'?'组图规划':s.mode==='hypothesis'?'假说梳理':'概览'}</span>`:'本机课题 · 初始为空';
  }
  function scheduleRender(){if(renderFrame)return;renderFrame=requestAnimationFrame(()=>{renderFrame=null;render();});}
  async function loadLibrary(){const epoch=++ui.libraryEpoch;ui.loading=true;renderResources();try{const result=await adapter.queryLibrary({query:ui.query,page:ui.page,pageSize:12});if(epoch!==ui.libraryEpoch)return;ui.articles=result.items||[];ui.page=result.page||ui.page;ui.pages=result.pageCount||Math.max(1,Math.ceil((result.matchedCount||0)/12));}catch(error){if(epoch===ui.libraryEpoch){ui.articles=[];toast('读取文库失败：'+(error.code||error.message));}}finally{if(epoch===ui.libraryEpoch){ui.loading=false;renderResources();}}}

  const libraryNormalize=value=>String(value??'').normalize('NFKC').replace(/\s+/gu,' ').trim();
  function libraryStatusLabel(entry){return {complete:'保存完整',partial:'部分保存',missing:'仅元数据 / 无本地全文',unknown:'完整度未记录'}[entry.status]||'状态未记录';}
  function libraryEntryUses(entry){
    const results=[];
    const workspaceIds=new Set([...(entry.sourceDocuments||[]),...(entry.sourceRecords||[]).flatMap(r=>r.sourceDocuments||[])].map(doc=>doc.workspaceId).filter(Boolean));
    const title=libraryNormalize(entry.title).toLowerCase();
    const doi=libraryNormalize(entry.doi).toLowerCase();
    for(const row of session.state.rows||[]){
      const p=row.project;if(!p||row.deleted)continue;
      const resources=(p.resources||[]).filter(r=>{
        const doc=r.bibliography||r.data?.noteMetadata||{};
        const workspace=r.source?.workspaceId||doc.workspaceId;
        if(workspaceIds.has(workspace))return true;
        const rid=libraryNormalize(r.doi||r.source?.doi||doc.doi).toLowerCase();
        if(doi&&rid)return doi===rid;
        if(entry.pmid&&doc.pmid)return String(entry.pmid)===String(doc.pmid);
        return !workspaceIds.size&&title&&libraryNormalize(r.subtitle||doc.title||r.title).toLowerCase()===title;
      });
      const ids=new Set(resources.map(r=>r.id));if(!ids.size)continue;
      for(const h of p.hypotheses||[]){
        for(const link of p.materialLinks||[]){
          if(link.hypothesisId!==h.id||!ids.has(link.resourceId))continue;
          const node=link.targetType==='node'&&h.nodes.find(n=>n.id===link.targetId);
          const edge=link.targetType==='edge'&&h.edges.find(e=>e.id===link.targetId);
          if(node||edge)results.push({row,project:p,kind:node?'node':'evidence',hypothesis:h,node,edge,binding:link,resourceId:link.resourceId,title:node?.label||edge?.claim||link.targetId});
        }
        for(const n of h.nodes||[])if(n.resourceId&&ids.has(n.resourceId))results.push({row,project:p,kind:'node',hypothesis:h,node:n,resourceId:n.resourceId,title:n.label});
        for(const edge of h.edges||[]){
          for(const rid of (edge.papers||[]).map(v=>v.resourceId||v))if(ids.has(rid))results.push({row,project:p,kind:'background',hypothesis:h,edge,resourceId:rid,title:edge.claim});
          for(const binding of edge.bindings||[])if(ids.has(binding.resourceId))results.push({row,project:p,kind:'evidence',hypothesis:h,edge,binding,resourceId:binding.resourceId,title:edge.claim});
        }
      }
      for(const plan of p.plans||[])for(const figure of plan.figures||[]){
        for(const ref of figure.references||[])if(ids.has(ref.resourceId||ref))results.push({row,project:p,kind:'figure',plan,figure,reference:ref,resourceId:ref.resourceId||ref,title:figure.title});
        for(const panel of figure.panels||[])for(const ref of panel.references||[])if(ids.has(ref.resourceId||ref))results.push({row,project:p,kind:'panel',plan,figure,panel,reference:ref,resourceId:ref.resourceId||ref,title:panel.title});
      }
    }
    const seen=new Set();
    return results.filter(use=>{
      const key=JSON.stringify([use.project.id,use.hypothesis?.id||use.plan?.id,use.figure?.id,
        use.node?'node':use.edge?'edge':use.kind,use.node?.id||use.edge?.id||use.panel?.id,use.resourceId]);
      if(seen.has(key))return false;
      seen.add(key);
      const resource=use.project.resources.find(r=>r.id===use.resourceId);
      use.workspaceIds=workspaceIds.has(resource?.source?.workspaceId||resource?.bibliography?.workspaceId);
      return true;
    });
  }
  const journalFilters=window.BrevessJournalMetrics?.createFilters({
    sort:$('library-view-sort'),anchor:document.querySelector('.library-view-tools'),
    change(){
      ui.librarySort=$('library-view-sort').value;
      ui.libraryPage=1;
      if(ui.library)void loadGlobalLibrary();
    }
  });
  function currentLibraryFilters(){
    const sort=ui.catalogHeaderSort|| (ui.librarySort==='title'?{field:'title',direction:'asc'}:ui.librarySort==='year'?{field:'publicationDate',direction:'desc'}:{field:'addedAt',direction:'desc'});
    const fields=[].concat(ui.libraryQueryField||'all');
    return {query:ui.libraryQuery,...(fields.length>1?{fields}:{field:fields[0]}),operator:ui.libraryQueryOperator||'contains',
      ...(fields.includes('tags')&&ui.libraryQueryGroup?{groupId:ui.libraryQueryGroup}:{}),
      scope:ui.libraryScope,activeProjectIds:session.state.rows.filter(r=>!r.deleted).map(r=>r.id),tagFilters:ui.libraryTagFilters||[],tags:ui.libraryLegacyTags||[],tagMode:ui.libraryLegacyTagMode||'any',sort,includeRemoved:ui.libraryIncludeRemoved===true,includeRadarRead:true};
  }
  async function loadGlobalLibrary(){
    if(!globalLibraryReader){ui.libraryWarnings=['GLOBAL_LIBRARY_READER_UNAVAILABLE'];ui.libraryLoading=false;renderLibraryView();return;}
    if(ui.catalogHeaderSort && window.BrevessJournalMetrics?.isOrder(ui.librarySort))ui.librarySort='saved';
    const epoch=ui.catalogQueryEpoch=(ui.catalogQueryEpoch||0)+1;
    ui.libraryLoading=true;renderLibraryView();
    try{
      const result=await globalLibraryReader.query({...currentLibraryFilters(),page:ui.libraryPage,pageSize:40},{interactive:true,refineRows:journalFilters?.apply});
      if(epoch!==ui.catalogQueryEpoch)return;
      ui.libraryEntries=result.items||[];ui.libraryPage=result.page||1;ui.libraryPages=result.pageCount||1;
      ui.libraryWarnings=(result.warnings||[]).map(warning=>typeof warning==='string'?warning:warning.code||JSON.stringify(warning));
      ui.catalogRevision=result.catalogRevision;ui.libraryGroups=result.groups;ui.libraryLegacyTagOptions=result.legacyTagOptions||[];ui.libraryTagOptions=result.tagOptions||[];ui.libraryPreferences=result.preferences;ui.libraryCounts=result.counts;ui.libraryScopeCounts=result.scopeCounts;ui.libraryTotalCount=result.totalCount;ui.libraryMatchedCount=result.matchedCount;
      if(!ui.libraryEntries.some(entry=>entry.id===ui.librarySelected))ui.librarySelected=ui.libraryEntries[0]?.id||null;
    }catch(error){if(epoch!==ui.catalogQueryEpoch)return;ui.libraryEntries=[];ui.libraryWarnings=[error.code||error.message||'GLOBAL_LIBRARY_QUERY_FAILED'];toast('读取文献总库失败：'+(error.code||error.message));}
    finally{if(epoch===ui.catalogQueryEpoch){ui.libraryLoading=false;renderLibraryView();if(ui.library)renderTree();}}
  }
  async function exportFilteredLibrary(){
    const epoch=ui.catalogQueryEpoch;
    const {items}=await globalLibraryReader.query(currentLibraryFilters(),{interactive:true,allMatches:true,refineRows:journalFilters?.apply});
    if(epoch!==ui.catalogQueryEpoch)return toast('筛选条件已更新，请再次点击批量导出。');
    if(!items.length)return toast('当前筛选没有匹配文献。');
    modal('批量导出文献',`<p>当前筛选共 <strong>${items.length}</strong> 篇文献。</p>
      <label class="reference-export-choice"><input type="radio" name="reference-format" value="xml" checked><span><strong>仅文献条目信息</strong><small>导出 EndNote XML，可直接导入 Zotero 或 EndNote。</small></span></label>
      <label class="reference-export-choice"><input type="radio" name="reference-format" value="zip"><span><strong>包含所有附件</strong><small>导出 ZIP。完整解压后，保持 PDF 文件夹与 references.xml 在一起，再导入 XML。</small></span></label>
      <p role="status" class="muted" data-export-progress></p><div class="modal-actions"><button data-export-cancel>取消</button><button class="primary" data-export-confirm>导出</button></div>`,d=>{
      const confirm=d.querySelector('[data-export-confirm]'),progress=d.querySelector('[data-export-progress]');
      const controller=new AbortController();
      d.addEventListener('close',()=>controller.abort(),{once:true});
      d.querySelector('[data-export-cancel]').onclick=()=>d.close();
      confirm.onclick=async()=>{
        confirm.disabled=true;
        try{
          const includeFiles=d.querySelector('[name="reference-format"]:checked').value==='zip';
          const result=await window.BrevessReferenceExport.build(items,{
            includeFiles,signal:controller.signal,
            loadAttachment:item=>attachmentStore.exportBytes(item),
            loadPdf:source=>S.loadOriginalPdfSource(source.documentHash),
            async loadSnapshot(source,path){
              const data=unpack(await call({type:'ARTICLE_WORKSPACE_GET_ASSET',workspaceId:source.workspaceId,relativePath:path}));
              if(data?.workspaceGeneration!==source.workspaceGeneration||!data?.found)throw Error('快照不可用或已更新');
              const content=data.asset.content;
              if(path==='reading/web-page.json'){
                const snapshot=content?.pageSnapshot||content?.snapshot;
                if(!Array.isArray(snapshot?.blocks))throw Error('本地未保存网页正文');
                return new Blob(['<!doctype html><meta charset="utf-8"><title>'+E(source.title)+'</title><h1>'+E(source.title)+'</h1>'+snapshot.blocks.map(b=>'<p>'+E(b.text)+'</p>').join('')],{type:'text/html'});
              }
              if(typeof content!=='string'||!content.trim())throw Error('本地快照为空');
              return new Blob([content],{type:'text/html'});
            },
            onProgress:(done,total)=>{progress.textContent=`正在整理文献 ${done} / ${total}`;},
          });
          if(controller.signal.aborted)return;
          const url=URL.createObjectURL(result.blob),link=document.createElement('a');
          link.href=url;link.download=`BREVESS-文献-${items.length}篇-${new Date().toISOString().slice(0,10)}.${includeFiles?'zip':'xml'}`;link.click();
          setTimeout(()=>URL.revokeObjectURL(url),60000);
          const receipt=`已导出 ${items.length} 篇文献${includeFiles?'、'+result.fileCount+' 个附件':''}。`;
          if(result.missing.length){progress.textContent=receipt+`另有 ${result.missing.length} 个附件无法读取，详见 ZIP 中的附件清单。`;d.querySelector('[data-export-cancel]').textContent='关闭';}
          else{d.close();toast(receipt);}
        }catch(error){if(!controller.signal.aborted){progress.textContent='导出失败：'+error.message;confirm.disabled=false;}}
      };
    });
  }
  function libraryEntryCard(entry){
    const selected=entry.id===ui.librarySelected;
    const radar=entry.radarRead?'<span class="library-source-tag radar">雷达已读</span>':'';
    const local=entry.sources?.local?'<span class="library-source-tag local">本地</span>':'';
    const docs=entry.sourceDocuments||[];
    const formats=[...new Set(docs.map(doc=>doc.sourceKind||doc.title||'').filter(Boolean))].slice(0,3).join(' · ');
    const uses=libraryEntryUses(entry).length;
    return `<article class="library-entry ${selected?'selected':''}" data-library-entry="${E(entry.id)}"><div class="library-entry-main"><div class="library-entry-top"><strong>${U(entry.title)}</strong><span class="library-status ${E(entry.status||'unknown')}">${E(libraryStatusLabel(entry))}</span></div><p>${U(entry.authors,'作者未记录')} · ${U(entry.journal,'期刊未记录')} · ${U(entry.publicationDate,'日期未记录')}</p><div class="library-entry-meta">${local}${radar}${formats?`<span>${E(formats)}</span>`:''}<span>加入分类 ${entry.projectIds?.length||0}</span><span>课题引用 ${uses} 处</span><span>离线副本 ${docs.some(d=>!d.inventoryOnly&&(d.hasOfflineSnapshot||d.hasSavedWebContent))?'有':'无'}</span></div></div></article>`;
  }
  function renderLibraryView(){
    const host=$('library-view-list');if(!host)return;
    $('library-batch-export').disabled=ui.libraryLoading||!ui.libraryEntries?.length;
    const scope=$('library-view-scope'),sort=$('library-view-sort');
    window.BrevessLibraryCatalogUI?.syncQueryFields(ui);
    $('library-query-operator').value=ui.libraryQueryOperator||'contains';
    if(scope){
      if(!scope.querySelector('[value="unclassified"]'))scope.add(new Option('未分类','unclassified'));
      for(const old of scope.querySelectorAll('[data-classification-project]'))old.remove();
      for(const row of session.state.rows.filter(r=>!r.deleted)){
        const option=new Option('课题 · '+row.project.name,'project:'+row.id);option.dataset.classificationProject='';scope.add(option);
      }
      scope.value=ui.libraryScope;
    }
    if(sort)sort.value=ui.librarySort;
    if(ui.libraryLoading){host.innerHTML='<p class="muted">正在读取本地文献与雷达已读记录…</p>';return;}
    const entries=ui.libraryEntries;
    host.innerHTML=(window.BrevessLibraryCatalogUI?.table(entries,ui)||'<p class="muted">文献表格尚未就绪。</p>')+(ui.libraryWarnings.length?`<p class="status-message">${E(ui.libraryWarnings.join(' · '))}</p>`:'')+(ui.libraryPages>1?`<div class="actions">${button('library-page-prev','上一页',ui.libraryPage<=1?'disabled':'')}<small>${ui.libraryPage} / ${ui.libraryPages}</small>${button('library-page-next','下一页',ui.libraryPage>=ui.libraryPages?'disabled':'')}</div>`:'');
    const rows = host.querySelectorAll('.catalog-table tbody tr[data-library-entry]');
    rows.forEach((row, i) => {
      window.BrevessCitations?.attach(row.querySelector('.catalog-col-citationCount'),entries[i],true);
      for(const column of ['jcrQuartile','impactFactor',...Object.keys(window.BrevessJournalMetrics?.columns||{})]){
        const cell=row.querySelector('.catalog-col-'+column);
        if(cell)window.BrevessJournalMetrics?.attach(cell, entries[i], false, column);
      }
    });
    renderLibraryDetail();
    groupLibrary?.decorateEntries(ui.libraryEntries);
  }
  function renderLibraryDetail(){
    if(groupLibrary?.isShared()){groupLibrary.renderDetail();return;}
    const host=$('library-detail');if(!host)return;
    const entry=ui.libraryEntries.find(item=>item.id===ui.librarySelected);
    if(!entry){host.innerHTML='<div class="empty"><h2>选择一篇文献</h2><p>从左侧文献总库选择条目。</p></div>';return;}
    const uses=libraryEntryUses(entry);ui.libraryUses=uses;
    const tab=ui.libraryDetailTab||'overview';
    const tabs=[['overview','概览'],['uses',`课题引用 ${uses.length}`],['sources','来源版本']];
    const body=tab==='uses'?`<div class="library-detail-section"><h3>被课题引用</h3>${uses.length?uses.map((use,index)=>`<article class="library-use"><div><span class="library-use-kind">${E({node:'节点',background:'背景',evidence:'证据绑定',figure:'Figure',panel:'Panel'}[use.kind]||use.kind)}</span><strong>${U(use.title,'')}</strong></div><p>${U(use.project.name)} · ${U(use.hypothesis?.name||use.plan?.name,'')}</p><small>${use.workspaceIds?'按 workspace 身份匹配':'按 DOI/标题匹配，需核对身份'}</small><button data-library-use-index="${index}">在工作台打开 →</button></article>`).join(''):'<p class="muted">尚未发现课题引用。</p>'}<p class="muted">新增引用请在假说梳理右侧材料库中提取素材；文献总库保持全局。</p></div>`:tab==='sources'?`<div class="library-detail-section"><h3>来源版本</h3>${(entry.sourceDocuments||[]).map(doc=>`<div class="library-source-row"><strong>${U(doc.inventoryOnly?(doc.title||'来源设备文档'):(doc.title||doc.sourceKind||'本地文档'))}</strong><small>${E(doc.workspaceId||'')} · 代次 ${E(doc.workspaceGeneration||1)} · ${E(doc.inventoryOnly?'来源设备记录 · 未复制到本机':doc.hasOfflineSnapshot?'本机离线快照可用':'本机无离线快照')}</small></div>`).join('')||`<div class="notice">${E(entry.radarRead?'雷达已读，仅元数据；无本地工作区。':'没有本地来源版本。')}</div>`}</div>`:`<div class="library-detail-section"><dl class="library-facts">${[['作者',entry.authors],['期刊',entry.journal],['发表',entry.publicationDate],['DOI',entry.doi],['PMID',entry.pmid]].filter(([,value])=>String(value??'').trim()).map(([label,value])=>`<dt>${E(label)}</dt><dd>${U(value)}</dd>`).join('')}</dl>${entry.abstract?`<p class="library-abstract">${U(entry.abstract)}</p>`:''}</div>`;
    host.innerHTML=`<div class="library-detail-head"><div class="library-detail-kicker">全局文献总库 · ${E(libraryStatusLabel(entry))}</div><h2>${U(entry.title)}</h2><div class="library-entry-meta">${(entry.projectIds||[]).map(id=>session.state.rows.find(r=>r.id===id&&!r.deleted)).filter(Boolean).map(r=>`<span>${U(r.project.name)}</span>`).join('')}</div><div class="actions">${window.BrevessReview?.libraryButton(project()?.literatureReview,entry)||''}${entry.removedAt?'':'<button data-action="library-edit-classification">编辑课题与标签</button>'}${(entry.sourceDocuments||[]).map((doc,i)=>doc.workspaceId&&!doc.inventoryOnly&&doc.sourceKind==='html'?'<button data-study-open="'+i+'">精读笔记与图解'+(entry.sourceDocuments.length>1?' · '+(i+1):'')+'</button>':'').join('')}${entry.sources?.local?'<button data-action="library-source-open">本地来源信息</button>':''}${entry.pmid?`<a class="btn" href="https://pubmed.ncbi.nlm.nih.gov/${E(entry.pmid)}/" target="_blank" rel="noopener noreferrer">PubMed ↗</a>`:''}</div></div><nav class="detail-tabs">${tabs.map(([key,label])=>`<button data-library-detail-tab="${key}" class="${tab===key?'active':''}">${label}</button>`).join('')}</nav>${body}${window.BrevessLibraryCatalogUI?.detail(entry)||''}`;
    window.BrevessJournalMetrics?.attach(host.querySelector('.library-detail-head'), entry, true);
    window.BrevessCitations?.attach(host.querySelector('.library-detail-head'), entry);
    window.dispatchEvent(new CustomEvent('brevess-catalog-detail',{detail:{entry}}));
  }
  async function openLibraryUse(index){
    const use=ui.libraryUses?.[Number(index)];if(!use)return;
    await session.open(use.row.id);ui.library=false;ui.radar=false;ui.librarySelected=null;ui.scopeKey=null;ui.presentation=false;
    if(['node','background','evidence'].includes(use.kind)){
      hypothesisStudio.focusTarget(use.row.id,use.hypothesis.id,use.edge?.id||use.node?.id);
      await session.select({projectId:use.row.id,mode:'hypothesis',hypothesisId:use.hypothesis.id,planId:null,figureId:null});
      ui.view=M.clone(session.entityView({kind:'hypothesis',id:use.hypothesis.id}));ui.view.selection=[use.edge?.id||use.node?.id].filter(Boolean);
    }else{
      await session.select({projectId:use.row.id,mode:'figure',planId:use.plan.id,figureId:use.figure.id});
      ui.scopeKey=session.scopeKey(scope());ui.view=M.clone(session.entityView({kind:'figure',planId:use.plan.id,id:use.figure.id}));ui.view.selection=[use.panel?.id||use.figure.id].filter(Boolean);
    }
    render();
  }
  async function openLibraryInMaterial(){
    const entry=ui.libraryEntries.find(item=>item.id===ui.librarySelected);if(!entry)return toast('先选择一篇文献');
    if(entry.sources?.local!==true)return toast(entry.sourceDocuments?.length?'这份共享目录只有来源清单，本机没有可提取的原文':'这篇只有元数据，没有可提取的本地来源');
    const p=project();if(!p)return toast('先打开或创建一个课题');
    const h=p.hypotheses[0];ui.library=false;ui.radar=false;ui.materialSource='library';ui.materialPaperEntry=entry;ui.materialFigureId=null;
    if(h)await session.select({...sel(),mode:'hypothesis',hypothesisId:h.id,planId:null,figureId:null});ui.scopeKey=null;
    await loadMaterialPaper(entry);render();
  }
  let materialRequest=0;
  document.addEventListener('change',event=>{
    if(event.target.matches('[data-material-version]'))void loadMaterialPaper(ui.materialPaperEntry,Number(event.target.value));
  });
  async function loadMaterialPaper(entry,versionIndex=0){
    const request=++materialRequest;ui.materialVersionIndex=versionIndex;
    ui.materialPaperEntry=entry;ui.materialFigureId=null;ui.materialResources=[];ui.materialLoading=true;renderResources();
    const doc=entry?.sourceDocuments?.[versionIndex];if(!doc){ui.materialLoading=false;renderResources();return;}
    try{
      const snapshot=await adapter.readWorkspace(doc);if(request!==materialRequest||ui.materialPaperEntry!==entry)return;const projected=adapter.projectResources(snapshot,S);const rows=M.versionedResources([...projected.resources,...projected.historicalResources],entry.title);const paper=rows.find(r=>r.type==='paper');for(const row of rows)if(paper&&row.type!=='paper')row.paperId=paper.id;ui.materialResources=rows;
    }catch(error){if(request===materialRequest)toast('读取文献材料失败 · '+(error.code||error.message));}
    finally{if(request===materialRequest){ui.materialLoading=false;renderResources();}}
  }
  async function hydrateAssets(){const p=project();if(!p)return;for(const a of p.assets){if(ui.images.has(a.id))continue;try{const asset=await session.store.getAsset(p.id,a.id);if(asset?.bytes&&await S.wbSha256(asset.bytes)===a.sha256)ui.images.set(a.id,URL.createObjectURL(new Blob([asset.bytes],{type:asset.mimeType})));else if(safeImage(a.image))ui.images.set(a.id,a.image);}catch{}}renderResources();renderCanvas();renderStrip();}
  async function checkSources(){const p=project();if(!p)return;const id=p.id;for(const r of p.resources||[]){if(!r.source)continue;try{await adapter.validateReference(r.source);ui.sourceState.set(r.id,'local');}catch(error){ui.sourceState.set(r.id,error.code==='WORKBENCH_SOURCE_VERSION_CHANGED'?'review':'unavailable');}if(project()?.id!==id)return;}renderResources();renderProperties();}
  async function loadSourceImages(snapshot,rows){const figures=rows.filter(r=>r.type==='figure');for(const row of figures){let descriptor;const search=value=>{if(!value||typeof value!=='object'||descriptor)return;if((value.workspacePath||value.imageAssetPath)&&(value.sha256||value.imageSha256))descriptor={relativePath:value.workspacePath||value.imageAssetPath,sha256:value.sha256||value.imageSha256,mimeType:value.mimeType||'image/png'};if(typeof value.image==='string'&&value.image.startsWith('data:image/'))descriptor={dataUrl:value.image};if(typeof value.dataUrl==='string'&&value.dataUrl.startsWith('data:image/'))descriptor={dataUrl:value.dataUrl};for(const child of Object.values(value))if(child&&typeof child==='object')search(child);};search(row.sourceSnapshot);search(row.data);try{const result=!descriptor?await adapter.readSavedFigureOriginal(row.source,snapshot):descriptor.dataUrl?await adapter.readInlineImage({source:row.source,...descriptor}):await adapter.readImage({source:row.source,...descriptor});if(result?.availability==='local'){const old=ui.images.get(row.id);if(old?.startsWith('blob:'))URL.revokeObjectURL(old);const url=URL.createObjectURL(new Blob([result.bytes],{type:result.mimeType}));ui.images.set(row.id,url);for(const panel of rows.filter(r=>r.parentResourceId===row.id&&r.type==='panel')){ui.images.set(panel.id,url);panel.subtitle=(panel.subtitle||'')+' · Figure 全图预览';}}}catch(error){ui.sourceState.set(row.id,error.code==='WORKBENCH_SOURCE_VERSION_CHANGED'?'review':'unavailable');}}renderResources();}
  async function openPaper(index){const article=ui.articles[index];if(!article)return;const docs=article.sourceDocuments||[];if(!docs.length)return toast('该论文暂没有可读取的已保存工作区');const load=async workspaceId=>{close();const tabGeneration=ui.resourceTabGeneration;const source=adapter.selectSourceDocument(article,workspaceId);ui.loading=true;renderResources();try{const snapshot=await adapter.readWorkspace(source),result=adapter.projectResources(snapshot,S);const rows=M.versionedResources([...result.resources,...result.historicalResources],article.title);const paper=rows.find(r=>r.type==='paper');for(const r of rows)if(paper&&r.type!=='paper')r.paperId=paper.id;const keys=new Set(rows.map(r=>r.id));ui.resources=[...ui.resources.filter(r=>!keys.has(r.id)),...rows];if(ui.resourceTabGeneration===tabGeneration)ui.tab='figure';ui.query='';$('library-search').value='';ui.loading=false;renderResources();await loadSourceImages(snapshot,rows);}finally{ui.loading=false;renderResources();}};
    if(docs.length===1)return load(docs[0].workspaceId);modal('选择已保存的文档版本',`<p class="muted">Figure 与证据绑定到具体工作区及版本。</p>${docs.map((d,i)=>`<button data-source-document="${i}">${U(d.title||d.sourceKind||d.workspaceId)} · ${E(d.updatedAt||'')} · 代次 ${d.workspaceGeneration}</button>`).join('')}`,d=>d.querySelectorAll('[data-source-document]').forEach(b=>b.onclick=()=>run(()=>load(docs[Number(b.dataset.sourceDocument)].workspaceId))));}
  async function locate(id){const r=resource(id);if(!r)return toast('来源暂不可用，已保留引用身份与用途');if(!r.source){modal(r.title||'来源',`<div class="notice">${E(resourceBadge(r))} · 不能定位到真实文献。</div><p>${U(r.detail||r.note,'')}</p>${imageFor(r)?`<img src="${E(imageFor(r))}" alt="来源预览" style="width:100%">`:''}`);return;}
    let destination=M.locator(r,[...(project()?.resources||[]),...ui.resources]);if(!destination&&r.type==='paper'){toast('正在打开论文并核对身份…');const ready=unpack(await call({type:'RESEARCH_WORKBENCH_LOCATE_SOURCE',projectId:project().id,source:r.source,prepareOnly:true}));if(ready?.ready!==true)throw Error('来源文档尚未就绪');toast('已打开并核对来源文档；尚未定位到具体 Figure 或段落');return;}if(!destination){modal('来源身份',`<p>${U(r.title)}</p><p class="muted">该来源尚无 Figure 或段落定位目标。可以在文库中选择具体 Figure、Panel 或段落。</p><pre>${E(JSON.stringify(r.source,null,2))}</pre>`);return;}
    if($('modal').open)close();
    toast('正在打开来源并核对文档身份…');
    let newerVersion=false;
    try{
      try{await adapter.validateReference(destination.source);}
      catch(error){
        if(error.code!=='WORKBENCH_SOURCE_VERSION_CHANGED'||!['figure','panel'].includes(destination.target.kind))throw error;
        // Navigate to the same identified material in the current workspace. Retain the cited revision in the project.
        const snapshot=await adapter.readWorkspace(destination.source);
        const rows=adapter.projectResources(snapshot,S).resources;
        const match=rows.find(row=>row.source.resourceId===destination.source.resourceId&&row.figureId===destination.target.figureId);
        if(!match)throw error;
        destination={...destination,source:match.source};newerVersion=true;
      }
      const ready=unpack(await call({type:'RESEARCH_WORKBENCH_LOCATE_SOURCE',projectId:project().id,source:destination.source,prepareOnly:true}));
      const receipt=await adapter.locateSource({projectId:project().id,...destination,sourceTabId:ready.tabId,
        expectedNavigationIdentity:ready.navigationIdentity,expectedDocumentIdentity:ready.documentIdentity});
      ui.sourceState.set(r.id,newerVersion?'review':'local');
      toast((newerVersion?'来源版本已更新，原引用保留。':'')+'已定位到 '+({figure:'整张 Figure',page:'原文页面',paragraph:'原文段落',panel:'Panel 标记','panel-caption':'原图图注中的 Panel 标记'})[receipt.precision]);
    }catch(error){ui.sourceState.set(r.id,error.code==='WORKBENCH_SOURCE_VERSION_CHANGED'?'review':'unavailable');
      renderResources();renderProperties();throw error;}
  }
  function chooseQueueProject(rows,title,save) {
    return new Promise(resolve=>{
      let result=null;
      const choices=rows.map(row=>`<option value="${E(row.id)}" ${row.id===project()?.id?'selected':''}>${E(row.project.name)}</option>`).join('');
      modal('加入课题待读',`<form class="queue-project-form"><p data-i18n-ignore>${E(title)}</p><label class="field"><span>选择课题</span><select name="project" required>${!project()&&rows.length?'<option value="">选择课题</option>':''}${choices}<option value="+">新建课题…</option></select></label><label class="field" data-queue-new hidden><span>课题名称</span><input name="newName" maxlength="240"></label><p role="alert" data-queue-error></p><div class="modal-actions radar-queue-actions"><button type="button" data-action-icon="none" data-queue-cancel>取消</button><button type="submit" class="primary" data-action-icon="none">加入待读</button></div></form>`, d=>{
        const form=d.querySelector('form'),target=form.elements.project,input=form.elements.newName,confirm=form.querySelector('[type=submit]');
        const update=()=>{const create=target.value==='+';form.querySelector('[data-queue-new]').hidden=!create;input.required=create;confirm.disabled=!target.value;};
        target.onchange=update;update();
        d.addEventListener('close',()=>resolve(result),{once:true});
        const cancel=form.querySelector('[data-queue-cancel]'),dismiss=d.querySelector('[data-close]');
        let busy=false;
        const onCancel=e=>{if(busy)e.preventDefault();};
        d.addEventListener('cancel',onCancel);d.addEventListener('close',()=>d.removeEventListener('cancel',onCancel),{once:true});
        cancel.onclick=()=>d.close();
        form.onsubmit=async e=>{
          e.preventDefault();if(busy||!target.value)return;
          if(target.value==='+'&&!input.value.trim()){input.focus();return;}
          busy=true;confirm.disabled=cancel.disabled=dismiss.disabled=target.disabled=true;
          try{result=await save(target.value,input.value.trim());d.close();}
          catch(error){form.querySelector('[data-queue-error]').textContent=error.message||'加入失败，请重试';}
          finally{busy=false;confirm.disabled=cancel.disabled=dismiss.disabled=target.disabled=false;}
        };
      });
    });
  }
  window.BrevessProjectReadingQueue={
    lookup(radarId,paperId){
      const p=project();
      const row=p?.readingQueue?.find(q=>q.radarId===radarId && q.paperId===paperId);
      return row ? {projectId:p.id,name:p.name,doi:row.doi,title:row.title} : null;
    },
    async add(radarId,number,paperId,score){
      const radar=await radarLibraryStore.get(radarId),revision=radar.revisions.find(r=>r.number===number);
      const paper=revision?.articles.find(r=>r.id===paperId);if(!paper)throw Error('文献已更新，请刷新');
      const source=paper.source||radar.source, lib=window.BrevessLibraryCatalog;
      const metadata=window.BrevessWorkbenchLibrary.radarBibliography(paper,source);
      const aliases=lib.libraryCatalogIdentityAliases({...metadata,sourceId:'reading-queue:'+encodeURIComponent(source+':'+paper.id)});
      const record={...metadata,id:source+':'+paper.id,source,paperId:paper.id,radarId,radarName:radar.name,
        url:window.BrevessRadar.radarPaperUrl(source,paper)||'',score:Number.isFinite(score)?score:null,read:!!paper.read,
        addedAt:new Date().toISOString(),preprint:window.BrevessRadar.isRadarPreprint(paper,source),hasAbstract:!!metadata.abstract};
      function enqueue(owner){
        owner.readingQueue||=[];
        const doi=lib.normalizeCatalogDoi(record.doi),pmid=lib.normalizeCatalogPmid(record.pmid);
        const prior=owner.readingQueue.find(q=>{
          if(q.id===record.id)return true;
          const otherDoi=lib.normalizeCatalogDoi(q.doi),otherPmid=lib.normalizeCatalogPmid(q.pmid);
          if(doi&&otherDoi&&doi!==otherDoi || pmid&&otherPmid&&pmid!==otherPmid)return false;
          return Boolean(doi&&doi===otherDoi || pmid&&pmid===otherPmid);
        });
        if(!prior){owner.readingQueue.push({...record});return true;}
        const before=JSON.stringify(prior);
        for(const [key,value] of Object.entries(record))if(prior[key]==null||prior[key]==='')prior[key]=value;
        if(Number.isFinite(score))prior.score=score;
        return before!==JSON.stringify(prior);
      }
      return chooseQueueProject(await projectStore.listProjects(),record.title,async(target,name)=>{
        const state=await catalogStore.read();
        const matching=state.entries.filter(e=>e.aliases.some(a=>aliases.includes(a)));
        const identifiers=new Set([...aliases,...matching.flatMap(entry=>entry.aliases)]);
        if(matching.length>1 || ['doi:','pmid:'].some(prefix=>[...identifiers].filter(alias=>alias.startsWith(prefix)).length>1))
          throw Error('此文献存在 DOI 或 PMID 冲突，请先在总库核对。');
        if(matching[0]?.removedAt)throw Error('此文献已从总库移除，请先在总库恢复条目。');
        let saved;
        if(target==='+'){const newProject=M.project(name);enqueue(newProject);saved=await session.create(newProject);}
        else saved=await session.editProjectById(target,'加入课题待读',enqueue);
        if(matching[0]?.excludedQueueProjects?.includes(saved.id)){
          await BrevessClassification.apply({aliases,delta:{addProjects:[saved.id],removeProjects:[],addTags:[],removeTags:[],newTags:[]}});
        }
        return {projectId:saved.id,name:saved.project.name,doi:metadata.doi,title:record.title};
      });
    },
    async show(saved){
      ui.radar=false;ui.library=true;ui.libraryPage=1;ui.libraryScope='project:'+saved.projectId;
      ui.libraryQuery=saved.doi||saved.title;ui.libraryQueryField=saved.doi?'doi':'title';ui.libraryQueryOperator='exact';
      ui.libraryLegacyTags=[];ui.libraryTagFilters=[];render();await loadGlobalLibrary();
    }
  };
  function showReadingQueue(){
    const owner=project();if(!owner)return toast('请先选择课题');
    modal('课题待读',(owner.readingQueue||[]).map(row=>{
      const href=window.BrevessRadar.radarPaperUrl(row.source,{id:row.paperId,url:row.url});
      return `<article class="resource"><strong>${U(row.title)}</strong><p>${E(row.radarName)} · ${row.read?'已读':'待读'}${row.score!=null?' · '+E(row.score)+'/100':''} · ${row.hasAbstract?'已收录摘要':'仅题录'}${row.preprint?' · 预印本':''}</p>${href?'<a target="_blank" rel="noopener" href="'+E(href)+'">打开来源</a>':''} <button data-queue-read="${E(row.id)}">${row.read?'标为待读':'标为已读'}</button></article>`;
    }).join('')||'<p>在文献雷达的结果中点击「加入课题待读」。</p>',d=>{
      for(const b of d.querySelectorAll('[data-queue-read]'))b.onclick=()=>run(async()=>{
        await edit('更新待读状态',p=>{if(p.id!==owner.id)throw Error('课题已切换');const row=p.readingQueue?.find(r=>r.id===b.dataset.queueRead);if(row)row.read=!row.read;});showReadingQueue();
      });
    });
  }
  function proposalBackup(){return {kind:'brevess-workbench-unsaved-proposal',project:session.state.proposal,assets:session.state.pendingAssets.map(a=>{let binary='';for(const byte of a.bytes)binary+=String.fromCharCode(byte);return {id:a.id,mimeType:a.mimeType,base64:btoa(binary)};})};}
  function nameDialog(title,defaultName,apply,extra='',confirmLabel='创建'){
    modal(title,`<form class="workbench-name-form"><label class="field"><span>名称</span><input id="new-name" required value="${E(T(defaultName))}"></label>${extra}<p id="name-error" role="alert"></p><div class="modal-actions name-dialog-actions"><button type="button" data-action-icon="none" data-name-cancel>取消</button><button type="submit" data-action-icon="none" id="confirm-name" class="primary">${E(T(confirmLabel))}</button></div></form>`,d=>{
      const input=d.querySelector('#new-name'), save=d.querySelector('#confirm-name');
      input.focus();input.select(); d.querySelector('[data-name-cancel]').onclick=close;
      d.querySelector('form').onsubmit=async event=>{
        event.preventDefault();
        if(save.disabled)return;
        const name=input.value.trim();
        if(!name){input.focus();return;}
        save.disabled=true;
        try{await apply(name,d.querySelector('#new-question')?.value||'',{supplementary:d.querySelector('#new-supplementary')?.checked===true});close();}
        catch(error){d.querySelector('#name-error').textContent=error.code==='WORKBENCH_PENDING_PROPOSAL'?'当前有未完成的修改。请取消本窗口，先导出提案，再重新载入已保存版本后重试。':(error.message||error.code||'创建失败，请重试');}
        finally{save.disabled=false;}
      };
    });
  }
  async function newEntity(kind,supplementary=false){
    ui.radar=false;if(!project()&&kind!=='project')return actions['new-project']();
    if(kind==='project'){nameDialog('新建课题','未命名课题',async(name,question)=>{await session.create(M.project(name,question));ui.scopeKey=null;render();},field('研究问题','new-question','').replace('data-field="new-question"','id="new-question"'),'保存课题');return;}
    const extra=kind==='figure'?'<label class="new-figure-kind"><input id="new-supplementary" type="checkbox" '+(supplementary?'checked':'')+'> 补充图（Figure S1、S2…）</label>':'';
    nameDialog(kind==='hypothesis'?'新建假说':kind==='plan'?'新建组图方案':'新建 Figure',kind==='hypothesis'?'新假说':kind==='plan'?'方案 '+(project().plans.length+1):'新的论证目标',async(name,_details,options)=>{
      let id;await edit('新建 '+kind,p=>{const o=M[kind](name,options.supplementary);id=o.id;if(kind==='hypothesis')p.hypotheses.push(o);else if(kind==='plan')p.plans.push(o);else p.plans.find(pl=>pl.id===sel().planId).figures.push(o);});
      if(kind==='hypothesis')await navigate({mode:'hypothesis',hypothesisId:id});if(kind==='plan')await navigate({mode:'figure',planId:id,figureId:null});if(kind==='figure'){await navigate({mode:'figure',figureId:id});ui.story=false;await persistViewport();render();}
    },extra);
  }
  // The draft stays outside the saved project. A named Panel is one undo step.
  function quickPanel(point) {
    if(ui.sharedProject || !fig() || $('panel-name-editor'))return;
    const guard=ownerGuard(),owner={...sel()},stage=$('stage'),view=ui.view;
    const draft=M.panel('',point),width=stage.clientWidth,height=stage.clientHeight;
    const start=M.world(view,{x:0,y:0}),end=M.world(view,{x:width,y:height});
    Object.assign(draft,M.insertionPoint(objects(),draft,point,
      {left:start.x,top:start.y,right:end.x,bottom:end.y}));
    const box=document.createElement('div'),input=document.createElement('input');
    const w=Math.min(width-16,Math.max(180,draft.w*view.zoom));
    const h=Math.min(height-16,Math.max(54,draft.h*view.zoom));
    const position=(origin,size,limit)=>Math.max(8,Math.min(origin,limit-size-8))+'px';
    box.className='panel-name-draft';
    Object.assign(box.style,{left:position(view.x+draft.x*view.zoom,w,width),
      top:position(view.y+draft.y*view.zoom,h,height),width:w+'px',height:h+'px'});
    input.id='panel-name-editor';
    input.placeholder=T('Panel 名称');
    input.setAttribute('aria-label',input.placeholder);
    input.maxLength=160;
    let settled=false;
    const finish=(save,focus)=>{
      if(settled||!input.isConnected)return;
      const title=input.value.trim();
      if(save&&focus&&!title)return toast('请填写 Panel 名称');
      settled=true;
      box.remove();
      if(focus)stage.focus({preventScroll:true});
      if(!save||!title)return;
      run(async()=>{
        guard();
        await edit('添加 Panel',p=>{
          guard();
          propertyContext(p,owner).panels.push({...draft,title});
        },{precondition:guard});
        if(project()?.id!==owner.projectId||sel().mode!=='figure'||fig()?.id!==owner.figureId)return;
        ui.view.selection=[draft.id];
        const reveal=(offset,origin,size,limit)=>{
          const start=origin*ui.view.zoom;
          return Math.max(8-start,Math.min(offset,limit-8-size*ui.view.zoom-start));
        };
        ui.view.x=reveal(ui.view.x,draft.x,draft.w,stage.clientWidth);
        ui.view.y=reveal(ui.view.y,draft.y,draft.h,stage.clientHeight);
        await persistViewport();
        render();
      });
    };
    input.addEventListener('keydown',e=>{
      e.stopPropagation();
      if(e.isComposing||e.keyCode===229)return;
      if(e.key==='Escape'||e.key==='Enter'){e.preventDefault();finish(e.key==='Enter',true);}
    });
    input.addEventListener('blur',()=>finish(true,false));
    box.append(input);
    $('canvas-shell').append(box);
    input.focus({preventScroll:true});
  }
  async function addObject(kind,location){
    if(!scope())return toast('请先创建或选择假说 / Figure');
    const owner={...sel()},stage=$('stage').getBoundingClientRect();
    const start=M.world(ui.view,{x:0,y:0}),end=M.world(ui.view,{x:stage.width,y:stage.height});
    const center={x:(start.x+end.x)/2,y:(start.y+end.y)/2};
    const viewport={left:start.x,right:end.x,top:start.y,bottom:end.y};
    let id;
    await edit('添加对象',p=>{
      const context=propertyContext(p,owner),items=owner.mode==='hypothesis'?context.nodes:context.panels;
      const object=kind==='node'?{id:M.uid('node'),label:T('新节点'),kind:'bio',w:190,h:82}
        :M.panel(T(kind==='text'?'文本':kind==='arrow'?'箭头':'新 Panel'),center,kind);
      Object.assign(object,location||M.insertionPoint(items,object,center,viewport));
      items.push(object);id=object.id;
    });
    ui.view.selection=[id];await persistViewport();render();
  }
  function manage(kind,id,parentId){
    const p=project(),get=p=>kind==='project'?p:kind==='plan'?p.plans.find(x=>x.id===id):kind==='hypothesis'?p.hypotheses.find(x=>x.id===id):p.plans.find(x=>x.id===parentId)?.figures.find(x=>x.id===id),obj=p&&get(p);if(!obj)return;
    const projectId=p.id,guard=()=>{if(project()?.id!==projectId)throw Error('课题已切换，请重新打开管理窗口');};
    modal('管理 '+(kind==='project'?'课题':kind==='figure'?'Figure':kind==='plan'?'方案':'假说'),`<label class="field"><span>名称</span><input id="rename" value="${E(obj.name||obj.title)}"></label>${kind==='project'?'<label class="field"><span>研究问题</span><textarea id="edit-project-question">'+E(obj.question||'')+'</textarea></label>':''}<p class="muted">移入回收站后可以恢复。已有文献来源与本地文件保留。</p><p id="manage-error" role="alert"></p><div class="modal-actions"><button data-manage-cancel>取消</button><button id="remove-entity">移入回收站</button><button id="rename-entity" class="primary">保存</button></div>`,d=>{
      let busy=false;const apply=async fn=>{if(busy)return;busy=true;try{guard();await fn();close();ui.scopeKey=null;ui.story=false;render();}catch(error){d.querySelector('#manage-error').textContent=error.code==='WORKBENCH_PENDING_PROPOSAL'?'当前有未完成的修改，请先导出提案并重新载入已保存版本。':(error.message||error.code);}finally{busy=false;}};
      d.querySelector('[data-manage-cancel]').onclick=close;
      d.querySelector('#rename-entity').onclick=()=>apply(async()=>{const value=d.querySelector('#rename').value.trim();if(!value)throw Error('请填写名称');await edit('修改名称',p=>{guard();const o=get(p);if(!o)throw Error('对象已移除，请重新打开');o[kind==='figure'?'title':'name']=value;if(kind==='project')o.question=d.querySelector('#edit-project-question').value.trim();});});
      d.querySelector('#remove-entity').onclick=()=>apply(()=>session.remove(kind,id,parentId,{precondition:guard}));
    });
  }
  async function recycle(){const projectId=project()?.id,rows=(await session.store.listRecycle()).filter(r=>r.kind==='project'||r.projectId===projectId);modal('回收站',rows.map(r=>`<div class="empty-card"><strong>${U(r.original.name||r.original.title||r.kind)}</strong><p class="muted">${E(r.kind)} · ${new Date(r.createdAt).toLocaleString()}</p><button data-restore="${r.id}">恢复</button></div>`).join('')||'<p class="muted">暂无已删除的课题、假说、方案或 Figure。</p>',d=>d.querySelectorAll('[data-restore]').forEach(b=>b.onclick=()=>run(async()=>{const item=rows.find(r=>r.id===b.dataset.restore);if(item.kind==='project')await session.restoreProject(item.id);else{if(project()?.id!==projectId)throw Error('课题已切换，请重新打开回收站');await session.restore(item.id);}close();ui.scopeKey=null;render();})));}
  async function deleteSelection(){const ids=[...ui.view.selection];if(!ids.length)return;await edit('删除所选对象',p=>{const o=current(p);if(sel().mode==='hypothesis'){o.nodes=o.nodes.filter(n=>!ids.includes(n.id));o.edges=o.edges.filter(e=>!ids.includes(e.id)&&!ids.includes(e.source)&&!ids.includes(e.target));if(p.materialLinks)p.materialLinks=p.materialLinks.filter(link=>link.hypothesisId!==o.id||(link.targetType==='node'?o.nodes:o.edges).some(row=>row.id===link.targetId));}else {if((o.evidenceBlocks||[]).some(b=>b.panelIds.some(id=>ids.includes(id))))throw Error('请先在逻辑页编辑或删除引用这些 Panel 的证据块');o.panels=o.panels.filter(n=>!ids.includes(n.id));}});ui.view.selection=[];await persistViewport();render();}
  function copySelection(){ui.clipboard={projectId:project()?.id,mode:sel().mode,objects:M.clone(selected()),edges:sel().mode==='hypothesis'?M.clone(hyp().edges.filter(e=>selected().some(n=>n.id===e.source)&&selected().some(n=>n.id===e.target))):[]};toast('已复制 '+ui.clipboard.objects.length+' 个对象');}
  async function paste(){const clip=ui.clipboard;if(!clip?.objects.length||clip.mode!==sel().mode)return;if(clip.projectId!==project().id)return toast('跨课题复制请使用完整导出 / 导入，以保留来源与图片');let ids=[];await edit('粘贴对象',p=>{const o=current(p);if(sel().mode==='figure'){const copies=M.duplicatePanels(clip.objects);o.panels.push(...copies);ids=copies.map(x=>x.id);}else{const graph=M.duplicateGraph(clip.objects,clip.edges);o.nodes.push(...graph.nodes);o.edges.push(...graph.edges);ids=graph.nodes.map(n=>n.id);}});ui.view.selection=ids;await persistViewport();render();}
  async function align(operation){const ids=[...ui.view.selection];await edit('调整对象布局',p=>M.arrange((sel().mode==='hypothesis'?current(p).nodes:current(p).panels).filter(o=>ids.includes(o.id)),operation));}
  function fitBoard(rect){
    // Leave the left rail and the bottom zoom control outside the drawing.
    const inset=ui.presentation||sel().mode!=='figure'?0:Math.min(32,rect.width/8);
    const view=M.fit(objects(),rect.width-inset,rect.height-inset/2);
    return {...view,x:view.x+inset};
  }
  async function figureLayouts(){
    const guard=ownerGuard(),figure=fig();
    if(!figure?.panels.length)throw Error('先添加一些 Panel');
    const aspects=Object.create(null),stage=$('stage');
    const jobs=figure.panels.map(p=>[p,panelMedia(p).url]).filter(([,url])=>url);
    // Read only images that have already been loaded into the local project.
    for(let i=0;i<jobs.length;i+=6)await Promise.all(jobs.slice(i,i+6).map(async([p,url])=>{
      const img=new Image();
      img.src=url;
      try{await img.decode();aspects[p.id]=img.naturalWidth/img.naturalHeight;}
      catch{aspects[p.id]=1.4;}
    }));
    guard();
    const choices=M.panelLayouts(figure.panels,{aspects,ratio:stage.clientWidth/Math.max(1,stage.clientHeight)});
    if(!choices.length)throw Error('没有可自动排版的 Panel，请检查保留布局设置。');
    const matches=c=>c.panels.every((p,i)=>['x','y','w','h'].every(k=>p[k]===figure.panels[i][k]));
    const i=choices.findIndex(matches),choice=choices[(i+1)%choices.length];
    const apply=async()=>{
      guard();
      if(matches(choice)){await actions.fit();return toast('已是当前推荐排版');}
      await edit('自动排版',p=>{
        guard();
        const panels=current(p).panels;
        choice.panels.forEach((row,i)=>{
          const target=panels[i];
          if(target.id!==row.id)throw Error('Panel 顺序已变化，请重新排版。');
          if(target.manual||target.locked||(target.kind&&target.kind!=='panel'))return;
          const {x,y,w,h}=row;
          Object.assign(target,{x,y,w,h});
        });
      },{precondition:guard});
      if(fig()?.id===figure.id)await actions.fit();
    };
    return {apply,choice};
  }
  async function previewLayout(){
    const {apply,choice}=await figureLayouts();
    const b=M.bounds(choice.panels);
    const preview='<svg viewBox="'+[b.x-12,b.y-12,b.w+24,b.h+24].join(' ')+'">'+
      choice.panels.map((p,i)=>panelMarkup(p,i,true)).join('')+'</svg>';
    modal('预览主图排版','<p class="muted">按阅读顺序调整尺寸，保留已固定的 Panel。</p><div class="preview plan-preview">'+preview+'</div><div class="modal-actions"><button id="apply-layout" class="primary">应用布局</button></div>',
      d=>d.querySelector('#apply-layout').onclick=()=>run(async()=>{close();await apply();}));
  }

  function design(){const selectedEdges=edges().filter(e=>e.status!=='tested');if(!selectedEdges.length)return toast('请选择待验证的联系');if(!project().plans.length)return actions['new-plan']();modal('将待验证联系加入组图方案',`<p>${selectedEdges.length} 条联系将生成计划 Panel，保留问题、依据和待验证项。</p><label class="field"><span>目标方案</span><select id="design-plan">${project().plans.map(p=>`<option data-i18n-ignore value="${p.id}">${E(p.name)}</option>`).join('')}</select></label><label class="field"><span>放入 Figure</span><select id="design-figure"></select></label><div class="modal-actions"><button id="design-apply" class="primary">创建实验计划</button></div>`,d=>{const list=()=>{const pl=project().plans.find(p=>p.id===d.querySelector('#design-plan').value);d.querySelector('#design-figure').innerHTML='<option value="">新建 Figure</option>'+pl.figures.map(f=>`<option data-i18n-ignore value="${f.id}">${E(f.title)}</option>`).join('');};list();d.querySelector('#design-plan').onchange=list;d.querySelector('#design-apply').onclick=()=>run(async()=>{const planId=d.querySelector('#design-plan').value,fid=d.querySelector('#design-figure').value,hid=hyp().id,ids=selectedEdges.map(e=>e.id);close();let result;await edit('由假说规划实验',p=>result=M.designPanels(p,planId,hid,ids,fid));await navigate({mode:'figure',planId,figureId:result.id});});});}
  function edgeDescription(h,e){
    if(!e)return '';
    const label=id=>h.nodes.find(n=>n.id===id)?.label||id;
    return [label(e.source)+' → '+label(e.target),e.claim,e.condition].filter(Boolean).join(' · ');
  }
  function linkHypothesis(){const panel=selected()[0];if(!panel)return;modal('关联假说联系',`<p class="muted">同一实验可以检验 H1，同时排除 H2。每条关联独立保留判断。</p>${project().hypotheses.map(h=>`<h3>${U(h.name)}</h3>${h.edges.map(e=>`<button data-add-link="${e.id}" data-hyp="${h.id}">${E(edgeDescription(h,e))}</button>`).join('')}`).join('')}`,d=>d.querySelectorAll('[data-add-link]').forEach(b=>b.onclick=()=>run(async()=>{const hid=b.dataset.hyp,eid=b.dataset.addLink;await edit('关联假说联系',p=>{const h=p.hypotheses.find(h=>h.id===hid),pl=p.plans.find(pl=>pl.id===sel().planId),target=current(p).panels.find(x=>x.id===panel.id);target.links||=[];if(!target.links.some(l=>l.hypothesisId===hid&&l.edgeId===eid))target.links.push({hypothesisId:hid,edgeId:eid,revision:h.revision||0,role:'test',needsReview:false});if(!pl.hypothesisIds.includes(hid))pl.hypothesisIds.push(hid);});close();})));}
  function manualRoute(){const edge=edges()[0];if(!edge)return;ui.routeEditingId=edge.id;renderCanvas();toast('拖动圆点调整拐点；拖动小点平移线段。');}
  function manualRouteCoordinates(){const edge=edges()[0];if(!edge)return;const route=ui.routes[edge.id],points=edge.waypoints||(route.points||[]).slice(1,-1);modal('手动正交路线',`<p class="muted">填写转折点的世界坐标，每行 X, Y。相邻点必须水平或垂直；穿过节点的路线会提示调整。</p><textarea id="route-points" rows="8">${E(points.map(p=>p.x+', '+p.y).join('\n'))}</textarea><div class="modal-actions"><button id="save-route" class="primary">应用路线</button></div>`,d=>d.querySelector('#save-route').onclick=()=>run(async()=>{const values=d.querySelector('#route-points').value.trim();const points=values?values.split('\n').map(line=>{const [x,y,...rest]=line.split(',').map(Number);if(rest.length||!Number.isFinite(x)||!Number.isFinite(y))throw Error('请输入有效的 X, Y 坐标');return {x,y};}):[];await edit('手动路线',p=>current(p).edges.find(e=>e.id===edge.id).waypoints=points);close();}));}
  function movePanel(){const selectedIds=selected().map(p=>p.id);if(!selectedIds.length)return;const choices=plan().figures.filter(f=>f.id!==fig().id);modal('移动到其他 Figure',choices.map(f=>`<button data-move-to="${f.id}">${U(f.title)}</button>`).join('')||'<p class="muted">先在当前方案创建另一张 Figure。</p>',d=>d.querySelectorAll('[data-move-to]').forEach(b=>b.onclick=()=>run(async()=>{const to=b.dataset.moveTo;await edit('跨 Figure 移动',p=>{const pl=p.plans.find(pl=>pl.id===sel().planId),source=current(p),target=pl.figures.find(f=>f.id===to),moving=source.panels.filter(p=>selectedIds.includes(p.id));if((source.evidenceBlocks||[]).some(b=>b.panelIds.some(id=>selectedIds.includes(id))))throw Error('请先在逻辑页编辑或删除引用这些 Panel 的证据块');source.panels=source.panels.filter(p=>!selectedIds.includes(p.id));target.panels.push(...moving);});close();ui.view.selection=[];await navigate({figureId:to});})));}
  async function history(){if(!plan())return;const pl=plan();modal('方案版本',`<div class="actions"><button id="save-version">保存当前版本</button><button id="branch-version">复制为方案分支</button></div>${(pl.history||[]).map((h,i)=>`<div class="empty-card"><strong>${U(h.name)}</strong><p class="muted">${E(h.time||'')}</p><button data-version="${i}">预览为新方案</button></div>`).join('')}`,d=>{d.querySelector('#save-version').onclick=()=>run(async()=>{await edit('保存方案版本',p=>{const pl=p.plans.find(pl=>pl.id===sel().planId),snapshot=M.clone(pl);delete snapshot.history;(pl.history||=[]).push({name:T('版本')+' '+(pl.history.length+1),time:new Date().toISOString(),snapshot});});close();});d.querySelector('#branch-version').onclick=()=>run(async()=>{close();await actions.branch();});d.querySelectorAll('[data-version]').forEach(b=>b.onclick=()=>run(async()=>{const snapshot=pl.history[Number(b.dataset.version)].snapshot;let id;await edit('从历史创建候选方案',p=>{const branch=M.branch(snapshot);id=branch.id;p.plans.push(branch);});close();await navigate({planId:id,figureId:project().plans.find(p=>p.id===id).figures[0]?.id||null});}));});}
  function shareApi(){return window.Workbench?.createShare?window.Workbench:null;}
  async function shareCurrentOnline(){
    return; // Store first release.
    if(!project())return toast('请先选择课题与假说或组图方案');
    const origin={projectId:project().id,selection:JSON.stringify(sel())};
    commitPropertyInput();await session.drain();
    if(project()?.id!==origin.projectId||JSON.stringify(sel())!==origin.selection)throw Error('目标已切换，请重新选择要共享的条目');
    const projection=window.BrevessSharingProjection;
    if(!window.BrevessSharing||!projection)throw Error('共享模块未加载，请重新打开工作台');
    const selectedKind=sel().mode==='hypothesis'?'hypothesis':'figure_plan',row=selectedKind==='hypothesis'?hyp():plan();
    if(!row)throw Error('请先选择一个假说或组图方案');
    const payload=selectedKind==='hypothesis'?projection.hypothesis(project().id,M.clone(row),{id:project().id,name:project().name}):projection.figurePlan(project().id,M.clone(row),{id:project().id,name:project().name});
    if(selectedKind==='figure_plan'){
      const keys=(row.figures||[]).flatMap(figure=>(figure.panels||[]).flatMap(panel=>(panel.links||[]).filter(link=>link.hypothesisId).map(link=>projection.localKey(project().id,'hypothesis',link.hypothesisId))));
      payload.links=await window.BrevessSharingClient.publishedLinks(keys);
    }
    if(project()?.id!==origin.projectId||JSON.stringify(sel())!==origin.selection)throw Error('目标已切换，请重新选择要共享的条目');
    const result=await window.BrevessSharing.open(payload);
    if(result.status==='saved')toast(result.localOnly?'已保持仅个人可见':'共享服务已确认可见性；本地人工内容未改动');
  }
  function shareTypeLabel(type){return type==='hypothesis'?'假说':type==='plan'?'组图方案':'打包所选';}
  function shareSelection(type){
    if(!project())return toast('请先选择课题');
    const api=shareApi();if(!api)return toast('分享模块尚未就绪');
    const hypothesisDefault=type!=='plan'&&project().hypotheses.some(h=>h.id===sel().hypothesisId)?[sel().hypothesisId]:type!=='plan'&&project().hypotheses[0]?[project().hypotheses[0].id]:[];
    const planDefault=type!=='hypothesis'&&project().plans.some(p=>p.id===sel().planId)?[sel().planId]:type!=='hypothesis'&&project().plans[0]?[project().plans[0].id]:[];
    const section=(kind,rows,checked)=>`<section class="share-picker-section"><h3>${kind==='hypothesis'?'假说':'组图方案'}</h3>${rows.length?rows.map(row=>`<label class="share-option"><input type="checkbox" data-share-kind="${kind}" data-share-id="${E(row.id)}" ${checked.includes(row.id)?'checked':''}><span><strong>${U(row.name||row.title)}</strong><small>${kind==='hypothesis'?`${row.nodes?.length||0} 节点 · ${row.edges?.length||0} 联系`:`${row.figures?.length||0} 张 Figure`}</small></span></label>`).join(''):'<p class="muted">当前课题没有可导出的'+(kind==='hypothesis'?'假说':'组图方案')+'。</p>'}</section>`;
    modal('选择导出内容',`<p class="muted">选择要导出的假说与组图方案。文件保留来源引用；需要包含自有图片时，请导出「当前课题」。</p><div class="share-picker">${type!=='plan'?section('hypothesis',project().hypotheses,hypothesisDefault):''}${type!=='hypothesis'?section('plan',project().plans,planDefault):''}</div><div class="modal-actions"><button data-share-cancel>取消</button><button id="share-export-confirm" class="primary" data-action-icon="none">导出文件</button></div>`,d=>{
      d.querySelector('[data-share-cancel]').onclick=()=>d.close();
      d.querySelector('#share-export-confirm').onclick=()=>run(async()=>{
        const checked=[...d.querySelectorAll('input[data-share-kind]:checked')];
        const hypothesisIds=checked.filter(input=>input.dataset.shareKind==='hypothesis').map(input=>input.dataset.shareId);
        const planIds=checked.filter(input=>input.dataset.shareKind==='plan').map(input=>input.dataset.shareId);
        if(!hypothesisIds.length&&!planIds.length)return toast('请至少选择一个假说或方案');
        close();
        const share=await api.createShare(project(),{hypothesisIds,planIds},{appVersion:window.chrome?.runtime?.getManifest?.().version||api.WORKBENCH_SHARE_APP_VERSION});
        download(share,api.shareFileName(share.type));
        toast(`已生成${shareTypeLabel(share.type)}分享文件${share.warnings.length?` · ${share.warnings.length} 条来源提醒`:''}`);
      });
    });
  }
  function showShareImport(share){
    const api=shareApi();if(!api)return toast('分享模块尚未就绪');
    const warnings=share.warnings||[],counts={hypotheses:share.payload.hypotheses.length,plans:share.payload.plans.length,resources:share.payload.resources.length,assets:share.payload.assets.length};
    modal('导入研究分享',`<p><strong>${U(share.project?.name,'未命名课题')}</strong></p><p class="muted">${U(share.project?.question,'没有研究问题')}</p><dl class="detail-data"><dt>类型</dt><dd>${E(shareTypeLabel(share.type))}</dd><dt>导出时间</dt><dd>${E(new Date(share.exportedAt).toLocaleString())}</dd><dt>内容</dt><dd>${counts.hypotheses} 假说 · ${counts.plans} 方案 · ${counts.resources} 来源 · ${counts.assets} 图片引用</dd><dt>版本</dt><dd>${E(share.appVersion)} / schema ${E(share.schemaVersion)}</dd></dl>${warnings.length?`<div class="notice"><strong>来源提醒</strong><ul>${warnings.map(item=>`<li>${E(item.message)}${item.referenceId?` · ${E(item.referenceId)}`:''}</li>`).join('')}</ul></div>`:'<p class="muted">所有引用均已包含来源版本信息。</p>'}<label class="field"><span>导入目标</span><select id="share-import-destination">${project()?'<option value="current">合并到当前课题（保留已有内容）</option>':''}<option value="new">新建课题</option></select></label><p class="muted">导入只追加新实体；重复导入会生成新的 ID。失败不会写入半成品。</p><div class="modal-actions"><button data-share-cancel>取消</button><button id="share-import-confirm" class="primary">确认导入</button></div>`,d=>{
      d.querySelector('[data-share-cancel]').onclick=()=>d.close();
      d.querySelector('#share-import-confirm').onclick=()=>run(async()=>{
        const destination=d.querySelector('#share-import-destination').value;
        close();
        const result=await api.importShare(session,share,{destination});
        if(destination==='new')await session.open(result.projectId);
        ui.scopeKey=null;ui.view.selection=[];await hydrateAssets();
        if(share.type==='plan'&&result.created.planIds[0])await navigate({mode:'figure',planId:result.created.planIds[0],figureId:project().plans.find(p=>p.id===result.created.planIds[0])?.figures[0]?.id||null});
        else if(result.created.hypothesisIds[0])await navigate({mode:'hypothesis',hypothesisId:result.created.hypothesisIds[0],planId:result.created.planIds[0]||sel().planId});
        else render();
        toast(`导入完成${result.warnings.length?` · ${result.warnings.length} 条来源提醒`:''}`);
      });
    });
  }
  let libraryTransferKind=null;
  function libraryTransferModules(){return {envelope:window.BrevessLibraryTransfer,radar:window.BrevessRadar,global:window.BrevessWorkbenchLibrary};}
  function mergeLibraryViewRows(liveRows,importedRows){
    const map=new Map(),index=new Map(),order=[];
    const identityKeys=row=>{const keys=window.BrevessLibraryTransfer?.allIdentityKeys?.(row)||[];if(row?.stableId)keys.push(row.stableId);return [...new Set(keys.filter(Boolean))];};
    const documentKey=doc=>[doc?.workspaceId||'',doc?.workspaceGeneration||'',doc?.documentId||'',doc?.documentHash||'',doc?.fileName||'',doc?.title||''].join('|');
    const mergeDocuments=(left,right)=>{const rows=new Map((left||[]).map(doc=>[documentKey(doc),M.clone(doc)]));for(const doc of right||[]){const key=documentKey(doc);if(!rows.has(key))rows.set(key,{...M.clone(doc),inventoryOnly:true});}return [...rows.values()];};
    const rowKey=(row,fallback)=>{const keys=identityKeys(row),hit=keys.find(key=>index.has(key));return hit?index.get(hit):keys[0]||fallback;};
    for(const row of liveRows||[]){const key=rowKey(row,`live:${order.length}`),copy=M.clone(row);if(copy.sources?.local===true){copy.inventoryOnly=false;copy.imported=false;}if(!map.has(key)){map.set(key,copy);order.push(key);}for(const identity of identityKeys(copy))index.set(identity,key);}
    for(const row of importedRows||[]){const incoming=M.clone(row),key=rowKey(incoming,null);if(!key)continue;if(!map.has(key)){const imported={...incoming,availability:'metadata-only',status:'missing',sources:{local:false,radar:incoming.sources?.radar===true},sourceKind:incoming.sources?.radar===true?'radar':'local',inventoryOnly:true,sourceDocuments:mergeDocuments([],incoming.sourceDocuments)};delete imported.workspaceId;delete imported.paperId;map.set(key,imported);order.push(key);}else{const existing=map.get(key);existing.tags=[...new Set([...(existing.tags||[]),...(incoming.tags||[])])].slice(0,64);existing.sourceDocuments=mergeDocuments(existing.sourceDocuments,incoming.sourceDocuments);existing.radarRead=existing.radarRead===true||incoming.radarRead===true;const local=existing.sources?.local===true;existing.sources={local,radar:existing.sources?.radar===true||incoming.sources?.radar===true};existing.sourceKind=local&&existing.sources.radar?'mixed':existing.sources.radar?'radar':'local';if(!local){existing.availability='metadata-only';existing.status='missing';existing.inventoryOnly=true;}for(const name of ['title','authors','journal','publicationDate','year','abstract','url','pmid','doi','radarId','radarRevision'])if((existing[name]===undefined||existing[name]===null||existing[name]==='')&&incoming[name]!==undefined)existing[name]=incoming[name];}for(const identity of identityKeys(incoming))index.set(identity,key);}return order.map(key=>map.get(key));
  }
  async function allGlobalLibraryEntries(){if(!globalLibraryReader)throw Error('全局文献总库尚未就绪');const rows=[];let pages=1;for(let page=1;page<=pages;page++){const result=await globalLibraryReader.query({page,pageSize:100,query:'',scope:'all',includeRadarRead:true});rows.push(...result.items);pages=result.pageCount;if(pages>1000)throw Error('文献过多，请缩小导出范围');}return rows;}
  let radarTransferServiceInstance=null,globalTransferServiceInstance=null;
  function globalLibraryTransferService(){if(globalTransferServiceInstance)return globalTransferServiceInstance;const api=libraryTransferModules().global;if(!api?.createGlobalLibraryTransferService)throw Error('文献总库分享服务尚未就绪');return globalTransferServiceInstance=api.createGlobalLibraryTransferService({readEntries:allGlobalLibraryEntries,readImportedEntries:async()=>libraryImportStore?await libraryImportStore.readAll():[],commitEntries:async entries=>{if(libraryImportStore)await libraryImportStore.replace(entries);ui.libraryImportedEntries=M.clone(entries);ui.libraryImportedLoaded=true;await loadGlobalLibrary();}});}
  function radarTransferService(){if(radarTransferServiceInstance)return radarTransferServiceInstance;const api=libraryTransferModules().radar;if(!api?.createRadarTransferService||!radarLibraryStore)throw Error('文献雷达分享服务尚未就绪');return radarTransferServiceInstance=api.createRadarTransferService({store:radarLibraryStore});}
  async function buildLibraryTransfer(args={}){const scope=args.scope||'combined',modules=libraryTransferModules(),radarBundle=scope==='global-library'?null:await radarTransferService().export({radarIds:args.radarIds,includeRevisions:args.includeRevisions!==false}),globalBundle=scope==='radar'?null:await globalLibraryTransferService().export();if(scope==='radar')return radarBundle;if(scope==='global-library')return globalBundle;if(!modules.envelope?.combineTransfers)throw Error('组合分享服务尚未就绪');return modules.envelope.combineTransfers(radarBundle,globalBundle);}
  async function importLibraryTransferBundle(bundle,{idempotencyKey}={}){const modules=libraryTransferModules();const validated=modules.envelope.validateEnvelope(bundle);if(validated.kind==='combined'){const parts=modules.envelope.splitCombinedTransfer(validated);modules.radar.validateRadarTransfer(parts.radar);modules.global.validateGlobalTransfer(parts.global);const radarResult=await radarTransferService().import(parts.radar,{idempotencyKey:`${idempotencyKey}-radar`}),globalResult=await globalLibraryTransferService().import(parts.global,{idempotencyKey:`${idempotencyKey}-global`});return {kind:'combined',radar:radarResult,global:globalResult,warnings:[...(radarResult.warnings||[]),...(globalResult.warnings||[])],conflicts:[...(radarResult.conflicts||[]),...(globalResult.conflicts||[])],summary:{radar:radarResult.summary,global:globalResult.summary}};}if(validated.kind==='radar')return radarTransferService().import(validated,{idempotencyKey});if(validated.kind==='global-library')return globalLibraryTransferService().import(validated,{idempotencyKey});throw Error('不支持的 library transfer kind');}
  async function exportLibraryTransfer(kind){const bundle=await buildLibraryTransfer({scope:kind==='global'?'global-library':kind});download(bundle,`BREVESS-${kind}-transfer-${new Date().toISOString().slice(0,10)}.json`);toast(`已导出 ${kind==='radar'?bundle.payload.radars.length+' 个雷达任务':bundle.payload.entries.length+' 条总库记录'}`);}
  function libraryTransferSummary(kind,result){const summary=result.summary||{};const warnings=[...(result.warnings||[]),...(result.conflicts||[]).map(item=>item.type||item)];return `<p>${kind==='radar'?`雷达导入完成：新增 ${summary.created||0}，匹配 ${summary.matched||0}，文献新增 ${summary.articlesAdded||0}，合并 ${summary.articlesMerged||0}。`:`总库导入完成：新增 ${summary.added||0}，合并 ${summary.merged||0}，当前 ${summary.total||0} 条。`}</p>${warnings.length?`<div class="notice"><strong>去重 / 冲突 / 仅元数据提醒</strong><ul>${warnings.map(item=>`<li>${E(typeof item==='string'?item:JSON.stringify(item))}</li>`).join('')}</ul></div>`:'<p class="muted">没有发现冲突；仅元数据条目仍不会冒充本地全文。</p>'}<p class="muted">导入使用 ${E(result.kind||kind)} transfer revision ${E(result.transferRevision||0)}。</p>`;}
  function openLibraryTransferImport(kind){libraryTransferKind=kind;$('library-transfer-input').click();}
  async function previewLibraryTransfer(file,kind){const modules=libraryTransferModules();const text=await file.text();let bundle;try{bundle=JSON.parse(text);}catch{throw Object.assign(Error('分享文件不是有效 JSON'),{code:'LIBRARY_TRANSFER_INVALID'});}if(kind==='radar'){if(!modules.radar?.validateRadarTransfer)throw Error('雷达导入服务尚未就绪');modules.radar.validateRadarTransfer(bundle);}else{if(!modules.global?.validateGlobalTransfer)throw Error('总库导入服务尚未就绪');modules.global.validateGlobalTransfer(bundle);}const count=kind==='radar'?(bundle.payload?.radars||[]).length:(bundle.payload?.entries||[]).length;modal(kind==='radar'?'导入文献雷达':'导入文献总库',`<p>文件包含 <strong>${count}</strong> ${kind==='radar'?'个雷达任务':'条总库记录'}。</p><p class="muted">导入会按 PMID / DOI / 规范化标题去重；既有设置和本地元数据不会被静默覆盖。仅元数据条目不会获得本地全文。</p><div class="modal-actions"><button data-transfer-cancel>取消</button><button id="library-transfer-confirm" class="primary">确认导入</button></div>`,d=>{d.querySelector('[data-transfer-cancel]').onclick=()=>d.close();d.querySelector('#library-transfer-confirm').onclick=()=>run(async()=>{close();const result=kind==='radar'?await radarTransferService().import(bundle,{idempotencyKey:M.uid('transfer')}):await globalLibraryTransferService().import(bundle,{idempotencyKey:M.uid('transfer')});if(kind==='radar'){const frame=$('literature-radar-frame');if(frame)frame.src='../literature-radar/index.html?transfer='+Date.now();}modal('分享导入结果',libraryTransferSummary(kind,result));});});}
  // One file picker routes existing formats; validators and import previews remain authoritative.
  function workbenchImportKind(value){
    if(!value||typeof value!=='object'||Array.isArray(value))return '';
    if(value.bundle?.kind==='brevess-research-workbench-bundle' &&
        Object.keys(value).every(key=>['bundle','revision','changedPaths','approval','auditId'].includes(key)))return 'project';
    if(value.kind==='brevess-research-workbench-bundle'||(!value.kind&&value.version===1&&Array.isArray(value.projects)))return 'project';
    if(value.kind==='brevess-research-share-v1')return 'share';
    if(value.schema==='brevess-library-transfer-v1'&&['radar','global-library'].includes(value.kind))return value.kind==='radar'?'radar':'global';
    if(!value.kind&&Array.isArray(value.entries)&&Array.isArray(value.groups)&&value.schemaVersion)return 'catalog';
    return '';
  }
  async function previewWorkbenchImport(file){
    const serialized=await file.text();let value;
    try{value=JSON.parse(serialized);}catch{throw Error('无法读取此文件，请选择 BREVESS 导出的 JSON 文件。');}
    const kind=workbenchImportKind(value);
    if(kind==='share'){const api=shareApi();if(!api)throw Error('分享模块尚未就绪');return showShareImport(await api.validateShare(value));}
    if(kind==='radar'||kind==='global')return previewLibraryTransfer(file,kind);
    if(kind==='catalog'){
      const preview=catalogActions.previewMetadataImport(serialized),revision=(await catalogActions.read()).revision;
      return modal('恢复标签与资料',`<p>${E(file.name)}</p><p>${preview.summary.papers} 篇人工资料 · ${preview.summary.groups} 个标签组 · ${preview.summary.attachments} 个附件清单</p><p class="notice">此备份将替换现有标签组、人工资料和附件清单。原件、来源文库和课题引用保留。</p><div class="modal-actions"><button data-import-cancel>取消</button><button data-catalog-backup data-action-icon="none">先备份现有资料</button><button data-import-confirm class="primary" data-action-icon="none">确认替换资料</button></div>`,d=>{
        d.querySelector('[data-import-cancel]').onclick=()=>d.close();
        d.querySelector('[data-catalog-backup]').onclick=()=>run(async()=>download(await catalogActions.exportMetadata(),'BREVESS-library-catalog.json'));
        const confirm=d.querySelector('[data-import-confirm]');confirm.onclick=()=>{confirm.disabled=true;run(async()=>{try{await catalogActions.importMetadata({serialized,expectedRevision:revision,mode:'replace'});d.close();await loadGlobalLibrary();toast('标签与资料已恢复');}finally{confirm.disabled=false;}});};
      });
    }
    const incoming=value.bundle?.kind==='brevess-research-workbench-bundle'?value.bundle:value;
    if(kind!=='project'||!Array.isArray(incoming.projects))throw Error('暂不支持此文件。请选择 BREVESS 的课题、研究分享、文献总库或雷达文件。');
    const names=incoming.projects.map(row=>row.project?.name||row.name||'未命名课题');
    return modal('导入课题',`<p>${E(file.name)}</p><p>将新建 ${names.length} 个课题，保留已有课题。</p><ul>${names.map(name=>`<li>${E(name)}</li>`).join('')}</ul><div class="modal-actions"><button data-import-cancel>取消</button><button data-import-confirm class="primary">确认导入</button></div>`,d=>{
      d.querySelector('[data-import-cancel]').onclick=()=>d.close();
      const confirm=d.querySelector('[data-import-confirm]');confirm.onclick=()=>{confirm.disabled=true;run(async()=>{try{await importBundle(value);}finally{confirm.disabled=false;}});};
    });
  }
  function showWorkbenchExport(){
    const owner=project()?.id;
    const choices=[
      ...(owner?[['project','当前课题','包含假说、组图、自有图片和画布视图，可完整恢复。'],['selection','自选假说与组图','下一步选择需要分享的内容；图片只带引用。']]:[]),
      ['global','文献总库','导出文献信息与来源索引，不含全文原件。'],
      ['radar','文献雷达','导出追踪任务、配置及已读记录。'],
      ['catalog','标签与人工资料备份','用于恢复标签组、人工资料和附件清单。'],
      ...(session.state.rows.length?[['all','全部课题备份','备份本机所有课题，包含自有图片与视图。']]:[])
    ];
    const current=ui.library?'global':ui.radar?'radar':owner?'project':'global';
    modal('导出',`<label class="field"><span>导出内容</span><select id="workbench-export-kind">${choices.map(([id,label])=>`<option value="${id}" ${id===current?'selected':''}>${label}</option>`).join('')}</select></label><p id="workbench-export-description" class="muted"></p><div class="modal-actions"><button data-export-cancel>取消</button><button data-export-confirm class="primary" data-action-icon="none">导出文件</button></div>`,d=>{
      const select=d.querySelector('select'),confirm=d.querySelector('[data-export-confirm]');
      const update=()=>{d.querySelector('#workbench-export-description').textContent=choices.find(row=>row[0]===select.value)?.[2]||'';confirm.textContent=select.value==='selection'?'选择内容…':'导出文件';};select.onchange=update;update();
      d.querySelector('[data-export-cancel]').onclick=()=>d.close();
      confirm.onclick=()=>{const kind=select.value;confirm.disabled=true;run(async()=>{try{
        if(['project','selection'].includes(kind)&&project()?.id!==owner)throw Error('当前课题已变化，请重新选择导出内容。');
        commitPropertyInput();await session.drain();session.assertNoProposal();
        if(kind==='selection'){close();return shareSelection('bundle');}
        if(kind==='global'||kind==='radar')await exportLibraryTransfer(kind);
        else if(kind==='catalog')download(await catalogActions.exportMetadata(),'BREVESS-library-catalog.json');
        else if(kind==='project'||kind==='all')download(await S.exportResearchWorkbenchBundle(session.store,{projectIds:kind==='project'?[owner]:undefined}),kind==='all'?'BREVESS-all-projects.json':'BREVESS-workbench.json');
        d.close();toast('文件已导出');
      }finally{confirm.disabled=false;}});};
    });
  }
  async function importBundle(value){if(ui.presentation)throw Object.assign(Error('演示模式只允许平移和缩放'),{code:'WORKBENCH_PRESENTATION_READ_ONLY'});await session.drain();session.assertNoProposal();const result=await session.withContext(()=>S.importResearchWorkbenchBundle(session.store,value));if(ui.presentation)return toast('导入已保存，请在退出演示后重新载入课题列表');await session.reload();const first=result.projects[0];if(first)await session.open(first.id);ui.scopeKey=null;await hydrateAssets();render();modal('导入完成',`<p>已创建 ${result.projects.length} 个新课题，保留原有课题。</p>${result.report.map(r=>`<p>${r.demonstration?'原型 / 演示来源':'正式课题'} · ${r.unavailableSources} 个暂不可用来源</p>`).join('')}`);for(const r of result.projects)sync(r.id);}
  function renderPresentationControls(){
    const controls=$('presentation-controls');controls.hidden=!ui.presentation;if(!ui.presentation)return;
    const figures=plan()?.figures||[],index=figures.findIndex(f=>f.id===fig()?.id),isFigure=sel().mode==='figure';
    controls.innerHTML=(isFigure?button('presentation-prev','‹','class="presentation-arrow presentation-prev" aria-label="上一张 Figure" '+(index<=0?'disabled':'')):'')+
      '<strong data-i18n-ignore>'+E(isFigure?M.figureLabel(plan(),fig()?.id)+' · '+(fig()?.title||''):hyp()?.name||'')+'</strong>'+
      (isFigure?button('presentation-next','›','class="presentation-arrow presentation-next" aria-label="下一张 Figure" '+(index<0||index>=figures.length-1?'disabled':'')):'')+button('exit-presentation','退出演示 · Esc','class="presentation-exit"');
  }
  async function stepPresentation(delta){
    if(!ui.presentation||sel().mode!=='figure'||ui.presentationStepping)return;
    const figures=plan()?.figures||[],index=figures.findIndex(f=>f.id===fig()?.id),next=figures[index+delta];if(!next)return;
    const before=ui.presentationBefore;ui.presentationStepping=true;try{await session.select({...sel(),figureId:next.id});if(!ui.presentation||ui.presentationBefore!==before)return;ui.scopeKey=session.scopeKey(scope());ui.story=false;const r=$('stage').getBoundingClientRect();ui.view=M.fit(objects(),r.width,r.height);render();}finally{ui.presentationStepping=false;}
  }
  function cancelPanelOrder(){ui.panelOrder=null;$('panel-order-controls')?.remove();}
  async function startPanelOrder(){
    commitPropertyInput();ui.dragCancel?.();await session.drain();if(sel().mode!=='figure'||!fig())return;
    const order=M.createPanelOrder(fig().panels);if(!order.ids.length)return toast('此图没有可排序的实验 Panel。');
    ui.story=ui.contentPlan=ui.progress=false;ui.view.selection=[];ui.panelOrder={order,guard:ownerGuard(),figureId:fig().id,planId:plan().id};render();
  }
  async function pickPanelOrder(id){
    const pending=ui.panelOrder;if(!pending)return;try{pending.guard();pending.order.pick(id);renderCanvas();renderPanelOrder();if(!pending.order.complete())return;
      ui.panelOrder=null;await edit('按点击顺序重排 Panel',p=>{pending.guard();const target=p.plans.find(pl=>pl.id===pending.planId)?.figures.find(f=>f.id===pending.figureId);if(!target)throw Error('Panel 所属 Figure 已变化');target.panels=pending.order.apply(target.panels);},{precondition:pending.guard});
      cancelPanelOrder();render();toast('Panel 字母顺序已保存，可撤销。');
    }catch(error){cancelPanelOrder();renderCanvas();throw error;}
  }
  function renderPanelOrder(){
    const pending=ui.panelOrder;document.body.classList.toggle('panel-order-mode',!!pending);let controls=$('panel-order-controls');
    if(!pending){controls?.remove();return;}if(!controls){controls=document.createElement('div');controls.id='panel-order-controls';$('canvas-shell').append(controls);}
    controls.innerHTML='<span>依次点击 Panel · '+pending.order.count()+' / '+pending.order.ids.length+'</span>'+button('panel-order-undo','撤回上一步',pending.order.count()?'':'disabled')+button('panel-order-cancel','取消排序');
    for(const object of $('stage').querySelectorAll('[data-object]')){if(!pending.order.ids.includes(object.dataset.object))continue;
      object.setAttribute('tabindex','0');object.setAttribute('role','button');object.setAttribute('aria-label','排序 Panel '+(pending.order.label(object.dataset.object)||'待选择'));
      object.querySelector('.panel-order-letter')?.remove();const label=pending.order.label(object.dataset.object);if(!label)continue;
      const row=fig().panels.find(p=>p.id===object.dataset.object),r=M.rect(row),text=document.createElementNS('http://www.w3.org/2000/svg','text');
      text.setAttribute('class','panel-order-letter');text.setAttribute('x',r.w/2);text.setAttribute('y',r.h/2);text.setAttribute('text-anchor','middle');text.setAttribute('dominant-baseline','central');text.textContent=label;object.append(text);
    }
  }

  async function enterPresentation(){if(!scope())return toast('先选择假说或 Figure');commitPropertyInput();ui.dragCancel?.();agentCancel?.();await session.drain();await persistViewport();ui.presentationBefore={selection:M.clone(sel()),view:M.clone(ui.view),story:ui.story,tool:ui.tool,agentHidden:$('agent-panel').hidden};ui.presentation=true;ui.story=false;$('agent-panel').hidden=true;$('modal').close();$('presentation-controls').hidden=false;render();try{await $('canvas-shell').requestFullscreen?.();}catch{toast('全屏未启用，已在当前窗口进入演示');}}
  async function exitPresentation(){if(!ui.presentation)return;const before=ui.presentationBefore;ui.presentation=false;ui.presentationBefore=null;ui.dragCancel?.();if(before){await session.select(before.selection);ui.scopeKey=session.scopeKey(scope());ui.view=before.view;ui.story=before.story;ui.tool=before.tool;$('agent-panel').hidden=before.agentHidden;}$('presentation-controls').hidden=true;if(document.fullscreenElement=== $('canvas-shell'))await document.exitFullscreen();render();}
  document.addEventListener('fullscreenchange',()=>{if(ui.presentation&&!document.fullscreenElement)run(exitPresentation);});
  const panelPainter=window.BrevessPainter.install({
    stage:$('stage'),rail:$('tool-rail'),panel:true,notify:toast,
    scope:()=>sel().mode==='figure' && fig() && !ui.presentation && !ui.sharedProject && !ui.radar && !ui.library &&
      !ui.story && !ui.contentPlan && !ui.progress && !ui.panelOrder && !session.state.proposal ?
      JSON.stringify([project().id,sel().planId,fig().id]) : null,
    rows:()=>fig()?.panels||[],selected:()=>selected().map(x=>x.id),
    write:async mutate=>{
      const guard=ownerGuard();
      await edit('格式刷',p=>mutate(current(p).panels),{precondition:guard});
      render();
    }
  });
  async function panelColor(color) {
    if(sel().mode!=='figure'||!fig()||(color && !window.BrevessPainter.validColor(color)))return;
    const ids=new Set(selected().filter(item=>!item.locked).map(item=>item.id));
    if(!ids.size)return toast('已跳过锁定对象');
    const guard=ownerGuard();
    await edit('修改组图颜色',p=>{
      for(const row of current(p).panels)if(ids.has(row.id)){
        if(color)row.color=color;
        else delete row.color;
      }
    },{precondition:guard});
    render();
  }
  $('properties').addEventListener('change',event=>{
    if(event.target.id==='panel-color'){
      const color=event.target.value;
      run(()=>panelColor(color));
    }
  });
  function ownerGuard(){const projectId=project()?.id,revision=session.state.row?.revision,selection=JSON.stringify(sel());return ()=>{if(ui.presentation)throw Object.assign(Error('演示模式只允许平移和缩放'),{code:'WORKBENCH_PRESENTATION_READ_ONLY'});if(project()?.id!==projectId||session.state.row?.revision!==revision||JSON.stringify(sel())!==selection)throw Object.assign(Error('课题、画布或版本已变化，请重新操作'),{code:'WORKBENCH_INTERACTION_CHANGED'});};}
  async function saveImages(files,{pasted=false}={}){if(ui.presentation)return;if(!project())return toast('先创建课题再添加自有素材');const owner={projectId:project().id,selection:JSON.stringify(sel()),items:sel().mode==='figure'?selected().map(p=>M.clone(p)):[],planId:plan()?.id,figureId:fig()?.id};commitPropertyInput();await session.drain();if(project()?.id!==owner.projectId||JSON.stringify(sel())!==owner.selection||pasted&&JSON.stringify(selected().map(p=>p.id))!==JSON.stringify(owner.items.map(p=>p.id)))throw Object.assign(Error('粘贴目标已变化，请重新选择 Panel'),{code:'WORKBENCH_INTERACTION_CHANGED'});const items=owner.items;if(pasted&&(items.length!==1||items[0].kind!=='panel'))return toast('粘贴图片前，请只选择一个实验 Panel');const guard=ownerGuard(),panelId=items.length===1?items[0].id:null,figureId=owner.figureId,planId=owner.planId,assets=[],metas=[];for(const file of files){if(!/^image\/(png|jpeg|webp|svg\+xml)$/.test(file.type))continue;const bytes=new Uint8Array(await file.arrayBuffer()),id=M.uid('asset');if(!bytes.length||bytes.length>32*1024*1024)throw Error('图片为空或超过 32 MB，请选择较小图片');assets.push({id,mimeType:file.type,bytes});metas.push({id,type:'asset',title:file.name||'粘贴图片',mimeType:file.type,sha256:await S.wbSha256(bytes),byteLength:bytes.length,note:'自己的素材'});}guard();if(!assets.length)return;await edit(pasted?'粘贴系统图片':'保存自有素材',p=>{guard();p.assets.push(...metas);const panel=p.plans.find(x=>x.id===planId)?.figures.find(x=>x.id===figureId)?.panels.find(x=>x.id===panelId);if(pasted&&!panel)throw Error('目标 Panel 已移除');if(panel)panel.ownAssetId=metas[0].id;},{assets,precondition:guard});ui.libraryMode='assets';$('library-mode').value='assets';await hydrateAssets();}
  document.addEventListener('paste',event=>{if(ui.sharedProject)return;if(event.target.closest('input,textarea,select,[contenteditable="true"]')||$('modal').open)return;if(ui.presentation){event.preventDefault();return;}const images=M.pastedImages(event.clipboardData);if(images.length){event.preventDefault();run(()=>saveImages(images,{pasted:true}));}else if(ui.clipboard){event.preventDefault();run(paste);}});
  function editTable(owner,operation){return edit('编辑实验分组表',p=>{const target=propertyContext(p,owner).panels.find(x=>x.id===owner.objectId);if(!target)throw Error('表格所属 Panel 已移除');if(operation.action==='create_table')target.groupTable=M.createGroupTable();else if(operation.action==='remove_table')delete target.groupTable;else target.groupTable=M.editGroupTable(target.groupTable,operation);});}
  document.addEventListener('click',event=>{
    const removeMaterial=event.target.closest('[data-remove-material-link]');if(removeMaterial){run(()=>removeMaterialLink(removeMaterial.dataset.removeMaterialLink));return;}
    const removePaper=event.target.closest('[data-remove-edge-paper]');if(removePaper){const id=removePaper.dataset.removeEdgePaper,edgeId=removePaper.dataset.edgeId,guard=ownerGuard();run(async()=>{await edit('移除背景论文引用',p=>{guard();const edge=current(p).edges.find(e=>e.id===edgeId);if(edge)edge.papers=(edge.papers||[]).filter(item=>item!==id);},{precondition:guard});render();});return;}const b=event.target.closest('[data-table-action]'),owner=b&&propertyOwners.get(b);if(!owner||ui.presentation)return;event.preventDefault();run(()=>editTable(owner,{action:b.dataset.tableAction,rowId:b.dataset.rowId,columnId:b.dataset.columnId}));});
  document.addEventListener('change',event=>{const el=event.target,owner=propertyOwners.get(el);if(!owner||ui.presentation)return;let operation;if(el.dataset.tableRowName)operation={action:'row_name',rowId:el.dataset.tableRowName,value:el.value};if(el.dataset.tableColumnName)operation={action:'column_name',columnId:el.dataset.tableColumnName,value:el.value};if(el.dataset.tableCell)operation={action:'cell',rowId:el.dataset.tableCell,columnId:el.dataset.columnId,value:el.value};if(el.dataset.tableVisibility)operation={action:'visibility',[el.dataset.tableVisibility]:el.checked};if(operation)run(()=>editTable(owner,operation));});
  function dataDirectory(){if(!project())return;const p=project(),selection=sel(),figure=selection.mode==='figure'?fig():null,panel=figure&&selected().length===1?selected()[0]:null,targets=[{kind:'project',label:'课题 · '+p.name,target:{kind:'project'}}];if(figure)targets.push({kind:'figure',label:'Figure · '+figure.title,target:{kind:'figure',planId:plan().id,figureId:figure.id}});if(panel)targets.push({kind:'panel',label:'Panel · '+panel.title,target:{kind:'panel',planId:plan().id,figureId:figure.id,panelId:panel.id}});const initial=targets.at(-1).kind;modal('本地数据文件夹','<label class="field"><span>目标层级</span><select id="directory-target">'+targets.map(t=>'<option value="'+t.kind+'" '+(t.kind===initial?'selected':'')+'>'+E(t.label)+'</option>').join('')+'</select></label><p>目录按稳定身份保存，下设原始数据、分析数据、图片。重命名对象会复用原目录；移除对象保留已有文件。</p><div class="actions"><button id="directory-ensure">创建对应文件夹</button><button id="directory-open">打开文件夹</button></div><p id="directory-receipt" role="status"></p><a href="../options.html#page=storage" target="_blank">本地保存目录设置 →</a>',d=>{const use=type=>run(async()=>{const receipt=d.querySelector('#directory-receipt'),target=targets.find(t=>t.kind===d.querySelector('#directory-target').value)?.target;if(!target)throw Error('请选择有效目录层级');try{const result=directoryResult(unpack(await call({type,projectId:p.id,target})),type==='RESEARCH_WORKBENCH_DATA_DIRECTORY_OPEN');receipt.textContent=(result.opened?'已打开：':result.created?'已创建：':'已找到：')+(result.relativePath||result.path||'')+(result.opened===false?' · 系统打开未接通，目录已保留':'');}catch(error){receipt.textContent=(error.code||'目录服务不可用')+' · '+(error.message||'请检查目录权限并重试');throw error;}});d.querySelector('#directory-ensure').onclick=()=>use('RESEARCH_WORKBENCH_DATA_DIRECTORY_ENSURE');d.querySelector('#directory-open').onclick=()=>use('RESEARCH_WORKBENCH_DATA_DIRECTORY_OPEN');});}
  function initSharedProjects(){
    return; // Store first release: no startup requests.
    if(!window.BrevessSharedProjectsUI||!window.BrevessSharingClient)return;
    const reader=window.BrevessSharedProjects.createReader({client:window.BrevessSharingClient});
    sharedProjectsUI=window.BrevessSharedProjectsUI.createUI({document,select:$('project-select'),mount:$('shared-project-view'),reader,toast,
      onOpen:({project:shared})=>{ui.dragCancel?.();agentCancel?.();window.BrevessWorkbenchHost?.revokeWriteScope();ui.writeScope=null;ui.bootstrapScope=null;ui.presentation=false;ui.sharedProject=shared;$('modal')?.close?.();render();},
      onClose:()=>{ui.sharedProject=null;render();}});
    window.chrome?.storage?.onChanged?.addListener?.((changes,area)=>{if(area==='session'&&changes.brevessSharingSessionV1){sharedProjectsUI.invalidate('account-change');run(refreshSharedProjects);}});
    window.addEventListener('beforeunload',()=>sharedProjectsUI?.destroy(),{once:true});
    if(window.chrome?.runtime?.id)run(refreshSharedProjects);
  }
  async function refreshSharedProjects(){
    return; // Store first release.
    const auth=await window.BrevessSharingClient.getSession();
    if(!auth.user){sharedProjectsUI?.invalidate('signed-out');return;}
    await sharedProjectsUI?.refresh();
  }
  function openAgentConnection(){
    return S.showAgentConnectionCenter({document,readmeUrl:'../mcp/README.md',
      status:()=>({module:ui.radar?'文献雷达':ui.library?'文献总库':sel().mode==='figure'?'组图规划':'假说梳理',target:project()?.name||'尚未选择课题',bridge:window.BrevessMcpBridge?.status()||{state:'unpaired'},permission:ui.writeScope&&ui.writeScope.projectId===project()?.id&&ui.writeScope.expiresAt>Date.now()?'当前课题已授权':'只读',capabilities:['读取课题/文献','申请课题写入','文献机制图独立授权']}),
      pair:async config=>(await window.ensureBrevessMcpBridge()).connect(config),
      check:async()=>(await window.ensureBrevessMcpBridge()).probe(),
      reconnect:async()=>{const bridge=await window.ensureBrevessMcpBridge();if(bridge.status().activeRequests.length)throw Error('请等待当前操作完成');return bridge.connect();},
      revoke:async()=>window.BrevessWorkbenchMCP?.revokeWriteScope({})});
  }
  if(window.chrome?.runtime?.onMessage)chrome.runtime.onMessage.addListener((message,sender,respond)=>{
    if(sender?.id!==chrome.runtime.id)return false;
    if(message?.type==='BREVESS_AGENT_CONNECTION_STATUS'){respond({state:window.BrevessMcpBridge?.status().state||'unpaired'});return false;}
    if(message?.type==='BREVESS_OPEN_AGENT_CONNECTION'){openAgentConnection();respond({success:true});return false;}
  });
  const actions={
    'share-online':shareCurrentOnline,
    'mode-radar':()=>{commitPropertyInput();ui.library=false;ui.radar=true;render();},
    'library-edit-classification':async()=>{
      const entry=ui.libraryEntries.find(e=>e.id===ui.librarySelected);if(!entry||entry.removedAt)return;
      const picked=await BrevessClassification.choose({mode:'edit',title:entry.title,aliases:async()=>entry.aliases,
        queueProjects:entry.sourceRecords.map(s=>s.queueProjectId).filter(Boolean),legacyTags:entry.legacyTags,legacyOptions:ui.libraryLegacyTagOptions});
      if(picked?.classification){await BrevessClassification.apply(picked.classification);await loadGlobalLibrary();toast('文献分类已更新');}
    },
    'library-batch-export':exportFilteredLibrary,
    'mode-library':()=>{commitPropertyInput();ui.radar=false;ui.library=true;ui.libraryPage=1;render();loadGlobalLibrary();},
    'refresh-shared-projects':refreshSharedProjects,
    'library-view-search':()=>{ui.libraryQuery=$('library-view-query').value;ui.libraryPage=1;return loadGlobalLibrary();},
    'library-page-prev':()=>{ui.libraryPage=Math.max(1,ui.libraryPage-1);return loadGlobalLibrary();},
    'library-page-next':()=>{ui.libraryPage++;return loadGlobalLibrary();},
    'library-to-material':openLibraryInMaterial,
    'external-agent':openAgentConnection,
    'request-write-scope':()=>run(async()=>{const result=await window.BrevessWorkbenchMCP?.requestWriteScope({projectId:project()?.id,operations:['attach_material','update_material_stance','create_evidence_block','set_edge_relation'],ttlMs:900000,taskId:'workbench-ui'});if(result?.success)toast('write scope 已授权');else toast(result?.error?.message||'未授权');}),
    'clear-write-scope':()=>{ui.writeScope=null;toast('已清除 write scope');close();},
    'content-plan':()=>{commitPropertyInput();ui.contentPlan=true;ui.progress=false;ui.story=false;render();},
    'progress':()=>{commitPropertyInput();ui.progress=true;ui.contentPlan=false;ui.story=false;render();},
    'create-evidence-block':createEvidenceBlock,
    'merge-paper':()=>mergePaper(),
    'merge-library':()=>mergePaper({source:ui.libraryEntries.find(r=>r.id===ui.librarySelected)?.sourceDocuments?.find(d=>d.workspaceId&&!d.inventoryOnly)}),
    'manage-project':()=>project()?manage('project',project().id):toast('请先选择课题'),'new-project':()=>newEntity('project'),'new-hypothesis':()=>newEntity('hypothesis'),'new-plan':()=>newEntity('plan'),'new-figure':()=>plan()?newEntity('figure'):newEntity('plan'),
    'new-supplementary-figure':()=>plan()?newEntity('figure',true):newEntity('plan'),'reorder-panels':startPanelOrder,'panel-order-undo':()=>{ui.panelOrder?.order.undo();renderCanvas();renderPanelOrder();},'panel-order-cancel':()=>{cancelPanelOrder();renderCanvas();},
    'reading-queue':showReadingQueue,
    'layout-hypothesis':async()=>{
      if(!hyp()?.nodes.length)return;
      await edit('整理假说节点',p=>{const h=current(p);h.nodes=M.layout(h.nodes);});
      await actions.fit();
    },
    'new-node':()=>addObject('node'),'new-panel':()=>addObject('panel'),'new-text':()=>addObject('text'),'new-arrow':()=>addObject('arrow'),
    overview:()=>navigate({mode:'overview'}),'mode-hypothesis':()=>navigate({mode:'hypothesis',hypothesisId:sel().hypothesisId||project()?.hypotheses.find(h=>h.id===project().mainHypothesisId)?.id||project()?.hypotheses[0]?.id||null}),'mode-figure':()=>{const pl=plan()||project()?.plans[0];return navigate({mode:'figure',planId:pl?.id||null,figureId:pl?.figures.find(f=>f.id===sel().figureId)?.id||pl?.figures[0]?.id||null});},
    'tool-multi':()=>{ui.tool='multi';renderContext();},
    'plan-tools':()=>togglePane('right'),'plan-help':planHelp,'panel-export':exportPlan,
    'tool-select':()=>{ui.tool='select';renderContext();},'tool-pan':()=>{ui.tool='pan';renderContext();},
    board:async()=>{ui.story=false;ui.contentPlan=false;ui.progress=false;await persistViewport();render();},story:async()=>{ui.story=true;ui.contentPlan=false;ui.progress=false;await persistViewport();render();},
    'zoom-in':()=>zoom(1.2),'zoom-out':()=>zoom(1/1.2),fit:async()=>{if(!scope())return;const r=$('stage').getBoundingClientRect(),selection=ui.view.selection;ui.view={...fitBoard(r),selection};await persistViewport();renderCanvas();},
    undo:async()=>{await session.undo();ui.scopeKey=null;render();},redo:async()=>{await session.redo();ui.scopeKey=null;render();},
    'delete-selection':deleteSelection,copy:copySelection,paste,duplicate:async()=>{copySelection();await paste();},
    'align-left':()=>align('left'),'align-center-x':()=>align('center-x'),'align-right':()=>align('right'),'align-top':()=>align('top'),'align-center-y':()=>align('center-y'),'align-bottom':()=>align('bottom'),'distribute-horizontal':()=>align('horizontal'),'distribute-vertical':()=>align('vertical'),'distribute-horizontal-centers':()=>align('horizontal-centers'),'distribute-vertical-centers':()=>align('vertical-centers'),
    group:()=>{const ids=selected().map(p=>p.id),id=M.uid('group');return edit('组合 Panel',p=>current(p).panels.filter(p=>ids.includes(p.id)).forEach(p=>{p.groupId=id;delete p.group;}));},ungroup:()=>{const ids=selected().map(p=>p.id);return edit('解组 Panel',p=>current(p).panels.filter(p=>ids.includes(p.id)).forEach(p=>{delete p.group;delete p.groupId;}));},
    'fit-node-text':()=>{const node=selected()[0];if(!node||sel().mode!=='hypothesis')return;const text=document.querySelector('[data-object="'+CSS.escape(node.id)+'"] .node-copy'),guard=ownerGuard();if(text){const height=Math.max(82,text.scrollHeight+24);return edit('适应节点文字',p=>{guard();const target=current(p).nodes.find(n=>n.id===node.id);if(target)target.h=height;},{precondition:guard});}},'snap-assist':()=>{ui.snapAssist=!ui.snapAssist;if(!ui.snapAssist){ui.grid=false;ui.snapPreview=null;$('stage').querySelector('.snap-guides')?.remove();}const control=$('contextbar').querySelector('[data-action="snap-assist"]');control?.setAttribute('aria-pressed',String(ui.snapAssist));const gridControl=$('contextbar').querySelector('[data-action="grid"]');if(gridControl)gridControl.textContent=T(ui.grid?'关闭网格吸附':'开启网格吸附');},layout:previewLayout,'auto-panels':async()=>{const {apply}=await figureLayouts();await apply();},grid:()=>{ui.grid=!ui.grid;if(ui.grid)ui.snapAssist=true;renderContext();toast(ui.grid?'网格吸附已开启':'网格吸附已关闭');},
    branch:async()=>{if(!plan())return;let id;await edit('复制方案分支',p=>{const branch=M.branch(p.plans.find(pl=>pl.id===sel().planId));id=branch.id;p.plans.push(branch);});await navigate({planId:id,figureId:project().plans.find(p=>p.id===id).figures[0]?.id||null});},history,
    'manage-figure':()=>manage('figure',fig().id,plan().id),recycle,design,'link-hypothesis':linkHypothesis,'manual-route':manualRoute,'auto-route':()=>{ui.routeEditingId=null;const id=edges()[0]?.id;if(id)return edit('恢复自动路线',p=>{const e=current(p).edges.find(e=>e.id===id);delete e.waypoints;delete e.route;});},'move-panel':movePanel,
    'plan-assets':()=>{
      ui.libraryMode=ui.libraryMode==='assets'?'library':'assets';
      $('library-mode').value=ui.libraryMode;ui.query='';$('library-search').value='';
      renderResources();
      if(ui.libraryCollapsed)return togglePane('library');
    },upload:()=>$('image-input').click(),'remove-image':()=>{const id=selected()[0]?.id;if(id)return edit('移除图片引用',p=>current(p).panels.find(x=>x.id===id).ownAssetId=null);},
    'export-dialog':showWorkbenchExport,
    import:()=>$('import-input').click(),export:async()=>download(await S.exportResearchWorkbenchBundle(session.store,{projectIds:project()?[project().id]:undefined}),'BREVESS-workbench.json'),demo:async()=>{const response=await fetch(S.getInterfaceLanguage?.()==='en'?'demo-en.json':'demo.json');if(!response.ok)throw Error('演示数据未能读取');await importBundle(await response.json());},
    'share-export-hypothesis':()=>shareSelection('hypothesis'),'share-export-plan':()=>shareSelection('plan'),'share-export-bundle':()=>shareSelection('bundle'),'import-share':()=>$('share-import-input').click(),
    'library-radar-export':()=>exportLibraryTransfer('radar'),'library-radar-import':()=>openLibraryTransferImport('radar'),'library-global-export':()=>exportLibraryTransfer('global'),'library-global-import':()=>openLibraryTransferImport('global'),
    search:()=>{ui.query=$('library-search').value;ui.page=1;return ui.libraryMode==='library'?loadLibrary():renderResources();},'library-prev':()=>{ui.page=Math.max(1,ui.page-1);return loadLibrary();},'library-next':()=>{ui.page++;return loadLibrary();},
    'switch-project':()=>{
      // Let the document's outside-click handler finish before opening the folder menu.
      requestAnimationFrame(()=>{
        const select=$('project-select');
        select.closest('details').open=true;
        select.focus({preventScroll:true});
      });
    },
    'quick-directory':()=>{
      const p=project();
      if(!p)return toast('请先选择课题');
      const entries=[
        ...p.hypotheses.map(h=>[h.name, {mode:'hypothesis',hypothesisId:h.id},h.nodes.length+' 节点 · '+h.edges.length+' 联系']),
        ...p.plans.map(pl=>[pl.name,{mode:'figure',planId:pl.id,figureId:lastFigure(pl)},pl.figures.length+' 张组图'])
      ];
      modal('课题目录 · '+p.name,entries.map(([name,selection,detail],i)=>
        `<button class="quick-target" data-quick="${i}">${U(name)} <small>${E(detail)}</small></button>`).join('')||'<p>暂无假说或组图方案</p>',d=>{
        for(const button of d.querySelectorAll('[data-quick]'))button.onclick=()=>{
          close();if(project()?.id!==p.id)return;
          run(()=>navigate(entries[Number(button.dataset.quick)][1]));
        };
      });
    },
    'reset-panel-color':()=>panelColor(null),
    'collapse-left':()=>togglePane('left'),'collapse-right':()=>togglePane('right'),
    'collapse-library':()=>togglePane('library'),'collapse-inspector':()=>togglePane('inspector'),
    'export-proposal':()=>download(proposalBackup(),'BREVESS-unsaved-proposal.json'),'fork-proposal':async()=>{await session.forkProposal();ui.scopeKey=null;render();},reload:async()=>{if(session.state.proposal)download(proposalBackup(),'BREVESS-before-reload-proposal.json');await session.reload();ui.scopeKey=null;ui.paneProjectId=undefined;render();},
    sync:async()=>{const info=unpack(await call({type:'RESEARCH_WORKBENCH_DIRECTORY_STATUS'})),state=project()?await session.store.getSyncStatus(project().id):null;modal('保存状态',`<p>工作区修订　${session.state.row?'r'+session.state.row.revision:'暂无课题'}</p><p>浏览器本机　${state?.localSaved?'已保存 r'+state.revision:'未确认'} · ${E(state?.localSavedAt?new Date(state.localSavedAt).toLocaleString():'时间未记录')}</p><p>文件夹　${E(({synced:'已同步',failed:'同步失败',pendingDir:'待同步'})[state?.state]||'未确认')} · ${state?.syncedRevision?'上次成功 r'+state.syncedRevision:'无成功记录'} ${E(state?.syncedAt?new Date(state.syncedAt).toLocaleString():'')}</p><p>目录权限：${info.granted?'已授权':'待在设置页授权'}</p><div class="notice">独立的视图状态保存在本机，并随完整 JSON 导出。仅从目录恢复时，不能保证恢复缩放、平移和选择。</div><div class="actions"><a href="../options.html#page=storage" target="_blank">前往存储设置 →</a><button id="retry-sync">重试同步</button></div>`,d=>d.querySelector('#retry-sync').onclick=()=>run(async()=>{if(project())await sync(project().id);close();}));},
    presentation:enterPresentation,'presentation-prev':()=>stepPresentation(-1),'presentation-next':()=>stepPresentation(1),'exit-presentation':exitPresentation,'data-directory':dataDirectory,agent:()=>chrome.runtime.sendMessage({type:'R20_OPEN_WORKBENCH_AGENT',tabId:workbenchOwnerTab?.id,windowId:workbenchOwnerTab?.windowId}).then(r=>{if(!r?.success)toast('Agent 侧栏未能打开，请通过插件图标重试。');}),
    help:()=>modal('课题工作台操作',`<p>顶部切换文献雷达、文献总库、假说梳理与组图规划。左侧管理课题结构，右侧浏览文献并编辑所选对象。</p><ul><li>拖动对象可移动。双指滑动平移，捏合缩放。在空白处按住拖动框选，按 Shift 可追加。也可按住空格拖动画布，中键平移，滚轮缩放。</li><li>假说节点四面有连接点，拖到另一节点或连接点创建联系；拖动所选联系端点可以重新连接。</li><li>将论文拖为背景卡片；将证据块或 Panel 拖到联系，记录证据分类与条件。</li><li>组图对象可移到任意方向，包括负坐标。所选对象的对齐、分布、组合在右侧属性区。</li><li>长按左侧 Figure 或故事卡片调整顺序；主图和补图分别编号。自动排版先预览，再应用。</li><li>自己的结果图片与参考分别保存。删除方案或 Figure 后，可撤销或在回收站恢复。</li><li>Ctrl+Z 撤销，Ctrl+Shift+Z / Ctrl+Y 重做，Ctrl+C / Ctrl+V 复制粘贴所选对象。</li></ul><p class="muted">Agent 辅助支持本地 Codex 和 DeepSeek Harness。删除论文数据需明确批准。来源是否可用和原文实际定位粒度，以读取回执为准。</p>`)
  };
  async function zoom(factor,point){if(!scope())return;const r=$('stage').getBoundingClientRect();ui.view=M.zoomAt(ui.view,point||{x:r.width/2,y:r.height/2},factor);renderCanvas();await persistViewport();}
  async function placeReference(item,hit,guard){
    guard();
    if(sel().mode!=='figure' || !fig())return toast('请先选择要放入的 Figure');
    if(!item || item.type!=='panel' || !item.panelId || item.sourceMismatch)return toast('请选择可用的单个 Panel');
    if(hit.object && !fig().panels.some(p=>p.id===hit.object && (!p.kind||p.kind==='panel')))return toast('请放到空白处或已有的 Panel 上');
    const parent=picker?.rows.get(item.parentResourceId)||resource(item.parentResourceId);
    let row=item;
    if(row.planPanelId){
      const origin=project().plans.find(p=>p.id===row.planId)?.figures.find(f=>f.id===row.figureId)?.panels.find(p=>p.id===row.planPanelId);
      if(!origin || origin.id===hit.object)return toast('请选择其他来源 Panel');
      const own=resource(origin.ownAssetId);
      const prior=origin.references?.map(ref=>resource(ref.resourceId||ref)).find(panelReferenceImage);
      if(own?.type==='asset')row={...row,planAssetId:own.id};
      else if(prior)row={...row,webPanelPreview:{resourceId:row.id,figureId:row.figureId,panelId:row.panelId,image:panelReferenceImage(prior)}};
    }else if(row.source){
      const saved=project().resources?.find(r=>r.id===row.id && panelReferenceImage(r));
      if(saved)row={...row,...(saved.pdfPanelPreview?{pdfPanelPreview:saved.pdfPanelPreview}:{webPanelPreview:saved.webPanelPreview})};
      if(!panelReferenceImage(row)){
        const timer=setTimeout(()=>toast('正在读取本地 Panel…'),450);
        try{
          if(row.pdfPanelHash)row=await withPdfPanelPreview(row);
          else{
            const preview=await S.localPanelReference(row,parent,adapter);
            if(preview)row={...row,webPanelPreview:preview};
          }
        }catch{/* Missing local artwork still permits a text-only reference. */}
        finally{clearTimeout(timer);}
      }
      guard();
      await adapter.validateReference(row.source);
    }
    guard();
    await dropResource(row,hit.object,null,hit.point,guard);
  }
  async function dropResource(r,targetId,edgeId,point,guard=()=>{}){
    guard();
    if(!scope())return toast('先选择假说或 Figure');
    if(sel().mode==='figure'){
      const asset=r.type==='asset';
      if(!asset && (r.type!=='panel'||!r.panelId||r.sourceMismatch))return toast('组图规划只能放入单个 Panel');
      if(asset&&!project().assets.some(a=>a.id===r.id))return toast('素材不属于当前课题');
      const purpose=panelPurpose(r);
      let target;
      await edit(asset?'放入自己的图片':'添加 Panel 参考',p=>{
        const f=current(p);
        let panel=f.panels.find(p=>p.id===targetId);
        const created=!panel;
        if(created){
          panel=M.panel(purpose||r.title||r.locator,point);
          f.panels.push(panel);
        }
        if(asset)panel.ownAssetId=r.id;
        else{
          if(!created && !panel.ownAssetId && !panelReferenceImage(r) && purpose && (!panel.title || panel.title===T('新 Panel')))panel.title=purpose;
          if(created && r.planAssetId)panel.ownAssetId=r.planAssetId;
          captureResource(p,r);
          panel.references||=[];
          if(!panel.references.some(ref=>(ref.resourceId||ref)===r.id))panel.references.push({
            resourceId:r.id,borrow:'实验设计',note:created?T('借鉴文献 Panel 规划后续实验，尚未执行。'):'',
            sourceSnapshot:r.source?M.clone(r.source):null
          });
        }
        target=panel;
      },{precondition:guard});
      ui.view.selection=[target.id];
      await persistViewport();
      render();
      return;
    }
    if(r.type==='asset')return toast('自有图片可拖入组图画布');if(r.type==='fragment'&&(r.nodes||r.data?.nodes)?.length)return fragmentPreview(r,point);await edit('引用文献来源',p=>{captureResource(p,r);const h=current(p),edge=h.edges.find(e=>e.id===edgeId);if(edge){if(r.type==='paper'){edge.papers||=[];if(!edge.papers.includes(r.id))edge.papers.push(r.id);}else{edge.bindings||=[];edge.bindings.push({id:M.uid('binding'),resourceId:r.id,types:[],judgement:'',contrary:false,review:true,sourceSnapshot:r.source?M.clone(r.source):null});}}else{h.nodes.push({id:M.uid('node'),label:r.title,kind:'paper',resourceId:r.id,x:point.x,y:point.y,w:220,h:96});}},{precondition:guard});}
  function fragmentPreview(r,point){const data=r.nodes?r:r.data,duplicates=data.nodes.filter(n=>hyp().nodes.some(x=>x.kind!=='paper'&&x.label===n.label));modal('导入文献片段',`<p>${data.nodes.length} 个节点，${data.edges?.length||0} 条联系。来源与条件保留为待复核。</p>${duplicates.length?`<p class="notice">发现同名节点：${U(duplicates.map(n=>n.label).join('、'))}。请选择复用当前节点或创建独立节点。</p>`:'<p class="muted">未发现同名节点，将创建新节点。</p>'}<div class="modal-actions">${duplicates.length?'<button id="reuse-fragment">复用同名节点</button>':''}<button id="new-fragment" class="primary">创建独立节点</button></div>`,d=>{const apply=async reuse=>{close();await edit('导入机制片段',p=>{captureResource(p,r);const h=current(p),map=new Map(),b=M.bounds(data.nodes);for(const n of data.nodes){const existing=reuse?h.nodes.find(x=>x.kind!=='paper'&&x.label===n.label):null;if(existing)map.set(n.id,existing.id);else{const id=M.uid('node');map.set(n.id,id);h.nodes.push({id,label:n.label||'节点',kind:'bio',x:point.x+M.finite(n.x)-b.x,y:point.y+M.finite(n.y)-b.y,w:190,h:82,sourceResourceId:r.id});}}for(const e of data.edges||[]){const source=map.get(e.source||e.from),target=map.get(e.target||e.to);if(!source||!target)continue;const bindings=(e.bindings||e.evidence||[]).map(b=>{const sourceRow=ui.resources.find(row=>row.type==='block'&&row.figureId===b.figureId&&row.blockId===b.blockId)||resource(b.resourceId)||r;captureResource(p,sourceRow);return {id:M.uid('binding'),resourceId:sourceRow.id,types:(b.types||[]).map(type=>type==='related'?'correlation':type),judgement:b.judgement||'',contrary:!!b.contrary,review:true,sourceSnapshot:M.clone(b)};});h.edges.push({id:M.uid('edge'),source,target,claim:e.claim||e.label||'待检验联系',condition:e.condition||JSON.stringify(e.context||{}),status:'pending',bindings,sourceResourceId:r.id});}});};d.querySelector('#reuse-fragment')?.addEventListener('click',()=>run(()=>apply(true)));d.querySelector('#new-fragment').onclick=()=>run(()=>apply(false));});}
  async function dragSource(card){if(card.dataset.materialPayload){try{return JSON.parse(card.dataset.materialPayload)}catch{}}const id=card.dataset.resource;if(!id.startsWith('library-paper:'))return withPdfPanelPreview(resource(id));const [,ai,di]=id.split(':'),article=ui.articles[Number(ai)],doc=article?.sourceDocuments?.[Number(di)];if(!doc)throw Error('论文来源列表已变化，请重新拖动');const source=adapter.selectSourceDocument(article,doc.workspaceId),snapshot=await adapter.readWorkspace(source),projection=adapter.projectResources(snapshot,S),rows=M.versionedResources([...projection.resources,...projection.historicalResources],article.title),paper=rows.find(r=>r.type==='paper'&&!r.sourceMismatch);if(!paper)throw Error('未取得可用的论文版本');const keys=new Set(rows.map(r=>r.id));ui.resources=[...ui.resources.filter(r=>!keys.has(r.id)),...rows];for(const r of rows)if(r.type!=='paper')r.paperId=paper.id;return paper;}
  function resourceTarget(clientX,clientY){if(ui.story||ui.contentPlan||ui.progress||!$('canvas'))return null;const stage=$('stage'),bounds=stage.getBoundingClientRect(),element=document.elementFromPoint(clientX,clientY);if(clientX<bounds.left||clientX>bounds.right||clientY<bounds.top||clientY>bounds.bottom||!stage.contains(element))return null;const point=S.canvasWorldPoint({x:clientX,y:clientY},bounds,ui.view),object=element.closest('[data-object]')?.dataset.object;if(object)return {point,object};if(sel().mode!=='hypothesis')return {point};const explicitId=element.closest('[data-edge-label]')?.dataset.edgeLabel,hit=S.canvasRouteTarget(Object.entries(ui.routes||{}).map(([id,r])=>({...r,id})),point,ui.view.zoom,{explicitId});return {point,edge:hit.id,ambiguous:hit.ambiguous};}
  function materialStanceDialog(r,current={}){
    return new Promise(resolve=>{
      let settled=false;const finish=value=>{if(settled)return;settled=true;resolve(value);};
      modal('素材如何使用？',`<p class="muted">${U(r.title,'素材')} · ${r.sourceKind==='plan'?'组图自有证据':'全局文献总库'}</p><div class="material-stance-choices"><label><input type="radio" name="material-stance" value="support" ${current.stance==='support'?'checked':''}> <span class="support">支持</span><small>浅蓝</small></label><label><input type="radio" name="material-stance" value="oppose" ${current.stance==='oppose'?'checked':''}> <span class="oppose">反对</span><small>浅红</small></label><label><input type="radio" name="material-stance" value="neutral" ${!current.stance||current.stance==='neutral'?'checked':''}> <span>待判断</span><small>灰色</small></label></div><label class="field"><span>支持 / 反对的具体点</span><textarea id="material-note" rows="3" placeholder="记录这条素材支持或反对的具体点">${E(current.note||'')}</textarea></label><div class="modal-actions"><button data-material-cancel>取消</button><button data-material-save class="primary">附加到对象</button></div>`,d=>{
        d.querySelector('[data-material-cancel]').onclick=()=>{finish({cancelled:true});d.close();};
        d.querySelector('[data-material-save]').onclick=()=>{const stance=d.querySelector('input[name="material-stance"]:checked')?.value||'neutral',note=d.querySelector('#material-note').value.trim();finish({stance,note});d.close();};
        d.addEventListener('close',()=>finish({cancelled:true}),{once:true});
      });
    });
  }
  async function dropMaterialLink(r,hit,guard={},choice=null){
    const targetType=hit.object?'node':hit.edge?'edge':null,targetId=hit.object||hit.edge;
    if(!targetType)return toast('请拖到具体节点或联系线上');
    const materialType=r.type==='block'?'evidence-block':r.type;
    if(!['paper','figure','panel','evidence-block'].includes(materialType))return toast('这个来源不能附加到假说链');
    const stance=choice||await materialStanceDialog(r);
    if(stance.cancelled)return;
    await edit('附加素材拼图',p=>{
      guard?.();
      const hypothesis=p.hypotheses.find(h=>h.id===sel().hypothesisId);if(!hypothesis)throw Error('当前假说已移除');
      if(r.source)captureResource(p,r);
      p.materialLinks||=[];
      if(p.materialLinks.some(link=>link.hypothesisId===hypothesis.id&&link.targetType===targetType&&link.targetId===targetId&&link.sourceKind===(r.sourceKind||'library')&&link.resourceId===r.id))return;
      p.materialLinks.push(M.materialLink({targetType,hypothesisId:hypothesis.id,targetId,materialType,sourceKind:r.sourceKind||'library',resourceId:r.id,sourceSnapshot:r.source||null,stance:stance.stance,note:stance.note}));
    },{precondition:guard});
    render();toast(`已附加「${r.title||'素材'}」到${targetType==='node'?'节点':'联系'} · ${stance.stance==='support'?'支持':stance.stance==='oppose'?'反对':'待判断'}`);
  }
  function revealInspector(){
    if(ui.inspectorCollapsed){ui.inspectorCollapsed=false;renderPaneState();if(project())run(()=>savePanePatch({inspectorCollapsed:false}));}
  }
  async function previewMaterial(linkId){
    const link=project()?.materialLinks?.find(item=>item.id===linkId);if(!link)return;
    revealInspector();ui.view.selection=[link.targetId];renderCanvas();renderProperties();
    let item=resource(link.resourceId),panels=[];
    if(link.sourceKind==='plan')for(const pl of project()?.plans||[])for(const f of pl.figures||[]){
      const found=f.panels.find(p=>p.id===link.resourceId)||(f.evidenceBlocks||[]).find(b=>b.id===link.resourceId);
      if(found){item=found;panels=f.panels.filter(p=>(found.panelIds||[]).includes(p.id));}
    }
    const sourceInfo=materialSourceInfo(link),ownerId=project()?.id;
    const pdfReference=await withPdfPanelPreview(item),crop=panelReferenceImage(pdfReference);
    if(!crop&&!imageFor(item)&&!imageFor(sourceInfo.parent))await loadSourceImages(null,[sourceInfo.parent,item].filter(Boolean));
    if(project()?.id!==ownerId||!project()?.materialLinks?.some(row=>row.id===linkId))return;
    const image=crop||imageFor(item)||imageFor(sourceInfo.parent),data=item?.data||{};
    const overview=sourceInfo.parent?.data?.overview||data.overview;
    const boundary=(Array.isArray(overview)?overview.map(row=>row?.key==='claimBoundary'?(row.value?.value||row.value):(row?.claimBoundary?.value||row?.claimBoundary)).filter(value=>typeof value==='string'&&value).join('\n'):overview?.claimBoundary?.value||overview?.claimBoundary)||'';
    const fields=[['观察结果',data.directObservation?.value||data.directObservation],['推断',data.localInference?.value||data.localInference],['适用边界',boundary],['内容',item?.detail||item?.summary||item?.text],['研究问题',item?.purpose],['实验与比较组',item?.experiment],['关键读出',item?.readout],['已有实验结果',item?.result]];
    modal(materialLinkTitle(link),`<p class="material-source-paper">${U(sourceInfo.paper,link.sourceKind==='plan'?'当前课题 · 组图规划':'未记录论文标题')}</p><p class="material-link-stance">${link.stance==='support'?'支持':link.stance==='oppose'?'反对':'待判断'}</p><p>${U(link.note,'尚未填写判断依据')}</p>${image?`<img class="material-preview-image" src="${E(image)}" alt="${E(materialLinkTitle(link))}"><p class="muted">${crop?'Panel 裁图'+(pdfReference.pdfPanelPreview?' · PDF 第 '+E(pdfReference.pdfPanelPreview.page)+' 页':''):link.materialType==='panel'?'Figure 全图 · 请核对 '+E(sourceInfo.short):'已保存原图'}</p>`:'<p class="material-image-unavailable">尚无可用的本地图像。文字证据与引用已保留。</p>'}${fields.filter(([,v])=>typeof v==='string'&&v).map(([label,value])=>`<h4>${label}</h4><p class="material-preview-text">${U(value)}</p>`).join('')}${panels.map(p=>`<h4>${U(p.title)}</h4><p>${U(p.result||p.purpose,'')}</p>`).join('')}${!item?'<p class="notice">来源暂不可用，已保留引用身份与用途</p>':''}<div class="modal-actions">${item?.source?`<button data-locate="${E(item.id)}">打开原文</button>`:''}<button data-edit-material-link="${E(link.id)}">修改判断 / 备注</button></div>`);
  }
  function materialInspector(type,id){
    const links=materialLinksFor(type,id);if(!links.length)return '<p class="muted">暂无素材拼图；从右侧材料库拖入论文、Figure、Panel 或组图证据块。</p>';
    return links.map(link=>`<div class="ref material-link ${link.stance==='support'?'stance-support':link.stance==='oppose'?'stance-oppose':'stance-neutral'}"><div>${r20InlineMarker(link)}<span class="material-link-stance">${link.stance==='support'?'支持':link.stance==='oppose'?'反对':'待判断'}</span><strong>${E(materialLinkTitle(link))}</strong></div><p>${U(link.note,'点击补充支持/反对的具体点')}</p><small>${link.sourceKind==='plan'?'组图自有':'全局总库'} · ${E(link.materialType)}</small><button data-material-preview="${E(link.id)}">查看素材</button><button data-edit-material-link="${E(link.id)}">修改判断 / 备注</button><button data-remove-material-link="${E(link.id)}" title="保留材料库原件">移除附加项</button></div>`).join('');
  }
  async function removeMaterialLink(linkId){
    const guard=ownerGuard();guard();
    await edit('移除附加素材',p=>{guard();p.materialLinks=(p.materialLinks||[]).filter(link=>link.id!==linkId);},{precondition:guard});render();
  }
  async function editMaterialLink(linkId){
    const link=project()?.materialLinks?.find(item=>item.id===linkId);if(!link)return;
    const choice=await materialStanceDialog({title:materialLinkTitle(link),sourceKind:link.sourceKind},link);
    if(choice.cancelled)return;
    await edit('修改素材判断',p=>{const target=p.materialLinks?.find(item=>item.id===linkId);if(!target)throw Error('素材引用已移除');target.stance=choice.stance;target.note=choice.note;target.updatedAt=new Date().toISOString();});
    render();
  }
  async function editEdgeKind(edgeId,kind){
    if(!['main','branch','feedback'].includes(kind))return;
    await edit('设置联系类型',p=>{const edge=p.hypotheses.find(h=>h.id===sel().hypothesisId)?.edges.find(item=>item.id===edgeId);if(!edge)throw Error('联系已移除');edge.kind=kind;});
    render();
  }
  function createEvidenceBlock(blockId){
    if(sel().mode!=='figure'||!fig())return toast('请先打开一个 Figure');
    const owner={...sel()},figure=fig(),block=typeof blockId==='string'?(figure.evidenceBlocks||[]).find(b=>b.id===blockId):null;
    const initial=block?M.clone(block):null;
    const panels=figure.panels.filter(p=>!p.kind||p.kind==='panel'),ids=new Set(block?.panelIds||ui.view.selection);
    modal(block?'编辑证据块':'新建证据块',`<p>${U(figure.title)}</p><div class="evidence-editor-grid"><section><h3>选择 Panel</h3><p class="muted">勾选共同回答一个问题的 Panel。</p><div class="evidence-panel-picker">${panels.map(p=>`<label><input type="checkbox" data-evidence-panel="${E(p.id)}" ${ids.has(p.id)?'checked':''}><span><strong>${M.panelLetter(figure.panels.filter(row=>!row.kind||row.kind==='panel').indexOf(p))} · ${U(p.title)}</strong><small>${E(T(M.panelStatus(p).label))}</small><span>${U(p.purpose,'')}</span></span></label>`).join('')||'<p>此 Figure 还没有实验 Panel，请先在画板添加。</p>'}</div></section>
      <section>${[['title','标题'],['method','方法与对照'],['observation','观察结果'],['conclusion','结论']].map(([key,label])=>`<label class="field"><span>${label}</span>${key==='title'?`<input id="evidence-${key}" maxlength="500" value="${E(block?.title||'')}" placeholder="这些 Panel 共同回答什么问题？">`:`<textarea id="evidence-${key}" rows="3" maxlength="4000">${E(block?.[key]??(key==='conclusion'?block?.summary||'':''))}</textarea>`}</label>`).join('')}<p class="muted">包含未完成 Panel 时保存为草稿；不会自动把计划当作实验结果。</p></section></div>
      <p id="evidence-error" role="alert"></p><div class="modal-actions"><button data-evidence-cancel>取消</button><button id="save-evidence-block" class="primary" ${panels.length?'':'disabled'}>保存证据块</button></div>`,d=>{
      d.querySelector('[data-evidence-cancel]').onclick=close;
      d.querySelector('#save-evidence-block').onclick=async()=>{
        const save=d.querySelector('#save-evidence-block');if(save.disabled)return;save.disabled=true;
        const panelIds=[...d.querySelectorAll('[data-evidence-panel]:checked')].map(el=>el.dataset.evidencePanel);
        const values=Object.fromEntries(['title','method','observation','conclusion'].map(key=>[key,d.querySelector('#evidence-'+key).value.trim()]));
        try{
          if(!values.title||!panelIds.length)throw Error('请填写标题，并至少选择一个 Panel');
          await edit(block?'编辑证据块':'建立证据块',p=>{
            const f=propertyContext(p,owner);f.evidenceBlocks||=[];
            if(panelIds.some(id=>!f.panels.some(p=>p.id===id&&(!p.kind||p.kind==='panel'))))throw Error('所选 Panel 已变化，请重新打开编辑器');
            const old=block?f.evidenceBlocks.find(b=>b.id===block.id):null;
            if(block&&JSON.stringify(old)!==JSON.stringify(initial))throw Error('证据块已被修改，请取消后重新打开，避免覆盖');
            const data={...values,summary:values.conclusion,panelIds,status:panelIds.every(id=>f.panels.find(p=>p.id===id).status==='complete')?'complete':'draft',updatedAt:new Date().toISOString()};
            if(old)Object.assign(old,data);else f.evidenceBlocks.push({...M.evidenceBlock(data),...data});
          });
          close();ui.contentPlan=true;ui.progress=false;render();
        }catch(error){d.querySelector('#evidence-error').textContent=error.message||'保存失败，输入已保留';}
        finally{save.disabled=false;}
      };
    });
  }
  async function deleteEvidenceBlock(id){
    const owner={...sel()},block=fig()?.evidenceBlocks?.find(b=>b.id===id);if(!block)return;
    if(!confirm(T('删除这个证据块？Panel 和实验内容会保留，可撤销。')))return;
    await edit('删除证据块',p=>{
      if((p.materialLinks||[]).some(link=>link.sourceKind==='plan'&&link.resourceId===id))throw Error('此证据块已附加到假说，请先移除对应素材关联');
      const f=propertyContext(p,owner);f.evidenceBlocks=f.evidenceBlocks.filter(b=>b.id!==id);
    });render();
  }

  function decorateMaterialInspector(){
    const host=$('properties');if(!host||ui.library||sel().mode!=='hypothesis')return;
    const one=selected()[0],edge=edges()[0];
    if(one){const section=document.createElement('div');section.innerHTML=`<h4 class="section-title">素材拼图</h4>${materialInspector('node',one.id)}`;host.append(section);}
    else if(edge){const section=document.createElement('div');section.className='relation-inspector';section.innerHTML=`<h4 class="section-title">关系结构</h4><label class="field"><span>联系类型</span><select data-edge-kind="${E(edge.id)}"><option value="main" ${(!edge.kind||edge.kind==='main')?'selected':''}>主线 · 实线</option><option value="branch" ${edge.kind==='branch'?'selected':''}>条件分支 · 琥珀虚线</option><option value="feedback" ${edge.kind==='feedback'?'selected':''}>反馈回路 · 红色回环</option></select></label><p class="muted">分支：从一个节点分出另一条条件路径。反馈：把下游节点连回上游节点，箭头方向显示作用方向。</p><h4 class="section-title">素材拼图</h4>${materialInspector('edge',edge.id)}`;host.append(section);}
  }
  function bindBendDrag(event,handle){
    if(ui.presentation||ui.sharedProject||session.state.busy||event.button!==0)return;
    const edgeId=handle.dataset.edgeId,route=ui.routes?.[edgeId],edge=hyp()?.edges.find(e=>e.id===edgeId);if(!edge||!route||route.blocked)return;
    event.preventDefault();event.stopPropagation();const guard=ownerGuard(),bounds=$('stage').getBoundingClientRect(),view={...ui.view},kind=handle.hasAttribute('data-bend')?'bend':'segment',index=Number(handle.dataset.bend??handle.dataset.segment);
    const preview=document.createElementNS('http://www.w3.org/2000/svg','path');preview.setAttribute('class','edge-port-preview');$('world').appendChild(preview);let points=null;
    const move=e=>{points=S.canvasEditRoute(route.points,kind,index,S.canvasWorldPoint({x:e.clientX,y:e.clientY},bounds,view));preview.setAttribute('d',M.rounded(points));};
    const clean=()=>{document.removeEventListener('pointermove',move);document.removeEventListener('pointerup',finish);document.removeEventListener('pointercancel',clean);window.removeEventListener('blur',clean);preview.remove();if(ui.dragCancel===clean)ui.dragCancel=null;};
    const finish=()=>{clean();if(!points)return;run(async()=>{guard();const data={sourcePort:{side:route.a.side,offset:route.a.offset},targetPort:{side:route.b.side,offset:route.b.offset},waypoints:points.slice(1,-1)},check=M.route({...edge,...data},hyp().nodes);if(check.blocked)return toast('路线穿过节点，请将拐点移到空白处。');await edit('调整联系拐点',p=>{guard();const target=current(p).edges.find(e=>e.id===edgeId);if(!target)throw Error('联系已移除');Object.assign(target,data);delete target.labelPosition;},{precondition:guard});render();});};
    ui.dragCancel?.();ui.dragCancel=clean;document.addEventListener('pointermove',move);document.addEventListener('pointerup',finish);document.addEventListener('pointercancel',clean);window.addEventListener('blur',clean,{once:true});
  }
  function bindEdgePortDrag(event,handle){
    if(ui.presentation||session.state.busy)return;
    const edgeId=handle.dataset.edgeId,end=handle.dataset.reconnect;
    if(!edgeId||!['source','target'].includes(end)||!hyp())return;
    event.preventDefault();event.stopPropagation();
    const stage=$('stage'),bounds=stage.getBoundingClientRect(),guard=ownerGuard(),startHandle=ui.routes?.[edgeId]?.[end==='source'?'a':'b'];
    const world=e=>S.canvasWorldPoint({x:e.clientX,y:e.clientY},bounds,ui.view);
    const edge=hyp().edges.find(e=>e.id===edgeId),other=end==='source'?edge.target:edge.source;
    const targetAt=e=>S.canvasPortTarget(hyp().nodes.map(n=>({id:n.id,...M.rect(n)})),world(e),ui.view.zoom,{exclude:[other]});
    let preview=null;
    const clean=()=>{document.removeEventListener('pointermove',move);document.removeEventListener('pointerup',finish);document.removeEventListener('pointercancel',cancel);window.removeEventListener('blur',cancel);preview?.remove();document.querySelectorAll('.node.port-drop-target').forEach(n=>n.classList.remove('port-drop-target'));if(ui.dragCancel===cancel)ui.dragCancel=null;};
    const move=e=>{const hit=targetAt(e),p=hit?.point||world(e);if(!preview){preview=document.createElementNS('http://www.w3.org/2000/svg','path');preview.setAttribute('class','edge-port-preview');$('world')?.appendChild(preview);}const start=startHandle||p;preview.setAttribute('d',`M ${start.x} ${start.y} L ${p.x} ${start.y} L ${p.x} ${p.y}`);document.querySelectorAll('.node.port-drop-target').forEach(n=>n.classList.remove('port-drop-target'));if(hit)document.querySelector('[data-object="'+CSS.escape(hit.id)+'"]')?.classList.add('port-drop-target');};
    const finish=e=>{
      clean();
      const target=targetAt(e),nodeId=target?.id;
      if(!nodeId)return run(()=>{toast('端点未移动：请拖到节点边框');});
      run(async()=>{
        guard();
        const currentProject=project(),currentHypothesis=currentProject?.hypotheses.find(h=>h.id===sel().hypothesisId),edge=currentHypothesis?.edges.find(item=>item.id===edgeId);
        if(!edge)throw Error('联系已移除');
        const other=end==='source'?edge.target:edge.source;if(other===nodeId)return toast('端点不能连接到联系的另一端');
        const node=currentHypothesis.nodes.find(item=>item.id===nodeId);if(!node)throw Error('目标节点已移除');
        const port=target.port;
        await edit('调整联系端点',p=>{const h=p.hypotheses.find(item=>item.id===sel().hypothesisId),targetEdge=h?.edges.find(item=>item.id===edgeId),targetNode=h?.nodes.find(item=>item.id===nodeId);if(!targetEdge||!targetNode)throw Error('联系或节点已移除');targetEdge[end]=nodeId;targetEdge[end+'Port']=port;delete targetEdge.waypoints;delete targetEdge.labelPosition;},{precondition:guard});
        ui.view.selection=[edgeId];await persistViewport();render();toast('端点已吸附到节点'+({left:'左边',right:'右边',top:'上边',bottom:'下边'}[port.side])+' · '+Math.round(port.offset*100)+'%');
      });
    };
    const cancel=()=>clean();
    ui.dragCancel?.();ui.dragCancel=cancel;
    document.addEventListener('pointermove',move);document.addEventListener('pointerup',finish);document.addEventListener('pointercancel',cancel);window.addEventListener('blur',cancel,{once:true});
  }
  function clearDrop(){document.querySelectorAll('.drop-target').forEach(n=>n.classList.remove('drop-target'));$('drop-hint').hidden=true;}
  function materialCardDescriptor(card){
    if(card.dataset.materialPayload){try{return JSON.parse(card.dataset.materialPayload);}catch{}}
    if(card.closest('#plan-materials'))return {title:card.querySelector('span')?.textContent||'Panel',sourceKind:'library'};
    const strong=card.querySelector('strong')?.textContent?.trim(),detail=card.querySelector('p')?.textContent?.trim();
    return {title:(/^(整篇论文|整张 Figure)/u.test(strong||'')?detail:strong)||detail||'素材',sourceKind:card.dataset.materialLink==='plan'?'plan':'library'};
  }
  function bindResourceDrag(event,card){
    if(event.button!==0||event.target.closest('button')||ui.presentation)return;
    const planItem=card.closest('#plan-materials') && picker?.rows.get(card.dataset.resource);
    const guard=ownerGuard(),materialLink=card.dataset.materialLink,descriptor=materialCardDescriptor(card);
    let sourcePromise=null;
    const loadSource=()=>sourcePromise||(sourcePromise=dragSource(card));
    event.preventDefault();
    const start={x:event.clientX,y:event.clientY};
    let ghost,moved=false;
    const move=e=>{
      if(!moved&&Math.hypot(e.clientX-start.x,e.clientY-start.y)<6)return;
      moved=true;
      if(!ghost){ghost=document.createElement('div');ghost.className='drag-ghost';ghost.textContent=descriptor.title||'文献来源';document.body.appendChild(ghost);}
      ghost.style.left=e.clientX+12+'px';ghost.style.top=e.clientY+12+'px';
      clearDrop();
      const hit=resourceTarget(e.clientX,e.clientY);
      if(hit?.object)document.querySelector('[data-object="'+CSS.escape(hit.object)+'"]')?.classList.add('drop-target');
      if(hit?.edge)document.querySelectorAll('[data-edge="'+CSS.escape(hit.edge)+'"],[data-edge-label="'+CSS.escape(hit.edge)+'"]').forEach(n=>n.classList.add('drop-target'));
      if(hit&&sel().mode==='figure'){
        $('drop-hint').hidden=false;
        $('drop-hint').textContent=hit.object?'松开附加为实验参考，保留当前状态':'松开新建计划占位 Panel，保留文献来源';
      }
      if(hit&&sel().mode==='hypothesis'&&!hit.object){
        $('drop-hint').hidden=false;
        $('drop-hint').textContent=hit.edge?'松开绑定到这条联系':hit.ambiguous?'交叉处目标不明确，请移向独立线段':materialLink==='plan'?'组图材料只能附加到节点或联系':'拖到联系线上以绑定，空白处创建论文节点';
      }
    };
    const clean=()=>{document.removeEventListener('pointermove',move);document.removeEventListener('pointerup',finish);document.removeEventListener('pointercancel',cancel);window.removeEventListener('blur',cancel);ghost?.remove();clearDrop();if(ui.dragCancel===cancel)ui.dragCancel=null;};
    const finish=e=>{
      const hit=resourceTarget(e.clientX,e.clientY);clean();
      if(!moved||!hit)return;
      if(hit.ambiguous)return toast('交叉处目标不明确，未绑定。请拖向独立线段');
      if(planItem)return run(()=>placeReference(planItem,hit,guard));
      if(materialLink&&sel().mode==='hypothesis'){
        if(!hit.object&&!hit.edge)return toast(materialLink==='plan'?'组图材料只能附加到节点或联系，不会创建独立块':'请拖到具体节点或联系线');
        const choice=materialStanceDialog(descriptor);
        run(async()=>{
          const selected=await choice;
          if(selected.cancelled)return;
          toast('正在核对素材来源…');
          const r=await loadSource();guard();
          if(!r)throw Error('来源暂不可用');
          if(r.source)await adapter.validateReference(r.source);
          guard();
          await dropMaterialLink(r,hit,guard,selected);
        });
        return;
      }
      run(async()=>{const r=await loadSource();guard();if(!r)throw Error('来源暂不可用');if(r.source)await adapter.validateReference(r.source);guard();await dropResource(r,hit.object,hit.edge,hit.point,guard);});
    };
    const cancel=()=>{moved=false;clean();};
    ui.dragCancel?.();ui.dragCancel=cancel;
    document.addEventListener('pointermove',move);
    document.addEventListener('pointerup',finish);
    document.addEventListener('pointercancel',cancel);
    window.addEventListener('blur',cancel,{once:true});
  }

  $('stage').addEventListener('contextmenu',e=>{if(e.ctrlKey)e.preventDefault();});
  document.addEventListener('keydown',event=>{
    if(event.key==='Escape'&&ui.dragCancel){event.preventDefault();event.stopImmediatePropagation();ui.dragCancel();}
  },true);
  const canvasNav=S.canvasNavigation($('stage'));
  function canvasPointer(event){if(ui.panelOrder){event.preventDefault();const id=event.target.closest('[data-object]')?.dataset.object;if(id)run(()=>pickPanelOrder(id));return;}if(ui.contentPlan||ui.progress)return;if(event.target.closest('[data-material-preview]'))return;if(!scope()||ui.story||session.state.busy||event.button!==0&&event.button!==1)return;const table=event.target.closest('.panel-table-scroll');if(table&&M.isPanelTableScrollControl(table,event)&&!event.ctrlKey&&!event.metaKey&&!ui.presentation&&ui.tool!=='pan')return;const canvas=$('canvas');if(!canvas)return;const bounds=$('stage').getBoundingClientRect(),screen=e=>({x:e.clientX-bounds.left,y:e.clientY-bounds.top}),startScreen=screen(event),start=M.world(ui.view,startScreen),beforeView=M.clone(ui.view),guard=ownerGuard(),port=event.target.closest('[data-port]'),reconnect=event.target.closest('[data-reconnect]'),resize=event.target.closest('[data-resize]'),object=event.target.closest('[data-object]'),edge=event.target.closest('[data-edge],[data-edge-label]');event.preventDefault();
    const mode=S.canvasGestureMode({presentation:ui.presentation,pan:ui.tool==='pan'||canvasNav.held(),middle:event.button===1,touch:event.pointerType==='touch',port:!!port,reconnect:!!reconnect,resize:!!resize,object:!!object,edge:!!edge,shift:event.shiftKey||event.ctrlKey||event.metaKey}),duplicateRequested=mode==='move'&&(event.ctrlKey||event.metaKey);let baseObjects=[],moved=false,last=start,line,marquee,copies=null,preview,finalGeometry=null;
    if(['edge','move','resize'].includes(mode))revealInspector();
    if(mode==='edge'){const id=edge.dataset.edge||edge.dataset.edgeLabel,now=performance.now();if(ui.lastEdgePress?.id===id&&now-ui.lastEdgePress.at<400)ui.routeEditingId=id;ui.lastEdgePress={id,at:now};ui.view.selection=S.canvasToggleSelection(ui.view.selection,edge.dataset.edge||edge.dataset.edgeLabel,event.shiftKey);renderCanvas();renderProperties();run(persistViewport);return;}
    if(mode==='move'||mode==='resize'){const id=object?.dataset.object||resize.dataset.resize,target=objects().find(o=>o.id===id);if(event.shiftKey||ui.tool==='multi')ui.view.selection=S.canvasToggleSelection(ui.view.selection,id,true);else if(!ui.view.selection.includes(id))ui.view.selection=[id];const group=target?.groupId||target?.group;if(group&&!event.shiftKey&&ui.tool!=='multi')ui.view.selection=objects().filter(o=>(o.groupId||o.group)===group).map(o=>o.id);baseObjects=selected().filter(o=>!o.locked).map(M.clone);}
    if(mode==='connect'){document.body.classList.add('connecting');line=document.createElementNS('http://www.w3.org/2000/svg','path');line.setAttribute('stroke','#555');line.setAttribute('stroke-dasharray','5 3');line.setAttribute('fill','none');$('world').appendChild(line);}
    if(mode==='marquee'){marquee=document.createElementNS('http://www.w3.org/2000/svg','rect');marquee.setAttribute('class','marquee');$('world').appendChild(marquee);}
    let previewFrame=0;
    const previewGeometry=rows=>{
      if(rows.length){const first=rows[0],b=M.rect(first),neighbors=objects().filter(o=>!baseObjects.some(item=>item.id===o.id)).map(o=>{const p=M.rect(o);return {x:p.x,y:p.y,width:p.w,height:p.h};});
        const result=S.canvasSnapBox({x:b.x,y:b.y,width:b.w,height:b.h},neighbors,{enabled:ui.snapAssist,resize:mode==='resize',zoom:ui.view.zoom});ui.snapPreview=result;
        rows=mode==='resize'?[{...first,w:Math.max(40,result.box.width),h:Math.max(28,result.box.height)}]:rows.map(o=>({...o,x:o.x+result.box.x-b.x,y:o.y+result.box.y-b.y}));
      }
      finalGeometry=rows;ui.geometryPreview=new Map(rows.map(row=>[row.id,row]));if(!previewFrame)previewFrame=requestAnimationFrame(()=>{previewFrame=0;renderCanvas();});};
    const move=e=>{const pt=screen(e);last=M.world(beforeView,pt);const dx=last.x-start.x,dy=last.y-start.y;if(!moved&&Math.hypot(pt.x-startScreen.x,pt.y-startScreen.y)>6){moved=true;if(duplicateRequested&&(e.ctrlKey||e.metaKey)&&baseObjects.length){copies=sel().mode==='hypothesis'?M.duplicateGraph(baseObjects,hyp().edges,{x:0,y:0}):{panels:M.duplicatePanels(baseObjects,{x:0,y:0})};preview=document.createElementNS('http://www.w3.org/2000/svg','g');preview.classList.add('duplicate-preview');preview.innerHTML=copies.nodes?copies.nodes.map(nodeMarkup).join(''):copies.panels.map((p,i)=>panelMarkup(p,fig().panels.length+i)).join('');$('world').appendChild(preview);}}if(mode==='pan'){Object.assign(ui.view,S.canvasPan(beforeView,startScreen,pt));$('world')?.setAttribute('transform','translate('+ui.view.x+','+ui.view.y+') scale('+ui.view.zoom+')');}else if(mode==='move'&&moved){if(copies)preview?.setAttribute('transform','translate('+dx+','+dy+')');else previewGeometry(baseObjects.map(o=>({...o,x:ui.snapAssist&&ui.grid?Math.round((o.x+dx)/10)*10:o.x+dx,y:ui.snapAssist&&ui.grid?Math.round((o.y+dy)/10)*10:o.y+dy})));}else if(mode==='resize'){const o=baseObjects.find(o=>o.id===resize.dataset.resize);if(!o)return;const r=M.rect(o);previewGeometry([{...o,w:Math.max(40,r.w+dx),h:Math.max(28,r.h+dy)}]);}else if(mode==='connect')line?.setAttribute('d','M '+start.x+' '+start.y+' L '+last.x+' '+start.y+' L '+last.x+' '+last.y);else if(mode==='marquee')for(const [key,value]of Object.entries({x:Math.min(start.x,last.x),y:Math.min(start.y,last.y),width:Math.abs(dx),height:Math.abs(dy)}))marquee.setAttribute(key,value);};
    const clean=()=>{if(previewFrame)cancelAnimationFrame(previewFrame);previewFrame=0;ui.geometryPreview=null;ui.snapPreview=null;document.removeEventListener('pointermove',move);document.removeEventListener('pointerup',up);document.removeEventListener('pointercancel',cancel);window.removeEventListener('blur',cancel);document.body.classList.remove('connecting');line?.remove();marquee?.remove();preview?.remove();if(ui.dragCancel===cancel)ui.dragCancel=null;};
    const up=e=>{clean();run(async()=>{if(mode==='move'&&moved){guard();const dx=last.x-start.x,dy=last.y-start.y;await edit(copies?'Ctrl 拖动创建副本':'移动画布对象',p=>{guard();const o=current(p);if(copies){const rows=copies.nodes||copies.panels;for(const row of rows){row.x+=dx;row.y+=dy;}if(copies.nodes){for(const edge of copies.edges){if(edge.waypoints)edge.waypoints=edge.waypoints.map(pt=>({x:pt.x+dx,y:pt.y+dy}));if(edge.labelPosition)edge.labelPosition={x:edge.labelPosition.x+dx,y:edge.labelPosition.y+dy};}o.nodes.push(...rows);o.edges.push(...copies.edges);}else o.panels.push(...rows);ui.view.selection=rows.map(x=>x.id);}else{const all=sel().mode==='hypothesis'?o.nodes:o.panels;for(const original of baseObjects){const target=all.find(o=>o.id===original.id);if(target){const final=finalGeometry?.find(row=>row.id===original.id);target.x=final?.x??original.x+dx;target.y=final?.y??original.y+dy;}}}},{precondition:guard});}else if(mode==='resize'&&moved){guard();const original=baseObjects.find(o=>o.id===resize.dataset.resize);if(original){const r=M.rect(original);await edit('调整对象尺寸',p=>{guard();const obj=current(p),target=(sel().mode==='hypothesis'?obj.nodes:obj.panels).find(o=>o.id===original.id);if(!target)throw Error('对象已移除');const final=finalGeometry?.find(row=>row.id===original.id);target.w=final?.w??Math.max(40,r.w+last.x-start.x);target.h=final?.h??Math.max(28,r.h+last.y-start.y);},{precondition:guard});}}else if(mode==='connect'&&moved){guard();const at=document.elementFromPoint(e.clientX,e.clientY),hitPort=at?.closest('[data-port]'),hit=at?.closest('[data-object]'),nodeId=hitPort?.dataset.node||hit?.dataset.object;if(nodeId)await edit(reconnect?'重新连接':'创建联系',p=>{guard();const h=current(p);if(reconnect){const edge=h.edges.find(x=>x.id===reconnect.dataset.edgeId),end=reconnect.dataset.reconnect,other=end==='source'?edge.target:edge.source;if(other===nodeId)return;edge[end]=nodeId;edge[end+'Port']=hitPort?{side:hitPort.dataset.port,offset:.5}:{side:'auto',offset:.5};delete edge.waypoints;}else if(port.dataset.node!==nodeId)h.edges.push({id:M.uid('edge'),source:port.dataset.node,target:nodeId,sourcePort:{side:port.dataset.port,offset:.5},targetPort:hitPort?{side:hitPort.dataset.port,offset:.5}:{side:'auto',offset:.5},claim:'待检验联系',condition:'',status:'pending',bindings:[]});},{precondition:guard});}else if(mode==='marquee'&&moved){guard();const x=Math.min(start.x,last.x),y=Math.min(start.y,last.y),w=Math.abs(last.x-start.x),h=Math.abs(last.y-start.y);ui.view.selection=objects().filter(o=>{const r=M.rect(o);return r.x+r.w>=x&&r.x<=x+w&&r.y+r.h>=y&&r.y<=y+h;}).map(o=>o.id);if(event.ctrlKey||event.metaKey||event.shiftKey)ui.view.selection=[...new Set([...beforeView.selection,...ui.view.selection])];revealInspector();}else if((mode==='pan'||mode==='marquee')&&!moved&&!ui.presentation&&event.button===0&&mode==='marquee'&&!object&&!edge){ui.view.selection=[];ui.routeEditingId=null;for(const el of $('canvas').querySelectorAll('.selected'))el.classList.remove('selected');for(const el of $('canvas').querySelectorAll('.resize-handle,.route-handle'))el.remove();renderProperties();}await persistViewport();if(mode!=='pan'||moved)renderCanvas();renderProperties();});};
    const cancel=()=>{clean();ui.view=beforeView;renderCanvas();renderProperties();};ui.dragCancel?.();ui.dragCancel=cancel;document.addEventListener('pointermove',move);document.addEventListener('pointerup',up);document.addEventListener('pointercancel',cancel);window.addEventListener('blur',cancel,{once:true});
  }

  $('stage').addEventListener('dblclick',event=>{
    if(event.button!==0||event.altKey||event.metaKey||event.ctrlKey||event.shiftKey||ui.sharedProject)return;
    if(sel().mode==='hypothesis'&&!ui.presentation&&!ui.story&&!session.state.busy){
      const bounds=$('stage').getBoundingClientRect(),point=M.world(ui.view,{x:event.clientX-bounds.left,y:event.clientY-bounds.top});
      const target=event.target.closest('[data-edge],[data-edge-label]'),edgeId=target?.dataset.edge||target?.dataset.edgeLabel||(!event.target.closest('[data-object]')&&S.canvasRouteTarget(Object.entries(ui.routes||{}).map(([id,r])=>({...r,id})),point,ui.view.zoom,{radius:14}).id);
      if(edgeId){event.preventDefault();ui.view.selection=[edgeId];manualRoute();renderProperties();return;}
    }
    if(ui.panelOrder||ui.presentation||ui.story||ui.contentPlan||ui.progress||ui.tool==='pan'||!scope()||session.state.busy||
       event.target.closest('[data-object],[data-edge],[data-edge-label],[data-material-preview],button,input,textarea,select'))return;
    if(event.target!==$('stage')&&!event.target.closest('#canvas'))return;
    event.preventDefault();ui.dragCancel?.();
    const bounds=$('stage').getBoundingClientRect(),point=M.world(ui.view,{x:event.clientX-bounds.left,y:event.clientY-bounds.top});
    if(sel().mode==='figure')quickPanel(point);
    else run(()=>addObject('node',point));
  });
  document.addEventListener('toggle',event=>{
    const group=event.target.dataset?.progressGroup;if(!group)return;
    if(event.target.open)ui.progressCollapsed.delete(group);else ui.progressCollapsed.add(group);
  },true);
  document.addEventListener('click',event=>{
    const editButton=event.target.closest('[data-edit-evidence]'),removeButton=event.target.closest('[data-delete-evidence]');
    if(editButton)return createEvidenceBlock(editButton.dataset.editEvidence);
    if(removeButton)return run(()=>deleteEvidenceBlock(removeButton.dataset.deleteEvidence));
    const row=event.target.closest('[data-progress-panel]');if(row)return run(async()=>{
      const figureId=row.dataset.progressFigure,panelId=row.dataset.progressPanel;
      commitPropertyInput();await navigate({mode:'figure',figureId});
      ui.progress=true;ui.contentPlan=false;ui.story=false;ui.view.selection=[panelId];revealInspector();render();
    });
  });
  document.addEventListener('change',event=>{
    if(event.target.id==='logic-figure')run(async()=>{
      await navigate({mode:'figure',figureId:event.target.value});
      ui.contentPlan=true;ui.progress=false;ui.story=false;render();
    });
  });

  document.addEventListener('pointerdown',e=>{if(e.target.closest('#stage'))$('panel-name-editor')?.blur();if(e.target.closest('#stage')||e.target.closest('[data-resource]'))commitPropertyInput();const resource=e.target.closest('[data-resource]');if(resource)return bindResourceDrag(e,resource);if(e.target.closest('#stage'))canvasPointer(e);});
  document.addEventListener('pointerdown',e=>{const bend=e.target.closest('[data-bend],[data-segment]');if(bend){bindBendDrag(e,bend);return;}const handle=e.target.closest('[data-reconnect]');if(handle)bindEdgePortDrag(e,handle);},true);
  let wheelSave=0;
  $('stage').addEventListener('wheel',e=>{
    if($('panel-name-editor')){e.preventDefault();return;}
    if(!scope()||ui.story||ui.contentPlan||ui.progress||ui.library||ui.radar)return;
    const table=e.target.closest('.panel-table-scroll');
    if(!e.ctrlKey&&!e.metaKey&&table&&(table.scrollHeight>table.clientHeight||table.scrollWidth>table.clientWidth))return;
    if(!$('world'))return;
    e.preventDefault();
    if(ui.dragCancel)return;
    const motion=canvasNav.wheel(e);
    if(motion.factor){
      const r=$('stage').getBoundingClientRect();
      ui.view=M.zoomAt(ui.view,{x:e.clientX-r.left,y:e.clientY-r.top},motion.factor);
    }else{
      ui.view.x+=motion.x;ui.view.y+=motion.y;
    }
    // Move the existing SVG while scrolling. Rebuilding every panel and
    // writing every frame can stall the viewport on large projects.
    const v=ui.view,owner=session.state.row.id;
    $('world').setAttribute('transform','translate('+v.x+','+v.y+') scale('+v.zoom+')');
    $('zoom-label').textContent=Number((v.zoom*100).toPrecision(3))+'%';
    clearTimeout(wheelSave);
    wheelSave=setTimeout(()=>{
      if(ui.view===v&&owner===session.state.row?.id&&!ui.dragCancel)run(persistViewport);
    },160);
  },{passive:false});
  document.addEventListener('click',e=>{const mark=e.target.closest('[data-material-preview]');if(mark){e.preventDefault();run(()=>previewMaterial(mark.dataset.materialPreview));}});
  document.addEventListener('keydown',e=>{if(globalThis.BrevessInputTools?.isEditingEvent(e))return;const mark=e.target.closest('[data-material-preview]');if(mark&&['Enter',' '].includes(e.key)){e.preventDefault();e.stopPropagation();run(()=>previewMaterial(mark.dataset.materialPreview));}},true);
  document.addEventListener('click',e=>{const b=e.target.closest('button,a[data-action],article[data-nav-figure]');if(!b)return;if(ui.sharedProject&&b.dataset.action!=='refresh-shared-projects')return;if(b.dataset.action){const action=actions[b.dataset.action];if(ui.presentation&&!['zoom-in','zoom-out','fit','exit-presentation','presentation-prev','presentation-next'].includes(b.dataset.action))return;if(action){if(ui.panelOrder&&!b.dataset.action.startsWith('panel-order-'))cancelPanelOrder();e.preventDefault();document.querySelectorAll('details.menu[open]').forEach(d=>d.open=false);run(action);}return;}if(b.dataset.navHyp)return run(()=>navigate({mode:'hypothesis',hypothesisId:b.dataset.navHyp}));if(b.dataset.navPlan){const pl=project().plans.find(p=>p.id===b.dataset.navPlan);return run(()=>navigate({mode:'figure',planId:pl.id,figureId:lastFigure(pl)}));}if(b.dataset.navFigure)return run(async()=>{await navigate({mode:'figure',figureId:b.dataset.navFigure});ui.story=false;await persistViewport();render();});if(b.dataset.manage)return manage(b.dataset.manage,b.dataset.id,b.dataset.parent);if(b.dataset.resourceTab){ui.resourceTabGeneration++;ui.tab=b.dataset.resourceTab;renderResources();return;}if(b.hasAttribute('data-attach-material'))return run(async()=>{
      const card=b.closest('[data-resource]'),id=ui.view.selection[0],guard=ownerGuard();
      if(!card||ui.view.selection.length!==1)return;const row=await dragSource(card);guard();
      if(!row)return;
      if(sel().mode==='figure')return dropResource(row,id,null,null,guard);
      return dropMaterialLink(row,hyp().edges.some(e=>e.id===id)?{edge:id}:{object:id},guard);
    });if(b.dataset.locate!==undefined)return run(()=>locate(b.dataset.locate));if(b.dataset.openPaper!==undefined)return run(()=>openPaper(Number(b.dataset.openPaper)));if(b.dataset.removeRef!==undefined)return run(()=>edit('移除参考',p=>current(p).panels.find(x=>x.id===selected()[0].id).references.splice(Number(b.dataset.removeRef),1)));if(b.dataset.removeBinding!==undefined)return run(()=>edit('移除证据绑定',p=>current(p).edges.find(x=>x.id===edges()[0].id).bindings.splice(Number(b.dataset.removeBinding),1)));if(b.dataset.linkHyp)return run(async()=>{await navigate({mode:'hypothesis',hypothesisId:b.dataset.linkHyp});ui.view.selection=[b.dataset.linkEdge];await persistViewport();render();});if(b.dataset.reviewLink!==undefined)return run(()=>edit('确认假说复核',p=>{const l=current(p).panels.find(x=>x.id===selected()[0].id).links[Number(b.dataset.reviewLink)],h=p.hypotheses.find(h=>h.id===l.hypothesisId);if(!h)throw Error('先恢复已删除假说');l.revision=h.revision;l.needsReview=false;}));});
  document.addEventListener('change',e=>{if(ui.presentation)return;const el=e.target;if(el.id==='project-select'){el.closest('details').open=false;const nextProject=el.value;if(sharedProjectsUI?.handleSelection(nextProject))return;return run(async()=>{await persistViewport();await session.open(nextProject);ui.scopeKey=null;await hydrateAssets();run(checkSources);render();});}if(el.id==='entity-select')return run(()=>{if(sel().mode==='hypothesis')return navigate({hypothesisId:el.value||null});const pl=project().plans.find(p=>p.id===el.value);return navigate({planId:el.value||null,figureId:lastFigure(pl)});});if(el.id==='library-mode'){ui.libraryMode=el.value;renderResources();return;}const owner=propertyOwners.get(el);if(!owner)return;const value=el.type==='checkbox'?el.checked:el.value,one=owner.objectId?{id:owner.objectId}:null,edge=owner.edgeId?{id:owner.edgeId}:null,ownedCurrent=p=>propertyContext(p,owner);if(el.dataset.schedule){return run(()=>edit('编辑 Panel 排期',p=>{
      const target=ownedCurrent(p).panels.find(x=>x.id===one?.id);if(!target)throw Error('Panel 已移除');
      const key=el.dataset.schedule,next={...(target.schedule||{}),[key]:key==='progress'?(value===''?null:Number(value)):value};
      try{S.wbValidatePanelSchedule(next);}catch{throw Error('请填写有效日期，结束日期不能早于开始日期；完成比例应在 0–100 之间');}
      target.schedule=next;
    }));}if(el.dataset.portSide){const offset=$('properties').querySelector('[data-port-offset="'+el.dataset.portSide+'"]');if(offset)offset.disabled=value==='auto';}if(el.dataset.field){const key=el.dataset.field;return run(()=>edit('编辑 '+key,p=>{const target=owner.mode==='overview'?ownedCurrent(p):one?(owner.mode==='hypothesis'?ownedCurrent(p).nodes:ownedCurrent(p).panels).find(x=>x.id===one.id):edge?ownedCurrent(p).edges.find(x=>x.id===edge.id):ownedCurrent(p);if(!target)throw Object.assign(Error('属性所属对象已移除，请重新选择'),{code:'WORKBENCH_PROPERTY_TARGET_MISSING'});if(key==='status'&&owner.mode==='figure'&&one){Object.assign(target,M.updatePanelStatus(target,value));if(value!=='complete')for(const block of ownedCurrent(p).evidenceBlocks||[])if(block.panelIds.includes(target.id))block.status='draft';return;}target[key]=['x','y','w','h'].includes(key)?Math.max(key==='w'?40:key==='h'?28:-Infinity,M.finite(value)):value;}));}if(el.dataset.portSide||el.dataset.portOffset)return run(()=>edit('连接端口',p=>{const item=ownedCurrent(p).edges.find(x=>x.id===edge.id),end=el.dataset.portSide||el.dataset.portOffset,defaults=M.autoPorts(ownedCurrent(p).nodes.find(n=>n.id===item.source),ownedCurrent(p).nodes.find(n=>n.id===item.target));item[end+'Port']={...defaults[end],...(item[end+'Port']||{}),...(el.dataset.portSide?{side:value}:{offset:Math.max(0,Math.min(1,M.finite(value,.5)))})};}));if(el.dataset.bindingType!==undefined)return run(()=>edit('证据分类',p=>{const b=ownedCurrent(p).edges.find(x=>x.id===edge.id).bindings[Number(el.dataset.bindingType)];b.types||=[];b.types=value?[...new Set([...b.types,el.value])]:b.types.filter(t=>t!==el.value);}));if(el.dataset.bindingNote!==undefined)return run(()=>edit('证据判断',p=>ownedCurrent(p).edges.find(x=>x.id===edge.id).bindings[Number(el.dataset.bindingNote)].judgement=value));if(el.dataset.bindingContrary!==undefined)return run(()=>edit('相反结果',p=>ownedCurrent(p).edges.find(x=>x.id===edge.id).bindings[Number(el.dataset.bindingContrary)].contrary=value));if(el.dataset.refNote!==undefined||el.dataset.refBorrow!==undefined)return run(()=>edit('参考用途',p=>{const index=Number(el.dataset.refNote??el.dataset.refBorrow),target=ownedCurrent(p).panels.find(x=>x.id===one.id);let ref=target.references[index];if(typeof ref==='string')ref=target.references[index]={resourceId:ref};ref[el.dataset.refNote!==undefined?'note':'borrow']=value;}));if(el.dataset.linkRole!==undefined)return run(()=>edit('假说用途',p=>ownedCurrent(p).panels.find(x=>x.id===one.id).links[Number(el.dataset.linkRole)].role=value));});
  document.addEventListener('focusout',e=>{if(e.target.closest('#properties'))scheduleRender();});
  $('import-input').onchange=e=>run(async()=>{const file=e.target.files[0];e.target.value='';if(file)await previewWorkbenchImport(file);});
  $('share-import-input').onchange=e=>run(async()=>{const file=e.target.files[0];e.target.value='';if(!file)return;const api=shareApi();if(!api)throw Error('分享模块尚未就绪');const share=await api.validateShare(await file.text());showShareImport(share);});
  $('library-transfer-input').onchange=e=>run(async()=>{const file=e.target.files[0];e.target.value='';if(!file)return;if(!libraryTransferKind)throw Error('未指定分享类型');await previewLibraryTransfer(file,libraryTransferKind);});
  $('image-input').onchange=e=>{const files=[...e.target.files];e.target.value='';run(()=>saveImages(files));};
  window.addEventListener('beforeunload',()=>{for(const url of new Set(ui.images.values()))if(url.startsWith('blob:'))URL.revokeObjectURL(url);});
  document.addEventListener('keydown',e=>{if(globalThis.BrevessInputTools?.isEditingEvent(e))return;if(ui.sharedProject||e.defaultPrevented||e.target?.closest?.('[data-brevess-sharing]'))return;if(ui.panelOrder){if(e.key==='Escape'){e.preventDefault();cancelPanelOrder();renderCanvas();}else if(['Enter',' '].includes(e.key)&&e.target.closest('[data-object]')){e.preventDefault();run(()=>pickPanelOrder(e.target.closest('[data-object]').dataset.object));}return;}if(ui.presentation){if(e.target.closest('input,textarea,select,[contenteditable=true]'))return;if(e.key==='Escape'){e.preventDefault();run(exitPresentation);}else if(['ArrowLeft','ArrowRight'].includes(e.key)&&sel().mode==='figure'){e.preventDefault();run(()=>stepPresentation(e.key==='ArrowRight'?1:-1));}else if(['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(e.key)){e.preventDefault();ui.view.x+=e.key==='ArrowLeft'?30:e.key==='ArrowRight'?-30:0;ui.view.y+=e.key==='ArrowUp'?30:e.key==='ArrowDown'?-30:0;renderCanvas();}else if(['+','-','='].includes(e.key)){e.preventDefault();run(()=>zoom(e.key==='-'?1/1.2:1.2));}else if(e.ctrlKey||e.metaKey||['Delete','Backspace'].includes(e.key))e.preventDefault();return;}if(e.target.closest('input,textarea,select')||$('modal').open||ui.contentPlan||ui.progress)return;const mod=e.ctrlKey||e.metaKey;if(mod&&e.key.toLowerCase()==='z'){e.preventDefault();run(e.shiftKey?actions.redo:actions.undo);}else if(mod&&e.key.toLowerCase()==='y'){e.preventDefault();run(actions.redo);}else if(mod&&e.key.toLowerCase()==='c'){e.preventDefault();copySelection();}else if(mod&&e.key.toLowerCase()==='v'){/* Native paste selects system image or internal objects. */}else if(e.key==='Delete'||e.key==='Backspace'){e.preventDefault();run(deleteSelection);}else if(e.key==='Escape'){ui.view.selection=[];run(async()=>{await persistViewport();render();});}});
  let suppressFigureClickUntil=0;
  document.addEventListener('click',event=>{if(Date.now()<suppressFigureClickUntil&&event.target.closest('[data-figure-order]')){event.preventDefault();event.stopImmediatePropagation();}},true);
  document.addEventListener('dragstart',event=>{if(event.target.closest('[data-figure-order],[data-resource]')||ui.presentation)event.preventDefault();});
  async function moveFigure(from,to,after,guard){
    guard();if(from===to)return;const planId=plan().id;
    await edit('调整 Figure 顺序',p=>{guard();const figures=p.plans.find(pl=>pl.id===planId)?.figures;if(!figures||!figures.some(f=>f.id===from)||!figures.some(f=>f.id===to))throw Error('Figure 顺序已变化，请重试');const row=figures.splice(figures.findIndex(f=>f.id===from),1)[0];figures.splice(figures.findIndex(f=>f.id===to)+(after?1:0),0,row);},{precondition:guard});
  }
  document.addEventListener('keydown',event=>{if(globalThis.BrevessInputTools?.isEditingEvent(event))return;const card=event.target.closest('[data-figure-order]');if(!card||!event.altKey||!['ArrowUp','ArrowDown'].includes(event.key)||ui.presentation)return;event.preventDefault();const figures=plan()?.figures||[],index=figures.findIndex(f=>f.id===card.dataset.figureOrder),next=figures[index+(event.key==='ArrowDown'?1:-1)];if(next)run(()=>moveFigure(card.dataset.figureOrder,next.id,event.key==='ArrowDown',ownerGuard()));},true);
  document.addEventListener('pointerdown',event=>{
    const card=event.target.closest('[data-figure-order]');if(!card||event.button!==0||ui.presentation||session.state.busy)return;
    const from=card.dataset.figureOrder,guard=ownerGuard(),origin={x:event.clientX,y:event.clientY},pointerId=event.pointerId;let active=false,ghost=null,target=null,after=false,last=origin,frame=0;
    const clear=()=>document.querySelectorAll('.figure-insert-before,.figure-insert-after').forEach(n=>n.classList.remove('figure-insert-before','figure-insert-after'));
    const scroll=()=>{if(!active)return;const container=card.closest('#tree,.story-view')||$('stage'),box=container.getBoundingClientRect();if(last.y<box.top+40)container.scrollTop-=9;else if(last.y>box.bottom-40)container.scrollTop+=9;frame=requestAnimationFrame(scroll);};
    const timer=setTimeout(()=>{try{guard();}catch{return clean();}active=true;cancelPanelOrder();ghost=document.createElement('div');ghost.className='drag-ghost';ghost.textContent=M.figureLabel(plan(),from);document.body.append(ghost);ghost.style.left=last.x+12+'px';ghost.style.top=last.y+12+'px';card.classList.add('figure-order-held');scroll();},500);
    function clean(){clearTimeout(timer);cancelAnimationFrame(frame);active=false;card.classList.remove('figure-order-held');ghost?.remove();clear();document.removeEventListener('pointermove',move);document.removeEventListener('pointerup',up);document.removeEventListener('pointercancel',cancel);window.removeEventListener('blur',cancel);if(ui.dragCancel===cancel)ui.dragCancel=null;}
    const cancel=()=>{if(active)suppressFigureClickUntil=Date.now()+700;clean();};
    const move=e=>{if(e.pointerId!==pointerId)return;last={x:e.clientX,y:e.clientY};if(!active){if(Math.hypot(last.x-origin.x,last.y-origin.y)>7)clean();return;}e.preventDefault();ghost.style.left=last.x+12+'px';ghost.style.top=last.y+12+'px';clear();const hit=document.elementFromPoint(last.x,last.y)?.closest('[data-figure-order]');target=hit?.dataset.figureOrder||null;if(hit&&target!==from){const r=hit.getBoundingClientRect();after=last.y>r.top+r.height/2;hit.classList.add(after?'figure-insert-after':'figure-insert-before');}};
    const up=e=>{if(e.pointerId!==pointerId)return;const commit=active&&target&&target!==from;if(active){suppressFigureClickUntil=Date.now()+700;e.preventDefault();}const to=target,end=after;clean();if(commit)run(()=>moveFigure(from,to,end,guard));};
    ui.dragCancel?.();ui.dragCancel=cancel;document.addEventListener('pointermove',move,{passive:false});document.addEventListener('pointerup',up);document.addEventListener('pointercancel',cancel);window.addEventListener('blur',cancel);
  });

  let workbenchOwnerTab=null;
  void chrome.tabs.getCurrent().then(tab=>{workbenchOwnerTab=tab;}).catch(()=>{});
  function initAgent(){
    let agentStartGeneration=0,agentStart,agentEventSink=()=>{},sourceBridge=null,sourceClosed=false,agentStartBusy=false;const fault=(code,message)=>Object.assign(Error(message||code),{code});
    const connectAgent=BrevessAgentConnections.connect;
    const data=M.createAgentLocalData({call,resourceAdapter:adapter,requestApproval:(preview,options)=>agentPanel.requestApproval(preview,options)});
    const hooks={context:()=>({radarMode:ui.radar,canvasView:M.clone(ui.view),scope:scope(),story:ui.story,tool:ui.tool,library:{tab:ui.tab,mode:ui.libraryMode,query:ui.query}}),
      onResources:rows=>{for(const row of rows){const index=ui.resources.findIndex(r=>r.id===row.id);if(index<0)ui.resources.push(row);else ui.resources[index]=row;}renderResources();},
      navigate:async(selection,precondition)=>{precondition?.();ui.library=false;ui.radar=false;ui.contentPlan=false;ui.progress=false;if(scope())await session.saveEntityView(scope(),{...M.clone(ui.view),mode:ui.story?'story':'board'},{precondition});await session.select({...sel(),...selection},{precondition});ui.scopeKey=null;render();return M.clone(sel());},
      invokeAction:async({action},precondition)=>{
        await session.drain();precondition(session.state);
        if(action==='sync'){if(!project())throw fault('WORKBENCH_PROJECT_NOT_FOUND');await sync(project().id);return session.store.getSyncStatus(project().id);}
        if(action==='reload'){session.assertNoProposal();await session.reload({precondition});ui.scopeKey=null;ui.paneProjectId=undefined;render();return {revision:session.state.row?.revision||0};}
        if(action==='collapse-library'||action==='collapse-inspector'){const name=action==='collapse-library'?'library':'inspector';await session.savePanes({[name+'Collapsed']:!ui[name+'Collapsed']},{precondition});ui.paneProjectId=undefined;render();return M.clone(session.state.view.view.panes);}
        if(action==='collapse-left'){ui.leftCollapsed=!ui.leftCollapsed;render();return {collapsed:ui.leftCollapsed};}
        if(action==='grid'){ui.grid=!ui.grid;if(ui.grid)ui.snapAssist=true;renderContext();return {grid:ui.grid};}
        if(action==='tool-select'||action==='tool-pan'){ui.tool=action==='tool-select'?'select':'pan';renderContext();return {tool:ui.tool};}
        if(!scope())throw fault('WORKBENCH_AGENT_SCOPE_REQUIRED','先选择假说或 Figure');
        let view=M.clone(ui.view),story=ui.story;
        if(action==='story'||action==='board')story=action==='story';
        else if(action==='fit'){const r=$('stage').getBoundingClientRect();view={...fitBoard(r),selection:view.selection};}
        else if(action==='zoom-in'||action==='zoom-out'){const r=$('stage').getBoundingClientRect();view=M.zoomAt(view,{x:r.width/2,y:r.height/2},action==='zoom-in'?1.2:1/1.2);}
        else throw fault('WORKBENCH_AGENT_ACTION_UNAVAILABLE');
        await session.saveEntityView(scope(),{...view,mode:story?'story':'board'},{precondition});ui.scopeKey=null;render();return {view,story};
      },
      importProject:async(args,precondition)=>{const result=await session.withContext(()=>{session.assertNoProposal();return S.importResearchWorkbenchBundle(session.store,args.bundle);},{precondition});await session.reload();render();for(const row of result.projects)sync(row.id);return result;},
      exportProject:args=>S.exportResearchWorkbenchBundle(session.store,{projectIds:args.projectIds||(project()?[project().id]:undefined)}),
      importAsset:async(args,precondition)=>{
        if(!/^image\/(png|jpeg|webp|svg\+xml)$/.test(args.mimeType)||typeof args.base64!=='string'||!args.base64||args.base64.length>33554432||!/^([A-Za-z0-9+/]{4})*([A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(args.base64))throw fault('WORKBENCH_INVALID_BINARY');
        const bytes=Uint8Array.from(atob(args.base64),c=>c.charCodeAt(0)),id=M.uid('asset'),meta={id,type:'asset',title:args.title,mimeType:args.mimeType,sha256:await S.wbSha256(bytes),byteLength:bytes.length,note:'自己的素材'};
        await session.edit('Agent 保存自有素材',p=>{p.assets.push(meta);if(args.panelId){const panel=p.plans.find(pl=>pl.id===args.planId)?.figures.find(f=>f.id===args.figureId)?.panels.find(x=>x.id===args.panelId);if(!panel)throw fault('WORKBENCH_ENTITY_NOT_FOUND');panel.ownAssetId=id;}},{assets:[{id,mimeType:args.mimeType,bytes}],precondition});return meta;
      },
      readAsset:async args=>{
        let image;if(args.assetId){const meta=project()?.assets.find(a=>a.id===args.assetId);if(!meta)throw fault('WORKBENCH_ASSET_NOT_FOUND');const row=await session.store.getAsset(project().id,args.assetId);if(!row)throw fault('WORKBENCH_ASSET_NOT_FOUND');if(meta.sha256&&await S.wbSha256(row.bytes)!==meta.sha256)throw fault('WORKBENCH_ASSET_HASH_MISMATCH');image={...meta,bytes:row.bytes};}
        else image=args.dataUrl?await adapter.readInlineImage(args):await adapter.readImage(args);
        if(image.availability==='unavailable')return image;let binary='';for(const b of image.bytes)binary+=String.fromCharCode(b);return {...image,bytes:undefined,dataUrl:'data:'+image.mimeType+';base64,'+btoa(binary)};
      },
      locateSource:async(args,precondition)=>{await session.drain();precondition(session.state);const projectId=project().id;const destination=args.resourceId?M.locator(resource(args.resourceId),[...(project()?.resources||[]),...ui.resources]):{source:args.source,target:args.target};if(!destination?.source||!destination.target)throw fault('WORKBENCH_SOURCE_LOCATION_UNAVAILABLE');await adapter.validateReference(destination.source);precondition(session.state);const prepared=unpack(await call({type:'RESEARCH_WORKBENCH_LOCATE_SOURCE',projectId,source:destination.source,prepareOnly:true}));precondition(session.state);return adapter.locateSource({projectId,...destination,expectedNavigationIdentity:prepared.navigationIdentity,expectedDocumentIdentity:prepared.documentIdentity});},
      clipboard:async(args,precondition)=>{await session.drain();precondition(session.state);const destination=args.scope||scope();if(!destination)throw fault('WORKBENCH_AGENT_SCOPE_REQUIRED');const get=p=>destination.kind==='hypothesis'?p.hypotheses.find(h=>h.id===destination.id):p.plans.find(pl=>pl.id===destination.planId)?.figures.find(f=>f.id===destination.id);const target=get(project());if(!target)throw fault('WORKBENCH_ENTITY_NOT_FOUND');const mode=destination.kind==='hypothesis'?'hypothesis':'figure';if(args.operation==='copy'){const ids=args.ids||ui.view.selection,list=mode==='hypothesis'?target.nodes:target.panels,chosen=list.filter(o=>ids.includes(o.id));if(chosen.length!==ids.length)throw fault('WORKBENCH_ENTITY_NOT_FOUND');ui.clipboard={projectId:project().id,mode,objects:M.clone(chosen),edges:mode==='hypothesis'?M.clone(target.edges.filter(e=>ids.includes(e.source)&&ids.includes(e.target))):[]};return {copied:M.clone(ui.clipboard)};}const clip=M.clone(ui.clipboard);if(!clip?.objects.length||clip.projectId!==project().id||clip.mode!==mode)throw fault('WORKBENCH_AGENT_CLIPBOARD_MISMATCH');let createdIds=[];await session.edit('Agent 粘贴对象',p=>{const target=get(p);if(!target)throw fault('WORKBENCH_ENTITY_NOT_FOUND');if(mode==='hypothesis'){const copies=M.duplicateGraph(clip.objects,clip.edges);target.nodes.push(...copies.nodes);target.edges.push(...copies.edges);createdIds=copies.nodes.map(n=>n.id);}else{const copies=M.duplicatePanels(clip.objects);target.panels.push(...copies);createdIds=copies.map(n=>n.id);}},{precondition});return {createdIds,revision:session.state.row.revision};},
      dataDirectory:async(args,precondition)=>session.withContext(async state=>{precondition(state);const result=unpack(await call({type:args.operation==='open'?'RESEARCH_WORKBENCH_DATA_DIRECTORY_OPEN':'RESEARCH_WORKBENCH_DATA_DIRECTORY_ENSURE',projectId:state.row.id,target:args.target}));precondition(session.state);return result;},{precondition}),
      localData:async(args,precondition)=>{precondition?.(session.state);return data.execute(args,{signal:agentRunner?.signal});}
    };
    const readingTools=window.BrevessReadingAgent.createReadingAgentTools({call});const coreTools=M.createAgentTools({session,adapter,projection:S,hooks});const radarTools=window.BrevessRadar.createRadarAgentTools(),tools={definitions:[...coreTools.definitions,...radarTools.definitions,...readingTools.definitions],context:async()=>{if(ui.sharedProject)throw fault('WORKBENCH_SHARED_READ_ONLY','共享课题只读');return {...coreTools.context(),radar:await radarTools.context()};},execute:(name,args)=>name.startsWith('reading_')?readingTools.execute(name,args):name.startsWith('radar_')?radarTools.execute(name,args,{signal:agentRunner?.signal}):coreTools.execute(name,args)},execute=tools.execute;tools.execute=async(name,args)=>{if(ui.sharedProject)throw fault('WORKBENCH_SHARED_READ_ONLY','共享课题只读');if(ui.presentation&&!['read_context','list_projects','get_project','query_library','export_project','read_asset','list_recycle','radar_list','radar_get'].includes(name))throw fault('WORKBENCH_PRESENTATION_READ_ONLY','演示模式只允许平移和缩放');const result=await execute(name,args);await session.drain();ui.scopeKey=null;ui.paneProjectId=undefined;await hydrateAssets();render();return result;};window.__workbenchTools=tools;
    const permissions=M.agentPermissions;let radarGrant=null;
    const owner=()=>session.state.row?.id||null;
    const lifetime=M.createAgentLifetime({getOwner:owner,cancel:()=>agentCancel?.()});let observedProject=owner();r20OwnerChanged=()=>{lifetime.observe();if(observedProject!==owner()){observedProject=owner();if(!agentRunner?.running||agentRunner.signal?.aborted)sourceBridge?.contextChanged();}};
    const checkOwner=()=>lifetime.capture();
    const permissionGuard={acquire:async(name,args,state)=>{const life=lifetime.capture();const grant=await permissions.acquire(name,args,state);lifetime.assert(life);return {...grant,life};},assert:grant=>{lifetime.assert(grant.life);permissions.assert(grant)},withCommit:(grant,fn)=>permissions.withCommit(grant,()=>{lifetime.assert(grant.life);return fn();}),expectOwner:id=>lifetime.expectOwner(id)};
    const agentHooks={...hooks,dataDirectory:async(args,precondition)=>session.withContext(async state=>{const submit=()=>{precondition(state);return call({type:args.operation==='open'?'RESEARCH_WORKBENCH_DATA_DIRECTORY_OPEN':'RESEARCH_WORKBENCH_DATA_DIRECTORY_ENSURE',projectId:state.row.id,target:args.target});};return unpack(await (precondition.commit?precondition.commit(submit):submit()));},{precondition}),importProject:async(args,precondition)=>{const guardedStore={...session.store,importProjects:(entries,options)=>session.store.importProjects(entries,{...options,precondition})};const result=await session.withContext(()=>{session.assertNoProposal();return S.importResearchWorkbenchBundle(guardedStore,args.bundle);},{precondition});await session.reload({precondition:precondition.after||precondition});render();for(const row of result.projects)sync(row.id);return result;},localData:async(args,precondition)=>{let committed=false;const data=M.createAgentLocalData({call:async message=>{const submit=async()=>{precondition?.(session.state);const result=await call(message);if(message.type==='ARTICLE_WORKSPACE_BEGIN_DELETE'&&result?.success)committed=true;return result;};if(message.type==='ARTICLE_WORKSPACE_FINALIZE_DELETE'&&committed)return call(message);await permissions.refresh();return ['ARTICLE_WORKSPACE_SAVE_ASSET','ARTICLE_WORKSPACE_BEGIN_DELETE'].includes(message.type)&&precondition?.commit?precondition.commit(submit):submit();},requestApproval:async preview=>{await permissions.refresh();precondition?.(session.state);return {approved:true,approvalId:preview.approvalId};}});return data.execute(args,{signal:agentRunner?.signal});}};
    const agentCore=M.createAgentTools({session,adapter,projection:S,hooks:agentHooks,permissionGuard});
    const backend=window.BrevessRadar.createIndexedDbRadarBackend();
    const agentRadarStore=window.BrevessRadar.createRadarStore({backend:{transaction:fn=>{const grant=radarGrant;return permissionGuard.withCommit(grant,()=>backend.transaction(raw=>{permissionGuard.assert(grant);return fn(raw);}));}}});
    const agentRadar=window.BrevessRadar.createRadarAgentTools({store:agentRadarStore});
    const catalogDefinitions=window.BrevessWorkbenchOperations.WORKBENCH_OPERATIONS.filter(d=>['query_global_library','read_library_catalog','command_library_catalog'].includes(d.name)).map(({name,description,inputSchema})=>({name,description,inputSchema}));
    const documentTypes=M.createLibraryTypeTools(globalLibraryReader);
    const catalogNames=new Set(catalogDefinitions.map(d=>d.name));let librarySummary=null;
    async function summarizeLibrary(){const r=await globalLibraryReader.query({pageSize:1,scope:'all',includeRadarRead:true});return {scopeCounts:r.scopeCounts,catalogRevision:r.catalogRevision,warnings:r.warnings.map(w=>w.code)};}
    const agentTools={definitions:[...tools.definitions,...catalogDefinitions,...M.libraryTypeDefinitions],
      definitionsFor(task,context){
        if(context.activeModule==='global_library'){
          const otherModule=/(?:课题|假说|组图|雷达|节点|材料库|实验设计|工作区|hypothes|figure|radar|panel|project|workspace|experiment)/i.test(task);
          if(!otherModule&&/(?:文献总库|文献库|非论文网页|跨页研读|文献条目|library|non.paper web)/i.test(task))return [...catalogDefinitions,...M.libraryTypeDefinitions,...readingTools.definitions];
        }
        return this.definitions;
      },redactReceipts:r=>M.compactCatalogReceipts(permissions.redactReceipts(r)),context:async mode=>{
        await permissions.refresh();checkOwner();
        if(!permissions.snapshot().read)return permissions.redactContext({});
        if(mode==='document-types')return {activeModule:'global_library',scope:'literature',permissions:permissions.snapshot()};
        radarGrant=await permissionGuard.acquire('read_context',{});
        const result=ui.library?{activeModule:'global_library',projectId:owner(),revision:session.state.row?.revision||0,
        selection:session.state.selection?.selection,libraryView:{scope:ui.libraryScope,page:ui.libraryPage,query:ui.libraryQuery||''},
        globalLibrary:await (librarySummary ||= summarizeLibrary().catch(e=>{librarySummary=null;throw e;}))}:agentCore.context();
        if(!ui.library){result.activeModule=ui.radar?'radar':scope()?.kind==='figure'?'figure_plan':'hypothesis';
          try{result.radar=await agentRadar.context();}catch(error){permissionGuard.assert(radarGrant);result.radar={available:false,error:error.code||'RADAR_LIBRARY_UNAVAILABLE'};}}
        permissionGuard.assert(radarGrant);return result;},execute:async(name,args)=>{checkOwner();const grant=await permissionGuard.acquire(name,args,session.state);let result;if(catalogNames.has(name)||name==='list_document_types'||name==='fill_document_types'){
        if(ui.sharedProject||ui.presentation&&['command_library_catalog','fill_document_types'].includes(name))throw fault('WORKBENCH_PRESENTATION_READ_ONLY');
        if(name==='list_document_types'){const page=await documentTypes.list(args);permissionGuard.assert(grant);return page;}
        const batch=name==='fill_document_types'?documentTypes.prepare(args):null;
        const response=await window.BrevessLibraryCatalogMcp.execute(batch?'command_library_catalog':name,batch?.request||args,{typePreview:batch?.preview,catalogActions,globalLibraryReader,modal,ui,signal:agentRunner?.signal,assertPermission:()=>permissionGuard.assert(grant)});
        permissionGuard.assert(grant);
        if(!response.changedPaths?.length)return name==='query_global_library'?M.compactLibraryResult(response.data):response.data;
        result=batch?{revision:response.data.revision,updated:batch.preview.length,types:batch.preview}:response.data;librarySummary=null;if(ui.library)await loadGlobalLibrary();
      }else if(name.startsWith('reading_')){permissionGuard.assert(grant);result=await readingTools.execute(name,args);}else if(name.startsWith('radar_')){radarGrant=grant;result=await agentRadar.execute(name,args,{signal:agentRunner?.signal});}else result=await agentCore.execute(name,args);if(grant.required.includes('read'))permissionGuard.assert(grant);await session.drain();ui.scopeKey=null;ui.paneProjectId=undefined;await hydrateAssets();render();return result;}};
    window.__r20AgentTools=agentTools;
    const permissionBar=document.createElement('div');permissionBar.className='r20-agent-permissions';permissionBar.setAttribute('aria-label','Agent 长期操作权限');
    const permissionStatus=document.createElement('p');permissionStatus.className='r20-agent-permission-status';permissionStatus.setAttribute('role','status');
    const renderPermissions=()=>{const saved=permissions.snapshot();for(const button of permissionBar.querySelectorAll('button'))button.setAttribute('aria-pressed',String(saved[button.dataset.permission]));};
    for(const [key,label] of [['read','读取'],['modify','修改'],['delete','删除']]){const button=document.createElement('button');button.type='button';button.dataset.permission=key;button.textContent=label;button.setAttribute('aria-pressed','false');button.onclick=async event=>{if(!event.isTrusted)return;for(const b of permissionBar.querySelectorAll('button'))b.disabled=true;try{const value=!permissions.snapshot()[key];await permissions.set(key,value,true);permissionStatus.textContent='权限已在本机保存，可随时取消。';}catch{permissionStatus.textContent='权限保存失败，操作权限保持关闭；请重新打开侧栏。';}finally{for(const b of permissionBar.querySelectorAll('button'))b.disabled=false;renderPermissions();}};permissionBar.append(button);}
    let bridgeRead=permissions.snapshot().read;permissions.subscribe(()=>{renderPermissions();if(agentRunner?.running)agentRunner.cancel();const next=permissions.snapshot().read;if(next!==bridgeRead){bridgeRead=next;sourceBridge?.contextChanged();}});void permissions.refresh().catch(()=>{});
    const archive=M.createAgentConversations();const conversationScope=()=> 'project:'+(owner()||'global');
    async function conversations({action,id}={}){
      await permissions.refresh();if(!permissions.snapshot().read)return {denied:true};
      const projectScope=conversationScope();if(action==='new'||action==='select'){if(agentStartBusy)throw fault('WORKBENCH_AGENT_BUSY');await archive.select(projectScope,action==='new'?null:id);}
      else if(action!=='list')throw fault('WORKBENCH_AGENT_INVALID_ARGUMENT');
      const list=await archive.list(projectScope);const turns=await archive.read(projectScope,list.current);
      if(projectScope!==conversationScope()||!permissions.snapshot().read)throw fault('WORKBENCH_AGENT_PROJECT_CHANGED');return {...list,turns};
    }
    window.__r20AgentHost={conversations,claim:id=>lifetime.claim(id),release:id=>lifetime.release(id),connect:async args=>{try{const info=await connectAgent(args.providerId,args.model);$('agent-status').textContent=(info.delegated?'客户端接单 · ':args.providerId.startsWith('client:')?'已读取模型 · ':'已连接 · ')+info.label;return {models:info.models,model:info.model,label:info.label,perModel:info.perModel===true,delegated:!!info.delegated};}catch(error){$('agent-status').textContent='Agent 连接未就绪';throw error;}},start:async(args,emit)=>{if(agentStartBusy)throw fault('WORKBENCH_AGENT_BUSY');if(typeof args?.task!=='string'||args.task.length>32000||typeof args.providerId!=='string'||args.providerId.length>160||typeof args.model!=='string'||args.model.length>256)throw fault('WORKBENCH_AGENT_INVALID_ARGUMENT');agentStartBusy=true;let savedTurn=null;const events=[];librarySummary=null;
      const scopeId=conversationScope(),startLease=lifetime.lease;agentEventSink=event=>{const item={type:event.type,...(event.id?{id:event.id}:{}),...(event.name?{name:event.name}:{}),...(event.round?{round:event.round}:{}),...(event.text?{text:event.text}:{}),...(event.success!==undefined?{success:event.success}:{}),...(event.result?{result:Object.fromEntries(['projectId','revision','createdId','recycleId','saved','deleted','alreadyMissing','workspaceGeneration','pendingDiskCleanup','permission'].filter(k=>event.result[k]!==undefined).map(k=>[k,event.result[k]]))}:{}),...(event.error?{error:{code:event.error.code,...(event.error.details?.committed?{details:{committed:true,commits:event.error.details.commits}}:{})}}:{})};emit(item);if(['message','round','tool_start','tool_result','completed','cancelled','error'].includes(item.type))events.push(item);};
      try{await permissions.refresh();const allowed=permissions.snapshot().read;const id=allowed?args.threadId:null;
        const previous=id?M.agentConversationContext(await archive.read(scopeId,id)):[];
        if(scopeId!==conversationScope()||allowed!==permissions.snapshot().read)throw fault('WORKBENCH_AGENT_PROJECT_CHANGED');
        if(allowed)savedTurn=await archive.begin(scopeId,id,args.task,args.providerId,args.model);
        if(scopeId!==conversationScope()||allowed!==permissions.snapshot().read)throw fault('WORKBENCH_AGENT_PROJECT_CHANGED');
        const result=await agentStart({...args,startLease,threadId:savedTurn?.thread,previous});return {threadId:savedTurn?.thread,status:result?.status,error:result?.error?{code:result.error.code}:undefined};
      }finally{try{if(savedTurn)await archive.finish(savedTurn,events,events.at(-1)?.type||'interrupted');}finally{agentStartBusy=false;agentEventSink=()=>{};}}},cancel:()=>{agentCancel?.();return {cancelled:true};},permissions,get allowHistory(){return permissions.snapshot().read;},get projectId(){return owner();},get label(){return permissions.snapshot().read?(project()?.name||'课题工作台'):'课题工作台';}};
    window.__r20AgentPermissionBar={permissionBar,permissionStatus};

    agentPanel=M.createAgentPanel({container:$('agent-panel'),connect:connectAgent,cancel:agentCancel=()=>{agentStartGeneration++;agentRunner?.cancel();},onStatus:text=>$('agent-status').textContent=text,start:agentStart=async({task,providerId,model,reasoningEffort,connectionInfo,threadId,previous=[],startLease=lifetime.lease})=>{
      const taskId=lifetime.begin(startLease);const generation=++agentStartGeneration,checkStart=()=>{if(ui.sharedProject)throw fault('WORKBENCH_SHARED_READ_ONLY','共享课题只读');if(generation!==agentStartGeneration)throw fault('CANCELLED','Agent 已停止，未开始新的模型任务');};checkStart();commitPropertyInput();await session.drain();checkStart();const latest=await connectAgent(providerId,model);checkStart();const entry=latest.models.find(m=>m.id===model);if(!entry)throw fault('WORKBENCH_AGENT_MODEL_UNAVAILABLE','所选模型已不可用，请重新检查连接');
      documentTypes.reset();librarySummary=null;
      const effort=BrevessAgentConnections.checkEffort(entry,reasoningEffort);
      const typeTask=M.libraryTypeTask(task,ui.library);
      agentRunner=M.createAgentRunner({
        tools:typeTask?M.typeTaskTools(agentTools):agentTools,
        ...(typeTask?{maxIdleRounds:1,systemInstructions:M.libraryTypeInstructions}:{}),
        transport:latest.transport,approveChanges:changes=>globalThis.confirm(
        'Agent 请求更改已有研究资料。请核对目标与改动后确认。\n\n'+changes.map(call=>call.name+' '+JSON.stringify(call.args).slice(0,600)).join('\n')
      ),onEvent:event=>agentEventSink(event)});return agentRunner.run(task,{providerId,model,reasoningEffort:effort,profileId:latest.profileId,previous,conversationKey:'workbench-agent:'+(threadId||crypto.randomUUID()),conversationLabel:permissions.snapshot().read?(project()?.name||'课题工作台'):'课题工作台'}).finally(()=>lifetime.end(taskId));
    }});
    window.__r20AgentContainer=$('agent-panel');$('agent-panel').querySelector('[data-agent-permissions]').append(permissionBar,permissionStatus);
    let hostRetry=null,hostAttempts=0;
    const reconnectSource=()=>{
      clearTimeout(hostRetry);
      if(!sourceClosed)hostRetry=setTimeout(connectSource,Math.min(300*2**Math.min(hostAttempts++,5),8000));
    };
    const connectSource=async()=>{
      if(sourceClosed)return;
      try{
        const tab=await chrome.tabs.getCurrent();
        if(sourceClosed)return;
        workbenchOwnerTab=tab;
        sourceBridge=BrevessR20AgentBridge.connectSource({connect:()=>chrome.runtime.connect({name:Number.isInteger(tab?.id)?'r20-agent-host:'+tab.id:'r20-agent-host'}),host:window.__r20AgentHost,onDisconnect:reconnectSource,onRegistered:()=>{hostAttempts=0;}});
      }catch{reconnectSource();}
    };
    void connectSource();
    window.addEventListener('pagehide',()=>{sourceClosed=true;clearTimeout(hostRetry);lifetime.dispose();sourceBridge?.close();},{once:true});
    window.addEventListener('beforeunload',()=>{sourceClosed=true;clearTimeout(hostRetry);lifetime.dispose();sourceBridge?.close();agentRunner?.cancel();});
  }

  function splitter(id,property,calculate){$(id).onpointerdown=e=>{if(id==='property-split'&&(ui.libraryCollapsed||ui.inspectorCollapsed))return;e.preventDefault();commitPropertyInput();const start={x:e.clientX,y:e.clientY,value:parseFloat(getComputedStyle(document.documentElement).getPropertyValue(property))},move=e=>document.documentElement.style.setProperty(property,calculate(e,start));const up=()=>{document.removeEventListener('pointermove',move);document.removeEventListener('pointerup',up);if(project())run(()=>savePanePatch({[property]:getComputedStyle(document.documentElement).getPropertyValue(property)}));};document.addEventListener('pointermove',move);document.addEventListener('pointerup',up,{once:true});};}
  splitter('left-split','--left',(e,s)=>Math.max(125,Math.min(innerWidth-$('right').getBoundingClientRect().width-58,s.value+e.clientX-s.x))+'px');splitter('right-split','--right',(e,s)=>Math.max(200,Math.min(innerWidth-$('directory').getBoundingClientRect().width-58,s.value-e.clientX+s.x))+'px');splitter('property-split','--library',(e,s)=>Math.max(28,Math.min(72,s.value+(e.clientY-s.y)/$('right').clientHeight*100))+'%');
  run(async()=>{session=M.createSession(projectStore,{onChange:()=>{r20OwnerChanged();scheduleRender();},onStatus:status,sync,writeGuard:()=>{if(ui.sharedProject)throw Error('共享课题为只读，请先返回我的课题。');if(ui.presentation)throw Object.assign(Error('演示模式只允许平移和缩放'),{code:'WORKBENCH_PRESENTATION_READ_ONLY'});}});await session.init();window.__workbenchRuntime={session,ui,project,focusReviewTarget:async (owner,h,id)=>{
    if(project()?.id!==owner||!project().hypotheses.some(row=>row.id===h&&[...row.nodes,...row.edges].some(v=>v.id===id)))throw Error("原关系已变更，请重新核对");
    hypothesisStudio?.focusTarget(owner,h,id);
    await navigate({mode:"hypothesis",hypothesisId:h,planId:null,figureId:null});
  },sel,scope,navigate,render,strip:renderStrip,modal,toast,adapter,catalogStore,catalogActions,attachmentStore,globalLibraryReader,loadGlobalLibrary,renderLibraryView,renderLibraryDetail,openLibraryUse,openLibraryInMaterial,selectMaterialPaper,loadMaterialPaper,renderResources,editMaterialLink,editEdgeKind,libraryTransfer:{export:buildLibraryTransfer,import:importLibraryTransferBundle}};initAgent();initSharedProjects();render();await hydrateAssets();if(window.chrome?.runtime?.id){await loadLibrary();run(checkSources);if(project())status((await session.store.getSyncStatus(project().id)).state);else status('empty');}else status('请从 BREVESS 扩展入口打开');await openLibraryHash();surfaceHashReady=true;syncWorkbenchSurfaceHash();});
  async function openLibraryHash(){
    if(!session?.state)return;
    if(S.isPaperMergeFragment(location.hash)&&window===window.top&&globalThis.chrome?.storage?.session){
      const key=location.hash.slice(1);
      const request=(await chrome.storage.session.get(key))[key];
      if(key!==location.hash.slice(1))return;
      await chrome.storage.session.remove(key);
      window.history.replaceState(window.history.state,'',location.pathname+location.search);
      if(!request?.workspaceId||!Number.isSafeInteger(request.workspaceGeneration))return toast('单篇请求已失效，请重新选择。');
      const open=()=>mergePaper({source:request,selection:request.selection,fromArticle:true});
      if(project())return open();
      return nameDialog('新建课题以预览单篇图','未命名课题',async name=>{
        await session.create(M.project(name));ui.scopeKey=null;render();
        setTimeout(open,0);
      },'','保存课题');
    }
    if(location.hash==='#radar'){ui.library=false;ui.radar=true;render();return;}
    if(location.hash!=='#library')return;
    if(window===window.top && globalThis.chrome?.storage?.session && chrome.tabs?.getCurrent){
      const tab=await chrome.tabs.getCurrent();
      if(tab?.id!=null){
        const key='brevess:radar-queue:'+tab.id;
        const request=(await chrome.storage.session.get(key))[key];
        if(request){
          await chrome.storage.session.remove(key);
          ui.library=false;ui.radar=true;render();
          const saved=await window.BrevessProjectReadingQueue.add(request.radar,request.revision,request.paper,request.score);
          if(saved)await window.BrevessProjectReadingQueue.show(saved);
          return;
        }
      }
    }
    sharedProjectsUI?.close();ui.presentation=false;ui.radar=false;ui.contentPlan=false;ui.progress=false;ui.library=true;ui.libraryPage=1;render();await loadGlobalLibrary();
  }
  window.addEventListener('hashchange',()=>run(openLibraryHash));
  S.onInterfaceLanguageChange?.(()=>{if(session){renderCanvas();if(ui.library)renderLibraryView();}});
})();

// Keep context menus anchored in viewport coordinates outside toolbar overflow.
(()=>{function position(details){const box=details.querySelector(':scope > div'),anchor=details.querySelector('summary');if(!box||!anchor)return;const r=anchor.getBoundingClientRect();const width=document.documentElement.clientWidth,w=Math.min(box.scrollWidth,width-20);details.style.setProperty('--r22-menu-left',Math.max(10,Math.min(r.left,width-w-10))+'px');details.style.setProperty('--r22-menu-top',Math.max(10,Math.min(r.bottom+4,innerHeight-150))+'px');details.style.setProperty('--r22-menu-height',Math.max(100,innerHeight-Math.max(10,Math.min(r.bottom+4,innerHeight-150))-10)+'px');}
document.addEventListener('toggle',e=>{if(e.target.matches?.('#contextbar details.menu,.brandbar details.menu')&&e.target.open)position(e.target);},true);
window.addEventListener('resize',()=>document.querySelectorAll('#contextbar details.menu[open],.brandbar details.menu[open]').forEach(position));
document.getElementById('contextbar')?.addEventListener('scroll',()=>document.querySelectorAll('#contextbar details.menu[open],.brandbar details.menu[open]').forEach(position));})();

// Menus dismiss like native application menus, including keyboard use.
document.addEventListener('click',event=>{document.querySelectorAll('.brandbar details.menu[open],#plan-actions details.menu[open]').forEach(menu=>{if(!menu.contains(event.target))menu.open=false;});});
document.addEventListener('keydown',event=>{if(event.key!=='Escape'||document.querySelector('dialog[open]'))return;const menu=document.querySelector('.brandbar details.menu[open],#plan-actions details.menu[open]');if(menu){menu.open=false;menu.querySelector('summary')?.focus();event.preventDefault();}},true);
