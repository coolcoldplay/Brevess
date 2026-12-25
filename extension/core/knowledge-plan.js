// Reviewed local findings have no dependency on a text or vision provider.
// Append only. Existing instances, material bindings and routed edges survive.
(function(root) {
  'use strict';
  const uid=()=>root.crypto.randomUUID();
  const labels={apply:'施加',remove:'去除',present:'存在',increase:'↑',decrease:'↓',noDifference:'无显著差异',unknown:'?'};
  const label=p=>p.attribute+(labels[p.change]||'?');
  function build(draft,catalog) {
    const C=root.SciLLM, A=root.BrevessFigureStudio, S=root.MechanismStudio, P=C.mechanismPlan;
    const view={...C.createMechanismCanvasView(draft),materialFigures:draft.figures};
    const graph=A.project(view), cat=P.catalog(draft);
    const rows=root.BrevessKnowledgeProjection.projectEvidence({workspaceId:'paper',assets:[
      {relativePath:'figures/workspace-draft.json',content:draft}]},catalog);
    const prior={nodes:graph.nodes.length,edges:graph.edges.length,bindings:graph.bindings.length};
    const used=new Set(), links=[], ids=new Map();
    const heights=[40,40];
    const right=Math.max(0,...graph.nodes.map(n=>n.x+n.width+80));
    function instance(p,col) {
      const key=JSON.stringify([p.entityId,p.qualifiers]);
      if (ids.has(key)) return ids.get(key);
      const old=graph.nodes.filter(n=>n.entityId===p.entityId &&
        JSON.stringify(n.qualifiers||{})===JSON.stringify(p.qualifiers));
      if (old.length>1) throw Error('存在多个同限定实例，请先指明不同限定 · '+p.name);
      const name=p.name;
      const node=old[0]||{id:uid(),label:name,entityId:p.entityId,entityName:p.name,
        entityType:catalog.entities.find(e=>e.entityId===p.entityId).type,qualifiers:p.qualifiers,
        sizeMode:'auto',...S.fittedNodeSize(name),x:right+36+col*390,y:heights[col]};
      if (!old.length) {graph.nodes.push(node);heights[col]+=node.height+150;}
      ids.set(key,node);
      return node;
    }
    const warnings=[];
    for (const row of rows) {
      const c=row.claim, ref=[...cat.refs].find(([,s])=>s.id===row.resourceId)?.[0];
      if (!ref || !row.reviewed || !c?.from.entityId || !c.to.entityId || c.relation==='hypothesis') continue;
      const from=instance(c.from,0),to=instance(c.to,1);
      if (from===to && c.from.attribute===c.to.attribute) throw Error('自环需要两个不同属性');
      const association=['association','unknown'].includes(c.relation)||['noDifference','unknown'].includes(c.to.change);
      const text=label(c.from)+(association?' ↔ ':' → ')+label(c.to);
      const detail=[c.baseline&&'对照 '+c.baseline,...Object.values(c.conditions),row.observation].filter(Boolean).join(' · ').slice(0,380);
      let edge=graph.edges.find(e=>e.knowledgeClaim?.claimId===c.claimId && e.from===from.id && e.to===to.id);
      if (edge && graph.bindings.some(b=>b.edgeId===edge.id && b.sourceId===row.resourceId)) continue;
      if (!edge) {
        edge={id:uid(),from:from.id,to:to.id,name:text,claim:detail,knowledgeClaim:c,polarity:'neutral',
          endMarker:association?'none':'open',lineStyle:'solid',evidenceLayout:'row',evidenceLimit:2};
        graph.edges.push(edge);
      }
      const grade=['sufficient','necessary','both'].includes(c.strength)?c.strength:'related';
      graph.bindings.push({id:uid(),edgeId:edge.id,sourceId:row.resourceId,obsId:'finding',stance:'support',
        sourceKey:row.sourceKey,sourceBlockId:row.blockId,sourceClaimId:c.claimId,knowledgeClaim:c,
        types:grade==='both'?['sufficient','necessary']:[grade],note:detail.slice(0,240)});
      used.add(ref);
    }
    if (graph.bindings.length===prior.bindings) throw Error('没有可新增的已核查命题。请在证据块中核对两端实体和属性。');
    const command=A.command(view,graph);
    const next=C.applyMechanismCanvasCommand(draft.mechanismChain,command,{figures:draft.figures});
    const result=A.project({...view,...C.createMechanismCanvasView({...draft,mechanismChain:next})});
    if (result.bindings.length!==graph.bindings.length || result.edges.length!==graph.edges.length ||
        result.edges.slice(prior.edges).some((e,i)=>e.knowledgeClaim?.claimId!==graph.edges[prior.edges+i].knowledgeClaim.claimId))
      throw Error('图证或命题未能完整绑定，请核对后重试');
    for (const e of result.edges) {
      const title=id=>result.nodes.find(n=>n.id===id)?.label;
      const evidence=result.bindings.filter(b=>b.edgeId===e.id).map(b=>[
        [...cat.refs].find(([,s])=>s.id===b.sourceId)?.[0]||'来源待核',b.types.length===2?'both':b.types[0]||'related']);
      links.push({from:title(e.from),to:title(e.to),label:e.name,kind:e.endMarker==='none'?'association':'direction',evidence});
    }
    const unused=Object.fromEntries(cat.rows.filter(r=>!used.has(r.ref)).map(r=>[r.ref,'已在图中或尚无可加入的已核命题']));
    return {graph:result,command,summary:{links,prior,append:true,spine:[],warnings,
      thesis:'本地生成 · 新增 '+(result.edges.length-prior.edges)+' 条关系，引用 '+used.size+' 个证据块。保留现有画布。',
      limits:'仅采用本篇已核对且已匹配实体的命题。平行结果不构成因果链。',coverage:{unused,withoutBlocks:cat.withoutBlocks}}};
  }
  function attach(actions,draft,context) {
    if (!draft || !Object.values(draft.figures||{}).some(f=>f.evidenceBlocks?.some(b=>b.knowledge?.some(r=>r.editedAt&&!r.deleted)))) return;
    const button=document.createElement('button');
    button.type='button';button.id='local-knowledge-plan';
    button.className='side-panel-tool-button';button.setAttribute('aria-label','本地成图');button.textContent='图⁺';button.style.fontSize='12px';button.title='按本篇已核命题生成图表梳理预览';
    actions.prepend(button);
    button.onclick=async event=>{
      if (!event.isTrusted || button.disabled) return;
      button.disabled=true;
      try {
        const P=root.SciLLM.mechanismPlan, paper=P.catalog(draft);
        const identity=paper.identity;
        const c=await P.prepareKnowledge(paper,{readOnly:true});
        const assertCurrent=()=>{
          if (!isCurrentFigureWorkspaceEditContext(context) || activePanelTabContext.pageAccess==='ai' ||
            mechanismWorkspaceDraft()?.revision!==draft.revision || P.catalog(mechanismWorkspaceDraft()).identity!==identity)
            throw Error('论文或图证已变更，请重开预览');
        };
        assertCurrent();
        const built=build(draft,c);
        if (!await root.SciLLM.reviewMechanismPlan(document,built,new AbortController().signal,true)) return;
        const current=await root.BrevessKnowledge.catalogForEndpoints([],{register:false});
        if (current.revision!==c.revision) throw Error('目录已变更，请重开预览');
        assertCurrent();
        const receipt=await mechanismActionCoordinator.run({type:'apply_mechanism_canvas_command',
          command:built.command,expectedRevision:draft.revision},context,{assertCurrent});
        if (!receipt?.success||receipt.stale||receipt.draft.revision!==draft.revision+1||!P.verify(built.graph,receipt.draft))
          throw Error('未能核实画布保存结果，请回读图表');
        showStatus('图表梳理已保存并核对','success');
        openMechanismChainWorkspace();
      } catch(e) {showStatus(e.message,'error');}
      finally {button.disabled=false;}
    };
  }
  root.BrevessLocalPlan={build,attach};
})(globalThis);
