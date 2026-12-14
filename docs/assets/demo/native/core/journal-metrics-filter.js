/* View-only journal filters. Keep sorting local and preserve source order on ties. */
(function(root, factory) {
  const api = factory(root.BrevessJournalMetrics);
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root.BrevessJournalMetrics) Object.assign(root.BrevessJournalMetrics, api);
})(globalThis, function(metrics) {
  'use strict';
  const orders = [
    ['if-desc','影响因子从高到低','Impact factor, high to low'],
    ['if-asc','影响因子从低到高','Impact factor, low to high'],
    ['q-asc','分区 Q1 → Q4','Quartile Q1 → Q4'],
    ['q-desc','分区 Q4 → Q1','Quartile Q4 → Q1'],
    ['cites-desc','引用数从高到低','Citations, high to low'],
    ['cites-asc','引用数从低到高','Citations, low to high']
  ];
  const isOrder = value => orders.some(([key]) => value === key);
  const text = (zh, en) => globalThis.SciLLM?.getInterfaceLanguage?.() === 'en' ? en : zh;
  function refine(items, values, {sort, quartiles = [], min = null, max = null, missing = false,
      minCites = null, maxCites = null, noCites = false}) {
    const sortByIF = sort?.startsWith('if-'), direction = sort?.endsWith('-desc') ? -1 : 1;
    const ranked = [];
    items.forEach((item, i) => {
      const row = values[i], best = row?.best || '', impact = row?.impact || '';
      const cites = Number.isSafeInteger(row?.citationCount) && row.citationCount >= 0 ? row.citationCount : null;
      if (noCites ? cites !== null :
          (minCites !== null && (cites === null || cites < minCites)) ||
          (maxCites !== null && (cites === null || cites > maxCites))) return;
      if (quartiles.length && !quartiles.includes(best || 'none')) return;
      if (missing && impact) return;
      const less = impact === '<0.1';
      // A censored value lies between a reported 0.0 and 0.1. Only include
      // it in a range that covers the entire interval. Never infer a precise JIF.
      const num = !impact ? null : less ? null : Number(impact);
      if (!missing && (min !== null || max !== null)) {
        if (!impact || (less ? (min > 0 || (max !== null && max < 0.1)) :
            ((min !== null && num < min) || (max !== null && num > max)))) return;
      }
      const rank = sort?.startsWith('cites-') ? cites : sortByIF ? (less ? Number.MIN_VALUE : num) : (best ? Number(best[1]) : null);
      ranked.push({item,rank});
    });
    if (isOrder(sort)) ranked.sort((a,b) => a.rank === b.rank ? 0 :
      a.rank === null ? 1 : b.rank === null ? -1 : direction * (a.rank - b.rank));
    return ranked.map(r => r.item);
  }
  const make = (tag, name, label = '') => {
    const el = document.createElement(tag);
    el.className = 'bv-journal-' + name;
    el.textContent = label;
    return el;
  };
  function button(name, label) {
    const el = make('button', name, label);
    el.type = 'button';
    el.dataset.actionIcon = 'none';
    return el;
  }
  // The host retains its own sort select, search, scopes and pagination.
  function createFilters({sort, anchor, change}) {
    const options = orders.map(([key,zh,en]) => new Option(text(zh,en),key));
    sort.append(...options);
    const open = button('filter-button','');
    const panel = make('div','filters'), notice = make('div','filter-status');
    panel.id = sort.id + '-filters';
    panel.hidden = true;
    panel.setAttribute('role','group');
    panel.setAttribute('aria-label', text('指标筛选','Metric filters'));
    open.setAttribute('aria-controls',panel.id);
    open.setAttribute('aria-expanded','false');
    notice.setAttribute('role','status');
    sort.after(open);
    anchor.after(panel,notice);
    const group = make('div','filter-group');
    const quartiles = ['Q1','Q2','Q3','Q4','none'].map(value => {
      const el = button('chip',value === 'none' ? text('无分区','Unranked') : value);
      el.value = value;
      el.setAttribute('aria-pressed','false');
      group.append(el);
      return el;
    });
    group.setAttribute('role','group');
    group.setAttribute('aria-label',text('最高 JCR 分区，可多选','Best JCR quartile, multiple selections allowed'));
    const range = make('div','range');
    const cites = text('引用数','Citations');
    function bound(zh,en,isCount = false) {
      const el = make('input',isCount ? 'count-bound' : 'bound');
      el.type = 'number'; el.min = '0'; el.step = isCount ? '1' : 'any'; el.inputMode = isCount ? 'numeric' : 'decimal';
      el.placeholder = text(zh,en); el.setAttribute('aria-label',(isCount ? cites : 'IF') + ' ' + el.placeholder);
      return el;
    }
    const low = bound('最低','Min'), high = bound('最高','Max');
    const absent = button('chip',text('无 IF','No IF'));
    const clear = button('reset',text('重置','Reset'));
    range.append(make('span','if-label','IF'),low,make('span','dash','–'),high,absent);
    const countRange = make('div','count-range');
    const from = bound('最低','Min',true), to = bound('最高','Max',true);
    const unknown = button('chip',text('无数据','Unknown'));
    unknown.title = text('缺少引用数，不包含被引 0 次的论文','Missing counts only. Excludes zero citations.');
    unknown.setAttribute('aria-label',unknown.title);
    countRange.append(make('span','if-label',cites),from,make('span','dash','–'),to,unknown);
    const online = make('label','online'), toggle = document.createElement('input');
    toggle.type = 'checkbox';
    const service = globalThis.BrevessCitations;
    const isSearch = sort.id === 'journal-outline-sort';
    online.append(toggle,make('span','online-text',isSearch ? text('联网补查引用数','Look up citations') :
      text('总库和雷达联网补查引用数','Look up citations for the library and radar')),make('span','online-note',
      text('仅发论文编号至 Europe PMC','Only article IDs go to Europe PMC')));
    service?.bindToggle(toggle);
    panel.append(group,range,countRange,clear,online);
    const pressed = el => el.getAttribute('aria-pressed') === 'true';
    let enabled = true, generation = 0, state, timer;
    function expand(value) {
      panel.hidden = !value;
      open.setAttribute('aria-expanded',String(value));
    }
    function summary() {
      const labels = quartiles.filter(pressed).map(el => el.textContent);
      const parts = [labels.length > 2 ? text('分区 ','Quartiles ') + labels.length : labels.join('/')];
      if (state.missing) parts.push(absent.textContent);
      else if (state.min !== null && state.max !== null) parts.push('IF ' + state.min + '–' + state.max);
      else if (state.min !== null) parts.push('IF ≥ ' + state.min);
      else if (state.max !== null) parts.push('IF ≤ ' + state.max);
      if (state.noCites) parts.push(text('缺引用数','No count'));
      else if (state.minCites !== null && state.maxCites !== null) parts.push(cites + ' ' + state.minCites + '–' + state.maxCites);
      else if (state.minCites !== null) parts.push(cites + ' ≥ ' + state.minCites);
      else if (state.maxCites !== null) parts.push(cites + ' ≤ ' + state.maxCites);
      const title = parts.filter(Boolean).join(' · ');
      open.textContent = title || text('指标筛选','Metric filters');
      open.title = text('按 JCR 最高分区、影响因子和单篇引用数筛选，含边界值','Filter by best JCR quartile, impact factor and article citation count. Includes both endpoints.');
      open.classList.toggle('is-active', Boolean(title));
    }
    function active() {
      return enabled && (isOrder(sort.value) || state.quartiles.length || state.missing || state.min !== null || state.max !== null ||
        state.noCites || state.minCites !== null || state.maxCites !== null);
    }
    function commit(notify = true) {
      clearTimeout(timer);
      const missing = pressed(absent);
      low.disabled = high.disabled = missing;
      const min = missing || !low.value ? null : low.valueAsNumber;
      const max = missing || !high.value ? null : high.valueAsNumber;
      const invalid = !missing && (!low.validity.valid || !high.validity.valid || (min !== null && max !== null && min > max));
      for (const el of [low,high]) el.setAttribute('aria-invalid',String(invalid));
      const noCites = pressed(unknown);
      from.disabled = to.disabled = noCites;
      const minCites = noCites || !from.value ? null : from.valueAsNumber;
      const maxCites = noCites || !to.value ? null : to.valueAsNumber;
      const badCites = !noCites && ([from,to].some(el => !el.validity.valid || (el.value && !Number.isSafeInteger(el.valueAsNumber))) ||
        (minCites !== null && maxCites !== null && minCites > maxCites));
      for (const el of [from,to]) el.setAttribute('aria-invalid',String(badCites));
      notice.classList.toggle('is-error',invalid || badCites);
      notice.textContent = invalid ? text('请输入非负数，最低 IF 不能高于最高 IF。','Use nonnegative values with minimum ≤ maximum.') :
        badCites ? text('引用数须为非负整数，最低值不能高于最高值。','Use whole citation counts with 0 ≤ minimum ≤ maximum.') : '';
      if (invalid || badCites) return;
      const next = {min,max,missing,minCites,maxCites,noCites,quartiles:quartiles.filter(pressed).map(el => el.value)};
      const changed = JSON.stringify(state) !== JSON.stringify(next);
      state = next;
      summary();
      if (notify && changed) change();
    }
    function reset(notify = true) {
      for (const chip of [...quartiles,absent,unknown]) chip.setAttribute('aria-pressed','false');
      low.value = high.value = from.value = to.value = '';
      if (isOrder(sort.value)) sort.selectedIndex = 0;
      commit(false);
      if (notify) change();
    }
    open.onclick = () => expand(panel.hidden);
    clear.onclick = () => reset();
    for (const el of [...quartiles,absent,unknown]) el.onclick = () => {
      el.setAttribute('aria-pressed',String(!pressed(el)));
      commit();
    };
    for (const el of [low,high,from,to]) {
      el.oninput = () => { clearTimeout(timer); timer = setTimeout(commit,200); };
      el.onchange = () => commit();
    }
    panel.onkeydown = event => {
      if (event.key === 'Escape') { expand(false); open.focus(); event.stopPropagation(); }
      if (event.key === 'Enter' && event.target.tagName === 'INPUT') { event.preventDefault(); commit(); }
    };
    reset(false);
    function enable(value) {
      if (enabled === value) return;
      const revert = active();
      enabled = value;
      open.hidden = !value;
      for (const option of options) option.disabled = option.hidden = !value;
      if (!enabled) { reset(false); expand(false); }
      if (revert || sort.id === 'journal-outline-sort') change();
    }
    let toggleVersion = 0;
    const key = 'brevessJournalMetricsEnabled';
    chrome.storage.local.get(key).then(settings => {
      if (!toggleVersion) enable(settings[key] !== false);
    }).catch(() => {});
    chrome.storage.onChanged.addListener((changes,area) => {
      if (area !== 'local') return;
      if (changes[key]) { toggleVersion++; enable(changes[key].newValue !== false); }
      else if (active() && (changes.brevessJournalMetricsUpdatedAt || changes.brevessOutboundPolicyV1 || changes[service?.key])) change();
    });
    async function apply(items, paperOf, strict = false) {
      const stamp = ++generation, filters = {...state,sort:sort.value};
      const valid = () => !panel.querySelector('[aria-invalid=true]');
      if (valid()) { notice.classList.remove('is-error'); notice.textContent = ''; }
      if (!items.length || !active()) return items;
      try {
        const useCounts = filters.sort.startsWith('cites-') || filters.noCites || filters.minCites !== null || filters.maxCites !== null;
        const useJournals = filters.quartiles.length || filters.missing || filters.min !== null || filters.max !== null ||
          (isOrder(filters.sort) && !filters.sort.startsWith('cites-'));
        const papers = paperOf ? items.map(paperOf) : items;
        if (useCounts && valid()) notice.textContent = text('正在读取引用数…','Loading citation counts…');
        const [journals,counts] = await Promise.all([
          useJournals ? metrics.measure(papers) : [],
          useCounts ? service.measure(papers,()=>strict || stamp === generation) : []
        ]);
        if (useCounts && stamp === generation && valid()) {
          notice.textContent = counts.some(row => row?.failed) ? text('引用数更新失败，已保留缓存。','Using cached citation counts after an update failure.') :
            counts.some(row => row?.offline && !row.at && row.count == null) ? text('部分论文暂无数据，可在指标筛选中查看联网设置。','Some counts are unavailable. See Metric filters for online lookup.') : '';
        }
        return refine(items,items.map((_,i)=>({...journals[i],citationCount:counts[i]?.count})),filters);
      } catch {
        const error = text('指标暂不可用，已保留原列表。请稍后重试。','Metrics unavailable. Showing the original list. Retry later.');
        if (stamp === generation) { notice.classList.add('is-error'); notice.textContent = error; }
        if (strict) throw Error(error);
        return items;
      }
    }
    return {apply,reset,active,get enabled(){return enabled;},get ordered(){return enabled && isOrder(sort.value);}};
  }

  let outline;
  function outlineResults(container, rows) {
    if (!outline && !rows.length) return;
    if (!outline) {
      const host = make('div','outline'), bar = make('div','outline-tools'), count = make('span','result-count');
      const sort = make('select','sort');
      sort.id = 'journal-outline-sort';
      sort.setAttribute('aria-label',text('大纲排序','Sort outline'));
      sort.append(new Option(text('网页原顺序','Page order'),'page'));
      count.setAttribute('role','status');
      bar.append(sort,count);
      host.append(bar);
      container.before(host);
      const controls = createFilters({sort,anchor:bar,change:display});
      sort.onchange = display;
      let generation = 0, source = [], tabId;
      async function display() {
        const ticket = ++generation;
        host.hidden = !source.length || !controls.enabled;
        if (!source.length) return;
        const hits = await controls.apply(source);
        if (ticket !== generation) return;
        const visible = new Set(hits), order = new Map(hits.map((row,i) => [row,i]));
        // Reuse the original jump targets and checkbox bindings. Non-result
        // slots and nested outlines stay in their own parent.
        const groups = new Map();
        for (const row of source) {
          if (!row.element.isConnected) continue;
          row.element.hidden = !visible.has(row);
          const parent = row.element.parentNode;
          if (!groups.has(parent)) groups.set(parent,[]);
          groups.get(parent).push(row);
        }
        for (const [parent,group] of groups) {
          const sorted = group.slice().sort((a,b) => (order.get(a) ?? Infinity) - (order.get(b) ?? Infinity));
          const slots = new Set(group.map(row=>row.element));
          const current = [...parent.children].filter(el=>slots.has(el));
          if (current.every((el,i) => el === sorted[i].element)) continue;
          const markers = current.map(el => {
            const marker = document.createComment('journal');
            el.replaceWith(marker);
            return marker;
          });
          markers.forEach((marker,i) => marker.replaceWith(sorted[i].element));
        }
        count.textContent = hits.length !== source.length ? hits.length + ' / ' + source.length : '';
        count.title = text('本页匹配条目 / 已提取条目','Matches on this page / extracted results');
      }
      outline = list => {
        if (list.length && tabId !== list[0].tabId) { tabId = list[0].tabId; controls.reset(false); }
        source = list;
        void display();
      };
    }
    outline(rows);
  }
  return { createFilters, outlineResults, refine, isOrder };
});

