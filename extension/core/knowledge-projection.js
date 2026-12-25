// Disposable evidence rows. The durable copy of a correction belongs to its
// Figure workspace, never to the cross-paper search index or a model response.
(function attach(root) {
  'use strict';
  const get = (value, key) => value && typeof value === 'object'
    ? Object.getOwnPropertyDescriptor(value, key)?.value : undefined;
  const list = (value, max = 256) => Array.isArray(value)
    ? Array.from({ length: Math.min(max, value.length) }, (_, index) => get(value, index)) : [];
  const text = (value, max = 240) => {
    const raw = typeof value === 'string' ? value : get(value, 'value');
    return typeof raw === 'string' ? raw.replace(/[\u0000-\u001f]/gu, ' ').trim().slice(0, max) : '';
  };
  const id = value => /^[a-z0-9][a-z0-9.:_/-]{0,159}$/iu.test(text(value)) ? text(value) : '';
  const pick = (obj, keys) => Object.fromEntries(keys.map(key => [key, text(get(obj, key))]).filter(([,v]) => v));
  const sourceProof = raw => text(get(raw,'sourceFingerprint'),160);
  const combine = (items, max = 600) => [...new Set(items.filter(Boolean))].join(' · ').slice(0, max);
  // A local comparison token, never used to authenticate a source or a user.
  function token(value) {
    const data = JSON.stringify(value);
    let a = 2166136261, b = 5381;
    for (let i = 0; i < data.length; i++) {
      a = Math.imul(a ^ data.charCodeAt(i), 16777619);
      b = Math.imul(b, 33) ^ data.charCodeAt(i);
    }
    return [a,b].map(n => (n >>> 0).toString(16).padStart(8, '0')).join('');
  }
  function figureProof(figure) {
    // Publisher URLs can rotate. Bind to the caption and stable local source
    // locator without writing a signed asset URL or the caption to the index.
    const fingerprint = sourceProof(figure);
    if (fingerprint) return fingerprint;
    const values=['caption','sourceAnchor','sourceMaterialId','sourceKind'].map(k=>text(get(figure,k),12000));
    return values.some(Boolean) ? 'source:'+token(values) : '';
  }
  const changes = ['increase', 'decrease', 'noDifference', 'unknown', 'apply', 'remove', 'present'];
  const conditions = ['species', 'model', 'time', 'dose', 'compartment', 'endpoint', 'intervention', 'control', 'population', 'unit', 'denominator'];
  const qualifiers = ['state', 'location', 'population', 'compartment', 'species', 'model', 'time'];
  const choice = (v, set) => set.includes(v) ? v : 'unknown';
  const endpoint = (v, manual) => ({
    entityId: manual ? id(get(v, 'entityId')) : '',
    ...(manual && get(v,'unresolved')===true ? {unresolved:true}:{}),
    ...(['entity','intervention'].includes(get(v,'type')) ? {type:get(v,'type')} : {}),
    ...(text(get(v,'alias'),120) ? {alias:text(get(v,'alias'),120)} : {}),
    ...pick(v,['base','parent']),
    name: text(get(v, 'name')), qualifiers: pick(get(v, 'qualifiers'), qualifiers),
    attribute: text(get(v, 'attribute')), change: choice(get(v, 'change'), changes)
  });
  function normalizeClaim(value, manual = false) {
    const from = endpoint(get(value,'from'), manual), to = endpoint(get(value,'to'), manual);
    if (!from.name || !to.name || !from.attribute || !to.attribute) return null;
    const claim = {from, to, relation: choice(get(value,'relation'), ['association','intervention','causal','hypothesis','unknown']),
      baseline: text(get(value,'baseline')), conditions: pick(get(value,'conditions'), conditions),
      role: text(get(value,'role'), 80), strength: text(get(value,'strength'), 80),
      ...(text(get(value,'boundary'),480) ? {boundary:text(get(value,'boundary'),480)} : {})};
    return {claimId: 'claim-' + token(claim), ...claim};
  }
  function modelClaims(group) {
    const result = [];
    for (const raw of list(get(group,'scientificClaims'), 4)) {
      const side = prefix => ({name:get(raw, prefix), attribute:get(raw, prefix+'_attribute'),
        type:get(raw,prefix+'_type'),alias:get(raw,prefix+'_alias'),
        base:get(raw,prefix+'_base'),parent:get(raw,prefix+'_parent'),
        change:get(raw, prefix+'_change'), qualifiers:{state:get(raw,prefix+'_state'), location:get(raw,prefix+'_location')}});
      const claim = normalizeClaim({from:side('source'), to:side('target'), relation:get(raw,'relation'),
        baseline:get(raw,'baseline'), conditions:raw, role:get(raw,'role'), strength:get(raw,'strength'),boundary:get(raw,'boundary')});
      if (claim && !result.some(r => r.claim.claimId === claim.claimId)) result.push({claim});
    }
    return result;
  }
  function normalizeRecords(value, allowReview = true) {
    const records = [];
    function version(raw) {
      const claim = normalizeClaim(get(raw,'claim'), allowReview);
      if (!claim) return null;
      const editedAt = get(raw,'editedAt');
      if (!allowReview || !Number.isSafeInteger(editedAt) || editedAt < 1) return {claim:normalizeClaim(claim)};
      return {claim, editedAt, sourceKey:id(get(raw,'sourceKey')), deleted:get(raw,'deleted') === true,
        sourceFingerprint:sourceProof(raw), observation:text(get(raw,'observation'),1000),notes:text(get(raw,'notes'),400)};
    }
    for (const raw of list(value, 16)) {
      const current = version(raw);
      if (!current) continue;
      const history = allowReview ? list(get(raw,'history'), 24).map(version).filter(Boolean) : [];
      records.push(history.length ? {...current,history} : current);
    }
    return records;
  }
  function sourceKey(figure, block) {
    const panelData = list(block.panelIds).map(panelId => {
      const panel = get(figure.panels, panelId);
      return [panelId, ...['design','comparison','directObservation','observationSource'].map(k => text(get(panel,k),6000))];
    });
    return token([figure.figureId, panelData, ...['observation','established','groupConclusion'].map(k=>text(get(block,k),6000))]);
  }
  function editRecord(figure, block, value, now) {
    const records = normalizeRecords(block.knowledge);
    const index = get(value,'index'), deleted = get(value,'deleted') === true;
    if (!Number.isInteger(index) || index < 0 || index > records.length || index >= 16) return null;
    const old = records[index];
    const claim = deleted ? old?.claim : normalizeClaim(get(value,'claim'), true);
    if (!claim) return null;
    const next = {claim, editedAt:Math.max(now,1), sourceKey:sourceKey(figure,block), deleted,
      sourceFingerprint:sourceProof(value), observation:text(get(value,'observation') ?? old?.observation,1000),notes:text(get(value,'notes') ?? old?.notes,400)};
    if (old) {
      const {history = [], ...previous} = old;
      if (history.length >= 24) return null; // Never silently evict an older decision.
      next.history = [...history, previous];
    }
    records[index] = next;
    return records;
  }
  function mergeRecords(prior, incoming, regenerate) {
    if (!prior?.some(r => r.editedAt)) return incoming || (regenerate ? [] : prior || []);
    if (regenerate) {
      // Model ordinals are unstable. A reviewed replacement or dismissal
      // suppresses the same historical claim, not other results of this block.
      const edited = prior.filter(r=>r.editedAt);
      const known = new Set(edited.flatMap(r=>[r,...(r.history||[])]).map(r=>r.claim.claimId));
      return [...edited,...(incoming||[]).filter(r=>!known.has(r.claim.claimId))].slice(0,16);
    }
    return (incoming?.some(r=>r.editedAt) &&
      Math.max(...incoming.map(r=>r.editedAt||0)) > Math.max(...prior.map(r=>r.editedAt||0))) ? incoming : prior;
  }
  function resolveClaim(claim, catalog) {
    if (!claim) return null;
    const resolve = side => {
      const found = !catalog || side.unresolved ? null : root.BrevessKnowledge?.resolveEndpoint
        ? root.BrevessKnowledge.resolveEndpoint(side,catalog) : side.entityId
        ? catalog?.entities?.find(e=>e.entityId === side.entityId)
        : root.BrevessKnowledge?.resolveEntity?.(side.name,catalog);
      return {...side,entityId:found?.entityId || ''};
    };
    return {...claim,from:resolve(claim.from),to:resolve(claim.to)};
  }
  function paperId(workspace) {
    const doi = text(workspace.doi).toLowerCase().replace(/^(?:doi:\s*|https?:\/\/(?:dx\.)?doi\.org\/)/u,'');
    if (/^10\.\d{4,9}\/\S+$/u.test(doi)) return 'doi:'+doi;
    if (/^\d{1,12}$/u.test(workspace.pmid)) return 'pmid:'+workspace.pmid;
    return workspace.workspaceId;
  }
  function resolveRow(row,catalog) {
    const claim=resolveClaim(row.claim,catalog);
    return {...row,claim,fingerprint:token([row.sourceKey,row.sourceFingerprint,row.input,row.observation,claim,row.editedAt,row.reviewed])};
  }
  function projectEvidence(snapshot, catalog, {deferResolution=false}={}) {
    const workspace = snapshot.workspace || snapshot;
    const generation = workspace.workspaceGeneration || snapshot.workspaceGeneration || 1;
    const assets = new Map((snapshot.assets || workspace.assets || []).filter(a=>a &&
      (!a.workspaceId || a.workspaceId===workspace.workspaceId) &&
      (!a.workspaceGeneration || a.workspaceGeneration===generation)).map(a=>[a.relativePath,a]));
    const inventory = assets.get('figures/inventory.json'), draftAsset = assets.get('figures/workspace-draft.json');
    const draft = draftAsset?.content || inventory?.content?.draft;
    const pdf = assets.get('pdf/document.json')?.content || {};
    const article = assets.get('article/structure.json')?.content || pdf;
    const metadata = article.noteMetadata || {};
    function owned(path) {
      const item = assets.get(path)?.content;
      return item && (!item.workspaceId || item.workspaceId===workspace.workspaceId) &&
        (!item.workspaceGeneration || item.workspaceGeneration===generation) &&
        (!item.canonicalUrl || item.canonicalUrl===workspace.canonicalUrl) ? item : {};
    }
    const bibliography = owned('article/bibliography.json');
    const pdfInfo = owned('pdf/bibliography.json');
    const documentHash = article.documentHash || pdf.originalDocumentHash;
    const publication = documentHash && documentHash===pdfInfo.documentHash ? pdfInfo : bibliography;
    const known = field => !field?.status || field.status==='known' ? text(field) : '';
    const authors = list(publication.authors?.value || publication.authors,12).map(v=>text(v,100)).filter(Boolean);
    const journal = known(publication.journal) || text(metadata.journal);
    const publicationDate = known(publication.publicationDate) ||
      ['published','print','online','cover'].map(k=>known(publication.dates?.[k])).find(Boolean) || '';
    const aliases = type => list(workspace.aliases,32).filter(a=>a?.type===type).map(a=>a.value);
    const dois = new Set([workspace.doi,...aliases('doi'),article.doi,article.metadata?.doi,metadata.doi,known(publication.doi),
      /^https?:\/\/(?:dx\.)?doi\.org\//iu.test(workspace.canonicalUrl) ? workspace.canonicalUrl : '']
      .map(doi=>paperId({doi})?.slice(4)).filter(Boolean));
    const pmids = new Set([workspace.pmid,...aliases('pmid'),article.pmid,article.metadata?.pmid,metadata.pmid,known(publication.pmid)]
      .map(pmid=>paperId({pmid})?.slice(5)).filter(Boolean));
    const identity = {workspaceId:workspace.workspaceId, generation,authors,journal,publicationDate,
      title:text(known(publication.title) || article.title || metadata.title || pdf.title || workspace.title,500),
      libraryTitle:text(workspace.title || article.title,300), doi:dois.size===1?[...dois][0]:'',pmid:pmids.size===1?[...pmids][0]:''};
    if (!identity.workspaceId) return [];
    if (dois.size>1 || pmids.size>1) {
      identity.identityConflict = true;
      identity.doi = identity.pmid = '';
    }
    identity.paperId = paperId(identity);
    const rows = [];
    const originals = inventory?.content?.figures;
    const figures = Array.isArray(originals) ? originals : Object.values(draft?.figures || {});
    for (const original of figures) {
      const figureId = id(original?.figureId || original?.id);
      if (!figureId || original.sourceMismatch) continue;
      const saved = get(draft?.figures,figureId);
      const asset = draftAsset || inventory;
      if (!asset) continue;
      const analysis = original.analysis || (original.activeDepth==='standard' ? original.standard : original.deep) ||
        original.standard || original.deep || {};
      const directory = original.panelDirectoryTrusted && root.SciLLM?.resolveFigurePanelInventory?.(original);
      const trustedPanelIds = original.panelDirectoryTrusted ? new Set(
        list(directory?.inventoryMatched ? directory.panelHints : original.panelHints)
          .map(p=>text(p?.panelId || p?.panel || p?.id || p).toUpperCase()).filter(Boolean)) : null;
      const active = panelId => !trustedPanelIds || trustedPanelIds.has(panelId) ||
        get(saved?.panels,panelId)?.provenance==='manual';
      const panels = Object.fromEntries(list(analysis.panels).map(p=>[p?.panel,p]));
      const reading = {...panels};
      for (const [k,v] of Object.entries(original.panelAnalyses || {})) {
        const panel = v?.panelInterpretation || v?.panelAnalysis || v;
        if (typeof panel?.directObservation === 'string') panels[k] = panel;
      }
      Object.assign(panels, saved?.panels || {});
      const figure = {figureId,panels};
      const groups = list(analysis.panelGroups);
      const blocks = saved?.evidenceBlocks || original.evidenceBlocks || (groups.length ? groups.map((g,i)=>({
        ...g,id:'evidence-group-'+(i+1),panelIds:g.panels,knowledge:modelClaims(g),established:analysis.argumentChain?.[i]?.established
      })) : list(analysis.argumentChain).filter(Boolean).map((g,i)=>({
        ...g,id:'evidence-argument-'+(i+1),sourceType:'argument',panelIds:g.panelIds||g.panels||[],knowledge:modelClaims(g)
      })));
      const used = new Set();
      function add(block, panelIds, blockId) {
        const sources = panelIds.map(p=>get(panels,p)).filter(Boolean);
        const observation = combine([text(block.observation,600),text(block.established,600),
          ...sources.map(p=>text(p.directObservation,360)),text(block.groupConclusion),text(block.groupGoal)],1000);
        const notes = combine([text(saved?.overview?.note || saved?.note), ...sources.map(p=>text(p.note))],400);
        const records = normalizeRecords(block.knowledge).filter(r=>!r.deleted);
        if (!observation && !records.length) return;
        const resourceId = panelIds.length ? figureId+'::'+(blockId || 'panel:'+panelIds[0]) : 'fig:'+figureId;
        const key = sourceKey(figure,block);
        const input = (panelIds.length ? panelIds : ['']).map(p=>{
          const receipt = original.panelAnalyses?.[p]?.inputBasis || reading[p]?.inputBasis || analysis.inputBasis;
          return receipt?.pixelsSupplied === true ? (receipt.inputMode === 'panel_crop' ? 'panel_crop' : 'figure')
            : receipt?.inputMode === 'caption_context' || analysis.basis === 'caption_context' ? 'caption_context' : 'unknown';
        });
        // A standard whole-figure run does not issue individual crop receipts.
        // Describe that run separately, without changing panel evidence or the
        // fingerprint that older projects already use to track their sources.
        const wholeFigureInput = analysis.inputMode==='figure_image' && analysis.basis==='vision_text' &&
          analysis.visionFallback===false && !!analysis.operationId && analysis.figureId===figureId &&
          !String(blockId).startsWith('manual-') && !panelIds.some(p=>original.panelAnalyses?.[p]||reading[p]?.inputBasis) &&
          !analysis.inputBasis && input.every(k=>k==='unknown');
        const base = {...identity,resourceId,sourceKey:key,relativePath:asset.relativePath,revision:Number(asset.revision)||0,
          ...(wholeFigureInput ? {wholeFigureInput:true} : {}),
          contentHash:text(asset.contentHash), figureId,figure:text(original.figureLabel || saved?.figureLabel || figureId),
          panels:panelIds,blockId,observation,notes,input:[...new Set(input)],
          experimentId:identity.workspaceId+'@'+identity.generation+':'+resourceId+(panelIds.length?'':':'+blockId),
          comparison:combine(sources.map(p=>text(p.comparison))), design:combine(sources.map(p=>text(p.design))),
          inference:combine(sources.map(p=>text(p.localInference))), sourceFingerprint:figureProof(original)};
        for (const record of records.length ? records : [{}]) {
          const claim = record.claim||null;
          const needsReview = !!identity.identityConflict || !!record.editedAt && (record.sourceKey !== key ||
            !!inventory && !!record.sourceFingerprint && record.sourceFingerprint !== base.sourceFingerprint);
          const reviewed = !!record.editedAt && !needsReview;
          const row = {...base,claim,reviewed,needsReview,editedAt:record.editedAt||0,
            observation:record.observation || observation, notes:combine([record.notes,notes],500)};
          // The experiment/observation survives changes in interpretation. A new
          // claim version changes the fingerprint, never the source locator.
          row.observationId = record.history?.[0]?.claim?.claimId || claim?.claimId || 'observation';
          row.id = base.experimentId+':'+row.observationId;
          rows.push(deferResolution ? row : resolveRow(row,catalog));
        }
      }
      for (const block of blocks) {
        if (!block || block.kind === 'transition' || block.sourceType === 'bridge' || !id(block.id)) continue;
        const panelIds = list(block.panelIds).map(id).filter(Boolean);
        if (!panelIds.length && !(block.sourceType==='argument' && block.knowledge?.length &&
          !trustedPanelIds?.size && !Object.keys(panels).length)) continue;
        if (!panelIds.every(active)) continue;
        panelIds.forEach(p=>used.add(p));
        add(block,panelIds,block.id);
      }
      for (const panelId of Object.keys(panels)) if (!used.has(panelId) && id(panelId) && active(panelId)) {
        add({panelIds:[panelId]},[panelId],'');
      }
    }
    return rows;
  }
  const api = {projectEvidence, normalizeClaim, modelClaims, normalizeRecords, editRecord, mergeRecords,
    sourceKey, figureProof, resolveClaim, resolveRow, paperId, changes, conditions};
  root.BrevessKnowledgeProjection = api;
  if (typeof module === 'object' && module.exports) module.exports = api;
})(globalThis);
