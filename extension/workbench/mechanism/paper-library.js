(function (root) {
  'use strict';
  const E = root.MechanismStudio?.esc || (value => String(value ?? '').replace(/[&<>"']/g,
    c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])));
  // Resource rows arrive in storage order. Sort the displayed groups only,
  // keeping every evidence block and panel attached to its original figure.
  function figureOrder(label) {
    const value=String(label).trim().replace(/[-_.\s]+/g, ' ');
    const match=/^(?:(extended\s*data|ext\s*data|ed|扩展数据|扩展|supplement(?:ary|al)?|supp|suppl|补充|附)?\s*(?:fig(?:ure)?|图)?\s*)(s|ed)?\s*(\d+)([a-z]?)(?=\s|$|[:：])/i.exec(value);
    if (!match) return [3,0,''];
    const prefix=match[1] || match[2] || '';
    const group=!prefix ? 0 : /^(?:e|扩展)/i.test(prefix) ? 1 : 2;
    return [group,Number(match[3]),match[4].toLowerCase()];
  }
  function compareFigureLabels(left, right) {
    const a = figureOrder(left), b = figureOrder(right);
    return a[0]-b[0] || a[1]-b[1] || a[2].localeCompare(b[2]);
  }
  function create(host, actions) {
    const pane = document.createElement('div');
    pane.className = 'paper-picker';
    pane.innerHTML = `<div class="paper-search"><input type="search" aria-label="搜索文献" placeholder="题名、作者、DOI 或期刊"><div><select aria-label="文献范围"><option value="library">全局文献总库</option><option value="project">本课题已引用</option><option value="plan">组图规划材料</option></select><select aria-label="检索字段"><option value="all">全部字段</option><option value="title">题名</option><option value="authors">作者</option><option value="doi">DOI</option><option value="journal">期刊</option></select></div></div><div class="paper-results" aria-live="polite"></div>`;
    const [scope, field] = pane.querySelectorAll('select'),
      input = pane.querySelector('input'),
      body = pane.lastElementChild;
    if (actions.paper && !actions.panelsOnly) {
      const manual = document.createElement('button');
      manual.type = 'button';
      manual.dataset.cmd = 'cite-identifier';
      manual.textContent = '＋ 输入 PMID / DOI';
      manual.title = '选择节点或关系后，可直接关联总库外的文献';
      input.parentElement.append(manual);
    }
    const cached = new Map(),
      addDoc = (doc) => ({
        id: 'paper:' + doc.id,
        docId: doc.id,
        kind: 'paper',
        title: doc.title,
        locator: '整篇文献',
        summary: '',
        hints: [],
        sourceKind: 'library',
        observations: [{ id: 'finding', condition: '', text: '', inference: '' }]
      });
    let rows = [],
      page = 1,
      pages = 1,
      total = 0,
      epoch = 0,
      timer,
      opened = null,
      detail = null,
      started = false,
      version = '0',
      loading = false;
    const eligible = s => !actions.panelsOnly || (s?.kind === 'panel' && s.panelIds?.length === 1);
    function register(items, doc, resources) {
      if (actions.panelsOnly) {
        actions.add(items.filter(eligible), [doc], resources);
        return;
      }
      actions.add(items, [doc]);
      for (const s of items) cached.set(s.id, { s, doc });
    }
    function button(s, text = '＋') {
      if (!eligible(s)) return '';
      return `<button type="button" class="attach-source" data-source="${E(s.id)}" draggable="true" title="${E('添加或拖动 ' + s.locator + ' · ' + s.title)}" aria-label="${E('添加 ' + s.locator + ' ' + s.title)}">${E(text)}</button>`;
    }
    function entry(s, kind) {
      if (!eligible(s)) return '';
      return `<div class="paper-material" draggable="true" ${actions.panelsOnly ? 'data-resource' : 'data-source'}="${E(s.id)}" title="${E(s.summary || s.title)}"><small>${kind}</small><span><b>${E(s.locator)}</b> ${E(s.title === s.locator ? '' : s.title)}</span>${button(s)}</div>`;
    }
    const header = (s, kind, title, suffix = '') =>
      `<summary ${s && eligible(s) ? 'draggable="true" data-source="' + E(s.id) + '" title="' + E(s.summary || s.title) + '"' : ''}><span class="paper-label"><small>${kind}</small> <b>${E(title)}</b>${suffix}</span>${s ? button(s) : ''}</summary>`;
    function contents({blocks, panels}) {
      const covered = new Set(blocks.flatMap(b => b.panelIds));
      const rows = blocks.map(b => {
        const suffix = b.title !== b.locator ? ' · ' + E(b.title) : '';
        const children = panels.filter(p => p.panelIds.some(id => b.panelIds.includes(id)));
        return `<details class="paper-block">${header(b, '证据块', b.locator, suffix)}${children.map(p => entry(p, 'Panel')).join('')}</details>`;
      });
      for (const p of panels) if (p.panelIds.every(id => !covered.has(id))) rows.push(entry(p, 'Panel'));
      return rows.join('');
    }
    // Long articles can have hundreds of evidence blocks. Materialize only
    // the groups the user opens, preserving their DOM on subsequent toggles.
    let ordered = [];
    body.addEventListener('toggle', event => {
      const el = event.target;
      if (!el.open || !el.matches('.paper-figure[data-group]') || !body.contains(el)) return;
      const group = ordered[Number(el.dataset.group)];
      if (!group) return;
      el.insertAdjacentHTML('beforeend', contents(group));
      el.removeAttribute('data-group');
    }, true);
    function tree(items) {
      const groups = new Map();
      for (const s of items) {
        if (!groups.has(s.figureId)) groups.set(s.figureId, {id:s.figureId, blocks:[], panels:[]});
        const group = groups.get(s.figureId);
        if (s.kind === 'figure') group.fig = s;
        else if (s.kind === 'panel') group.panels.push(s);
        else if (s.kind === 'block') group.blocks.push(s);
      }
      ordered = [...groups.values()];
      if (scope.value !== 'plan') {
        ordered.sort((a,b) => compareFigureLabels(a.fig?.locator || a.id, b.fig?.locator || b.id));
      }
      return ordered.map(({id, fig, blocks, panels}, i) => {
        const count = `<small> ${blocks.length} 块 · ${panels.length} Panel</small>`;
        return `<details class="paper-figure" data-group="${i}" ${groups.size === 1 ? 'open' : ''}>${header(fig, '', fig?.locator || id, count)}</details>`;
      }).join('') || '<p class="paper-empty">此版本尚无可用的 Figure、证据块或 Panel。</p>';
    }
    function draw() {
      if (opened) {
        const doc = opened.doc,
          s = addDoc(doc);
        body.innerHTML = `<button class="paper-back" type="button" data-back>‹ 返回检索结果</button><div class="paper-detail"><div class="paper-title"><strong>${E(doc.title)}</strong>${opened.canAttach ? button(s, '整篇 ＋') : ''}</div><small>${E([doc.authors, doc.year, doc.journal, doc.doi].filter(Boolean).join(' · '))}</small></div>${opened.versions.length > 1 ? `<select data-version aria-label="选择文献版本">${opened.versions.map((v) => `<option value="${E(v.id)}" ${v.id === version ? 'selected' : ''}>${E(v.name)}</option>`).join('')}</select>` : ''}${actions.merge && opened.versionCount && version!=='cited' ? '<button data-merge-current type="button" class="paper-back">单篇图与素材 → 加入假说</button>' : ''}${loading ? '<p>正在读取文献材料…</p>' : tree(detail || [])}`;
        return;
      }
      body.innerHTML = `<div class="paper-count">${total} ${scope.value === 'plan' ? ' 个方案' : ' 篇文献'}<button data-refresh type="button" aria-label="刷新文献清单" title="刷新文献清单">↻</button></div>${
        rows
          .map((r, i) => {
            const d = r.doc;
            return `<article><button data-paper="${i}" class="paper-open" type="button"><strong>${E(d.title)}</strong><small>${E([d.authors, d.year, d.journal].filter(Boolean).join(' · '))}</small>${d.doi ? `<small>${E(d.doi)}</small>` : ''}<span>${E(scope.value === 'plan' ? '查看组图素材' : !r.local ? '仅题录' : r.versionCount > 1 ? r.versionCount + ' 个本地版本' : '查看分层材料')} ›</span></button>${r.canAttach ? button(addDoc(d)) : ''}</article>`;
          })
          .join('') || '<p class="paper-empty">没有匹配的文献。</p>'
      }${pages > 1 ? `<div class="paper-pages"><button data-page="-1" ${page === 1 ? 'disabled' : ''}>上一页</button><small>${page} / ${pages}</small><button data-page="1" ${page === pages ? 'disabled' : ''}>下一页</button></div>` : ''}`;
    }
    async function query(refresh = false) {
      const token = ++epoch;
      if (actions.panelsOnly) actions.add([], [], []);
      opened = null;
      body.textContent = '正在检索…';
      try {
        const result = await host.search({
          query: input.value.trim(),
          scope: scope.value,
          field: field.value,
          page,
          refresh
        });
        if (token !== epoch) return;
        rows = result.items;
        pages = result.pages;
        total = result.total;
        if (!actions.panelsOnly) rows.filter((r) => r.canAttach).forEach((r) => register([addDoc(r.doc)], r.doc));
        draw();
      } catch (e) {
        if (token === epoch) body.textContent = '检索未完成 · ' + e.message;
      }
    }
    async function expand(row, v = '0') {
      const token = ++epoch;
      opened = row;
      if (actions.panelsOnly) actions.add([], [], []);
      version = v;
      loading = true;
      detail = null;
      draw();
      try {
        const res = await host.materials(row.key, v);
        if (token !== epoch) return;
        detail = res.items;
        register(detail, res.doc, res.rows);
        loading = false;
        draw();
      } catch (e) {
        if (token === epoch) {
          loading = false;
          draw();
          body.append(document.createTextNode('材料读取失败 · ' + e.message));
        }
      }
    }
    const reset = () => {
      page = 1;
      clearTimeout(timer);
      void query();
    };
    input.addEventListener('input', () => {
      ++epoch;
      clearTimeout(timer);
      timer = setTimeout(reset, 200);
    });
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') reset();
    });
    scope.onchange = () => {
      field.disabled = scope.value !== 'library';
      reset();
    };
    field.onchange = reset;
    pane.addEventListener('change', (e) => {
      if (e.target.matches('[data-version]')) expand(opened, e.target.value);
    });
    pane.addEventListener('click', (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      if (b.dataset.source) {
        e.preventDefault();
        const row = (opened ? [opened] : rows).find(r=>r.canAttach && addDoc(r.doc).id===b.dataset.source);
        if (row && actions.paper && actions.hasTarget()) {
          const selectedVersion=opened?version:'0';
          const snapshot=opened && detail;
          actions.paper(addDoc(row.doc),row.doc,async()=>{
            if (snapshot) return snapshot;
            if (!row.local) return [];
            const result=await host.materials(row.key,selectedVersion);
            if (result.doc.id!==row.doc.id) throw Error('文献已更新');
            return result.items;
          });
          return;
        }
        actions.select(b.dataset.source);
        return;
      }
      if (b.hasAttribute('data-merge-current')) return actions.merge(opened.key,version);
      if (b.hasAttribute('data-refresh')) {
        void query(true);
        return;
      }
      if (b.hasAttribute('data-back')) {
        ++epoch;
        opened = null;
        if (actions.panelsOnly) actions.add([], [], []);
        draw();
      }
      if (b.hasAttribute('data-paper')) expand(rows[Number(b.dataset.paper)]);
      if (b.hasAttribute('data-page')) {
        page += Number(b.dataset.page);
        void query();
      }
    });
    return {
      mount(el) {
        if (pane.parentNode !== el) el.replaceChildren(pane);
        if (!started) {
          started = true;
          void query();
        }
      },
      focus() {
        input.focus();
        input.select();
      },
      restore() {
        const docs = new Map(), sources = [];
        for (const { s, doc } of cached.values()) {
          docs.set(doc.id,doc);
          sources.push(s);
        }
        actions.add(sources, [...docs.values()]);
      }
    };
  }
  root.BrevessPaperLibrary = { create, compareFigureLabels };
})(globalThis);
