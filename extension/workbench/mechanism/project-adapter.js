(function (root) {
  'use strict';
  const val = (v) => (typeof v === 'string' ? v : typeof v?.value === 'string' ? v.value : '');
  const kinds = { paper: '文献', figure: '整图', block: '证据块', panel: 'Panel' };
  const stance = (v) => (v === 'neutral' || !v ? 'pending' : v);
  const props = (obj, keys) =>
    Object.fromEntries(keys.filter((k) => obj?.[k] !== undefined).map((k) => [k, obj[k]]));
  const nodeFields = ['entityId','entityName','entityType','qualifiers','color', 'sizeMode', 'locked', 'layoutPinned', 'existenceClaim'];
  const edgeFields = [
    'knowledgeClaim','knowledgeSources',
    'endMarker',
    'lineStyle',
    'labelFraction',
    'routing',
    'polarity',
    'sourcePort',
    'targetPort'
  ];
  const layoutFields = ['routeOrder', 'refineRoutes', 'labelWidths'];
  function bibliography(entry) {
    const authors = (Array.isArray(entry.authors) ? entry.authors : [entry.authorText || entry.authors])
      .map((a) => (typeof a === 'string' ? a : a?.name || a?.literal || ''))
      .filter(Boolean)
      .join(', ');
    return {
      id: entry.stableId || entry.id || entry.paperId,
      title: entry.title || entry.displayTitle || '未命名文献',
      authors,
      year: String(entry.year || entry.publicationDate || '').slice(0, 4),
      journal: entry.journal || '',
      pmid: String(entry.pmid || ''),
      articleVersion: entry.articleVersion || entry.publicationType || '',
      accessLabel: entry.accessLabel || '',
      doi: entry.doi || '',
      workspaceId: entry.sourceDocuments?.find(d=>d.workspaceId&&!d.inventoryOnly)?.workspaceId || '',
      url: entry.url || entry.canonicalUrl || entry.sourceDocuments?.find(d=>/^https?:/.test(d.url))?.url ||
        (entry.pmid ? 'https://pubmed.ncbi.nlm.nih.gov/'+entry.pmid+'/' : '')
    };
  }
  // Use captured identifiers before consulting older free-text citation notes.
  function sourceDocument(resource, link = {}, paper = resource) {
    const d = paper.data || {}, meta = d.noteMetadata || {}, saved = resource.bibliography || paper.bibliography || {};
    const url = saved.url || d.url || paper.source?.url || paper.url || '';
    const keywords = Array.isArray(meta.keywords) ? meta.keywords.join(' ') : '';
    const pmid = String(saved.pmid || meta.pmid || paper.pmid ||
      (url+' '+keywords+' '+(link.note || '')).match(/(?:pubmed\.ncbi\.nlm\.nih\.gov\/|pmid\s*:?\s*)(\d{5,9})\b/i)?.[1] || '');
    const doi = saved.doi || meta.doi || paper.doi || d.doi || '';
    const version = saved.articleVersion || meta.articleType || (/\bpreprint\b|bioRxiv|medRxiv/i.test(keywords+' '+meta.journal) ? '预印本' : '');
    const accessLabel = saved.accessLabel || d.accessLabel ||
      (/^https?:\/\/pubmed\.ncbi\.nlm\.nih\.gov\//i.test(url) ? '摘要页' :
        d.nodes?.some(n=>/^(methods|results|discussion)\b/i.test(n.title)) ? '有正文章节' : '仅题录或未核实全文');
    return {
      ...saved,
      id: saved.id || resource.paperId || resource.source?.workspaceId ||
        (resource.sourceKind === 'plan' ? 'plan-materials' : 'saved-materials'),
      title: saved.title || paper.subtitle || meta.title || paper.title || '已关联材料',
      journal: saved.journal || meta.journal || '', pmid, doi,
      url: /^https?:\/\//i.test(url) ? url : pmid ? 'https://pubmed.ncbi.nlm.nih.gov/'+pmid+'/' : '',
      articleVersion: version, accessLabel
    };
  }
  function sourceFromRow(row, doc, figureLabel = '') {
    const d = row.data || {},
      kind = row.type === 'evidence-block' ? 'block' : row.type;
    let num =
      String(figureLabel || row.figureId || '')
        .match(/^(?:(?:fig(?:ure)?\.?|图)[\s-]*)?(S?\d+)\b/i)?.[1]
        ?.toUpperCase() || '';
    if (row.supplemental && !/^S/i.test(num) && num) num = 'S' + num;
    const panelIds = (d.panelIds || row.panelIds || (row.panelId ? [row.panelId] : [])).map(String);
    const panels = panelIds.map((p) => num + p);
    const locator =
      kind === 'paper'
        ? '整篇文献'
        : kind === 'figure'
          ? num
            ? 'Fig ' + num
            : figureLabel || row.title
          : kind === 'panel'
            ? panels[0] || row.title
            : d.panelLabel ||
              row.panelLabel ||
              (panels.length < 2
                ? panels[0]
                : panels.every(
                      (p, i) =>
                        i === 0 ||
                        (/^[A-Z]$/.test(panelIds[i]) &&
                          panelIds[i].charCodeAt(0) === panelIds[i - 1].charCodeAt(0) + 1)
                    )
                  ? panels[0] + '-' + panels.at(-1)
                  : panels.join('、')) ||
              row.title;
    const overview = Array.isArray(d.overview)
      ? Object.fromEntries(d.overview.map((v) => [v.key, v.value]))
      : d.overview || {};
    const summary =
      kind === 'figure'
        ? val(overview.coreConclusion) ||
          val(overview.figureQuestion) ||
          val(d.summary) ||
          val(row.sourceSnapshot?.inventory?.caption)
        : kind === 'block'
          ? val(d.groupConclusion) || val(d.conclusion) || val(d.established)
          : kind === 'panel'
            ? val(d.localInference) || val(d.directObservation)
            : val(d.abstract) || val(d.summary);
    const title =
      kind === 'paper'
        ? doc.title
        : val(d.displayName) || val(d.title) || val(d.purpose) || summary || row.title || locator;
    return {
      id: row.id,
      docId: doc.id,
      kind,
      title,
      locator: panelIds.length===1 && /^all$/i.test(panelIds[0]) && num ? 'Fig '+num+' 整图' : locator || kinds[kind],
      anchorId: d.panelAnchorId || d.figureAnchorId || d.paragraphAnchorId || '',
      page: d.pageNumber || row.sourceSnapshot?.inventory?.pageNumber || null,
      figureId: row.figureId || '',
      blockId: row.blockId || '',
      panelIds,
      summary,
      hints: [],
      method: val(d.method) || val(d.experimentalMethods),
      observations: [
        {
          id: 'finding',
          condition: val(d.comparison),
          text: val(d.observation) || val(d.directObservation) || summary,
          inference: summary
        }
      ],
      origin: props(row, [
        'type',
        'source',
        'availability',
        'sourceKind',
        'figureId',
        'panelId',
        'blockId',
        'parentResourceId',
        'sourceMismatch',
        'pdfPanelHash'
      ]),
      sourceKind: row.sourceKind || 'library'
    };
  }
  function projection(project, id) {
    const h = project.hypotheses.find((v) => v.id === id);
    if (!h) throw Error('假说已切换或移除');
    const sources = new Map(),
      docs = new Map(),
      links = project.materialLinks?.filter((l) => l.hypothesisId === id) || [];
    const resources = new Map((project.resources || []).map((r) => [r.id, r]));
    const plans = new Map();
    for (const pl of project.plans || [])
      for (const f of pl.figures || []) {
        for (const q of [
          ...(f.panels || []).map((x) => ({ ...x, type: 'panel', panelId: x.id })),
          ...(f.evidenceBlocks || []).map((x) => ({ ...x, type: 'block', blockId: x.id }))
        ])
          plans.set(q.id, { ...q, data: q, figureId: f.id, subtitle: pl.name, sourceKind: 'plan' });
      }
    function resolve(key, link = {}) {
      if (sources.has(key)) return sources.get(key);
      const resource = resources.get(key) ||
        plans.get(key) || {
          id: key,
          type: link.materialType || 'panel',
          title: link.sourceSnapshot?.resourceId || key,
          availability: 'unavailable',
          source: link.sourceSnapshot
        };
      const workspace = resource.source?.workspaceId;
      const paper = resources.get(resource.paperId) || (resource.type !== 'paper' && workspace &&
        [...resources.values()].find(r => r.type === 'paper' && r.source?.workspaceId === workspace &&
          r.source?.workspaceGeneration===resource.source?.workspaceGeneration));
      const doc = sourceDocument({...resource,bibliography:resource.bibliography||link.citation}, link, paper || resource);
      docs.set(doc.id, {...docs.get(doc.id), ...doc});
      const src = resource.mechanismSource ? {...resource.mechanismSource, id:key, docId:doc.id} :
        sourceFromRow(resource, doc, resource.figureId);
      sources.set(key, src);
      return src;
    }
    for (const key of h.recordedSources || []) sources.set(key,{...resolve(key), recorded:true});
    const bindings = [],
      nodeMaterials = [];
    for (const l of links) {
      const src = resolve(l.resourceId, l);
      if (l.targetType === 'edge')
        bindings.push({
          id: l.id,
          ...props(l,['knowledgeKey','knowledgeBasis']),
          ...(l.knowledgeKey ? {knowledgeHistory:(h.edges.find(e=>e.id===l.targetId)?.knowledgeHistory||[])
            .filter(r=>r.source&&root.BrevessKnowledgeMerge?.key(r.source)===l.knowledgeKey)
            .map(r=>({revision:r.source.revision,at:r.at,previous:r.previous}))} : {}),
          ...(l.needsReview ? {needsReview:true} : {}),
          edgeId: l.targetId,
          sourceId: src.id,
          obsId: l.observationId || 'finding',
          stance: stance(l.stance),
          evidenceTags: l.evidenceTags || [], note: l.note || ''
        });
      else
        nodeMaterials.push({
          id: l.id,
          ...(l.needsReview ? {needsReview:true} : {}),
          nodeId: l.targetId, stance: stance(l.stance),
          ...(l.nodeBasis ? {nodeBasis:l.nodeBasis} : {}),
          ...(l.observationId ? {obsId:l.observationId} : {}),
          sourceId: src.id,
          docId: src.docId,
          role: l.materialRole || 'background',
          evidenceTags: l.evidenceTags || [], note: l.note || ''
        });
    }
    // Keep historical background papers and node fields editable without converting their storage on load.
    for(const n of h.nodes)if(n.resourceId&&!nodeMaterials.some(m=>m.nodeId===n.id&&m.sourceId===n.resourceId)){
      const src=resolve(n.resourceId);
      nodeMaterials.push({id:'legacy-node:'+n.id,nodeId:n.id,sourceId:src.id,docId:src.docId,
        legacyNode:true,stance:stance(n.materialStance),nodeBasis:n.materialBasis,role:n.materialRole||'background',note:n.materialNote||'',evidenceTags:n.materialTags||[]});
    }
    for(const edge of h.edges)for(const [index,item] of (edge.papers||[]).entries()){
      const key=item.resourceId||item;
      if(bindings.some(b=>b.edgeId===edge.id&&b.sourceId===key) || edge.bindings?.some(b=>b.resourceId===key))continue;
      const src=resolve(key),annotation=edge.paperAnnotations?.find(r=>r.resourceId===key);
      bindings.push({id:'legacy-paper:'+edge.id+':'+index,edgeId:edge.id,sourceId:src.id,legacyPaper:true,
        obsId:'finding',stance:stance(annotation?.stance),note:annotation?.note||'',evidenceTags:annotation?.evidenceTags||[]});
    }
    for (const e of h.edges)
      for (const [i, b] of (e.bindings || []).entries()) {
        const src = resolve(b.resourceId);
        bindings.push({
          id: 'legacy:' + e.id + ':' + i,
          edgeId: e.id,
          sourceId: src.id,
          obsId: 'finding',
          stance: stance(b.stance),
          evidenceTags: b.evidenceTags || [], note: b.note ?? b.judgement ?? '',
          legacyIndex: i
        });
      }
    const router = root.Workbench,
      byNode = new Map(h.nodes.map((n) => [n.id, n]));
    function edgeView(e) {
      const out = {
        id: e.id,
        from: e.source,
        to: e.target,
        claim: e.condition || '',
        polarity: 'neutral',
        ...(e.claim ? { name: e.claim } : { hideName: true }),
        ...props(e, edgeFields), ...(e.paperOrigin ? {paperOrigin:e.paperOrigin} : {})
      };
      const from = byNode.get(e.source),
        to = byNode.get(e.target);
      if (!router?.autoPorts || !from || !to || out.routing || (!e.waypoints?.length && !e.labelPosition))
        return out;
      const defaults = router.autoPorts(from, to),
        a = router.port(from, e.sourcePort, defaults.source),
        b = router.port(to, e.targetPort, defaults.target);
      const port = ({ side, offset }) => ({ side, offset }),
        xy = ({ x, y }) => ({ x, y });
      let pts;
      if (e.waypoints?.length) {
        pts = [xy(a), ...e.waypoints, xy(b)];
        out.routing = { sourcePort: port(a), targetPort: port(b), points: pts, preserveOffsets: true };
      }
      if (e.labelPosition && out.labelFraction === undefined) {
        pts ||= router.route(e, h.nodes).points;
        let total = 0,
          best = Infinity,
          along = 0;
        for (let i = 1; i < pts.length; i++) {
          const p = pts[i - 1],
            q = pts[i],
            dx = q.x - p.x,
            dy = q.y - p.y,
            len = Math.hypot(dx, dy);
          if (!len) continue;
          const t = Math.max(
            0,
            Math.min(1, ((e.labelPosition.x - p.x) * dx + (e.labelPosition.y - p.y) * dy) / (len * len))
          );
          const d = Math.hypot(e.labelPosition.x - p.x - dx * t, e.labelPosition.y - p.y - dy * t);
          if (d < best) {
            best = d;
            along = total + t * len;
          }
          total += len;
        }
        if (total) out.labelFraction = along / total;
      }
      return out;
    }
    return {
      version: 1,
      title: h.name,
      ...(h.knowledgeDecisions ? {knowledgeDecisions:h.knowledgeDecisions} : {}),
      // Legacy topic names are only a fallback until this graph gets its own labels.
      // An explicitly empty list must keep deleted labels from reappearing.
      ...(Array.isArray(h.nodeColorLabels) ? {nodeColorLabels: structuredClone(h.nodeColorLabels)}
        : Array.isArray(h.readingGuide?.topics)
          ? {nodeColorLabels: h.readingGuide.topics.map(t => ({color:t?.color, name:t?.name}))}
          : {}),
      documents: [...docs.values()],
      sources: [...sources.values()],
      bindings,
      nodeMaterials,
      ...props(h.mechanismLayout, layoutFields),
      nodes: h.nodes.map((n) => ({
        id: n.id,
        label: n.label || '节点',
        caption: n.condition || '',
        x: n.x ?? 0,
        y: n.y ?? 0,
        width: n.w ?? n.width ?? 146,
        height: n.h ?? n.height ?? 66,
        ...props(n, nodeFields), ...(n.paperMatches?.length ? {paperMatches:n.paperMatches} : {}), ...(n.paperOrigin ? {paperOrigin:n.paperOrigin} : {})
      })),
      edges: h.edges.map(edgeView)
    };
  }
  function apply(project, id, graph) {
    const h = project.hypotheses.find((v) => v.id === id);
    if (!h) throw Error('假说已移除');
    const nodes = new Map(h.nodes.map((n) => [n.id, n])),
      edges = new Map(h.edges.map((e) => [e.id, e]));
    const docs = new Map(graph.documents.map((d) => [d.id, d])),
      sources = new Map(graph.sources.map((s) => [s.id, s]));
    const oldLinks = new Map(
      (project.materialLinks || []).filter((l) => l.hypothesisId === id).map((l) => [l.id, l])
    );
    const refs = new Map((project.resources ||= []).map((r) => [r.id, r]));
    function capture(s) {
      const doc = docs.get(s.docId);
      const prior = refs.get(s.id);
      const before = prior?.bibliography;
      if (s.kind==='paper' && doc?.manualCitation && before?.manualCitation && before.id===doc.id &&
          (!before.pmid || before.pmid===doc.pmid) && (!before.doi || before.doi===doc.doi)) {
        prior.bibliography = doc;
        prior.title = prior.subtitle = doc.title;
        if (prior.mechanismSource) prior.mechanismSource.title = doc.title;
      }
      if (!refs.has(s.id)) {
        const row = {
          ...s.origin,
          id: s.id,
          type: s.kind,
          title: s.title,
          subtitle: doc?.title || '',
          docId: s.docId,
          bibliography: doc,
          mechanismSource: s,
          detail: s.summary || '',
          availability: s.origin?.availability || 'local'
        };
        project.resources.push(row);
        refs.set(s.id, row);
      }
    }
    h.nodes = graph.nodes.map((n) => {
      const v = {
        ...nodes.get(n.id),
        id: n.id,
        kind: nodes.get(n.id)?.kind || 'bio',
        label: n.label,
        condition: n.caption || '',
        x: n.x,
        y: n.y,
        w: n.width,
        h: n.height
      };
      const legacy=graph.nodeMaterials?.find(m=>m.nodeId===n.id&&m.legacyNode);
      if(legacy){
        if(legacy.stance!=='pending'||v.materialStance)v.materialStance=legacy.stance==='pending'?'neutral':legacy.stance;
        if(legacy.nodeBasis)v.materialBasis=legacy.nodeBasis;
        if(legacy.note||v.materialNote)v.materialNote=legacy.note;
        if(legacy.evidenceTags?.length||v.materialTags)v.materialTags=legacy.evidenceTags;
        if(legacy.role!=='background'||v.materialRole)v.materialRole=legacy.role;
      }else if(v.resourceId&&![...oldLinks.values()].some(l=>l.targetType==='node'&&l.targetId===n.id&&l.resourceId===v.resourceId) && !graph.nodeMaterials?.some(m=>m.nodeId===n.id&&m.sourceId===v.resourceId)){
        delete v.resourceId;delete v.materialStance;delete v.materialBasis;delete v.materialNote;delete v.materialTags;delete v.materialRole;
      }
      for (const k of nodeFields) delete v[k];
      return Object.assign(v, props(n, nodeFields));
    });
    h.edges = graph.edges.map((e) => {
      const prior = edges.get(e.id),
        v = {
          ...prior,
          id: e.id,
          source: e.from,
          target: e.to,
          claim: e.hideName
            ? ''
            : e.name || { positive: '促进', negative: '抑制', neutral: '关联' }[e.polarity],
          condition: e.claim || '',
          status: prior?.status || 'pending',
          kind: prior?.kind || 'main'
        };
      for (const k of edgeFields) delete v[k];
      if (e.routing?.points) {
        v.waypoints = e.routing.points.slice(1, -1);
        v.sourcePort = e.routing.sourcePort;
        v.targetPort = e.routing.targetPort;
      } else if (prior?.routing || prior?.waypoints) {
        delete v.route;
        delete v.waypoints;
      }
      if (!Number.isFinite(e.labelFraction)) delete v.labelPosition;
      if(prior?.papers?.length){
        const rows=graph.bindings.filter(b=>b.edgeId===e.id&&b.legacyPaper);
        v.papers=prior.papers.filter(item=>{
          const id=item.resourceId||item;
          return rows.some(b=>b.sourceId===id)||prior.bindings?.some(b=>b.resourceId===id)||
            [...oldLinks.values()].some(l=>l.targetId===e.id&&l.targetType==='edge'&&l.resourceId===id);
        });
        const annotations=rows.filter(b=>b.note||b.evidenceTags?.length||b.stance!=='pending')
          .map(b=>({resourceId:b.sourceId,note:b.note,evidenceTags:b.evidenceTags,stance:b.stance}));
        if(annotations.length||v.paperAnnotations)v.paperAnnotations=annotations;
      }
      v.bindings = graph.bindings
        .filter((b) => b.edgeId === e.id && b.legacyIndex !== undefined)
        .map((b) => {
          const original = prior?.bindings?.[b.legacyIndex] || {},
            kept = { ...original, resourceId: b.sourceId };
          if (b.note !== (original.note ?? original.judgement ?? '')) kept.note = b.note;
          if (b.evidenceTags?.length || original.evidenceTags) kept.evidenceTags = b.evidenceTags || [];
          if (b.stance !== stance(original.stance))
            kept.stance = b.stance === 'pending' ? 'neutral' : b.stance;
          return kept;
        });
      return Object.assign(v, props(e, edgeFields));
    });
    // Explicit removal does not silently re-create the same proposal on the next scan.
    const merge=root.BrevessKnowledgeMerge;
    if(merge){
      for(const old of edges.values()){
        if(!old.knowledgeSources?.length)continue;
        const live=h.edges.find(e=>e.id===old.id);
        const keys=new Set(graph.bindings.filter(b=>b.edgeId===old.id).map(b=>b.knowledgeKey));
        for(const row of old.knowledgeSources){
          if(live&&keys.has(merge.key(row)))continue;
          const decisions=(h.knowledgeDecisions||=[]),version=merge.version(row);
          if(!decisions.some(d=>d.version===version))decisions.push({version,action:'remove',at:new Date().toISOString()});
          if(live)live.knowledgeSources=live.knowledgeSources.filter(r=>merge.key(r)!==merge.key(row));
        }
      }
    }
    if (Array.isArray(graph.nodeColorLabels)) h.nodeColorLabels = structuredClone(graph.nodeColorLabels);
    const layout = props(graph, layoutFields);
    if (Object.keys(layout).length) h.mechanismLayout = layout;
    else delete h.mechanismLayout;
    const recorded = graph.sources.filter((s) => s.recorded);
    if (recorded.length) {
      h.recordedSources = recorded.map((s) => s.id);
      for (const s of recorded) {
        capture(s);
        if(!s.origin?.source?.workspaceId&&!s.id.startsWith('excerpt:'))refs.get(s.id).mechanismSource = s;
      }
    }
    const links = (project.materialLinks || []).filter((l) => l.hypothesisId !== id);
    for (const b of [
      ...graph.bindings.filter((b) => b.legacyIndex === undefined && !b.legacyPaper),
      ...(graph.nodeMaterials || []).filter(m=>!m.legacyNode)
    ]) {
      const prior = oldLinks.get(b.id);
      let s = sources.get(b.sourceId);
      if (!s && b.docId) {
        const doc = docs.get(b.docId),
          fig = doc?.figures?.find((f) => f.id === b.figureId);
        if (fig)
          s = {
            ...sourceFromRow(
              { id: fig.id, type: 'figure', figureId: fig.id, title: fig.title || fig.locator },
              doc,
              fig.locator
            ),
            locator: fig.locator
          };
        else if (doc) s = sourceFromRow({ id: 'paper:' + doc.id, type: 'paper' }, doc);
      }
      if (!s) throw Error('材料来源已变更，请重新选择');
      capture(s);
      const reviewed=prior?.needsReview&&['support','oppose'].includes(b.stance)&&(b.nodeId ? b.needsReview===false : b.stance!==prior.stance);
      const tags=reviewed?(b.evidenceTags||[]).filter(t=>!['待复核','材料更新待核','来源更新待核','解图待核','待核查'].includes(t)):b.evidenceTags;
      links.push({
        ...prior,
        ...(reviewed?{needsReview:false}:{}),
        ...(prior?.knowledgeKey&&merge&&b.stance!==stance(prior.stance)?
          {knowledgeBasis:merge.bindingBasis(h,h.edges.find(e=>e.id===b.edgeId)),needsReview:false}:{}),
        id: b.id,
        hypothesisId: id,
        targetType: b.nodeId ? 'node' : 'edge',
        targetId: b.nodeId || b.edgeId,
        resourceId: s.id,
        materialType:
          s.kind === 'block'
            ? 'evidence-block'
            : ['paper', 'figure', 'panel'].includes(s.kind)
              ? s.kind
              : 'paper',
        sourceKind: s.sourceKind || 'library',
        sourceSnapshot: prior?.sourceSnapshot || s.origin?.source || null,
        stance: !b.stance ? prior?.stance || 'neutral' : b.stance === 'pending' ? 'neutral' : b.stance,
        ...(b.nodeId && b.nodeBasis ? {nodeBasis:b.nodeBasis} : {}),
        note: b.note || '',
        ...(tags?.length || prior?.evidenceTags ? {evidenceTags: tags || []} : {}),
        ...(!prior?.citation && docs.get(s.docId)?.pmid && prior?.note!==b.note ?
          {citation:props(docs.get(s.docId),['pmid','doi','url','articleVersion','accessLabel'])}:{}),
        ...(prior && (prior.note !== b.note || JSON.stringify(prior.evidenceTags||[])!==JSON.stringify(b.evidenceTags||[]))
          ? {updatedAt:new Date().toISOString()} : {}),
        ...(b.nodeId ? { materialRole: b.role } : { observationId: b.obsId })
      });
    }
    project.materialLinks = links;
    for (const pl of project.plans || [])
      for (const fig of pl.figures || [])
        for (const panel of fig.panels || [])
          for (const link of panel.links || [])
            if (link.hypothesisId === id && link.edgeId && !h.edges.some((e) => e.id === link.edgeId))
              link.needsReview = true;
    return h;
  }
  const api = { sourceDocument, projection, apply, sourceFromRow, bibliography };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.BrevessProjectMechanism = api;
})(globalThis);
