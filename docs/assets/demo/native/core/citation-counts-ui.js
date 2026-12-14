/* The same article lookup drives badges, the optional column and whole-list sorting. */
(() => {
  'use strict';
  const api = globalThis.BrevessCitations;
  if (!api || !globalThis.chrome?.runtime?.sendMessage) return;
  const search = location.pathname === '/popup.html';
  const key = search ? 'brevessCitationsSearch' : 'brevessCitationsLibrary';
  const master = 'brevessJournalMetricsEnabled';
  const text = (zh,en) => globalThis.SciLLM?.getInterfaceLanguage?.() === 'en' ? en : zh;
  const inputs = new WeakMap(), pending = new Set();
  let epoch = 0, enabled = true;
  function itemFor(paper) {
    if (!paper || paper.conflicts?.length || ['research-session','web'].includes(paper.contentType)) return {};
    const records = [paper,...(paper.sourceRecords || [])];
    const native = api.valid(paper.citationCount) ?
      {count:paper.citationCount,provider:paper.citationSource || text('检索页面','Search page')} :
      records.map(r => r.citation).filter(r => api.valid(r?.count) && r.at <= Date.now())
        .sort((a,b) => b.at-a.at)[0];
    if (native && (!native.at || Date.now()-native.at < api.day)) return {native};
    const id = api.keyFor(paper);
    if (!id) return {native};
    const origins = new Set();
    for (const r of records.concat(records.flatMap(r => r.sourceDocuments || []))) {
      for (const value of [r.origin,r.url,r.sourceUrl,r.canonicalUrl,r.publisherUrl]) {
        if (!value) continue;
        try {
          const u = new URL(value);
          if (u.protocol === 'file:') origins.add('file://');
          if (/^https?:$/.test(u.protocol)) origins.add(u.origin);
        } catch {}
      }
      if (r.source === 'pubmed') origins.add('https://pubmed.ncbi.nlm.nih.gov');
    }
    return {native, request:{key:id,origins:[...origins].sort()}};
  }
  function resolve(info, row) {
    const local = info.native;
    if (api.valid(row?.count) && (!local || row.at >= local.at)) return {...row,provider:'Europe PMC'};
    if (local) return {...local,stale:!!local.at && Date.now()-local.at >= api.day};
    return row || {};
  }
  async function lookup(items, paint, active = () => true) {
    const result = new Array(items.length), groups = new Map();
    function write(i,row) {
      result[i] = resolve(items[i],row);
      paint?.(i,result[i]);
    }
    items.forEach(({request},i) => {
      if (!request) return write(i);
      const hash = JSON.stringify(request);
      if (!groups.has(hash)) groups.set(hash,{request,indices:[]});
      groups.get(hash).indices.push(i);
    });
    const list = [...groups.values()];
    for (let i=0; i<list.length; i+=api.limit) {
      const page = list.slice(i,i+api.limit);
      for (const mode of ['read','update']) {
        if (!active()) return result;
        const data = await chrome.runtime.sendMessage({type:'BREVESS_CITATIONS',mode,items:page.map(g=>g.request)});
        if (!active()) return result;
        if (data?.disabled) return result;
        if (data?.rows?.length !== page.length) throw Error('CITATIONS_UNAVAILABLE');
        page.forEach(({indices},n) => {
          const row = data.rows[n];
          for (const index of indices) {
            if (data.due && !row.at && !row.offline && !items[index].native) continue;
            write(index,row);
          }
        });
        if (!data.due) break;
      }
    }
    return result;
  }
  function paint(el,row) {
    if (!el.isConnected) return;
    const count = api.valid(row?.count) ? String(row.count) : '—';
    const label = text('被引 ','Cited by ') + count;
    el.textContent = el.dataset.column ? count : label;
    el.classList.toggle('is-missing',count === '—');
    const note = row?.provider || (row?.offline ? text('无缓存，联网补查已关闭或受限。可查看「指标筛选」。','No cache. Online lookup is off or restricted. See Metric filters.') :
      row?.failed ? text('查询暂时失败，稍后重试','Lookup failed. Try again later.') :
      row?.at ? text('Europe PMC 未返回唯一的被引次数','No unique count in Europe PMC') :
      text('缺少可靠的论文标识或引用数据','No reliable article identifier or citation count'));
    el.title = [label,note,row?.at ? new Date(row.at).toLocaleString() : '',
      row?.stale ? text('上次记录','Last known count') : ''].filter(Boolean).join(' · ');
    el.setAttribute('aria-label',el.title);
  }
  async function flush() {
    const version = epoch, elements = [...pending].filter(el=>el.isConnected);
    pending.clear();
    if (!enabled || !elements.length) return;
    const active = () => epoch === version && elements.some(el=>el.isConnected);
    try { await lookup(elements.map(el=>inputs.get(el)),(i,row)=>paint(elements[i],row),active); }
    catch {
      if (active()) for (const el of elements) if (el.textContent.includes('…')) paint(el,{failed:true});
    }
  }
  function queue(el) {
    el.hidden = !enabled;
    if (!enabled) return;
    if (!pending.size) queueMicrotask(flush);
    pending.add(el);
  }
  function refresh() {
    epoch++;
    document.querySelectorAll('.bv-citation-count').forEach(queue);
  }
  function attach(host,paper,column = false) {
    if (!host || !paper || ['web','research-session'].includes(paper.contentType)) return;
    const el = document.createElement('span');
    el.className = 'bv-citation-count';
    if (column) el.dataset.column = 'citationCount';
    el.dataset.i18nIgnore = '';
    el.setAttribute('translate','no');
    el.textContent = column ? '…' : text('被引 …','Cited by …');
    inputs.set(el,itemFor(paper));
    host.append(el);
    queue(el);
  }
  function bindToggle(input,preference = key) {
    const checked = v => preference === 'brevessCitationsSearch' ? v !== false : v === true;
    let changed = false;
    chrome.storage.local.get(preference).then(s => { if (!changed) input.checked = checked(s[preference]); }).catch(()=>{});
    input.onchange = async () => {
      try { await chrome.storage.local.set({[preference]:input.checked}); }
      catch { input.checked = !input.checked; }
    };
    chrome.storage.onChanged.addListener((changes,area) => {
      if (area === 'local' && changes[preference]) {
        changed = true;
        input.checked = checked(changes[preference].newValue);
      }
    });
  }
  for (const id of ['brevessCitationsSearch','brevessCitationsLibrary']) {
    const el = document.getElementById(id);
    if (el) bindToggle(el,id);
  }
  chrome.storage.local.get(master).then(s => {
    if (!epoch && s[master] === false) { enabled = false; refresh(); }
  }).catch(()=>{});
  chrome.storage.onChanged.addListener((changes,area) => {
    if (area !== 'local') return;
    if (changes[master]) enabled = changes[master].newValue !== false;
    if (changes[master] || changes[key] || changes.brevessOutboundPolicyV1) refresh();
  });
  window.addEventListener('online',refresh);
  document.addEventListener('visibilitychange',()=>{ if (!document.hidden) refresh(); });
  setInterval(()=>{ if (!document.hidden) refresh(); },3600000);
  Object.assign(api,{attach,bindToggle,key,measure:(papers,active) => lookup(papers.map(itemFor),null,active)});
})();
