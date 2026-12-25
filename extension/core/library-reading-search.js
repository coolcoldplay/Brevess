(function(root,factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  Object.assign(root.SciLLM ||= {},api);
})(globalThis, function() {
  'use strict';
  const fields = ['navigation','highlights','figures','chat','notes','annotations','remarks',
    'fulltext','abstract','method','caption'];
  const normalize = value => String(value ?? '').normalize('NFKC').replace(/\s+/gu,' ').trim();
  const fail = code => { throw Object.assign(new Error(code),{code}); };
  const cleanKey = key => String(key || '').normalize('NFKC').trim().slice(0,800);
  const current = (owner,row) => (!row.workspaceId || row.workspaceId === owner.workspaceId) &&
    (row.workspaceGeneration || 1) === (owner.workspaceGeneration || 1);
  const keyOf = row => [row.workspaceGeneration || 1, row.storageRevision, row.updatedAt, row.contentHash,
    Boolean(row.deletionPending)].join('|');

  // Never feed binary originals, provider traces, HTML snapshots or retry ledgers
  // into text search. In particular these blobs need not cross the IDB boundary.
  function selectAssets(wanted) {
    const any=(...names)=>names.some(key=>wanted.has(key));
    const text=any('navigation','fulltext','abstract','method','caption','figures','highlights','annotations','remarks','notes');
    const figures=any('figures','caption','chat');
    const annotations=any('highlights','annotations','remarks','notes');
    return path=>{
      if (['article/structure.json','legacy/archive.json','reading/web-page.json'].includes(path)) return true;
      if (wanted.has('chat') && path==='chat/index.json') return true;
      if (wanted.has('notes') && path==='annotations/literature-note.json') return true;
      if (annotations && path==='annotations/highlights.json') return true;
      if ((annotations || wanted.has('navigation')) && path==='annotations/paragraph-notes.json') return true;
      if (wanted.has('navigation') && ['ui/state.json','annotations/abbreviations.json'].includes(path)) return true;
      if (text && /^(?:article\/paragraphs|analysis\/full-analysis|translations\/body|pdf\/document)\.json$/.test(path)) return true;
      if (any('navigation','abstract') && /^(article|pdf)\/bibliography\.json$/.test(path)) return true;
      return figures && /^(?:figures\/(?:inventory|workspace-draft|supplemental\/[^/]+)|logic-maps\/[^/]+|pdf\/figure-caption\/[^/]+|analysis\/cross-figure-logic|annotations\/figure-images)\.json$/.test(path);
    };
  }
  const libraryMetadataAsset = path => /^(?:article\/(?:structure|bibliography|paragraphs)|pdf\/(?:document|bibliography)|reading\/web-page|annotations\/(?:highlights|paragraph-notes|literature-note|library-save-events|library-tags)|figures\/(?:inventory|supplemental\/[^/]+))\.json$/.test(path) ||
    path === 'article/offline-snapshot.html';

  function searchRows(rows, request, identity) {
    const {query,exact,wanted} = request;
    // Keep an example for each hit field before filling remaining snippet slots.
    const coverage = new Set(), found = new Map(), extra = [];
    for (const row of rows) {
      if (!fields.includes(row.scope) || typeof row.text !== 'string') continue;
      coverage.add(row.scope);
      if (!wanted.has(row.scope) || found.has(row.scope) && extra.length >= 12) continue;
      const text = normalize(row.text), lower = text.toLowerCase();
      const position = exact ? (lower === query ? 0 : -1) : lower.indexOf(query);
      if (position === -1) continue;
      const start = Math.max(0,position - 68), end = Math.min(text.length,position + Math.min(query.length,256) + 108);
      const hit = {...identity,scope:row.scope,label:normalize(row.label).slice(0,180),
        text:(start ? '…' : '') + text.slice(start,end) + (end < text.length ? '…' : '')};
      if (!found.has(row.scope)) found.set(row.scope,hit);
      else if (extra.length < 12 && hit.text !== found.get(row.scope).text) extra.push(hit);
    }
    return {coverage:[...coverage],hitScopes:[...found.keys()],snippets:[...found.values(),...extra].slice(0,12)};
  }

  async function loadTurns(store,owner) {
    const turns = [];
    let afterSequence = 0;
    for (;;) {
      const row = await store.pageTurns(owner.workspaceId,{afterSequence,limit:500});
      for (const turn of row.items) if (current(owner,turn)) turns.push(turn);
      if (!row.hasMore) return turns;
      if (!(row.nextSequence > afterSequence)) fail('LIBRARY_CATALOG_SOURCE_CHANGED');
      afterSequence = row.nextSequence;
    }
  }

  function indexBy(rows,key) {
    const indexed = new Map();
    for (const row of rows) {
      if (!row[key]) continue;
      if (!indexed.has(row[key])) indexed.set(row[key],[]);
      indexed.get(row[key]).push(row);
    }
    return indexed;
  }
  async function searchLibraryReadings({store,documents,local,collect}, options) {
    const raw = options?.scopes, query = normalize(options?.query).toLowerCase();
    if (typeof options?.query !== 'string' || !query || options.query.length > 4000 ||
        !Array.isArray(raw) || !raw.length || raw.length > fields.length || !raw.every(field => fields.includes(field)) ||
        new Set(raw).size !== raw.length || !['contains','exact'].includes(options.operator)) fail('LIBRARY_CATALOG_QUERY_INVALID');
    const wanted = new Set(raw);
    const textAsset = selectAssets(wanted);
    const request = {query,exact:options.operator === 'exact',wanted};
    const needDocuments = raw.some(scope=>['annotations','remarks','highlights','notes'].includes(scope));
    const [owners,index,saved] = await Promise.all([store.listWorkspaces(),
      needDocuments ? documents.listLibraryAnnotations() : [],
      wanted.has('notes') ? local.get('sciLiteratureNotesV1') : {}]);
    const book = saved?.sciLiteratureNotesV1?.entries || {};
    const byId = new Map(index.map(row=>[row.documentId,row]));
    const byOwner = indexBy(index,'paperWorkspaceId'), byHash = indexBy(index,'documentHash');
    const byUrl = indexBy(index,'canonicalUrl'), ownersAt = indexBy(owners,'canonicalUrl');
    const seen = new Set(), hits = [], standalone = [];
    async function readDocument(summary) {
      const doc = await documents.getDocument(summary.documentId);
      if (!doc || doc.revision !== summary.revision || doc.updatedAt !== summary.updatedAt) fail('LIBRARY_CATALOG_SOURCE_CHANGED');
      return doc;
    }
    function noteRows(keys) {
      return [...new Set(keys.map(cleanKey))].filter(key=>key && Object.hasOwn(book,key)).map(key=>book[key]);
    }
    async function scan(owner) {
      const id = owner.workspaceId;
      const [assets,turns] = await Promise.all([
        store.listAssets(id,textAsset).then(rows=>rows.filter(row=>textAsset(row.relativePath) && current(owner,row))),
        wanted.has('chat') ? loadTurns(store,owner) : []
      ]);
      const source = assets.find(row=>row.relativePath==='article/structure.json')?.content;
      const legacy = assets.find(row=>row.relativePath==='legacy/archive.json')?.content;
      const pdf = assets.find(row=>row.relativePath==='pdf/document.json')?.content;
      const uniqueUrl = ownersAt.get(owner.canonicalUrl)?.length === 1 && owner.canonicalUrl;
      const keys = [id,source?.documentId,legacy?.documentId,source?.documentHash,legacy?.documentHash,
        pdf?.originalDocumentHash,uniqueUrl];
      const linked = new Set(byOwner.get(id) || []);
      for (const key of keys.filter(Boolean)) {
        const one = byId.get(key);
        if (one) linked.add(one);
        for (const row of byHash.get(key) || []) {
          if (!row.canonicalUrl || row.canonicalUrl === owner.canonicalUrl || pdf) linked.add(row);
        }
      }
      if (uniqueUrl && !pdf && !source?.documentId && !legacy?.documentId) {
        for (const row of byUrl.get(uniqueUrl) || []) if (row.sourceFormat==='html') linked.add(row);
      }
      const related = [];
      for (const row of linked) {
        if (row.paperWorkspaceId && row.paperWorkspaceId !== id) continue;
        seen.add(row.documentId);
        keys.push(row.documentId,row.documentHash);
        // Even an empty document is authoritative after deleting its last mark.
        related.push(row.annotationCount === 0 ? {...row,annotations:[]} : await readDocument(row));
      }
      const rows = collect({workspace:owner,assets,turns,documents:related,notes:noteRows(keys)});
      const result = searchRows(rows,request,{sourceWorkspaceId:id,sourceLabel:pdf || owner.assetSummaryByPath?.['pdf/document.json'] ? 'PDF' : 'HTML'});
      hits.push({workspaceId:id,...result});
    }
    const queue = owners.filter(owner=>!owner.deletionPending);
    let next = 0;
    // A small number of simultaneous read transactions keeps large libraries
    // from materializing all Figure drafts and turn histories at once.
    await Promise.all(Array.from({length:Math.min(3,queue.length)},async()=>{
      while(next < queue.length) await scan(queue[next++]);
    }));
    for (const row of index) {
      if (seen.has(row.documentId) || row.paperWorkspaceId || row.sourceFormat !== 'html' ||
          !/^https?:\/\//i.test(row.canonicalUrl) || ownersAt.has(row.canonicalUrl)) continue;
      const notes = noteRows([row.documentId,row.documentHash,row.canonicalUrl]);
      if (row.annotationCount === 0 && !notes.length) continue;
      const doc = await readDocument(row);
      const rows = collect({workspace:{},assets:[],turns:[],documents:[doc],notes});
      const match = searchRows(rows,request,{sourceLabel:'HTML'});
      if (match.hitScopes.length) standalone.push({paperId:'document:'+row.documentId,
        title:row.title || row.canonicalUrl,url:row.canonicalUrl,updatedAt:row.updatedAt,...match});
    }
    const revisions = new Map((await store.listWorkspaces()).map(row=>[row.workspaceId,keyOf(row)]));
    if (queue.some(row=>revisions.get(row.workspaceId)!==keyOf(row))) fail('LIBRARY_CATALOG_SOURCE_CHANGED');
    // No disk index, access-time update or mutation. Only matching fragments
    // from this request leave the worker.
    return {hits,standalone};
  }
  return {searchLibraryReadings,libraryMetadataAsset};
});
