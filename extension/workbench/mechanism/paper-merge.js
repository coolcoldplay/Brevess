(function(root,factory){
  const local=typeof module==='object'&&module.exports;
  const api=factory(local?require('../model.js'):root.Workbench,
    local?require('./project-adapter.js'):root.BrevessProjectMechanism,
    local?require('../../core/mechanism-canvas-model.js'):root.SciLLM);
  if(local)module.exports=api;
  else root.BrevessPaperMerge=api;
})(globalThis,function(M,A,C){
  'use strict';
  const norm=s=>String(s||'').trim().normalize('NFKC').toLowerCase();
  const serial=value=>JSON.stringify(value,(_,v)=>v&&typeof v==='object'&&!Array.isArray(v)
    ?Object.fromEntries(Object.keys(v).sort().map(k=>[k,v[k]])):v);
  const eq=(x,y)=>serial(x)===serial(y);
  const same=(a,b)=>a?.workspaceId===b.workspaceId&&a?.workspaceGeneration===b.workspaceGeneration;
  const origins=obj=>[obj.paperOrigin,...(Array.isArray(obj.paperMatches)?obj.paperMatches:[])].filter(Boolean);
  const val=v=>typeof v==='string'?v:v?.value||'';
  const pick=(item,keys)=>Object.fromEntries(keys.filter(k=>item?.[k]!==undefined).map(k=>[k,item[k]]));
  const entityFields=['entityId','entityType','entityName','qualifiers'];
  // AI plans store attribute pairs in the label. Preserve those and signed
  // feedback accepted by the paper editor without inventing a reviewed claim.
  function validLoop(e){
    if(e.from!==e.to)return false;
    if(!e.knowledgeClaim)return C.mechanismAttributeLoop(e.label)||['positive','negative'].includes(e.polarity);
    if(/→|↔|->/u.test(e.label)&&!C.mechanismAttributeLoop(e.label))return false;
    const from=String(e.knowledgeClaim.from?.attribute||'').trim(),to=String(e.knowledgeClaim.to?.attribute||'').trim();
    return from&&to&&from!==to;
  }
  const typeNames={association:'相关',intervention:'干预',estimate:'估算',hypothesis:'待检',comparison:'参照'};
  const statement=c=>[typeNames[c.kind],c.summary||c.condition,c.species,c.compartment,c.time,
    c.treatment,c.control&&'对照 '+c.control,c.endpoint,c.operation,c.response,c.limit].filter(Boolean).join(' · ');
  function prepare({resources,doc}){
    const rows=M.versionedResources(resources.filter(r=>!r.sourceMismatch),doc.title);
    const canvas=rows.find(r=>r.type==='fragment'&&r.source?.resourceId==='mechanism-canvas');
    const origin=canvas?.source||rows[0]?.source;
    if(!origin?.workspaceId||!origin.workspaceGeneration||rows.some(r=>!same(r.source,origin)))throw Error('单篇工作区不可用或版本不一致');
    const {workspaceId,workspaceGeneration}=origin;
    const owner={workspaceId,workspaceGeneration};
    const bib=JSON.parse(JSON.stringify({...doc,...owner,id:JSON.stringify([workspaceId,workspaceGeneration])}));
    const view=canvas?.data||{},studio=view.drawing?.studio||{},materials=new Map();
    const blocks=new Map((view.sources||[]).map(s=>[s.id,s]));
    const whole=new Map((view.wholeFigureSources||[]).map(s=>[s.id,s]));
    const figures=new Map(rows.filter(r=>r.type==='figure').map(r=>[r.figureId,r]));
    const reasons=new Map((studio.unlinked||[]).map(r=>[r.sourceId,r.reason]));
    for(const row of rows){
      if(row===canvas)continue;
      const f=figures.get(row.figureId),fig=f?.sourceSnapshot?.inventory||f?.data||{};
      const key=row.type==='figure'?'fig:'+row.figureId:row.type==='panel'?'panel:'+row.figureId+':'+row.panelId:
        row.type==='block'?row.figureId+'::'+row.blockId:row.type==='paper'?'paper':'text:'+row.source.resourceId;
      if(materials.has(key))throw Error('素材标识重复，需先核对单篇材料');
      const s=A.sourceFromRow({...row,supplemental:fig.isSupplemental},bib,fig.figureLabel||fig.label||row.figureId);
      // Automatic evidence groups keep direct observations and methods on
      // their panels. Use the same projection as the saved paper canvas.
      const block=row.type==='block'&&blocks.get(key);
      if(block){
        s.method=block.method||'';
        s.observations[0].text=block.observation||'';
      }
      if(row.type==='figure'&&whole.has(key)){
        const source=whole.get(key);
        s.locator=source.panelLabel;
        s.summary=source.conclusion||source.observation;
        s.observations[0].text=source.observation;
        s.observations[0].inference=source.conclusion;
        s.contentFingerprint=source.contentFingerprint;
      }
      if(row.type==='fragment'){
        const text=val(row.data.text)||val(row.data.content)||row.detail;
        s.kind='text';s.title=text.slice(0,100)||row.title;s.locator='正文 '+row.source.resourceId;
        s.summary=text;s.observations[0].text=text;
      }
      // Never capture the draft, raw article, image bytes, or neighbouring paragraphs.
      const resource={...s.origin,id:row.id,type:row.type,title:s.title,subtitle:bib.title,
        bibliography:bib,mechanismSource:s,detail:s.summary,availability:'local'};
      materials.set(key,{key,resource,reason:reasons.get(key)||'',used:0});
    }
    const nodes=(view.nodes||[]).map(n=>{
      const style=studio.nodes?.find(x=>x.id===n.id);
      return {...n,...pick(style,[...entityFields,'locked','color','sizeMode']),...(n.pinned?{layoutPinned:true}:{}),caption:style?.caption||'',parentId:style?.parentId||'',
        refs:(studio.nodeMaterials||[]).filter(r=>r.nodeId===n.id)};
    });
    const edges=(view.edges||[]).map(e=>{
      const style=studio.edges?.find(x=>x.id===e.id);
      const refs=C.mechanismCanvasEvidence(view,e).map(b=>b.kind==='figure'?b:
        {...b,sourceId:b.blockId?b.figureId+'::'+b.blockId:'panel:'+b.figureId+':'+b.panelIds?.[0]})
        .map(r=>({...r,edgeId:e.id,stance:style?.notes?.find(n=>n.id===r.id)?.stance,note:style?.notes?.find(n=>n.id===r.id)?.note||r.note||''}));
      return {...e,...pick(style,['knowledgeClaim','labelFraction']),context:e.context||{},lineStyle:style?.lineStyle,endMarker:style?.endMarker,refs};
    });
    for(const row of [...nodes,...edges])for(const ref of row.refs){
      const item=materials.get(ref.sourceId);
      if(item&&!ref.unresolved)item.used++;
    }
    return {owner,doc:bib,materials,nodes,edges,canvasRevision:view.revision,revision:origin.revision,
      version:JSON.stringify(rows.filter(r=>r.type==='paper'||r===canvas||r.type==='figure').map(r=>r.id).sort())};
  }

  // The reader returns excerpts, never writable annotation IDs. Keep this
  // provenance separate from the figure's raw data and from the active paper.
  const scopes={notes:'笔记',remarks:'备注',annotations:'批注',highlights:'划线',figures:'解图或图注',chat:'问答'};
  function sourceIndex(entries){
    const map=new Map();
    for(const {source,doc} of entries){
      if(source.inventoryOnly||!source.workspaceId||!source.workspaceGeneration)continue;
      const {workspaceId,workspaceGeneration}=source;
      const bib={...doc,workspaceId,workspaceGeneration,id:JSON.stringify([workspaceId,workspaceGeneration])};
      const prev=map.get(workspaceId);
      map.set(workspaceId,prev===undefined||eq(prev,bib)?bib:null);
    }
    return map;
  }
  async function addNotes(input,hits,{entries=[],cross=false,query=''}={}){
    const added=[],index=sourceIndex(entries);
    for(const hit of hits){
      const id=hit.sourceWorkspaceId;
      if(!hit.text||!Object.hasOwn(scopes,hit.scope))continue;
      if(cross?id===input.owner.workspaceId:id!==input.owner.workspaceId)continue;
      const bib=cross?index.get(id):input.doc;
      if(!bib)continue;
      const bytes=new TextEncoder().encode(JSON.stringify([bib.id,hit.label,hit.text]));
      const digest=new Uint8Array(await crypto.subtle.digest('SHA-256',bytes));
      const key='excerpt:'+Array.from(digest,x=>x.toString(16).padStart(2,'0')).join('');
      if(input.materials.has(key))continue;
      const s={id:key,docId:bib.id,kind:'text',title:hit.label||'读者记录',locator:scopes[hit.scope]+'摘录',summary:hit.text,
        hints:[],observations:[{id:'finding',condition:'阅读摘录，待核实',text:hit.text,inference:''}]};
      input.materials.set(key,{key,used:0,excerpt:{query,cross,hit},resource:{id:key,type:'fragment',title:s.title,bibliography:bib,
        mechanismSource:s,detail:hit.text,availability:'snapshot'}});
      added.push(key);
    }
    return added;
  }
  async function searchNotes(adapter,query,cross){
    const selected=cross?Object.keys(scopes):['notes','remarks','annotations','highlights'];
    const result=await adapter.searchReadingLibrary({query,operator:'contains',scopes:selected});
    return result.hits.flatMap(row=>(row.snippets||[]).filter(hit=>hit.sourceWorkspaceId===row.workspaceId));
  }
  async function checkNotes(adapter,items,entries){
    const index=sourceIndex(entries),cache=new Map();
    for(const {excerpt,resource} of items){
      if(!excerpt)continue;
      const {query,cross,hit}=excerpt,bib=resource.bibliography;
      const doc=index.get(hit.sourceWorkspaceId);
      if(!doc||!same(doc,bib)||['doi','pmid','articleVersion','title'].some(k=>norm(doc[k])!==norm(bib[k])))
        throw Error('摘录来源或版本已变化，请重新检索。');
      const key=JSON.stringify([query,cross]);
      if(!cache.has(key))cache.set(key,await searchNotes(adapter,query,cross));
      if(!cache.get(key).some(x=>x.sourceWorkspaceId===hit.sourceWorkspaceId&&x.scope===hit.scope&&
        x.label===hit.label&&x.text===hit.text))throw Error('已选摘录已变更或删除，请重新检索。');
    }
  }
  function preview(base,input,options={}){
    const {owner,nodes,edges,materials,doc,revision}=input;
    const {hypothesisId,name='',update=false,pairs=new Map(),attachTo='',sourceTarget}=options;
    // The preview is read-only except for the target graph, its links and
    // newly captured resources. Do not copy every embedded image on every keypress.
    // The batch caller already owns an isolated draft. Avoid deep-copying
    // the growing graph and every prior citation once per incoming paper.
    const project=options.batchDraft?base:{...base,hypotheses:base.hypotheses.map(h=>h.id===hypothesisId?M.clone(h):h)};
    if(!options.batchDraft&&base.resources)project.resources=[...base.resources];
    if(!options.batchDraft&&base.materialLinks)project.materialLinks=base.materialLinks.map(l=>l.hypothesisId===hypothesisId?M.clone(l):l);
    const h=hypothesisId?project.hypotheses.find(h=>h.id===hypothesisId):M.hypothesis(name.trim()||doc.title);
    if(!h)throw Error('目标假说已移除');
    if(!hypothesisId)project.hypotheses.push(h);
    const oldNodes=[...h.nodes],oldEdges=[...h.edges];
    for(const obj of [...oldNodes,...oldEdges])for(const src of origins(obj)){
      if(!same(src,owner))continue;
      if(['doi','pmid','articleVersion'].some(k=>src[k]&&doc[k]&&norm(src[k])!==norm(doc[k])))
        throw Error('同一工作区的论文标识或版本发生变化，请分别保存到其他假说。');
    }
    const resources=project.resources||=[], links=project.materialLinks||[];
    const alerts=new Set(),diff=new Set(),conflicts=new Set(),counts={nodes:0,edges:0,reused:0,linked:0,updated:0,recorded:0};
    const selected=new Set(options.nodes??nodes.map(n=>n.id)),wanted=new Set(options.edges??edges.map(e=>e.id));
    const chosen=edges.filter(e=>wanted.has(e.id));
    for(const e of chosen){selected.add(e.from);selected.add(e.to);}
    const nodeMap=new Map(),edgeMap=new Map(),touched=new Set(),review=new Set();
    function flag(link,tag){
      if(link.stance!=='neutral'){
        link.paperPreviousStance=link.stance;
        link.stance='neutral';
      }
      link.needsReview=true;
      link.evidenceTags=[...new Set([...(link.evidenceTags||[]),tag])];
    }
    function find(items,id){
      const matches=items.filter(o=>origins(o).some(r=>same(r,owner)&&r.id===id));
      if(matches.length>1)throw Error('同一来源对应多个对象，请先核对重复副本');
      return matches[0];
    }
    function keep(obj,key,fields,origin,description){
      counts.reused++;
      const local=origins(obj).find(r=>same(r,owner)&&r.id===key);
      if(local!==obj.paperOrigin||!local?.base){
        if(!eq(local?.base,fields))alerts.add(description+' · 已人工对应，保留课题解释');
        return;
      }
      const edited=Object.keys(fields).some(k=>!eq(obj[k],local.base[k]));
      const changed=!eq(local.base,fields)||!eq(local.context,origin.context)||local.parentId!==origin.parentId;
      if(edited||changed)review.add(obj.id);
      if(edited)conflicts.add(description+' · 课题已有独立修改，保留原值');
      if(!changed)return;
      diff.add(description+' · 来源修改，原为 '+(local.base.claim||local.base.label||'未命名')+' '+(local.base.condition||''));
      if(update&&!edited){
        Object.assign(obj,fields,{paperOrigin:origin});counts.updated++;
        const affected=new Set([obj.id,...oldEdges.filter(e=>e.source===obj.id||e.target===obj.id).map(e=>e.id)]);
        for(const link of links)if(link.hypothesisId===h.id&&affected.has(link.targetId))flag(link,'来源更新待核');
      }
    }
    function capture(item){
      const r=item.resource;
      const existing=resources.find(v=>v.id===r.id||v.originalId===r.id&&eq(v.source,r.source)||
        r.source&&v.type===r.type&&v.mechanismSource&&eq(v.source,r.source));
      if(existing){
        if(!eq(existing.source,r.source)||!r.source&&existing.detail!==r.detail)throw Error('课题内存在不同来源的同编号材料');
        return existing;
      }
      resources.push(M.clone(r));project.resources=resources;
      return r;
    }
    function bind(targetType,target,ref,c={}){
      const item=materials.get(ref.sourceId);
      if(!item||ref.unresolved){alerts.add('未挂接 · '+ref.sourceId+' 失效或缺失');return;}
      const r=item.resource,src=r.mechanismSource;
      const old=links.filter(l=>l.hypothesisId===h.id&&l.targetType===targetType&&l.targetId===target.id);
      const judgment={stance:c.stance||'unknown',types:ref.types||[],note:ref.note||'',needsReview:!!ref.needsReview};
      const stanceLabel={support:'建议支持',against:'建议反对',limit:'限定'}[c.stance];
      const tags=[...(ref.types||[]).map(t=>({necessary:'必要',sufficient:'充分',related:'相关'})[t]||t),
        ...(stanceLabel? [stanceLabel]:[])];
      const stale=review.has(target.id)||review.has(target.source)||review.has(target.target);
      const existing=old.find(l=>l.resourceId===r.id||r.source&&eq(l.sourceSnapshot,r.source)||!r.source&&resources.some(v=>v.id===l.resourceId&&v.originalId===r.id));
      if(existing){
        if(existing.paperJudgment&&!eq(existing.paperJudgment,judgment))diff.add(src.locator+' · 判断变化，保留课题解释');
        if(targetType==='edge'&&existing.paperBinding)options.onBinding?.(target,existing,ref);
        return;
      }
      const prior=old.filter(l=>r.source&&same(l.sourceSnapshot,owner)&&l.sourceSnapshot?.resourceId===r.source.resourceId);
      if(prior.length){
        diff.add(src.locator+' · 材料版本变化');
        if(!update||prior.length!==1||!prior[0].paperBinding){
          alerts.add(src.locator+' · 保留原引用');return;
        }
        const l=prior[0];l.resourceId=capture(item).id;l.sourceSnapshot=r.source;
        const oldTags=new Set(l.paperTags||[]);
        l.evidenceTags=[...(l.evidenceTags||[]).filter(t=>!oldTags.has(t)),...tags];
        l.paperJudgment=judgment;l.paperTags=tags;
        flag(l,'材料更新待核');
        counts.updated++;return;
      }
      const needsReview=stale||ref.needsReview||!['support','against'].includes(c.stance)||target.paperOrigin?.id!==ref.edgeId&&targetType==='edge';
      const role=['origin','definition','framework','example'].includes(ref.role)?ref.role:'background';
      const link=M.materialLink({hypothesisId:h.id,targetType,targetId:target.id,
        resourceId:capture(item).id,sourceKind:'library',sourceSnapshot:r.source,
        materialType:r.type==='block'?'evidence-block':['panel','figure'].includes(r.type)?r.type:'paper',
        stance:needsReview?'neutral':c.stance==='against'?'oppose':'support',note:ref.note||''});
      link.paperBinding=true;link.paperJudgment=judgment;link.paperTags=tags;
      if(targetType==='node')link.materialRole=role;
      link.evidenceTags=tags;
      if(stale||ref.needsReview)flag(link,'待复核');
      if(ref.needsReview)alerts.add(src.locator+' · 原挂接待核');
      links.push(link);project.materialLinks=links;counts.linked++;
      if(targetType==='edge')options.onBinding?.(target,link,ref);
    }
    const origin=(row,base)=>({...owner,id:row.id,revision,doi:doc.doi||'',pmid:doc.pmid||'',title:doc.title,
      articleVersion:doc.articleVersion||'',base,...(row.context?{context:row.context}:{parentId:row.parentId})});
    const group=nodes.filter(n=>selected.has(n.id));
    const shift=oldNodes.length&&group.length?Math.max(...oldNodes.map(n=>M.rect(n).y+M.rect(n).h))+160-Math.min(...group.map(n=>n.y)):0;
    for(const n of group){
      let out=find(oldNodes,n.id);
      const fields={label:n.label,condition:n.caption||'',...pick(n,entityFields)},source=origin(n,fields);
      if(out)keep(out,n.id,fields,source,n.label);
      else if(pairs.has(n.id)){
        out=oldNodes.find(v=>v.id===pairs.get(n.id));
        if(!out||origins(out).some(r=>same(r,owner)))throw Error('实体已对应其他来源节点，请重新选择');
        if(n.entityId&&out.entityId&&(n.entityId!==out.entityId||!eq(n.qualifiers||{},out.qualifiers||{})))
          throw Error('实体或限定条件不同，请保留独立实例。');
        (out.paperMatches||=[]).push(source);counts.updated++;counts.reused++;
        alerts.add(n.label+' → '+out.label+(options.automatic?' · 实体与限定一致，复用节点，分别核对实验条件':' · 人工对应，情境待核'));
      }else{
        if(oldNodes.some(v=>norm(v.label)===norm(n.label)))conflicts.add(n.label+' · 同名保留为不同实例');
        out={id:M.uid('node'),kind:'bio',...fields,...pick(n,['locked','layoutPinned','color','sizeMode']),x:n.x,y:n.y+shift,w:n.width||146,h:n.height||66,paperOrigin:source};
        h.nodes.push(out);counts.nodes++;
      }
      if(touched.has(out.id))throw Error('同篇不同节点不可映射到同一对象');
      touched.add(out.id);nodeMap.set(n.id,out);
      for(const ref of n.refs)bind('node',out,ref);
    }
    for(const e of chosen){
      const a=nodeMap.get(e.from),b=nodeMap.get(e.to),c=e.context;
      if(!a||!b||a===b&&!validLoop(e))throw Error('请核对单篇连线端点');
      const fields={claim:e.label||'',...pick(e,['knowledgeClaim']),condition:statement(c),polarity:e.polarity||'neutral'};
      const source=origin(e,fields);source.from=e.from;source.to=e.to;
      const title=[a.label,e.label,b.label].join(' ');
      let out=find(oldEdges,e.id);
      if(!out&&options.equivalent){
        const matches=oldEdges.filter(v=>v.source===a.id&&v.target===b.id&&
          !origins(v).some(r=>same(r,owner))&&options.equivalent(v.knowledgeClaim,e.knowledgeClaim));
        if(matches.length===1){
          out=matches[0];
          (out.paperMatches||=[]).push(source);counts.updated++;
          // The paper's own interpretation does not replace the target's
          // judgment. Capture the additional citations for manual review.
          review.add(out.id);
        }
      }
      if(out){
        if(out.source!==a.id||out.target!==b.id){
          conflicts.add(title+' · 端点已变化，跳过连线和关联');continue;
        }
        keep(out,e.id,fields,source,title);
      }else{
        const parallel=oldEdges.filter(v=>v.source===a.id&&v.target===b.id);
        for(const v of parallel)conflicts.add(title+' · 并列比较「'+v.claim+'」'+(v.condition||'')+'，保留双方条件和方向');
        out={id:M.uid('edge'),source:a.id,target:b.id,kind:'main',status:'pending',bindings:[],...fields,paperOrigin:source};
        if(['association','comparison'].includes(c.kind))Object.assign(out,{lineStyle:'solid',endMarker:'none'});
        else if(['hypothesis','estimate'].includes(c.kind))Object.assign(out,{lineStyle:'dashed',endMarker:'open'});
        else for(const key of ['lineStyle','endMarker'])if(e[key])out[key]=e[key];
        if(!oldNodes.includes(a)&&!oldNodes.includes(b)){
          Object.assign(out,pick(e,['sourcePort','targetPort','labelFraction']));
          if(e.waypoints?.length)out.waypoints=e.waypoints.map(p=>({...p,y:p.y+shift}));
        }
        h.edges.push(out);counts.edges++;
      }
      edgeMap.set(e.id,out);
      if(review.has(a.id)||review.has(b.id))alerts.add(title+' · 端点解释变化，关联待核');
      if(!e.refs.length||!c.kind||!c.stance||c.stance==='unknown')alerts.add(title+' · 证据或判断待补');
      for(const ref of e.refs)bind('edge',out,ref,ref.stance?{...c,stance:ref.stance}:c);
    }
    for(const key of options.materials||[]){
      const item=materials.get(key);
      if(!item)throw Error('所选素材已失效');
      if(sourceTarget){
        const {id,type}=sourceTarget;
        const target=(type==='node'?nodeMap:edgeMap).get(id);
        if(!target)throw Error('请同时勾选用来挂接素材的单篇节点或关系。');
        bind(type,target,{sourceId:key,needsReview:true});continue;
      }
      if(attachTo){
        const node=oldNodes.find(x=>x.id===attachTo),target=node||oldEdges.find(x=>x.id===attachTo);
        if(!target)throw Error('请重新选择素材挂接位置');
        bind(node?'node':'edge',target,{sourceId:key,needsReview:true});continue;
      }
      const r=item.resource;
      const previous=r.source&&(h.recordedSources||[]).find(id=>resources.some(v=>v.id===id&&same(v.source,owner)&&
        v.source.resourceId===r.source.resourceId&&v.type===r.type&&!eq(v.source,r.source)));
      if(previous){
        diff.add(r.mechanismSource.locator+' · 已存素材版本变化');
        if(!update)continue;
        h.recordedSources=h.recordedSources.filter(id=>id!==previous);
      }
      const ref=capture(item);
      if(!(h.recordedSources||=[]).includes(ref.id)){
        h.recordedSources.push(ref.id);counts.recorded++;
      }
    }
    for(const [list,original] of [[oldNodes,nodes],[oldEdges,edges]])for(const v of list)
      for(const r of origins(v))if(same(r,owner)&&!original.some(x=>x.id===r.id))
        alerts.add((v.label||v.claim)+' · 单篇已移除，保留课题快照');
    const changed=!!(counts.nodes+counts.edges+counts.linked+counts.updated+counts.recorded);
    return {project,hypothesisId:h.id,counts,changed,alerts:[...alerts],diff:[...diff],conflicts:[...conflicts]};
  }
  return {prepare,preview,origins,same,statement,addNotes,searchNotes,checkNotes};
});
