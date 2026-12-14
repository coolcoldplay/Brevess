/* Shared by the search outline, library and radar. No metrics are written to a paper. */
(() => {
  'use strict';
  if (!globalThis.chrome?.runtime?.sendMessage) return;
  const enabledKey = 'brevessJournalMetricsEnabled';
  const input = new WeakMap();
  const message = (mode, items = [], flags = {}) => chrome.runtime.sendMessage({ type:'BREVESS_JOURNAL_METRICS', mode, items, ...flags });
  const text = (zh, en) => globalThis.SciLLM?.getInterfaceLanguage?.() === 'en' ? en : zh;
  const source = 'ShowJCR · NLM';
  const date = at => new Date(at).toLocaleDateString(globalThis.SciLLM?.getInterfaceLanguage?.() === 'en' ? 'en' : 'zh-CN');
  const part = (name, value) => {
    const el = document.createElement('span');
    el.className = 'bv-journal-' + name;
    el.textContent = value;
    return el;
  };
  const status = result => {
    if (result?.disabled) return text('已关闭期刊指标', 'Journal metrics are off');
    if (result?.offline) return text('外发策略已禁止联网更新', 'Updates blocked by your privacy settings');
    if (!result || result.failed || result.denied) return text('更新失败，可在阅读与高亮设置中重试', 'Update failed. Retry in Reading & highlights.');
    if (result.volatile) return text('缓存写入失败，本次数据仅临时可用', 'Could not save the cache. Data is temporary.');
    if (result.year && !result.aliases) return text('期刊简称表暂不可用', 'Journal abbreviations are unavailable');
    return '';
  };
  const columns = {
    journalName:'刊名全称',journalAbbr:'NLM 刊名缩写',printIssn:'印刷 ISSN',electronicIssn:'电子 ISSN',
    wosIndex:'WoS 索引',jcrYear:'JCR 年度',jcrRanks:'JCR 学科与排名',
    doajStatus:'DOAJ 收录',doajPublisher:'出版商',doajCountry:'出版商国家或地区',
    doajApc:'文章处理费（APC）',doajLicense:'开放许可',doajWeeks:'投稿至发表（周）'
  };
  globalThis.SciLLM?.registerInterfaceTranslations?.({
    '引用数':'Citations','JCR 分区':'JCR quartile','影响因子':'Impact factor',
    '刊名全称':'Full journal title','NLM 刊名缩写':'NLM abbreviation','印刷 ISSN':'Print ISSN','电子 ISSN':'Electronic ISSN',
    'WoS 索引':'WoS index','JCR 年度':'JCR year','JCR 学科与排名':'JCR categories and ranks',
    'DOAJ 收录':'Listed in DOAJ','出版商':'Publisher','出版商国家或地区':'Publisher country or region',
    '文章处理费（APC）':'Article processing charge (APC)','开放许可':'Open license','投稿至发表（周）':'Submission to publication (weeks)',
    '引用数与期刊指标':'Citations and journal metrics','期刊名称与刊号':'Journal names and identifiers',
    '开放获取期刊 · DOAJ':'Open access journals · DOAJ',
    '按需下载公开目录，仅覆盖匹配的 DOAJ 期刊。费用请以期刊官网为准。':'Downloads the public directory on demand. Covers matched DOAJ journals. Check fees with the publisher.'
  });
  const serial = id => id ? id.slice(0,4) + '-' + id.slice(4) : '';
  function paintColumn(el,key,row,profile,result) {
    const oa = key.startsWith('doaj'), info = profile?.doaj, jcr = result?.year && row;
    const nlm = profile?.fromNlm && ['journalName','journalAbbr','printIssn','electronicIssn'].includes(key);
    const label = oa ? 'DOAJ' : nlm || key === 'journalAbbr' ? 'NLM' : 'ShowJCR';
    const values = {
      journalName:profile?.name, journalAbbr:profile?.abbreviation,
      printIssn:serial(profile?.print), electronicIssn:serial(profile?.electronic),
      wosIndex:profile?.collection, jcrYear:jcr && result.year,
      jcrRanks:row?.categories.map(c=>[c.label,c.quartile,c.rank].filter(Boolean).join(' · ')).join('\n'),
      doajStatus:info && text('已收录','Listed'),doajPublisher:info?.publisher,doajCountry:info?.country,
      doajApc:info?.apc === false ? text('不收 APC','No APC') : info?.apc === true ? text('收取 APC','APC charged') : info?.apc,
      doajLicense:info?.license,doajWeeks:info?.weeks
    };
    const value = values[key], updated = oa ? result?.doajAt : nlm ? result?.nlmAt : result?.updatedAt;
    const extra = {
      doajApc:text('按期刊申报的币种和金额列出，实际费用以出版商为准，可能另有其他收费。','Journal-reported APC. Verify current fees and any additional charges with the publisher.'),
      doajWeeks:text('期刊申报的投稿至发表平均周数。','Journal-reported average weeks from submission to publication.')
    };
    const empty = oa ? text('DOAJ 暂无匹配数据，不能据此判断开放获取或收费情况。','No matching DOAJ data. OA and fees are unknown.') :
      text('暂无可靠数据','No reliable data');
    const loading = !value && result?.due && !updated;
    el.classList.add('bv-journal-field');
    el.textContent = value || (loading ? '…' : '—');
    el.title = [label,updated ? text('获取于 ','Retrieved ') + date(updated) : '',
      oa && info?.updated ? text('目录条目更新于 ','Record updated ') + info.updated : '',
      value || (loading ? text('更新中','Updating') : empty),
      extra[key],oa && result?.doajFailed ? text('DOAJ 更新失败','DOAJ update failed') : '',
      result?.offline ? status(result) : ''].filter(Boolean).join('\n');
  }
  function paint(el, row, result, profile) {
    const expanded = el.querySelector('details')?.open;
    el.replaceChildren();
    el.removeAttribute('title');
    el.removeAttribute('aria-label');
    delete el.dataset.quartile;
    if (result?.disabled) return;
    const info = status(result);
    const detail = el.classList.contains('bv-journal-detail');
    const column = el.dataset.column;
    if (Object.hasOwn(columns,column)) return paintColumn(el,column,row,profile,result);
    const label = result?.year ? 'JCR ' + result.year : '';
    const lines = row?.categories.map(c => [c.label, c.quartile || '—', c.rank].filter(Boolean).join(' · ')) || [];
    const note = row ? [row.name, label + '  ·  IF ' + (row.impact || '—') +
      (row.best ? text('  ·  最高分区 ', '  ·  Best quartile ') + row.best : ''), ...lines,
      source + text('  ·  更新于 ', '  ·  Updated ') + date(result.updatedAt), info].filter(Boolean).join('\n')
      : [label, info || text('未能唯一匹配该期刊', 'No unique journal match')].filter(Boolean).join(' · ');
    if (result?.due && !result.year) {
      el.append(part('impact', column ? '…' : 'IF …'));
      el.title = text('正在下载期刊表…', 'Downloading journal tables…');
      return;
    }
    if (column !== 'impactFactor' && row?.best) {
      el.dataset.quartile = row.best;
      el.append(part('quarter', row.best));
    } else if (column === 'jcrQuartile') {
      el.append(part('quarter', '—'));
    }
    if (column !== 'jcrQuartile') {
      el.append(part('impact', (column ? '' : 'IF ') + (row?.impact || '—')));
      if (!row?.impact) el.lastElementChild.classList.add('is-missing');
    }
    if (!column && (detail || result?.failed || result?.offline)) {
      if (label) el.append(part('year', label));
    }
    if (detail && lines.length) {
      const more = document.createElement('details');
      more.open = Boolean(expanded);
      const summary = document.createElement('summary');
      summary.textContent = text('学科分区', 'Categories');
      more.append(summary);
      for (const line of lines) more.append(part('category', line));
      more.append(part('category', source + ' · ' + date(result.updatedAt)));
      el.append(more);
    }
    el.title = note;
    if (!detail) {
      el.setAttribute('role', 'img');
      el.setAttribute('aria-label', note);
    }
  }

  // Batch one render, deduplicate identical venues, and only paint the actual
  // elements that requested the data. A late response cannot jump to a new row.
  let queued = false, epoch = 0;
  const pending = new Set();
  async function flush() {
    queued = false;
    const batch = new Map();
    for (const el of pending) {
      const item = input.get(el);
      if (!el.isConnected || !item) continue;
      const key = JSON.stringify(item);
      if (!batch.has(key)) batch.set(key, { item, elements:[] });
      batch.get(key).elements.push(el);
    }
    pending.clear();
    const version = epoch, entries = [...batch.values()];
    for (let i = 0; i < entries.length; i += 500) {
      const page = entries.slice(i, i + 500);
      const keys = page.flatMap(entry=>entry.elements.map(el=>el.dataset.column || ''));
      const flags = {profiles:keys.some(key=>Object.hasOwn(columns,key)),doaj:keys.some(key=>key.startsWith('doaj'))};
      for (const mode of ['read', 'update']) {
        if (version !== epoch) return;
        const result = await message(mode, page.map(x => x.item),flags).catch(() => null);
        if (version !== epoch) return;
        page.forEach(({ elements }, n) => {
          for (const el of elements) if (el.isConnected) paint(el, result?.rows?.[n], result, result?.profiles?.[n]);
        });
        if (!result?.due) break;
      }
    }
  }
  function queue(el) {
    pending.add(el);
    if (!queued) { queued = true; queueMicrotask(flush); }
  }
  function refresh() {
    epoch++;
    document.querySelectorAll('.bv-journal-metrics').forEach(queue);
  }
  function itemFor(paper) {
    if (!paper || paper.preprint || paper.contentType === 'research-session' || paper.contentType === 'web') return;
    const journal = String(paper.journal || '').trim().slice(0, 500);
    if (/^(?:arxiv|biorxiv|medrxiv|research square|ssrn|europe pmc|preprints?)(?:\b|$)/i.test(journal)) return;
    const sources = (Array.isArray(paper.sourceRecords) ? paper.sourceRecords : [])
      .filter(r => r && String(r.journal ?? r.fields?.journal ?? '').trim() === journal);
    if (sources.length && sources.every(r => r.preprint)) return;
    const issns = [...new Set([paper, ...sources].flatMap(r => [r.issn, r.eissn, ...(Array.isArray(r.issns) ? r.issns : [])])
      .filter(id => typeof id === 'string' && /^\d{4}-?\d{3}[\dx]$/i.test(id)))].slice(0, 8);
    if (journal || issns.length) return { journal, issns };
  }
  function attach(host, paper, detail = false, column = '') {
    const item = host && itemFor(paper);
    if (!item) {
      if (host && column) host.textContent = '—';
      return;
    }
    const el = part('metrics', '');
    if (column) el.dataset.column = column;
    if (detail) el.classList.add('bv-journal-detail');
    el.dataset.i18nIgnore = '';
    el.setAttribute('translate', 'no');
    input.set(el, item);
    host.append(el);
    queue(el);
  }
  // A whole catalogue can span many pages. Resolve each distinct venue once,
  // including those not yet rendered. Never mix editions in a single ordering.
  async function measure(rows, paperOf = row => row) {
    const requests = new Map();
    const keys = rows.map(row => {
      const item = itemFor(paperOf(row));
      if (!item) return null;
      const key = JSON.stringify(item);
      requests.set(key, item);
      return key;
    });
    const entries = [...requests], found = new Map();
    let updatedAt;
    for (let i = 0; i < entries.length; i += 500) {
      const page = entries.slice(i, i + 500), items = page.map(([,item]) => item);
      let result = await message('read', items);
      if (!result?.year && result?.due) result = await message('update', items);
      if (!result?.year || result.rows?.length !== page.length ||
          (updatedAt && result.updatedAt !== updatedAt)) throw Error('JOURNAL_DATA_UNAVAILABLE');
      updatedAt = result.updatedAt;
      page.forEach(([key], n) => found.set(key, result.rows[n]));
    }
    return keys.map(key => found.get(key) || null);
  }
  globalThis.BrevessJournalMetrics = { attach, measure, columns };
  const toggle = document.getElementById('journalMetricsEnabled');
  const button = document.getElementById('updateJournalMetrics');
  const feedback = document.getElementById('journalMetricsStatus');
  async function showSettings(force = false) {
    if (!toggle) return;
    button.disabled = true;
    if (force) feedback.textContent = text('正在更新期刊数据…', 'Updating journal data…');
    const result = await message(force ? 'force' : 'read').catch(() => null);
    if (result) toggle.checked = !result.disabled;
    feedback.className = 'status show ' + (status(result) && !result?.disabled ? 'error' : 'info');
    button.disabled = !toggle.checked || Boolean(result?.offline);
    const label = result?.year ? 'JCR ' + result.year + ' · ' + result.count.toLocaleString() +
      text(' 种期刊 · 更新于 ', ' journals · Updated ') + date(result.updatedAt) : '';
    feedback.textContent = [label, status(result)].filter(Boolean).join(' · ') ||
      text('首次显示期刊时自动下载，也可以现在更新。', 'Downloads on first use. You can also update now.');
  }
  if (toggle) {
    globalThis.SciLLM?.registerInterfaceTranslations?.({
      '期刊指标':'Journal metrics', '显示影响因子、JCR 分区和引用数':'Show impact factors, JCR quartiles and citation counts',
      '在检索大纲联网补查引用数':'Look up citations in search outlines',
      '在文献总库和文献雷达联网补查引用数':'Look up citations in the library and radar',
      '按需向 Europe PMC 提交 PMID、PMCID 或 DOI，缓存 24 小时。按引用数排序或筛选时会查询全部候选文章。关闭后仅使用已有数据。':'Lookups send only PMID, PMCID or DOI to Europe PMC and are cached for 24 hours. Filtering or sorting checks all candidates. When off, only existing data is used.',
      '总库选择 DOAJ 信息列时按需下载公开目录，每周检查更新。':'Selecting DOAJ columns in the library downloads the public directory, checked weekly.',
      '立即更新期刊数据':'Update journal data',
      '在检索大纲、文献总库和文献雷达中显示最新年度指标。多学科期刊显示最高分区，悬停查看各学科排名。':'Show the latest annual metrics in search outlines, the library and radar. Hover over the best quartile to see all category ranks.',
      '按需从 ShowJCR 和 NLM 下载公开期刊表，使用时通常每 24 小时检查一次更新。刊名在本机匹配，关闭后停止显示和自动更新。':'Public tables from ShowJCR and NLM are typically checked every 24 hours while in use. Matching stays local. Turning this off hides metrics and stops automatic updates.'
    });
    toggle.onchange = async () => {
      try { await chrome.storage.local.set({ [enabledKey]:toggle.checked }); }
      catch { toggle.checked = !toggle.checked; feedback.textContent = text('设置保存失败', 'Could not save settings'); }
    };
    button.onclick = () => showSettings(true);
    void showSettings();
  }
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local' || !(changes[enabledKey] || changes.brevessJournalMetricsUpdatedAt || changes.brevessOutboundPolicyV1)) return;
    refresh();
    void showSettings();
  });
  if (!toggle) {
    window.addEventListener('online', refresh);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });
    setInterval(() => { if (!document.hidden) refresh(); }, 3600000);
  }
})();
