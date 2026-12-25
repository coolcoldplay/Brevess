(function (root) {
  'use strict';
  const studio = root.MechanismStudio ||= {};
  const list = rows => Array.isArray(rows) ? rows : [];
  const join = parts => parts.filter(v => v && typeof v !== 'object').join(' · ');
  const normalize = s => String(s || '').normalize('NFKC').toLowerCase()
    .replace(/(?:\bfig(?:ure)?\.?|图)\s*[- ]*([a-z]*\d+)/g, '$1')
    .replace(/\s+/g, ' ').trim();

  function references(rows, sources, docs) {
    const byTarget = new Map();
    for (const ref of list(rows)) {
      const id = ref.nodeId || ref.edgeId;
      const source = sources.get(ref.sourceId) || {};
      const doc = docs.get(source.docId || ref.docId) || {};
      const figure = list(doc.figures).find(f => f.id === ref.figureId) || {};
      const tags = list(ref.evidenceTags);
      const stance = ref.needsReview || tags.some(t => /待核|待复核/.test(t)) ? '待核实' :
        tags.includes('限定') ? '限定' : ref.stance === 'oppose' ? '反对' :
        ref.stance === 'support' ? '支持' : ref.edgeId ? '待判断' : '';
      const locator = source.locator || figure.locator || source.figureId;
      const number = normalize(locator).match(/^(?:ed|s)?\d+/)?.[0];
      const panels = number ? list(source.panelIds).map(p => number + p) : [];
      const observations = list(source.observations);
      const observation = (ref.obsId ? observations.find(o => o.id === ref.obsId) : observations[0]) || {};
      const citation = join([locator, stance, doc.authors, doc.year, doc.title]);
      const detail = join([citation, ref.note, ...tags, source.title, source.summary, source.method,
        observation.condition, observation.text, observation.inference, figure.title, source.figureId,
        ...panels, doc.doi, doc.pmid, doc.journal, doc.articleVersion, doc.url, stance === '反对' && '相反']);
      if (!byTarget.has(id)) byTarget.set(id, []);
      byTarget.get(id).push({ citation, detail });
    }
    return byTarget;
  }

  function search(graph, query) {
    const keyed = rows => new Map(list(rows).map(row => [row.id, row]));
    const nodes = keyed(graph.nodes), sources = keyed(graph.sources), docs = keyed(graph.documents);
    const normalizedQuery = normalize(query);
    const terms = normalizedQuery.split(' ').filter(Boolean);
    const results = [];
    function collect(kind, rows, links) {
      const refs = references(links, sources, docs);
      for (const row of list(rows)) {
        const title = kind === 'node' ? row.label : [
          nodes.get(row.from)?.label, studio.edgeLabel?.(row) || row.name || '未命名关系', nodes.get(row.to)?.label
        ].filter(Boolean).join('  ');
        const origin = row.paperOrigin || {};
        const context = join([row.caption, row.claim, row.note,
          ...Object.values(origin.context || {})]);
        const matches = refs.get(row.id) || [];
        const paper = join([origin.title, origin.doi, origin.pmid]);
        const candidates = paper ? [...matches, {citation:paper, detail:paper}] : matches;
        const name = normalize(title);
        const fields = normalize(context);
        const remaining = terms.filter(term => !name.includes(term) && !fields.includes(term));
        // Multiple terms referring to an experiment must match one attachment.
        // A refuting citation elsewhere on this edge cannot qualify a supporting paper.
        const match = remaining.length ? candidates.find(ref => {
          const content = normalize(ref.detail);
          return remaining.every(term => content.includes(term));
        }) : candidates[0];
        if (remaining.length && !match) continue;
        let summary = match?.citation || context;
        if (remaining.length) {
          const text = match.detail;
          const parts = text.split(' · ');
          const hit = parts.find(part => normalize(part).includes(remaining[0])) || text;
          const start = Math.max(0, normalize(hit).indexOf(remaining[0]) - 8);
          const snippet = (start ? '…' : '') + hit.slice(start, start + 100);
          summary = join([snippet, ...parts.slice(0,3).filter(part => part !== hit)]);
        } else if (terms.some(term => !name.includes(term))) summary = context;
        const rank = terms.length === 0 ? 0 : name === normalizedQuery ? 0 :
          terms.every(term => name.includes(term)) ? 1 : remaining.length ? 3 : 2;
        results.push({ kind, id:row.id, title, summary, count:matches.length, rank });
      }
    }
    collect('node', graph.nodes, graph.nodeMaterials);
    const changed = new Set(list(graph.edges).filter(edge => studio.claimNeedsReview?.(graph, edge)).map(edge => edge.id));
    collect('edge', graph.edges, list(graph.bindings).map(ref =>
      changed.has(ref.edgeId) ? {...ref, needsReview:true} : ref));
    return results.sort((a,b) => a.rank - b.rank);
  }

  function searchPanels(figure, query) {
    const terms = normalize(query).split(' ').filter(Boolean);
    const matches = [];
    let number = 0;
    for (const panel of list(figure?.panels)) {
      const regular = !panel.kind || panel.kind === 'panel';
      const type = regular ? 'Panel ' + root.Workbench.panelLetter(number++) : panel.kind === 'text' ? '文本' : '标注';
      const title = panel.title || panel.text || type;
      const summary = join([panel.text, panel.purpose, panel.experiment, panel.readout, panel.expectedResult,
        panel.result, ...list(panel.references).map(ref => ref?.note)]);
      const name = normalize(join([type, title]));
      const content = normalize(summary);
      if (terms.every(term => name.includes(term) || content.includes(term))) {
        matches.push({kind:'panel', id:panel.id, type, title, summary, rank:terms.every(t => name.includes(t)) ? 0 : 1});
      }
    }
    return matches.sort((a,b) => a.rank - b.rank);
  }

  studio.installBoardSearch = function ({container, state, choose, panels = false}) {
    const find = panels ? searchPanels : search;
    const label = panels ? '搜索画板中的 Panel、文本和标注' : '搜索图中节点、关系和证据';
    container.innerHTML = '<button type="button" class="board-find" aria-controls="board-find-panel" aria-haspopup="dialog" aria-expanded="false">' +
      '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true">' +
      '<circle cx="10.5" cy="10.5" r="7"/><path d="m16 16 5 5"/></svg></button>' +
      '<section id="board-find-panel" class="board-find-panel" role="dialog" aria-label="图内搜索" hidden>' +
      '<input type="search" role="combobox" aria-label="图内搜索" placeholder="搜节点、关系、图号、出处或笔记" aria-autocomplete="list" aria-controls="board-find-list" autocomplete="off">' +
      '<div class="board-find-info" role="status"></div><div id="board-find-list" role="listbox" aria-label="匹配的图中对象"></div></section>';
    const button = container.querySelector('button'), panel = container.querySelector('section'),
      input = panel.querySelector('input'), info = panel.querySelector('[role=status]'),
      listbox = panel.querySelector('[role=listbox]');
    button.title = label;
    button.setAttribute('aria-label', label);
    if (panels) input.placeholder = '搜 Panel 编号、标题、实验、结果或标注';
    let results = [], index = -1, session;
    function highlight(i) {
      listbox.children[index]?.setAttribute('aria-selected','false');
      index = i;
      const item = listbox.children[i];
      if (!item) return input.removeAttribute('aria-activedescendant');
      item.setAttribute('aria-selected','true');
      input.setAttribute('aria-activedescendant',item.id);
      // Keep scrolling local to the results. The workbench frame may itself be
      // nested in another scrolling document.
      const rect = item.getBoundingClientRect(), bounds = listbox.getBoundingClientRect();
      if (rect.top < bounds.top) listbox.scrollTop += rect.top - bounds.top;
      else if (rect.bottom > bounds.bottom) listbox.scrollTop += rect.bottom - bounds.bottom;
    }
    function render() {
      results = find(state(),input.value);
      const count = results.filter(r => r.kind === 'node').length;
      info.textContent = results.length ? count + ' 个节点 · ' + (results.length - count) + ' 条关系' :
        input.value.trim() ? '未找到匹配的节点或关系' : '当前图尚无节点或关系';
      if (panels) info.textContent = results.length ? results.length + ' 个画板对象' :
        input.value.trim() ? '未找到匹配的画板对象' : '当前画板为空';
      const fragment = document.createDocumentFragment();
      results.forEach((row,i) => {
        const item = document.createElement('div');
        item.id = 'board-find-' + i;
        item.setAttribute('role','option');
        item.setAttribute('aria-selected','false');
        item.dataset.kind = row.kind;
        const type = document.createElement('small'), name = document.createElement('span');
        type.textContent = row.type || (row.kind === 'node' ? '节点' : '关系');
        name.textContent = row.title;
        item.append(type,name);
        if (row.summary || row.count) {
          const detail = document.createElement('small');
          detail.textContent = join([row.count && row.count+' 处关联',row.summary]);
          item.append(detail);
        }
        item.title = join([row.title,row.summary]);
        item.onclick = () => select(row);
        fragment.append(item);
      });
      listbox.replaceChildren(fragment);
      listbox.scrollTop = 0;
      highlight(results.length ? 0 : -1);
    }
    function place() {
      const rect = button.getBoundingClientRect();
      const y = Math.min(rect.bottom + 6, Math.max(8, innerHeight - 144));
      panel.style.left = Math.max(8,Math.min(rect.left,innerWidth - panel.offsetWidth - 8)) + 'px';
      panel.style.top = y + 'px';
      panel.style.maxHeight = Math.max(0,innerHeight - y - 8) + 'px';
    }
    function close(restore = false) {
      session?.abort();
      panel.hidden = true;
      input.setAttribute('aria-expanded','false');
      input.removeAttribute('aria-activedescendant');
      button.setAttribute('aria-expanded','false');
      listbox.replaceChildren();
      results = [];
      if (restore) button.focus({preventScroll:true});
    }
    function select(row) {
      if (!row) return;
      if (!find(state(),input.value).some(r => r.id === row.id && r.kind === row.kind)) return render();
      close(true);
      choose(row.kind,row.id);
    }
    button.onclick = () => {
      if (!panel.hidden) return close(true);
      session = new AbortController();
      const options = {capture:true,signal:session.signal};
      const outside = event => { if (!container.contains(event.target)) close(); };
      document.addEventListener('pointerdown',outside,options);
      document.addEventListener('focusin',outside,options);
      root.addEventListener('resize',place,options);
      root.addEventListener('blur',() => close(),{signal:session.signal});
      panel.hidden = false;
      button.setAttribute('aria-expanded','true');
      input.setAttribute('aria-expanded','true');
      input.value = '';
      place();
      render();
      input.focus({preventScroll:true});
    };
    input.oninput = render;
    panel.addEventListener('keydown',event => {
      event.stopPropagation();
      if (event.isComposing || !['Escape','ArrowDown','ArrowUp','Enter'].includes(event.key)) return;
      event.preventDefault();
      if (event.key === 'Escape') return close(true);
      if (event.key === 'Enter') return select(results[index]);
      const n = results.length;
      if (n) highlight((index + n + (event.key === 'ArrowDown' ? 1 : -1)) % n);
    });
    return () => { close(); container.replaceChildren(); };
  };
})(window);
