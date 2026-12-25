(function (root) {
  'use strict';
  const local = typeof module === 'object' && module.exports;
  const studio = local ? require('./model.js') : root.MechanismStudio;
  const labels = local ? require('./figure-labels.js') : root.MechanismStudio.figureLabels;
  const canvas = local ? require('../../core/mechanism-canvas-model.js') : root.SciLLM;
  const grades = {
    sufficient: { label: '充分', ink: '#a3352c', fill: '#fbe9e6', stroke: '#e5b8b3' },
    necessary: { label: '必要', ink: '#205b93', fill: '#e8f2fc', stroke: '#b6cfe6' },
    both: { label: '充分且必要', ink: '#6c429b', fill: '#f2ebfa', stroke: '#d4bee6' },
    related: { label: '相关', ink: '#525a63', fill: '#f0f1f2', stroke: '#cdd1d5' }
  };
  function gradeOf(types = []) {
    const sufficient = types.includes('sufficient'),
      necessary = types.includes('necessary');
    if (sufficient && necessary) return 'both';
    if (sufficient) return 'sufficient';
    if (necessary) return 'necessary';
    return 'related';
  }
  function gradeTypes(key) {
    return key === 'both' ? ['sufficient', 'necessary'] : [Object.hasOwn(grades, key) ? key : 'related'];
  }
  function edgeMaterials(state, edgeId) {
    return state.bindings
      .filter((b) => b.edgeId === edgeId)
      .flatMap((ref) => {
        const src = state.sources.find((s) => s.id === ref.sourceId);
        return src ? [{ ref, src, grade: gradeOf(ref.types) }] : [];
      });
  }
  function labelLayout(state, edge, wrapLines, measure) {
    return labels.pack(
      {
        name: studio.edgeLabel(edge),
        materials: edgeMaterials(state, edge.id),
        mode: labels.modeOf(edge),
        limit: edge.evidenceLimit,
        showAll: edge.showAllEvidence === true,
        from: state.nodes.find((n) => n.id === edge.from),
        to: state.nodes.find((n) => n.id === edge.to)
      },
      wrapLines,
      measure
    );
  }
  function arrangeEvidence(state, edgeId, mode, ids, showAll = false) {
    const edge = state.edges.find((e) => e.id === edgeId);
    if (!edge || !Object.hasOwn(labels.modes, mode)) throw Error('请选择有效的联系和陈列方式。');
    const refs = new Map(state.bindings.filter((b) => b.edgeId === edgeId).map((b) => [b.id, b]));
    if (refs.size !== ids.length || new Set(ids).size !== ids.length || ids.some((id) => !refs.has(id)))
      throw Error('证据列表已更新，请重新打开陈列设置。');
    if (mode === 'auto') delete edge.evidenceLayout;
    else edge.evidenceLayout = mode;
    if (showAll) edge.showAllEvidence = true;
    else delete edge.showAllEvidence;
    let i = 0;
    state.bindings = state.bindings.map((b) => (b.edgeId === edgeId ? refs.get(ids[i++]) : b));
  }
  const levels = { figure: '整图', block: '证据块', panel: 'Panel' };
  const summaryFields = { figure: '整体概览', block: '模块小结', panel: '实验结论' };
  const valueOf = (field) =>
    Array.isArray(field)
      ? field.map(valueOf).filter(Boolean).join('、')
      : (typeof field === 'string' ? field : typeof field?.value === 'string' ? field.value : '').trim();
  function projectSource(block, condition = '') {
    const title = Object.hasOwn(block, 'displayTitle') ? block.displayTitle || '名称已清空' : block.title;
    return {
      id: block.id,
      docId: 'article',
      kind: 'block',
      figureId: block.figureId,
      blockId: block.blockId,
      panelIds: block.panelIds,
      sourceFingerprint: block.sourceFingerprint,
      contentFingerprint: block.contentFingerprint,
      originalTitle: block.title,
      title,
      locator: block.panelLabel?.replace(/^(S?\d+)ALL$/i,'$1 整图'),
      summary: block.conclusion,
      method: block.method,
      hints: [],
      observations: [{ id: 'finding', condition, text: block.observation, inference: block.conclusion }]
    };
  }
  function projectMaterials(figures, conditions = new Map()) {
    const inputs = (Array.isArray(figures) ? figures : Object.values(figures || {}))
      .filter((fig) => fig?.figureId || fig?.id)
      .map((fig) => ({
        ...fig,
        panels: Array.isArray(fig.panels)
          ? Object.fromEntries(fig.panels.filter((p) => p?.panelId).map((p) => [p.panelId, p]))
          : fig.panels || {}
      }));
    const blocks = canvas.mechanismCanvasSources(inputs);
    const result = [];
    for (const fig of inputs) {
      const figureId = fig.figureId || fig.id;
      const rawNumber =
        (fig.figureLabel || fig.label || '').match(/(?:fig(?:ure)?\.?|图)[\s-]*(S?\d+)/i)?.[1] ||
        String(figureId).match(/^figure-(S?\d+)$/i)?.[1] ||
        '';
      const num =
        rawNumber && fig.isSupplemental && !/^S/i.test(rawNumber) ? 'S' + rawNumber : rawNumber.toUpperCase();
      const figureLabel = num ? 'Fig ' + num : fig.figureLabel || fig.label || figureId;
      const fields = Array.isArray(fig.overview)
        ? Object.fromEntries(fig.overview.map((r) => [r.key, r.value]))
        : fig.overview || {};
      const summary = [
        'figureQuestion',
        'coreConclusion',
        'authorAssembly',
        'claimBoundary',
        'remainingQuestion'
      ]
        .map((k) => valueOf(fields[k]))
        .filter(Boolean)
        .join('\n');
      const panels = Object.entries(fig.panels || {});
      const make = (id, kind, locator, title, summary, ids, observation = '', method = '') => ({
        id,
        kind,
        locator,
        title,
        summary,
        figureId,
        docId: 'article',
        panelIds: ids,
        hints: [],
        method,
        observations: [{ id: 'finding', condition: '', text: observation, inference: summary }]
      });
      result.push(
        make(
          'fig:' + figureId,
          'figure',
          figureLabel,
          valueOf(fig.displayName) || valueOf(fields.displayName) || figureLabel,
          summary,
          panels.map(([id]) => id)
        )
      );
      for (const block of blocks.filter((b) => b.figureId === figureId)) {
        const source = projectSource(block, conditions.get(block.id));
        const raw = fig.evidenceBlocks.find((b) => b.id === block.blockId);
        const reviewed = raw.fieldStates?.groupConclusion;
        source.summary = valueOf(
          reviewed?.humanReviewed || reviewed?.editedAt ? reviewed : (raw.groupConclusion ?? raw.conclusion)
        );
        source.observations[0].inference = source.summary;
        result.push(source);
      }
      for (const [id, panel] of panels) {
        const label = /^ALL$/i.test(id) ? figureLabel+' 整图' : num + id;
        result.push(
          make(
            'panel:' + figureId + ':' + id,
            'panel',
            label,
            valueOf(panel.displayName) || valueOf(panel.purpose) || label,
            valueOf(panel.localInference),
            [id],
            valueOf(panel.directObservation),
            valueOf(panel.experimentalMethods)
          )
        );
      }
    }
    return result;
  }
  const neutral = { fill: '#fff', stroke: '#c5c9ce', ink: '#464d55' };
  function tileBoxes(state) {
    const sources = new Map(state.sources.map((s) => [s.id, s]));
    return (state.materialTiles || []).flatMap((tile) => {
      const src = sources.get(tile.sourceId);
      if (!src) return [];
      const width = Math.max(
        30,
        16 + Array.from(src.locator).reduce((w, c) => w + (c.charCodeAt(0) > 255 ? 12 : 7), 0)
      );
      return [{ x: tile.x - width / 2, y: tile.y - 12, width, height: 24, src, tile }];
    });
  }
  function svgTiles(state, interactive, E) {
    return tileBoxes(state)
      .map(({ x, y, width, height, src, tile }) => {
        const { fill, stroke, ink: color } = grades[tile.grade] || neutral;
        const target = interactive
          ? ` data-source="${E(src.id)}" data-chip-source="${E(src.id)}" data-tile-id="${E(tile.id)}" data-cmd="tile-detail" role="button" tabindex="0" aria-label="${E(levels[src.kind] + ' ' + src.locator)}"`
          : '';
        return `<g class="figure-tile" ${grades[tile.grade] ? `data-grade="${tile.grade}"` : ''} transform="translate(${x} ${y})"${target}><rect width="${width}" height="${height}" rx="4" fill="${fill}" stroke="${stroke}"/><text x="${width / 2}" y="16" text-anchor="middle" font-family="sans-serif" font-size="12" font-weight="600" fill="${color}">${E(src.locator)}</text></g>`;
      })
      .join('');
  }
  function placeTile(state, sourceId, point, tileId = '', grade) {
    if (
      !state.sources.some((s) => s.id === sourceId) ||
      !Number.isFinite(point?.x) ||
      !Number.isFinite(point?.y)
    )
      throw Error('材料或画布位置无效。');
    const tiles = (state.materialTiles ??= []);
    if (tileId) {
      const tile = tiles.find((t) => t.id === tileId && t.sourceId === sourceId);
      if (!tile) throw Error('这张色块已经移除。');
      Object.assign(tile, { x: point.x, y: point.y });
      return tile.id;
    }
    const id = studio.uid('tile');
    tiles.push({ id, sourceId, x: point.x, y: point.y, ...(Object.hasOwn(grades, grade) ? { grade } : {}) });
    return id;
  }
  function addBlock(state, fields) {
    const fig = state.figureDirectory.find((f) => f.id === fields.figureId),
      title = String(fields.title || '').trim(),
      observation = String(fields.observation || '').trim();
    const panels = [...new Set(fields.panels || [])];
    if (!fig || !panels.length || panels.some((p) => !fig.panels.includes(p)))
      throw Error('请在所选 Figure 中选择至少一个 Panel。');
    if (!title || !observation) throw Error('请填写证据块名称和原始观察。');
    const id = studio.uid('block');
    const raw = {
      id,
      title,
      panelIds: panels,
      kind: 'evidence',
      sourceType: 'manual',
      provenance: 'manual',
      method: fields.method,
      observation,
      groupConclusion: { value: fields.conclusion || '', humanReviewed: true }
    };
    const [block] = canvas.mechanismCanvasSources([
      {
        figureId: fig.id,
        figureLabel: fig.label,
        isSupplemental: /S\d+/i.test(fig.label),
        panels: Object.fromEntries(panels.map((p) => [p, {}])),
        evidenceBlocks: [raw]
      }
    ]);
    const source = projectSource(block, fields.condition);
    state.sources.push(source);
    return source.id;
  }
  function renameBlock(state, id, value) {
    const source = state.sources.find((s) => s.id === id),
      title = value.trim();
    if (!title || source?.kind !== 'block') throw Error('请填写证据块名称。');
    source.title = title;
  }
  function matrixIndex(state) {
    const columns = new Map(state.nodes.map((n) => [n.id, new Map()]));
    for (const edge of state.edges) {
      const targets = columns.get(edge.from);
      if (!targets || !columns.has(edge.to)) continue;
      if (!targets.has(edge.to)) targets.set(edge.to, []);
      targets.get(edge.to).push(edge);
    }
    const refs = new Map(),
      materials = new Map();
    for (const b of state.bindings) {
      if (!refs.has(b.edgeId)) refs.set(b.edgeId, []);
      refs.get(b.edgeId).push(b);
    }
    for (const m of state.nodeMaterials || []) {
      if (!materials.has(m.nodeId)) materials.set(m.nodeId, []);
      materials.get(m.nodeId).push(m);
    }
    return { columns, refs, materials, sources: new Map(state.sources.map((s) => [s.id, s])) };
  }
  const api = {
    arrangeEvidence,
    modes: labels.modes,
    modeOf: labels.modeOf,
    grades,
    gradeOf,
    gradeTypes,
    edgeMaterials,
    labelLayout,
    levels,
    summaryFields,
    projectSource,
    projectMaterials,
    placeTile,
    tileBoxes,
    svgTiles,
    addBlock,
    renameBlock,
    matrixIndex
  };
  if (local) module.exports = api;
  else root.MechanismStudio.figureWorkspace = api;
})(globalThis);
