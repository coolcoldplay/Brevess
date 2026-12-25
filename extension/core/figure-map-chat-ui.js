(function attach(root, factory) {
  const api = factory(root, root.SciLLM ||= {});
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.SciLLM.figureMapChatUI = api;
})(globalThis, function factory(root, SciLLM) {
  'use strict';
  const sending = new Set();

  // Submit a fixed catalog entry through the standard chat route. Never
  // substitute the live composer, its attachments or a selection as input.
  async function sendPrompt({context, isCurrent, blocked, busy, scoped, showStatus, openChat, submit, language}) {
    const key = context?.tabId;
    const notice = message => {
      showStatus(message, 'warning');
      return {success:false, code:'CHAT_MAP_NOTICE_SHOWN'};
    };
    if (!isCurrent(context)) return {success:false, code:'MECHANISM_DRAWING_CONTEXT_CHANGED'};
    if (blocked) return notice('当前网页不允许使用问答。');
    if (busy || sending.has(key)) return notice('问答正在生成，请完成后再试。');
    if (scoped) return notice('问答中已有选区、附件或限定范围，请处理后再生成整篇图表梳理。');
    const id = SciLLM.r16FigureMap.promptId;
    const defaults = SciLLM.DEFAULT_ARTICLE_CHAT_QUICK_PROMPTS;
    const localized = /^en/i.test(language) ? SciLLM.getBuiltinCatalog?.(language)?.settings?.articleChatQuickPrompts : defaults;
    const action = (localized || defaults).find(x => x.id === id);
    if (!action?.prompt) return notice('图表梳理提示词不可用，请重新打开侧栏。');
    sending.add(key);
    try {
      openChat();
      if (!isCurrent(context)) return {success:false, code:'MECHANISM_DRAWING_CONTEXT_CHANGED'};
      await submit({action});
      return {success:true};
    } finally { sending.delete(key); }
  }
  function alreadyAdded(chain, existing) {
    if (!existing || !chain?.edges?.length) return false;
    const edges = new Set(existing.edges?.map(e=>e.id));
    const nodes = new Set(existing.nodes?.map(n=>n.id));
    return chain.edges.some(edge=>edges.has(edge.id)) || chain.nodes.some(n=>nodes.has(n.id));
  }
  // A full board with parallel branches can span several screen widths.
  // Group outgoing links into readable rows in the sidebar. An endpoint
  // may appear again as the start of another group, without copying a node
  // into the actual draft. The complete graph remains available on demand.
  function groupedLayout(chain) {
    const groups = new Map(), nodes = [], edges = [];
    for (const edge of chain.edges) {
      if (!groups.has(edge.from)) groups.set(edge.from, []);
      groups.get(edge.from).push(edge);
    }
    let top = 5;
    for (const [id, outgoing] of groups) {
      const middle = top + 34 + 39 * (outgoing.length - 1);
      nodes.push({id, x:3, y:middle - 34, width:132, height:68});
      for (const edge of outgoing) {
        const y = top + 34;
        nodes.push({id:edge.to, x:201, y:top, width:132, height:68});
        edges.push({id:edge.id, labelX:176, labelY:y,
          path:'M135 ' + middle + ' C159 ' + middle + ' 146 ' + y + ' 164 ' + y + ' H200'});
        top += 78;
      }
      top += 4;
    }
    return {nodes, edges, width:336, height:top - 9};
  }
  // Keep the entire argument visible as a continuous track. Side evidence
  // joins the exact claim; an endpoint never becomes a second, detached card.
  function argumentLayout(chain) {
    const groups = new Map(chain.spine.map(id => [id,[]]));
    const owner = new Map(chain.spine.map(id => [id,id]));
    for (const [id,anchor] of owner) {
      for (const edge of chain.edges) {
        const next = edge.from===id ? edge.to : edge.to===id ? edge.from : '';
        if (next && !owner.has(next)) { owner.set(next,anchor); groups.get(anchor).push(next); }
      }
    }
    const boxes = new Map(), split = owner.size > groups.size;
    let remaining = owner.size-groups.size, row = 0, index = 0;
    const count = Math.max(groups.size,remaining);
    for (const [id,extra] of groups) {
      // Keep short paths in the first viewport even with many corroborating readings.
      boxes.set(id,{id, x:split ? 12 : 28, y:6+index*104, width:split ? 130 : 280, height:68, main:true});
      row = Math.min(count-remaining,Math.max(row,index-Math.floor(extra.length/2)));
      for (const key of extra) boxes.set(key,{id:key, x:194, y:6+(row++)*104, width:130, height:68});
      remaining-=extra.length;
      index++;
    }
    // Include a genuinely independent finding without manufacturing a link.
    let top = 6+count*104;
    for (const {id} of chain.nodes) {
      if (!boxes.has(id)) { boxes.set(id,{id,x:28,y:top,width:280,height:68}); top+=104; }
    }
    const routes = new Map();
    for (const edge of chain.edges) {
      for (const id of [edge.from,edge.to]) {
        const other = edge.from===id ? edge.to : edge.from;
        if (boxes.get(id).x===boxes.get(other).x) continue;
        if (!routes.has(id)) routes.set(id,[]);
        routes.get(id).push({edge,y:boxes.get(other).y});
      }
    }
    const ports=new Map();
    for (const [id,lines] of routes) {
      const gap=Math.min(13,46/Math.max(1,lines.length-1));
      lines.sort((a,b)=>a.y-b.y).forEach(({edge},i)=>{
        ports.set(id+'|'+edge.id,boxes.get(id).y+34+gap*(i-(lines.length-1)/2));
      });
    }
    const edges = chain.edges.map(({id,from,to}) => {
      const a=boxes.get(from), b=boxes.get(to);
      const main = a.main && b.main && chain.spine.indexOf(to)===chain.spine.indexOf(from)+1;
      if (a.x!==b.x) {
        const x1=a.x < b.x ? a.x+a.width : a.x, x2=a.x < b.x ? b.x : b.x+b.width;
        const y1=ports.get(from+'|'+id), y2=ports.get(to+'|'+id);
        return {id,labelX:168,labelY:(y1+y2)/2,path:'M'+x1+' '+y1+' C168 '+y1+' 168 '+y2+' '+x2+' '+y2};
      }
      const down=b.y>a.y, x=a.x+a.width/2, y1=a.y+(down ? 68 : 0), y2=b.y+(down ? 0 : 68);
      if (main || Math.abs(y2-y1)<=40) {
        return {id,main,labelX:x+24,labelY:(y1+y2)/2+9,path:'M'+x+' '+y1+' V'+y2};
      }
      const left = a.x<150, rim=left ? 2 : 334, port=left ? a.x : a.x+a.width;
      return {id,labelX:x+22,labelY:y1+(down ? 20 : -8),
        path:'M'+x+' '+y1+' v'+(down ? 15 : -15)+' H'+rim+' V'+(b.y+34)+' H'+port};
    });
    return {nodes:[...boxes.values()],edges,width:336,height:top-30};
  }
  function wrapLabel(label, width) {
    const limit = (width - 18) / 12;
    const units = s => Array.from(s).reduce((n,c)=>n + (/[A-Z]/u.test(c) ? .71 : c.charCodeAt(0) < 128 ? .56 : 1),0);
    const words = label.match(/[0-9]+(?:\.[0-9]+)?\s*[A-Za-zµμ%/]+|[A-Za-z0-9µμ][A-Za-z0-9µμ./+-]*|./gu) || [];
    const lines = [];
    let line = '';
    function append(piece) {
      if (line && units(line + piece) > limit) { lines.push(line.trimEnd()); line=''; }
      if (line || piece.trim()) line += piece;
    }
    for (const word of words) {
      if (units(word) <= limit) append(word);
      else for (const c of word) append(c);
    }
    if (line) lines.push(line.trimEnd());
    if (lines.length > 3) {
      lines.length = 3;
      while (units(lines[2] + '…') > limit) lines[2] = Array.from(lines[2]).slice(0,-1).join('');
      lines[2] += '…';
    }
    return lines;
  }
  function detailedLayout(chain) {
    if (chain.spine && SciLLM.computeChatFigureMapLayout && SciLLM.routeMechanismDrawingEdges) {
      const positions = SciLLM.computeChatFigureMapLayout(chain);
      const routes = SciLLM.routeMechanismDrawingEdges({...chain,positions});
      if (routes.length===chain.edges.length && routes.every(r=>!r.blocked)) {
        const nodes = chain.nodes.map(n=>({id:n.id,...positions[n.id],main:chain.spine.includes(n.id)}));
        const points = routes.flatMap(r=>r.points);
        const dx = Math.max(0,16-Math.min(...points.map(p=>p.x)));
        const dy = Math.max(0,16-Math.min(...points.map(p=>p.y)));
        for (const n of nodes) { n.x+=dx; n.y+=dy; }
        const edges = routes.map((route,i)=>{
          const {from,to} = chain.edges[i];
          return {id:route.edgeId, main:chain.spine.some((id,j)=>j && chain.spine[j-1]===from && id===to),
            path:route.points.map((p,j)=>(j?'L':'M')+(p.x+dx)+' '+(p.y+dy)).join(' '),
            labelX:route.label.x+dx,labelY:route.label.y+dy};
        });
        return {nodes,edges,width:16+Math.max(...nodes.map(n=>n.x+n.width),...points.map(p=>p.x+dx)),
          height:16+Math.max(...nodes.map(n=>n.y+n.height),...points.map(p=>p.y+dy))};
      }
    }
    return SciLLM.createMechanismNetworkLayout(chain,{viewportWidth:700});
  }
  function createPreviewGraph(chain, document = root.document, openEvidence) {
    const t = text => SciLLM.translateInterfaceText?.(text) || text;
    const wrap = document.createElement('div');
    const graph = document.createElement('div');
    graph.className = 'article-chat-map-graph';
    const toggle = document.createElement('button');
    toggle.type = 'button';
    toggle.className = 'article-chat-turn-action';
    function render(full) {
      const layout = full ? detailedLayout(chain)
        : chain.spine?.length ? argumentLayout(chain) : groupedLayout(chain);
      const svg = drawGraph(chain, layout, document, openEvidence);
      svg.style.minHeight = '0';
      svg.style.minWidth = full ? Math.ceil(layout.width) + 'px' : '0';
      svg.style.maxWidth = full ? 'none' : '460px';
      svg.style.marginInline = 'auto';
      graph.replaceChildren(svg);
      graph.scrollLeft = graph.scrollTop = 0;
      graph.tabIndex = 0;
      graph.setAttribute('aria-label', t(full || chain.spine?.length ? '查看完整连线' : '按起点分组显示联系'));
      toggle.textContent = t(full ? '适应侧栏' : '查看完整连线');
      toggle.setAttribute('aria-pressed', String(full));
    }
    toggle.addEventListener('click', () => render(toggle.getAttribute('aria-pressed') !== 'true'));
    render(false);
    wrap.append(graph, toggle);
    return wrap;
  }
  // Prefer a numbered marker on the actual curve. Route crossings can
  // share a midpoint, so short links reserve their space first.
  function positionMarkers(items, layout) {
    const placed = [];
    function fits(x,y) {
      return x>=10 && y>=10 && x<=layout.width-10 && y<=layout.height-10 &&
        !placed.some(p=>Math.hypot(p.x-x,p.y-y)<22) &&
        !layout.nodes.some(n=>x>n.x-11 && x<n.x+n.width+11 && y>n.y-11 && y<n.y+n.height+11);
    }
    for (const item of [...items].sort((a,b)=>a.length-b.length)) {
      let best;
      for (let i=0;i<41;i++) {
        const ratio=.5+(i%2 ? 1 : -1)*Math.ceil(i/2)*.024;
        const p=item.line.getPointAtLength(item.length*ratio);
        if (!fits(p.x,p.y)) continue;
        const clearance = Math.min(...placed.map(q=>Math.hypot(q.x-p.x,q.y-p.y)),38);
        const score=clearance-Math.abs(ratio-.5)*20;
        if (!best || score>best.score) best={x:p.x,y:p.y,score};
        if (score>=35) break;
      }
      if (!best) continue;
      placed.push(best);
      item.group.setAttribute('transform','translate('+best.x+' '+best.y+')');
      item.group.removeAttribute('visibility');
    }
  }

  function drawGraph(chain, layout, document, openEvidence) {
    const ns = 'http://www.w3.org/2000/svg';
    const node = (tag, attributes, text) => { const el = document.createElementNS(ns, tag); for (const [key, value] of Object.entries(attributes || {})) el.setAttribute(key, String(value)); if (text !== undefined) el.textContent = text; return el; };
    const svg = node('svg', { viewBox: `0 0 ${layout.width} ${layout.height}`, role: openEvidence ? 'group' : 'img',
      'aria-label': chain.spine ? '图表梳理主链与支持、反证及推断' : '机制草图：箭头表示促进，T 端表示抑制，无向虚线表示关联' });
    const defs = node('defs'); const prefix = 'chat-map-' + crypto.randomUUID();
    for (const [kind, path] of [['positive', 'M1 1L9 5L1 9'], ['negative', 'M8 0V10']]) {
        const marker = node('marker', { id: prefix + kind, viewBox: '0 0 10 10', refX: 9, refY: 5, markerWidth: 8, markerHeight: 8, orient: 'auto' });
        marker.append(node('path', { d: path, fill: 'none', stroke: '#555', 'stroke-width': 1.6 })); defs.append(marker);
    }
    svg.append(defs);
    const edges = new Map(chain.edges.map(edge => [edge.id, edge]));
    const markers = [];
    for (const placed of layout.edges) {
        const edge = edges.get(placed.id); if (!edge) continue;
        const logic = SciLLM.r16FigureMap?.logicRoles?.[edge.role];
        const relation = edge.context?.kind;
        const kind = SciLLM.r16FigureMap?.kinds?.[relation] || logic || {positive:'升高',negative:'降低',neutral:'关联'}[edge.polarity];
        const attrs = { d: placed.path, fill: 'none', stroke: placed.main ? '#34343a' : '#75757e',
          'stroke-width': placed.main ? 2 : 1.6, 'data-polarity': edge.polarity, 'data-role':edge.role || 'observation' };
        const plain = relation === 'association' || relation === 'comparison';
        const tentative = relation === 'estimate' || relation === 'hypothesis';
        if (tentative || (!relation && edge.polarity === 'neutral' && edge.role!=='support')) attrs['stroke-dasharray'] = '5 4';
        if (!plain && (logic || tentative || edge.polarity!=='neutral')) attrs['marker-end'] = `url(#${prefix + (logic || tentative ? 'positive' : edge.polarity)})`;
        const line = node('path', attrs);
        const refs = [...edge.panelEvidence.map(p=>p.figureId + ' · ' + p.panelId),
          ...(edge.blockEvidence || []).map(b=>b.figureId+' · '+b.panelIds.join('、')+' · '+b.blockId)];
        const title = [kind,edge.label,...refs].filter(Boolean).join('\n');
        line.append(node('title', {}, title));
        svg.append(line);
        if (openEvidence && chain.spine?.length) {
          const index = chain.edges.indexOf(edge);
          const marker = node('g', {role:'button',tabindex:'0','aria-label':(index+1)+' · '+title,
            'data-map-index':index,visibility:'hidden'});
          marker.append(node('title',{},title),node('circle',{r:9.75,fill:placed.main ? '#34343a' : '#f8f8fb',
            stroke:edge.role==='counter' ? '#9a4037' : '#626270','stroke-width':1.2}),
            node('text', {x:0,y:3.6,'text-anchor':'middle','font-size':10.5,'font-weight':600,
              fill:placed.main ? '#fff' : '#34343a'},index+1));
          const active=state=>{
            line.classList.toggle('map-edge-active',state);
            marker.classList.toggle('map-edge-active',state);
            if (state && line.nextSibling!==markers[0].group) line.parentNode.insertBefore(line,markers[0].group);
          };
          marker.addEventListener('keydown',event => {
            if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); openEvidence(index); }
          });
          marker.addEventListener('focus',()=>active(true));
          marker.addEventListener('blur',()=>active(false));
          for (const part of [line,marker]) {
            part.addEventListener('click',()=>openEvidence(index));
            part.addEventListener('pointerenter',()=>active(true));
            part.addEventListener('pointerleave',()=>active(false));
          }
          markers.push({line,group:marker,length:line.getTotalLength()});
        } else {
          const label = node('text', { x: placed.labelX, y: placed.labelY - 5, 'text-anchor': 'middle', 'font-size': 11,
            fill:edge.role==='counter' ? '#9a4037' : '#54545e' }, kind);
          label.append(node('title',{},title));
          svg.append(label);
        }
    }
    if (markers.length) {
      positionMarkers(markers,layout);
      for (const marker of markers) svg.append(marker.group);
    }
    const labels = new Map(chain.nodes.map(item => [item.id, item.label]));
    for (const placed of layout.nodes) {
        const label = String(labels.get(placed.id) || '');
        const group = node('g'); group.append(node('title', {}, label), node('rect', { x: placed.x, y: placed.y, width: placed.width, height: placed.height, rx: 10, fill: '#f5f5f7', stroke: placed.main ? '#72727b' : '#dddde3' }));
        const visible = wrapLabel(label, placed.width);
        visible.forEach((text, index) => group.append(node('text', { x: placed.x + placed.width / 2, y: placed.y + placed.height / 2 + (index - (visible.length - 1) / 2) * 18 + 4, 'text-anchor': 'middle', 'font-size': 12, fill: '#33343a' }, text)));
        svg.append(group);
    }
    return svg;
  }
  // Conservative prompts to inspect the two endpoints. These local checks
  // never infer an effect, move a citation, or change the saved model answer.
  function reviewCondition(from,to,edge) {
    if (edge.role==='inference' || edge.role==='counter') return '';
    const isolated = /离体|体外|分离(?:的|后)?(?:线粒体|细胞|组织|器官)|\b(?:ex vivo|in vitro|isolated (?:mitochondri\w*|cells|organs?|tissues?))\b/iu;
    const organism = /活体|体内|全身|小鼠|大鼠|受试者|患者|腹腔|静脉|\b(?:in vivo|systemic|mice|mouse|rats?|patients?)\b/iu;
    const inBody = value => !isolated.test(value) && organism.test(value);
    if ((isolated.test(from) && inBody(to)) || (isolated.test(to) && inBody(from))) return 'system';
    const baseline = /基线|建模验证|模型验证|模型行为差异确认|模型对照|\bbaseline\b/iu;
    if (baseline.test(from+' '+edge.label) && /改善|缓解|疗效|效应|\b(improv\w*|rescue\w*|efficacy|treatment effect)\b/iu.test(to)) return 'baseline';
    if (edge.role==='support') return '';
    const series = /剂量(?:相关|依赖|反应|序列|梯度)|\bdose[-– ](?:response|dependent|series)|\d\s*[-–—~～至]\s*\d/iu;
    const fixed = /\d\s*(?:[μµunmp]?g\s*(?:\/\s*kg|kg\s*[−-]1)|[μµunmp]M)\b/iu;
    return fixed.test(from) && !series.test(from) && series.test(to) ? 'series' : '';
  }

  // Count each distinct group once, regardless of how many links cite it.
  // Referencing one of its panels never silently promotes a whole group.
  function reviewEvidence(parsed, full, allowed) {
    const source = SciLLM.r16FigureMap.forDigest(full, allowed.sourceDigest);
    const byKey = new Map(allowed.rows.map(row => [row.key,row]));
    const linked = new Set([...parsed.data.edges,...parsed.data.nodes].flatMap(item => item.evidenceKeys || []));
    const reasons = new Map((parsed.data.unlinked || []).map(r=>[r.key,r.reason]));
    const groups = source.rows.filter(row => row.blockId);
    const total = source.coverage?.blocks ?? groups.length;
    const blocks = total > 0;
    const candidates = blocks ? groups : source.rows;
    const count = blocks ? total : source.coverage?.panels ?? candidates.length;
    const unused = candidates.filter(row => !linked.has(row.key)).map(row => ({
      row, ...(reasons.has(row.key) ? {reason:reasons.get(row.key)} : {}),
      supplied:byKey.has(row.key), separate:row.panelIds?.filter(id => linked.has(row.figureId+'::'+id)).length || 0
    }));
    const labels = new Map(parsed.data.nodes.map(node => [node.id,node.label]));
    const route = parsed.analysis.spine.length ? parsed.analysis.spine : parsed.analysis.proposed;
    const gaps = parsed.analysis.breaks.length;
    const components = parsed.analysis.components;
    const steps = parsed.data.edges.map((edge,index) => ({
      edge, index, from:labels.get(edge.from), to:labels.get(edge.to),
      caution:reviewCondition(labels.get(edge.from),labels.get(edge.to),edge),
      main:route.some((id,i)=>i && route[i-1]===edge.from && id===edge.to),
      evidence:edge.evidenceKeys.map(key=>byKey.get(key))
    }));
    return {blocks, count, used:candidates.length-unused.length, outside:count-candidates.length, unused,
      supplied:candidates.filter(row=>byKey.has(row.key)).length, steps, gaps, components,
      path:route.map(id=>labels.get(id)), proposed:!parsed.analysis.spine.length};
  }

  function createReview(parsed, full, allowed, document = root.document) {
    const english = /^en/i.test(document.documentElement.lang);
    const text = (zh,en) => english ? en : zh;
    const name = row => row.blockId ? row.title || row.figureId+' · '+row.panelIds.join('、') :
      row.figureId.replace(/^figure-/i,'Fig. ')+' '+row.panelId;
    const el = (tag,content,cls) => {
      const item = document.createElement(tag);
      if (content) item.textContent = content;
      if (cls) item.className = cls;
      return item;
    };
    const types = english ? {support:'Support',counter:'Counterevidence',inference:'Inference',positive:'Increase',negative:'Decrease',neutral:'Association'}
      : {support:'支持',counter:'反证',inference:'推断',positive:'升高',negative:'降低',neutral:'关联'};
    const r = reviewEvidence(parsed,full,allowed);
    const host = el('div','','article-chat-map-review');
    const notes = el('div','','article-chat-map-coverage');
    const number = r.used+' / '+r.count;
    notes.append(el('span',r.blocks ? text('已关联 '+number+' 个证据块',number+' evidence blocks linked') :
      text('已关联 '+number+' 个 Panel',number+' panels linked')));
    if (parsed.chain.spine) notes.append(el('span',text('点击连线编号查看证据','Select a link number for evidence')));
    if (r.components.length>1) notes.append(el('span',text('分为 '+r.components.length+' 组，组间未连接',
      r.components.length+' separate groups'),'map-attention'));
    if (r.gaps) notes.append(el('span',text('原主链有断点，仅展示已有联系','Original path incomplete. Showing existing links only.'),'map-attention'));
    const inferred=parsed.analysis.inferredKinds?.length;
    if (inferred) notes.append(el('span',text(inferred+' 条推断按待检假说显示',inferred+' inferences shown as hypotheses'),'map-attention'));
    host.append(notes);
    if (r.path.length>=3) {
      const path = el('div','','article-chat-map-path');
      path.append(el('strong',r.proposed ? text('可追溯路径','Linked path') : text('论证主线','Argument')));
      path.append(document.createTextNode(r.path.join(' → ')));
      host.append(path);
    }
    const nodes = parsed.data.nodes.filter(n=>n.evidenceKeys?.length || n.parentId);
    if (nodes.length) {
      const byKey = new Map(allowed.rows.map(row=>[row.key,row]));
      const parents = new Map(parsed.data.nodes.map(n=>[n.id,n.label]));
      const detail=el('details','','article-chat-map-evidence');
      detail.append(el('summary',text('节点层级与证据','Hierarchy and node evidence')+' · '+nodes.length));
      for (const n of nodes) {
        const item=el('details','','article-chat-map-step');
        item.append(el('summary',[parents.get(n.parentId),n.label].filter(Boolean).join(' › ')));
        for (const key of n.evidenceKeys || []) {
          const row = byKey.get(key);
          item.append(el('div',name(row)+' · '+(row.observation || row.inference),'article-chat-map-source'));
        }
        detail.append(item);
      }
      host.append(detail);
    }
    const relations = el('details','','article-chat-map-evidence');
    relations.append(el('summary', text('联系与证据','Links and evidence')));
    const reasons = {
      system:text('核对体内和离体实验的处理条件，区分直接观察与跨体系推断。','Check the in vivo and isolated preparations for extrapolation.'),
      series:text('核对单个剂量能否代表整个剂量序列。','Check if a single dose can represent a dose series.'),
      baseline:text('核对模型基线和干预后的效应是否有各自的对照。','Check the controls for baseline and treatment effects separately.')
    };
    const links = [];
    const flagged = r.steps.filter(step=>step.caution);
    if (flagged.length) {
      const review = el('button',text('条件待核对','Check conditions')+' · '+flagged.length,'map-attention');
      review.type = 'button';
      let next = 0;
      review.addEventListener('click',()=>open(flagged[next++ % flagged.length].index));
      notes.append(review);
    }
    function open(index) {
      const item=links[index];
      if (!item) return;
      relations.open = item.open = true;
      item.firstElementChild.focus({preventScroll:true});
      root.requestAnimationFrame(() => {
        if (item.isConnected && item.open) item.scrollIntoView({block:'start'});
      });
    }
    for (const step of r.steps) {
      const {edge} = step;
      const item = el('details','','article-chat-map-step');
      links.push(item);
      const label=el('summary');
      const {kinds,stances,dimensions}=SciLLM.r16FigureMap;
      const kind=english ? edge.kind : kinds?.[edge.kind];
      const stance=english ? edge.stance : stances?.[edge.stance];
      label.append(el('b',[step.index+1,kind || types[edge.role] || types[edge.polarity],stance].filter(Boolean).join(' · ')),
        document.createTextNode(step.from+(['association','comparison'].includes(edge.kind) ? ' — ' : ' → ')+step.to));
      if (edge.label) label.append(el('span',edge.label));
      if (edge.context) label.append(el('small',Object.entries(edge.context).map(([k,v])=>
        (english ? k : dimensions[k])+' '+v).join(' · ')));
      if (step.caution) label.append(el('span',reasons[step.caution],'map-attention'));
      label.append(el('small',step.evidence.map(name).join(' · ')));
      item.append(label);
      item.addEventListener('toggle',()=>{
        if (!item.open || item.childElementCount > 1) return;
        for (const row of step.evidence) {
          const part=el('div','','article-chat-map-source');
          part.append(el('b',name(row)));
          for (const message of new Set([row.goal,row.observation,row.inference].filter(Boolean))) part.append(el('div',message));
          if (row.limits) part.append(el('small',row.limits));
          item.append(part);
        }
      });
      relations.append(item);
    }
    try { host.append(createPreviewGraph(parsed.chain,document,open)); } catch { /* Keep the same text and sources on layout failure. */ }
    host.append(relations);
    if (r.used<r.count) {
      const pending=el('details','','article-chat-map-evidence article-chat-map-unlinked');
      pending.append(el('summary',text('未关联','Unlinked')+' · '+(r.count-r.used)));
      const list=el('ul');
      for (const {row,supplied,separate,reason:provided} of r.unused) {
        const reason=!supplied ? text('未纳入本轮上下文','Outside this request') : provided || (separate ?
          text('仅引用了其中 '+separate+' 个 Panel',separate+' panels cited individually') : text('本轮未引用','Not cited'));
        list.append(el('li',[name(row),reason,row.inference || row.observation].filter(Boolean).join(' · ')));
      }
      if (r.outside) list.append(el('li',text('另有 '+r.outside+' 项超出本轮容量',r.outside+' additional items outside the input limit')));
      pending.append(list);
      host.append(pending);
    }
    return host;
  }
  return Object.freeze({sendPrompt, reviewEvidence, createReview, createPreviewGraph, alreadyAdded, groupedLayout, argumentLayout, detailedLayout, wrapLabel});
});
