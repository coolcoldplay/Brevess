// Optional reading hints are authored data. Graph ownership, labels, links and
// judgements always come from the current revision of the workbench project.
export const list = (value) => (Array.isArray(value) ? value : []);
export const text = (value) => (typeof value === 'string' ? value : '');
export const unique = (values) => [...new Set(values)];
const doi = (value) => text(value).trim().toLowerCase();
const one = (values) => (values.length === 1 ? values[0] : null);
const kinds = {
  exp: '干预比较',
  obs: '观察与时序',
  model: '模型估计',
  bridge: '跨物种对照',
  gap: '待检验',
  null: '未检出差异',
  contrast: '对照'
};
const relationKinds = {
  intervention: 'exp',
  association: 'obs',
  estimate: 'model',
  hypothesis: 'gap',
  comparison: 'contrast'
};
const label = (value, fallback) => text(value) || fallback;
export function bounds(raw) {
  if (!Array.isArray(raw) || raw.length !== 4 || !raw.every((v) => Number.isFinite(v) && v >= 0 && v <= 100))
    return false;
  return raw[0] < raw[2] && raw[1] < raw[3];
}
export function normalize(value) {
  return text(value)
    .toLowerCase()
    .replace(/figure|fig\.?|panel|\s|图|·/g, '');
}
function sourceInfo(src, doc, assets, index) {
  const hint = src.evidenceNav,
    first = src.observations?.[0] || {};
  const trusted = !!(
    hint &&
    doi(doc.doi) &&
    doi(doc.doi) === doi(hint.doi) &&
    src.locator === hint.locator &&
    hint.code === src.blockId
  );
  const spec = trusted ? hint : {},
    asset = assets.get(spec.ownAssetId);
  const linked =
    asset?.evidenceNav &&
    doi(asset.evidenceNav.doi) === doi(doc.doi) &&
    !!spec.figure &&
    asset.evidenceNav.figure === spec.figure;
  const art = linked ? asset : null;
  const panels = art
    ? Object.entries(art.evidenceNav.panels || {}).filter(
        ([letter, rect]) => /^[a-zA-Z0-9]{1,4}$/.test(letter) && bounds(rect)
      )
    : [];
  const letters = panels.filter(([key]) => list(spec.letters).includes(key)).map(([key]) => key);
  const origin = src.origin || {},
    source = origin.source || {};
  const workspace = !!source.workspaceId && !origin.sourceMismatch && origin.availability !== 'unavailable';
  const imageCandidate = workspace && ['figure', 'panel', 'block'].includes(src.kind) && src.figureId;
  const locator = text(src.locator),
    figure = text(spec.figure),
    number = figure || locator;
  const name = text(doc.authors).split(/ et al|,|，|;/)[0];
  const shortTitle = text(doc.title);
  const citation =
    [name, doc.year].filter(Boolean).join(' ') ||
    text(doc.journal) ||
    (shortTitle.length > 42 ? shortTitle.slice(0, 39) + '…' : shortTitle) ||
    '课题材料';
  const title = figure
    ? figure.startsWith('ED')
      ? '扩展图 ' + figure.slice(2)
      : figure.startsWith('S')
        ? '补图 ' + figure
        : 'Figure ' + figure
    : imageCandidate
      ? imageCandidate.replace(/^figure-/i, 'Fig. ')
      : number || '来源';
  const fig = figure
    ? figure.startsWith('ED')
      ? '扩展图 ' + locator.slice(2)
      : 'Fig. ' + locator.replace(/^fig(?:ure)?\.?\s+(?=S?\d)/i, '')
    : locator || src.title || '来源';
  return {
    index,
    src,
    doc,
    spec,
    workspace,
    imageCandidate,
    art,
    panels,
    letters,
    citation,
    title,
    fig,
    figure,
    locator,
    code: text(spec.code),
    result: text(first.text) || text(src.summary) || text(src.title),
    condition: text(first.condition),
    inference: text(first.inference),
    role:
      text(spec.role) ||
      {
        block: '证据块',
        paper: '论文',
        panel: 'Panel',
        figure: '整图',
        fragment: '正文或摘录',
        text: '正文或摘录',
        note: '笔记'
      }[src.kind] ||
      '材料',
    key: JSON.stringify([
      doc.id,
      figure ||
        (imageCandidate
          ? [
              source.workspaceId,
              source.workspaceGeneration,
              source.relativePath,
              source.revision,
              source.contentHash,
              source.bindings,
              imageCandidate
            ]
          : src.id)
    ]),
    cluster: text(spec.cluster),
    search: normalize(
      [
        doc.title,
        doc.doi,
        doc.pmid,
        doc.articleVersion,
        src.figureId,
        ...list(src.panelIds),
        citation,
        fig,
        spec.code,
        src.title,
        first.condition,
        src.method,
        first.text,
        spec.limit,
        ...letters.flatMap((l) => [figure + l, citation + ' ' + figure + l])
      ].join(' ')
    )
  };
}
export function attachPlate(b, plate) {
  // A local preview belongs to this citation. Other resources on the same
  // figure still need their own workspace and generation checks.
  if (!b.imageCandidate || b.art || !plate?.blob) throw Error('当前引用没有可用原图。');
  const panels = list(plate.panels).filter(
    (row) => Array.isArray(row) && /^[a-zA-Z0-9]{1,4}$/.test(row[0]) && bounds(row[1])
  );
  b.art = { id: Symbol('workspace'), blob: plate.blob };
  b.plate = plate;
  b.panels = panels;
  b.letters = panels.map(([k]) => k).filter((k) => list(plate.letters).includes(k));
  if (b.paper) b.paper.figures = b.paper.figures.map((first) => (first.key === b.key ? b : first));
}
function evidenceStatus(link) {
  const tags = list(link.evidenceTags).map(text);
  const tag = tags[0];
  if (link.needsReview || tags.some((t) => /待核|待复核|需复核/.test(t))) return '待核实';
  if (tags.includes('限定')) return '限制外推';
  if (link.nodeId) return tag || '节点材料';
  if (link.stance === 'oppose') return '相反';
  if (link.stance === 'support') return '支持';
  return ['相关参照', '限制外推', '不确定', '定义或验证'].includes(tag) ? tag : '待判断';
}
function originsOf(raw) {
  return [raw.paperOrigin, ...list(raw.paperMatches)].filter(Boolean);
}
function editedClaim(e, a, b) {
  const src = e.paperOrigin;
  const bound = (node, id) =>
    node.some(
      (v) =>
        v.workspaceId === src.workspaceId && v.workspaceGeneration === src.workspaceGeneration && v.id === id
    );
  return (
    !!src?.base &&
    (src.base.claim !== (e.name || '') ||
      src.base.condition !== (e.claim || '') ||
      src.base.polarity !== e.polarity ||
      !bound(a, src.from) ||
      !bound(b, src.to))
  );
}

