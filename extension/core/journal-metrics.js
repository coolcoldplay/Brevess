/* Journal-level indicators. Only fixed, public catalogues are downloaded.
   Neither the publication year nor the papers in a view are network inputs. */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.BrevessJournalIndex = api;
})(globalThis, function () {
  'use strict';
  const DAY = 86400000;
  const NLM = 'https://ftp.ncbi.nlm.nih.gov/pubmed/J_Entrez.gz';
  const mirrors = [
    'https://raw.githubusercontent.com/hitfyd/ShowJCR/master/',
    'https://cdn.jsdelivr.net/gh/hitfyd/ShowJCR@master/'
  ];
  function nameKey(value) {
    return String(value || '').normalize('NFKD').toLowerCase().replace(/\p{M}/gu, '')
      .replace(/^\s*the\s+/u, '').replace(/&/g, ' and ').replace(/[’'.]/gu, '')
      .replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  }
  function issn(value) {
    const id = String(value || '').replace(/[-\s]/g, '').toUpperCase();
    if (!/^\d{7}[\dX]$/.test(id)) return '';
    const sum = [...id].reduce((s, digit, i) => s + (digit === 'X' ? 10 : Number(digit)) * (8 - i), 0);
    return sum % 11 === 0 ? id : '';
  }
  // The source is one journal per line. Quoted commas and escaped quotes occur
  // in both titles and category labels. Reject changed layouts or partial rows.
  function csvRow(line) {
    const fields = [];
    const field = /(?:"((?:[^"]|"")*)"|([^",]*))(?:,|$)/y;
    while (field.lastIndex < line.length) {
      const part = field.exec(line);
      if (!part) throw Error('JOURNAL_CSV');
      fields.push((part[1]?.replace(/""/g, '"') ?? part[2]).trim());
    }
    if (line.endsWith(',')) fields.push('');
    return fields;
  }
  function unique(map, key, value) {
    if (!key) return;
    if (!map.has(key)) map.set(key, value);
    else if (map.get(key) !== value) map.set(key, null);
  }
  function parseJcr(text, year) {
    const lines = text.trim().split(/\r?\n/);
    const header = csvRow(lines.shift());
    if (header.slice(0, 5).join(',') !== 'Journal,ISSN,EISSN,Web of Science,IF(' + year + ')' ||
        header.length < 8 || header.length > 65 || (header.length - 5) % 3) throw Error('JOURNAL_HEADER');
    for (let i = 5, n = 1; i < header.length; i += 3, n++) {
      if (header[i] !== 'Category_' + n || header[i + 1] !== 'IF Quartile(' + year + ')_' + n ||
          header[i + 2] !== 'IF Rank(' + year + ')_' + n) throw Error('JOURNAL_CATEGORY');
    }
    const names = new Map(), ids = new Map();
    for (const line of lines) {
      if (!line.trim()) continue;
      if (line.length > 4096) throw Error('JOURNAL_ROW');
      const row = csvRow(line);
      const [name, print, electronic, collection, value] = row;
      if (row.length !== header.length || !name || name.length > 400 ||
          !/^(?:N\/A|<0\.1|\d{1,4}(?:\.\d{1,3})?)$/.test(value)) throw Error('JOURNAL_ROW');
      const categories = [];
      for (let i = 5; i < row.length; i += 3) {
        const [label, quartile, rank] = row.slice(i, i + 3);
        if (!label && !quartile && !rank) continue;
        if (!label || !/^(?:Q[1-4]|N\/A)$/.test(quartile) || !/^(?:\d+\/\d+|N\/A)$/.test(rank)) {
          throw Error('JOURNAL_RANK');
        }
        categories.push({ label, quartile:quartile === 'N/A' ? '' : quartile, rank:rank === 'N/A' ? '' : rank });
      }
      const best = categories.map(c => c.quartile).filter(Boolean).sort()[0] || '';
      const metric = { name, print:issn(print), electronic:issn(electronic), collection:collection.slice(0,80),
        impact:value === 'N/A' ? '' : /^\d+$/.test(value) ? value + '.0' : value, best, categories };
      unique(names, nameKey(name), metric);
      unique(ids, issn(print), metric);
      unique(ids, issn(electronic), metric);
    }
    return { year, names, ids, count:lines.length };
  }
  function parseNlm(text, directory) {
    const aliases = new Map();
    for (const block of text.split(/^-{8,}\r?$/m)) {
      const ids = [...block.matchAll(/^ISSN \((?:Print|Online)\): (.*)$/gm)]
        .map(m => issn(m[1])).filter(Boolean).join(',');
      if (!ids) continue;
      if (directory) {
        const record = {
          name:block.match(/^JournalTitle: (.+)$/m)?.[1]?.trim().slice(0,400),
          abbreviation:block.match(/^MedAbbr: (.+)$/m)?.[1]?.trim().slice(0,200),
          print:issn(block.match(/^ISSN \(Print\): (.*)$/m)?.[1]),
          electronic:issn(block.match(/^ISSN \(Online\): (.*)$/m)?.[1])
        };
        if (record.name) for (const id of ids.split(',')) unique(directory,id,record);
      }
      for (const match of block.matchAll(/^(?:JournalTitle|MedAbbr|IsoAbbr): (.+)$/gm)) {
        const key = nameKey(match[1]), prior = aliases.get(key);
        // A legacy title may share an abbreviation with the current journal.
        // Only IDs present in this JCR edition participate in disambiguation.
        if (key && prior !== ids) aliases.set(key, prior ? prior + ',' + ids : ids);
      }
    }
    return aliases;
  }
  function lookup(index, { journal, issns }) {
    if (!index?.names) return null;
    const key = nameKey(journal);
    const explicit = (issns || []).map(issn).filter(Boolean);
    const alias = index.aliases?.get(key);
    const ids = explicit.length ? explicit : alias?.split(',') || [];
    const matches = new Set(ids.filter(id => index.ids.has(id)).map(id => index.ids.get(id)));
    if (matches.size > 1 || matches.has(null)) return null;
    const [identified] = matches;
    const named = index.names.get(key);
    if (identified && named && named !== identified) return null;
    if (explicit.length) return identified || null;
    if (named === null) return null;
    return identified || named || null;
  }

  function profile(index,item) {
    const metric = lookup(index,item);
    const ids = (item.issns || []).map(issn).filter(Boolean);
    if (!ids.length && metric) ids.push(...[metric.print,metric.electronic].filter(Boolean));
    if (!ids.length) ids.push(...(index?.aliases?.get(nameKey(item.journal))?.split(',') || []));
    const candidates = new Set(ids.filter(id=>index?.nlm?.has(id)).map(id=>index.nlm.get(id)));
    const nlm = candidates.size === 1 ? [...candidates][0] : null;
    const print = nlm ? nlm.print : metric?.print === metric?.electronic ? '' : metric?.print;
    const electronic = nlm ? nlm.electronic : metric?.electronic;
    // Keep unresolved IDs private to the worker. Do not assign print/online
    // labels to an untyped source ISSN or choose between ambiguous aliases.
    return { name:nlm?.name || metric?.name, abbreviation:nlm?.abbreviation,
      print,electronic,collection:metric?.collection, fromNlm:!!nlm,
      ids:ids.length && (metric || nlm || item.issns?.length) ? [...new Set([...ids,print,electronic].filter(Boolean))] : [] };
  }

  async function readText(stream, limit) {
    const reader = stream.getReader(), decoder = new TextDecoder('utf-8', { fatal:true });
    let size = 0, text = '';
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) return text + decoder.decode();
        size += value.byteLength;
        if (size > limit) throw Error('JOURNAL_SIZE');
        text += decoder.decode(value, { stream:true });
      }
    } finally { await reader.cancel().catch(() => {}); }
  }
  async function download(url) {
    const response = await fetch(url, { credentials:'omit', referrerPolicy:'no-referrer', redirect:'error',
      cache:'no-cache', signal:AbortSignal.timeout(12000) });
    if (!response.ok || !response.body) throw Error('JOURNAL_HTTP');
    if (url === NLM) return readText(response.body.pipeThrough(new DecompressionStream('gzip')), 24000000);
    return readText(response.body, 8000000);
  }
  async function fetchJcr(load, now, previous) {
    const today = new Date(now);
    // A June release carries the preceding year's JIF. Allow for late editions
    // without downgrading the most recent verified table on this device.
    const candidate = Math.max(2025, today.getUTCFullYear() - (today.getUTCMonth() < 5 ? 2 : 1), previous?.year || 0);
    const years = new Set([candidate, previous?.year || Math.max(2025, candidate - 1)]);
    for (const year of years) {
      const path = encodeURI('中科院分区表及JCR原始数据文件/JCR' + year + '-UTF8.csv');
      for (const base of mirrors) {
        try {
          const index = parseJcr(await load(base + path), year);
          if (index.names.size < 20000 || index.ids.size < 25000 ||
              (year === 2025 && index.count < 22643) ||
              index.names.size < (previous?.names.size || 0) * 0.95) throw Error('JOURNAL_INCOMPLETE');
          return index;
        } catch { /* A missing edition, bad file or blocked mirror must not replace the cache. */ }
      }
    }
    return null;
  }
  // Keep the shared index outside user preferences, paper exports and backups.
  async function cache(value, key = 'current') {
    const db = await new Promise((resolve, reject) => {
      const request = indexedDB.open('brevess-journal-metrics-v1', 1);
      request.onupgradeneeded = () => request.result.createObjectStore('catalog');
      request.onerror = () => reject(request.error);
      request.onsuccess = () => resolve(request.result);
    });
    try {
      return await new Promise((resolve, reject) => {
        const tx = db.transaction('catalog', value ? 'readwrite' : 'readonly');
        const store = tx.objectStore('catalog');
        const request = value ? store.put(value,key) : store.get(key);
        tx.oncomplete = () => resolve(request.result);
        tx.onabort = () => reject(tx.error);
      });
    } finally { db.close(); }
  }
  function createService({ store = cache, load = download, now = Date.now } = {}) {
    let opened, updating, retryAt = 0;
    async function update(previous, force, profiles) {
      const at = now();
      const needsNlm = force || !previous?.aliases || (profiles && !previous?.nlm) || at - previous.nlmAt > 30 * DAY;
      const nlm = new Map();
      const [jcr, aliases] = await Promise.all([
        fetchJcr(load, at, previous),
        needsNlm ? load(NLM).then(text=>parseNlm(text,nlm)).catch(() => null) : null
      ]);
      const newAliases = aliases?.size >= 30000 && nlm.size >= 30000;
      retryAt = jcr ? 0 : at + 15 * 60000;
      if (!jcr && !newAliases) return previous;
      // Keep NLM available even if both JCR mirrors fail. Upgrade RC72's old
      // abbreviation-only cache without discarding the last usable edition.
      const next = { ...(jcr || previous), updatedAt:jcr ? at : previous?.updatedAt,
        aliases:newAliases ? aliases : previous?.aliases, nlm:newAliases ? nlm : previous?.nlm,
        nlmAt:newAliases ? at : previous?.nlmAt, schema:newAliases || previous?.nlm ? 2 : profiles ? 1 : 0 };
      try { await store(next); } catch { next.volatile = true; }
      opened = Promise.resolve(next);
      return next;
    }
    return async function query(items, mode = 'read', offline = false, profiles = false) {
      let index = await (opened ||= store().catch(() => null));
      const due = () => !offline && now() >= retryAt &&
        (!index?.year || (profiles && !index.schema) || now() - index.updatedAt >= (index.aliases ? DAY : 3600000));
      const shouldUpdate = !offline && (mode === 'force' || (mode === 'update' && due()));
      if (shouldUpdate) index = await (updating ||= update(index, mode === 'force',profiles).finally(() => { updating = null; }));
      return {
        year:index?.year, updatedAt:index?.updatedAt, count:index?.count, aliases:Boolean(index?.aliases),
        volatile:Boolean(index?.volatile), due:due(), offline, failed:retryAt > now(),
        ...(profiles ? {nlmAt:index?.nlmAt, profiles:items.map(item=>profile(index,item))} : {}),
        rows:items.map(item => lookup(index, item))
      };
    };
  }
  return { parseJcr, parseNlm, nameKey, issn, lookup, fetchJcr, createService, download, readText, cache, csvRow, unique, profile };
});
