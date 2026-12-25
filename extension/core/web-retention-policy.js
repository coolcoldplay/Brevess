(function(root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.BrevessWebRetention = Object.assign(root.BrevessWebRetention || {}, api);
})(globalThis, function() {
  'use strict';
  const DAY = 86400000;
  const DEFAULT_DAYS = 7;
  const preference = 'brevessTemporaryWebDaysV1';
  const validDays = days => Number.isSafeInteger(days) && days >= 1 && days <= 365;
  const isWeb = url => /^https?:\/\//i.test(url || '') && !/\.pdf(?:[?#]|$)/i.test(url);
  const moment = date => Number.isFinite(date) ? date : Date.parse(date) || 0;
  const lastUse = owner => Math.max(...[owner.createdAt, owner.updatedAt, owner.lastAccessedAt].map(moment));
  const size = value => Math.max(0, Number(value) || 0);
  const hasNotes = value => typeof value === 'string' ? Boolean(value.trim()) :
    Array.isArray(value) ? value.length > 0 : Boolean(value && Object.keys(value).length);
  const notePath = path => /^(?:notes|literature-notes)\/|^annotations\/literature-note\.json$/.test(path);

  // The Figure draft stores figures and panels by ID, including empty
  // review fields. A human edit that clears a field is itself a decision.
  function reviewedFigure(value) {
    if (!value || typeof value !== 'object') return false;
    if (Array.isArray(value.knowledge) && value.knowledge.some(r=>r?.editedAt>0)) return true;
    if (value.humanReviewed === true || value.provenance === 'manual' ||
        value.evidenceClassSource === 'manual' || value.manualEvidenceArchive?.length ||
        value.annotations?.length || hasNotes(value.notes) || hasNotes(value.manualEdits) ||
        (typeof value.note === 'string' ? value.note.trim() :
          value.note?.editedAt > 0 || String(value.note?.value || '').trim())) return true;
    return Object.values(value).some(reviewedFigure);
  }

  // Empty placeholders are part of normal autosave. Only deliberate edits,
  // explicit saves or a collection promote an unclassified web visit.
  function durableAction(path, value) {
    if (['annotations/library-save-events.json','article/offline-snapshot.html','article/paragraphs.json'].includes(path)) return true;
    if (path === 'annotations/highlights.json') return Boolean(value?.annotations?.length ||
      value?.highlightDistribution?.totalHighlights > 0 || value?.activeEngine);
    if (path === 'annotations/paragraph-notes.json') return hasNotes(value?.notes);
    if (path === 'reading/web-page.json') return Boolean(value?.pageSnapshot || value?.annotations?.length || hasNotes(value?.notes));
    if (path === 'annotations/figure-images.json') return Boolean(value?.annotations?.length || value?.items?.length ||
      value?.records?.some(item => item.objects?.length));
    if (path === 'annotations/abbreviations.json') return Boolean(value?.manualEntries?.length || value?.excludedKeys?.length ||
      Object.values(value?.translations || {}).some(item => item?.origin === 'manual' || item?.definitionOrigin === 'manual'));
    if (path === 'annotations/library-tags.json') return true;
    if (path === 'figures/workspace-draft.json' || path === 'figures/inventory.json') return reviewedFigure(value);
    if (path === 'figures/supplemental/index.json') return Boolean(value?.materials?.length || value?.items?.length);
    return notePath(path) || /^analysis\/manual-annotations\./.test(path);
  }

  function webOwner(owner) {
    return Boolean(owner && !owner.deletionPending && isWeb(owner.canonicalUrl) &&
      !Object.keys(owner.assetSummaryByPath || {}).some(path => /^pdf\//.test(path)));
  }
  function temporary(owner) {
    return owner?.webRetention === 'visit-v1' && webOwner(owner);
  }
  function due(owner, days, now) {
    const used = lastUse(owner);
    return temporary(owner) && validDays(days) && used > 0 && used <= now - days * DAY;
  }

  function links(catalog, projects, canonical) {
    if (!Array.isArray(catalog?.entries) || !Array.isArray(projects)) throw Error('WEB_RETENTION_LINKS_UNAVAILABLE');
    const protectedIds = new Set(), urls = new Set();
    function collect(value) {
      if (typeof value === 'string') {
        for (const [id] of value.matchAll(/workspace:[a-f0-9]{64}/ig)) protectedIds.add(id.toLowerCase());
        if (/^(?:doi:)?10\.\d{4,9}\//i.test(value)) protectedIds.add('doi:' + value.toLowerCase().replace(/^doi:/i,''));
        if (/^https?:\/\//i.test(value)) {
          try { urls.add(canonical(value)); } catch (_) {}
        }
      } else if (value && typeof value === 'object') {
        for (const child of Object.values(value)) collect(child);
      }
    }
    for (const entry of catalog.entries) {
      if (entry.removedAt) continue;
      for (const alias of entry.aliases || []) protectedIds.add(alias);
      collect(entry.fields);
    }
    // A workbench resource can cite a workspace directly without a catalog row.
    for (const row of projects) if (!row.deleted) collect(row.project);
    return owner => {
      const doi = (owner.doi || owner.aliases?.find(a => a.type === 'doi')?.value || '').toLowerCase();
      const pmid = owner.pmid || owner.canonicalUrl?.match(/pubmed\.ncbi\.nlm\.nih\.gov\/(\d+)/i)?.[1];
      const id = owner.workspaceId;
      return Boolean(owner.favorite || owner.favorited || owner.starred || owner.projectIds?.length ||
        [id,owner.paperWorkspaceId].some(key => key && (protectedIds.has(key) ||
          protectedIds.has('source:local:' + encodeURIComponent('paper:' + key)))) ||
        doi && (protectedIds.has('doi:' + doi) || protectedIds.has('source:local:' + encodeURIComponent('paper:doi:' + doi))) ||
        pmid && protectedIds.has('pmid:' + pmid) || urls.has(canonical(owner.canonicalUrl)));
    };
  }

  function describe(owner, { values = {}, doc, note, open = false, diskBytes = 0 } = {}) {
    const stats = owner.summary || {};
    const types = new Set(['网页']);
    const paths = Object.keys(owner.assetSummaryByPath || {});
    const generic = values['reading/web-page.json'];
    const archive = values['legacy/archive.json']?.workspace;
    let saved = owner.webRetention === 'saved-v1';
    if (stats.chatTurnCount || stats.turnCount || generic?.turns?.length || archive?.chat?.turns?.length) types.add('问答');
    if (stats.highlightCount || stats.annotationCount || doc?.annotationCount || generic?.annotations?.length ||
        archive?.annotations?.length) types.add('标注');
    if (stats.figureCount || archive?.figureWorkspace || archive?.figures?.length) types.add('图解');
    if (note || hasNotes(generic?.notes) || hasNotes(archive?.literatureNote) ||
        hasNotes(values['annotations/paragraph-notes.json']?.notes)) types.add('笔记');
    if (generic?.pageSnapshot || generic?.snapshot?.blocks?.length) types.add('离线副本');
    for (const path of paths) {
      const durable = durableAction(path, values[path]);
      if (durable) saved = true;
      if (durable && path === 'annotations/abbreviations.json') types.add('标注');
      if (durable && path.startsWith('figures/')) types.add('标注');
      if (notePath(path)) types.add('笔记');
      else if (/^(?:translations\/|annotations\/abbreviations)/.test(path)) {
        if (path.startsWith('translations/')) types.add('翻译');
      } else if (/^(?:figures\/|mechanism\/|logic-maps\/|analysis\/cross-figure-logic)/.test(path)) types.add('图解');
      else if (/^chat\/|^analysis\/fulltext-question-answer/.test(path)) types.add('问答');
      else if (path === 'annotations/figure-images.json') {
        if (durable) types.add('标注');
      } else if (path.startsWith('analysis/manual-annotations')) types.add('标注');
      else if (/^article\/(offline-snapshot|paragraphs)/.test(path)) types.add('离线副本');
      else if (!/^(?:article\/(?:structure|bibliography)|annotations\/(?:highlights|paragraph-notes|library-save-events)|ui\/state|analysis\/full-analysis|reading\/web-page)\.json$/.test(path)) types.add('其他资料');
    }
    if (types.has('标注') || types.has('笔记') || types.has('离线副本') || doc?.studyType || doc?.linked) saved = true;
    if (saved) types.add('已保存');
    const category = saved ? 'saved' : temporary(owner) ? 'temporary' : 'legacy';
    const selected = !open && !saved && [...types].every(type => type === '网页' || type === '翻译');
    return { workspaceId: owner.workspaceId, title: owner.title || owner.canonicalUrl,
      canonicalUrl: owner.canonicalUrl, lastUsedAt: Math.max(lastUse(owner), moment(doc?.lastUsedAt)),
      bytes: Math.max(size(diskBytes), size(stats.assetBytes) + size(stats.turnBytes)) + size(doc?.bytes),
      types: [...types], category, selected, open };
  }
  function live(context) {
    return context?.trustedExtensionSender === true && context.senderFrameId === 0 &&
      Number.isInteger(context.senderTabId) && isWeb(context.senderUrl);
  }

  async function ensureVisit(store, message, context, present) {
    const id = message.workspace?.workspaceId;
    const browsing = live(context) && isWeb(message.workspace?.canonicalUrl);
    if (message.readOnly === true) {
      const current = await (browsing && store.visitWebWorkspace ? store.visitWebWorkspace(id) : store.getWorkspace(id));
      if (current?.deletionPending) throw Object.assign(Error('WORKSPACE_DELETION_PENDING'), {code:'WORKSPACE_DELETION_PENDING'});
      if (current) return {workspace:present(current)};
      const owner = present(message.workspace);
      // A fresh tab learns the next valid generation. Never elevate stale writes.
      if (browsing && store.getWorkspaceGenerationState) {
        const state = await store.getWorkspaceGenerationState(id);
        if (state.deletionPending || state.activeGeneration) throw Object.assign(Error('WORKSPACE_GENERATION_CONFLICT'), {code:'WORKSPACE_GENERATION_CONFLICT'});
        owner.workspaceGeneration = Math.max(owner.workspaceGeneration || 1, state.deletionGeneration + 1);
      }
      return {workspace:{...owner,transient:true}};
    }
    return {workspace:present(await store.ensureWorkspace(message.workspace, {
      expectedRevision:message.expectedRevision, expectedContentHash:message.expectedContentHash, newWebSession:browsing
    }))};
  }

  return { live, ensureVisit, DAY, DEFAULT_DAYS, preference, validDays, isWeb, lastUse, due, webOwner, temporary,
    durableAction, links, describe };
});
