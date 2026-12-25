/* The discovery overlay never becomes part of the persisted or exported SVG.
   Only a reviewed preview may add native nodes, material links and observations. */
(function(root,factory){
  const local=typeof module==='object'&&module.exports;
  const api=factory(root,local?require('../model.js'):root.Workbench,
    local?require('./paper-merge.js'):root.BrevessPaperMerge);
  if(local)module.exports=api;
  else root.BrevessKnowledgeMerge=api;
})(globalThis,function(root,M,Merge){
  'use strict';
  const Cross=typeof module==='object'&&module.exports ? require('./cross-evidence.js') : root.BrevessCrossEvidence;
  const stable=value=>JSON.stringify(value,(_,v)=>v && typeof v==='object'&&!Array.isArray(v)
    ?Object.fromEntries(Object.keys(v).sort().map(k=>[k,v[k]])):v);
  const fields=(row,keys)=>Object.fromEntries(keys.filter(k=>row?.[k]!==undefined).map(k=>[k,row[k]]));
  const owner=r=>stable([r.workspaceId,r.generation??r.workspaceGeneration]);
  const key=r=>stable([owner(r),r.id,r.resourceId]);
  const version=r=>stable([key(r),r.fingerprint,r.revision,r.contentHash,r.doi,r.pmid,r.claim]);
  const identity=o=>stable([o.entityId,o.qualifiers||{}]);
  const target=c=>stable([identity(c.from),identity(c.to),c.from.attribute,c.from.change,c.to.attribute,
    c.relation,c.baseline||'',c.conditions||{},c.boundary||'']);
  const labels={increase:'↑',decrease:'↓',noDifference:'无显著差异',unknown:'待核',apply:'施加',remove:'去除',present:'存在'};
  const term=e=>{
    const change=labels[e.change]||e.change;
    return change&&e.attribute?.endsWith(change)?e.attribute:[e.attribute,change].filter(Boolean).join('');
  };
  const title=c=>term(c.from)+(c.relation==='association'?' 相关 ':' → ')+term(c.to);
  const detail=c=>[({association:'相关',causal:'因果',hypothesis:'待证',intervention:'干预',unknown:'方向待核'})[c.relation]||c.relation,c.baseline&&'对照 '+c.baseline,...Object.values(c.conditions||{}),c.boundary].filter(Boolean).join(' · ');
  const describe=c=>[c.from.name,term(c.from),c.relation==='association'?'相关':'→',c.to.name,term(c.to)].join(' ');
  const pointName=p=>[p.name,...Object.values(p.qualifiers||{})].filter(Boolean).join(' · ');
  const locator=r=>[r.figure||r.figureId,(r.panels||[]).join('、'),!r.panels?.length&&r.blockId].filter(Boolean).join(' · ');
  const provenance=row=>fields(row,['id','paperId','workspaceId','generation','revision','contentHash','title','doi','pmid',
    'resourceId','figureId','figure','panels','blockId','fingerprint','claim','reviewed','experimentId','observationId']);
  const usable=c=>!!(c?.from?.entityId&&c?.to?.entityId&&c.from.attribute&&c.to.attribute&&
    (identity(c.from)!==identity(c.to)||c.from.attribute!==c.to.attribute));
  const names={support:'支持',oppose:'反对',limited:'限定',review:'待核查',incomparable:'不可比'};
  const sourceById=(input,row)=>input.materials.get(row.resourceId)||
    input.materials.get('panel:'+row.figureId+':'+row.panels?.[0])||
    [...input.materials.values()].find(x=>x.resource.source?.resourceId===row.resourceId);
  const resourceId=row=>row.resourceId==='fig:'+row.figureId&&!row.panels?.length?row.figureId:row.resourceId;
  function validateRow(input,row){
    const item=sourceById(input,row);
    const ref=item?.resource?.source;
    const asset=[ref,...(ref?.bindings||[])].find(a=>a&&(!row.relativePath||a.relativePath===row.relativePath));
    if(!asset||!ref||ref.resourceId!==resourceId(row)||row.unavailable||row.identityConflict||input.doc.identityConflict||owner(ref)!==owner(row)||!['block','panel','figure'].includes(item.resource.type)||
        (row.contentHash && asset.contentHash!==row.contentHash)||
        (row.revision && asset.revision!==row.revision)||
        ['doi','pmid'].some(k=>row[k]&&input.doc[k]&&String(row[k]).toLowerCase()!==String(input.doc[k]).toLowerCase()))
      throw Error('解图材料已失效或文献标识冲突，请重新核对来源。');
    return item.resource;
  }
  function sameProblem(a,b,compare){
    // Missing context is not a wildcard. An exact unknown is sufficient for
    // re-opening the same measurement, never for a cross-paper vote.
    return usable(a)&&target(a)===target(b)&&
      (a.to.change===b.to.change || ['support','oppose'].includes(compare(a,b)));
  }
  function newBranch(h){
    const x=h.nodes.length?Math.min(...h.nodes.map(n=>M.rect(n).x)):70;
    const floor=h.nodes.length?Math.max(...h.nodes.map(n=>M.rect(n).y+M.rect(n).h))+138:70;
    let offset=0;
    return ()=>({x:x+(offset%3)*400,y:floor+Math.floor(offset++/3)*184});
  }
  function bindingBasis(h,e){
    const node=id=>h.nodes.find(n=>n.id===id);
    return stable([e.claim,e.condition,e.knowledgeClaim,...[e.source,e.target].map(id=>{
      const n=node(id);return n?[identity(n),n.condition||'']:null;
    })]);
  }
  // The target project is a copy. Source material is captured once and can
  // be cited for distinct questions. Never copy reader notes or the index.
  function preview(base,{hypothesisId,name='',papers=[],rows=[],catalog,pairs=new Map(),skip=[],compare=root.BrevessKnowledge?.compare}){
    let project={...base,hypotheses:base.hypotheses.map(h=>h.id===hypothesisId?M.clone(h):h),
      resources:[...(base.resources||[])],materialLinks:(base.materialLinks||[]).map(l=>l.hypothesisId===hypothesisId?M.clone(l):l)};
    if(!hypothesisId){
      const h=M.hypothesis(name.trim()||'多篇整合');
      hypothesisId=h.id;project.hypotheses.push(h);
    }
    const current=()=>project.hypotheses.find(h=>h.id===hypothesisId);
    if(!current())throw Error('目标假说已移除');
    const counts={nodes:0,edges:0,reused:0,linked:0,updated:0,recorded:0},alerts=[],conflicts=[],diff=[];
    const inherited=new Set(current().nodes.map(n=>n.id));
    const catalogIndex=new Map((catalog?.entities||[]).map(o=>[o.entityId,o]));
    const instances=new Map();
    function indexNode(n){
      if(!n.entityId)return;
      const k=identity(n);
      if(!instances.has(k))instances.set(k,[]);
      instances.get(k).push(n);
    }
    current().nodes.forEach(indexNode);
    const choices=p=>instances.get(identity(p))||[];
    const used=new Map();
    const attached=[];
    for(const {input,options,findings=[]} of papers){
      if(!options)continue;
      const matched=new Map(),claimed=new Set();
      const selected=new Set(options.nodes??input.nodes.map(n=>n.id));
      const edges=new Set(options.edges??input.edges.map(e=>e.id));
      for(const e of input.edges)if(edges.has(e.id)){selected.add(e.from);selected.add(e.to);}
      for(const n of input.nodes){
        if(!selected.has(n.id)||!n.entityId||!catalogIndex.has(n.entityId))continue;
        const matches=choices(n),chosen=pairs.get(identity(n));
        if(matches.some(m=>Merge.origins(m).some(s=>Merge.same(s,input.owner)&&s.id===n.id)))continue;
        if(matches.length>1&&!chosen){
          if(matches.some(m=>inherited.has(m.id)))throw Error('请选择 '+n.label+' 对应的实例，或独立保留。');
          conflicts.push(n.label+' · 来源中存在多个相同限定的实例，独立保留。');continue;
        }
        const match=chosen?matches.find(x=>x.id===chosen):matches[0];
        if(match&&!Merge.origins(match).some(s=>Merge.same(s,input.owner))&&!claimed.has(match.id)){
          matched.set(n.id,match.id);claimed.add(match.id);
        }
      }
      const sources=new Map();
      for(const r of findings){
        if(!usable(r.claim)||!r.sourceKey)continue;
        const k=stable([r.figureId,r.sourceKey,r.claim.claimId]);
        sources.set(k,sources.has(k)?null:r);
      }
      function onBinding(edge,link,ref){
        if(!ref.sourceClaimId||!ref.sourceKey||link.knowledgeKey)return;
        const row=sources.get(stable([ref.figureId,ref.sourceKey,ref.sourceClaimId]));
        if(!row||!sameProblem(edge.knowledgeClaim,row.claim,compare)||edge.knowledgeClaim.to.change!==row.claim.to.change||
          link.sourceSnapshot?.resourceId!==resourceId(row)||
          (ref.kind==='figure'&&ref.sourceBlockId!==row.blockId))return;
        try{validateRow(input,row);}catch{return;}
        if((edge.knowledgeSources||[]).some(s=>key(s)===key(row)))return;
        // A selected canvas already imported this precise observation.
        // Reuse its citation, preserving the user's note and stance.
        (edge.knowledgeSources||=[]).push(M.clone(provenance(row)));
        link.knowledgeKey=key(row);link.knowledgeBasis=bindingBasis(current(),edge);
        attached.push(provenance(row));counts.updated++;
      }
      const before=current().nodes.length;
      const result=Merge.preview(project,input,{...options,hypothesisId,pairs:matched,automatic:true,batchDraft:true,onBinding,
        equivalent:(a,b)=>usable(a)&&usable(b)&&target(a)===target(b)&&compare(a,b)==='support'});
      project=result.project;
      current().nodes.slice(before).forEach(indexNode);
      for(const k of Object.keys(counts))counts[k]+=result.counts[k];
      alerts.push(...result.alerts);conflicts.push(...result.conflicts);diff.push(...result.diff);
    }
    const h=current(),point=newBranch(h);
    const inputs=new Map(papers.map(p=>[owner(p.input.owner),p.input]));
    function endpoint(p){
      const k=identity(p),def=catalogIndex.get(p.entityId);
      if(!def)throw Error('实体尚未确认，请核对 '+p.name);
      if(used.has(k))return used.get(k);
      const candidates=choices(p),pick=pairs.get(k);
      let n=pick?candidates.find(n=>n.id===pick):candidates[0];
      if(candidates.length>1&&!pick)throw Error('请选择 '+pointName(p)+' 对应的实例。');
      if(pick==='new')n=null;
      else if(pick&&!n)throw Error('所选实例已变化。');
      if(n)counts.reused++;
      else{
        n={id:M.uid('node'),kind:'bio',entityId:p.entityId,qualifiers:M.clone(p.qualifiers||{}),
          entityType:def.type,entityName:def.name,label:def.name,condition:Object.values(p.qualifiers||{}).filter(Boolean).join(' · '),
          w:180,h:76,...point()};
        h.nodes.push(n);indexNode(n);counts.nodes++;
      }
      used.set(k,n);
      return n;
    }
    const included=new Set(attached.map(version));
    for(const row of rows){
      const c=row.claim;
      if(included.has(version(row)))continue;
      if(!usable(c))throw Error('请先确认实体、属性与方向。');
      const input=inputs.get(owner(row));
      if(!input)throw Error('找不到当前资料库中的来源。');
      const resource=validateRow(input,row);
      const from=endpoint(c.from),to=endpoint(c.to);
      const existing=h.edges.filter(e=>e.source===from.id&&e.target===to.id);
      const candidates=existing.filter(e=>sameProblem(e.knowledgeClaim,c,compare));
      if(candidates.length>1)throw Error('同一命题有多条既有线，请先核对重复关系。');
      let edge=candidates[0];
      if(!edge){
        if(existing.length)conflicts.push(describe(c)+' · 属性、条件或问题不同，保留并列关系。');
        edge={id:M.uid('edge'),source:from.id,target:to.id,kind:'main',status:'pending',bindings:[],
          claim:title(c),condition:detail(c),polarity:'neutral',lineStyle:c.relation==='hypothesis'?'dashed':'solid',
          endMarker:['association','correlation','comparison','unknown','hypothesis'].includes(c.relation)?'none':'open',
          knowledgeClaim:M.clone(c),knowledgeSources:[]};
        h.edges.push(edge);counts.edges++;
      }else counts.reused++;
      const prior=(edge.knowledgeSources||=[]).find(r=>key(r)===key(row));
      if(prior&&version(prior)===version(row))continue;
      const old=project.materialLinks.filter(l=>l.hypothesisId===h.id&&l.targetId===edge.id&&l.knowledgeKey===key(row));
      if(prior){
        diff.push(locator(row)+' · 原依据已修改，保留个人判断和旧版本，更新后重新核查。');
        (edge.knowledgeHistory||=[]).push({source:prior,previous:old.map(l=>fields(l,['stance','note','updatedAt'])),at:new Date().toISOString()});
        edge.knowledgeSources=edge.knowledgeSources.filter(r=>r!==prior);
        project.materialLinks=project.materialLinks.filter(l=>!old.includes(l));
        counts.updated++;
      }
      const position=project.resources.findIndex(r=>r.id===resource.id||r.originalId===resource.id);
      const saved=project.resources[position];
      if(saved&&stable(saved.source)!==stable(resource.source))throw Error('存在同编号的其他材料。');
      // One versioned block can contain several corrected observations. Keep the
      // original for legacy references; identify the selected observation by row.
      const copy=M.clone(saved||resource), observationId='knowledge:'+row.id;
      const observations=copy.mechanismSource?.observations;
      if(!observations)throw Error('原始观察定位不完整，请核对解图。');
      if(!observations.some(o=>o.id===observationId))observations.push({
        id:observationId,condition:row.comparison||detail(c),
        text:row.observation||observations[0]?.text||'',inference:row.inference||''
      });
      if(saved)project.resources[position]=copy;
      else project.resources.push(copy);
      const judgment=compare(edge.knowledgeClaim,c);
      const candidate=[c.from,c.to].some(p=>catalogIndex.get(p.entityId)?.provisional);
      const vote=!prior&&row.reviewed&&!row.needsReview&&!candidate&&!['hypothesis','unknown'].includes(c.relation)&&
        ['support','oppose'].includes(judgment)?judgment:'neutral';
      const link=M.materialLink({hypothesisId:h.id,targetType:'edge',targetId:edge.id,resourceId:saved?.id||resource.id,
        sourceSnapshot:resource.source,sourceKind:'library',materialType:resource.type==='block'?'evidence-block':resource.type,
        stance:vote,note:old[0]?.note||''});
      Object.assign(link,{knowledgeKey:key(row),knowledgeBasis:bindingBasis(h,edge),observationId,
        evidenceTags:[row.reviewed?'原文已核':'解图待核',vote==='neutral'&&['support','oppose'].includes(judgment)?names.review:names[judgment],
          c.role,c.strength].filter(Boolean).map(s=>String(s).slice(0,64)),
        needsReview:vote==='neutral'});
      edge.knowledgeSources.push(M.clone({...provenance(row),observationId}));
      const duplicate=project.materialLinks.findIndex(l=>l.hypothesisId===h.id&&l.targetId===edge.id&&
        l.resourceId===link.resourceId&&l.paperBinding&&!l.knowledgeKey);
      if(duplicate>=0) {
        const previous=project.materialLinks[duplicate];
        const conflict=previous.stance!=='neutral'&&previous.stance!==vote;
        project.materialLinks[duplicate]={...previous,knowledgeKey:link.knowledgeKey,knowledgeBasis:link.knowledgeBasis,observationId,
          ...(conflict?{needsReview:true}:{})};
        counts.updated++;
        if(conflict)conflicts.push(locator(row)+' · 单篇与解图判断不同，保留原判断，标记待核查。');
      }else{
        project.materialLinks.push(link);counts.linked++;
      }
      alerts.push(describe(c)+' · '+locator(row)+' · '+(vote==='neutral'?'待核查':names[vote]));
    }
    for(const row of skip){
      const decisions=(h.knowledgeDecisions||=[]);
      if(!decisions.some(d=>d.version===version(row))){
        decisions.push({version:version(row),action:'dismiss',at:new Date().toISOString()});counts.updated++;
      }
    }
    const changed=!!(counts.nodes+counts.edges+counts.linked+counts.updated+counts.recorded);
    return {project,hypothesisId,counts,changed,alerts,diff,conflicts,attached,dismissed:skip.length>0,newNodes:h.nodes.filter(n=>!inherited.has(n.id))};
  }
  // Build once per local snapshot. A pan, drag or edit should never rescan the
  // library or enumerate all node pairs. Inference visits at most three steps.
  const limits={direct:16,related:12,paths:12,comparisons:12,shared:12,stale:16,visits:1600};
  // A DOI-only copy and a PMID-only copy can be linked by a third record.
  // Build once per snapshot, then overlay the graph's saved citations without
  // touching the snapshot or scanning other papers on every canvas change.
  function paperBook(base){
    const groups=new Map();
    function tokens(r){
      const ids=[];
      if(r.workspaceId)ids.push('w:'+r.workspaceId);
      for(const field of ['doi','pmid','paperId']){
        if(!r[field])continue;
        const text=String(r[field]).trim().toLowerCase();
        const kind=field==='paperId'?text.match(/^(doi|pmid):/u)?.[1]:field;
        const id=text.replace(/^(?:doi:\s*|pmid:\s*|https?:\/\/(?:dx\.)?doi\.org\/)/u,'');
        if(kind==='doi'&&/^10\.\d{4,9}\/\S+$/u.test(id))ids.push('d:'+id);
        else if(kind==='pmid'&&/^\d{1,12}$/u.test(id))ids.push('p:'+id);
      }
      return ids;
    }
    function rootOf(group){
      while(group?.parent)group=group.parent;
      return group;
    }
    function find(token){
      const inherited=base?.find(token);
      return rootOf(groups.get(inherited?.id||token))||inherited;
    }
    function add(r){
      let first;
      for(const token of tokens(r)){
        const inherited=base?.find(token),id=inherited?.id||token;
        if(!groups.has(id))groups.set(id,inherited?{...inherited,size:1}:
          {id,size:1,doi:id.startsWith('d:')?id:'',pmid:id.startsWith('p:')?id:''});
        let next=rootOf(groups.get(id));
        if(!first){first=next;continue;}
        if(next===first)continue;
        if(next.size>first.size)[first,next]=[next,first];
        if(next.conflict||['doi','pmid'].some(k=>first[k]&&next[k]&&first[k]!==next[k]))first.conflict=true;
        first.doi||=next.doi;first.pmid||=next.pmid;
        first.size+=next.size;next.parent=first;
      }
      if(first&&(r.identityConflict||String(r.paperId).startsWith('unresolved:')))first.conflict=true;
    }
    function id(r){
      const group=find(tokens(r)[0]);
      return group&&!group.conflict?group.id:null;
    }
    return {add,find,id};
  }
  const directLabels={same:'同篇补线',external:'他篇补证',cross:'跨篇端点',unknown:'来源未定'};
  const pathLabels={same:'单篇推断',cross:'跨篇推断',unknown:'来源未定'};
  function sourceCounts(direct,paths){
    const count=(items,labels)=>Object.fromEntries(Object.keys(labels).map(k=>[k,items.filter(x=>x.sourceKind===k).length]));
    return {direct:count(direct,directLabels),paths:count(paths,pathLabels)};
  }
  const breakdown=(counts,labels)=>Object.entries(labels).filter(([k])=>counts[k]||k==='cross')
    .map(([k,label])=>label+' '+counts[k]).join(' · ');
  function indexRows(rows,catalog){
    const available=new Map(),incident=new Map(),outgoing=new Map(),book=paperBook();
    const byLevel=new Map(),topics=new Map(),directory=new Map((catalog?.entities||[]).map(e=>[e.entityId,e]));
    function add(index,id,row){
      if(!index.has(id))index.set(id,[]);
      index.get(id).push(row);
    }
    for(const row of rows){
      const k=key(row);
      book.add(row);
      if(available.has(k))continue;
      available.set(k,row);
      const c=row.claim;
      if(row.identityConflict||row.unavailable)continue;
      // Mentions remain searchable even in evidence blocks without a claim.
      // Only index by owner here. Never use a mention as an edge endpoint.
      if(row.workspaceId&&Array.isArray(row.concepts)&&row.concepts.length)add(topics,owner(row),row);
      for(const id of new Set([c?.from?.entityId,c?.to?.entityId]))if(id)add(byLevel,id,row);
      if(!usable(c)||['isA','partOf'].includes(c.relation))continue;
      add(incident,c.from.entityId,row);
      if(c.from.entityId===c.to.entityId)continue;
      add(incident,c.to.entityId,row);add(outgoing,c.from.entityId,row);
    }
    return {available,incident,outgoing,book,topics,directory,byLevel,cross:Cross?.build([...available.values()])};
  }
  function compareTopics(attached,book,index,knowledge,hidden,selected){
    const groups=new Map(),owners=new Set(),labels=new Map(),targets=new Set(),seen=new Set();
    const terms=knowledge?.paperTerms?.()||(()=>[]);
    function add(key,name,r,label,at){
      const id=book.id(r);
      if(!id)return;
      if(!groups.has(key))groups.set(key,{name,papers:new Map()});
      const {papers}=groups.get(key);
      if(!papers.has(id))papers.set(id,{title:r.title||r.doi||r.pmid||r.workspaceId,labels:[],figures:[]});
      const sample=papers.get(id);
      if(label&&sample.labels.length<3&&!sample.labels.includes(label))sample.labels.push(label);
      if(at&&sample.figures.length<6&&!sample.figures.includes(at))sample.figures.push(at);
    }
    for(const [n,r] of attached){
      if(!book.id(r)||r.unavailable||selected.size&&!selected.has(n.entityId))continue;
      const pair=stable([n.id,owner(r)]);
      if(seen.has(pair))continue;
      seen.add(pair);
      const name=n.entityName||n.label||'',entry=index.directory?.get(n.entityId);
      const label=instanceLabel(n)||name;
      const chain=[n.entityId,...(entry?.parents||[]).filter(p=>p.kind==='isA').map(p=>p.parentId)];
      for(const id of chain){
        const parent=index.directory?.get(id);
        if(!parent)continue;
        const key='parent:'+id;
        add(key,parent.name+'（共同类别）',r,label);
        if(id!==n.entityId)groups.get(key).hasChild=true;
      }
      const ab=name.match(/^(?:抗|anti[- ])([A-Z][A-Z0-9-]{1,14})(?:抗体| antibody)$/u);
      const locus=name.match(/^([A-Z][A-Z0-9-]{1,14}?)(?:[−-]\/[−-])?$/u);
      if(ab)targets.add(ab[1]);
      if(ab||locus){
        const token=ab?.[1]||locus[1];
        if(!labels.has(token))labels.set(token,[]);
        labels.get(token).push({r,label,antibody:!!ab,n});
      }
      for(const term of terms([name,n.label,n.qualifiers?.location].filter(Boolean).join(' · ')))
        add(term,term,r,label);
      // For a specific selection compare only the selected instances. For
      // the full graph include the original blocks of the attached editions.
      if(r.workspaceId&&!selected.size)owners.add(owner(r));
    }
    for(const token of targets){
      const pairs=labels.get(token);
      if(!pairs.some(x=>!x.antibody))continue;
      for(const {r,label,n} of pairs){
        const k='target:'+token,title=token+'（干预靶点）';
        add(k,title,r,label);
        for(const row of index.incident.get(n.entityId)||[]){
          if(owner(r)!==owner(row)||hidden(row))continue;
          if([row.claim.from,row.claim.to].some(p=>identity(p)===identity(n)))add(k,title,r,label,locator(row));
        }
      }
    }
    for(const k of owners)for(const r of index.topics?.get(k)||[]){
      if(hidden(r))continue;
      const at=[r.figure||r.figureId,(r.panels||[]).join('、')].filter(Boolean).join(' ');
      for(const term of r.concepts.slice(0,12))if(typeof term==='string'&&term.length<=80)
        add(term,term,r,'',at);
    }
    return [...groups].filter(([key,g])=>g.papers.size>1&&(!key.startsWith('parent:')||g.hasChild))
      .map(([,g])=>({name:g.name,count:g.papers.size,examples:[...g.papers.values()].slice(0,6)}))
      .sort((a,b)=>b.count-a.count||a.name.localeCompare(b.name,'zh'));
  }
  // Use attached editions and qualified occurrences, not every paper that
  // happens to use a dictionary entry. A match has to survive removal,
  // re-interpretation, version checks and any manual entity correction.
  function joinPapers({index,book,attached,byId,match,selected,hidden,citations,staleKeys}){
    const occurrences=new Map(),groups=new Map();
    const titles=new Map(),owners=new Set();
    function note(id,name,kind,n,r){
      const paper=book.id(r);
      if(!paper||!name||!id)return;
      if(!groups.has(id))groups.set(id,{id,name,scope:new Map()});
      const g=groups.get(id),k=stable([paper,n.id]);
      const old=g.scope.get(k);
      const priority={self:4,isA:3,base:2,site:1,mention:0};
      if(old&&priority[old.kind]>priority[kind])return;
      if(old?.figure&&old.kind===kind)return;
      g.scope.set(k,{nodeId:n.id,paper,kind,label:instanceLabel(n),title:r.title||titles.get(paper)||r.doi||r.workspaceId,
        figure:r.figure||r.figureId||'',panels:r.panels||[],entityId:n.entityId});
    }
    for(const [node,source] of attached){
      const paper=book.id(source);
      if(!paper||source.unavailable||!source.workspaceId)continue;
      const scope=owner(source);
      owners.add(scope);
      if(!occurrences.has(node.id))occurrences.set(node.id,new Set());
      occurrences.get(node.id).add(scope);
      titles.set(paper,source.title||source.doi||source.workspaceId);
      note(node.entityId,index.directory.get(node.entityId)?.name||node.entityName||node.label,'self',node,source);
    }
    const excluded=row=>!owners.has(owner(row))||hidden(row)||staleKeys.has(key(row))||
      row.identityConflict||row.unavailable||row.needsReview||!book.id(row);
    function candidates(row,side){
      const entries=match(row.claim[side])||[],source=owner(row);
      if(entries.length>64)return [];
      return entries.filter(n=>occurrences.get(n.id)?.has(source));
    }
    const rows=new Set();
    let truncated=false;
    gather:for(const entityId of byId.keys())for(const row of index.byLevel.get(entityId)||[]){
      if(rows.has(row))continue;
      if(rows.size>=limits.visits){truncated=true;break gather;}
      rows.add(row);
      if(excluded(row))continue;
      for(const side of ['from','to']){
        if(!row.claim?.[side]?.entityId)continue;
        const list=candidates(row,side);
        if(list.length!==1)continue;
        const n=list[0];
        note(n.entityId,index.directory.get(n.entityId)?.name||n.entityName||n.label,'self',n,row);
        for(const level of (row.hierarchy?.[side]||[]).slice(0,8)){
          if(['site','isA','base','mention'].includes(level.kind))note(level.id,level.name,level.kind,n,row);
        }
      }
    }
    const result=[];
    for(const {id,name,scope} of groups.values()){
      let members=[...scope.values()];
      const core=members.filter(m=>m.kind!=='mention'&&m.kind!=='site');
      const contextual=members.some(m=>m.kind==='mention');
      if(contextual){
        const substantive=members.filter(m=>m.kind!=='mention');
        if(new Set(substantive.map(m=>m.paper)).size>1)members=substantive;
        else if(core.some(m=>m.kind==='self'||m.kind==='base'))
          members=members.filter(m=>m.kind!=='site');
        else continue;
      }
      const count=new Set(members.map(m=>m.paper)).size;
      if(count<2||selected.size&&!members.some(m=>selected.has(m.nodeId)))continue;
      const countKind=k=>new Set(members.filter(m=>m.kind===k).map(m=>m.paper)).size;
      const kind=countKind('self')>1?'self':members.some(m=>m.kind==='mention')?'mention':members.some(m=>m.kind==='site')?'site':
        members.some(m=>m.kind==='isA')?'isA':'base';
      if(kind!=='self'&&new Set(members.map(m=>m.entityId)).size<2)continue;
      result.push({id,name,kind,count,members});
    }
    const rank={self:0,isA:1,base:2,site:3,mention:4};
    result.sort((a,b)=>rank[a.kind]-rank[b.kind]||b.count-a.count||a.name.localeCompare(b.name));
    const cross=Cross.find(index.cross,{paperId:book.id,hidden:excluded,selected,entityIds:new Set(byId.keys()),resultLimit:96,
      nodesFor:(r,side)=>candidates(r,side).map(n=>n.id)});
    for(const item of [...cross.paths,...cross.parallels]){
      item.edgeIds=item.steps.map((row,i)=>{
        const pair=item.nodes[i],bound=(citations.get(key(row))||[]).filter(e=>
          (e.source||e.from)===pair[0]&&(e.target||e.to)===pair[1]);
        return bound.length===1?bound[0].id:'';
      });
    }
    return {...cross,groups:result,truncated:truncated||cross.truncated};
  }
  function discover(state,selection,rows,knowledge){
    const index=Array.isArray(rows)?indexRows(rows):rows;
    const {available,incident,outgoing}=index;
    const selected=new Set(selection);
    const chosen=state.nodes.filter(n=>selected.has(n.id)&&n.entityId);
    const pair=chosen.length===2?chosen:state.nodes.length===2?state.nodes:[];
    const byId=new Map(),direct=[],related=[],paths=[],comparisons=[],shared=[],accepted=new Set(),stale=[];
    const selectedEntities=new Set(chosen.map(n=>n.entityId));
    // Collect only actual attached sources. A shared dictionary entry does
    // not imply matching conditions or an independent vote.
    const book=paperBook(index.book),sources=new Map(),papers=new Map(),attached=[];
    function noteSource(n,r){
      if(!n?.entityId||!r)return;
      if(r.base?.entityId&&identity(r.base)!==identity(n))return;
      book.add(r);attached.push([n,r]);
    }
    function sourceType(a,b,row){
      const l=sources.get(a?.id),r=sources.get(b?.id),id=book.id(row);
      if(!id||!l?.size||!r?.size||l.has(null)||r.has(null))return {sourceKind:'unknown'};
      // A shared endpoint may have many origins. Prioritize a common origin
      // over any pair of disjoint examples, especially the evidence paper.
      if(l.has(id)&&r.has(id))return {sourceKind:'same'};
      const smaller=l.size<=r.size?l:r;
      for(const k of smaller.keys())if(l.has(k)&&r.has(k))
        return {sourceKind:'external',common:l.get(k)};
      return {sourceKind:'cross',left:l.values().next().value,right:r.values().next().value};
    }
    // Multiple workspaces may contain the same observation. Preserve distinct
    // locations, measurements and interpretations within that publication.
    const occurrences=new Map(),ids=new Map();
    function occurrence(row){
      if(occurrences.has(row))return occurrences.get(row);
      const id=book.id(row),c=row.claim;
      const k=id&&usable(c)?JSON.stringify([id,row.resourceId,row.blockId,row.observationId||c.claimId,
        target(c),c.to.change]):key(row);
      if(!ids.has(k))ids.set(k,ids.size);
      occurrences.set(row,ids.get(k));
      return ids.get(k);
    }
    const nodeById=new Map();
    const ignored=new Set((state.knowledgeDecisions||[]).map(d=>d.version));
    const hidden=r=>ignored.size&&ignored.has(version(r));
    let truncated=false;
    for(const n of state.nodes){
      if(!n.entityId)continue;
      if(!byId.has(n.entityId))byId.set(n.entityId,new Map());
      const group=byId.get(n.entityId),k=identity(n);
      if(!group.has(k))group.set(k,[]);
      group.get(k).push(n);
      nodeById.set(n.id,n);
      // The embedded canvas has no paper importer. Read the projected fields.
      if(n.paperOrigin)noteSource(n,n.paperOrigin);
      if(Array.isArray(n.paperMatches))for(const r of n.paperMatches)if(r)noteSource(n,r);
    }
    // Resolve each attachment once per discovery. Recheck every version on the
    // next call, including edits that keep the same source ID and generation.
    const citations=new Map(),staleKeys=new Set(),current=new Set();
    for(const e of state.edges)for(const r of e.knowledgeSources||[]){
      const k=key(r),fresh=available.get(k);
      if(!fresh||fresh.identityConflict||fresh.unavailable||version(fresh)!==version(r)){
        staleKeys.add(k);
        if(stale.length<limits.stale)stale.push(r);else truncated=true;
        continue;
      }
      if(!citations.has(k))citations.set(k,[]);
      citations.get(k).push(e);
      current.add(fresh);
      if(!r.claim)continue;
      for(const [id,p] of [[e.source||e.from,r.claim.from],[e.target||e.to,r.claim.to]]){
        const n=nodeById.get(id);
        if(n&&p&&identity(n)===identity(p))noteSource(n,r);
      }
    }
    for(const [n,r] of attached){
      const id=book.id(r),title=r.title||r.doi||r.pmid||r.workspaceId;
      if(!sources.has(n.id))sources.set(n.id,new Map());
      sources.get(n.id).set(id,title);
      if(!id||selectedEntities.size&&!selectedEntities.has(n.entityId))continue;
      if(!papers.has(n.entityId))papers.set(n.entityId,{ids:new Set(),examples:[]});
      const bag=papers.get(n.entityId);
      bag.ids.add(id);
      if(bag.examples.length<6&&!bag.examples.some(x=>x.paper===id&&identity(x.node)===identity(n)))
        bag.examples.push({node:n,title,paper:id});
    }
    for(const [id,group] of byId){
      if(selectedEntities.size&&!selectedEntities.has(id))continue;
      const bag=papers.get(id);
      if(bag?.ids.size>1){
        if(shared.length<limits.shared)shared.push({id,count:bag.ids.size,examples:bag.examples,total:group.size});
        else truncated=true;
      }
      if(group.size<2)continue;
      if(comparisons.length>=limits.comparisons){truncated=true;continue;}
      const instances=Array.from(group.values()).slice(0,6).map(list=>list[0]);
      comparisons.push({id,instances,total:group.size});
    }
    const trials=new Map();
    for(const e of state.edges){
      const c=e.knowledgeClaim;
      if(!usable(c)||chosen.length&&![e.source,e.target,e.from,e.to].some(id=>selected.has(id)))continue;
      const group=stable([identity(c.from),identity(c.to),c.from.attribute,c.to.attribute]);
      if(!trials.has(group))trials.set(group,new Map());
      const variants=trials.get(group);
      if(variants.size<6)variants.set(stable([c.conditions||{},c.baseline||'',c.boundary||'']),e);
    }
    for(const variants of trials.values()){
      if(variants.size<2)continue;
      if(comparisons.length>=limits.comparisons){truncated=true;break;}
      comparisons.push({edges:[...variants.values()]});
    }
    const match=p=>byId.get(p.entityId)?.get(identity(p));
    const unique=list=>list?.find(n=>selected.has(n.id))||(list?.length===1?list[0]:null);
    // Publication aliases are complete only after all attachments were added.
    for(const row of current)accepted.add(occurrence(row));
    const anchors=chosen.length?[...new Set(chosen.map(n=>n.entityId))]:[...byId.keys()];
    const visited=new Set();
    let budget=limits.visits;
    anchorsLoop:for(const id of anchors)for(const row of incident.get(id)||[]){
      if(--budget<0){truncated=true;break anchorsLoop;}
      if(hidden(row))continue;
      const observed=occurrence(row);
      if(visited.has(observed)||accepted.has(observed))continue;
      visited.add(observed);
      const {from,to}=row.claim;
      const left=match(from),right=match(to),a=unique(left),b=unique(right);
      if(chosen.length===2&&!(a&&b&&a!==b&&selected.has(a.id)&&selected.has(b.id)))continue;
      if(left&&right){
        const candidate={row,a,b,...sourceType(a,b,row)};
        if(direct.length<limits.direct)direct.push(candidate);
        else{
          truncated=true;
          if(candidate.sourceKind==='cross'){
            const replace=direct.findLastIndex(d=>d.sourceKind!=='cross');
            if(replace!==-1)direct[replace]=candidate;
          }
        }
      }else{
        const contrast=!left&&byId.has(from.entityId)||!right&&byId.has(to.entityId);
        if(related.length<limits.related)related.push({row,contrast});else truncated=true;
      }
    }
    const seen=new Set(),queue=[],deferred={same:[],unknown:[]};
    const starts=pair.length?pair:anchors.map(id=>byId.get(id).values().next().value[0]);
    for(const n of starts)if(n.entityId&&outgoing.has(n.entityId))
      queue.push({start:n,id:n.entityId,steps:[],ids:[n.entityId]});
    budget=limits.visits;
    walk:for(let i=0;i<queue.length;i++){
      const {start,id,steps,ids}=queue[i];
      for(const row of outgoing.get(id)||[]){
        if(--budget<0){truncated=true;break walk;}
        const c=row.claim,next=c.to.entityId;
        if(ids.includes(next)||hidden(row))continue;
        const chain=steps.concat(row);
        if(chain.length<3&&outgoing.has(next))queue.push({start,id:next,steps:chain,ids:ids.concat(next)});
        if(chain.length<2||!byId.has(next))continue;
        const left=match(chain[0].claim.from),right=match(c.to);
        const a=pair.length?start:unique(left)||start;
        const b=pair.length?pair.find(n=>n!==a&&n.entityId===next):unique(right)||byId.get(next).values().next().value[0];
        if(!b)continue;
        const k=chain.map(occurrence).join(',');
        if(seen.has(k))continue;
        seen.add(k);
        const contributors=new Set(chain.map(book.id));
        const sourceKind=contributors.has(null)?'unknown':contributors.size>1?'cross':'same';
        const destination=sourceKind==='cross'?paths:deferred[sourceKind];
        if(destination.length>=limits.paths){
          truncated=true;
          if(sourceKind==='cross')break walk;
          continue;
        }
        const gaps=chain.flatMap((step,j)=>knowledge.stepGaps(chain[j-1]?.claim,step,j+1));
        if(chain.some(r=>['hypothesis','unknown'].includes(r.claim.relation)))gaps.push('含待验证的关系，不可视作因果证据。');
        if(!left?.includes(a)||!right?.includes(b))gaps.push('起点或终点限定不同，须建立独立实例。');
        if(!unique(left)||!unique(right))gaps.push('须核对起点或终点的具体实例。');
        destination.push({steps:chain,a,b,gaps:[...new Set(gaps)],inferred:true,sourceKind,
          paperCount:sourceKind==='unknown'?null:contributors.size});
      }
    }
    for(const path of [...deferred.same,...deferred.unknown]){
      if(paths.length>=limits.paths){truncated=true;break;}
      paths.push(path);
    }
    const topics=compareTopics(attached,book,index,knowledge,hidden,selectedEntities);
    const concepts=topics.slice(0,limits.shared);
    const cross=index.cross&&joinPapers({index,book,attached,byId,match,selected,hidden,citations,staleKeys});
    return {direct,related,comparisons,shared,concepts,paths,cross,stale,truncated:truncated||topics.length>concepts.length||!!cross?.truncated,sourceCounts:sourceCounts(direct,paths)};
  }
  let latest=null,lastRequest=null,epoch=0,timer,watching=false;
  function fresh(r){
    const match=latest?.get(key(r));
    return !!(match&&!match.identityConflict&&!match.unavailable&&version(match)===version(r));
  }
  function needsReview(state,item,ref){
    if(!ref.knowledgeKey)return false;
    const source=item.knowledgeSources?.find(r=>key(r)===ref.knowledgeKey);
    if(!source||!fresh(source))return true;
    const nodes=state.nodes.filter(n=>n.id===item.from||n.id===item.to).map(n=>({...n,condition:n.caption||''}));
    return bindingBasis({nodes},{source:item.from,target:item.to,claim:item.name,condition:item.claim,knowledgeClaim:item.knowledgeClaim})!==ref.knowledgeBasis;
  }
  let activeLens=null;
  function paint({state,ui,open,focus},result){
    const svg=document.getElementById('board-svg'),world=svg?.querySelector('.world');
    const old=document.getElementById('local-discovery');
    old?.remove();
    world?.querySelector('.discovery-layer')?.remove();
    const lens=root.BrevessCrossLens;
    if(!world||ui.view!=='board'||ui.presenting){lens?.cleanup(svg);return;}
    const cross=result.cross;
    const drawLens=next=>{
      activeLens=next;
      lens?.draw({svg,world,state,...cross,active:activeLens,focus,onChange:drawLens});
    };
    if(cross)drawLens(activeLens);else lens?.cleanup(svg);
    const {direct,paths,stale,related=[],comparisons=[],shared=[],concepts=[],truncated,errors=[]}=result;
    if(!(cross?.groups.length||cross?.paths.length||cross?.parallels.length||direct.length||related.length||comparisons.length||shared.length||concepts.length||paths.length||stale.length||errors.length||truncated))return;
    const layer=document.createElementNS(svg.namespaceURI,'g');
    layer.classList.add('discovery-layer');layer.style.pointerEvents='none';
    const visible=new Set([...world.querySelectorAll('.node[data-node]')].map(e=>e.dataset.node));
    const drawn=new Set();
    function line(a,b,indirect){
      if(!a||!b||!visible.has(a.id)||!visible.has(b.id))return;
      const k=stable([a.id,b.id,indirect]);
      if(drawn.has(k)||drawn.size>=12)return;
      drawn.add(k);
      const path=document.createElementNS(svg.namespaceURI,'path');
      const x=a.x+a.width/2,y=a.y+a.height/2,u=b.x+b.width/2,v=b.y+b.height/2;
      const scale=(indirect?120:60)/Math.max(1,Math.hypot(x-u,y-v));
      path.setAttribute('d',a===b?'M'+x+' '+y+'c180 -150 180 150 0 0':
        'M'+x+' '+y+'Q'+((x+u)/2+(y-v)*scale)+' '+((y+v)/2+(u-x)*scale)+' '+u+' '+v);
      path.setAttribute('fill','none');path.setAttribute('stroke',indirect?'#946523':'#00796c');
      path.setAttribute('stroke-dasharray',indirect?'12 6 2 6':'2 6');
      path.setAttribute('stroke-width','3');path.setAttribute('stroke-linecap','round');
      layer.append(path);
    }
    direct.forEach(({a,b})=>line(a,b,false));
    // Draw intermediate steps in view space only. Never imply a measured
    // endpoint-to-endpoint link when joining two studies.
    for(const {a,b,steps,gaps} of paths.filter(p=>!p.gaps.length).slice(0,1)){
      if(!visible.has(a.id)||!visible.has(b.id))continue;
      let start=a;
      const middle=[];
      for(let j=0;j<steps.length-1;j++){
        const point=steps[j].claim.to,ratio=(j+1)/steps.length;
        const existing=state.nodes.filter(n=>visible.has(n.id)&&identity(n)===identity(point));
        if(existing.length===1&&identity(point)===identity(steps[j+1].claim.from)){
          line(start,existing[0],true);start=existing[0];continue;
        }
        const x=(a.x+a.width/2)*(1-ratio)+(b.x+b.width/2)*ratio;
        const y=(a.y+a.height/2)*(1-ratio)+(b.y+b.height/2)*ratio;
        const horizontal=Math.abs(a.x-b.x)>Math.abs(a.y-b.y);
        const bounds=svg.getBoundingClientRect(),screen=world.getScreenCTM();
        const right=screen && screen.a*(x+215)+screen.e>bounds.right-10;
        const bottom=screen && screen.d*(y+135)+screen.f>bounds.bottom-10;
        const mid={id:'preview-'+j,x:x-65+(horizontal?0:right?-150:150),y:y-15+(horizontal?bottom?-120:120:0),width:130,height:30};
        visible.add(mid.id);line(start,mid,true);start=mid;middle.push({mid,point});
      }
      line(start,b,true);
      for(const {mid,point} of middle){
        const rect=document.createElementNS(svg.namespaceURI,'rect'),label=document.createElementNS(svg.namespaceURI,'text');
        for(const k of ['x','y','width','height'])rect.setAttribute(k,mid[k]);
        rect.setAttribute('rx',8);rect.setAttribute('fill','#fffaea');rect.setAttribute('stroke','#946523');rect.setAttribute('stroke-dasharray','6 4');
        label.setAttribute('x',mid.x+65);label.setAttribute('y',mid.y+20);label.setAttribute('text-anchor','middle');
        label.setAttribute('font-size','12');label.setAttribute('fill','#704818');
        label.textContent=(gaps.length?'待核 · ':'推断 · ')+String(point.name).slice(0,7);
        layer.append(rect,label);
      }
    }
    world.prepend(layer);
    const button=document.createElement('button');
    button.type='button';button.id='local-discovery';
    const first=direct[0]?.row||paths[0]?.steps[0]||related[0]?.row;
    const counts=result.sourceCounts||sourceCounts(direct,paths);
    const summary=[truncated&&'部分结果',cross?.groups.length&&cross.groups.length+' 组跨篇对照',shared.length&&shared.length+' 个跨篇实体',concepts.length&&concepts.length+' 组概念对照',
      direct.length&&direct.length+' 条直接候选（跨篇端点 '+counts.direct.cross+'）',paths.length&&paths.length+' 条推断路径（跨篇 '+counts.paths.cross+'）',
      comparisons.length&&comparisons.length+' 组条件对照',related.length&&related.length+' 条相关观察',
      stale.length&&stale.length+' 项来源待复核',errors.length&&'本地检索未完成'].filter(Boolean).join(' · ');
    const compact=[errors.length&&'检索未完成',stale.length&&'待复核 '+stale.length,
      direct.length&&'直接候选 '+direct.length+'（跨篇 '+counts.direct.cross+'）',
      shared.length&&'跨篇实体 '+shared.length,cross?.groups.length&&'跨篇对照 '+cross.groups.length,
      cross?.paths.length&&'跨篇推断路径 '+cross.paths.length,cross?.parallels.length&&'并列对照 '+new Set(cross.parallels.map(p=>p.via.id)).size+' 组',
      !cross?.paths.length&&paths.length&&'推断路径 '+paths.length+'（跨篇 '+counts.paths.cross+'）'].filter(Boolean).join(' · ');
    button.textContent=cross?.groups.length ? compact+(truncated?' …':'') :
      summary+(first?'　'+describe(first.claim)+' · '+locator(first):'');
    button.setAttribute('aria-label','本地自动发现 · '+summary);
    button.title=[summary,direct.length?breakdown(counts.direct,directLabels):'',
      paths.length?breakdown(counts.paths,pathLabels):'','绿色点线为直接候选，赭色虚线为跨步推断。未核查不计票，不能据此推断因果。',
      first?.title,first?.observation,...errors].filter(Boolean).join('\n');
    // Recompute from the current local snapshot in the parent dialog. Do
    // not serialize a library's claims, paths or private notes into the host.
    button.onclick=()=>open({discovery:{selection:ui.nodeIds.length<=2?ui.nodeIds.slice():[]}});
    document.getElementById('canvas-shell').append(button);
    // Keep the review affordance off the selected nodes in compact layouts.
    const box=button.getBoundingClientRect();
    if(box.width && [...world.querySelectorAll('.node[data-node]')].some(node=>{
      const r=node.getBoundingClientRect();
      return r.left<box.right&&r.right>box.left&&r.top<box.bottom&&r.bottom>box.top;
    })){
      button.style.right='auto';button.style.left='72px';
    }
  }
  // Discovery and research tracking live in the same hypothesis frame. Use a
  // single local read for both, even if a batch saves several figures at once.
  let cached=null,pending=null,tracking=null;
  function active(){
    const state=lastRequest?.state;
    return !document.hidden&&state&&(state.nodes.some(n=>n.entityId)||
      state.edges.some(e=>e.knowledgeSources?.length||e.knowledgeClaim?.from?.entityId));
  }
  function showSnapshot(){
    if(!lastRequest||document.hidden)return;
    const {state,ui}=lastRequest;
    if(!cached||ui.view!=='board'){
      paint(lastRequest,{direct:[],paths:[],stale:[]});return;
    }
    const result=discover(state,ui.nodeIds,cached.index,root.BrevessKnowledge);
    paint(lastRequest,{...result,errors:cached.errors});
  }
  function scheduleRead(){
    if(timer||pending||cached||!active())return;
    timer=setTimeout(()=>{timer=null;void readSnapshot();},180);
  }
  function invalidate(){
    epoch++;
    clearTimeout(timer);timer=null;
    pending?.controller.abort();
    latest=null;cached=null;
    tracking?.(null);
    scheduleRead();
  }
  async function readSnapshot(){
    if(!active())return false;
    const seq=epoch;
    const controller=new AbortController();
    const task={controller};
    pending=task;
    task.done=(async()=>{
      let result;
      try{result=await root.BrevessKnowledge.search({signal:controller.signal});}
      catch(e){result={rows:[],errors:[e.message||'请重新检索']};}
      if(seq!==epoch||controller.signal.aborted||!active())return false;
      const index=indexRows(result.rows,result.catalog);
      latest=index.available;
      cached={errors:result.errors||[],index};
      tracking?.(cached);
      // The board may still show the last valid vote while the background
      // write is being checked. Re-render on removal as well as restoration.
      if(lastRequest.state.edges.some(e=>e.knowledgeSources?.length)&&root.readyToMerge?.())lastRequest.refresh();
      else showSnapshot();
      return true;
    })();
    try{return await task.done;}
    finally{
      if(pending===task)pending=null;
      scheduleRead();
    }
  }
  function subscribeLocal(listener){
    tracking=listener;
    if(cached)listener(cached);
    return ()=>{if(tracking===listener)tracking=null;};
  }
  // Accepting a hit must check a fresh snapshot, not one collected before the
  // click. If another save intervenes the action fails closed and can be retried.
  async function verifyLocal(){
    if(pending)await pending.done;
    clearTimeout(timer);timer=null;
    if(!await readSnapshot())throw Error('本地依据已变化，请重新核对。');
  }
  function render(context){
    if(!root.BrevessKnowledge?.search)return;
    if(lastRequest?.state!==context.state||context.ui.nodeIds.length)activeLens=null;
    lastRequest=context;
    if(!watching){
      watching=true;
      const channel=root.BroadcastChannel&&new BroadcastChannel('brevess-knowledge');
      if(channel)channel.onmessage=invalidate;
      // A suspended tab may miss a broadcast. Recheck once on return, but
      // never start a full library read while hidden.
      document.addEventListener('visibilitychange',invalidate);
      root.addEventListener('pagehide',event=>{
        if(!event.persisted)channel?.close();
      });
    }
    showSnapshot();
    scheduleRead();
  }
  function projectFilter(project){
    const used=new Set(),doi=new Map(),pmid=new Map();
    const norm=v=>String(v||'').trim().toLowerCase();
    function add(index,id,other){
      if(!id)return;
      if(!index.has(id))index.set(id,new Set());
      index.get(id).add(other);
    }
    function addDoc(doc){
      const d=norm(doc?.doi),p=norm(doc?.pmid);
      add(doi,d,p);add(pmid,p,d);
    }
    for(const r of project.resources||[]){if(r.source)used.add(owner(r.source));addDoc(r.bibliography);}
    for(const doc of project.readingQueue||[])addDoc(doc);
    for(const h of project.hypotheses)for(const obj of [...h.nodes,...h.edges])
      for(const src of Merge.origins(obj))used.add(owner(src));
    const match=(index,id,other)=>index.has(id)&&(!other||index.get(id).has('')||index.get(id).has(other));
    return entry=>{
      const d=norm(entry.doc.doi),p=norm(entry.doc.pmid);
      return used.has(owner(entry.source))||match(doi,d,p)||match(pmid,p,d);
    };
  }
  function instanceLabel(n){
    return pointName({...n,name:n.entityName||n.name||n.label})+
      (Object.keys(n.qualifiers||{}).length?'':' · 未注明限定');
  }
  function reviewHTML(found,E,action){
    const sentence=r=>[instanceLabel(r.claim.from),term(r.claim.from),r.claim.relation==='association'?'相关':'→',
      instanceLabel(r.claim.to),term(r.claim.to)].join(' ');
    const source=r=>`<b>${E(sentence(r))}</b><small>${E([r.title,locator(r),r.reviewed?'原文已核':'未经核查',
      detail(r.claim)].filter(Boolean).join(' · '))}</small>`;
    const section=(name,items,render,open=false)=>!items.length?'':`<details ${open?'open':''}>
      <summary>${name} · ${items.length}</summary>${items.map(render).join('')}</details>`;
    const {direct,related,paths,comparisons,shared=[],concepts=[],truncated}=found;
    const counts=found.sourceCounts||sourceCounts(direct,paths);
    const origin=entry=>{
      if(entry.sourceKind==='same')return '本篇已有两端。';
      if(entry.sourceKind==='external')return '两端已同见于 '+entry.common;
      if(entry.sourceKind==='cross')return '起点来自 '+entry.left+' · 终点来自 '+entry.right;
      return '请核对两端实例和论文标识。';
    };
    const joined=found.cross||{groups:[],paths:[],parallels:[]};
    const kinds={self:'同一实体',base:'核心名待核',isA:'共同上级',site:'共同部位',mention:'名称提及'};
    const joinedLine=item=>{
      const {sharedSide,kind,via,steps,gaps,comparison}=item;
      const role=({replication:'同向观察',opposite:'相反观察'})[comparison]||
        (sharedSide?sharedSide==='from'?'共同起点':'共同终点':'中间对象');
      const text=kind==='exact'?'同一实体':'层级或核心名待核';
      return `<div data-cross-kind="${kind}">
        <b>${E(role+' · '+via.name)}</b><small>${text}</small>
        ${steps.map((r,i)=>`<p>${i?'B':'A'} · ${source(r)}</p>`).join('')}
        <small>${E(gaps.join(' · '))}</small>
        <small>${sharedSide?'两项独立观察，不能据此互相归因。':'两步分别有出处，首尾作用仍待证。'}</small></div>`;
    };
    const body=[
      truncated?'<small>仅统计已列结果。缩小论文范围或在画布选两个节点可继续核查。</small>':'',
      direct.length?`<small data-source-counts="direct">${breakdown(counts.direct,directLabels)}</small>`:'',
      joined.groups.length?`<small data-cross-summary>${Object.keys(kinds).map(k=>kinds[k]+' '+joined.groups.filter(g=>g.kind===k).length).join(' · ')}</small>`:'',
      section('跨篇实体与层级',joined.groups,({name,kind,count,members})=>`<div data-cross-group="${kind}">
        <b>${E(name)} · ${count} 篇</b>
        ${members.slice(0,12).map(m=>`<p>${kinds[m.kind]} · ${E(m.label)}<small>${E([m.title,locator(m)].filter(Boolean).join(' · '))}</small></p>`).join('')}
        <small>${members.length>12?'仅列出部分实例。':''}共用检索标识，保留原始限定与判断。</small></div>`),
      section('跨篇两步推断',joined.paths,joinedLine),
      joined.parallels.length?'<small data-parallel-counts>按共同端点分 '+new Set(joined.parallels.map(p=>p.via.id)).size+' 组 · 同一实体 '+
        joined.parallels.filter(p=>p.kind==='exact').length+' 对 · 按层级或核心名对照 '+joined.parallels.filter(p=>p.kind==='class').length+' 对。并列对照不增加关系或票数。</small>':'',
      section('跨篇并列对照',joined.parallels,joinedLine),
      paths.length?`<small data-source-counts="paths">${breakdown(counts.paths,pathLabels)}</small>`:'',
      section('解图提及与部位对照',concepts,({name,count,examples})=>`<div data-concept>
        <b>${E(name)} · ${count} 篇</b>
        ${examples.map(({title,labels,figures})=>`<p>${E(labels.join('、')||'解图提及')}<small>${E([title,...figures].join(' · '))}</small></p>`).join('')}
        <small>${examples.length<count?'仅列部分论文。':''}按类别、部位或靶点对照。限定各自保留，不合并实体、不连线、不计票。</small></div>`),
      section('直接候选',direct,entry=>`<div data-direct-source="${entry.sourceKind}">
        <span class="pm-source-type">${directLabels[entry.sourceKind]}</span> ${source(entry.row)}
        <small class="pm-source-detail" title="${E(origin(entry))}">${E(origin(entry))}</small>
        ${action([entry.row])}</div>`,true),
      section('推断路径与缺环',paths,({steps,gaps,sourceKind,paperCount})=>`<div data-path-source="${sourceKind}">
        <span class="pm-source-type">${pathLabels[sourceKind]}${paperCount>1?' · '+paperCount+' 篇':''}</span>
        <b>${E(steps.map(r=>r.claim.from.name).concat(steps.at(-1).claim.to.name).join(' → '))}</b>
        ${steps.map((r,j)=>`<p>${j+1}. ${source(r)}</p>`).join('')}
        <small>${E(gaps.length?'缺环或待核 · '+gaps.join(' · '):'条件一致仍不证明首尾直接作用。')}</small>
        ${action(steps)}</div>`,!direct.length),
      section('跨篇共用实体',shared,({examples,count,total})=>`<div>
        <b>${E(examples[0].node.entityName||examples[0].node.label)} · ${count} 篇 · ${total} 种限定</b>
        ${examples.map(({node,title})=>`<p>${E(instanceLabel(node))}<small>${E(title)}</small></p>`).join('')}
        <small>${Math.max(count,total)>examples.length?'仅列出部分实例。':''}共用实体标识，逐篇保留来源与实验条件。</small></div>`,!direct.length&&!paths.length),
      section('同一实体 · 条件对照',comparisons,({instances,total,edges})=>edges?`<div>
        ${edges.map(e=>`<p>${E(describe(e.knowledgeClaim))}<small>${E([detail(e.knowledgeClaim),e.paperOrigin?.title||e.knowledgeSources?.[0]?.title].filter(Boolean).join(' · '))}</small></p>`).join('')}
        <small>实验条件不同，分列核查，不合并计票。</small></div>`:`<div>
        ${instances.map(n=>`<p>${E(instanceLabel(n))}<small>${E([n.label,n.paperOrigin?.title].filter(Boolean).join(' · '))}</small></p>`).join('')}
        <small>${total} 种限定分别保留，不跨条件计票。</small></div>`,!direct.length&&!paths.length),
      section('相关观察',related,({row,contrast})=>`<div>${source(row)}
        <small>${contrast?'限定不同，使用独立实例。':'将补充缺少的端点。'}</small>${action([row])}</div>`)
    ].join('');
    return body?'<strong>本地自动发现</strong><small>仅勾选各步原始观察，不生成首尾连线。未核查不计票，不能据此推断因果。</small>'+body:'';
  }
  async function batch({project,active,box,E,check,save,read,entries,label,list,reload,discovery,initial}){
    const $=s=>box.querySelector(s),all=s=>[...box.querySelectorAll(s)];
    const api=root.BrevessKnowledge;
    const err=e=>{if(box.isConnected&&$('[role=alert]'))$('[role=alert]').textContent=e.message;};
    box.onchange=null;
    box.innerHTML='<p role="alert"></p><p data-progress>正在检索本机解图…</p>';
    let snapshot;
    try{snapshot=await api.search({});check();}
    catch(e){snapshot={rows:[],catalog:{entities:[],revision:0},errors:['本地检索失败，仍可选择单篇图。']};}
    const {catalog,rows,errors=[]}=snapshot;
    const indexed=new Map();
    for(const row of rows){
      const k=owner(row);
      if(!indexed.has(k))indexed.set(k,[]);
      indexed.get(k).push(row);
    }
    const available=new Map(entries.map(e=>[owner(e.source),e]));
    const allEntries=[...available.values()];
    let projectEntries;
    let onlyReviewed=false;
    const chosenEntries=new Set(),batchSize=64;
    let offset=0;
    if(initial&&available.has(owner(initial.source)))chosenEntries.add(available.get(owner(initial.source)));
    function choose(){
      discovery=null;
      preferred.clear();
      box.onchange=null;
      box.innerHTML=`<div class="pm-tools"><button data-single>‹ 单篇</button><b>多篇整合</b>
        <select data-many-scope aria-label="整合范围"><option value="selected">自选论文</option>
        <option value="project">本课题已引用和待读</option><option value="all">本机全库</option></select>
        <label><input type="checkbox" data-reviewed> 仅用已核解图</label></div>
        <input type="search" placeholder="查题名、作者或标识，筛选不会更改选择" aria-label="筛选篇目">
        <small>${E(errors.join(' · '))}</small><div class="pm-items"></div>
        <div class="pm-tools"><small data-count></small><select data-range aria-label="本次读取范围" hidden></select><button data-many-read class="primary">读取并预览</button></div><p role="alert"></p>`;
      $('[data-single]').onclick=()=>list();
      const scope=$('[data-many-scope]'),filter=$('input[type=search]');
      const range=$('[data-range]');
      function count(){
        const total=chosenEntries.size;
        range.hidden=total<=batchSize;
        if(!range.hidden){
          range.innerHTML=Array.from({length:Math.ceil(total/batchSize)},(_,i)=>{
            const start=i*batchSize;
            return `<option value="${start}">第 ${start+1}–${Math.min(start+batchSize,total)} 篇</option>`;
          }).join('');
          range.value=String(offset<total?offset:0);
        }
        $('[data-count]').textContent='已选 '+total+' 个本地版本 · '+(range.hidden?
          '预览默认勾选这些论文的单篇图，可逐项取消。':'分批预览，只读取并加入所选批次。');
        $('[data-many-read]').disabled=!total;
      }
      function draw(){
        const q=filter.value.trim().toLowerCase();
        let cursor=0;
        const items=$('.pm-items');
        items.innerHTML='';
        function more(){
          items.querySelector('[data-next-papers]')?.remove();
          const lines=[];
          while(cursor<allEntries.length&&lines.length<100){
            const i=cursor++,entry=allEntries[i];
            if(q&&![entry.doc.title,entry.doc.authors,label(entry)].join(' ').toLowerCase().includes(q))continue;
            const a=indexed.get(owner(entry.source))||[];
            lines.push(`<label class="pm-line"><input data-many-paper="${i}" type="checkbox" ${chosenEntries.has(entry)?'checked':''}>
              <span><b>${E(entry.doc.title)}</b><small>${E(label(entry))} · 解图 ${a.length} 项 · 已核 ${a.filter(r=>r.reviewed).length}</small></span></label>`);
          }
          if(cursor<allEntries.length)lines.push('<button data-next-papers>继续显示篇目</button>');
          items.insertAdjacentHTML('beforeend',lines.join(''));
          if(!items.children.length)items.textContent='没有匹配的本机工作区。';
          const next=items.querySelector('[data-next-papers]');
          if(next)next.onclick=more;
        }
        more();count();
      }
      filter.oninput=draw;
      scope.onchange=()=>{
        offset=0;chosenEntries.clear();
        if(scope.value==='project')projectEntries||=allEntries.filter(projectFilter(project));
        for(const entry of scope.value==='all'?allEntries:scope.value==='project'?projectEntries:[])chosenEntries.add(entry);
        draw();
      };
      $('.pm-items').onchange=e=>{
        const el=e.target;
        const entry=allEntries[Number(el.dataset.manyPaper)];
        if(entry){scope.value='selected';if(el.checked)chosenEntries.add(entry);else chosenEntries.delete(entry);}
        count();
      };
      $('[data-reviewed]').checked=onlyReviewed;
      $('[data-many-read]').onclick=()=>{
        offset=range.hidden?0:Number(range.value);
        onlyReviewed=$('[data-reviewed]').checked;load();
      };
      draw();
    }
    const desired=new Set(),preferred=new Set();
    if(discovery){
      const h=project.hypotheses.find(h=>h.id===active);
      if(!h)throw Error('原假说已变化，请重新打开本地发现。');
      const found=discover(h,discovery.selection,indexRows(rows,catalog),api);
      discovery={...discovery,...found};
      if(found.direct.length===1)preferred.add(key(found.direct[0].row));
      for(const row of [...found.direct.map(d=>d.row),...found.related.map(d=>d.row),...found.paths.flatMap(p=>p.steps)]){
        desired.add(key(row));
        const entry=available.get(owner(row));if(entry)chosenEntries.add(entry);
      }
    }
    async function load(){
      const papers=[],warnings=[...errors];
      box.innerHTML='<p data-progress></p><p role="alert"></p>';
      let done=0;
      const group=[...chosenEntries].slice(offset,offset+batchSize);
      for(const entry of group){
        try{
          check();
          $('[data-progress]').textContent='读取本机版本 '+(++done)+' / '+group.length;
          const input=await read(entry,true);
          const findings=(indexed.get(owner(entry.source))||[]).filter(r=>!onlyReviewed||r.reviewed);
          papers.push({entry,input,findings});
        }catch(e){
          if(!box.isConnected||!box.closest('dialog[open]'))return;
          warnings.push(entry.doc.title+' · '+e.message);
        }
      }
      try{check();review(papers,warnings);}catch(e){err(e);}
    }
    function review(papers,warnings){
      const choices=[],indexes=new Map(),edges=[],nodes=[];
      const references=new Set((project.hypotheses.find(h=>h.id===active)?.edges||[]).flatMap(e=>(e.knowledgeSources||[]).map(version)));
      function rowLine(r,input){
        if(discovery&&!desired.has(key(r))||indexes.has(key(r)))return '';
        let problem=r.identityConflict?'论文标识冲突':r.unavailable?'来源不可用':!usable(r.claim)?'缺少已匹配实体或属性':'';
        if(!problem)try{validateRow(input,r);}catch(e){problem=e.message;}
        const use=!problem&&preferred.has(key(r))&&!references.has(version(r));
        const i=choices.push(r)-1;
        indexes.set(key(r),i);
        return `<label class="pm-line"><input type="checkbox" data-many-row="${i}" ${use?'checked':''} ${problem?'disabled':''}>
          <span><b>${E(r.claim?describe(r.claim):'单项观察')}</b>
          <small>${E([locator(r),r.reviewed?'原文已核':'未经核查',r.claim&&detail(r.claim),problem].filter(Boolean).join(' · '))}</small>
          <small>${r.wholeFigureInput?'解图使用整图':E((r.input||[]).map(k=>({figure:'原图',panel_crop:'Panel 裁切',caption_context:'仅图注和正文'})[k]||(r.reviewed&&r.blockId?.startsWith('manual-')?'人工核查 · 未记录模型图像输入':'图像输入未确认')).join('、'))}</small>
          ${E(r.observation||'')}</span></label>`;
      }
      const sources=papers.map(({entry,input,findings},i)=>{
        const lines=findings.map(r=>rowLine(r,input)).join('');
        const node=id=>input.nodes.find(n=>n.id===id)?.label||'?';
        const independent=input.nodes.filter(n=>!n.entityId).length;
        const canvas=!onlyReviewed&&!discovery&&input.nodes.length?
          `<details><summary>选取单篇图的部分节点和关系</summary>
          ${input.edges.map(e=>`<label class="pm-line"><input type="checkbox" data-many-edge="${edges.push({i,id:e.id})-1}" data-of="${i}">
          <span>${E([node(e.from),e.label,node(e.to)].join(' '))}<small>${E(Merge.statement(e.context))}</small></span></label>`).join('')}
          ${input.nodes.map(n=>`<label class="pm-line"><input type="checkbox" data-many-node="${nodes.push({i,id:n.id})-1}" data-of="${i}">${E(n.label)}</label>`).join('')}</details>`:'';
        return `<details open><summary>${E(entry.doc.title)}</summary><small>${E(label(entry))} · 修订 ${input.revision}</small>
          ${canvas?`<label class="pm-line"><input type="checkbox" data-many-canvas="${i}" checked><span>整张单篇图 · ${input.nodes.length} 节点 / ${input.edges.length} 关系
          ${independent?`<small>${independent} 个节点尚未绑定实体，跨篇同名时独立保留。</small>`:''}</span></label>${canvas}`:
          '<small>'+(input.nodes.length?'含单篇图，本次仅选解图。':'尚未保存单篇图。')+'</small>'}
          ${lines||'<small>未找到符合条件的解图命题。</small>'}</details>`;
      }).join('');
      const localIndex=indexRows(choices,catalog);
      const stale=(discovery?.stale||[]).map(r=>`<p>旧依据待复核 · ${E(r.title+' · '+locator(r)+' · '+describe(r.claim))}</p>`).join('');
      const options=project.hypotheses.map(h=>`<option value="${E(h.id)}" ${active===h.id?'selected':''}>${E(h.name)}</option>`).join('');
      box.innerHTML=`<div class="pm-tools"><button data-again>‹ 选择范围</button><b>${discovery?'本地发现':'多篇整合'}</b>
        <select data-target aria-label="目标假说"><option value="">＋ 新建假说</option>${options}</select>
        <input data-name aria-label="新假说名称" maxlength="240" value="多篇整合"></div>
        <div class="pm-columns"><section class="pm-items"><div class="pm-tools">
        ${nodes.length?'<button data-select-canvases>选取全部单篇图</button>':''}
        <button data-select-all>选取全部可用解图</button>
        <button data-clear>清空选择</button></div>${stale}
        ${sources||'<p>本地来源不可用，请核实文献版本与权限。</p>'}</section>
        <section class="pm-review"><strong>合并预览</strong><p data-counts aria-live="polite"></p><div data-discovery></div><div data-pairs></div>
        <p role="alert"></p><div data-log></div><small>${E(warnings.join(' · '))}</small></section></div>
        <div class="pm-tools"><small>可逐步选取。仅勾选项与必要端点将写入。未核查的解图不计支持票。</small>
        ${discovery?'<button data-dismiss>驳回所选</button>':''}<button data-many-apply class="primary">确认加入</button></div>`;
      const target=$('[data-target]'),name=$('[data-name]'),confirm=$('[data-many-apply]'),dismiss=$('[data-dismiss]');
      const endpoints=new Map();
      for(const r of choices)if(usable(r.claim))for(const p of [r.claim.from,r.claim.to])endpoints.set(identity(p),p);
      for(const {input} of papers)for(const n of input.nodes)if(n.entityId)endpoints.set(identity(n),{...n,name:n.label});
      function changedTarget(){
        const h=project.hypotheses.find(h=>h.id===target.value);
        name.hidden=!!h;
        const existing=new Map();
        for(const n of h?.nodes||[]){
          if(!n.entityId)continue;
          const k=identity(n);
          if(!existing.has(k))existing.set(k,[]);
          existing.get(k).push(n);
        }
        $('[data-pairs]').innerHTML=[...endpoints.values()].map((p,i)=>{
          const matches=existing.get(identity(p));
          if(!matches?.length)return '';
          const selected=matches.filter(n=>discovery?.selection.includes(n.id));
          return `<label>${E(pointName(p))}<select data-bind="${i}">
            ${matches.length>1?'<option value="">请选择一个现有实例</option>':''}
            ${matches.map(n=>`<option value="${E(n.id)}" ${selected.length===1&&selected[0]===n?'selected':''}>${E(n.label+' · '+n.condition+' ['+n.x+', '+n.y+']')}</option>`).join('')}
            <option value="new">新建独立实例</option></select></label>`;
        }).join('');
      }
      const selected=()=>all('[data-many-row]:checked').map(el=>choices[Number(el.dataset.manyRow)]);
      const opts=()=>{
        const options=papers.map(()=>({nodes:[],edges:[]}));
        for(const [kind,items] of [['edge',edges],['node',nodes]]){
          for(const el of all('[data-many-'+kind+']:checked')){
            const {id,i}=items[Number(el.getAttribute('data-many-'+kind))];
            options[i][kind+'s'].push(id);
          }
        }
        const full=new Set(all('[data-many-canvas]:checked').map(el=>Number(el.dataset.manyCanvas)));
        return papers.map((p,i)=>({...p,options:full.has(i)?{}:options[i].nodes.length||options[i].edges.length?options[i]:null}));
      };
      for(const input of all('[data-of]'))input.checked=true;
      const inputs=all('[data-many-row]'),endpointKeys=[...endpoints.keys()];
      const reviewBox=$('[data-discovery]');
      function suggestions(h){
        const anchors=new Map();
        if(!h.nodes.some(n=>n.entityId)){
          for(const row of choices){
            if(!usable(row.claim)||row.unavailable||row.identityConflict)continue;
            for(const p of [row.claim.from,row.claim.to])anchors.set(identity(p),{...p,id:identity(p)});
            if(anchors.size>=128)break;
          }
        }
        const seed=anchors.size?{...h,nodes:[...anchors.values()]}:h;
        const found=discovery||discover(seed,[],localIndex,api);
        const accepted=new Set(h.edges.flatMap(e=>(e.knowledgeSources||[]).map(version)));
        reviewBox.innerHTML=reviewHTML(found,E,steps=>{
          const missing=steps.filter(r=>!accepted.has(version(r)));
          const ids=missing.map(r=>indexes.get(key(r)));
          if(!ids.length)return steps.every(r=>references.has(version(r)))?'<small>各步来源已挂接</small>':'<small>已在合并预览中</small>';
          if(ids.some(i=>!inputs[i]||inputs[i].disabled))return '<small>请核对失效的来源。</small>';
          return `<button data-choose-observations="${ids.join(',')}">${steps.length>1?'勾选缺少的步骤':'勾选这项观察'}</button>`;
        });
      }
      reviewBox.onclick=e=>{
        const pick=e.target.closest('[data-choose-observations]');
        if(!pick)return;
        for(const id of pick.dataset.chooseObservations.split(','))inputs[id].checked=true;
        draw();
      };
      let result;
      function draw(){
        confirm.disabled=true;
        if(dismiss)dismiss.disabled=!target.value||!selected().length;
        reviewBox.innerHTML='';$('[role=alert]').textContent='';$('[data-log]').textContent='';$('[data-counts]').textContent='';
        try{
          check();
          const pairs=new Map(all('[data-bind]').map(el=>[endpointKeys[Number(el.dataset.bind)],el.value]));
          result=preview(project,{hypothesisId:target.value,name:name.value,papers:opts(),rows:selected(),catalog,pairs});
          const {counts:c,conflicts,diff,alerts,newNodes}=result;
          suggestions(result.project.hypotheses.find(h=>h.id===result.hypothesisId));
          $('[data-counts]').textContent=`新增 ${c.nodes} 节点、${c.edges} 关系、${c.linked} 挂接 · 同限定复用 ${c.reused} · 更新 ${c.updated}`;
          $('[data-log]').innerHTML=[['差异与冲突',conflicts.concat(diff)],['逐条判断',alerts],
            ['新节点位置',newNodes.map(n=>n.label+' ['+Math.round(n.x)+', '+Math.round(n.y)+']')]]
            .filter(([,a])=>a.length).map(([k,a],i)=>`<details ${i===0?'open':''}><summary>${k} · ${a.length}</summary>${a.slice(0,40).map(s=>`<p>${E(s)}</p>`).join('')}${a.length>40?'<small>预览前 40 项</small>':''}</details>`).join('');
          confirm.disabled=!result.changed;
        }catch(e){err(e);}
      }
      async function commit(reject=false){
        const proposed=result;
        box.inert=true;
        try{
          check();
          const picked=selected(),verify=reject?picked:[...picked,...proposed.attached],required=new Set(verify.map(owner));
          const current=new Map((await reload()).map(e=>[owner(e.source),e]));
          for(const {input,entry,options} of opts()){
            if(!options&&!required.has(owner(entry.source)))continue;
            const source=current.get(owner(entry.source));
            if(!source||stable(source.doc)!==stable(entry.doc)||(await read(source,true)).version!==input.version)
              throw Error('单篇版本或权限已变化，请重新选择。');
            check();
          }
          if(verify.length||opts().some(p=>p.options&&p.input.nodes.some(n=>n.entityId))||catalog.revision){
            const latest=await api.search({});
            const ids=new Set(latest.rows.filter(r=>!r.identityConflict&&!r.unavailable&&required.has(owner(r))).map(version));
            if(latest.catalog.revision!==catalog.revision||latest.catalog.candidateVersion!==catalog.candidateVersion||
              verify.some(r=>!ids.has(version(r))))
              throw Error('实体或解图已变化，请重新预览。');
          }
          check();
          const action=reject?preview(project,{hypothesisId:target.value,catalog,skip:picked}):proposed;
          if(action.changed)await save(action,check);
        }catch(e){err(e);}finally{box.inert=false;}
      }
      $('[data-again]').onclick=choose;
      if(nodes.length)$('[data-select-canvases]').onclick=()=>{
        for(const el of all('[data-many-canvas],[data-of]'))el.checked=true;
        draw();
      };
      $('[data-select-all]').disabled=!$('[data-many-row]:enabled');
      $('[data-select-all]').onclick=()=>{for(const el of all('[data-many-row]:enabled'))el.checked=true;draw();};
      $('[data-clear]').onclick=()=>{for(const el of all('input[type=checkbox]'))el.checked=false;draw();};
      box.onchange=e=>{
        const el=e.target;
        if(el===target)changedTarget();
        if(el.hasAttribute('data-many-canvas'))for(const input of all('[data-of="'+el.dataset.manyCanvas+'"]'))input.checked=el.checked;
        if(el.hasAttribute('data-of'))$('[data-many-canvas="'+el.dataset.of+'"]').checked=false;
        draw();
      };
      name.oninput=()=>{
        if(result&&!target.value)result.project.hypotheses.find(h=>h.id===result.hypothesisId).name=name.value.trim()||'多篇整合';
      };
      confirm.onclick=()=>commit();
      if(dismiss)dismiss.onclick=()=>commit(true);
      changedTarget();draw();
    }
    if(discovery)await load();else choose();
  }
  return {key,version,bindingBasis,preview,discover,indexRows,reviewHTML,subscribeLocal,verifyLocal,render,batch,needsReview,validateRow};
});
