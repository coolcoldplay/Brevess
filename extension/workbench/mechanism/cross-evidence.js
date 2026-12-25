/* Read-only joins of visible observations. A bridge is a question about two
   original measurements, never a new edge or an evidence vote. */
(function(root,factory){
  if(typeof module==='object'&&module.exports)module.exports=factory();
  else root.BrevessCrossEvidence=factory();
})(globalThis,function(){
  'use strict';
  const sides=['from','to'];
  const limits={rows:1600,lookups:3200,joins:1600,results:12,levels:12,nodes:24};
  const norm=s=>typeof s==='string'?s.normalize('NFKC').trim().replace(/\s+/gu,' '):'';
  const known=s=>norm(s)&&!/^(?:unknown|uncertain|n\/?a|unspecified|not reported|未知|不详|未说明|不确定|未报告|待核)$/iu.test(norm(s));
  const fields={species:'物种',model:'模型',population:'群体',time:'时间',dose:'剂量',compartment:'区室',
    endpoint:'终点',intervention:'干预',control:'对照',unit:'单位',denominator:'分母',state:'状态',location:'部位'};
  const core=['species','model','time','dose','compartment','endpoint'];
  const validChange=s=>['increase','decrease','present','remove','apply'].includes(s);
  const pairKey=nodes=>JSON.stringify(nodes.map(ids=>JSON.stringify(ids)).sort());
  function measured(r){
    const c=r?.claim;
    if(!c||r.identityConflict||r.unavailable||r.needsReview||r.deleted||!known(r.observation)||
      !['causal','intervention','association'].includes(c.relation))return false;
    if(/(?:\b(?:hypothesis|hypothetical|inference|inferred|prediction|mention|design|schematic)\b|假说|推测|推断|概念提及|仅提及|实验设计|示意图)/iu.test(norm(c.role)))return false;
    return sides.every(s=>known(c[s]?.entityId)&&known(c[s].attribute)&&!c[s].unresolved)&&
      c.from.entityId!==c.to.entityId;
  }
  function build(rows){
    const all=[],byEntity=new Map();
    for(const row of rows){
      if(!measured(row))continue;
      all.push(row);
      for(const side of sides){
        const id=row.claim[side].entityId;
        if(!byEntity.has(id))byEntity.set(id,[]);
        byEntity.get(id).push(row);
      }
    }
    return {all,byEntity};
  }
  // A selected instance may resolve a repeated endpoint. A selection can
  // never stand in for a missing endpoint, even for a parent-class match.
  function locate(list,selected){
    if(!Array.isArray(list)||list.length>limits.nodes)return;
    const ids=[...new Set(list.filter(id=>typeof id==='string'&&id.trim()))];
    if(ids.length===1)return ids[0];
    const chosen=ids.filter(id=>selected.has(id));
    if(chosen.length===1)return chosen[0];
  }
  function levels(row,side){
    const p=row.claim[side],items=row.hierarchy?.[side];
    const refs=new Map([[p.entityId,{id:p.entityId,name:p.name,kind:'self'}]]);
    if(Array.isArray(items))for(const ref of items.slice(0,limits.levels)){
      if(!known(ref?.id)||!known(ref.name))continue;
      if(ref.kind==='self'&&ref.id===p.entityId)refs.set(ref.id,ref);
      if(!['isA','base'].includes(ref.kind)||ref.id===p.entityId)continue;
      if(!refs.has(ref.id)||ref.kind==='isA')refs.set(ref.id,ref);
    }
    return refs.values();
  }
  function changed(a,b){
    const keys=new Set([...Object.keys(a||{}),...Object.keys(b||{})]);
    return [...new Set([...keys].filter(k=>norm(a?.[k])!==norm(b?.[k])).map(k=>Object.hasOwn(fields,k)?fields[k]:'其他限定'))];
  }
  const complete=c=>core.every(k=>known(c.conditions?.[k]))&&known(c.baseline||c.conditions?.control);
  function comparison(a,b){
    // Equal directions on unlike attributes, controls or units do not
    // constitute a replication. Unknown values never count as agreement.
    if(a.relation!==b.relation||!complete(a)||!complete(b)||!validChange(a.from.change)||
      a.from.change!==b.from.change||norm(a.baseline)!==norm(b.baseline)||
      norm(a.boundary)!==norm(b.boundary)||changed(a.conditions,b.conditions).length)return;
    for(const side of sides){
      const x=a[side],y=b[side];
      if(x.entityId!==y.entityId||x.type!==y.type||norm(x.attribute)!==norm(y.attribute)||
        changed(x.qualifiers,y.qualifiers).length)return;
    }
    if([a,b].some(c=>!['increase','decrease'].includes(c.to.change)||
      [c.conditions,c.from.qualifiers,c.to.qualifiers].some(obj=>Object.values(obj||{}).some(s=>!known(s)))))return;
    return a.to.change===b.to.change?'replication':'opposite';
  }
  function gapsFor(item,left,right){
    const gaps=[],[a,b]=item.steps.map(r=>r.claim),share=item.sharedSide;
    const x=a[share||'to'],y=b[share||'from'];
    const term=share?'共同端':'中间实体';
    if(left.kind==='base'||right.kind==='base')gaps.push('同义候选待核，不能视为同一实体');
    if(left.kind==='isA'||right.kind==='isA')gaps.push(left.kind===right.kind?
      '仅同属上位类，亚群不可互替':'上下位实体不同，不能直接外推');
    if(item.steps.some(r=>!r.reviewed))gaps.push('未核查的观察不计票');
    if([a,b].some(c=>c.relation==='association'))gaps.push('相关观察不能推出因果');
    const changes=[a.from.change,a.to.change,b.from.change,b.to.change];
    if(changes.includes('noDifference'))gaps.push('无显著差异不代表等效或无作用');
    if(changes.some(k=>k!=='noDifference'&&!validChange(k)))gaps.push('变化方向不明确');
    if(norm(x.attribute)!==norm(y.attribute))gaps.push(term+'属性不一致');
    if(x.change!==y.change)gaps.push(term+'变化不一致');
    const qualifiers=changed(x.qualifiers,y.qualifiers);
    if(qualifiers.length)gaps.push(term+'限定不同或缺失 · '+qualifiers.join('、'));
    const conditions=changed(a.conditions,b.conditions);
    if(norm(a.baseline)!==norm(b.baseline))conditions.push('基线');
    if(conditions.length)gaps.push('条件不同或缺失 · '+conditions.join('、'));
    if(!complete(a)||!complete(b))gaps.push('适用条件或对照不完整');
    if(a.boundary||b.boundary)gaps.push('需核对原文适用边界');
    gaps.push(share?'仅作跨篇对照，不构成推断路径':'两步观察不能证明首尾直接作用或因果');
    return gaps;
  }
  // Interleave eligible paper pairs before taking another example from a
  // prolific study. Every iteration consumes at most one bounded join probe.
  function *pairs(left,right){
    const l=[...left.values()],r=left===right?l:[...right.values()];
    for(let j=l===r?1:0;j<r.length;j++){
      for(let i=0;i<l.length;i++){
        if(l===r&&i+j>=l.length)break;
        const a=l[i],b=r[(i+j)%r.length];
        if(a[0].paper===b[0].paper)continue;
        yield [a,b];
      }
    }
  }
  function *join(left,right,side){
    const streams=[];
    // Lazy diagonals: never materialize the product, even on a very common
    // endpoint. A single paper pair cannot consume the first page of results.
    for(const [a,b] of pairs(left,right)){
      yield [a[0],b[0],side];
      if(a.length*b.length>1)streams.push({a,b,i:1});
    }
    for(let i=0;i<streams.length;i++){
      const s=streams[i],{a,b}=s;
      const x=s.i%a.length,y=(Math.floor(s.i/a.length)+x)%b.length;
      yield [a[x],b[y],side];
      if(++s.i<a.length*b.length)streams.push(s);
    }
  }
  function candidate(l,r,sharedSide,selected){
    const a=l.row.claim,b=r.row.claim;
    if(l.paper===r.paper)return;
    if(selected.size)for(const id of selected)if(!l.nodes.includes(id)&&!r.nodes.includes(id))return;
    const via=l.ref.kind==='self'?l.ref:r.ref;
    const kind=l.ref.kind===r.ref.kind&&l.ref.kind==='self'?'exact':'class';
    const item={kind,steps:[l.row,r.row],via:{id:via.id,name:via.name},nodes:[l.nodes,r.nodes]};
    if(sharedSide){
      item.sharedSide=sharedSide;
      const other=sharedSide==='to'?'from':'to';
      if(a[other].entityId===b[other].entityId){
        // The same pair would otherwise appear twice as two branches.
        if(kind!=='exact'||sharedSide!=='from')return;
        item.comparison=comparison(a,b);
        if(!item.comparison)return;
      }
    }else if(a.from.entityId===b.to.entityId||a.from.entityId===b.from.entityId||
      a.to.entityId===b.to.entityId||l.nodes[0]===r.nodes[1])return;
    const x=a[sharedSide||'to'],y=b[sharedSide||'from'];
    if(x.type&&y.type&&x.type!==y.type)return;
    item.gaps=gapsFor(item,l.ref,r.ref);
    const weak=Number(l.ref.kind==='base'||r.ref.kind==='base');
    const quality=Number(kind==='class')*100+weak*30+item.gaps.length-
      Number(!!item.comparison)*10-Number(!!l.row.reviewed)-Number(!!r.row.reviewed);
    return {item,quality,papers:JSON.stringify([l.paper,r.paper].sort())};
  }
  function pick(candidates,limit){
    const ranked=[...candidates.values()].sort((x,y)=>x.quality-y.quality);
    const result=[],via=new Map(),papers=new Map();
    while(ranked.length&&result.length<Math.min(limit,limits.results)){
      let best=0,cost=Infinity;
      for(let i=0;i<ranked.length;i++){
        const {item,quality,papers:key}=ranked[i];
        const score=quality+150*(via.get(item.via.id)||0)+15*(papers.get(key)||0);
        if(score<cost){best=i;cost=score;}
      }
      const [{item,papers:key}]=ranked.splice(best,1);
      result.push(item);
      via.set(item.via.id,(via.get(item.via.id)||0)+1);
      papers.set(key,(papers.get(key)||0)+1);
    }
    // Diversify the first page. Additional results for the interactive
    // reader keep rank order without repeating the greedy search.
    return result.concat(ranked.slice(0,limit-result.length).map(x=>x.item));
  }
  function find(index,{paperId,nodesFor,hidden=()=>false,selected=new Set(),entityIds,resultLimit}){
    const limit=Number.isInteger(resultLimit)?Math.max(1,Math.min(96,resultLimit)):limits.results;
    const groups=new Map(),sources=[],seen=new Set(),unique=new Set();
    let truncated=false,probes=0;
    if(entityIds){
      for(const id of entityIds){
        if(++probes>limits.lookups){truncated=true;break;}
        const list=index.byEntity.get(id);
        if(list)sources.push(list.values());
      }
    }else sources.push(index.all.values());
    // Work round-robin so a popular entity cannot hide a rare bridge.
    probes=0;
    for(let i=0;i<sources.length;i++){
      const it=sources[i],next=it.next();
      if(next.done)continue;
      if(++probes>limits.lookups||seen.size>=limits.rows){truncated=true;break;}
      sources.push(it);
      const row=next.value,c=row.claim;
      if(seen.has(row))continue;
      seen.add(row);
      if(entityIds&&!sides.every(side=>entityIds.has(c[side].entityId)))continue;
      if(hidden(row))continue;
      const paper=paperId(row);
      if(!known(paper)||paper.startsWith('unresolved:'))continue;
      const nodes=sides.map(side=>{
        const ids=nodesFor(row,side);
        if(ids?.length>limits.nodes||row.hierarchy?.[side]?.length>limits.levels)truncated=true;
        return locate(ids,selected);
      });
      if(!nodes.every(Boolean)||nodes[0]===nodes[1])continue;
      const key=JSON.stringify([paper,nodes,c.from.attribute,c.to.attribute,c.from.change,c.to.change,c.relation,
        c.baseline,c.conditions,c.boundary,!!row.reviewed]);
      if(unique.has(key))continue;
      unique.add(key);
      for(const side of sides)for(const ref of levels(row,side)){
        if(!groups.has(ref.id))groups.set(ref.id,{from:[new Map(),new Map()],to:[new Map(),new Map()]});
        const bucket=groups.get(ref.id)[side][Number(ref.kind!=='self')];
        if(!bucket.has(paper))bucket.set(paper,[]);
        bucket.get(paper).push({row,paper,nodes,ref});
      }
    }
    const bridged=new Set();
    function run(parallel){
      const queue=[],found=new Map();
      const add=(a,b,side)=>{
        if(a.size&&b.size&&(a.size>1||b.size>1||a.keys().next().value!==b.keys().next().value))
          queue.push(join(a,b,side));
      };
      for(const {from,to} of groups.values()){
        if(parallel){
          for(const [side,[exact,broad]] of [['from',from],['to',to]]){
            add(exact,exact,side);add(exact,broad,side);add(broad,broad,side);
          }
        }else{
          // A chain must be anchored in at least one measured entity, never
          // two siblings, a shared location or a pair of lexical guesses.
          add(to[0],from[0]);add(to[0],from[1]);add(to[1],from[0]);
        }
      }
      let tested=0;
      for(let i=0;i<queue.length;i++){
        const it=queue[i],next=it.next();
        if(next.done)continue;
        if(++tested>limits.joins){truncated=true;break;}
        queue.push(it);
        const [l,r,side]=next.value;
        const match=candidate(l,r,side,selected);
        if(!match)continue;
        // One pair can surface through several ancestors, or as a weaker
        // same-side comparison after it already formed an oriented bridge.
        const key=pairKey(match.item.nodes);
        if(parallel&&bridged.has(key))continue;
        if(!found.has(key)||match.quality<found.get(key).quality)found.set(key,match);
      }
      if(found.size>limit)truncated=true;
      const result=pick(found,limit);
      if(!parallel)for(const key of found.keys())bridged.add(key);
      return result;
    }
    const paths=run(false),parallels=run(true);
    return {paths,parallels,truncated};
  }
  return {build,find};
});
