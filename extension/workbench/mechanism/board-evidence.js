/* A disclosure on the editable graph. All references use this revision's
   binding IDs; neither grouping nor expansion creates project records. */
(function (S) {
  'use strict';
  const E = S.esc;
  const text = (v) => (typeof v === 'string' ? v.trim() : '');
  const shortName = (doc) => {
    const author = text(doc?.authors).split(/ et al|,|，|;/i)[0];
    return (
      [author.length <= 19 ? author : '', doc?.year].filter(Boolean).join(' ') ||
      text(doc?.title) ||
      '课题材料'
    );
  };
  const nodeBasis = n => JSON.stringify([n.label, text(n.existenceClaim),
    ...(n.entityId || Object.keys(n.qualifiers || {}).length ? [n.entityId || '', n.qualifiers || {}] : [])]);
  function records(state, item) {
    const edge = Boolean(item.from);
    const edited = edge && S.claimNeedsReview?.(state, item);
    return (edge ? state.bindings : state.nodeMaterials || [])
      .filter((b) => (edge ? b.edgeId : b.nodeId) === item.id)
      .map((ref) => {
        const src = state.sources.find((s) => s.id === ref.sourceId);
        const doc = src ? S.getDoc(state, src) : !edge && state.documents.find((d) => d.id === ref.docId);
        const observations = src?.observations || [];
        const matches = observations.filter((o) => o.id === ref.obsId);
        const implicit =
          !ref.obsId || (ref.obsId === 'finding' && observations.length <= 1 && !observations[0]?.id);
        const obs = implicit ? observations[0] : matches.length === 1 ? matches[0] : null;
        const invalid =
          edited ||
          (edge && window.BrevessKnowledgeMerge?.needsReview(state,item,ref)) ||
          (!edge && !!ref.nodeBasis && ref.nodeBasis !== nodeBasis(item)) ||
          !src ||
          !doc ||
          src.availability === 'unavailable' ||
          obs === null ||
          (!!ref.obsId && !obs);
        return { ref: invalid ? { ...ref, needsReview: true } : ref, src, doc, obs };
      });
  }
  function locator(src) {
    const raw = text(src?.locator) || text(src?.figureId).replace(/^figure-/i, '');
    return (
      raw.replace(/^fig(?:ure)?\.?\s*(?=S?\d)/i, '').replace(/\s*整图$/, '') || S.kinds[src?.kind] || '材料'
    );
  }
  // Paper colours distinguish sources, never support vs opposition.
  function palette(state, refs) {
    const ids = new Set(refs.map((r) => r.doc?.id).filter(Boolean));
    if (ids.size !== 1) return ids.size ? 'mixed' : 'none';
    const i = state.documents.findIndex((d) => ids.has(d.id));
    return i >= 0 && i < 5 ? String(i) : 'mixed';
  }
  const signs = { support: '+', oppose: '−', pending: '?' };
  function stance(ref) {
    const statusName = status(ref);
    if (statusName === '待核实' || statusName === '限制外推') return 'pending';
    return Object.hasOwn(signs, ref.stance) ? ref.stance : 'pending';
  }
  const voteLabels = { support: '支持', oppose: '反对', pending: '待核查' };
  // One paper per relation. A complete citation can bridge a PMID-only
  // import and a DOI-only import. Never merge papers by author or title.
  function isReading(ref) {
    return (
      ref.nodeId &&
      ['framework', 'definition', 'background'].includes(ref.role) &&
      !['support', 'oppose'].includes(ref.stance)
    );
  }
  function byPaper(refs) {
    const aliases = new Map(),
      papers = new Set(),
      membership = new Map();
    let readings = 0;
    for (const row of refs) {
      if (isReading(row.ref)) {
        readings++;
        continue;
      }
      if (row.ref.evidenceTags?.includes('不可比')) continue;
      const d = row.doc;
      if (!d) continue;
      const doi = text(d.doi)
        .toLowerCase()
        .replace(/^(?:https?:\/\/(?:dx\.)?doi\.org\/|doi:\s*)/, '');
      const keys = [
        String(d.pmid || '').trim() && 'p:' + String(d.pmid).trim(),
        doi && 'd:' + doi,
        d.id && !['saved-materials', 'plan-materials'].includes(d.id) && 'i:' + d.id
      ].filter(Boolean);
      if (!keys.length) continue;
      const matches = new Set(keys.map((k) => aliases.get(k)).filter(Boolean));
      const [first] = matches;
      const group = first || { keys: new Set(), rows: [] };
      matches.delete(first);
      group.rows.push(row);
      for (const k of keys) group.keys.add(k);
      for (const old of matches) {
        papers.delete(old);
        for (const k of old.keys) group.keys.add(k);
        group.rows.push(...old.rows);
      }
      papers.add(group);
      for (const k of group.keys) aliases.set(k, group);
    }
    const counts = { support: 0, oppose: 0, pending: 0 };
    let conflicts = 0;
    for (const { rows, keys } of papers) {
      // A shared identifier that bridges two incompatible citations cannot
      // settle a claim. Keep every individual value and flag the whole group.
      const identityConflict = ['p:', 'd:'].some(prefix => [...keys].filter(k=>k.startsWith(prefix)).length > 1)
        || new Set(rows.map(r=>text(r.doc.articleVersion).toLowerCase()).filter(Boolean)).size > 1;
      const directions = new Set(rows.map((r) => stance(r.ref)));
      directions.delete('pending');
      const conflicted = identityConflict || directions.size > 1;
      const vote = !conflicted && directions.size === 1 ? [...directions][0] : 'pending';
      if (conflicted) conflicts++;
      counts[vote]++;
      const group = { vote, conflicted, identityConflict };
      for (const row of rows) membership.set(row, group);
    }
    return {
      counts,
      membership,
      conflicts,
      total: papers.size,
      readings,
      unassigned: refs.length - membership.size - readings
    };
  }
  const tally = (refs) => byPaper(refs).counts;
  function parts(counts) {
    return Object.keys(signs)
      .filter((k) => counts[k])
      .map((k) => [k, signs[k] + counts[k]]);
  }
  const voteSpans = (counts) =>
    parts(counts)
      .map(([k, t]) => '<tspan class="vote-' + k + '">' + t + '</tspan>')
      .join('  ');
  function layout(state, edge, wrap, width) {
    const refs = records(state, edge);
    const measure = (s) => width(s, 16, 550);
    const title = S.edgeLabel(edge);
    // Keep each endpoint's change together. Arbitrary names retain the legacy wrapping.
    const pair = title?.split('→').map((s) => s.trim());
    const lines = pair?.length === 2 && pair.every(Boolean)
      ? [pair[0], '→ ' + pair[1]].flatMap((part) => wrap(part, 173, measure))
      : title ? wrap(title, 166, measure) : [];
    const counts = tally(refs),
      detail = parts(counts)
        .map(([, v]) => v)
        .join('  ');
    const size = Math.max(0, ...lines.map(measure), width(detail, 16, 700) + (detail ? 5 : 0));
    return {
      width: size ? Math.ceil(size) + 20 : 0,
      height: size ? 10 + lines.length * 20 + (detail ? 18 : 0) : 0,
      lines,
      detail,
      counts,
      tone: palette(state, refs),
      refs
    };
  }
  function markup(label, center) {
    const top = 5 - label.height / 2;
    const row = (name, y, cls) =>
      '<text class="' +
      cls +
      '" x="0" y="' +
      y +
      '" text-anchor="middle" dominant-baseline="central">' +
      E(name) +
      '</text>';
    return (
      '<g class="wire-copy" transform="translate(' +
      center.x +
      ' ' +
      center.y +
      ')">' +
      label.lines.map((name, i) => row(name, top + i * 20 + 10, 'wire-title')).join('') +
      (label.detail
        ? '<text class="wire-ref" x="0" y="' +
          (top + label.lines.length * 20 + 9) +
          '" text-anchor="middle" dominant-baseline="central" xml:space="preserve">' +
          voteSpans(label.counts) +
          '</text>'
        : '') +
      '</g>'
    );
  }
  function nodeStyle(state, n) {
    const refs = records(state, n);
    const paper = n.paperOrigin;
    const i =
      paper && state.documents.findIndex((d) => d.workspaceId === paper.workspaceId && !!d.workspaceId);
    const tone = n.paperMatches?.length
      ? 'mixed'
      : !refs.length && i >= 0 && i < 5
        ? String(i)
        : palette(state, refs);
    const { counts, total } = byPaper(refs);
    const detail = parts(counts)
      .map(([, t]) => t)
      .join('  ');
    return {
      tone,
      count: total,
      detail,
      markup: voteSpans(counts),
      description: parts(counts)
        .map(([k]) => voteLabels[k] + counts[k] + ' 篇')
        .join('，')
    };
  }
  function status(r) {
    const tags = r.evidenceTags || [];
    if (r.needsReview || tags.some((t) => /待核|待复核|需复核/.test(t))) return '待核实';
    if (tags.includes('限定')) return '限制外推';
    return voteLabels[r.stance] || S.materialRoles[r.role] || '待核查';
  }
  const para = (title, value) => (value ? '<p><b>' + title + '</b>' + E(value) + '</p>' : '');
  function entry({ ref, src, doc, obs }, i, state, group) {
    if (!src || !doc) return '<p>原材料不可用 · ' + E(ref.note) + '</p>';
    let review;
    try {
      if (parent !== window) review = parent.BrevessReview?.match(doc);
    } catch {
      /* Standalone boards have no parent register. */
    }
    const id = locator(src),
      label = /^(?:S|ED)?\d/i.test(id) ? 'Fig. ' + id : id;
    const provenance = [doc.pmid && 'PMID ' + doc.pmid, doc.doi && 'DOI ' + doc.doi, doc.articleVersion]
      .filter(Boolean)
      .join(' · ');
    const detail =
      (obs === null ? '<p>原观察已失效，请重新核对。</p>' : '') +
      para('条件', obs?.condition) +
      para('观察', obs?.text) +
      para('解读', obs?.inference || (obs !== null && src.summary !== obs?.text && src.summary)) +
      para('方法与分组', src.method) +
      para('附注', ref.note) +
      para('标签', ref.evidenceTags?.join(' · ')) +
      (ref.knowledgeHistory||[]).map(record=>para('旧版 r'+record.revision+' · '+String(record.at||'').slice(0,10),
        (record.previous||[]).map(x=>[voteLabels[x.stance]||'待核查',x.note].filter(Boolean).join(' · ')).join(' / '))).join('');
    return (
      '<article data-tone="' +
      palette(state, [{ doc }]) +
      '"><div class="ref-head">' +
      '<button type="button" class="jump-ref" data-plate="' +
      i +
      (['block', 'panel', 'figure'].includes(src.kind)
        ? '" data-preview aria-label="' + E(label + '，悬停预览，点击查看原图') + '">'
        : '" title="' + E(doc.title + ' · ' + label) + '">') +
      E(label) +
      ' ↗</button>' +
      '<span class="ref-paper" title="' +
      E(doc.title) +
      '">' +
      E(shortName(doc)) +
      '</span>' +
      '<span class="judge ' +
      (stance(ref) === 'pending'
        ? ''
        : ref.stance === 'oppose'
          ? 'oppose'
          : ref.stance === 'support'
            ? 'support'
            : '') +
      '">' +
      E(
        ref.evidenceTags?.includes('关键证据') && stance(ref) === 'pending' && !ref.needsReview
          ? '关键证据'
          : isReading(ref)
            ? ref.role === 'background' ? '背景资料' : ref.role === 'framework'
              ? '综述导读'
              : '概念定义'
            : (ref.role === 'origin' ? '首次提出 · ' : '') + signs[stance(ref)] + ' ' + status(ref)
      ) +
      '</span></div>' +
      (ref.nodeId
        ? '<button type="button" data-cmd="edit-material" data-material-id="' +
          E(ref.id) +
          '">判断存在性</button>'
        : '') +
      (group?.identityConflict ? '<p class="wire-reason">论文标识或文章版本冲突。</p>' : group?.conflicted ? '<p class="wire-reason">同篇方向不一致，整篇计入待核查。</p>' : '') +
      (review
        ? '<button type="button" data-review-entry="' + review + '">筛选与图版 · ' + review + '</button>'
        : '') +
      (ref.note?.startsWith('判读｜')
        ? '<p class="wire-reason">' + E(ref.note.slice(3).split('\n')[0]) + '</p>'
        : '') +
      '<details><summary>' +
      E(src.title || obs?.text || '查看材料') +
      '</summary>' +
      detail +
      '<small>' +
      E(doc.title) +
      '</small><small>' +
      E(provenance) +
      '</small></details></article>'
    );
  }
  function paperHeading(primary, rows) {
    // An attached panel and its paper can carry different amounts of metadata.
    // Fill gaps only within the group already joined by stable paper identifiers.
    const docs = [primary.doc, ...rows.filter(({ r }) => r !== primary && r.doc).map(({ r }) => r.doc)];
    const author = docs.map((doc) => {
      const first = Array.isArray(doc.authors) ? doc.authors[0] : doc.authors;
      const name = text(first?.name || first?.literal || first?.family || first) || text(doc.authorText);
      return name.split(/ et al\b|,|，|;|；/i)[0].trim();
    }).find(Boolean);
    const year = docs.map((doc) => String(doc.year || doc.publicationDate || '').match(/\d{4}/)?.[0]).find(Boolean);
    const journal = docs.map((doc) => text(doc.journal)).find(Boolean);
    return '<span class="citation-byline">' + E(author || '作者未录') +
      ' <span class="citation-year">' + E(year || '年份未录') + '</span></span>' +
      '<span class="citation-journal">' + E(journal || '期刊未录') + '</span>';
  }
  function metricFields() {
    return '<span class="citation-metrics">' +
      '<span class="metric quartile" title="JCR 最高学科分区">JCR <b data-metric="jcrQuartile"></b></span>' +
      '<span class="metric impact" title="期刊影响因子">IF <b data-metric="impactFactor"></b></span>' +
      '<span class="metric cites">被引 <b data-metric="citationCount"></b></span></span>';
  }
  function paperRow(rows, state) {
    const primary =
      rows.find(({ r }) => r.src?.kind === 'paper') ||
      rows.find(({ r }) => stance(r.ref) !== 'pending') ||
      rows[0];
    const { r, group } = primary;
    if (!r.doc) return entry(r, primary.i, state, group);
    const key = group?.vote || 'pending';
    const reading = isReading(r.ref);
    const classification = reading
      ? r.ref.role === 'background' ? '背景资料' : r.ref.role === 'framework'
        ? '综述导读'
        : '概念定义'
      : (rows.some((o) => o.r.ref.role === 'origin') ? '首次提出 · ' : '') +
        signs[key] +
        ' ' +
        voteLabels[key];
    const reason = group?.identityConflict ? '论文标识或文章版本冲突，待核查。' : group?.conflicted
      ? '同一篇论文给出不同方向的结果，需核查条件。'
      : text(r.ref.note)
          .replace(/^判读｜/, '')
          .split('\n')[0];
    const anchors = rows.filter((o) => ['block', 'panel', 'figure'].includes(o.r.src?.kind));
    const prompt = anchors.length ? '关键证据 · ' + anchors.length + ' 项' : '出处与判断';
    return (
      '<div class="citation-item" data-paper-index="' + primary.i + '">' +
      '<details class="citation-paper"><summary><span class="ref-head"><b class="ref-paper">' +
      paperHeading(r, rows) +
      '</b><b class="judge vote-' +
      (reading ? 'reading' : key) +
      '">' +
      E(classification) +
      '</b></span>' + metricFields() +
      '<span class="citation-name" title="' +
      E(r.doc.title) +
      '">' +
      E(r.doc.title) +
      '</span>' +
      (reason ? '<span class="citation-reason">' + E(reason) + '</span>' : '') +
      '<span class="citation-prompt">' +
      prompt +
      '</span></summary>' +
      rows.map(({ r, i, group }) => entry(r, i, state, group)).join('') +
      '</details><details class="citation-abstract" data-abstract="' + primary.i +
      '"><summary>摘要<span>Option / Alt 切换中文</span></summary>' +
      '<small role="status"></small><p tabindex="0">正在读取本地摘要…</p></details></div>'
    );
  }
  function filters({ counts, total, unassigned, readings }, active, shown) {
    const button = (k, title) =>
      '<button type="button" data-vote="' +
      k +
      '" aria-pressed="' +
      (k === active) +
      '">' +
      title +
      '</button>';
    return (
      '<div class="ref-filter">' +
      button('all', readings ? '全部' : '全部 ' + total + ' 篇') +
      parts(counts)
        .map(([k, t]) => button(k, '<span class="vote-' + k + '">' + t + '</span> ' + voteLabels[k]))
        .join('') +
      (readings ? button('reading', '导读 · ' + readings + ' 项') : '') +
      '</div><small class="count-hint">' +
      (active === 'reading'
        ? '用于理解概念，不计入存在性判断。'
        : active === 'all'
          ? '每篇只计一次。同篇正反冲突或没有明确方向，计入 ?。' +
            (unassigned ? '另有 ' + unassigned + ' 项未识别论文，未计入。' : '')
          : '已筛选 ' + counts[active] + ' 篇论文，共 ' + shown + ' 项材料。每项保留原判断。') +
      '</small>'
    );
  }
  function cardBody(state, item, refs, active, notes) {
    const edge = !!item.from;
    const heading = (edge ? S.edgeLabel(item) : item.label) || '未命名关系';
    const context = item.paperOrigin?.context;
    const note = text(edge ? item.claim : item.caption);
    const response =
      item.paperOrigin?.base?.condition === note &&
      !S.claimNeedsReview?.(state, item) &&
      text(context?.response);
    // Keep compatible notes from older boards under the regular condition disclosure.
    const previous = edge && notes?.find((s) => s?.id === item.id && s.from === item.from &&
      s.to === item.to && s.label === heading && s.condition === item.claim);
    const extra = [note, context?.dependency, context?.limit, text(previous?.test), text(previous?.limit)]
      .filter((v, i, all) => v && !all.slice(0, i).some((prev) => prev?.includes(v)))
      .map((v) => '<p>' + E(v) + '</p>')
      .join('');
    const papers = byPaper(refs);
    // Keep the original index for the plate dialog even when a paper's
    // decisive panel is displayed ahead of its methods or context.
    const rows = refs
      .map((r, i) => ({ r, i, group: papers && papers.membership.get(r) }))
      .filter(
        ({ group, r }) =>
          active === 'all' || active === group?.vote || (active === 'reading' && isReading(r.ref))
      );
    if (active !== 'all') {
      const priority = ({ r }) => Number(stance(r.ref) === 'pending');
      rows.sort((a, b) => priority(a) - priority(b));
    }
    const groups = new Map();
    for (const row of rows) {
      const paper = row.group || row;
      if (!groups.has(paper)) groups.set(paper, []);
      groups.get(paper).push(row);
    }
    const list = [...groups.values()].map((items) => paperRow(items, state));
    return (
      '<header><div><h3>' +
      E(heading) +
      '</h3>' +
      (edge ? '<div class="endpoints">' + E(S.edgeName(state, item, false)) + '</div>' : '') +
      '</div><button type="button" data-fold aria-label="收起证据">×</button></header>' +
      '<section>' +
      (edge
        ? S.watchButton?.(item.id) || ''
        : '<div class="wire-brief"><b>存在性判断</b> ' +
          E(text(item.existenceClaim) || '在所述条件下，是否观察到「' + item.label + '」？') +
          '<br>仅判断实体或现象是否存在。连线上的因果关系另行判断。</div>') +
      (response ? '<p class="wire-result">' + E(response) + '</p>' : '') +
      (extra ? '<details class="conditions"><summary>条件与说明</summary>' + extra + '</details>' : '') +
      (refs.length
        ? filters(papers, active, rows.length)
        : '<div class="ref-count">' +
          (refs.length ? '已关联 ' + refs.length + ' 项材料' : '暂无关联材料') +
          '</div>') +
      list.slice(0, 3).join('') +
      (list.length > 3
        ? '<details class="remaining"><summary>另 ' +
          (list.length - 3) +
          ' 条文献记录</summary>' +
          list.slice(3).join('') +
          '</details>'
        : '') +
      '</section><footer><button data-cmd="' +
      (edge ? 'edit-edge' : 'edit-node') +
      '">' +
      (edge ? '编辑关系' : '编辑节点') +
      '</button>' +
      (item.paperOrigin ? '<button data-origin>来源单篇</button>' : '') +
      '<button data-cmd="cite-identifier" title="根据编号添加论文，不必先入库">＋ PMID / DOI</button>' +
      '<button data-cmd="' +
      (edge ? 'pick' : 'add-material') +
      '">＋ ' +
      (edge ? '添加证据' : '添加材料') +
      '</button></footer>'
    );
  }
  function previewController(box, read) {
    const tip = document.createElement('aside');
    tip.id = box.id === 'wire-card' ? 'wire-preview' : 'property-preview';
    tip.setAttribute('role', 'tooltip');
    tip.hidden = true;
    // A fullscreen element only paints its own descendants.
    (box.closest('#canvas-shell') || document.body).append(tip);
    let pending;
    function hide() {
      if (!pending) return false;
      const visible = !tip.hidden;
      clearTimeout(pending.timer);
      pending.button.removeAttribute('aria-describedby');
      if (pending.url) URL.revokeObjectURL(pending.url);
      pending = null;
      tip.hidden = true;
      tip.replaceChildren();
      return visible;
    }
    function position(button, aspect = 0) {
      const card = box.getBoundingClientRect(), anchor = button.getBoundingClientRect();
      const gap = 10, left = card.left, right = innerWidth - card.right;
      const side = Math.max(left, right) >= 270;
      const above = anchor.top > innerHeight - anchor.bottom;
      const width = Math.min(600, (side ? Math.max(left, right) : innerWidth) - 2 * gap);
      const height = (side ? innerHeight : Math.max(anchor.top, innerHeight - anchor.bottom)) - 2 * gap;
      const content = Math.max(1, Math.min(width - 22, aspect ? (height - 72) * aspect : 238));
      tip.style.width = Math.min(width, Math.max(225, content + 22)) + 'px';
      tip.style.maxHeight = height + 'px';
      tip.hidden = false;
      const x = side ? (right >= left ? card.right + gap : card.left - tip.offsetWidth - gap)
        : (innerWidth - tip.offsetWidth) / 2;
      const y = side ? anchor.top + (anchor.height - tip.offsetHeight) / 2
        : above ? anchor.top - tip.offsetHeight - gap : anchor.bottom + gap;
      tip.style.left = Math.max(gap, x) + 'px';
      tip.style.top = Math.max(gap, Math.min(innerHeight - gap - tip.offsetHeight, y)) + 'px';
      return content;
    }
    async function show(request) {
      const { button } = request;
      const active = () => pending === request && button.isConnected && !box.hidden;
      if (!active()) return;
      button.setAttribute('aria-describedby', tip.id);
      tip.textContent = '正在读取本地图像…';
      position(button);
      try {
        const data = await read(Number(button.dataset.plate), active);
        if (!active()) return;
        const img = new Image();
        request.url = URL.createObjectURL(data.blob);
        img.src = request.url;
        img.alt = data.title;
        await img.decode();
        if (!active()) return;
        const [x, y, right, bottom] = data.crop || [0, 0, 100, 100];
        const w = right - x, h = bottom - y;
        const view = document.createElement('div'), title = document.createElement('strong');
        const aspect = img.naturalWidth * w / (img.naturalHeight * h);
        title.textContent = data.title;
        const note = document.createElement('span');
        note.textContent = data.crop ? 'Panel ' + data.panels[0][0] + (data.automatic ? ' · 自动定位，请核对' : '')
          : data.requested.length && data.panels.length !== data.requested.length
            ? '整图 · 面板范围不完整' : '整图';
        tip.replaceChildren(title, note, view);
        const width = position(button, aspect);
        view.style.width = width + 'px';
        view.style.height = width / aspect + 'px';
        img.style.width = 10000 / w + '%';
        img.style.left = -100 * x / w + '%';
        img.style.top = -100 * y / h + '%';
        view.append(img);
        if (!data.crop) for (const [, [l, t, r, b]] of data.panels) {
          const mark = document.createElement('i');
          mark.style.cssText = 'left:' + l + '%;top:' + t + '%;width:' + (r-l) + '%;height:' + (b-t) + '%';
          view.append(mark);
        }
        position(button, aspect);
      } catch {
        if (!active()) return;
        tip.textContent = '没有可核对的本地图像，点击查看出处。';
        position(button);
      }
    }
    function schedule(button) {
      if (pending?.button === button) return;
      hide();
      const request = pending = { button };
      request.timer = setTimeout(() => show(request), 200);
    }
    // Returning focus from the full viewer must not reopen the preview under
    // a stationary cursor or intercept the next Escape intended for the card.
    box.addEventListener('pointermove', e => {
      const button = e.target.closest('[data-preview]');
      if (button && e.pointerType !== 'touch') schedule(button);
    });
    document.addEventListener('keydown', e => {
      if (e.key === 'Tab' && !box.hidden) requestAnimationFrame(() => {
        const button = box.querySelector('[data-preview]:focus-visible');
        if (button) schedule(button);
      });
    });
    for (const event of ['pointerout', 'focusout']) box.addEventListener(event, e => {
      if (pending?.button === e.target && !e.target.contains(e.relatedTarget)) hide();
    });
    box.addEventListener('scroll', hide, true);
    box.addEventListener('pointerdown', hide);
    window.addEventListener('resize', hide);
    window.addEventListener('pagehide', hide);
    return hide;
  }
  // One reader implementation for the graph popover and the docked inspector.
  // Jobs and active references belong to the surface that requested them.
  function installReading({box, readPaper, readAbstract, translate}, getRefs, hidePreview) {
    const jobs = new Map(), abstracts = new WeakMap();
    let altTarget;
    function resetReading() {
      altTarget = null;
      for (const job of jobs.values()) job.abort();
      jobs.clear();
    }
    async function fillMetrics() {
      const refs = getRefs();
      const items = [...box.querySelectorAll('.citation-item:not([data-looked-up])')]
        .filter(item => !item.closest('.remaining:not([open])'));
      // Queue all visible papers together so the library's batched cache and
      // outbound permission checks also apply inside this frame.
      await Promise.all(items.map(async item => {
        item.dataset.lookedUp = 'true';
        const r = refs[Number(item.dataset.paperIndex)];
        if (!r?.doc) return;
        let paper = r.doc;
        try { paper = { ...paper, ...await readPaper(r.ref.sourceId) }; }
        catch { /* Keep the attached metadata when the library is offline. */ }
        if (!box.contains(item)) return;
        const head = item.querySelector('.citation-paper > summary .ref-paper');
        const byline = head.querySelector('.citation-byline');
        if (byline.textContent.includes('未录') || head.querySelector('.citation-journal').textContent==='期刊未录')
          head.innerHTML = paperHeading({doc:paper},[]);
        for (const cell of item.querySelectorAll('[data-metric]')) {
          if (cell.dataset.metric === 'citationCount') parent.BrevessCitations?.attach?.(cell,paper,true);
          else parent.BrevessJournalMetrics?.attach?.(cell,paper,false,cell.dataset.metric);
        }
      }));
    }
    box.addEventListener('toggle', async event => {
      const block = event.target;
      if (block.matches('.remaining') && block.open) void fillMetrics();
      if (!block.matches('.citation-paper,.citation-abstract')) return;
      hidePreview();
      if (!block.open) {
        jobs.get(block)?.abort();
        jobs.delete(block);
        return;
      }
      if (box.id === 'wire-card') {
        const section = block.closest('section');
        const item = block.closest('.citation-item');
        const target = block.offsetTop - item.offsetTop > section.clientHeight / 2 ? block : item;
        section.scrollTop += target.getBoundingClientRect().top - section.getBoundingClientRect().top;
      }
      if (!block.matches('.citation-abstract') || abstracts.has(block)) return;
      const source = getRefs()[Number(block.dataset.abstract)];
      if (!source) return;
      const output = block.querySelector('p');
      try {
        const original = text(source.doc?.abstract) || text(await readAbstract(source.ref.sourceId));
        if (!box.contains(block)) return;
        output.textContent = original || '本地未保存这篇论文的摘要。';
        if (!original && (source.doc?.pmid || source.doc?.doi) && !block.querySelector('[data-cmd=complete-citation]')) {
          const button = document.createElement('button');
          button.type='button';
          button.dataset.cmd='complete-citation';
          button.dataset.source=source.ref.sourceId;
          button.textContent='按编号查询摘要 · Europe PMC';
          button.title='按联网设置查询该 PMID 或 DOI，核对后只补缺项';
          block.append(button);
        }
        if (original) {
          abstracts.set(block, {original, sourceId:source.ref.sourceId});
          block.dataset.loaded = 'true';
        }
      } catch {
        output.textContent = '暂时无法读取本地摘要，请收起后重试。';
      }
    }, true);
    function showOriginal(block) {
      block.querySelector('p').textContent = abstracts.get(block).original;
      block.querySelector('small').textContent = '';
      delete block.dataset.chinese;
    }
    async function switchLanguage(block) {
      const article = abstracts.get(block);
      if (!article || jobs.has(block)) return;
      if (block.dataset.chinese) return showOriginal(block);
      const job = new AbortController();
      jobs.set(block,job);
      const status = block.querySelector('small');
      status.textContent = '正在翻译…';
      status.scrollIntoView({block:'nearest'});
      const timer = setTimeout(() => {
        if (jobs.get(block) === job) status.textContent = '正在等待翻译服务，首次使用可能需要准备语言包。收起摘要可取消。';
      }, 4500);
      try {
        const result = article.chinese || await translate(article.sourceId,article.original,job.signal);
        if (job.signal.aborted || !block.open || !box.contains(block)) return;
        article.chinese = result;
        block.querySelector('p').textContent = result;
        block.dataset.chinese = 'true';
        status.textContent = '中文译文 · Option / Alt 返回原文';
      } catch (err) {
        if (!job.signal.aborted) status.textContent = err.message || '翻译失败，请重试。';
      } finally {
        clearTimeout(timer);
        if (jobs.get(block) === job) jobs.delete(block);
        if (job.signal.aborted) status.textContent = '';
      }
    }
    function altDown(e) {
      if (e.key !== 'Alt') { altTarget = null; return; }
      if (e.isComposing || e.ctrlKey || e.metaKey || e.shiftKey || e.repeat || box.hidden ||
          document.querySelector('dialog[open]') || e.target.closest?.('input,textarea,select,[contenteditable]')) return;
      const target = box.querySelector('.citation-abstract[open]:hover') ||
        box.querySelector('.citation-abstract[open]:has(p:focus-visible)');
      if (!target || !abstracts.has(target)) return;
      e.preventDefault();
      altTarget = {target, start:e.timeStamp, original:!target.dataset.chinese};
      void switchLanguage(target);
    }
    function altUp(e) {
      if (e.key !== 'Alt' || !altTarget) return;
      e.preventDefault();
      const {target,start,original} = altTarget;
      if (original && target.dataset.chinese && e.timeStamp-start>400) showOriginal(target);
      altTarget = null;
    }
    for (const doc of new Set([document,parent.document])) {
      doc.addEventListener('keydown',altDown,true);
      doc.addEventListener('keyup',altUp,true);
    }
    window.addEventListener('pagehide',()=>{
      parent.document.removeEventListener('keydown',altDown,true);
      parent.document.removeEventListener('keyup',altUp,true);
      resetReading();
    });
    return { resetReading, fillMetrics };
  }
  function install({ box, stage, state, showPlate, origin, notes, readAbstract, readPaper, translate, preview, presenting = () => false }) {
    let current = null, refs = [], anchor, hoverTimer;
    const target = '.node[data-node],.edge[data-edge],.edge-label-set[data-edge]';
    function hover(event) {
      if (!presenting() || event.buttons || event.pointerType === 'touch') return;
      const hit = event.target.closest(target);
      if (!hit || hit.contains(event.relatedTarget)) return;
      clearTimeout(hoverTimer);
      const id = hit.dataset.edge || hit.dataset.node;
      if (current?.id === id) return;
      hoverTimer = setTimeout(() => {
        if (!hit.isConnected || !presenting() || document.querySelector('dialog[open]')) return;
        const items = hit.dataset.edge ? state().edges : state().nodes;
        show(items.find(item => item.id === id));
      }, current ? 300 : 200);
    }
    function leave(event) {
      if (!presenting()) return;
      const hit = event.target.closest(target);
      if (hit && hit.contains(event.relatedTarget)) return;
      clearTimeout(hoverTimer);
      hoverTimer = setTimeout(() => {
        if (!box.matches(':hover,:focus-within') && !document.querySelector('dialog[open]')) close();
      }, 380);
    }
    stage.addEventListener('pointerover', hover);
    stage.addEventListener('pointerout', leave);
    stage.addEventListener('focusin', hover);
    stage.addEventListener('focusout', leave);
    box.addEventListener('pointerenter', () => clearTimeout(hoverTimer));
    box.addEventListener('pointerleave', leave);
    box.addEventListener('focusin', () => clearTimeout(hoverTimer));
    box.addEventListener('focusout', leave);
    const hidePreview = previewController(box, (index, active) => preview(current.id, refs[index].ref, active));
    const {resetReading,fillMetrics} = installReading({box,readPaper,readAbstract,translate},()=>refs,hidePreview);
    function close(focus = false) {
      clearTimeout(hoverTimer);
      hidePreview();
      resetReading();
      if (!current) return;
      const old = anchor;
      current = null;
      anchor = null;
      refs = [];
      box.hidden = true;
      box.replaceChildren();
      old?.setAttribute('aria-expanded', 'false');
      if (focus && old?.isConnected && !presenting()) old.focus({ preventScroll: true });
    }
    function place() {
      if (!current) return;
      if (!anchor?.isConnected) return close();
      const a = anchor.getBoundingClientRect(),
        b = stage.getBoundingClientRect();
      const w = box.offsetWidth,
        h = box.offsetHeight;
      const bounds = (el) => {
        const r = el.getBoundingClientRect();
        return { x: r.left - b.left, y: r.top - b.top, w: r.width, h: r.height };
      };
      const cards = [...stage.querySelectorAll('.node,.edge-label-set')].map((el) => {
        const neighbor = current.from && [current.from, current.to].includes(el.dataset.node);
        return { ...bounds(el), weight: el === anchor ? 1e6 : neighbor ? 1e4 : 1 };
      });
      const pin = document.getElementById('node-pin-toggle');
      if (!current.from && pin && !pin.hidden) cards.push({ ...bounds(pin), weight: 1e5 });
      const x = a.left - b.left,
        y = a.top - b.top,
        midX = x + (a.width - w) / 2,
        midY = y + (a.height - h) / 2;
      const options = [
        [x + a.width + 14, midY],
        [x - w - 14, midY],
        [midX, y + a.height + 12],
        [midX, y - h - 12],
        [b.width - w - 12, midY],
        [12, midY],
        [midX, 10],
        [midX, b.height - h - 10]
      ];
      let best;
      for (const [cx, cy] of options) {
        const left = Math.max(6, Math.min(b.width - w - 6, cx)),
          top = Math.max(6, Math.min(b.height - h - 6, cy));
        let score = Math.hypot(left - midX, top - midY) * 4;
        for (const r of cards) {
          const dx = Math.min(left + w, r.x + r.w + 4) - Math.max(left, r.x - 4);
          const dy = Math.min(top + h, r.y + r.h + 4) - Math.max(top, r.y - 4);
          if (dx > 0 && dy > 0) score += r.weight * dx * dy;
        }
        if (!best || best.score > score) best = { left, top, score };
      }
      box.style.left = Math.round(best.left) + 'px';
      box.style.top = Math.round(best.top) + 'px';
    }
    function show(item, filter = 'all') {
      close();
      if (!item) return;
      const kind = item.from ? 'edge' : 'node',
        attr = '[data-' + kind + '="' + CSS.escape(item.id) + '"]';
      anchor =
        stage.querySelector((item.from ? '.edge-label-set' : '.node') + attr) || stage.querySelector(attr);
      if (!anchor) return;
      current = item;
      refs = records(state(), item);
      box.innerHTML = cardBody(state(), item, refs, filter, notes?.());
      box.hidden = false;
      fillMetrics();
      anchor.setAttribute('aria-expanded', 'true');
      place();
    }
    new ResizeObserver(place).observe(box);
    box.addEventListener('click', (event) => {
      const b = event.target.closest('button');
      if (!b) return;
      if (b.hasAttribute('data-vote') && current) {
        hidePreview();
        const key = b.dataset.vote;
        if (key !== 'all' && key !== 'reading' && !Object.hasOwn(signs, key)) return;
        resetReading();
        box.innerHTML = cardBody(state(), current, refs, key, notes?.());
        fillMetrics();
        box.querySelector('[data-vote="' + key + '"]')?.focus({ preventScroll: true });
        place();
      } else if (b.hasAttribute('data-fold')) close(true);
      else if (b.hasAttribute('data-review-entry')) {
        const id = Number(b.dataset.reviewEntry);
        if (refs.some(({ doc }) => doc && parent.BrevessReview?.match(doc) === id))
          parent.BrevessReview.open(id);
      } else if (b.hasAttribute('data-plate')) {
        hidePreview();
        showPlate(current.id, refs[Number(b.dataset.plate)].ref);
      }
      else if (b.hasAttribute('data-origin')) origin(current.id);
      // Keep the command in the document until the editor has handled it.
      else if (b.hasAttribute('data-cmd')) setTimeout(() => close(), 0);
    });
    document.addEventListener(
      'keydown',
      (e) => {
        if (!current || document.querySelector('dialog[open]')) return;
        if (e.key === 'Escape') {
          e.stopPropagation();
          e.preventDefault();
          if (!hidePreview()) close(true);
        } else if (
          e.key === 'Tab' &&
          !e.shiftKey &&
          (e.target === anchor || e.target === stage.querySelector('svg'))
        ) {
          e.preventDefault();
          box.querySelector('button')?.focus();
        } else if (box.contains(e.target) && ['Delete', 'Backspace'].includes(e.key)) e.stopPropagation();
      },
      true
    );
    document.addEventListener(
      'pointerdown',
      (e) => {
        if (current && !box.contains(e.target) && !e.target.closest('dialog')) close();
      },
      true
    );
    stage.addEventListener('wheel', () => close(), { passive: true });
    return { show, close, active: id => current?.id === id && !box.hidden };
  }
  S.boardEvidence = {
    layout,
    markup,
    nodeStyle,
    nodeBasis,
    install,
    shortName,
    records,
    tally,
    stance,
    byPaper,
    voteLabels, isReading, paperHeading, metricFields, locator, previewController, installReading
  };
})(window.MechanismStudio);
