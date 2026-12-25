(function(root, factory) {
  const api = factory(typeof module === 'object' && module.exports ? require('./literature-radar-model.js') : root.BrevessRadar);
  if (typeof module === 'object' && module.exports) module.exports = api;
  Object.assign(root.BrevessRadar ||= {}, api);
})(globalThis, function(m) {
  'use strict';
  // Notify extension pages only after the transaction commits. No project,
  // query, credential or result data ever travels on this channel.
  const channel = 'brevess-radar-committed-v1';
  function subscribeRadarChanges(callback) {
    if (!globalThis.BroadcastChannel) return () => {};
    const listener = new BroadcastChannel(channel);
    listener.onmessage = () => callback();
    return () => listener.close();
  }
  function notifyRadarChanges() {
    try {
      const sender = new BroadcastChannel(channel);
      sender.postMessage(1);
      sender.close();
    } catch { /* Reopening the page also reconciles the persistent state. */ }
  }
  function createMemoryRadarBackend(initial) {
    let state = m.radarClone(initial), tail = Promise.resolve();
    return { transaction(fn) {
      const run = tail.then(() => {
        const draft = m.radarClone(state), result = fn(draft);
        if (result?.then) throw m.radarError('RADAR_ASYNC_TRANSACTION');
        state = m.radarClone(result.state);
        return m.radarClone(result.value);
      });
      tail = run.catch(() => {}); return run;
    } };
  }
  function createIndexedDbRadarBackend(indexedDB = globalThis.indexedDB) {
    let opening;
    function open() {
      return opening ||= new Promise((resolve, reject) => {
        if (!indexedDB?.open) { reject(m.radarError('RADAR_STORAGE_UNAVAILABLE')); return; }
        const request = indexedDB.open(m.RADAR_DATABASE, 1);
        request.onupgradeneeded = () => request.result.createObjectStore('state');
        request.onerror = () => { opening = null; reject(request.error); };
        request.onblocked = () => reject(m.radarError('RADAR_STORAGE_BLOCKED'));
        request.onsuccess = () => {
          const db = request.result; db.onversionchange = () => { db.close(); opening = null; }; resolve(db);
        };
      });
    }
    return { async transaction(fn, readOnly = false) {
      const db = await open();
      return new Promise((resolve, reject) => {
        const tx = db.transaction('state', readOnly ? 'readonly' : 'readwrite'), store = tx.objectStore('state');
        let result, fault;
        tx.oncomplete = () => {
          if (!readOnly && result.notify) notifyRadarChanges();
          resolve(result.value);
        };
        tx.onabort = () => reject(fault || tx.error || m.radarError('RADAR_STORAGE_ABORTED'));
        tx.onerror = () => {};
        const request = store.get('radar');
        request.onsuccess = () => {
          try {
            result = fn(request.result);
            if (result?.then) throw m.radarError('RADAR_ASYNC_TRANSACTION');
            if (!readOnly) store.put(result.state, 'radar');
          } catch (error) { fault = error; tx.abort(); }
        };
      });
    } };
  }
  function createRadarStore({ backend = createIndexedDbRadarBackend(), now = Date.now } = {}) {
    const run = (fn, readOnly) => backend.transaction(raw => {
      const state = raw === undefined ? m.emptyRadarState() : m.validateRadarState(raw);
      const value = fn(state); if (value?.then) throw m.radarError('RADAR_ASYNC_TRANSACTION');
      if (!readOnly) m.validateRadarState(state);
      return { state, value: m.radarClone(value), notify: !readOnly && !(state.active?.expiresAt > now()) };
    }, readOnly);
    const transact = fn => run(fn, false);
    const find = (state, id) => {
      const radar = state.radars.find(r => r.id === id);
      if (!radar) throw m.radarError('RADAR_NOT_FOUND'); return radar;
    };
    function revision(config, number) {
      return { ...(config.sourceQueries?{sourceQueries:m.radarClone(config.sourceQueries),sourceStates:{}}:{}), number, query: config.query, ...m.radarBaseline(config), createdAt: now(), windowStart: null,
        baselineAt: null, lastSuccessAt: null, lastAttemptAt: null, nextRetryAt: null, lastNewCount: 0,
        articles: [], warnings: [], queryTranslation: '', error: null };
    }
    return { transact, find, read: () => run(state => state, true), get: id => run(state => find(state, id), true),
      save(input, expectedVersion) {
        const config = m.validateRadarConfig(input);
        return transact(state => {
          if(config.sourceQueries?.length===1&&config.sourceQueries[0].source===config.source&&(!input.id||!find(state,input.id).sourceQueries))delete config.sourceQueries;
          if (config.baselineStartDay && config.baselineStartDay>m.radarDay(now())) throw m.radarError('RADAR_CONFIG','基线起始日期不能晚于今天。');
          if (!input.id) {
            if (state.radars.length >= 50) throw m.radarError('RADAR_RULE_LIMIT', '最多保存 50 个雷达。');
            const radar = { ...config, id: 'radar-' + crypto.randomUUID(), editVersion: 1, createdAt: now(), updatedAt: now(), revisions: [revision(config, 1)] };
            state.radars.push(radar); return radar;
          }
          const radar = find(state, input.id);
          if(radar.source!==config.source)throw m.radarError('RADAR_SOURCE_IMMUTABLE','更换来源请新建雷达；原任务和历史记录保留。');
          if (expectedVersion !== radar.editVersion) throw m.radarError('RADAR_EDIT_CONFLICT', '此检索式已被其他窗口或 Agent 修改。请重新打开后编辑。');
          if(radar.sourceQueries&&!config.sourceQueries)throw m.radarError('RADAR_MULTISOURCE_REQUIRED','编辑多来源策略须保留各来源检索式，请重新读取任务。');
          if (JSON.stringify(radar.sourceQueries||null)!==JSON.stringify(config.sourceQueries||null)||radar.query !== config.query || radar.baselineDays !== config.baselineDays || radar.baselineStartDay !== config.baselineStartDay) radar.revisions.push(revision(config, radar.revisions.length + 1));
          delete radar.baselineStartDay; delete radar.baselineDays;
          Object.assign(radar, config, { editVersion: radar.editVersion + 1, updatedAt: now() }); return radar;
        });
      },
      dismissPaper(id, version, paperId) {
        return transact(state => {
          const radar = find(state,id), revision = radar.revisions.find(r => r.number === version);
          if (!revision) throw m.radarError('RADAR_REVISION_NOT_FOUND');
          const index = revision.articles.findIndex(p => p.id === paperId);
          if (index < 0) return false;
          const [paper] = revision.articles.splice(index,1);
          const records = [paper,...(paper.sourceRecords || [])];
          // A merged source may carry only one identifier. Propagate the
          // unambiguous partner, so a different PMID sharing its DOI survives.
          const pmids = new Set(records.map(r=>m.radarPmid({...r,source:r.source||radar.source})).filter(Boolean));
          const dois = new Set(records.map(r=>m.radarDoi(r.doi)).filter(Boolean));
          revision.dismissed ||= [];
          const aliases = new Set();
          for (const record of records) {
            const source = record.source || radar.source;
            const alias = {source, id:record.id,
              pmid:m.radarPmid({...record,source}) || (pmids.size===1 ? [...pmids][0] : ''),
              doi:m.radarDoi(record.doi) || (dois.size===1 ? [...dois][0] : '')};
            const key = JSON.stringify(alias);
            if (!aliases.has(key)) revision.dismissed.push(alias);
            aliases.add(key);
          }
          for (const run of revision.aiRuns || []) delete run.results?.[paperId];
          return true;
        });
      },
      markRead(id, version, ids, read) {
        if (!Array.isArray(ids) || ids.length > 5000 || ids.some(id => typeof id !== 'string') || typeof read !== 'boolean') throw m.radarError('RADAR_ARGUMENT');
        return transact(state => {
          const radar = find(state, id), revision = radar.revisions.find(r => r.number === version);
          if (!revision) throw m.radarError('RADAR_REVISION_NOT_FOUND');
          if(ids.some(id=>!revision.articles.some(p=>p.id===id)))throw m.radarError('RADAR_ARGUMENT');
          const selected = new Set(ids);
          for (const paper of revision.articles) if (selected.has(paper.id)) paper.read = read;
          return { count: revision.articles.filter(p => selected.has(p.id)).length };
        });
      }
    };
  }
  return { subscribeRadarChanges, createMemoryRadarBackend, createIndexedDbRadarBackend, createRadarStore };
});
