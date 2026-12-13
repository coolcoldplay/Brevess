/* Article-level counts, kept separate from journal metrics and the user's papers. */
(function(root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.BrevessCitations = api;
})(globalThis, function() {
  'use strict';
  const endpoint = 'https://www.ebi.ac.uk/europepmc/webservices/rest/searchPOST';
  const day = 86400000, limit = 50;
  const valid = n => Number.isSafeInteger(n) && n >= 0;
  const doi = value => {
    const id = String(value || '').trim().replace(/^(?:doi:\s*|https?:\/\/(?:dx\.)?doi\.org\/)/i,'').toLowerCase();
    return id.length <= 200 && /^10\.\d{4,9}\/[a-z0-9._;()+:/-]+$/.test(id) && !id.includes('://') ? id : '';
  };
  function identifiers(paper) {
    const keys = new Set();
    const addPmid = id => { if (/^[1-9]\d{0,8}$/.test(id)) keys.add('pmid:' + id); };
    const addPmc = id => { if (/^PMC[1-9]\d{0,9}$/i.test(id)) keys.add('pmc:' + String(id).toUpperCase()); };
    const addDoi = id => { if (doi(id)) keys.add('doi:' + doi(id)); };
    addPmid(paper.pmid);
    if (paper.source === 'pubmed' || paper.source === 'MED') addPmid(paper.id);
    addPmid(/^epmc:MED:(\d+)$/.exec(paper.id)?.[1]);
    addPmc(paper.pmcid);
    addDoi(paper.doi);
    if (paper.url) {
      try {
        const {hostname,pathname,protocol} = new URL(paper.url);
        if (!/^https?:$/.test(protocol)) return keys;
        if (hostname === 'pubmed.ncbi.nlm.nih.gov') addPmid(/^\/(\d+)\/?$/.exec(pathname)?.[1]);
        if (hostname === 'pmc.ncbi.nlm.nih.gov') addPmc(/^\/articles\/(PMC\d+)\/?$/i.exec(pathname)?.[1]);
        if (hostname === 'europepmc.org') {
          addPmid(/^\/article\/med\/(\d+)\/?$/i.exec(pathname)?.[1]);
          addPmc(/^\/article\/pmc\/(PMC\d+)\/?$/i.exec(pathname)?.[1]);
        }
        if (/^(?:dx\.)?doi\.org$/.test(hostname)) addDoi(decodeURIComponent(pathname.slice(1)));
      } catch {}
    }
    return keys;
  }
  function keyFor(paper) {
    if (!paper || paper.conflicts?.length || ['web','research-session'].includes(paper.contentType)) return '';
    const keys = identifiers(paper);
    for (const record of paper.sourceRecords || []) {
      for (const key of identifiers(record.fields || record)) keys.add(key);
    }
    const kinds = new Map();
    for (const key of keys) {
      const kind = key.split(':')[0];
      if (kinds.has(kind)) return ''; // Never guess across conflicting records.
      kinds.set(kind, key);
    }
    return kinds.get('pmid') || kinds.get('pmc') || kinds.get('doi') || '';
  }
  function clause(key) {
    if (typeof key !== 'string') return '';
    const id = key.slice(key.indexOf(':') + 1);
    if (/^pmid:[1-9]\d{0,8}$/.test(key)) return '(SRC:MED AND EXT_ID:' + id + ')';
    if (/^pmc:PMC[1-9]\d{0,9}$/.test(key)) return 'PMCID:' + id;
    if (key.startsWith('doi:') && id && doi(id) === id) return 'DOI:"' + id + '"';
    return '';
  }
  async function download(keys, request = fetch) {
    const parts = keys.map(clause);
    if (!keys.length || keys.length > limit || parts.some(v => !v)) throw Error('CITATION_IDENTIFIER');
    const response = await request(endpoint, {
      method:'POST', credentials:'omit', referrerPolicy:'no-referrer', cache:'no-store', redirect:'error',
      signal:AbortSignal.timeout(15000),
      body:new URLSearchParams({ query:parts.join(' OR '), format:'json', resultType:'lite', pageSize:'200' })
    });
    if (!response.ok || !response.body) {
      const error = Error('CITATION_HTTP');
      error.transient = [408,500,502,503,504].includes(response.status);
      throw error;
    }
    const data = JSON.parse(await globalThis.BrevessJournalIndex.readText(response.body, 3000000));
    const rows = data?.resultList?.result;
    if (!Array.isArray(rows) || rows.length > 200 || data.hitCount !== rows.length ||
        data.error || data.errCode != null) throw Error('CITATION_RESPONSE');
    const found = new Map();
    for (const row of rows) {
      for (const key of identifiers(row)) {
        if (!keys.includes(key)) continue;
        // A DOI can refer to multiple records. Don't add or choose counts.
        found.set(key, found.has(key) || !valid(row.citedByCount) ? null : row.citedByCount);
      }
    }
    return found;
  }
  // Cache individual records, never the returned titles or abstracts.
  async function cache(keys, values) {
    const db = await new Promise((resolve,reject) => {
      const req = indexedDB.open('brevess-citations-v1', 1);
      req.onupgradeneeded = () => req.result.createObjectStore('counts').createIndex('at','at');
      req.onerror = () => reject(req.error);
      req.onsuccess = () => resolve(req.result);
    });
    try {
      return await new Promise((resolve,reject) => {
        const tx = db.transaction('counts',values ? 'readwrite' : 'readonly');
        const store = tx.objectStore('counts');
        const requests = keys.map((key,i) => values ? store.put(values[i],key) : store.get(key));
        if (values) {
          const cursor = store.index('at').openCursor(IDBKeyRange.upperBound(Date.now() - 30 * day));
          cursor.onsuccess = () => { if (cursor.result) { cursor.result.delete(); cursor.result.continue(); } };
        }
        tx.oncomplete = () => resolve(requests.map(req => req.result));
        tx.onabort = () => reject(tx.error);
      });
    } finally { db.close(); }
  }
  function createService({store = cache, load = download, now = Date.now,
      changes = globalThis.chrome?.storage?.onChanged,
      pause = () => new Promise(resolve=>setTimeout(resolve,750))} = {}) {
    const pending = new Map();
    let retryAt = 0, tail = Promise.resolve(), policy = 0;
    changes?.addListener((diff,area) => {
      if (area === 'local' && (diff.brevessOutboundPolicyV1 || diff.brevessJournalMetricsEnabled ||
          diff.brevessCitationsSearch || diff.brevessCitationsLibrary)) {
        policy++;
        retryAt = 0;
      }
    });
    return async function query(keys, update, allowed) {
      const sentUnder = policy;
      if (!Array.isArray(keys) || keys.length > limit || keys.some(key => !clause(key))) return {denied:true};
      const cached = await store(keys).catch(() => []);
      const fresh = row => row && row.at <= now() && now() - row.at < day;
      const wanted = [...new Set(keys.filter((key,i) => allowed[i] && !fresh(cached[i])))];
      const todo = wanted.filter(key => !pending.has(key));
      if (update && todo.length && now() >= retryAt) {
        const batch = tail.then(async () => {
          if (now() < retryAt || policy !== sentUnder) return;
          try {
            // Retry one transient transport failure. No retries for quota
            // errors, malformed responses, or a change in outbound permissions.
            let reply;
            try { reply = await load(todo); }
            catch (error) {
              if (!error?.transient && !['TypeError','TimeoutError'].includes(error?.name)) throw error;
              await pause();
              if (policy !== sentUnder) return;
              reply = await load(todo);
            }
            const at = now();
            const rows = todo.map(key => ({ count:reply.get(key) ?? null, at }));
            await store(todo,rows).catch(() => {});
            return new Map(todo.map((key,i) => [key,rows[i]]));
          } catch { if (policy === sentUnder) retryAt = now() + 900000; }
        }).finally(() => todo.forEach(key => pending.delete(key)));
        tail = batch;
        todo.forEach(key => pending.set(key,batch));
      }
      const rows = await Promise.all(keys.map(async (key,i) => {
        const hit = update && allowed[i] ? (await pending.get(key))?.get(key) : null;
        const row = hit || cached[i];
        return { count:row?.count ?? null, at:row?.at, stale:!!row && !fresh(row),
          offline:!allowed[i], failed:allowed[i] && !fresh(row) && now() < retryAt };
      }));
      return { rows, due:!update && wanted.length > 0 && now() >= retryAt };
    };
  }
  return { identifiers, keyFor, clause, valid, limit, endpoint, day, download, createService };
});
