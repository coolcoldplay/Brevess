
;/* native/core/agent-module-client.js */
// A real workbench registers its existing host. This page never owns pairing UI.
(function(){'use strict';if(!globalThis.chrome?.runtime?.id)return;let port,closed=false,loadPromise=null,generation=0,stopRequested=false;
 const sanitized=()=>{const value=globalThis.BrevessMcpBridge?.status();return{state:value?.state||'unpaired',activeRequests:value?.activeRequests||[]};};
 function send(message){try{port?.postMessage(message);}catch{}}
 function firstConnection(bridge){return new Promise(resolve=>{let timer;const finish=()=>{const state=bridge.status().state;if(['unpaired','connecting'].includes(state))return;clearTimeout(timer);window.removeEventListener('brevess:mcp-status',finish);resolve();};window.addEventListener('brevess:mcp-status',finish);timer=setTimeout(()=>{window.removeEventListener('brevess:mcp-status',finish);resolve();},40000);finish();});}
 function loadBridge(){
  if(loadPromise)return loadPromise;
  if(globalThis.BrevessMcpBridge)return Promise.resolve(globalThis.BrevessMcpBridge);
  const pending=Promise.resolve().then(()=>globalThis.ensureBrevessMcpBridge());loadPromise=pending;
  pending.then(()=>{if(loadPromise===pending)loadPromise=null;},()=>{if(loadPromise===pending)loadPromise=null;});return pending;
 }
 async function stopTransport(){
  // The core script auto-connects when evaluated. Its pending load must settle
  // before disconnect can invalidate that core connection attempt and reply.
  const pending=loadPromise;if(pending)try{await pending;}catch{}
  const bridge=globalThis.BrevessMcpBridge;await bridge?.disconnect();
  const state=bridge?.status();if(state?.connected===true||['connecting','connected'].includes(state?.state)||state?.activeRequests?.length)throw Error('AGENT_DISCONNECT_UNCONFIRMED');
  try{await globalThis.BrevessWorkbenchMCP?.revokeWriteScope({});}catch(error){
   // A newly opened paused page has no task runtime or target scope yet.
   // Existing runtimes and every other revocation failure still reject stop.
   if(error?.code!=='WORKBENCH_HOST_NOT_READY'||globalThis.__workbenchRuntime)throw error;
  }
 }
 function register(){if(closed)return;try{port=chrome.runtime.connect({name:'brevess-agent-module-v1'});}catch{return;}
  port.onMessage.addListener(async message=>{if(message?.type!=='command'||!['connect','check','disconnect'].includes(message.action))return;const current=++generation;stopRequested=message.action==='disconnect';try{
   if(stopRequested)await stopTransport();
   else{const existing=globalThis.BrevessMcpBridge,bridge=await loadBridge();if(current!==generation||stopRequested||closed)throw Error('CANCELLED');if(message.action==='check')await bridge.probe();else if(existing&&bridge.status().state==='connected'){}else if(existing)await bridge.connect();else await firstConnection(bridge);}
   if(current!==generation||closed)throw Error('CANCELLED');
   send({type:'receipt',id:message.id,ok:true,status:sanitized()});
  }catch{send({type:'receipt',id:message.id,ok:false,status:sanitized()});}});
  port.onDisconnect.addListener(()=>{void chrome.runtime.lastError;++generation;stopRequested=true;void stopTransport().catch(()=>{}).finally(()=>{if(!closed)setTimeout(register,300);});});send({type:'status',status:sanitized()});
 }
 window.addEventListener('brevess:mcp-status',()=>send({type:'status',status:sanitized()}));window.addEventListener('pagehide',()=>{closed=true;port?.disconnect();},{once:true});register();
})();


;/* native/core/library-transfer.js */
(function(root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.BrevessLibraryTransfer = Object.assign(root.BrevessLibraryTransfer || {}, api);
})(globalThis, function() {
  'use strict';
  const SCHEMA = 'brevess-library-transfer-v1';
  const VERSION = 1;
  const MAX_BYTES = 16 * 1024 * 1024;
  const MAX_DEPTH = 32;
  const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
  const SENSITIVE_KEY = /(?:^|_)(?:token|secret|password|cookie|authorization|api_?key|credential)(?:$|_)/iu;
  const BINARY_KEY = /^(?:bytes?|base64|data_?url|blob|array_?buffer|pdf_?bytes|pdf_?base64|localstorage|local_storage)$/iu;
  const KINDS = new Set(['radar', 'global-library', 'combined']);
  const transferError = (code, message = code, details = undefined) => {
    const error = Object.assign(new Error(message), { code });
    if (details !== undefined) error.details = details;
    return error;
  };
  const plain = value => value !== null && typeof value === 'object' &&
    !Array.isArray(value) && [Object.prototype, null].includes(Object.getPrototypeOf(value));
  const clone = value => JSON.parse(JSON.stringify(value));
  const normalize = value => String(value ?? '').normalize('NFKC').replace(/\s+/gu, ' ').trim();
  const byteLength = value => {
    const text = String(value);
    if (globalThis.TextEncoder) return new globalThis.TextEncoder().encode(text).length;
    return unescape(encodeURIComponent(text)).length;
  };
  function normalizePmid(value) {
    const text = normalize(value);
    const direct = /^\d{5,12}$/u.test(text) ? text : '';
    if (direct) return direct;
    const match = /(?:pubmed\.ncbi\.nlm\.nih\.gov\/|pmid[:\s]*)(\d{5,12})/iu.exec(text);
    return match ? match[1] : '';
  }
  function normalizeDoi(value) {
    const text = normalize(value).toLowerCase().replace(/^https?:\/\/(?:dx\.)?doi\.org\//u, '');
    return /^10\.\d{4,9}\/\S+$/u.test(text) ? text : '';
  }
  function titleKey(value) {
    const text = normalize(value).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
    return text ? `title:${text}` : '';
  }
  function identityKey(value = {}) {
    const pmid = normalizePmid(value.pmid || value.id || value.url);
    if (pmid) return `pmid:${pmid}`;
    const doi = normalizeDoi(value.doi);
    if (doi) return `doi:${doi}`;
    return titleKey(value.title);
  }
  function allIdentityKeys(value = {}) {
    return [...new Set([
      normalizePmid(value.pmid || value.id || value.url) ? `pmid:${normalizePmid(value.pmid || value.id || value.url)}` : '',
      normalizeDoi(value.doi) ? `doi:${normalizeDoi(value.doi)}` : '',
      titleKey(value.title)
    ].filter(Boolean))];
  }
  function canonical(value) {
    if (Array.isArray(value)) return value.map(canonical);
    if (!plain(value)) return value;
    return Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])]));
  }
  function digest(value) {
    const text = typeof value === 'string' ? value : JSON.stringify(canonical(value));
    let hash = 0x811c9dc5;
    for (let index = 0; index < text.length; index += 1) {
      hash ^= text.charCodeAt(index);
      hash = Math.imul(hash, 0x01000193);
    }
    return (hash >>> 0).toString(16).padStart(8, '0');
  }
  function inspect(value, depth = 0, seen = new Set()) {
    if (depth > MAX_DEPTH) throw transferError('LIBRARY_TRANSFER_TOO_DEEP');
    if (value === null || ['string', 'boolean'].includes(typeof value)) return;
    if (typeof value === 'number' && Number.isFinite(value)) return;
    if (typeof value !== 'object') throw transferError('LIBRARY_TRANSFER_INVALID');
    if (seen.has(value)) throw transferError('LIBRARY_TRANSFER_CYCLE');
    seen.add(value);
    if (Array.isArray(value)) {
      for (const item of value) inspect(item, depth + 1, seen);
    } else {
      if (!plain(value)) throw transferError('LIBRARY_TRANSFER_INVALID');
      for (const [key, child] of Object.entries(value)) {
        if (FORBIDDEN_KEYS.has(key)) throw transferError('LIBRARY_TRANSFER_PROTOTYPE_KEY', key);
        if (SENSITIVE_KEY.test(key)) throw transferError('LIBRARY_TRANSFER_SENSITIVE_FIELD', key);
        if (BINARY_KEY.test(key)) throw transferError('LIBRARY_TRANSFER_BINARY_FIELD', key);
        inspect(child, depth + 1, seen);
      }
    }
    seen.delete(value);
  }
  function validateEnvelope(bundle, { expectedKind = null } = {}) {
    inspect(bundle);
    if (!plain(bundle) || bundle.schema !== SCHEMA || bundle.version !== VERSION) {
      throw transferError('LIBRARY_TRANSFER_VERSION', '不支持或缺少 brevess-library-transfer-v1 envelope。');
    }
    if (!KINDS.has(bundle.kind) || expectedKind && bundle.kind !== expectedKind) {
      throw transferError('LIBRARY_TRANSFER_KIND', 'transfer kind 不匹配。');
    }
    if (!plain(bundle.payload) || typeof bundle.generatedAt !== 'string' ||
        !Number.isFinite(Date.parse(bundle.generatedAt))) {
      throw transferError('LIBRARY_TRANSFER_INVALID', 'transfer payload 或时间戳无效。');
    }
    const bytes = byteLength(JSON.stringify(bundle));
    if (bytes > MAX_BYTES) {
      throw transferError('LIBRARY_TRANSFER_TOO_LARGE', `transfer 超过 ${MAX_BYTES} bytes。`);
    }
    if (bundle.integrity !== undefined) {
      if (!plain(bundle.integrity) || bundle.integrity.algorithm !== 'fnv1a32' ||
          typeof bundle.integrity.digest !== 'string' ||
          digest(withoutIntegrity(bundle)) !== bundle.integrity.digest) {
        throw transferError('LIBRARY_TRANSFER_INTEGRITY', 'transfer 完整性校验失败。');
      }
    }
    return clone(bundle);
  }
  function withoutIntegrity(bundle) {
    const copy = clone(bundle);
    delete copy.integrity;
    return copy;
  }
  function makeEnvelope({ kind, payload, generatedAt = new Date().toISOString(), source = {} }) {
    const value = {
      schema: SCHEMA,
      version: VERSION,
      kind,
      generatedAt,
      source,
      payload
    };
    value.integrity = { algorithm: 'fnv1a32', digest: digest(value) };
    return validateEnvelope(value);
  }
  function combineTransfers(radarBundle, globalBundle, { now = Date.now } = {}) {
    const radar = validateEnvelope(radarBundle, { expectedKind: 'radar' });
    const global = validateEnvelope(globalBundle, { expectedKind: 'global-library' });
    const at = typeof now === 'function' ? now() : now;
    return makeEnvelope({
      kind: 'combined',
      generatedAt: new Date(at).toISOString(),
      source: { app: 'brevess', combined: true, copiesBinary: false },
      payload: {
        radars: radar.payload.radars,
        entries: global.payload.entries
      }
    });
  }
  function splitCombinedTransfer(bundle) {
    const combined = validateEnvelope(bundle, { expectedKind: 'combined' });
    if (!Array.isArray(combined.payload.radars) || !Array.isArray(combined.payload.entries)) {
      throw transferError('LIBRARY_TRANSFER_INVALID', 'combined transfer 缺少 radars 或 entries。');
    }
    return {
      radar: makeEnvelope({
        kind: 'radar', generatedAt: combined.generatedAt,
        source: combined.source, payload: { radars: combined.payload.radars }
      }),
      global: makeEnvelope({
        kind: 'global-library', generatedAt: combined.generatedAt,
        source: combined.source, payload: { entries: combined.payload.entries }
      })
    };
  }
  function sanitizeString(value, max = 12000) {
    if (value === undefined || value === null) return '';
    return String(value).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/gu, '').slice(0, max);
  }
  function sanitizeStringArray(value, maximumItems = 64, maximumLength = 2000) {
    return [...new Set((Array.isArray(value) ? value : []).map(item => sanitizeString(item, maximumLength))
      .filter(Boolean))].slice(0, maximumItems);
  }
  return {
    LIBRARY_TRANSFER_SCHEMA: SCHEMA,
    LIBRARY_TRANSFER_VERSION: VERSION,
    LIBRARY_TRANSFER_MAX_BYTES: MAX_BYTES,
    transferError,
    plain,
    clone,
    normalize,
    normalizePmid,
    normalizeDoi,
    titleKey,
    identityKey,
    allIdentityKeys,
    canonical,
    digest,
    inspect,
    validateEnvelope,
    makeEnvelope,
    combineTransfers,
    splitCombinedTransfer,
    sanitizeString,
    sanitizeStringArray
  };
});


