(function (root) {
  'use strict';
  const kinds = { paper: '文献', figure: '整图', block: '证据块', panel: 'Panel', text: '原文摘句', result: '自有结果' };
  const stances = { support: '支持', oppose: '相反', pending: '待判断' };
  const actions = { positive: '促进', negative: '抑制', neutral: '关联' };
  const lineStyles = { solid: '实线', dashed: '虚线' };
  const lineStyle = (e) =>
    Object.hasOwn(lineStyles, e.lineStyle) ? e.lineStyle : e.polarity === 'neutral' ? 'dashed' : 'solid';
  const materialRoles = {
    origin: '首次提出',
    definition: '概念定义',
    framework: '框架综述',
    example: '实证示例',
    background: '背景资料'
  };
  const endMarkers = {
    arrow: '实心箭头',
    open: '开口箭头',
    bar: '抑制横杠',
    dot: '圆点',
    diamond: '菱形',
    none: '无箭头'
  };
  const edgeLabel = (edge) =>
    edge.hideName === true ? '' : String(edge.name ?? '').trim() || actions[edge.polarity] || actions.neutral;
  const markerType = (edge) =>
    Object.hasOwn(endMarkers, edge.endMarker)
      ? edge.endMarker
      : { positive: 'arrow', negative: 'bar', neutral: 'none' }[edge.polarity] || 'none';
  // Painted distance from the node boundary to the back of each SVG marker, including its 4-unit inset.
  const markerInset = (edge) =>
    ({ none: 0, arrow: 16, open: 16, bar: 6, dot: 15, diamond: 18 })[markerType(edge)];
  const norm = (value) =>
    String(value || '')
      .normalize('NFKC')
      .trim()
      .replace(/\s+/g, ' ');
  const uid = (prefix) => prefix + '-' + crypto.randomUUID();
  const clone = (value) => JSON.parse(JSON.stringify(value));
  function bound(state, edgeId, sourceId, obsId) {
    return state.bindings.find((b) => b.edgeId === edgeId && b.sourceId === sourceId && b.obsId === obsId);
  }
  function attach(state, edgeId, sourceId, obsId, stance, note, editingId) {
    const source = state.sources.find((s) => s.id === sourceId);
    if (
      !state.edges.some((e) => e.id === edgeId) ||
      !source?.observations.some((o) => o.id === obsId) ||
      !Object.hasOwn(stances, stance)
    )
      throw Error('请重新选择关系和原始观察。');
    const existing = bound(state, edgeId, sourceId, obsId);
    if (existing && existing.id !== editingId) throw Error('这一观察已关联到同一关系，可以直接修改原判断。');
    if (editingId && !existing) throw Error('原关联已变更，请重新打开。');
    if (existing) Object.assign(existing, { stance, note: note.trim() });
    else state.bindings.push({ id: uid('ref'), edgeId, sourceId, obsId, stance, note: note.trim() });
  }
  function counts(state, edgeId) {
    const result = { support: 0, oppose: 0, pending: 0 };
    for (const b of state.bindings || []) if (b.edgeId === edgeId) result[b.stance]++;
    return result;
  }
  function materialCatalog(state) {
    if (state.workspace === 'figure') {
      const doc = state.documents[0];
      return state.sources.map((source) => ({
        doc,
        source,
        key: 'src/' + source.id,
        title: source.title,
        locator: source.locator
      }));
    }
    return state.documents.flatMap((doc) => [
      { doc, key: 'doc/' + doc.id, title: doc.title, locator: '' },
      ...state.sources
        .filter((s) => s.docId === doc.id)
        .map((source) => ({
          doc,
          source,
          key: 'src/' + source.id,
          title: source.title,
          locator: source.locator
        })),
      ...(doc.figures || []).map((figure) => ({
        doc,
        figure,
        key: 'fig/' + figure.id,
        title: figure.title || figure.locator,
        locator: figure.locator
      }))
    ]);
  }
  const materialKey = (ref) =>
    ref.sourceId ? 'src/' + ref.sourceId : ref.figureId ? 'fig/' + ref.figureId : 'doc/' + ref.docId;
  function linkMaterial(state, nodeId, key, role, note = '', editingId = '') {
    const target = materialCatalog(state).find((m) => m.key === key);
    if (!target || !state.nodes.some((n) => n.id === nodeId) || !Object.hasOwn(materialRoles, role))
      throw Error('请重新选择节点、材料和用途。');
    const items = (state.nodeMaterials ??= []);
    const existing = items.find((r) => r.nodeId === nodeId && materialKey(r) === key);
    if (editingId && existing?.id !== editingId) throw Error('原材料关联已变更，请重新打开。');
    if (existing) {
      if (editingId) Object.assign(existing, { role, note: note.trim() });
      return existing.id;
    }
    const entry = { id: uid('mat'), nodeId, docId: target.doc.id, role, note: note.trim() };
    if (target.source) entry.sourceId = target.source.id;
    if (target.figure) entry.figureId = target.figure.id;
    items.push(entry);
    return entry.id;
  }
  function sourceURL(input) {
    if (!input?.trim()) return '';
    let raw = input.trim(),
      url;
    if (/^10\.\d{4,9}\//i.test(raw)) raw = 'https://doi.org/' + raw;
    try {
      url = new URL(raw);
    } catch {
      throw Error('请输入 DOI 或完整的 http 或 https 来源地址。');
    }
    if (!['http:', 'https:'].includes(url.protocol)) throw Error('来源链接仅支持 http 或 https。');
    if (['doi.org', 'dx.doi.org'].includes(url.hostname.toLowerCase()))
      return 'https://doi.org' + url.pathname.toLowerCase();
    return url.href;
  }
  function documentLink(doc) {
    for(const candidate of [doc?.url,doc?.doi,/^\d{5,9}$/.test(doc?.pmid)?'https://pubmed.ncbi.nlm.nih.gov/'+doc.pmid+'/':'']){try{const url=sourceURL(candidate);if(url)return url;}catch{}}
    return '';
  }
  function recordMaterial(state, { docId, title, url, year, locator, figureTitle, image }) {
    if (!docId && !norm(title)) throw Error('请填写文献名称。');
    if ((image || norm(figureTitle)) && !norm(locator)) throw Error('请补充图片在文献中的图号。');
    const href = docId ? '' : sourceURL(url),
      date = docId ? '' : String(year || '').trim();
    if (date && !/^\d{4}$/.test(date)) throw Error('年份请填写四位数字。');
    let doc = docId
      ? state.documents.find((d) => d.id === docId)
      : state.documents.find(
          (d) =>
            !d.demo &&
            ((href && d.url === href) ||
              (norm(d.title).toLowerCase() === norm(title).toLowerCase() && (!href || !d.url)))
        );
    if (docId && !doc) throw Error('请选择已有文献。');
    if (!doc) {
      doc = { id: uid('doc'), title: title.trim(), demo: false };
      state.documents.push(doc);
    }
    if (!docId && href && !doc.url) doc.url = href;
    if (!docId && date && !doc.year) doc.year = date;
    if (!norm(locator)) return 'doc/' + doc.id;
    const anchor = (v) => norm(v).toLowerCase().replace(/\s+/g, '');
    const known = materialCatalog(state).find(
      (m) => m.doc.id === doc.id && m.locator && anchor(m.locator) === anchor(locator)
    );
    if (known) return known.key;
    const figure = {
      id: uid('figure'),
      locator: locator.trim(),
      title: (figureTitle || '').trim(),
      ...(image ? { image } : {})
    };
    (doc.figures ??= []).push(figure);
    return 'fig/' + figure.id;
  }
  function addSource(state, input) {
    const { kind, title, docTitle, locator, condition, text, url, image } = input;
    if (![title, docTitle, locator, condition, text].every((v) => norm(v)) || !Object.hasOwn(kinds, kind))
      throw Error('请补全来源、定位、观察和实验条件。');
    let href = '';
    if (url?.trim()) {
      let parsed;
      try {
        parsed = new URL(url);
      } catch {
        throw Error('请输入完整的 http 或 https 来源地址。');
      }
      if (!['https:', 'http:'].includes(parsed.protocol)) throw Error('来源链接仅支持 http 或 https。');
      href = parsed.href;
    }
    let doc = state.documents.find(
      (d) => norm(d.title) === norm(docTitle) && !d.demo && (d.url || '') === href
    );
    if (!doc) {
      doc = { id: uid('doc'), title: docTitle.trim(), url: href, demo: false };
      state.documents.push(doc);
    }
    let source = state.sources.find(
      (s) => s.docId === doc.id && s.kind === kind && norm(s.locator) === norm(locator)
    );
    if (!source) {
      source = {
        id: uid('src'),
        docId: doc.id,
        kind,
        title: title.trim(),
        locator: locator.trim(),
        method: kinds[kind],
        hints: [],
        observations: []
      };
      state.sources.push(source);
    }
    const match = source.observations.find(
      (o) => norm(o.condition) === norm(condition) && norm(o.text) === norm(text)
    );
    if (match) return { sourceId: source.id, obsId: match.id, reused: true };
    const obs = {
      id: uid('obs'),
      condition: condition.trim(),
      text: text.trim(),
      inference: '',
      image: image || ''
    };
    source.observations.push(obs);
    return { sourceId: source.id, obsId: obs.id, reused: false };
  }
  const api = {
    clone,
    uid,
    kinds,
    stances,
    actions,
    lineStyles,
    lineStyle,
    materialRoles,
    documentLink,
    materialCatalog,
    materialKey,
    linkMaterial,
    recordMaterial,
    endMarkers,
    edgeLabel,
    markerType,
    markerInset,
    attach,
    bound,
    counts,
    addSource
  };
  root.MechanismStudio = Object.assign(root.MechanismStudio || {}, api);
  if (typeof module === 'object' && module.exports) module.exports = api;
})(globalThis);
