(function(root,factory) {
  const policy = typeof module === 'object' && module.exports ? require('./web-retention-policy.js') : root.BrevessWebRetention;
  const api = factory(policy);
  if (typeof module === 'object' && module.exports) module.exports = api;
  Object.assign(root.BrevessWebRetention ||= {},api);
})(globalThis, function(policy) {
  'use strict';
  const alarm = 'brevess:web-retention-v1';
  const noteStore = 'sciLiteratureNotesV1';
  const error = code => { throw Object.assign(new Error(code), {code}); };
  const requireCurrent = value => { if (!value) error('WORKSPACE_DELETION_CONFLICT'); };
  const noteKey = raw => String(raw || '').normalize('NFKC').trim().slice(0,800);
  function messageFor(code) {
    if (code === 'DIRECTORY_PARTIAL_CLEANUP') return '浏览器主记录已保留，本地目录可能只清理了一部分，请核对后重试。';
    if (code === 'DIRECTORY_PERMISSION_REQUIRED') return '请先授权本地目录后重试。';
    if (code === 'DIRECTORY_SYNC_UNRESOLVED') return '资料正在同步或存在冲突，已保留。';
    if (code?.startsWith('WORKSPACE_OPEN_TAB_')) return '网页仍在使用，请关闭相关标签后重试。';
    if (code?.includes('CONFLICT')) return '资料已更改，请刷新清单后重试。';
    return '清理未完成，请刷新后重试。';
  }
  async function digest(value) {
    const hash = await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(value)));
    return Array.from(new Uint8Array(hash), byte=>byte.toString(16).padStart(2,'0')).join('');
  }
  const docOwner = doc => ({workspaceId:'visit:' + doc.documentId, canonicalUrl:doc.canonicalUrl,
    title:doc.title, doi:doc.doi, paperWorkspaceId:doc.paperWorkspaceId, lastAccessedAt:doc.lastUsedAt, updatedAt:doc.updatedAt,
    webRetention:doc.temporary ? 'visit-v1' : undefined, documentOnly:true});
  const projection = owner => ({title:owner.title || '',canonicalUrl:owner.canonicalUrl || '',
    directoryName:owner.directoryName || '',aliases:owner.aliases || [],revision:owner.revision || '',
    memoryNeedsRebuild:Boolean(owner.memoryNeedsRebuild)});
  const turnProjection = turns => turns.map(t => ({turnId:t.turnId,revision:t.revision}));
  const visible = (book,keys) => keys.filter(key => Object.hasOwn(book,key)).map(key => [key,book[key]]);
  const inspected = ['article/structure.json','annotations/paragraph-notes.json','reading/web-page.json',
    'legacy/archive.json','annotations/highlights.json','annotations/figure-images.json',
    'annotations/abbreviations.json','figures/workspace-draft.json','figures/supplemental/index.json'];
  function create({browser, store, documents, api, directory, catalog, projects, usage, coordinate, safety,
    withNoteDeletion, active, withDocumentLock, now = Date.now}) {
    const local = browser.storage.local;
    const cursor = 'brevessWebExpiryOffsetV1';
    const days = async () => {
      const current = (await local.get(policy.preference))[policy.preference];
      if (current !== undefined && !policy.validDays(current)) error('WEB_RETENTION_INVALID_DAYS');
      return current ?? policy.DEFAULT_DAYS;
    };
    const tabs = () => safety.queryWorkspaceTabs(browser);
    const open = (owner, all) => all.some(tab => safety.isOpenWorkspaceTab(tab, owner, api, browser.runtime.getURL('')));
    async function readLinks() {
      const [library, projectList] = await Promise.all([catalog(),projects()]);
      return policy.links(library, projectList, api.normalizeWorkspaceCanonicalUrl);
    }
    const notes = async () => (await local.get(noteStore))[noteStore]?.entries || {};

    async function context({automatic=false, wanted=null} = {}) {
      const [owners, index, period] = await Promise.all([store.listWorkspaces(), documents.webVisitIndex({measure:!automatic}), days()]);
      const byId = new Map(index.map(doc => [doc.documentId,doc]));
      const byUrl = new Map();
      for (const owner of owners) {
        if (!byUrl.has(owner.canonicalUrl)) byUrl.set(owner.canonicalUrl,[]);
        byUrl.get(owner.canonicalUrl).push(owner);
      }
      const possible = owners.filter(policy.webOwner);
      for (const doc of index) if (!byUrl.has(doc.canonicalUrl) && policy.isWeb(doc.canonicalUrl) && !doc.linked) possible.push(docOwner(doc));
      const eligible = possible.filter(owner => (!wanted || wanted.has(owner.workspaceId)) &&
        (!automatic || policy.due(owner,period,now())));
      if (!eligible.length) return {rows:[],warnings:[],days:period};
      const [protectedByLibrary, all, book, status] = await Promise.all([readLinks(),tabs(),notes(),directory.status()]);
      const warnings = new Set(), rows = [];
      if (!['granted','unconfigured'].includes(status.permission)) warnings.add('本地目录不可用，部分资料暂时无法清理。');
      if (status.conflictCount) warnings.add('部分资料正在同步或存在冲突，已保留。');
      for (const owner of eligible) {
        try {
          if (protectedByLibrary(owner)) continue;
          const row = await prepare(owner, {all,byId,byUrl,book});
          if (!row || row.doc?.linked || row.doc && protectedByLibrary({...owner,doi:row.doc.doi})) continue;
          if (automatic && !expired(row,period)) continue;
          rows.push(row);
        } catch { warnings.add('部分资料无法完整核对，已保留。'); }
      }
      return {days:period, rows, warnings:[...warnings]};
    }

    async function prepare(owner, {all,byId,byUrl,book,liveId,tabUrl}) {
      const values = {};
      await Promise.all(inspected.filter(path => Object.hasOwn(owner.assetSummaryByPath || {},path)).map(async path => {
        const asset = await store.getAsset(owner.workspaceId,path);
        requireCurrent(asset && (asset.workspaceGeneration || 1) === (owner.workspaceGeneration || 1));
        values[path] = asset.content;
      }));
      const source = values['article/structure.json'], legacy = values['legacy/archive.json'];
      if (/^pdf-(native|workspace)$/.test(source?.publisherFamily || source?.adapterId) ||
          values['reading/web-page.json']?.snapshot?.researchOwner) return null;
      const documentId = owner.documentOnly ? owner.workspaceId.slice(6) :
        source?.documentId || legacy?.documentId || liveId;
      if (values['reading/web-page.json']?.turns?.some(turn => turn.mode === 'multi')) return null;
      if (source?.documentId && liveId && source.documentId !== liveId) error('WORKSPACE_DOCUMENT_IDENTITY_CONFLICT');
      const doc = byId.get(documentId);
      if (doc && (doc.canonicalUrl !== owner.canonicalUrl ||
          doc.paperWorkspaceId && doc.paperWorkspaceId !== owner.workspaceId && !owner.documentOnly)) error('WORKSPACE_DOCUMENT_IDENTITY_CONFLICT');
      const shared = (byUrl.get(owner.canonicalUrl)?.length || 0) > 1;
      const keys = [...new Set([owner.workspaceId,documentId,source?.documentHash,legacy?.documentHash,doc?.documentHash,
        ...(!shared ? [owner.canonicalUrl,tabUrl] : [])].filter(Boolean).map(noteKey))];
      const relatedNotes = visible(book,keys);
      const item = policy.describe(owner,{values,doc,note:relatedNotes.length,open:open(owner,all) || Boolean(active?.(owner.canonicalUrl))});
      item.revision = await digest([item,projection(owner),owner.workspaceGeneration, owner.storageRevision,
        owner.createdAt,owner.lastAccessedAt,owner.updatedAt,owner.webRetention,doc,relatedNotes]);
      return {item, owner, doc, keys, relatedNotes, shared, documentId, documentHash:source?.documentHash, generic:Boolean(values['reading/web-page.json'])};
    }
    function expired(row,period) {
      return !row.item.open && row.item.category === 'temporary' && !row.item.types.includes('其他资料') &&
        (!row.doc || row.doc.temporary) && policy.due(row.owner,period,now()) &&
        row.item.lastUsedAt <= now()-period*policy.DAY;
    }

    async function getTurns(id) {
      const result = [];
      let afterSequence = 0;
      for (;;) {
        const page = await store.pageTurns(id,{afterSequence,limit:1000});
        result.push(...page.items);
        if (!page.hasMore) return result;
        requireCurrent(page.nextSequence > afterSequence);
        afterSequence = page.nextSequence;
      }
    }

    async function remove(row, {automatic=false, tab=null, liveOwner=null, secondary=false} = {}) {
      const {owner,doc,documentId,keys,item} = row;
      const id = owner.workspaceId;
      const target = liveOwner || owner;
      const generation = target.workspaceGeneration || 1;
      const control = {workspace:target, tabId:tab?.id,coordinationId:crypto.randomUUID()};
      const notify = action => coordinate(action,target.workspaceId,generation,undefined,control);
      async function guard() {
        if (active?.(owner.canonicalUrl)) error('WORKSPACE_OPEN_TAB_TASK');
        if (tab) {
          const latest = await browser.tabs.get(tab.id);
          if (!latest.active || latest.pendingUrl || latest.url !== tab.url || latest.windowId !== tab.windowId) error('WEB_CONTEXT_CHANGED');
        } else {
          if (open(owner,await tabs())) error('WORKSPACE_OPEN_TAB_BUSY');
          const protectedByLibrary = await readLinks();
          requireCurrent(!protectedByLibrary(owner) && !(doc?.doi && protectedByLibrary({...owner,doi:doc.doi})));
          if (automatic) requireCurrent(expired(row,await days()));
        }
        if (doc) {
          const current = await documents.getDocument(doc.documentId);
          requireCurrent(current && current.revision === doc.revision && current.updatedAt === doc.updatedAt &&
            !current.sourceIdentity && !current.crossFormatLinks?.length && current.sourceRoleEvidence !== 'user-confirmed-v1');
        }
        requireCurrent(JSON.stringify(visible(await notes(), keys)) === JSON.stringify(row.relatedNotes));
      }
      let warning = '';
      const commit = async () => {
        await guard();
        const [assets, turns] = owner.documentOnly ? [[],[]] : await Promise.all([store.listAssets(id),getTurns(id)]);
        if (automatic && assets.some(a=>policy.durableAction(a.relativePath,a.content))) error('WORKSPACE_DELETION_CONFLICT');
        let lock;
        try {
          if (!owner.documentOnly) {
            lock = await store.beginWorkspaceDeletion(id, {expectedWorkspaceGeneration:owner.workspaceGeneration,
              expectedStorageRevision:owner.storageRevision || 0, expectedContentHash:owner.contentHash,
              expectedWorkspaceMetadata:projection(owner), expectedTurnRevisions:turnProjection(turns), webSnapshot:owner});
          }
          const record = doc ? await documents.getDocument(documentId) : null;
          await directory.removeWebWorkspace(owner,{assets, turns, automatic, documentId, record,
            documentOnly:owner.documentOnly, assertCurrent:guard});
          if (owner.documentOnly) await store.removeWebDocument(doc);
          else requireCurrent(await store.finalizeWorkspaceDeletion(id,lock.tombstoneId,
            {workspaceGeneration:owner.workspaceGeneration, webDocument:doc}));
          control.committed = true;
        } catch (failure) {
          if (lock) await store.rollbackWebDeletion(owner,lock.tombstoneId);
          throw failure;
        }
      };
      let finished = false;
      try {
        if (!tab && item.open) error('WORKSPACE_OPEN_TAB_BUSY');
        if (tab && !secondary) safety.assertPreparedTabs(await notify('prepareExternalArticleWorkspaceDeletion'));
        const run = () => withNoteDeletion(keys,commit);
        try {
          if (documentId && withDocumentLock) await withDocumentLock(documentId,run);
          else await run();
        } catch (failure) {
          if (!control.committed) throw failure;
          warning = '主记录已清除，部分附属记录未能清理，请检查本地存储。';
        }
        const result = tab && !secondary && await notify('finalizeExternalArticleWorkspaceDeletion').catch(()=>({failed:1}));
        finished = !result?.failed;
        try {
          await safety.removeHeadingEdits?.(browser,owner,documentId,row.documentHash,tab?.url);
          await usage.clearDocument({documentKey:id,...(!row.shared ? {canonicalUrl:owner.canonicalUrl} : {})});
        }
        catch { warning = '主记录已清除，部分附属记录未能清理，请检查本地存储。'; }
        return {deleted:true,wholePage:true,needsReload:Boolean(result?.failed),...(warning ? {warning} : {})};
      } finally {
        if (tab && !secondary && !finished) await notify('resumeExternalArticleWorkspaceDeletion').catch(()=>{});
      }
    }

    async function clearCurrent({tab,live,owner,legacy}) {
      const target = owner || live.workspace;
      requireCurrent(policy.webOwner(target));
      const [all,index,book] = await Promise.all([store.listWorkspaces(),documents.webVisitIndex(),notes()]);
      const byId = new Map(index.map(doc => [doc.documentId,doc]));
      const liveId = live.archiveIdentity?.documentId;
      const doc = byId.get(liveId);
      if (!owner && !doc && !legacy?.owner) return {deleted:true,wholePage:true,alreadyMissing:true};
      const byUrl = new Map([[target.canonicalUrl, all.filter(w=>w.canonicalUrl===target.canonicalUrl)]]);
      const primary = owner || (doc ? docOwner(doc) : legacy.owner);
      const row = await prepare(primary,{all:[tab],byId,byUrl,book,liveId,tabUrl:tab.url});
      if (!row || row.doc?.linked) error('WORKSPACE_DOCUMENT_IDENTITY_CONFLICT');
      const result = await remove(row,{tab,liveOwner:target});
      if (legacy?.owner && legacy.owner.workspaceId !== primary.workspaceId) {
        try {
          const other = await prepare(legacy.owner,{all:[tab],byId,byUrl,book:await notes()});
          requireCurrent(other?.generic && !other.doc);
          const receipt = await remove(other,{tab,secondary:true});
          if (receipt.warning) result.warning = receipt.warning;
        } catch { result.warning = '主记录已清除，旧网页记录仍保留，请在设置中检查。'; }
      }
      return result;
    }
    async function batch(items,automatic=false) {
      const wanted = items && new Map(items.map(item=>[item.workspaceId,item.revision]));
      const {rows} = await context({automatic,wanted});
      if (automatic) rows.sort((a,b) => a.item.lastUsedAt-b.item.lastUsedAt || a.item.workspaceId.localeCompare(b.item.workspaceId));
      const lookup = new Map(rows.map(row=>[row.item.workspaceId,row]));
      const result = {deleted:0,skipped:[]};
      const ids = [...(wanted || lookup).keys()];
      // Retain a numeric position only. A group of conflicted directories
      // must not prevent later pages from ever reaching the cleanup pass.
      let offset = 0;
      if (automatic && ids.length > 20) {
        const saved = (await local.get(cursor))[cursor];
        offset = Number.isSafeInteger(saved) && saved > 0 ? saved % ids.length : 0;
      }
      const batchIds = automatic ? ids.slice(offset,offset+20) : ids;
      for (const workspaceId of batchIds) {
        const row = lookup.get(workspaceId);
        try {
          requireCurrent(row && (automatic || wanted.get(workspaceId) === row.item.revision));
          const receipt = await remove(row,{automatic});
          if (receipt.warning) (result.warnings ||= []).push({workspaceId,message:receipt.warning});
          result.deleted++;
        } catch (failure) { result.skipped.push({workspaceId,message:messageFor(failure.code)}); }
      }
      if (automatic && ids.length > 20) {
        const position = offset + batchIds.length >= ids.length ? 0 : offset + result.skipped.length;
        await local.set({[cursor]:position});
      }
      return result;
    }
    let pending = Promise.resolve();
    function series(job) {
      const next = pending.then(job,job);
      pending = next.catch(()=>{});
      return next;
    }
    async function handle(message,sender) {
      if (sender?.id !== browser.runtime.id || sender.frameId !== 0 ||
          sender.url?.split(/[?#]/)[0] !== browser.runtime.getURL('options.html')) error('WEB_RETENTION_FORBIDDEN');
      switch (message?.type) {
        case 'WEB_RETENTION_GET': return {days:await days()};
        case 'WEB_RETENTION_SET':
          if (!policy.validDays(message.days)) error('WEB_RETENTION_INVALID_DAYS');
          await local.set({[policy.preference]:message.days});
          return {days:message.days};
        case 'WEB_RETENTION_LIST': {
          const data = await context();
          return {days:data.days, warnings:data.warnings,items:data.rows.map(row=>row.item).sort((a,b)=>a.lastUsedAt-b.lastUsedAt)};
        }
        case 'WEB_RETENTION_DELETE': {
          const items = message.items;
          if (message.confirmed !== true || !Array.isArray(items) || !items.length || items.length > 20 ||
              items.some(item=>!item?.workspaceId || typeof item.revision !== 'string') ||
              new Set(items.map(item=>item.workspaceId)).size !== items.length) error('WEB_RETENTION_CONFIRMATION_REQUIRED');
          return series(()=>batch(items));
        }
        default: error('WEB_RETENTION_INVALID');
      }
    }
    const sweep = () => series(()=>batch(null,true));
    function install() {
      const ensureAlarm = async () => {
        if (!await browser.alarms.get(alarm)) await browser.alarms.create(alarm,{delayInMinutes:10,periodInMinutes:360});
      };
      browser.alarms.onAlarm.addListener(event => {
        if (event.name === alarm) api.keepAliveUntil(sweep(),browser).catch(()=>{});
      });
      ensureAlarm().catch(()=>{});
    }
    return {install,handle,sweep,clearCurrent:input=>series(()=>clearCurrent(input))};
  }
  return {create,alarm};
});