;/* native/core/literature-radar-transfer.js */
(function(root, factory) {
  const common = typeof module === 'object' && module.exports;
  const api = factory(
    common ? require('./literature-radar-model.js') : root.BrevessRadar,
    common ? require('./library-transfer.js') : root.BrevessLibraryTransfer
  );
  if (common) module.exports = api;
  Object.assign(root.BrevessRadar ||= {}, api);
})(globalThis, function(m, t) {
  'use strict';
  const fail = t.transferError;
  const clone = t.clone;
  const RADAR_TRANSFER_KIND = 'radar';
  const ARTICLE_KEYS = [
    'relatedPublications','sourceRecords','pmid','version','publishedDoi', 'source', 'preprint', 'id', 'title', 'journal', 'createdDay', 'publicationDate', 'authors', 'doi', 'url',
    'firstSeenAt', 'isBaseline', 'read', 'abstractSections', 'abstractStatus',
    'abstractCopyright', 'abstractSource', 'abstractError', 'abstractFetchedAt',
    'abstractAttemptAt'
  ];
  const REVISION_KEYS = [
    'sourceQueries','sourceStates', 'number', 'query', 'baselineDays','baselineStartDay', 'createdAt', 'windowStart', 'baselineAt', 'lastSuccessAt',
    'lastAttemptAt', 'nextRetryAt', 'lastNewCount', 'warnings', 'queryTranslation', 'error', 'baselineHistory'
  ];
  function normalizeQuery(value) {
    return t.normalize(value).toLowerCase();
  }
  function sanitizeArticle(article = {}) {
    const result = {};
    for (const key of ARTICLE_KEYS) if (key!=='sourceRecords' && article[key] !== undefined) result[key] = clone(article[key]);
    if(Array.isArray(article.sourceRecords))result.sourceRecords=article.sourceRecords.slice(0,100).map(raw=>{const {sourceRecords,...record}=raw;return sanitizeArticle(record);});
    if(Array.isArray(article.relatedPublications))result.relatedPublications=article.relatedPublications.slice(0,100).map(r=>({source:r.source,id:String(r.id||''),relation:t.sanitizeString(r.relation,100),url:t.sanitizeString(r.url,2000)}));
    result.id = String(article.id||'');
    result.title = t.sanitizeString(article.title, 4000);
    result.journal = t.sanitizeString(article.journal, 500);
    Object.assign(result, m.radarIssns(article.issns),
      m.radarCitation(article.citation?.count,article.citation?.provider,article.citation?.at));
    result.doi = t.sanitizeString(article.doi, 500);
    result.url = t.sanitizeString(article.url, 2000);
    result.authors = (Array.isArray(article.authors) ? article.authors : [])
      .map(author => t.sanitizeString(author, 200)).filter(Boolean).slice(0, 30);
    result.read = article.read === true;
    result.isBaseline = article.isBaseline === true;
    if (Array.isArray(article.abstractSections)) {
      result.abstractSections = article.abstractSections.slice(0, 40).map(section => ({
        label: t.sanitizeString(section?.label, 200),
        text: t.sanitizeString(section?.text, 30000)
      })).filter(section => section.text);
    }
    return result;
  }
  function sanitizeRevision(revision = {}, includeArticles = true) {
    const result = {};
    for (const key of REVISION_KEYS) if (revision[key] !== undefined) result[key] = clone(revision[key]);
    result.query = t.sanitizeString(revision.query, 4000);

    result.warnings = t.sanitizeStringArray(revision.warnings, 20, 1200);
    result.articles = includeArticles
      ? (Array.isArray(revision.articles) ? revision.articles : []).slice(0, 5000).map(sanitizeArticle)
      : [];
    return result;
  }
  function sanitizeRadar(radar, includeRevisions = true) {
    const result = {
      ...(radar.sourceQueries?{sourceQueries:clone(radar.sourceQueries)}:{}), id: radar.id,
      name: t.sanitizeString(radar.name, 120),
      source: radar.source,
      query: t.sanitizeString(radar.query, 4000),
      enabled: radar.enabled === true,
      intervalHours: radar.intervalHours,
      ...m.radarBaseline(radar),
      editVersion: radar.editVersion,
      createdAt: radar.createdAt,
      updatedAt: radar.updatedAt,
      revisions: (Array.isArray(radar.revisions) ? radar.revisions : [])
        .map(revision => sanitizeRevision(revision, includeRevisions))
    };
    return result;
  }
  function payloadState(payload) {
    return { schema: 1, radars: payload.radars, active: null };
  }
  function validateRadarTransfer(bundle) {
    const value = t.validateEnvelope(bundle, { expectedKind: RADAR_TRANSFER_KIND });
    if (!t.plain(value.payload) || !Array.isArray(value.payload.radars) ||
        value.payload.radars.length > 50) throw fail('RADAR_TRANSFER_INVALID', 'radar transfer payload 无效。');
    try {
      m.validateRadarState(payloadState(value.payload));
    } catch (error) {
      throw fail('RADAR_TRANSFER_INVALID', error.message || 'radar transfer state 无效。', {
        causeCode: error.code || null
      });
    }
    for (const radar of value.payload.radars) {
      if (!Array.isArray(radar.revisions) || !radar.revisions.length ||
          radar.revisions.some(revision => !Array.isArray(revision.articles))) {
        throw fail('RADAR_TRANSFER_INVALID', 'radar revisions/articles 无效。');
      }
      for (const revision of radar.revisions) {
        for (const article of revision.articles) {
          if (!m.validRadarPaperId(article.source||radar.source,article.id) ||
              typeof article.title !== 'string') {
            throw fail('RADAR_TRANSFER_ARTICLE_INVALID', 'radar 论文身份无效。');
          }
        }
      }
    }
    return value;
  }
  function exportRadarTransfer(state, { radarIds = null, includeRevisions = true, now = Date.now } = {}) {
    m.validateRadarState(state);
    const selected = radarIds === null ? state.radars : (() => {
      const ids = new Set(radarIds);
      return state.radars.filter(radar => ids.has(radar.id));
    })();
    const at = typeof now === 'function' ? now() : now;
    return t.makeEnvelope({
      kind: RADAR_TRANSFER_KIND,
      generatedAt: new Date(at).toISOString(),
      source: { app: 'brevess', radarStateSchema: 1 },
      payload: { radars: selected.map(radar => sanitizeRadar(radar, includeRevisions)) }
    });
  }
  function radarMatch(state, incoming) {
    const query = normalizeQuery(incoming.query);
    return state.radars.find(radar => JSON.stringify(radar.sourceQueries||null)===JSON.stringify(incoming.sourceQueries||null)&&radar.source === incoming.source &&
      normalizeQuery(radar.query) === query && radar.baselineDays === incoming.baselineDays && radar.baselineStartDay === incoming.baselineStartDay);
  }
  function mergeArticles(target, incoming, warnings) {
    const byId = new Map(target.map(article => [(article.source||'')+':'+article.id, article]));
    for (const raw of incoming) {
      const article = sanitizeArticle(raw);
      const existing = byId.get((article.source||'')+':'+article.id);
      if (existing) {
        existing.read = existing.read === true || article.read === true;
        if(article.sourceRecords){const records=new Map((existing.sourceRecords||[]).map(r=>[[r.source,r.id,r.version||''].join('|'),r]));for(const r of article.sourceRecords){const key=[r.source,r.id,r.version||''].join('|');if(!records.has(key))records.set(key,r);else{const current=records.get(key);for(const [field,value]of Object.entries(r))if(current[field]===undefined||current[field]===null||current[field]==='')current[field]=value;}}existing.sourceRecords=[...records.values()];}
        for (const [key, value] of Object.entries(article)) {
          if (existing[key] === undefined || existing[key] === null || existing[key] === '') existing[key] = value;
        }
        continue;
      }
      target.push(article);
      byId.set((article.source||'')+':'+article.id, article);
    }
    return warnings;
  }
  function mergeRadarTransfer(state, bundle, { now = Date.now } = {}) {
    const current = clone(state);
    m.validateRadarState(current);
    const value = validateRadarTransfer(bundle);
    const warnings = [], conflicts = [];
    const summary = { matched: 0, created: 0, articlesAdded: 0, articlesMerged: 0 };
    const usedIds = new Set(current.radars.map(radar => radar.id));
    for (const raw of value.payload.radars) {
      const incoming = sanitizeRadar(raw, true);
      const sameId = current.radars.find(radar => radar.id === incoming.id);
      if (sameId && (normalizeQuery(sameId.query) !== normalizeQuery(incoming.query)||JSON.stringify(sameId.sourceQueries||null)!==JSON.stringify(incoming.sourceQueries||null))) {
        conflicts.push({ type: 'radar-id-query-conflict', id: incoming.id });
        warnings.push(`RADAR_TRANSFER_QUERY_CONFLICT:${incoming.id}`);
        continue;
      }
      let target = radarMatch(current, incoming);
      if (!target) {
        let id = incoming.id;
        if (!id || usedIds.has(id)) id = `radar-${crypto.randomUUID()}`;
        usedIds.add(id);
        target = {
          ...incoming,
          id,
          editVersion: Math.max(1, Number(incoming.editVersion) || 1),
          revisions: incoming.revisions.map((revision, index) => ({
            ...revision,
            number: index + 1,
            query: revision.query,
            ...m.radarBaseline(revision)
          }))
        };
        current.radars.push(target);
        summary.created += 1;
        continue;
      }
      summary.matched += 1;
      if (target.enabled !== incoming.enabled || target.intervalHours !== incoming.intervalHours) {
        warnings.push(`RADAR_TRANSFER_CONFIG_PRESERVED:${target.id}`);
      }
      for (const revision of incoming.revisions) {
        let destination = target.revisions.find(row => row.number === revision.number);
        if (destination && (destination.baselineStartDay!==revision.baselineStartDay||destination.baselineDays!==revision.baselineDays||normalizeQuery(destination.query) !== normalizeQuery(revision.query)||JSON.stringify(destination.sourceQueries||null)!==JSON.stringify(revision.sourceQueries||null))) {
          conflicts.push({ type: 'radar-revision-query-conflict', id: target.id, revision: revision.number });
          warnings.push(`RADAR_TRANSFER_REVISION_CONFLICT:${target.id}:${revision.number}`);
          continue;
        }
        if (!destination) {
          target.revisions.push({...revision,number:target.revisions.length+1,articles:[]});
        }
        destination = destination || target.revisions[target.revisions.length - 1];
        const before = destination.articles.length;
        mergeArticles(destination.articles, revision.articles, warnings);
        if(Array.isArray(revision.baselineHistory)){
          const history=new Map((destination.baselineHistory||[]).map(h=>[h.startDay+'|'+h.endDay,h]));
          for(const h of revision.baselineHistory)if(!history.has(h.startDay+'|'+h.endDay))history.set(h.startDay+'|'+h.endDay,clone(h));
          destination.baselineHistory=[...history.values()].sort((a,b)=>a.checkedAt-b.checkedAt).slice(-100);
        }
        const added = destination.articles.length - before;
        summary.articlesAdded += added;
        summary.articlesMerged += revision.articles.length - added;
      }
      const at = typeof now === 'function' ? now() : now;
      target.updatedAt = new Date(at).toISOString();
    }
    m.validateRadarState(current);
    return { state: current, warnings: [...new Set(warnings)], conflicts, summary };
  }
  function createRadarTransferService({ store, now = Date.now, audit = () => {} } = {}) {
    if (!store?.read || !store?.transact) throw fail('RADAR_TRANSFER_STORE_REQUIRED');
    async function exportBundle(options = {}) {
      const state = await store.read();
      const bundle = exportRadarTransfer(state, { ...options, now: now() });
      try { audit({ action: 'export', kind: RADAR_TRANSFER_KIND, digest: bundle.integrity.digest, at: new Date(now()).toISOString() }); }
      catch (_) {}
      return bundle;
    }
    async function importBundle(bundle, { idempotencyKey, expectedTransferRevision } = {}) {
      if (typeof idempotencyKey !== 'string' || idempotencyKey.length < 8 || idempotencyKey.length > 160) {
        throw fail('RADAR_TRANSFER_IDEMPOTENCY_REQUIRED', 'radar import 需要 8–160 字符 idempotencyKey。');
      }
      if (['__proto__', 'constructor', 'prototype'].includes(idempotencyKey)) {
        throw fail('RADAR_TRANSFER_IDEMPOTENCY_REQUIRED', 'idempotencyKey 不能使用原型属性名。');
      }
      if (expectedTransferRevision !== undefined &&
          (!Number.isSafeInteger(expectedTransferRevision) || expectedTransferRevision < 0)) {
        throw fail('RADAR_TRANSFER_REVISION_INVALID');
      }
      const validated = validateRadarTransfer(bundle);
      const bundleDigest = validated.integrity.digest;
      let auditRecord;
      const result = await store.transact(state => {
        const current = state || m.emptyRadarState();
        const transfer = current.transfer && typeof current.transfer === 'object'
          ? current.transfer
          : { revision: 0, audit: [], idempotency: {} };
        const cached = transfer.idempotency?.[idempotencyKey];
        if (cached && cached.digest === bundleDigest) {
          return { ...cached.result, idempotent: true };
        }
        if (expectedTransferRevision !== undefined && transfer.revision !== expectedTransferRevision) {
          throw fail('RADAR_TRANSFER_REVISION_CONFLICT', 'radar transfer revision 已变化。');
        }
        const merged = mergeRadarTransfer(current, validated, { now: now() });
        transfer.revision = (Number.isSafeInteger(transfer.revision) ? transfer.revision : 0) + 1;
        const receipt = {
          kind: RADAR_TRANSFER_KIND,
          digest: bundleDigest,
          transferRevision: transfer.revision,
          warnings: merged.warnings,
          conflicts: merged.conflicts,
          summary: merged.summary
        };
        transfer.idempotency ||= {};
        transfer.idempotency[idempotencyKey] = { digest: bundleDigest, result: receipt, at: now() };
        transfer.idempotency = Object.fromEntries(Object.entries(transfer.idempotency).slice(-32));
        transfer.audit = [...(Array.isArray(transfer.audit) ? transfer.audit : []), {
          action: 'import', kind: RADAR_TRANSFER_KIND, digest: bundleDigest,
          idempotencyHash: t.digest(idempotencyKey), at: new Date(now()).toISOString(), summary: merged.summary
        }].slice(-100);
        merged.state.transfer = transfer;
        m.validateRadarState(merged.state);
        for (const key of Object.keys(state)) delete state[key];
        Object.assign(state, merged.state);
        auditRecord = { action: 'import', kind: RADAR_TRANSFER_KIND, digest: bundleDigest,
          transferRevision: transfer.revision, summary: merged.summary };
        return receipt;
      });
      try { if (auditRecord) audit(auditRecord); } catch (_) {}
      return result;
    }
    return { export: exportBundle, import: importBundle };
  }
  return {
    RADAR_TRANSFER_KIND,
    sanitizeArticle,
    sanitizeRevision,
    sanitizeRadar,
    validateRadarTransfer,
    exportRadarTransfer,
    mergeRadarTransfer,
    createRadarTransferService
  };
});