// Use the same claim check on the canvas, in search results and in the original figure.
export function claimNeedsReview(graph, edge) {
  if (!edge?.paperOrigin?.base) return false;
  const from = one(graph.nodes.filter(n => n.id === edge.from));
  const to = one(graph.nodes.filter(n => n.id === edge.to));
  return !from || !to || editedClaim(edge, originsOf(from), originsOf(to));
}

// The inline dialog reads one binding. Never project unrelated claims or
// select another paper or observation as a fallback for an invalid reference.
export function projectCitation(graph, link, src, doc, assets, observation) {
  const assetId = src.evidenceNav?.ownAssetId;
  const asset = assetId && one(list(assets).filter((a) => a.id === assetId));
  const b = sourceInfo(
    { ...src, observations: observation ? [observation] : [] },
    doc,
    new Map(asset ? [[assetId, asset]] : []),
    0
  );
  let status = evidenceStatus(link);
  if (!link.nodeId) {
    const edge = graph.edges.find((e) => e.id === link.edgeId);
    const a = one(graph.nodes.filter((n) => n.id === edge.from));
    const z = one(graph.nodes.filter((n) => n.id === edge.to));
    if (!a || !z) throw Error('当前引用无法定位。');
    if (claimNeedsReview(graph, edge)) status = '待核实';
  }
  return { b, status, note: text(link.note) };
}
export function preferred(item) {
  const refs = item?.refs || [];
  const best = one(refs.filter((r) => r.b.code && r.b.code === item.spec.priority));
  return (
    best?.b ||
    refs.find((r) => r.b.art && r.status === '支持')?.b ||
    refs.find((r) => r.b.art)?.b ||
    refs[0]?.b
  );
}
export function buildModel(context) {
  const assets = new Map(list(context.assets).map((a) => [a.id, a]));
  const blocks = [],
    papers = new Map(),
    storage = new Map(),
    items = [];
  const graphs = context.graphs.map((row, index) => {
    const hint = row.evidenceNav || {};
    const graph = {
      index,
      id: row.id,
      title: row.title,
      question: row.question,
      spec: hint,
      level: hint.level,
      short: text(hint.short) || row.title
    };
    const docs = new Map(row.documents.map((d) => [d.id, d])),
      sources = new Map(row.sources.map((src) => [src.id, src]));
    const byNode = new Map(),
      byEdge = new Map();
    const recorded = row.sources
      .filter((src) => src.recorded)
      .map((src) => ({ sourceId: src.id, recorded: true }));
    for (const link of [...row.bindings, ...row.nodeMaterials, ...recorded]) {
      const src = sources.get(link.sourceId),
        doc = docs.get(src?.docId);
      if (!doc || !src) continue;
      // Keep different observations distinct even when they share one source.
      const obs = list(src.observations).find((o) => o.id === link.obsId) || list(src.observations)[0];
      const key = JSON.stringify([src.id, doc.id, obs?.id]);
      if (!storage.has(key)) {
        const b = sourceInfo({ ...src, observations: obs ? [obs] : [] }, doc, assets, blocks.length);
        storage.set(key, b);
        blocks.push(b);
        if (!papers.has(doc.id))
          papers.set(doc.id, { index: papers.size, doc, blocks: [], name: b.citation });
        b.paper = papers.get(doc.id);
        b.paper.blocks.push(b);
      }
      if (link.recorded) continue;
      const map = link.nodeId ? byNode : byEdge,
        target = link.nodeId || link.edgeId;
      if (!map.has(target)) map.set(target, []);
      map.get(target).push({ b: storage.get(key), status: evidenceStatus(link), note: text(link.note) });
    }
    function item(raw, refs, spec, props) {
      const value = {
        id: raw.id,
        index: items.length,
        graph,
        spec,
        origin: raw.paperOrigin,
        origins: originsOf(raw),
        term: text(spec.term),
        refs: refs || [],
        ...props
      };
      items.push(value);
      return value;
    }
    graph.nodes = row.nodes.map((n) => {
      const spec = n.evidenceNav || {},
        cell = list(spec.cell);
      return item(n, byNode.get(n.id), spec, {
        label: n.label,
        condition: n.caption,
        x: cell.length === 2 && Number.isFinite(cell[0]) ? cell[0] : n.x,
        y: cell.length === 2 && Number.isFinite(cell[1]) ? cell[1] : n.y,
        type: Number.isInteger(spec.palette) && spec.palette >= 0 && spec.palette < 6 ? spec.palette : 3,
        group: text(spec.group)
      });
    });
    const nodes = new Map(graph.nodes.map((n) => [n.id, n]));
    // Never use arbitrary author coordinates as a matrix of independent
    // columns. Automatic paths preserve references to the original items.
    graph.auto = !hint.level || graph.nodes.some((n) => list(n.spec.cell).length !== 2);
    graph.edges = row.edges.flatMap((e) => {
      const a = nodes.get(e.from),
        b = nodes.get(e.to);
      if (!a || !b) return [];
      const meta = e.evidenceNav;
      // A changed pair of endpoints invalidates the previously curated drill-down.
      const edited = editedClaim(e, a.origins, b.origins);
      const src = e.paperOrigin;
      const context = src?.context || {};
      const spec =
        meta?.from && meta.from === a.term && meta.to === b.term
          ? meta
          : !edited && Object.hasOwn(relationKinds, context.kind)
            ? { kind: relationKinds[context.kind] }
            : {};
      const name = label(e.name, '关联');
      return [
        item(e, byEdge.get(e.id), spec, {
          a,
          b,
          label: name,
          condition: e.claim,
          context,
          edited,
          short: (spec.label === name && text(spec.short)) || name,
          kind: Object.hasOwn(kinds, spec.kind) ? kinds[spec.kind] : '课题关系',
          dashed: e.lineStyle === 'dashed' || ['gap', 'bridge', 'model'].includes(spec.kind),
          arrow: e.endMarker !== 'none' && !['bridge', 'obs', 'contrast'].includes(spec.kind)
        })
      ];
    });
    graph.all = [...graph.edges, ...graph.nodes];
    for (const n of graph.nodes) {
      const o = n.origin;
      if (o?.workspaceId && o.workspaceGeneration && o.parentId) {
        n.parent = one(
          graph.nodes.filter(
            (x) =>
              x !== n &&
              x.origins.some(
                (v) =>
                  v.workspaceId === o.workspaceId &&
                  v.workspaceGeneration === o.workspaceGeneration &&
                  v.id === o.parentId
              )
          )
        );
      }
    }
    for (const e of graph.edges) {
      if (e.edited) e.refs = e.refs.map((r) => ({ ...r, status: '待核实' }));
      const stances = new Set(e.refs.map((r) => r.status));
      e.conflict = stances.has('支持') && stances.has('相反');
      e.boundary =
        e.conflict ||
        stances.has('限制外推') ||
        stances.has('相反') ||
        ['gap', 'model', 'null'].includes(e.spec.kind);
    }
    const lead = graph.auto && graph.edges.find((e) => e.refs.length);
    graph.initial =
      graph.edges.find((e) => e.term && e.term === hint.initial) || lead || graph.edges[0] || graph.nodes[0];
    graph.count = unique(graph.all.flatMap((o) => o.refs.map((r) => r.b))).length;
    return graph;
  });
  const active = graphs.find((g) => g.id === context.current);
  const domain = one(graphs.filter((g) => g.level === 'domain' && g.initial)) || active;
  const views = graphs.filter((g) => g !== domain && g.initial && g.level !== 'paper');
  const byKey = (key) => key && one(graphs.filter((g) => g.spec.key === key));
  const match = (g, item) => {
    if (!item) return null;
    const rows = item.a ? g.edges : g.nodes;
    if (item.term) return one(rows.filter((x) => x.term === item.term));
    return one(
      rows.filter((x) =>
        x.origins.some((b) =>
          item.origins.some(
            (a) =>
              a.workspaceId &&
              a.workspaceGeneration &&
              a.id &&
              b.workspaceId === a.workspaceId &&
              b.workspaceGeneration === a.workspaceGeneration &&
              b.id === a.id
          )
        )
      )
    );
  };
  function next(item) {
    // A unique spelling is still insufficient to infer the same experiment.
    const target = byKey(item.spec.via);
    return (target && match(target, item)) || item;
  }
  const comparisons = [];
  for (const raw of list(context.comparisons)) {
    const records = list(raw?.items);
    if (records.length < 2 || records.length > 4) continue;
    const group = records.map((t) =>
      one(blocks.filter((b) => b.code && b.code === t?.code && doi(b.doc.doi) === doi(t.doi)))
    );
    if (group.every((b) => b?.art && b.letters.length) && unique(group).length === group.length)
      comparisons.push({ ...raw, group, index: comparisons.length });
  }
  for (const p of papers.values()) {
    p.blocks.sort(
      (a, b) =>
        a.code.localeCompare(b.code, 'en', { numeric: true }) ||
        a.locator.localeCompare(b.locator, 'en', { numeric: true })
    );
    p.figures = unique(p.blocks.map((b) => b.key)).map((key) => p.blocks.find((b) => b.key === key));
    p.graph = one(
      graphs.filter(
        (g) => g.level === 'paper' && doi(p.doc.doi) && doi(g.spec.doi) === doi(p.doc.doi) && g.initial
      )
    );
  }
  return {
    graphs,
    active,
    domain,
    views,
    blocks,
    papers: [...papers.values()],
    items,
    comparisons,
    next,
    match,
    home(item) {
      if (item.graph === domain) return item;
      return (
        match(domain, item) ||
        domain.edges.find((e) => e.term && e.term === item.graph.spec.home) ||
        domain.initial
      );
    },
    uses(b) {
      return items.filter((obj) => obj.refs.some((r) => r.b === b));
    },
    comparison(obj) {
      return comparisons.find(
        (c) =>
          c.key === obj.spec.compare &&
          (obj.src ? c.group.includes(obj) : c.group.some((b) => obj.refs.some((r) => r.b === b)))
      );
    }
  };
}
// Corrections are local to a single workspace generation, Figure and verified
// image digest. Never persist image bytes, text or article metadata here.
export async function restoreBoxes(plate, store) {
  if (!store || !/^[a-f0-9]{64}$/.test(plate.scope)) return;
  const labels = [...new Set(list(plate.labels).filter((l) => typeof l === 'string' && /^[a-z]$/i.test(l)))];
  if (!labels.length) return;
  const key = (l) => 'workbenchPanel.v1:' + plate.scope + ':' + l;
  const saved = await store.get(labels.map(key));
  const manual = new Map(labels.filter((l) => bounds(saved[key(l)])).map((l) => [l, saved[key(l)]]));
  const candidates = new Map(list(plate.panels));
  const read = () => labels.map((l) => [l, manual.get(l) || candidates.get(l)]).filter(([, r]) => bounds(r));
  plate.panels = read();
  plate.editable = list(plate.letters).length ? labels.filter((l) => plate.letters.includes(l)) : labels;
  plate.manual = manual;
  plate.save = async (label, rect, guard) => {
    if (!plate.editable.includes(label) || (rect !== null && !bounds(rect)))
      throw Error('请选择引用中的 Panel 和有效区域。');
    const k = key(label);
    const latest = (await store.get([k]))[k];
    if (JSON.stringify(latest) !== JSON.stringify(manual.get(label)))
      throw Error('其他窗口已更改范围，请重新打开核对。');
    guard();
    if (rect) {
      await store.set({ [k]: rect });
      manual.set(label, rect);
    } else {
      await store.remove(k);
      manual.delete(label);
    }
    plate.panels = read();
    return plate.panels;
  };
}
