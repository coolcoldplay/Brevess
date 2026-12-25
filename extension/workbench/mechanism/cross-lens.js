/* A temporary, non-interactive layer behind the live drawing. All source
   geometry stays in the editor and the graph's data never acquires a link. */
(function(root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.BrevessCrossLens = api;
})(globalThis, function() {
  'use strict';
  const lenses = new WeakMap();
  const types = { group:'实体与语境', path:'两步线索', parallel:'并列对照' };
  const fields = {species:'物种', model:'模型', population:'群体', state:'状态', location:'部位', compartment:'区室',
    time:'时间', dose:'剂量', intervention:'干预', control:'对照', endpoint:'终点', unit:'单位', denominator:'分母'};
  const changes = { increase:'↑', decrease:'↓', noDifference:'无显著差异', apply:'施加', remove:'去除',
    present:'存在', unknown:'方向待核' };
  const glyphs = {
    lens:'M13 12a5.5 5.5 0 1 1-11 0 5.5 5.5 0 1 1 11 0Zm9 0a5.5 5.5 0 1 1-11 0 5.5 5.5 0 1 1 11 0Z',
    prev:'m15 6-6 6 6 6', next:'m9 6 6 6-6 6', close:'M6 6l12 12M18 6 6 18',
    fit:'M3 9V4h5m8 0h5v5M3 15v5h5m8 0h5v-5', focus:'M12 2v5m0 10v5M2 12h5m10 0h5M19 12a7 7 0 1 0-14 0 7 7 0 1 0 14 0Z'
  };
  const clean = value => typeof value === 'string' ? value.trim().replace(/\s+/gu,' ') : '';
  const join = (words, sep=' · ') => words.filter(Boolean).join(sep);
  const titleOf = row => clean(row.title) || clean(row.doi) || (row.pmid ? 'PMID '+row.pmid : '') ||
    clean(row.paper) || clean(row.paperId) || '论文题名未记录';
  const locator = row => join([clean(row.figure) || clean(row.figureId), (row.panels||[]).join('、'),
    !row.panels?.length && row.blockId?.startsWith('evidence-argument-') && '整图']);
  const side = point => {
    const suffix = changes[point?.change];
    const term = clean(point?.attribute);
    return join([clean(point?.name),join([term, suffix && !term.endsWith(suffix) && suffix],'')],' ');
  };
  const sentence = claim => claim ? join([side(claim.from),side(claim.to)],'  /  ') : '';
  const unique = values => [...new Set(values.filter(Boolean))];
  const letter = i => i < 26 ? String.fromCharCode(65+i) : String(i+1);
  function element(parent, tag, cls, text) {
    const el = parent.ownerDocument.createElement(tag);
    if (cls) el.className = cls;
    if (text) el.textContent = text;
    parent.append(el);
    return el;
  }
  function graphic(parent, tag, attrs, text) {
    const el = parent.ownerDocument.createElementNS('http://www.w3.org/2000/svg',tag);
    for (const [key,value] of Object.entries(attrs)) el.setAttribute(key,value);
    if (text) el.textContent = text;
    parent.append(el);
    return el;
  }
  function icon(parent, name) {
    const svg = graphic(parent,'svg',{viewBox:'0 0 24 24','aria-hidden':'true',width:17,height:17});
    graphic(svg,'path',{d:glyphs[name],stroke:'currentColor','stroke-width':1.8,'stroke-linejoin':'round',
      'stroke-linecap':'round',fill:'none'});
  }
  function button(parent, action, name, glyph) {
    const el = element(parent,'button','cross-lens-button');
    el.type='button';
    el.dataset.lensAction=action;
    el.title=name;
    el.setAttribute('aria-label',name);
    if (glyph) icon(el,glyph);
    return el;
  }
  function describe(type,item,nodes) {
    if (type==='group') {
      const roles={self:'实体本身',base:'同义候选待核',isA:'下级实体',site:'所在部位',mention:'名称提及'};
      const rows = item.members.map(m=>({source:m,ids:[m.nodeId],text:nodes.get(m.nodeId)?.label,role:roles[m.kind]}));
      const bridges=unique(rows.map(r=>r.ids[0]));
      const kinds=new Set(item.members.map(m=>m.kind||item.kind));
      kinds.delete('self');
      const kind=kinds.has('mention')?'mention':kinds.size===0?'self':kinds.size===1?[...kinds][0]:'mixed';
      const relation = {self:bridges.length>1?'同一实体的不同实例':'同一节点，多篇来源',
        base:'同义候选待核',isA:'共同上级',site:'共同部位',mention:'仅名称提及',mixed:'不同关系，逐项核对'}[kind] || '共同线索';
      return {rows,relation,name:item.name,bridges,gaps:[],differences:[]};
    }
    const rows = item.steps.map((row,i)=>({source:row,ids:item.nodes[i],text:sentence(row.claim)}));
    const a = item.sharedSide || 'to', b = item.sharedSide || 'from';
    const bridges = unique([rows[0].ids[a==='to'?1:0],rows[1].ids[b==='to'?1:0]]);
    const sides = [a,b];
    const base = rows.some(({source},i)=>source.hierarchy?.[sides[i]]?.some(h=>h.id===item.via?.id && h.kind==='base'));
    const relation = item.kind==='class' ? (base ? '同义候选待核' : '共同上级') :
      bridges.length===1 ? '同一节点' : '同一实体的不同实例';
    const focus = type==='parallel' ? (a==='to' ? '共同终点' : '共同起点') : '中间实体';
    const differences=[];
    function compare(label,left,right) {
      if (clean(left)!==clean(right)) differences.push([label,clean(left)||'未注明',clean(right)||'未注明']);
    }
    const [x,y]=rows.map(r=>r.source.claim||{});
    const p=x[a], q=y[b];
    compare(focus+'属性',side({...p,name:''}),side({...q,name:''}));
    for (const [key,label] of Object.entries(fields)) compare(focus+label,p?.qualifiers?.[key],q?.qualifiers?.[key]);
    for (const [key,label] of Object.entries(fields)) compare(label,x.conditions?.[key],y.conditions?.[key]);
    compare('基线',x.baseline,y.baseline);
    compare('边界',x.boundary,y.boundary);
    const comparison = {replication:'已记录条件一致，方向相同',opposite:'已记录条件一致，方向相反'}[item.comparison];
    return {rows,relation,name:item.via?.name,bridges,gaps:unique(item.gaps||[]),differences,focus,comparison};
  }

  // Endpoint pairs alone cannot disambiguate parallel results or evidence
  // from a different edition. Only trace an existing, uniquely located path.
  function originalEdge(edges, row, explicit) {
    const [from,to]=row.ids, source=row.source;
    const options=edges.filter(e=>(e.from||e.source)===from && (e.to||e.target)===to);
    const matches = r => {
      if (r.workspaceId && source.workspaceId && r.workspaceId!==source.workspaceId) return false;
      const gen=r.generation??r.workspaceGeneration;
      if (gen!=null && source.generation!=null && gen!==source.generation) return false;
      if (r.resourceId && source.resourceId && r.resourceId!==source.resourceId) return false;
      if (r.fingerprint && source.fingerprint && r.fingerprint!==source.fingerprint) return false;
      return r.id && r.id===source.id || (r.workspaceId && r.workspaceId===source.workspaceId &&
        r.resourceId && r.resourceId===source.resourceId && r.claim?.claimId && r.claim.claimId===source.claim?.claimId);
    };
    if (explicit) return options.find(e=>e.id===explicit &&
      (!e.knowledgeSources?.length||e.knowledgeSources.some(matches)));
    const found=options.filter(e=>e.knowledgeSources?.some(matches));
    if (found.length) return found.length===1 ? found[0] : null;
    const [edge]=options;
    if (options.length!==1 || edge.knowledgeSources?.length) return null;
    const paper=edge.paperOrigin;
    if (paper?.workspaceId && source.workspaceId && paper.workspaceId!==source.workspaceId) return null;
    if (paper?.generation!=null && source.generation!=null && paper.generation!==source.generation) return null;
    return edge;
  }
  const center = n=>({x:n.x+n.width/2,y:n.y+n.height/2});
  const intersects = (a,b) => a.x < b.x+b.width && a.x+a.width > b.x && a.y < b.y+b.height && a.y+a.height > b.y;
  function paint(ctx) {
    ctx.layer?.remove();
    const {world,state}=ctx.options;
    const detail=ctx.detail;
    if (!detail) { ctx.layer=null; return; }
    const layer=graphic(world,'g',{class:'cross-lens-layer','pointer-events':'none','aria-hidden':'true'});
    ctx.layer=layer;
    world.prepend(layer);
    const visible=new Set([...world.querySelectorAll('.node[data-node]')].map(el=>el.dataset.node));
    const visibleNode=id=>!visible.size||visible.has(id)?ctx.nodes.get(id):null;
    const original=new Map([...world.querySelectorAll('.edge[data-edge]')].map(el=>
      [el.dataset.edge,el.querySelector('.edge-line')?.getAttribute('d')]));
    const zoom=Math.max(.04,Math.abs(world.getScreenCTM?.()?.a||1));
    const unit=1/zoom;
    const boxes=state.nodes.filter(n=>visibleNode(n.id));
    for (const r of world.querySelectorAll('.edge-label-set > rect')) {
      boxes.push(Object.fromEntries(['x','y','width','height'].map(k=>[k,Number(r.getAttribute(k))])));
    }
    const bridgeSet=new Set(detail.bridges);
    const rings=new Set();
    const tags=new Map();
    for (const [i,row] of detail.rows.entries()) {
      const pair=row.ids.map(visibleNode);
      row.hidden=pair.some(n=>!n);
      row.traced=false;
      if (row.hidden) continue;
      if (pair.length===2) {
        const e=originalEdge(state.edges||[],row,ctx.item.edgeIds?.[i]||row.source.edgeId);
        const d=original.get(e?.id);
        if (d) {
          graphic(layer,'path',{class:'lens-original','data-lens-source':i,d,fill:'none'});
          row.traced=true;
        }
      }
      for (const n of pair) {
        if (i<12) {
          const label=tags.get(n.id);
          if (!label) tags.set(n.id,{n,text:letter(i),i});
          else {
            label.text=label.text.length<5 ? label.text+'/'+letter(i) : label.text.slice(0,5)+'…';
            label.i=null;
          }
        }
        if (rings.has(n.id)) continue;
        rings.add(n.id);
        const bridge=bridgeSet.has(n.id);
        const pad=Math.min(5*unit,16);
        graphic(layer,'rect',{class:bridge?'lens-ring lens-shared':'lens-ring','data-lens-source':i,
          x:n.x-pad,y:n.y-pad,width:n.width+pad*2,height:n.height+pad*2,rx:9+pad,fill:'none'});
      }
    }
    // No arrows and no connection between the first and final endpoints.
    // A common node needs only one ring, never a synthetic self-loop.
    const points=detail.bridges.map(visibleNode).filter(Boolean).map(center);
    const labels=[];
    for (let i=1;i<Math.min(12,points.length);i++) {
      const a=points[i-1],b=points[i],dx=b.x-a.x,dy=b.y-a.y,dist=Math.hypot(dx,dy);
      if (dist<1) continue;
      const k=Math.min(95*unit,dist*.24)/dist;
      const x=(a.x+b.x)/2, y=(a.y+b.y)/2;
      graphic(layer,'path',{class:'lens-bridge',d:'M'+a.x+' '+a.y+' Q'+(x+dy*k)+' '+(y-dx*k)+' '+b.x+' '+b.y,
        fill:'none','stroke-dasharray':'6 6'});
      if (i===1) labels.push({x:x+dy*k/2,y:y-dx*k/2});
    }
    function tag(text,x,y,step) {
      const w=(step==null?16+Array.from(text).length*12:21)*unit,h=20*unit;
      const box={x:x-w/2,y:y-h/2,width:w,height:h};
      if (boxes.some(o=>intersects(box,o))) return false;
      boxes.push(box);
      const g=graphic(layer,'g',{class:'lens-tag',transform:'translate('+x+' '+y+') scale('+unit+')'});
      if (step!=null) g.dataset.lensSource=step;
      graphic(g,'rect',{x:-w/(2*unit),y:-10,width:w/unit,height:20,rx:6});
      graphic(g,'text',{'text-anchor':'middle',y:4},text);
      return true;
    }
    if (labels.length) {
      const {x,y}=labels[0];
      for (const move of [0,-23,23]) if (tag(detail.relation,x,y+move*unit)) break;
    }
    for (const {n,text,i} of tags.values()) {
      const c=center(n),d=17*unit;
      for (const [x,y] of [[n.x+n.width,n.y-d],[n.x-d,c.y],[n.x+n.width+d,c.y],[c.x,n.y+n.height+d]])
        if (tag(text,x,y,i)) break;
    }
  }

  function renderPanel(ctx) {
    const {panel,items,active,detail}=ctx;
    const doc=panel.ownerDocument;
    const previous=panel.contains(doc.activeElement) && doc.activeElement.dataset.lensAction;
    const opened=new Map([...panel.querySelectorAll('details')].map(el=>[el.className,el.open]));
    const previousScroll=panel.querySelector('.lens-body')?.scrollTop||0;
    const prior=panel.dataset.current;
    panel.dataset.current=active ? active.type+'-'+active.index : '';
    panel.classList.toggle('is-open',!!active);
    if (!active) ctx.minimized=false;
    panel.classList.toggle('is-minimized',!!ctx.minimized);
    panel.replaceChildren();
    const top=element(panel,'div','lens-top');
    const toggle=button(top,active?'collapse':'open',!active?'打开跨篇对照':
      ctx.minimized?'展开跨篇对照':'收起面板并保留画布对照','lens');
    toggle.classList.add('cross-lens-toggle');
    toggle.setAttribute('aria-expanded',String(!!active&&!ctx.minimized));
    element(toggle,'strong','', ctx.minimized&&detail.name?detail.name:'跨篇对照');
    if (!active) {
      const total=Object.values(items).reduce((sum,list)=>sum+list.length,0);
      element(toggle,'span','lens-count',String(total));
      toggle.title=Object.keys(types).map(type=>types[type]+' '+items[type].length).join(' · ');
    } else {
      const {type,index}=active, count=ctx.filtered.length;
      const prev=button(top,'prev','上一项','prev');
      element(top,'span','lens-index',(ctx.filtered.indexOf(index)+1)+' / '+count);
      const next=button(top,'next','下一项','next');
      prev.disabled=next.disabled=count<2;
      button(top,'fit','查看本组全部节点','fit').disabled=!detail.rows.some(r=>!r.hidden);
      button(top,'close','关闭跨篇对照','close');
      const nav=element(panel,'div','lens-switch');
      nav.setAttribute('role','group');nav.setAttribute('aria-label','对照类别');
      for (const [key,name] of Object.entries(types)) {
        const b=button(nav,'choose-'+key,name+' '+items[key].length);
        b.dataset.lensType=key;
        b.setAttribute('aria-pressed',String(type===key));
        b.disabled=items[key].length===0;
        element(b,'span','',name);
        element(b,'small','',String(items[key].length));
      }
      const body=element(panel,'div','lens-body');
      body.tabIndex=0;
      if(type==='parallel'&&ctx.facets.size>1){
        const filter=element(body,'select','lens-filter');
        filter.setAttribute('aria-label','按共同端点筛选并列观察');
        element(filter,'option','','全部 '+ctx.facets.size+' 组 · '+items.parallel.length+' 对观察').value='';
        for(const [id,f] of ctx.facets)
          element(filter,'option','',f.name+' · '+f.indices.length+' 对').value=id;
        filter.value=ctx.active.via||'';
      }
      const heading=element(body,'div','lens-heading');
      heading.setAttribute('role','status');
      element(heading,'strong','',detail.name || detail.focus || '对应实例');
      element(heading,'span','',detail.relation);
      const safety = type==='group' ? (detail.relation==='仅名称提及'?
        '组合或变体提到相同名称，不能据此拆分干预或归因。':'虚线只标出对照对象，不合并实体或证据。') :
        type==='parallel' ? '两项观察并列对照，不构成推断路径。' :
          '两步观察仍有断点，不能据此推断首尾因果。';
      const cap=detail.rows.length>12?'前 12 项加字母和虚线，其余仅标出外框。':'';
      element(body,'p','lens-safety',join([detail.comparison,detail.focus,safety+cap]));
      const sources=element(body,'div','lens-steps');
      for (const [i,row] of detail.rows.entries()) {
        const {source}=row, name=titleOf(source), place=locator(source);
        const b=button(sources,'step-'+i,'定位 '+letter(i)+' · '+join([name,place,row.text]));
        b.classList.add('lens-step');
        b.dataset.lensStep=i;
        b.disabled=row.hidden;
        element(b,'span','lens-letter',letter(i));
        const copy=element(b,'span','lens-copy');
        const line=element(copy,'span','lens-origin');
        element(line,'strong','',place || '图号未记录');
        if (row.role) element(line,'small','',row.role);
        else if (type!=='group') element(line,'small','',source.reviewed ? '来源已核' : '来源待核');
        element(copy,'span','lens-sentence',row.text);
        const c=source.claim;
        if(c){
          const reference=clean(c.conditions?.control)||clean(c.baseline);
          element(copy,'small','lens-reference',reference?'对照或基线 · '+reference:'对照或基线未注明');
          if(/无显著|不显著|未显著|未达显著|无统计学|未见显著|未报告显著|not significant|no significant|non-significant/iu.test(source.observation||''))
            element(copy,'small','lens-warning','同组图含未显著或未明确的比较，请核对原文。');
        }
        element(copy,'span','lens-paper',name);
        if (row.hidden) element(copy,'small','lens-warning','部分节点已隐藏，请展开后查看');
        else if (row.ids.length===2 && !row.traced)
          element(copy,'small','lens-warning','未定位到唯一原边，仅标出两个端点');
        icon(b,'focus');
      }
      if (detail.differences.length) {
        const table=element(body,'table','lens-differences');
        const header=element(element(table,'thead'),'tr');
        for (const key of ['差异或缺失','A','B']) element(header,'th','',key).scope='col';
        const rows=element(table,'tbody');
        for (const [label,a,b] of detail.differences) {
          const tr=element(rows,'tr');
          element(tr,'th','',label).scope='row';
          element(tr,'td','',a);
          element(tr,'td','',b);
        }
      }
      if (detail.gaps.length) {
        const review=element(body,'details','lens-gaps');
        const label=type==='path'?'断点与核查项':'核查项';
        element(review,'summary','',label+' · '+detail.gaps.length);
        const list=element(review,'ul');
        for (const gap of detail.gaps) element(list,'li','',gap);
        review.open=detail.gaps.length<=3 || !detail.differences.length;
      }
      if (type!=='group') {
        const review=element(body,'details','lens-observations');
        element(review,'summary','','查看两篇观察与完整条件');
        detail.rows.forEach(({source:r},i)=>{
          element(review,'strong','',join([letter(i),titleOf(r),locator(r)]));
          if (r.observation) element(review,'p','',r.observation);
          const c=r.claim||{};
          const conditions=Object.entries(fields).map(([key,label])=>c.conditions?.[key] && label+' '+c.conditions[key]);
          element(review,'p','',join([...conditions,c.baseline && '基线 '+c.baseline,c.boundary]) || '条件未注明');
        });
      }
      if (prior===panel.dataset.current) {
        for (const el of body.querySelectorAll('details')) if (opened.has(el.className)) el.open=opened.get(el.className);
        body.scrollTop=previousScroll;
      }
    }
    if (previous) {
      const restored=[...panel.querySelectorAll('button')].find(el=>el.dataset.lensAction===previous&&!el.disabled);
      (restored?.getClientRects().length?restored:toggle).focus({preventScroll:true});
    }
    position(ctx);
  }
  function position(ctx) {
    const {panel,shell}=ctx, width=shell.clientWidth;
    const view=shell.querySelector('#viewport-controls');
    const hint=shell.querySelector('#canvas-hint');
    const narrow=width < (ctx.active?468:244)+(view?.offsetWidth||0);
    const bottom=Math.max(narrow && view ? shell.clientHeight-view.offsetTop+8 : 14,
      hint && !hint.hidden ? shell.clientHeight-hint.offsetTop+6 : 0);
    panel.style.setProperty('--lens-bottom',Math.max(8,Math.min(bottom,shell.clientHeight-145))+'px');
    panel.classList.toggle('lens-tiny',width<326);
    panel.classList.toggle('lens-small',width<418);
    panel.classList.toggle('lens-narrow',width<=800);
  }
  function listen(ctx) {
    const {panel,shell}=ctx;
    function change(next) {
      if (lenses.get(ctx.options.svg)!==ctx) return;
      const {onChange}=ctx.options;
      draw({...ctx.options,active:next});
      onChange?.(next);
    }
    panel.addEventListener('change',event=>{
      if(!event.target.matches('.lens-filter'))return;
      const via=event.target.value;
      change({type:'parallel',via,index:ctx.facets.get(via)?.indices[0]||0});
      ctx.panel.querySelector('.lens-filter')?.focus({preventScroll:true});
    });
    panel.addEventListener('click',event=>{
      event.stopPropagation();
      const b=event.target.closest('button');
      if (!b||b.disabled) return;
      const action=b.dataset.lensAction;
      if (action==='close') return change(null);
      if (action==='open') return change({type:['path','parallel','group'].find(k=>ctx.items[k].length),index:0});
      if (!ctx.active) return;
      if (action==='collapse') {
        ctx.minimized=!ctx.minimized;
        return renderPanel(ctx);
      }
      if (b.dataset.lensType) return change({type:b.dataset.lensType,index:0});
      if (action==='next'||action==='prev') {
        const {index}=ctx.active, n=ctx.filtered.length;
        const at=(ctx.filtered.indexOf(index)+n+(action==='next'?1:-1))%n;
        return change({...ctx.active,index:ctx.filtered[at]});
      }
      if (action==='fit' || b.dataset.lensStep!==undefined) {
        const rows=action==='fit'?ctx.detail.rows:[ctx.detail.rows[Number(b.dataset.lensStep)]];
        const ids=unique(rows.filter(r=>r&&!r.hidden).flatMap(r=>r.ids));
        if (ids.length && ctx.options.focus) {
          if (panel.classList.contains('lens-narrow')&&!ctx.minimized) {
            ctx.minimized=true;
            renderPanel(ctx);
          }
          ctx.options.focus(ids);
        }
      }
    });
    panel.addEventListener('keydown',e=>{
      e.stopPropagation();
      if (e.isComposing || e.altKey || e.metaKey || e.ctrlKey || !ctx.active) return;
      if (e.key==='Escape') { e.preventDefault();change(null); }
      if (e.key==='ArrowLeft'||e.key==='ArrowRight') {
        e.preventDefault();
        panel.querySelector('[data-lens-action='+(e.key==='ArrowRight'?'next':'prev')+']')?.click();
      }
    });
    const win=panel.ownerDocument.defaultView;
    if (win.ResizeObserver) {
      ctx.resize=new win.ResizeObserver(()=>position(ctx));
      ctx.resize.observe(shell);
      for (const el of shell.querySelectorAll('#canvas-hint,#viewport-controls')) ctx.resize.observe(el);
    }
    // Zoom changes the world transform without necessarily rebuilding the
    // board. Keep the temporary labels at screen size, without intercepting pan.
    if (win.MutationObserver) ctx.zoom=new win.MutationObserver(()=>{
      if (!ctx.detail||ctx.frame) return;
      ctx.frame=win.requestAnimationFrame(()=>{
        ctx.frame=0;
        if (ctx.options.world.isConnected && ctx.scale!==ctx.options.world.getScreenCTM?.()?.a) {
          ctx.scale=ctx.options.world.getScreenCTM?.()?.a;
          paint(ctx);
        }
      });
    });
  }
  function cleanup(svg) {
    const ctx=lenses.get(svg);
    if (!ctx) return;
    ctx.zoom?.disconnect();
    ctx.resize?.disconnect();
    if (ctx.frame) ctx.panel.ownerDocument.defaultView.cancelAnimationFrame(ctx.frame);
    ctx.layer?.remove();
    ctx.panel.remove();
    lenses.delete(svg);
  }
  function draw(options) {
    const {svg,world,state,groups=[],paths=[],parallels=[],active}=options;
    const shell=svg?.closest('#canvas-shell') || svg?.parentElement;
    if (!world||!shell||!state||!(groups.length||paths.length||parallels.length)) return cleanup(svg);
    let ctx=lenses.get(svg);
    if (ctx && ctx.shell!==shell) { cleanup(svg);ctx=null; }
    if (!ctx) {
      const panel=element(shell,'section','cross-lens cross-lens-panel');
      panel.setAttribute('aria-label','跨篇对照');
      ctx={panel,shell};
      lenses.set(svg,ctx);
      listen(ctx);
    }
    ctx.options=options;
    ctx.items={group:groups,path:paths,parallel:parallels};
    ctx.item=active && Object.hasOwn(ctx.items,active.type) && Number.isInteger(active.index) ?
      ctx.items[active.type][active.index] : null;
    ctx.active=ctx.item?active:null;
    ctx.facets=new Map();
    if(ctx.active?.type==='parallel')for(const [i,item] of parallels.entries()){
      const id=item.via?.id;
      if(!id)continue;
      if(!ctx.facets.has(id))ctx.facets.set(id,{name:item.via.name,indices:[]});
      ctx.facets.get(id).indices.push(i);
    }
    if(ctx.active){
      const facet=ctx.facets.get(ctx.active.via);
      ctx.filtered=facet?.indices.includes(ctx.active.index)?facet.indices:ctx.items[ctx.active.type].map((_,i)=>i);
      if(ctx.active.via&&!facet?.indices.includes(ctx.active.index))ctx.active={type:active.type,index:active.index};
    }
    ctx.nodes=ctx.active?new Map(state.nodes.map(n=>[n.id,n])):null;
    ctx.detail=ctx.item?describe(active.type,ctx.item,ctx.nodes):null;
    ctx.zoom?.disconnect();
    if (ctx.active) ctx.zoom?.observe(world,{attributes:true,attributeFilter:['transform']});
    ctx.scale=ctx.active?world.getScreenCTM?.()?.a:null;
    paint(ctx);
    renderPanel(ctx);
  }
  return {draw,cleanup};
});