;/* native/workbench/global-library-transfer.js */
(function(root, factory) {
  const common = typeof module === 'object' && module.exports;
  const api = factory(
    common ? require('../core/library-transfer.js') : root.BrevessLibraryTransfer,
    common ? require('./global-library.js') : root.BrevessWorkbenchLibrary
  );
  if (common) module.exports = api;
  root.BrevessWorkbenchLibrary = Object.assign(root.BrevessWorkbenchLibrary || {}, api);
})(globalThis, function(t, library) {
  'use strict';
  const fail = t.transferError;
  const GLOBAL_TRANSFER_KIND = 'global-library';
  const STATUS_VALUES = new Set(['missing', 'unknown', 'partial', 'complete']);
  const ENTRY_KEYS = [
    'id', 'stableId', 'pmid', 'doi', 'title', 'authors', 'journal', 'publicationDate',
    'year', 'abstract', 'url', 'kind', 'sourceKind', 'availability', 'status', 'tags',
    'sourceDocuments', 'sources', 'radarRead', 'radarId', 'radarRevision',
    'workspaceId', 'paperId', 'imported', 'inventoryOnly'
  ];
  const DOCUMENT_KEYS = [
    'workspaceId', 'workspaceGeneration', 'documentId', 'documentHash', 'documentGeneration',
    'title', 'fileName', 'canonicalUrl', 'sourceUrl', 'offlineSnapshotStatus',
    'hasOfflineSnapshot', 'lastSaveAttemptStatus', 'availability', 'mimeType', 'paperId'
  ];
  const DOCUMENT_KEY = document => [
    document.workspaceId || '', document.workspaceGeneration || '', document.documentId || '',
    document.documentHash || '', document.fileName || '', document.title || ''
  ].join('|');
  function sanitizeDocument(document = {}) {
    const result = {};
    for (const key of DOCUMENT_KEYS) {
      if (document[key] !== undefined && document[key] !== null) {
        result[key] = typeof document[key] === 'string'
          ? t.sanitizeString(document[key], 4000)
          : t.clone(document[key]);
      }
    }
    if (document.inventoryOnly === true) result.inventoryOnly = true;
    return result;
  }
  function sanitizeEntry(entry = {}) {
    if (!t.plain(entry) || typeof entry.title !== 'string' || !entry.title.trim()) {
      throw fail('GLOBAL_LIBRARY_TRANSFER_ENTRY_INVALID', 'global library entry 缺少标题。');
    }
    const result = {};
    for (const key of ENTRY_KEYS) if (entry[key] !== undefined) result[key] = t.clone(entry[key]);
    result.title = t.sanitizeString(entry.title, 4000);
    result.authors = t.sanitizeString(entry.authors, 20000);
    result.journal = t.sanitizeString(entry.journal, 1000);
    result.abstract = t.sanitizeString(entry.abstract, 120000);
    result.pmid = t.normalizePmid(entry.pmid || entry.id);
    result.doi = t.normalizeDoi(entry.doi);
    result.year = t.sanitizeString(entry.year, 16);
    result.url = t.sanitizeString(entry.url, 4000);
    result.tags = t.sanitizeStringArray(entry.tags, 64, 200);
    result.sourceDocuments = (Array.isArray(entry.sourceDocuments) ? entry.sourceDocuments : [])
      .slice(0, 100).map(sanitizeDocument);
    result.availability = entry.availability === 'local' ? 'local' : 'metadata-only';
    result.status = STATUS_VALUES.has(entry.status) ? entry.status : 'missing';
    result.sources = {
      local: entry.sources?.local === true,
      radar: entry.sources?.radar === true
    };
    result.radarRead = entry.radarRead === true;
    result.kind = entry.kind === 'local' ? 'local' : entry.kind === 'radar' ? 'radar' : 'local';
    result.sourceKind = result.sources.local && result.sources.radar ? 'mixed'
      : result.sources.radar ? 'radar' : 'local';
    result.stableId = t.identityKey(result);
    if (!result.stableId) throw fail('GLOBAL_LIBRARY_TRANSFER_ENTRY_INVALID', 'global library entry 身份为空。');
    return result;
  }
  function validateGlobalTransfer(bundle) {
    const value = t.validateEnvelope(bundle, { expectedKind: GLOBAL_TRANSFER_KIND });
    if (!t.plain(value.payload) || !Array.isArray(value.payload.entries) ||
        value.payload.entries.length > 5000) throw fail('GLOBAL_LIBRARY_TRANSFER_INVALID');
    for (const entry of value.payload.entries) sanitizeEntry(entry);
    return value;
  }
  function exportGlobalLibraryTransfer(entries, { now = Date.now } = {}) {
    if (!Array.isArray(entries) || entries.length > 5000) throw fail('GLOBAL_LIBRARY_TRANSFER_ENTRIES');
    const at = typeof now === 'function' ? now() : now;
    return t.makeEnvelope({
      kind: GLOBAL_TRANSFER_KIND,
      generatedAt: new Date(at).toISOString(),
      source: { app: 'brevess', libraryView: 'global', copiesBinary: false },
      payload: { entries: entries.map(sanitizeEntry) }
    });
  }
  function mergeDocumentList(existing, incoming) {
    const map = new Map((Array.isArray(existing) ? existing : []).map(document => [DOCUMENT_KEY(document), document]));
    for (const document of Array.isArray(incoming) ? incoming : []) {
      const key = DOCUMENT_KEY(document);
      if (!map.has(key)) map.set(key, sanitizeDocument(document));
    }
    return [...map.values()];
  }
  function mergeGlobalLibraryTransfer(existingEntries, bundle, { now = Date.now } = {}) {
    if (!Array.isArray(existingEntries)) throw fail('GLOBAL_LIBRARY_TRANSFER_ENTRIES');
    const value = validateGlobalTransfer(bundle);
    const entries = existingEntries.map(sanitizeEntry);
    const warnings = [], conflicts = [], added = [], merged = [];
    const index = new Map();
    for (const entry of entries) for (const key of t.allIdentityKeys(entry)) if (!index.has(key)) index.set(key, entry);
    for (const raw of value.payload.entries) {
      const incoming = sanitizeEntry(raw);
      let target = null;
      for (const key of t.allIdentityKeys(incoming)) {
        if (index.has(key)) { target = index.get(key); break; }
      }
      if (!target) {
        const {
          workspaceId: _workspaceId,
          paperId: _paperId,
          ...portable
        } = incoming;
        const imported = {
          ...portable,
          imported: true,
          inventoryOnly: true,
          availability: 'metadata-only',
          status: 'missing',
          sources: { local: false, radar: incoming.sources?.radar === true },
          sourceKind: incoming.sources?.radar === true ? 'radar' : 'local',
          sourceDocuments: (incoming.sourceDocuments || []).map(document => ({
            ...document,
            inventoryOnly: true
          }))
        };
        entries.push(imported);
        for (const key of t.allIdentityKeys(imported)) index.set(key, imported);
        added.push(imported.stableId);
        continue;
      }
      const metadataConflict = ['title', 'doi', 'pmid'].some(key =>
        target[key] && incoming[key] && String(target[key]).toLowerCase() !== String(incoming[key]).toLowerCase());
      if (metadataConflict) {
        conflicts.push({ type: 'global-library-metadata-conflict', stableId: target.stableId });
        warnings.push(`GLOBAL_LIBRARY_METADATA_CONFLICT:${target.stableId}`);
      }
      target.tags = [...new Set([...(target.tags || []), ...(incoming.tags || [])])].slice(0, 64);
      target.sourceDocuments = mergeDocumentList(
        target.sourceDocuments,
        (incoming.sourceDocuments || []).map(document => ({ ...document, inventoryOnly: true }))
      );
      target.radarRead = target.radarRead === true || incoming.radarRead === true;
      const targetIsLocal = target.imported !== true &&
        (target.sources?.local === true || target.availability === 'local');
      target.sources = {
        local: targetIsLocal,
        radar: target.sources?.radar === true || incoming.sources?.radar === true
      };
      target.sourceKind = target.sources.local && target.sources.radar ? 'mixed'
        : target.sources.radar ? 'radar' : 'local';
      if (!targetIsLocal) {
        target.availability = 'metadata-only';
        target.status = 'missing';
        target.inventoryOnly = true;
      }
      for (const key of ['stableId', 'pmid', 'doi', 'title', 'authors', 'journal', 'publicationDate',
        'year', 'abstract', 'url', 'radarId', 'radarRevision']) {
        if ((target[key] === undefined || target[key] === null || target[key] === '') && incoming[key] !== undefined) {
          target[key] = incoming[key];
        }
      }
      target.stableId = target.stableId || t.identityKey(target);
      merged.push(target.stableId);
    }
    return { entries, warnings: [...new Set(warnings)], conflicts, added, merged, summary: {
      added: added.length, merged: merged.length, total: entries.length
    } };
  }
  function createGlobalLibraryTransferService({
    readEntries,
    readImportedEntries = null,
    commitEntries,
    now = Date.now,
    audit = () => {}
  } = {}) {
    if (typeof readEntries !== 'function' || typeof commitEntries !== 'function') {
      throw fail('GLOBAL_LIBRARY_TRANSFER_SERVICE_REQUIRED');
    }
    let revision = 0;
    const idempotency = new Map();
    async function exportBundle() {
      return exportGlobalLibraryTransfer(await readEntries(), { now: now() });
    }
    async function importBundle(bundle, { idempotencyKey } = {}) {
      if (typeof idempotencyKey !== 'string' || idempotencyKey.length < 8 || idempotencyKey.length > 160) {
        throw fail('GLOBAL_LIBRARY_TRANSFER_IDEMPOTENCY_REQUIRED');
      }
      const validated = validateGlobalTransfer(bundle);
      const digest = validated.integrity.digest;
      if (idempotency.get(idempotencyKey)?.digest === digest) {
        return { ...idempotency.get(idempotencyKey).receipt, idempotent: true };
      }
      const existing = await readEntries();
      const merged = mergeGlobalLibraryTransfer(existing, validated, { now: now() });
      const importedBase = typeof readImportedEntries === 'function'
        ? await readImportedEntries()
        : existing;
      const importedMerged = importedBase === existing
        ? merged
        : mergeGlobalLibraryTransfer(importedBase, validated, { now: now() });
      await commitEntries(importedMerged.entries, { digest, summary: merged.summary });
      revision += 1;
      const receipt = {
        kind: GLOBAL_TRANSFER_KIND, digest, transferRevision: revision,
        warnings: merged.warnings, conflicts: merged.conflicts, summary: merged.summary
      };
      idempotency.set(idempotencyKey, { digest, receipt });
      while (idempotency.size > 32) idempotency.delete(idempotency.keys().next().value);
      try { audit({ action: 'import', kind: GLOBAL_TRANSFER_KIND, digest,
        transferRevision: revision, summary: merged.summary, at: new Date(now()).toISOString() }); } catch (_) {}
      return receipt;
    }
    return { export: exportBundle, import: importBundle, get revision() { return revision; } };
  }
  return {
    GLOBAL_TRANSFER_KIND,
    sanitizeDocument,
    sanitizeEntry,
    validateGlobalTransfer,
    exportGlobalLibraryTransfer,
    mergeGlobalLibraryTransfer,
    createGlobalLibraryTransferService
  };
});


