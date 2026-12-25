(function (root) {
  'use strict';
  const common = typeof module === 'object' && module.exports;
  const S = common ? require('./model.js') : root.MechanismStudio;
  const F = common ? require('./figure-workspace.js') : S.figureWorkspace;
  const val = (v) => (typeof v === 'string' ? v : v?.value || '');
  const clone = (x) => JSON.parse(JSON.stringify(x));
  const fields = (v, keys) =>
    Object.fromEntries(keys.filter((k) => v?.[k] !== undefined).map((k) => [k, v[k]]));
  const keyed = (rows) => new Map((rows || []).map((x) => [x.id, x]));
  const claimFields = row => fields(row,['sourceClaimId','sourceKey','sourceBlockId','knowledgeClaim']);
  function anchor(n, p) {
    if (!n || !p) return null;
    return {
      x: n.x + (p.side === 'right' ? n.width : p.side === 'left' ? 0 : n.width * p.offset),
      y: n.y + (p.side === 'bottom' ? n.height : p.side === 'top' ? 0 : n.height * p.offset)
    };
  }
  function project(v) {
    const config = v.drawing.studio || {},
      ns = keyed(config.nodes),
      es = keyed(config.edges),
      fs = v.materialFigures || {};
    const sources = F.projectMaterials(fs).filter((s) => s.kind !== 'block'),
      index = keyed(sources);
    for (const row of v.wholeFigureSources || []) {
      const source=index.get(row.id);
      const data={...F.projectSource(row),kind:'figure'};
      delete data.blockId;
      if(source) Object.assign(source,data,{title:source.title});
      else { sources.push(data); index.set(row.id,data); }
    }
    for (const row of v.sources) {
      const s = F.projectSource(row, row.condition);
      sources.push(s);
      index.set(s.id, s);
    }
    function unavailable(id, ref) {
      if (!index.has(id)) {
        const name = ref?.panelLabel || id,
          s = {
            id,
            kind: ref?.blockId ? 'block' : id.startsWith('fig:') ? 'figure' : 'panel',
            docId: 'article',
            figureId: ref?.figureId || '',
            title: '原材料待核对',
            locator: name,
            panelIds: ref?.panelIds || [],
            summary: '原始来源已变更',
            observations: [{ id: 'finding', text: '原始来源已变更', condition: '待核对', inference: '' }],
            hints: [],
            missing: true
          };
        index.set(id, s);
        sources.push(s);
      }
    }
    const nodes = v.nodes.map((n) => ({
        id: n.id,
        label: n.label,
        x: n.x,
        y: n.y,
        width: n.width || 146,
        height: n.height || 66,
        layoutPinned: !!n.pinned,
        caption: '',
        ...ns.get(n.id)
      })),
      nm = keyed(nodes),
      bindings = [];
    const edges = v.edges.map((e) => {
      const extra = es.get(e.id) || {},
        notes = keyed(extra.notes),
        refs = [];
      function judgment(id) {
        const note = notes.get(id);
        const stance = note?.stance || e.context?.stance;
        return {
          ...(note?.stance ? {evidenceStance:note.stance} : {}),
          stance: stance === 'against' ? 'oppose' : stance === 'support' ? 'support' : 'pending',
          note: note?.note || ''
        };
      }
      for (const b of e.evidence) {
        const sourceId = b.blockId
          ? b.figureId + '::' + b.blockId
          : b.figureId && b.panelIds[0]
            ? 'panel:' + b.figureId + ':' + b.panelIds[0]
            : 'historical:' + b.id;
        unavailable(sourceId, b);
        refs.push({
          id: b.id,
          edgeId: e.id,
          sourceId,
          obsId: 'finding',
          ...judgment(b.id),
          ...claimFields(b),
          types: F.gradeTypes(F.gradeOf(b.types)),
          needsReview: b.needsReview || b.unresolved,
          ...(b.legacy ? { legacy: true } : {})
        });
      }
      for (const b of config.figureBindings || [])
        if (b.edgeId === e.id) {
          unavailable(b.sourceId);
          refs.push({
            ...b,
            types: F.gradeTypes(F.gradeOf(b.types)),
            obsId: 'finding',
            ...judgment(b.id)
          });
        }
      const order = new Map((extra.order || []).map((id, i) => [id, i]));
      refs.sort((a, b) => (order.get(a.id) ?? Infinity) - (order.get(b.id) ?? Infinity));
      bindings.push(...refs);
      const start = anchor(nm.get(e.from), e.sourcePort),
        end = anchor(nm.get(e.to), e.targetPort);
      return {
        id: e.id,
        from: e.from,
        to: e.to,
        polarity: e.polarity,
        ...(Object.keys(e.context || {}).length ? {context:{...e.context}} : {}),
        ...(e.label ? { name: e.label } : { hideName: true }),
        claim: e.context?.summary || e.context?.condition || '',
        ...fields(extra, ['knowledgeClaim','lineStyle', 'endMarker', 'evidenceLayout', 'showAllEvidence', 'evidenceLimit', 'labelFraction']),
        ...fields(e, ['sourcePort', 'targetPort']),
        ...(e.waypoints?.length && start && end
          ? {
              routing: {
                sourcePort: e.sourcePort,
                targetPort: e.targetPort,
                points: [start, ...e.waypoints, end],
                preserveOffsets: !!extra.preserveOffsets
              }
            }
          : {})
      };
    });
    const nodeMaterials = config.nodeMaterials || [],
      materialTiles = config.tiles || [];
    for (const r of [...nodeMaterials, ...materialTiles]) unavailable(r.sourceId);
    return {
      version: 1,
      workspace: 'figure',
      ...(v.paperUrl ? { paperUrl: v.paperUrl } : {}),
      title: v.articleTitle || '本文图表梳理',
      nodes,
      edges,
      bindings,
      sources,
      documents: [{ id: 'article', title: v.articleTitle || '当前文献' }],
      figureDirectory: Object.values(fs).map((f) => ({
        id: f.figureId,
        label: f.figureLabel || f.figureId,
        title: sources.find((s) => s.id === 'fig:' + f.figureId)?.title || '',
        panels: Object.keys(f.panels || {})
      })),
      nodeMaterials,
      materialTiles,
      ...fields(config, ['nodeColorLabels','routeOrder', 'refineRoutes', 'spine','unlinked'])
    };
  }
  function command(v, g, {candidate=false}={}) {
    const snap = clone(v.snapshot),
      drawing = clone(v.drawing),
      before = project(v),
      oldNodes = keyed(snap.nodes),
      oldEdges = keyed(snap.edges),
      original = keyed(before.edges),
      sourceMap = keyed(g.sources);
    const oldBlocks = keyed(drawing.bindings);
    const semantic = n => JSON.stringify([n?.label,n?.entityId,n?.qualifiers,n?.entityType]);
    const oldInstances = keyed(before.nodes);
    const changedInstance = id => semantic(oldInstances.get(id)) !== semantic(g.nodes.find(n=>n.id===id));
    const nids = new Set(g.nodes.map((n) => n.id)),
      eids = new Set(g.edges.map((e) => e.id));
    if (
      g.nodes.length > 64 ||
      g.edges.length > 64 ||
      g.bindings.length > 512 ||
      g.nodeMaterials.length > 512 ||
      g.materialTiles.length > 512
    )
      throw Error('当前文献的画布最多支持 64 个节点、64 条联系和每类 512 项材料。');
    const now = Date.now();
    const reviewed = (old, value) =>
      old && val(old) === value ? old : { value, humanReviewed: !candidate, editedAt: candidate ? 0 : now };
    snap.nodes = g.nodes.map((n) => ({
      ...oldNodes.get(n.id),
      id: n.id,
      label: reviewed(oldNodes.get(n.id)?.label, n.label)
    }));
    drawing.positions = Object.fromEntries(
      g.nodes.map((n) => [
        n.id,
        { x: n.x, y: n.y, width: n.width, height: n.height, ...(n.layoutPinned ? { pinned: true } : {}) }
      ])
    );
    const config = {
      nodes: g.nodes.map((n) => ({
        id: n.id,
        ...fields(n, ['entityId','entityName','entityType','qualifiers','color']),
        ...(nids.has(n.parentId) ? {parentId:n.parentId} : {}),
        caption: n.caption || '',
        sizeMode: n.sizeMode || 'manual',
        locked: !!n.locked,
        width: n.width,
        height: n.height
      })),
      edges: [],
      figureBindings: [],
      nodeMaterials: g.nodeMaterials.map(ref=>{
        const old = oldNodes.get(ref.nodeId);
        const review = old && changedInstance(old.id);
        const fingerprint = ref.contentFingerprint || sourceMap.get(ref.sourceId)?.contentFingerprint;
        return {...ref,...(review ? {needsReview:true}:{}),...(fingerprint ? {contentFingerprint:fingerprint}:{})};
      }),
      unlinked:(g.unlinked || []).filter(r=>![...g.bindings,...g.nodeMaterials].some(b=>b.sourceId===r.sourceId)),
      tiles: g.materialTiles,
      ...fields(g, ['nodeColorLabels','routeOrder', 'refineRoutes', 'spine'])
    };
    drawing.bindings = [];
    drawing.legacyEvidence = [];
    const routes = {};
    snap.edges = g.edges.map((e) => {
      const old = oldEdges.get(e.id),
        oldView = original.get(e.id),
        label = S.edgeLabel(e),
        out = {
          ...old,
          id: e.id,
          from: e.from,
          to: e.to,
          polarity: e.polarity,
          label: reviewed(old?.label, label)
        };
      const changed =
        !old ||
        old.from !== e.from ||
        old.to !== e.to ||
        old.polarity !== e.polarity ||
        val(old.label) !== label;
      const contextChanged = JSON.stringify(e.context || {}) !== JSON.stringify(oldView?.context || {});
      const review =
        !!old &&
        (changed || contextChanged || e.claim !== oldView?.claim ||
          JSON.stringify(e.knowledgeClaim) !== JSON.stringify(oldView?.knowledgeClaim) ||
          [e.from, e.to].some(changedInstance));
      if (changed) {
        out.humanReviewed = !candidate;
        out.editedAt = candidate ? 0 : now;
      }
      if (contextChanged) drawing.edgeContexts[e.id] = {...e.context};
      if (e.claim !== (oldView?.claim || ''))
        drawing.edgeContexts[e.id] = {
          ...drawing.edgeContexts[e.id],
          summary: e.claim,
          ...(e.claim ? {} : { condition: '' })
        };
      const route = fields(e, ['sourcePort', 'targetPort']);
      if (e.routing) {
        Object.assign(route, fields(e.routing, ['sourcePort', 'targetPort']), {
          waypoints: e.routing.points.slice(1, -1)
        });
      }
      if (!e.routing && !oldView?.routing && v.drawing.edgeRoutes?.[e.id]?.waypoints)
        route.waypoints = v.drawing.edgeRoutes[e.id].waypoints;
      if (v.drawing.edgeRoutes?.[e.id]?.labelPosition && e.labelFraction === undefined)
        route.labelPosition = v.drawing.edgeRoutes[e.id].labelPosition;
      if (Object.keys(route).length) routes[e.id] = route;
      const extra = {
        id: e.id,
        ...fields(e, ['knowledgeClaim','endMarker', 'lineStyle', 'evidenceLayout', 'showAllEvidence', 'evidenceLimit', 'labelFraction']),
        ...(e.routing?.preserveOffsets ? { preserveOffsets: true } : {}),
        order: [],
        notes: []
      };
      const refs = g.bindings.filter((b) => b.edgeId === e.id);
      out.panelEvidence = [];
      for (const b of refs) {
        const src = sourceMap.get(b.sourceId);
        if (!src) throw Error('找不到引用的材料。');
        let id = b.id;
        const types = F.gradeTypes(F.gradeOf(b.types)),
          prior = oldBlocks.get(id);
        if (src.kind === 'block') {
          const catalog = v.sources.find((s) => s.id === src.id);
          if (!prior && !catalog) throw Error('证据块已变更，请重新核对。');
          const record = prior
            ? { ...prior }
            : {
                id,
                edgeId: e.id,
                figureId: catalog.figureId,
                blockId: catalog.blockId,
                panelIds: catalog.panelIds,
                sourceFingerprint: catalog.sourceFingerprint,
                contentFingerprint: catalog.contentFingerprint,
                ...claimFields(b),
                needsReview: false
              };
          if (!prior || b.reviewed || F.gradeOf(prior.types) !== F.gradeOf(types)) {
            record.types = types;
            record.needsReview = false;
          }
          if (review && prior) record.needsReview = true;
          if (!prior && b.needsReview) record.needsReview = true;
          drawing.bindings.push(record);
        } else if (src.kind === 'panel') {
          const prev = v.edges.find((x) => x.id === e.id)?.evidence.find((x) => x.id === b.id && x.legacy);
          const ref = prev
            ? old.panelEvidence[prev.index]
            : {
                figureId: src.figureId,
                panelId: src.panelIds[0],
                value: src.locator,
                unresolved: false,
                humanReviewed: true,
                editedAt: now
              };
          out.panelEvidence.push(ref);
          id = root.SciLLM.mechanismCanvasLegacyEvidenceId(e.id, ref);
          if (prev) {
            for (const other of old.panelEvidence.slice(prev.index + 1))
              if (root.SciLLM.mechanismCanvasLegacyEvidenceId(e.id, other) === id)
                out.panelEvidence.push(other);
          }
          if (ref.figureId && ref.panelId) {
            const saved = v.drawing.legacyEvidence?.find(
              (j) => j.edgeId === e.id && j.figureId === ref.figureId && j.panelId === ref.panelId
            );
            if (!prev || (b.reviewed && !review) || (!review && F.gradeOf(prev.types) !== F.gradeOf(types)))
              drawing.legacyEvidence.push({
                edgeId: e.id,
                figureId: ref.figureId,
                panelId: ref.panelId,
                types,
                needsReview: false
              });
            else if (review)
              drawing.legacyEvidence.push({
                edgeId: e.id,
                figureId: ref.figureId,
                panelId: ref.panelId,
                types: prev.types,
                needsReview: true
              });
            else if (saved) drawing.legacyEvidence.push(saved);
          }
        } else if (src.kind === 'figure') {
          const current=v.wholeFigureSources?.find(s=>s.id===src.id);
          const fingerprint=b.reviewed && !b.unresolved ? current?.contentFingerprint
            : b.contentFingerprint || current?.contentFingerprint;
          config.figureBindings.push({
            id,
            edgeId: e.id,
            sourceId: src.id,
            ...claimFields(b),
            types,
            ...(fingerprint ? {contentFingerprint:fingerprint} : {}),
            ...(b.unresolved ? {unresolved:true} : {}),
            ...(review || b.needsReview ? { needsReview: true } : {})
          });
        }
        if (b.note || b.evidenceStance) extra.notes.push({ id, note: b.note,stance:b.evidenceStance });
        extra.order.push(id);
      }
      if (out.panelEvidence.length > 32)
        throw Error('每条联系最多可直接引用 32 个独立 Panel，更多 Panel 可按证据块关联。');
      config.edges.push(extra);
      return out;
    });
    // Retain historical bindings which the host has archived without a live edge.
    drawing.bindings.push(...v.drawing.bindings.filter((b) => b.unresolved && !original.has(b.edgeId)));
    const known = new Set([...drawing.bindings.map((b) => b.id), ...config.edges.flatMap((e) => e.order)]);
    const story = drawing.story;
    for (const stage of story.stages || []) {
      stage.nodeIds = stage.nodeIds.filter((id) => nids.has(id));
      const ns = new Set(stage.nodeIds);
      stage.edgeIds = stage.edgeIds.filter((id) =>
        snap.edges.some((e) => e.id === id && ns.has(e.from) && ns.has(e.to))
      );
      stage.bindingIds = stage.bindingIds.filter(
        (id) =>
          known.has(id) &&
          stage.edgeIds.some((e) => config.edges.find((x) => x.id === e)?.order.includes(id))
      );
    }
    for (const [k, knownIds] of [
      ['baselineNodeIds', nids],
      ['baselineEdgeIds', eids],
      ['baselineBindingIds', known]
    ])
      if (story[k]) story[k] = story[k].filter((id) => knownIds.has(id));
    for (const id of Object.keys(drawing.edgeContexts)) if (!eids.has(id)) delete drawing.edgeContexts[id];
    drawing.edgeRoutes = routes;
    drawing.studio = config;
    snap.initialized = true;
    snap.drawing = drawing;
    return { type: 'restore_snapshot', snapshot: snap };
  }
  // Only the drawing is restored. Evidence always resolves against the open paper.
  function recover(current, backup) {
    const invalid = () => { throw Error('备份中的图或材料引用无效。'); };
    if (backup?.version !== 1 || backup.workspace !== 'figure') invalid();
    const currentSources = keyed(current.sources), importedSources = keyed(backup.sources);
    if (backup.paperUrl && current.paperUrl) {
      if (current.paperUrl !== backup.paperUrl) throw Error('这份备份属于另一篇论文。');
    } else {
      const ids = new Set(current.nodes.map(n => n.id));
      const sharedNode = backup.nodes?.some(n => ids.has(n.id) &&
        /^node-[a-f0-9-]{36}$/i.test(n.id));
      if (current.title !== backup.title || !sharedNode) throw Error('无法确认旧版备份属于当前论文。');
    }
    const lists = {nodes:64, edges:64, bindings:512, nodeMaterials:512, materialTiles:512};
    for (const [key, limit] of Object.entries(lists)) {
      const rows = backup[key];
      if (!Array.isArray(rows) || rows.length > limit ||
          rows.some(row => !row || typeof row.id !== 'string' ||
            !/^[a-zA-Z0-9_.:-]{1,160}$/.test(row.id) || row.id in Object.prototype) ||
          keyed(rows).size !== rows.length) invalid();
    }
    const nodes = keyed(backup.nodes), edges = keyed(backup.edges);
    if (backup.nodes.some(n => typeof n.label !== 'string' || !n.label.trim() ||
      ![n.x,n.y,n.width,n.height].every(Number.isFinite)) ||
      backup.edges.some(e => !nodes.has(e.from) || !nodes.has(e.to)) ||
      backup.bindings.some(b => !edges.has(b.edgeId)) ||
      backup.nodeMaterials.some(b => !nodes.has(b.nodeId))) invalid();
    for (const b of [...backup.bindings,...backup.nodeMaterials,...backup.materialTiles]) {
      const live = currentSources.get(b.sourceId), archived = importedSources.get(b.sourceId);
      if (!live || !archived || live.missing || live.kind !== archived.kind ||
          ((live.kind === 'block' || (live.kind === 'figure' && (live.contentFingerprint || archived.contentFingerprint))) && (live.sourceFingerprint !== archived.sourceFingerprint ||
          live.contentFingerprint !== archived.contentFingerprint))) {
        throw Error('备份中有已变更或无法定位的材料，请核对原文。');
      }
    }
    const graph = {...current, ...fields(backup, Object.keys(lists))};
    if (backup.unlinked && (!Array.isArray(backup.unlinked) || backup.unlinked.length>512 ||
      backup.unlinked.some(r=>typeof r?.reason!=='string' || typeof r.sourceId!=='string'))) invalid();
    for (const k of ['nodeColorLabels','routeOrder','refineRoutes','spine','unlinked']) {
      delete graph[k];
      if (Object.hasOwn(backup,k)) graph[k] = backup[k];
    }
    return graph;
  }
  const api = { project, command, recover };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.BrevessFigureStudio = api;
})(globalThis);