;/* native/workbench/share.js */
(function(root, factory) {
  const common = typeof module === 'object' && module.exports;
  const api = factory(
    common ? require('./model.js') : root.Workbench,
    common ? require('../core/research-workbench-model.js') : root.SciLLM
  );
  if (common) module.exports = api;
  Object.assign(root.Workbench ||= {}, api);
})(globalThis, function(M, S) {
  'use strict';

  const WORKBENCH_SHARE_KIND = 'brevess-research-share-v1';
  const WORKBENCH_SHARE_SCHEMA_VERSION = 1;
  const WORKBENCH_SHARE_APP_VERSION = '1.0.1';
  const TYPES = Object.freeze(['hypothesis', 'plan', 'bundle']);
  const SENSITIVE_KEY = /^(?:token|accessToken|refreshToken|apiKey|api_key|authorization|password|secret|credential|credentials|privateKey)$/iu;
  const PATH_KEY = /(?:absolutePath|filePath|localPath|workspacePath|directoryPath|folderPath|rootPath|pdfPath|path)$/iu;

  const fault = (code, message, details) => Object.assign(new Error(message || code), { code, details });
  const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
  const isAbsolutePath = value => typeof value === 'string' && (
    /^[A-Za-z]:[\\/]/u.test(value) || /^\\\\/u.test(value) || /^file:\/\//iu.test(value) ||
    /^\/(?:Users|home|mnt|tmp|var|opt)\//u.test(value)
  );

  function sanitize(value, key = '') {
    if (value === null || typeof value === 'string' || typeof value === 'boolean' || typeof value === 'number') {
      if (typeof value === 'string' && isAbsolutePath(value)) return '[local path omitted]';
      return value;
    }
    if (Array.isArray(value)) return value.map(item => sanitize(item));
    if (!isObject(value)) throw fault('SHARE_INVALID_JSON', '分享数据只能是 JSON');
    const output = {};
    for (const [childKey, child] of Object.entries(value)) {
      if (SENSITIVE_KEY.test(childKey)) continue;
      if (['image', 'dataUrl', 'base64', 'bytes'].includes(childKey)) continue;
      if (PATH_KEY.test(childKey) && isAbsolutePath(child)) continue;
      if (/^file:\/\//iu.test(String(child || ''))) continue;
      output[childKey] = sanitize(child, childKey);
    }
    return output;
  }

  function scanUnsafe(value, path = [], issues = []) {
    if (typeof value === 'string') {
      if (isAbsolutePath(value)) issues.push({ path: path.join('.'), reason: 'absolute_path' });
      return issues;
    }
    if (Array.isArray(value)) {
      value.forEach((item, index) => scanUnsafe(item, [...path, index], issues));
      return issues;
    }
    if (!isObject(value)) return issues;
    for (const [key, child] of Object.entries(value)) {
      if (SENSITIVE_KEY.test(key)) issues.push({ path: [...path, key].join('.'), reason: 'sensitive_key' });
      if (['image', 'dataUrl', 'base64', 'bytes'].includes(key)) issues.push({ path: [...path, key].join('.'), reason: 'embedded_binary' });
      if (PATH_KEY.test(key) && isAbsolutePath(child)) issues.push({ path: [...path, key].join('.'), reason: 'absolute_path' });
      scanUnsafe(child, [...path, key], issues);
    }
    return issues;
  }

  function canon(value) {
    const copy = M.clone(value);
    delete copy.integrity;
    return S.wbJson(copy);
  }

  async function computeHash(value) {
    return S.wbSha256(canon(value));
  }

  function selectedIds(value) {
    if (!Array.isArray(value)) return [];
    return [...new Set(value.filter(item => typeof item === 'string' && item))];
  }

  function collectPlanHypothesisIds(plan, materialLinks, target = new Set()) {
    for (const id of plan?.hypothesisIds || []) target.add(id);
    for (const figure of plan?.figures || []) for (const panel of figure.panels || []) {
      for (const link of panel.links || []) if (typeof link?.hypothesisId === 'string') target.add(link.hypothesisId);
    }
    const ownSources = new Set();
    for (const figure of plan?.figures || []) {
      for (const panel of figure.panels || []) ownSources.add(panel.id);
      for (const block of figure.evidenceBlocks || []) ownSources.add(block.id);
    }
    for (const link of materialLinks || []) if (link?.hypothesisId && ownSources.has(link.resourceId)) target.add(link.hypothesisId);
    return target;
  }

  function planIdsReferencedByHypotheses(hypotheses, links, plans) {
    const ids = new Set();
    const hypothesisIds = new Set(hypotheses.map(item => item.id));
    for (const link of links) {
      if (link?.sourceKind !== 'plan' || !hypothesisIds.has(link.hypothesisId)) continue;
      for (const plan of plans) {
        for (const figure of plan.figures || []) {
          if ((figure.panels || []).some(panel => panel.id === link.resourceId) ||
              (figure.evidenceBlocks || []).some(block => block.id === link.resourceId)) ids.add(plan.id);
        }
      }
    }
    return ids;
  }

  function collectLibraryRefs(value, target = new Set(), key = '') {
    if (!value || key === 'sourceSnapshot') return target;
    if (Array.isArray(value)) {
      if (key === 'papers') {
        for (const item of value) if (typeof item === 'string') target.add(item);
        return target;
      }
      for (const item of value) collectLibraryRefs(item, target);
      return target;
    }
    if (!isObject(value)) return target;
    for (const [childKey, child] of Object.entries(value)) {
      if (['resourceId', 'sourceResourceId'].includes(childKey) && typeof child === 'string') target.add(child);
      else collectLibraryRefs(child, target, childKey);
    }
    return target;
  }

  function collectAssetRefs(value, target = new Set()) {
    if (Array.isArray(value)) {
      for (const item of value) collectAssetRefs(item, target);
      return target;
    }
    if (!isObject(value)) return target;
    for (const [key, child] of Object.entries(value)) {
      if (key === 'ownAssetId' && typeof child === 'string') target.add(child);
      else collectAssetRefs(child, target);
    }
    return target;
  }

  function warning(warnings, code, message, referenceId = null) {
    warnings.push({ code, message, ...(referenceId ? { referenceId } : {}) });
  }

  async function createShare(project, request = {}, options = {}) {
    if (!project) throw fault('SHARE_PROJECT_REQUIRED', '当前没有可分享的课题');
    const requestedHypotheses = selectedIds(request.hypothesisIds);
    const requestedPlans = selectedIds(request.planIds);
    if (!requestedHypotheses.length && !requestedPlans.length) throw fault('SHARE_SELECTION_EMPTY', '请选择至少一个假说或方案');
    for (const id of requestedHypotheses) if (!project.hypotheses.some(item => item.id === id)) throw fault('SHARE_ENTITY_NOT_FOUND', `找不到假说 ${id}`);
    for (const id of requestedPlans) if (!project.plans.some(item => item.id === id)) throw fault('SHARE_ENTITY_NOT_FOUND', `找不到方案 ${id}`);

    const includedHypothesisIds = new Set(requestedHypotheses);
    const includedPlanIds = new Set(requestedPlans);
    const allLinks = project.materialLinks || [];
    for (let changed = true; changed;) {
      changed = false;
      for (const plan of project.plans.filter(item => includedPlanIds.has(item.id))) {
        for (const id of collectPlanHypothesisIds(plan, allLinks)) {
          if (!includedHypothesisIds.has(id)) {
            includedHypothesisIds.add(id);
            changed = true;
          }
        }
      }
      const includedHypotheses = project.hypotheses.filter(item => includedHypothesisIds.has(item.id));
      for (const id of planIdsReferencedByHypotheses(includedHypotheses, allLinks, project.plans)) {
        if (!includedPlanIds.has(id)) {
          includedPlanIds.add(id);
          changed = true;
        }
      }
    }

    const hypotheses = project.hypotheses.filter(item => includedHypothesisIds.has(item.id));
    const plans = project.plans.filter(item => includedPlanIds.has(item.id));
    const materialLinks = allLinks.filter(link => includedHypothesisIds.has(link.hypothesisId) &&
      hypotheses.some(hypothesis => (link.targetType === 'node' ? hypothesis.nodes : hypothesis.edges).some(row => row.id === link.targetId)));
    const assetIds = collectAssetRefs(plans);
    const resourceIds = collectLibraryRefs({
      hypotheses,
      plans,
      materialLinks: materialLinks.filter(link => link.sourceKind !== 'plan')
    });
    const warnings = [];

    const resources = [];
    for (const id of resourceIds) {
      const row = (project.resources || []).find(item => item.id === id);
      if (row) resources.push(row);
      else warning(warnings, 'SHARE_RESOURCE_UNRESOLVED', '来源引用未在本课题解析', id);
    }
    const assets = [];
    for (const id of assetIds) {
      const row = (project.assets || []).find(item => item.id === id);
      if (row) {
        assets.push(row);
        warning(warnings, 'SHARE_ASSET_BYTES_EXCLUDED', '自有图片仅包含引用，不含原图；传递原图请使用完整导出', id);
      }
      else warning(warnings, 'SHARE_ASSET_UNRESOLVED', '自有图片引用未在本课题解析', id);
    }

    const primaryHypothesis = requestedHypotheses.length > 0;
    const primaryPlan = requestedPlans.length > 0;
    const type = primaryHypothesis && primaryPlan ? 'bundle' : primaryPlan ? 'plan' : 'hypothesis';
    const payload = {
      hypotheses: sanitize(hypotheses),
      plans: sanitize(plans),
      materialLinks: sanitize(materialLinks),
      resources: sanitize(resources),
      assets: sanitize(assets.map(row => ({
        id: row.id,
        type: row.type,
        title: row.title,
        mimeType: row.mimeType,
        sha256: row.sha256 || row.sourceSha256,
        byteLength: row.byteLength,
        note: row.note,
        availability: 'unavailable'
      })))
    };
    const share = {
      kind: WORKBENCH_SHARE_KIND,
      schemaVersion: WORKBENCH_SHARE_SCHEMA_VERSION,
      appVersion: String(options.appVersion || WORKBENCH_SHARE_APP_VERSION),
      type,
      exportedAt: new Date().toISOString(),
      project: sanitize({ name: project.name || '', question: project.question || '' }),
      payload,
      dependencies: {
        hypothesisIds: hypotheses.map(item => item.id),
        planIds: plans.map(item => item.id)
      },
      warnings
    };
    share.integrity = { algorithm: 'SHA-256', contentHash: await computeHash(share) };
    return share;
  }

  function parseShare(input) {
    let value = input;
    if (typeof value === 'string') {
      try { value = JSON.parse(value); } catch { throw fault('SHARE_INVALID_JSON', '分享文件不是有效 JSON'); }
    }
    if (!isObject(value)) throw fault('SHARE_INVALID_JSON', '分享文件必须是对象');
    S.wbJson(value);
    return M.clone(value);
  }

  async function validateShare(input) {
    const share = parseShare(input);
    if (share.kind !== WORKBENCH_SHARE_KIND) throw fault('SHARE_KIND_UNSUPPORTED', '不是 BREVESS 研究工作台分享文件');
    if (share.schemaVersion !== WORKBENCH_SHARE_SCHEMA_VERSION) {
      throw fault('SHARE_SCHEMA_UNSUPPORTED', `不支持的分享版本 ${share.schemaVersion}`);
    }
    if (!TYPES.includes(share.type)) throw fault('SHARE_TYPE_INVALID', '分享类型无效');
    if (typeof share.exportedAt !== 'string' || Number.isNaN(Date.parse(share.exportedAt))) throw fault('SHARE_INVALID', '分享时间无效');
    if (!isObject(share.payload) || !Array.isArray(share.payload.hypotheses) || !Array.isArray(share.payload.plans) ||
        !Array.isArray(share.payload.materialLinks) || !Array.isArray(share.payload.resources) || !Array.isArray(share.payload.assets)) {
      throw fault('SHARE_INVALID', '分享内容结构无效');
    }
    if (!share.integrity || share.integrity.algorithm !== 'SHA-256' || typeof share.integrity.contentHash !== 'string') {
      throw fault('SHARE_INTEGRITY_REQUIRED', '分享文件缺少完整性校验');
    }
    if (await computeHash(share) !== share.integrity.contentHash) throw fault('SHARE_INTEGRITY_MISMATCH', '分享文件内容与校验值不一致');
    const issues = scanUnsafe(share);
    if (issues.length) throw fault('SHARE_UNSAFE_REFERENCE', '分享文件包含绝对路径、密钥或内嵌二进制', { issues });
    buildProjectFromShare(share);
    return share;
  }

  function collectPlanResourceIds(plans, target = new Map()) {
    for (const plan of plans || []) for (const figure of plan.figures || []) {
      for (const panel of figure.panels || []) if (!target.has(panel.id)) target.set(panel.id, plan.id);
      for (const block of figure.evidenceBlocks || []) if (!target.has(block.id)) target.set(block.id, plan.id);
    }
    return target;
  }

  function applyShare(target, share) {
    const warnings = [];
    const idMap = {
      hypotheses: new Map(), nodes: new Map(), edges: new Map(), plans: new Map(), figures: new Map(),
      panels: new Map(), evidenceBlocks: new Map(), assets: new Map(), resources: new Map(), bindings: new Map(), materialLinks: new Map()
    };
    const assets = (share.payload.assets || []).map(row => {
      const id = M.uid('asset');
      idMap.assets.set(row.id, id);
      // sha256 declares local binary in storage, backup and directory sync.
      // Shares contain references only; retain the source fingerprint separately.
      const asset = { ...M.clone(row), id, originalId: row.id, availability: 'unavailable' };
      if (row.sha256 || row.sourceSha256) asset.sourceSha256 = row.sha256 || row.sourceSha256;
      delete asset.sha256;
      warning(warnings, 'SHARE_ASSET_BYTES_EXCLUDED', '分享文件不含自有图片原件，已保留图片引用；需要原图请导入完整课题备份', row.id);
      return asset;
    });
    const assetsByOriginal = new Map(assets.map(row => [row.originalId, row]));
    const resources = (share.payload.resources || []).map(row => {
      const id = M.uid('source');
      idMap.resources.set(row.id, id);
      return { ...M.clone(row), id, originalId: row.id };
    });
    const resourcesByOriginal = new Map(resources.map(row => [row.originalId, row]));

    const libraryRefs = collectLibraryRefs({
      hypotheses: share.payload.hypotheses,
      plans: share.payload.plans,
      materialLinks: (share.payload.materialLinks || []).filter(link => link.sourceKind !== 'plan')
    });
    for (const originalId of libraryRefs) {
      if (resourcesByOriginal.has(originalId) || idMap.assets.has(originalId)) continue;
      const id = M.uid('source');
      idMap.resources.set(originalId, id);
      const placeholder = {
        id, originalId, type: 'reference', title: null, availability: 'unavailable',
        provenance: { kind: 'shared-reference' }
      };
      resources.push(placeholder);
      resourcesByOriginal.set(originalId, placeholder);
      warning(warnings, 'SHARE_RESOURCE_UNRESOLVED', '分享文件未包含该来源，已保留为不可用引用', originalId);
    }

    const hypothesisSources = share.payload.hypotheses || [];
    const planSources = share.payload.plans || [];
    for (const hypothesis of hypothesisSources) idMap.hypotheses.set(hypothesis.id, M.uid('hypothesis'));
    for (const plan of planSources) idMap.plans.set(plan.id, M.uid('plan'));
    for (const hypothesis of hypothesisSources) {
      const nodeMap = new Map(), edgeMap = new Map();
      for (const node of hypothesis.nodes || []) nodeMap.set(node.id, M.uid('node'));
      for (const edge of hypothesis.edges || []) edgeMap.set(edge.id, M.uid('edge'));
      idMap.nodes.set(hypothesis.id, nodeMap);
      idMap.edges.set(hypothesis.id, edgeMap);
    }
    for (const plan of planSources) {
      const figureMap = new Map(), panelMaps = new Map(), blockMap = new Map();
      for (const figure of plan.figures || []) {
        figureMap.set(figure.id, M.uid('figure'));
        const panelMap = new Map();
        for (const panel of figure.panels || []) panelMap.set(panel.id, M.uid('panel'));
        for (const block of figure.evidenceBlocks || []) blockMap.set(block.id, M.uid('evidence-block'));
        panelMaps.set(figure.id, panelMap);
      }
      idMap.figures.set(plan.id, figureMap);
      idMap.panels.set(plan.id, panelMaps);
      idMap.evidenceBlocks.set(plan.id, blockMap);
    }
    const planResourceMap = new Map();
    for (const plan of planSources) {
      for (const figure of plan.figures || []) {
        const panelMap = idMap.panels.get(plan.id)?.get(figure.id) || new Map();
        const blockMap = idMap.evidenceBlocks.get(plan.id) || new Map();
        for (const panel of figure.panels || []) planResourceMap.set(panel.id, panelMap.get(panel.id));
        for (const block of figure.evidenceBlocks || []) planResourceMap.set(block.id, blockMap.get(block.id));
      }
    }
    const resourceId = id => resourcesByOriginal.get(id)?.id || idMap.assets.get(id) || idMap.resources.get(id) || id;
    const assetId = id => idMap.assets.get(id) || id;
    const nodeId = (hypothesisId, id) => idMap.nodes.get(hypothesisId)?.get(id) || id;
    const edgeId = (hypothesisId, id) => idMap.edges.get(hypothesisId)?.get(id) || id;
    const mapPlanSource = id => planResourceMap.get(id) || (() => {
      warning(warnings, 'SHARE_PLAN_SOURCE_UNRESOLVED', '组图来源未包含在当前分享包中', id);
      return id;
    })();

    const hypotheses = hypothesisSources.map(source => {
      const hypothesis = M.clone(source);
      hypothesis.id = idMap.hypotheses.get(source.id);
      hypothesis.nodes = (source.nodes || []).map(node => ({
        ...M.clone(node),
        id: nodeId(source.id, node.id),
        ...(node.resourceId ? { resourceId: resourceId(node.resourceId) } : {}),
        ...(node.sourceResourceId ? { sourceResourceId: resourceId(node.sourceResourceId) } : {})
      }));
      hypothesis.edges = (source.edges || []).map(edge => {
        const next = M.clone(edge);
        next.id = edgeId(source.id, edge.id);
        next.source = nodeId(source.id, edge.source);
        next.target = nodeId(source.id, edge.target);
        next.papers = (edge.papers || []).map(resourceId);
        next.bindings = (edge.bindings || []).map(binding => {
          const id = M.uid('binding');
          if (binding.id) idMap.bindings.set(binding.id, id);
          return { ...M.clone(binding), id, ...(binding.resourceId ? { resourceId: resourceId(binding.resourceId) } : {}) };
        });
        if (edge.sourceResourceId) next.sourceResourceId = resourceId(edge.sourceResourceId);
        return next;
      });
      if (hypothesis.view?.selection) hypothesis.view.selection = hypothesis.view.selection.map(id =>
        idMap.nodes.get(source.id)?.get(id) || idMap.edges.get(source.id)?.get(id) || id
      );
      return hypothesis;
    });

    const plans = planSources.map(source => {
      const plan = M.clone(source);
      plan.id = idMap.plans.get(source.id);
      plan.hypothesisIds = (source.hypothesisIds || []).map(id => idMap.hypotheses.get(id)).filter(Boolean);
      plan.references = (source.references || []).map(ref => ({ ...M.clone(ref), ...(ref.resourceId ? { resourceId: resourceId(ref.resourceId) } : {}) }));
      plan.figures = (source.figures || []).map(sourceFigure => {
        const figure = M.clone(sourceFigure);
        figure.id = idMap.figures.get(source.id)?.get(sourceFigure.id);
        const panelMap = idMap.panels.get(source.id)?.get(sourceFigure.id) || new Map();
        const blockMap = idMap.evidenceBlocks.get(source.id) || new Map();
        figure.panels = (sourceFigure.panels || []).map(panel => {
          const next = M.clone(panel);
          next.id = panelMap.get(panel.id);
          if (panel.ownAssetId) next.ownAssetId = assetId(panel.ownAssetId);
          next.references = (panel.references || []).map(ref => ({ ...M.clone(ref), ...(ref.resourceId ? { resourceId: resourceId(ref.resourceId) } : {}) }));
          next.links = (panel.links || []).map(link => {
            const hypothesisId = idMap.hypotheses.get(link.hypothesisId);
            const mappedEdgeId = idMap.edges.get(link.hypothesisId)?.get(link.edgeId);
            if (!hypothesisId || !mappedEdgeId) {
              warning(warnings, 'SHARE_PLAN_LINK_UNRESOLVED', 'Panel 关联假说未包含在当前分享包中', link.hypothesisId);
              return null;
            }
            return { ...M.clone(link), hypothesisId, edgeId: mappedEdgeId };
          }).filter(Boolean);
          return next;
        });
        figure.evidenceBlocks = (sourceFigure.evidenceBlocks || []).map(block => ({
          ...M.clone(block),
          id: blockMap.get(block.id),
          panelIds: (block.panelIds || []).map(id => panelMap.get(id)).filter(Boolean)
        }));
        if (figure.view?.selection) figure.view.selection = figure.view.selection.map(id => panelMap.get(id) || id);
        return figure;
      });
      plan.history = [];
      if ((source.history || []).length) warning(warnings, 'SHARE_PLAN_HISTORY_EXCLUDED', '方案历史版本未包含在分享文件中', source.id);
      if (plan.view) {
        plan.view.figureId = idMap.figures.get(source.id)?.get(plan.view.figureId) || null;
        if (plan.view.selection) plan.view.selection = plan.view.selection.map(id => {
          for (const map of idMap.panels.get(source.id)?.values() || []) if (map.has(id)) return map.get(id);
          return idMap.figures.get(source.id)?.get(id) || id;
        });
      }
      return plan;
    });

    const materialLinks = (share.payload.materialLinks || []).map(link => {
      const hypothesisId = idMap.hypotheses.get(link.hypothesisId);
      if (!hypothesisId) return null;
      const targetId = link.targetType === 'node' ? nodeId(link.hypothesisId, link.targetId) : edgeId(link.hypothesisId, link.targetId);
      const next = M.clone(link);
      next.id = M.uid('material-link');
      next.hypothesisId = hypothesisId;
      next.targetId = targetId;
      next.resourceId = link.sourceKind === 'plan' ? mapPlanSource(link.resourceId) : resourceId(link.resourceId);
      return next;
    }).filter(Boolean);

    target.assets.push(...assets);
    target.resources.push(...resources);
    target.hypotheses.push(...hypotheses);
    target.plans.push(...plans);
    target.materialLinks ||= [];
    target.materialLinks.push(...materialLinks);
    S.wbValidateProject(target);
    return {
      project: target,
      warnings,
      idMap,
      created: {
        hypothesisIds: hypotheses.map(item => item.id),
        planIds: plans.map(item => item.id),
        nodeIds: hypotheses.flatMap(item => item.nodes.map(node => node.id)),
        edgeIds: hypotheses.flatMap(item => item.edges.map(edge => edge.id)),
        figureIds: plans.flatMap(item => item.figures.map(figure => figure.id)),
        panelIds: plans.flatMap(item => item.figures.flatMap(figure => figure.panels.map(panel => panel.id))),
        evidenceBlockIds: plans.flatMap(item => item.figures.flatMap(figure => (figure.evidenceBlocks || []).map(block => block.id))),
        materialLinkIds: materialLinks.map(item => item.id)
      }
    };
  }

  function mergeShareIntoProject(target, share) {
    if (!target) throw fault('SHARE_PROJECT_REQUIRED', '没有可接收分享的课题');
    const next = M.clone(target);
    return applyShare(next, share);
  }

  function buildProjectFromShare(share) {
    const project = M.project(share.project?.name || '导入的分享', share.project?.question || '');
    return applyShare(project, share);
  }

  async function importShare(session, input, { destination = 'current' } = {}) {
    const share = await validateShare(input);
    if (destination === 'current') {
      if (!session?.state?.row?.id) throw fault('SHARE_CURRENT_PROJECT_REQUIRED', '当前没有可接收分享的课题');
      let merged;
      await session.edit('导入研究分享', project => {
        merged = mergeShareIntoProject(project, share);
        Object.assign(project, merged.project);
      });
      return { destination, projectId: session.state.row.id, created: merged.created, warnings: merged.warnings };
    }
    if (destination !== 'new') throw fault('SHARE_DESTINATION_INVALID', '导入目标无效');
    const built = buildProjectFromShare(share);
    const row = await session.create(built.project);
    return { destination, projectId: row.id, created: built.created, warnings: built.warnings };
  }

  function shareFileName(type, date = new Date()) {
    const stamp = date.toISOString().replace(/[:.]/gu, '-');
    return `BREVESS-share-${type}-${stamp}.json`;
  }

  return {
    WORKBENCH_SHARE_KIND,
    WORKBENCH_SHARE_SCHEMA_VERSION,
    WORKBENCH_SHARE_APP_VERSION,
    createShare,
    validateShare,
    mergeShareIntoProject,
    buildProjectFromShare,
    importShare,
    shareFileName,
    sanitize
  };
});


;/* native/workbench/reading-agent-ui.js */
/* Human controls and external Agents use the same task service and receipts. */
(()=>{
  'use strict';
  const api=BrevessReadingAgent.createReadingAgentTools(),E=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  async function panel(){
    const dialog=document.createElement('dialog');dialog.className='reading-task-dialog';dialog.innerHTML='<header><h2>阅读任务</h2><button aria-label="关闭">×</button></header><p>选择已打开的论文，解读指定图或完整保存。Agent 发起的任务也在这里显示。</p><div class="reading-task-actions"><button data-load>读取选中网页</button><button data-refresh>刷新列表</button></div><input data-filter type="search" placeholder="筛选已打开的论文" aria-label="筛选网页"><div data-tabs></div><div class="reading-task-actions"><select data-input-mode aria-label="解图输入"><option value="vision">图像与正文</option><option value="text">仅图注与正文</option></select><button data-figures class="primary" disabled>解读选中图并保存</button><button data-save disabled>完整保存选中网页</button></div><p role="status" data-status></p><div data-jobs></div>';
    document.body.append(dialog);dialog.showModal();let closed=false,timer=null;const snapshots=new Map();const tabs=dialog.querySelector('[data-tabs]'),status=dialog.querySelector('[data-status]');
    const message=error=>{status.textContent=error.message||String(error);};
    const invoke=async action=>{try{await action();}catch(error){message(error);}};
    const selected=()=>[...tabs.querySelectorAll('[data-tab]:checked')].map(node=>Number(node.dataset.tab));
    async function refresh(){const result=await api.execute('reading_list_tabs');snapshots.clear();tabs.innerHTML=result.tabs.map(tab=>`<section><label><input type="checkbox" data-tab="${tab.tabId}"> <span>${E(tab.title||tab.url)}</span></label><div data-figures-for="${tab.tabId}"></div></section>`).join('')||'<p>请先打开要处理的论文。</p>';enable();}
    function enable(){const ids=selected();dialog.querySelector('[data-save]').disabled=!ids.length||ids.some(id=>!snapshots.has(id));dialog.querySelector('[data-figures]').disabled=!ids.some(id=>snapshots.has(id)&&tabs.querySelector(`[data-owner="${id}"]:checked`));}
    async function load(){const ids=selected();if(!ids.length)throw Error('请先选择网页。');status.textContent='正在读取论文与图清单…';for(const tabId of ids){const snapshot=await api.execute('reading_inspect',{tabId});snapshots.set(tabId,snapshot);tabs.querySelector(`[data-figures-for="${tabId}"]`).innerHTML=snapshot.figures.map(figure=>`<label class="reading-figure-choice"><input type="checkbox" data-figure="${E(figure.figureId)}" data-owner="${tabId}"><span>${E(figure.label||figure.figureId)} ${E(figure.title)}${figure.completed?' · 已有解图':''}</span></label>`).join('')||'<small>未发现 Figure，可完整保存网页。</small>';}status.textContent='已读取。勾选要解读的图，或直接保存选中网页。';enable();}
    async function start(task){const targets=selected().map(id=>{const snapshot=snapshots.get(id);if(!snapshot)throw Error('请先读取选中网页。');return{...snapshot.binding,...(task==='figures'?{figureIds:[...tabs.querySelectorAll(`[data-owner="${id}"]:checked`)].map(n=>n.dataset.figure)}:{})};}).filter(t=>task!=='figures'||t.figureIds.length);if(!targets.length)throw Error('请至少选择一张图。');const job=await api.execute('reading_start',{requestId:crypto.randomUUID(),task,targets,figureInputMode:dialog.querySelector('[data-input-mode]').value,saveAfter:true});status.textContent='任务已开始，可关闭面板；结果仍会保存。';await jobs();return job;}
    async function jobs(){clearTimeout(timer);const result=await api.execute('reading_status');if(closed)return;const labels={queued:'等待',running:'处理中',completed:'完成',partial:'部分完成',failed:'失败',cancelled:'已取消',interrupted:'已中断'};dialog.querySelector('[data-jobs]').innerHTML=result.jobs.slice(0,8).map(job=>`<article class="reading-job"><strong>${job.task==='figures'?'解图并保存':'完整保存'} · ${labels[job.state]||job.state}</strong>${!['completed','partial','failed','cancelled','interrupted'].includes(job.state)?`<button data-cancel="${E(job.jobId)}">停止</button>`:''}${job.targets.map(target=>`<p>${E(new URL(target.binding.url).pathname)} · ${labels[target.state]||target.state}${target.progress?' · '+Number(target.progress.completedFigures||0)+'/'+Number(target.progress.totalFigures||target.binding.figureIds?.length||0):''}${target.progress?.message?'<br>'+E(target.progress.message):''}${target.progress?.phase?.includes('confirmation')?'<br><button data-open-tab="'+target.binding.tabId+'">打开论文处理提示</button>':''}${target.error?' · '+E(target.error.message):''}${target.saved?'<br><small>本地：'+E(target.saved.relativePath)+(target.saved.complete===false?' · '+(target.saved.offline?.missingResources?.length||0)+' 项资源缺失'+(target.saved.offline?.retainedPrevious?'；保留了旧副本':'；详见阅读包说明'):'')+'</small>':''}</p>`).join('')}</article>`).join('')||'<p class="muted">暂无阅读任务。</p>';if(result.jobs.some(j=>!['completed','partial','failed','cancelled','interrupted'].includes(j.state)))timer=setTimeout(()=>invoke(jobs),2000);}
    dialog.querySelector('header button').onclick=()=>dialog.close();dialog.addEventListener('close',()=>{closed=true;clearTimeout(timer);dialog.remove();});tabs.onchange=enable;
    dialog.querySelector('[data-filter]').oninput=event=>{const query=event.target.value.trim().toLowerCase();for(const section of tabs.querySelectorAll('section'))section.hidden=query&&!section.textContent.toLowerCase().includes(query);};
    dialog.querySelector('[data-load]').onclick=()=>invoke(load);dialog.querySelector('[data-refresh]').onclick=()=>invoke(refresh);dialog.querySelector('[data-save]').onclick=()=>invoke(()=>start('save'));dialog.querySelector('[data-figures]').onclick=()=>invoke(()=>start('figures'));
    dialog.querySelector('[data-jobs]').onclick=event=>{const opener=event.target.closest('[data-open-tab]');if(opener){invoke(async()=>{const tab=await chrome.tabs.update(Number(opener.dataset.openTab),{active:true});await chrome.windows.update(tab.windowId,{focused:true});});return;}const button=event.target.closest('[data-cancel]');if(button)invoke(async()=>{await api.execute('reading_cancel',{jobId:button.dataset.cancel});await jobs();});};await invoke(refresh);await invoke(jobs);
  }
  const mount=document.querySelector('.workbench-more>div');if(mount){const button=document.createElement('button');button.textContent='阅读任务';button.onclick=()=>{button.closest('details').open=false;void panel();};mount.prepend(button);}
  document.addEventListener('click',event=>{const button=event.target.closest('[data-reading-pack]');if(!button)return;button.disabled=true;api.execute('reading_bundle',{workspaceId:button.dataset.readingPack,workspaceGeneration:Number(button.dataset.generation)||1}).then(result=>window.__workbenchRuntime?.toast('已保存阅读包：'+result.directoryName+'/'+result.relativePath+(result.complete?'':'（含离线完整性说明）'))).catch(error=>window.__workbenchRuntime?.toast(error.message)).finally(()=>button.disabled=false);});
})();


;/* native-workbench.js */
/* Use the real workbench, its editing session, canvas and material projection. */
(() => {
 const demo=window.__websiteDemo,d=window.BV_DEMO_DATA;
 const t=value=>BV_I18N.text(value,parent.document.documentElement.lang);
 const start=async()=>{
  const r=window.__workbenchRuntime;if(!r){setTimeout(start,50);return;}
  try{
   if(document.documentElement.hasAttribute('data-bv-fast'))document.getElementById('literature-radar-frame').src=new URL('../fast/literature-radar/index.html?bv='+chrome.runtime.getManifest().version,demo.base).href;
   const M=window.Workbench,p=M.project(t('AlphaFold · 可靠性与验证'),t('如何依据结构预测的置信度安排实验验证？'));
   const h=M.hypothesis(t('从结构预测到实验验证'));
   const narrow=parent.matchMedia('(max-width:760px)').matches;
   h.nodes=[[t('序列与 MSA'),'输入',50,80],[t('预测结构与置信度'),'模型',350,80],[t('实验验证优先级'),'待检验假说',650,80]].map(([label,kind,x,y],i)=>({
     id:M.uid('node'),label,kind:'bio',x:narrow?80:x,y:narrow?35+i*138:y,w:210,h:narrow?64:90,color:['#e3eefb','#dff3eb','#fff1d8'][i]
   }));
   h.edges=[{id:M.uid('edge'),source:h.nodes[0].id,target:h.nodes[1].id,claim:t('提供共进化信息'),condition:t('序列与同源信息'),status:'pending',bindings:[]},{id:M.uid('edge'),source:h.nodes[1].id,target:h.nodes[2].id,claim:t('提出可检验的问题'),condition:t('需要独立实验验证'),status:'pending',bindings:[]}];
   const pl=M.plan(t('结构可靠性验证方案')),f=M.figure(t('从预测到验证'));
   f.question=t('如何独立核对结构预测的适用边界？');
   f.panels=[[t('MSA 深度与精度'),t('按序列信息深度分组'),50],[t('置信度与局部误差'),t('比较置信度和实验结构'),350],[t('实验验证'),t('为低置信区域设计对照'),650]].map(([title,purpose,x],i)=>({
     ...M.panel(title,{x:narrow?80:x,y:narrow?40+144*i:80}),...(narrow?{w:254,h:126}:{}),
     color:h.nodes[i].color,purpose,experiment:t('研究规划示例，非原论文实验结果'),status:'planned'
   }));
   pl.figures=[f];pl.hypothesisIds=[h.id];p.hypotheses=[h];p.plans=[pl];
   // Seed the example through the same paper projection as the material picker.
   const {items}=await r.globalLibraryReader.query({page:1,pageSize:1});
   const entry=items?.[0],doc=entry?.sourceDocuments?.[0];
   if(doc){
     const snapshot=await r.adapter.readWorkspace(doc);
     const rows=M.versionedResources(r.adapter.projectResources(snapshot,SciLLM).resources,entry.title);
     const paper=rows.find(row=>row.type==='paper');
     const figure=rows.find(row=>row.type==='figure'&&/Fig(?:ure)?[. ]*5\b/i.test([row.title,row.data?.figureId,row.source?.figureId].join(' ')));
     if(paper&&figure){
       figure.paperId=paper.id;
       p.resources.push(paper,figure);
       const note=parent.document.documentElement.lang==='en'?'Fig. 5a compares prediction accuracy across MSA depths.':'Fig. 5a 比较不同 MSA 深度下的预测精度。';
       p.materialLinks=[M.materialLink({hypothesisId:h.id,targetType:'edge',targetId:h.edges[0].id,materialType:'figure',sourceKind:'library',resourceId:figure.id,sourceSnapshot:figure.source,stance:'neutral',note})];
       f.panels[0].references=[{resourceId:figure.id,borrow:'实验设计',note,sourceSnapshot:structuredClone(figure.source)}];
     }
   }
   await r.session.create(p);await r.navigate({mode:'hypothesis',hypothesisId:h.id});
   r.ui.view={zoom:.8,x:20,y:60,selection:[]};r.ui.inspectorCollapsed=true;r.render();
   await r.loadGlobalLibrary();
   demo.receiveReading=async reading=>{
     demo.reading=structuredClone(reading);await r.loadGlobalLibrary();
     if(r.ui.materialPaperEntry)await r.loadMaterialPaper(r.ui.materialPaperEntry);
     if (reading.figures?.length||reading.annotations?.length||Object.keys(reading.notes||{}).length||reading.chat?.length) r.toast(t('论文、图解与阅读记录已更新到体验文献库'));
   };
   addEventListener('message',e=>{if(e.source!==parent||e.origin!==location.origin||e.data?.source!=='brevess-website')return;const m=e.data;
     if(m.type==='reading')void demo.receiveReading(m.reading);
     if(m.type==='language'){SciLLM.setInterfaceLanguage(m.language,document);document.getElementById('literature-radar-frame')?.contentWindow?.postMessage(m,location.origin);}
     if(m.type==='module')document.querySelector(`[data-action="mode-${m.module}"]`)?.click();
   });
   // Browser-only services and account actions are deliberately kept outside this demo.
   document.addEventListener('click',e=>{
     const a=e.target.closest('a');if(a?.href===d.source){e.preventDefault();demo.send('jump',{id:'abstract'});}
     const action=e.target.closest('[data-action]')?.dataset.action;
     if(action?.startsWith('mode-')){demo.send('workbench-module',{module:action.slice(5)});if(action==='mode-figure'&&!parent.matchMedia('(max-width:760px)').matches)requestAnimationFrame(()=>document.querySelector('[data-action=fit]')?.click());}
   });
   const status=document.getElementById('save-status');
   const updateStatus=()=>{const label=t('体验中 · 仅本页保存');if(status&&status.textContent!==label)status.textContent=label;const title=t('刷新页面将重置示例；不会写入已安装插件或本地文件夹。');if(status&&status.title!==title)status.title=title;};
   document.addEventListener('brevess-demo-languagechange',updateStatus);
   new MutationObserver(updateStatus).observe(status,{childList:true});updateStatus();
   document.querySelector('[data-action=mode-radar]').click();
   demo.ready=true;BV_I18N.activate();demo.send('ready',{surface:'workbench'});
  }catch(e){demo.errors.push(e.stack);console.error(e);}
 };void start();
})();

