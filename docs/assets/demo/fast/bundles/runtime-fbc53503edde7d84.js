
;/* native/core/library-catalog-store.js */
(function attach(root, factory) {
  const model = typeof module === 'object' && module.exports ? require('./library-catalog-model.js') : root.BrevessLibraryCatalog;
  const api = factory(model);
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.BrevessLibraryCatalog = Object.assign(root.BrevessLibraryCatalog || {}, api);
})(typeof globalThis !== 'undefined' ? globalThis : this, function factory(model) {
  'use strict';
  const LIBRARY_CATALOG_DATABASE_NAME = 'brevess-library-catalog-v1';
  const LIBRARY_CATALOG_DATABASE_VERSION = 1;
  const LIBRARY_CATALOG_STORE_NAME = 'state';
  const LIBRARY_CATALOG_STATE_KEY = 'catalog';
  const error = code => Object.assign(new Error(code), { code });

  function createLibraryCatalogStore({ indexedDB = globalThis.indexedDB, databaseName = LIBRARY_CATALOG_DATABASE_NAME,
    now, createId } = {}) {
    if (!indexedDB?.open || !model?.applyLibraryCatalogCommand) throw error('LIBRARY_CATALOG_STORE_UNAVAILABLE');
    let dbPromise = null;
    function open() {
      if (dbPromise) return dbPromise;
      dbPromise = new Promise((resolve, reject) => {
        let blocked = false;
        const request = indexedDB.open(databaseName, LIBRARY_CATALOG_DATABASE_VERSION);
        request.onupgradeneeded = () => {
          if (!request.result.objectStoreNames.contains(LIBRARY_CATALOG_STORE_NAME)) request.result.createObjectStore(LIBRARY_CATALOG_STORE_NAME);
        };
        request.onsuccess = () => {
          const db = request.result;
          if (blocked) { db.close(); return; }
          db.onversionchange = () => { db.close(); dbPromise = null; };
          resolve(db);
        };
        request.onerror = () => { dbPromise = null; reject(request.error || error('LIBRARY_CATALOG_STORE_OPEN_FAILED')); };
        request.onblocked = () => { blocked = true; dbPromise = null; reject(error('LIBRARY_CATALOG_STORE_BLOCKED')); };
      });
      return dbPromise;
    }
    async function transaction(mode, mutate, { signal, guard } = {}) {
      const check = () => {
        if (signal?.aborted) throw error('LIBRARY_CATALOG_CANCELLED');
        if (guard && guard() !== true) throw error('LIBRARY_CATALOG_CANCELLED');
      };
      check();
      const db = await open();
      check();
      return new Promise((resolve, reject) => {
        const tx = db.transaction([LIBRARY_CATALOG_STORE_NAME], mode), store = tx.objectStore(LIBRARY_CATALOG_STORE_NAME);
        let result, failure;
        const cleanup = () => signal?.removeEventListener('abort', onCancel);
        const abort = reason => {
          failure = reason;
          try { tx.abort(); }
          catch (abortError) {
            // Once IDB has crossed its commit point, report its eventual completion
            // truthfully rather than reporting a cancelled write that already committed.
            if (abortError?.name === 'InvalidStateError') return;
            cleanup(); reject(reason);
          }
        };
        const onCancel = () => abort(error('LIBRARY_CATALOG_CANCELLED'));
        tx.onabort = () => { cleanup(); reject(failure || tx.error || error('LIBRARY_CATALOG_STORE_ABORTED')); };
        tx.onerror = () => { failure = failure || tx.error || error('LIBRARY_CATALOG_STORE_FAILED'); };
        tx.oncomplete = () => { cleanup(); resolve(result); };
        signal?.addEventListener('abort', onCancel, { once: true });
        const request = store.get(LIBRARY_CATALOG_STATE_KEY);
        request.onerror = () => abort(request.error || error('LIBRARY_CATALOG_STORE_READ_FAILED'));
        request.onsuccess = () => {
          try {
            check();
            const current = request.result === undefined ? model.createEmptyLibraryCatalog() : model.normalizeLibraryCatalog(request.result);
            if (!mutate) { result = current; return; }
            const update = mutate(current); result = update.result;
            check();
            if (update.result.replayed) return;
            const write = store.put(update.catalog, LIBRARY_CATALOG_STATE_KEY);
            write.onerror = () => abort(write.error || error('LIBRARY_CATALOG_STORE_WRITE_FAILED'));
            write.onsuccess = () => { try { check(); } catch (reason) { abort(reason); } };
          } catch (reason) { abort(reason); }
        };
      });
    }
    function read() { return transaction('readonly'); }
    // Trusted runtime controls only; never part of the persisted command/JSON contract.
    function execute(request, runtimeOptions) { return transaction('readwrite', catalog => model.applyLibraryCatalogCommand(catalog, request, { now, createId }), runtimeOptions); }
    // Same-device backup restore is explicit, CAS protected and metadata only.
    // A cross-device importer must first downgrade/rebind source locators; this is not a bytes restore.
    function restoreBackup(serialized, { expectedRevision } = {}) {
      const imported = model.importLibraryCatalog(serialized);
      if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 0) throw error('LIBRARY_CATALOG_REQUEST_INVALID');
      return transaction('readwrite', current => {
        if (current.revision !== expectedRevision) throw error('LIBRARY_CATALOG_REVISION_CONFLICT');
        const catalog = { ...imported, revision: current.revision + 1, receipts: [] };
        return { catalog: model.normalizeLibraryCatalog(catalog), result: { revision: catalog.revision, restored: true } };
      });
    }
    // Resolve the paper and register its verified original in one IDB transaction.
    // Two reader tabs can save concurrently without creating a second library entry.
    function attachReaderPdf({ aliases, attachment }, options) {
      return transaction('readwrite', initial => {
        let catalog = initial;
        const matches = catalog.entries.filter(entry => entry.aliases.some(alias => aliases.includes(alias)));
        if (matches.length > 1) throw error('LIBRARY_CATALOG_IDENTITY_CONFLICT');
        if (matches[0]?.removedAt) throw error('LIBRARY_CATALOG_ENTRY_REMOVED');
        const apply = command => {
          const update = model.applyLibraryCatalogCommand(catalog, {
            expectedRevision: catalog.revision, idempotencyKey: globalThis.crypto.randomUUID(), command
          }, { now, createId });
          catalog = update.catalog;
          return update.result.targetId;
        };
        // Source metadata stays in the paper workspaces. A PDF filename must never
        // override the publisher title or any user-edited catalog fields.
        const entry = matches[0];
        const entryId = entry?.id || apply({ type: 'entry.create', aliases });
        if (entry && aliases.some(alias => !entry.aliases.includes(alias))) {
          apply({ type: 'entry.aliases.add', entryId, aliases });
        }
        const sameOriginal = (entry?.attachments || []).filter(item => item.assetId === attachment.assetId &&
          item.kind === 'pdf' && item.locator.type === 'pdf-source');
        const existing = sameOriginal.find(item => !item.removedAt) || sameOriginal[0];
        if (!existing) {
          apply({ type: 'attachment.add', entryId, attachment });
        } else {
          if (existing.removedAt) apply({ type: 'attachment.restore', entryId, attachmentId: existing.id });
          if (existing.availability !== 'available') apply({ type: 'attachment.setAvailability',
            entryId, attachmentId: existing.id, availability: 'available' });
        }
        return { catalog, result: { entryId, attachmentId: existing?.id || attachment.id,
          replayed: initial === catalog } };
      }, options);
    }

    async function close() { if (dbPromise) { const db = await dbPromise; db.close(); dbPromise = null; } }
    return { read, execute, attachReaderPdf, restoreBackup, close, databaseName, version: LIBRARY_CATALOG_DATABASE_VERSION };
  }
  return { LIBRARY_CATALOG_DATABASE_NAME, LIBRARY_CATALOG_DATABASE_VERSION, LIBRARY_CATALOG_STORE_NAME,
    LIBRARY_CATALOG_STATE_KEY, createLibraryCatalogStore };
});


;/* native/core/research-workbench-group-table.js */
(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;Object.assign(root.SciLLM ||= {},api);})(globalThis,()=>{
  'use strict';
  const axisName=(kind,index)=>(globalThis.SciLLM?.getInterfaceLanguage?.()==='en'?(kind==='row'?'Group ':'Condition '):(kind==='row'?'组 ':'条件 '))+index;
  const clone=value=>structuredClone(value),uid=prefix=>prefix+'_'+crypto.randomUUID();
  const WORKBENCH_GROUP_TABLE_LIMITS=Object.freeze({rows:50,columns:20,nameLength:2000,cellLength:20000});
  const tableError=(field,reason)=>Object.assign(Error('实验分组表格无效：'+reason),{code:'WORKBENCH_INVALID_GROUP_TABLE',details:{field,reason}});
  const plain=value=>value&&typeof value==='object'&&!Array.isArray(value)&&Object.getPrototypeOf(value)===Object.prototype;
  const tableId=id=>typeof id==='string'&&/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(id)&&!['__proto__','constructor','prototype'].includes(id);
  function tableText(value,field,max){if(typeof value!=='string'||value.length>max)throw tableError(field,'必须为限定长度内的文字');return value;}
  function validateWorkbenchGroupTable(table){
    if(!plain(table)||table.version!==1)throw tableError('version','只支持 version=1 的表格对象');
    const validateAxis=(axis,max)=>{if(!Array.isArray(table[axis])||table[axis].length>max)throw tableError(axis,'行列数量超出限制');const ids=new Set();for(const [index,item] of table[axis].entries()){
      if(!plain(item)||!tableId(item.id)||ids.has(item.id))throw tableError(axis+'.'+index+'.id','ID 无效或重复');
      tableText(item.name,axis+'.'+index+'.name',WORKBENCH_GROUP_TABLE_LIMITS.nameLength);ids.add(item.id);
    }return ids;};
    const rows=validateAxis('rows',WORKBENCH_GROUP_TABLE_LIMITS.rows),columns=validateAxis('columns',WORKBENCH_GROUP_TABLE_LIMITS.columns);
    for(const field of ['showRowNames','showColumnNames'])if(typeof table[field]!=='boolean')throw tableError(field,'必须为 true 或 false');
    if(!plain(table.cells))throw tableError('cells','必须为以行 ID 和列 ID 索引的对象');
    for(const [rowId,cells] of Object.entries(table.cells)){
      if(!rows.has(rowId)||!plain(cells))throw tableError('cells.'+rowId,'行 ID 不存在或内容无效');
      for(const [columnId,value] of Object.entries(cells)){
        if(!columns.has(columnId))throw tableError('cells.'+rowId+'.'+columnId,'列 ID 不存在');
        tableText(value,'cells.'+rowId+'.'+columnId,WORKBENCH_GROUP_TABLE_LIMITS.cellLength);
      }
    }
    return clone(table);
  }
  function createWorkbenchGroupTable(rowCount=2,columnCount=2){
    for(const [field,value,max] of [['rows',rowCount,WORKBENCH_GROUP_TABLE_LIMITS.rows],['columns',columnCount,WORKBENCH_GROUP_TABLE_LIMITS.columns]])if(!Number.isInteger(value)||value<0||value>max)throw tableError(field,'数量必须为 0 至 '+max+' 的整数');
    const rows=Array.from({length:rowCount},(_,i)=>({id:uid('row'),name:axisName('row',i+1)})),columns=Array.from({length:columnCount},(_,i)=>({id:uid('column'),name:axisName('column',i+1)}));
    return {version:1,rows,columns,cells:Object.fromEntries(rows.map(row=>[row.id,Object.fromEntries(columns.map(column=>[column.id,'']))])),showRowNames:true,showColumnNames:true};
  }
  function editWorkbenchGroupTable(table,op){
    const next=validateWorkbenchGroupTable(table);if(!plain(op))throw tableError('operation','必须为对象');
    const find=(axis,id)=>{const i=next[axis].findIndex(item=>item.id===id);if(i<0)throw tableError(axis==='rows'?'rowId':'columnId','目标 ID 不存在');return i;};
    const index=(axis)=>{const n=op.index??next[axis].length;if(!Number.isInteger(n)||n<0||n>next[axis].length)throw tableError('index','插入位置无效');return n;};
    switch(op.action){
      case 'add_row':{const row={id:uid('row'),name:op.value===undefined?axisName('row',next.rows.length+1):tableText(op.value,'value',WORKBENCH_GROUP_TABLE_LIMITS.nameLength)};next.rows.splice(index('rows'),0,row);next.cells[row.id]=Object.fromEntries(next.columns.map(c=>[c.id,'']));break;}
      case 'remove_row':{const i=find('rows',op.rowId);next.rows.splice(i,1);delete next.cells[op.rowId];break;}
      case 'add_column':{const column={id:uid('column'),name:op.value===undefined?axisName('column',next.columns.length+1):tableText(op.value,'value',WORKBENCH_GROUP_TABLE_LIMITS.nameLength)};next.columns.splice(index('columns'),0,column);for(const row of next.rows)(next.cells[row.id] ||= {})[column.id]='';break;}
      case 'remove_column':{const i=find('columns',op.columnId);next.columns.splice(i,1);for(const cells of Object.values(next.cells))delete cells[op.columnId];break;}
      case 'row_name':next.rows[find('rows',op.rowId)].name=tableText(op.value,'value',WORKBENCH_GROUP_TABLE_LIMITS.nameLength);break;
      case 'column_name':next.columns[find('columns',op.columnId)].name=tableText(op.value,'value',WORKBENCH_GROUP_TABLE_LIMITS.nameLength);break;
      case 'cell':find('rows',op.rowId);find('columns',op.columnId);(next.cells[op.rowId] ||= {})[op.columnId]=tableText(op.value,'value',WORKBENCH_GROUP_TABLE_LIMITS.cellLength);break;
      case 'visibility':for(const field of ['showRowNames','showColumnNames'])if(Object.hasOwn(op,field)){if(typeof op[field]!=='boolean')throw tableError(field,'必须为 true 或 false');next[field]=op[field];}break;
      default:throw tableError('action','操作无效');
    }
    return validateWorkbenchGroupTable(next);
  }
  return {WORKBENCH_GROUP_TABLE_LIMITS,createWorkbenchGroupTable,validateWorkbenchGroupTable,editWorkbenchGroupTable};
});


;/* native/core/research-workbench-model.js */
(function (root, factory) {
  const common=typeof module==='object'&&module.exports;
  const api = factory(common?require('./research-workbench-group-table.js'):(root.SciLLM ||= {}));
  if (typeof module === 'object' && module.exports) module.exports = api;
  Object.assign(root.SciLLM ||= {}, api);
})(globalThis, function (tables) {
  'use strict';
  const WORKBENCH_DATABASE_NAME = 'brevess-research-workbench';
  const WORKBENCH_DATABASE_VERSION = 1;
  const WORKBENCH_OPERATION_CONTRACT_VERSION = 1;
  const MATERIAL_TYPES = Object.freeze(['paper', 'figure', 'panel', 'evidence-block']);
  const MATERIAL_SOURCES = Object.freeze(['library', 'plan']);
  const MATERIAL_STANCES = Object.freeze(['support', 'oppose', 'neutral']);
  const EDGE_KINDS = Object.freeze(['main', 'branch', 'feedback']);
  const EVIDENCE_BLOCK_STATUSES = Object.freeze(['draft', 'complete']);
  function wbError(code, details) { return Object.assign(new Error(code), { code, details }); }
  const wbClone = value => structuredClone(value);
  function wbJson(value) {
    function visit(v) {
      if (v === null || typeof v === 'string' || typeof v === 'boolean') return v;
      if (typeof v === 'number' && Number.isFinite(v)) return v;
      if (Array.isArray(v)) return v.map(visit);
      if (v && Object.getPrototypeOf(v) === Object.prototype) {
        return Object.fromEntries(Object.keys(v).sort().map(k => [k, visit(v[k])]));
      }
      throw wbError('WORKBENCH_INVALID_JSON');
    }
    return JSON.stringify(visit(value));
  }
  function wbId(value) {
    if (typeof value !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(value)) throw wbError('WORKBENCH_INVALID_ID');
    return value;
  }
  const wbNewId = prefix => `${prefix}-${globalThis.crypto.randomUUID()}`;
  function wbValidatePanelSchedule(value) {
    if (value == null) return {};
    const fail = () => { throw wbError('WORKBENCH_PANEL_SCHEDULE_INVALID'); };
    if (typeof value !== 'object' || Array.isArray(value)) fail();
    for (const key of ['start', 'end']) {
      const date = value[key];
      if (date == null || date === '') continue;
      if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
          !Number.isFinite(Date.parse(date)) || new Date(date).toISOString().slice(0,10) !== date) fail();
    }
    if (value.start && value.end && value.end < value.start) fail();
    if (value.owner != null && (typeof value.owner !== 'string' || value.owner.length > 200)) fail();
    if (value.progress != null && value.progress !== '' &&
        (typeof value.progress !== 'number' || !Number.isFinite(value.progress) || value.progress < 0 || value.progress > 100)) fail();
    return wbClone(value);
  }
  function wbValidateProject(project) {
    wbJson(project); wbId(project.id);
    const unique = list => { const ids = new Set(); for (const row of list) { wbId(row.id); if (ids.has(row.id)) throw wbError('WORKBENCH_DUPLICATE_ID'); ids.add(row.id); } };
    for (const field of ['hypotheses', 'plans', 'assets']) {
      if (!Array.isArray(project[field])) throw wbError('WORKBENCH_INVALID_PROJECT', { field });
      unique(project[field]);
    }
    for (const h of project.hypotheses) {
      if (!Array.isArray(h.nodes) || !Array.isArray(h.edges)) throw wbError('WORKBENCH_INVALID_HYPOTHESIS');
      unique(h.nodes); unique(h.edges);
      for (const edge of h.edges) if (!h.nodes.some(n => n.id === edge.source) || !h.nodes.some(n => n.id === edge.target)) throw wbError('WORKBENCH_DANGLING_EDGE');
      for (const edge of h.edges) if (edge.kind !== undefined && !EDGE_KINDS.includes(edge.kind)) throw wbError('WORKBENCH_EDGE_RELATION_INVALID', {field:'kind', edgeId:edge.id, allowedValues:[...EDGE_KINDS]});
    }
    const validateTables=(plan,path)=>{
      for(const [figureIndex,figure] of (Array.isArray(plan.figures)?plan.figures:[]).entries())for(const [panelIndex,panel] of (Array.isArray(figure?.panels)?figure.panels:[]).entries())if(panel&&typeof panel==='object'&&Object.hasOwn(panel,'groupTable')){
        const projectPath=path+'.figures.'+figureIndex+'.panels.'+panelIndex+'.groupTable';
        if(typeof tables?.validateWorkbenchGroupTable!=='function')throw wbError('WORKBENCH_GROUP_TABLE_CAPABILITY_UNAVAILABLE',{field:'groupTable',projectPath});
        try{tables.validateWorkbenchGroupTable(panel.groupTable);}catch(error){error.details={...error.details,projectPath,panelId:panel.id,figureId:figure.id,planId:plan.id};throw error;}
      }
      for(const [index,version] of (Array.isArray(plan.history)?plan.history:[]).entries())if(version?.snapshot&&typeof version.snapshot==='object')validateTables(version.snapshot,path+'.history.'+index+'.snapshot');
    };
    for (const [planIndex,plan] of project.plans.entries()) {
      if (!Array.isArray(plan.figures) || !Array.isArray(plan.hypothesisIds)) throw wbError('WORKBENCH_INVALID_PLAN');
      unique(plan.figures);
      for (const id of plan.hypothesisIds) if (!project.hypotheses.some(h => h.id === id)) throw wbError('WORKBENCH_DANGLING_HYPOTHESIS');
      for (const figure of plan.figures) {
        if (Object.hasOwn(figure,'supplementary') && typeof figure.supplementary !== 'boolean') throw wbError('WORKBENCH_INVALID_FIGURE');
        if (!Array.isArray(figure.panels)) throw wbError('WORKBENCH_INVALID_FIGURE'); unique(figure.panels);
        for (const panel of figure.panels) if (Object.hasOwn(panel,'schedule')) wbValidatePanelSchedule(panel.schedule);
        const blocks = figure.evidenceBlocks ?? [];
        if (!Array.isArray(blocks)) throw wbError('WORKBENCH_EVIDENCE_BLOCK_INVALID', {field:'evidenceBlocks', figureId:figure.id});
        unique(blocks);
        for (const block of blocks) {
          if (!EVIDENCE_BLOCK_STATUSES.includes(block.status ?? 'draft')) throw wbError('WORKBENCH_EVIDENCE_BLOCK_INVALID', {field:'status', blockId:block.id, allowedValues:[...EVIDENCE_BLOCK_STATUSES]});
          if (typeof block.title !== 'string' || !block.title.trim() || block.title.length > 500) throw wbError('WORKBENCH_EVIDENCE_BLOCK_INVALID', {field:'title', blockId:block.id});
          if (!Array.isArray(block.panelIds) || !block.panelIds.length || new Set(block.panelIds).size !== block.panelIds.length || block.panelIds.some(id => !figure.panels.some(panel => panel.id === id))) throw wbError('WORKBENCH_EVIDENCE_BLOCK_INVALID', {field:'panelIds', blockId:block.id});
          if (block.summary !== undefined && (typeof block.summary !== 'string' || block.summary.length > 4000)) throw wbError('WORKBENCH_EVIDENCE_BLOCK_INVALID', {field:'summary', blockId:block.id});
          for(const field of ['method','observation','conclusion']) if(block[field] !== undefined &&
            (typeof block[field] !== 'string' || block[field].length > 4000)) throw wbError('WORKBENCH_EVIDENCE_BLOCK_INVALID',{field,blockId:block.id});
        }
      }
      validateTables(plan,'plans.'+planIndex);
    }
    const links = project.materialLinks ?? [];
    if (!Array.isArray(links)) throw wbError('WORKBENCH_MATERIAL_TYPE_INVALID', {field:'materialLinks'});
    unique(links);
    for (const link of links) {
      if (!['node', 'edge'].includes(link.targetType)) throw wbError('WORKBENCH_MATERIAL_TARGET_NOT_FOUND', {field:'targetType', linkId:link.id});
      if (!MATERIAL_TYPES.includes(link.materialType)) throw wbError('WORKBENCH_MATERIAL_TYPE_INVALID', {field:'materialType', linkId:link.id, allowedValues:[...MATERIAL_TYPES]});
      if (!MATERIAL_SOURCES.includes(link.sourceKind)) throw wbError('WORKBENCH_MATERIAL_TYPE_INVALID', {field:'sourceKind', linkId:link.id, allowedValues:[...MATERIAL_SOURCES]});
      if (!MATERIAL_STANCES.includes(link.stance ?? 'neutral')) throw wbError('WORKBENCH_MATERIAL_TYPE_INVALID', {field:'stance', linkId:link.id, allowedValues:[...MATERIAL_STANCES]});
      if (typeof link.resourceId !== 'string' || !link.resourceId) throw wbError('WORKBENCH_MATERIAL_SOURCE_REQUIRED', {field:'resourceId', linkId:link.id});
      if (link.evidenceTags !== undefined && (!Array.isArray(link.evidenceTags) || link.evidenceTags.some(tag=>typeof tag!=='string'||tag.length>64))) throw wbError('WORKBENCH_MATERIAL_TYPE_INVALID',{field:'evidenceTags'});
      if (link.note !== undefined && (typeof link.note !== 'string' || link.note.length > 4000)) throw wbError('WORKBENCH_MATERIAL_TYPE_INVALID', {field:'note', linkId:link.id});
      const hypothesis = project.hypotheses.find(h => h.id === link.hypothesisId);
      if (!hypothesis) throw wbError('WORKBENCH_MATERIAL_TARGET_NOT_FOUND', {field:'hypothesisId', linkId:link.id});
      const rows = link.targetType === 'node' ? hypothesis.nodes : hypothesis.edges;
      if (!rows.some(row => row.id === link.targetId)) throw wbError('WORKBENCH_MATERIAL_TARGET_NOT_FOUND', {field:'targetId', linkId:link.id});
    }
    return wbClone(project);
  }
  function wbScientificProjection(project) {
    const p = wbClone(project);
    delete p.lastView; delete p.view;
    const omit = (o, fields) => fields.forEach(k => delete o[k]);
    for (const h of p.hypotheses) {
      omit(h, ['view', 'revision','mechanismLayout']);
      for (const node of h.nodes) omit(node, ['x', 'y', 'w', 'h', 'width', 'height','layoutPinned','locked','sizeMode','color']);
      for (const edge of h.edges) omit(edge, ['sourcePort', 'targetPort', 'route', 'waypoints', 'labelPosition','routing','labelFraction','lineStyle','endMarker']);
    }
    for (const plan of p.plans) {
      omit(plan, ['view']);
      for (const figure of plan.figures) {
        omit(figure, ['view']);
        for (const panel of figure.panels) omit(panel, ['x', 'y', 'w', 'h', 'rotation', 'zIndex']);
      }
    }
    return p;
  }
  function wbLayoutProjection(project) {
    return {
      hypotheses: project.hypotheses.map(h => ({ id: h.id, ...(h.mechanismLayout?{mechanismLayout:h.mechanismLayout}:{}), nodes: h.nodes.map(n => Object.fromEntries(['id','x','y','w','h','width','height','layoutPinned','locked','sizeMode','color'].filter(k => Object.hasOwn(n,k)).map(k => [k,n[k]]))), edges: h.edges.map(e => Object.fromEntries(['id','sourcePort','targetPort','route','waypoints','labelPosition','routing','labelFraction','lineStyle','endMarker'].filter(k => Object.hasOwn(e,k)).map(k => [k,e[k]]))) })),
      plans: project.plans.map(p => ({ id:p.id, figures:p.figures.map(f => ({id:f.id,panels:f.panels.map(n => Object.fromEntries(['id','x','y','w','h','rotation','zIndex'].filter(k => Object.hasOwn(n,k)).map(k => [k,n[k]])))})) }))
    };
  }
  async function wbBytes(value) {
    if (value instanceof Uint8Array) return new Uint8Array(value);
    if (value instanceof ArrayBuffer) return new Uint8Array(value.slice(0));
    if (typeof Blob !== 'undefined' && value instanceof Blob) return new Uint8Array(await value.arrayBuffer());
    if (typeof value === 'string') return new TextEncoder().encode(value);
    throw wbError('WORKBENCH_INVALID_BINARY');
  }
  async function wbSha256(value) {
    const bytes = await wbBytes(value);
    const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes);
    return Array.from(new Uint8Array(digest), n => n.toString(16).padStart(2,'0')).join('');
  }
  return { WORKBENCH_DATABASE_NAME, WORKBENCH_DATABASE_VERSION, WORKBENCH_OPERATION_CONTRACT_VERSION,
    MATERIAL_TYPES, MATERIAL_SOURCES, MATERIAL_STANCES, EDGE_KINDS, EVIDENCE_BLOCK_STATUSES,
    wbError, wbClone, wbJson, wbId, wbNewId, wbValidatePanelSchedule, wbValidateProject, wbScientificProjection, wbLayoutProjection, wbBytes, wbSha256 };
});


;/* native/core/research-workbench-store.js */
(function (root, factory) {
  const shared = typeof module === 'object' && module.exports ? require('./research-workbench-model.js') : root.SciLLM;
  const api = factory(shared);
  if (typeof module === 'object' && module.exports) module.exports = api;
  Object.assign(root.SciLLM ||= {}, api);
})(globalThis, function (s) {
  'use strict';
  const STORES = ['projects', 'assets', 'outbox', 'recycle', 'views', 'conflicts', 'meta'];
  function removedEntityIds(value) {
    const ids=new Set();const collect=item=>{if(!item||typeof item!=='object')return;if(typeof item.id==='string')ids.add(item.id);for(const child of Object.values(item))if(child&&typeof child==='object')collect(child);};collect(value);return ids;
  }
  function clearNavigationSelection(value,removedIds) {
    if(!value||typeof value!=='object')return;for(const [key,item]of Object.entries(value)){if(['projectId','hypothesisId','planId','figureId'].includes(key)&&removedIds.has(item))value[key]=null;else if(key==='selection'&&Array.isArray(item))value[key]=item.filter(id=>!removedIds.has(id));else if(item&&typeof item==='object')clearNavigationSelection(item,removedIds);}
  }
  function collectReadingQueue(result, row) {
    if (Array.isArray(row.project?.readingQueue) && row.project.readingQueue.length) {
      result.push({ id: row.id, deleted: Boolean(row.deleted), readingQueue: row.project.readingQueue });
    }
  }
  function createMemoryResearchWorkbenchBackend() {
    const maps = Object.fromEntries(STORES.map(n => [n, new Map()])); let tail = Promise.resolve();
    return { transaction(names, fn) {
      const run = tail.then(() => {
        const staged = Object.fromEntries(names.map(n => [n, new Map([...maps[n]].map(([k,v]) => [k,s.wbClone(v)]))]));
        const value = fn(staged); if (value?.then) throw s.wbError('WORKBENCH_ASYNC_TRANSACTION');
        for (const n of names) maps[n] = staged[n]; return s.wbClone(value);
      }); tail = run.catch(() => {}); return run;
    } };
  }
  function createIndexedDbResearchWorkbenchBackend(indexedDB) {
    if (!indexedDB?.open) throw s.wbError('WORKBENCH_INDEXEDDB_UNAVAILABLE');
    let opening;
    function open() {
      return opening ||= new Promise((resolve,reject) => {
        const request = indexedDB.open(s.WORKBENCH_DATABASE_NAME, s.WORKBENCH_DATABASE_VERSION);
        request.onupgradeneeded = () => { for (const name of STORES) if (!request.result.objectStoreNames.contains(name)) request.result.createObjectStore(name); };
        request.onerror = () => { opening = null; reject(request.error); };
        request.onblocked = () => { opening = null; reject(s.wbError('WORKBENCH_DATABASE_BLOCKED')); };
        request.onsuccess = () => { const db = request.result; db.onversionchange = () => { db.close(); opening = null; }; resolve(db); };
      });
    }
    return { async get(name,key) {
      const db=await open();return new Promise((resolve,reject)=>{const tx=db.transaction([name],'readonly');const request=tx.objectStore(name).get(key);request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error);});
    }, async listReadingQueues() {
      const db = await open();
      return new Promise((resolve, reject) => {
        const queues = [], tx = db.transaction('projects', 'readonly');
        const request = tx.objectStore('projects').openCursor();
        request.onsuccess = () => {
          const cursor = request.result;
          if (!cursor) return;
          collectReadingQueue(queues, cursor.value);
          cursor.continue();
        };
        tx.oncomplete = () => resolve(queues);
        tx.onabort = () => reject(tx.error || s.wbError('WORKBENCH_TRANSACTION_ABORTED'));
      });
    }, async transaction(names, fn, selections={}) {
      const db = await open();
      return new Promise((resolve,reject) => {
        const tx = db.transaction(names, 'readwrite'); const maps = {}; const original = {}; const touched = {}; let pending = names.reduce((sum,n)=>sum+(selections[n]?selections[n].length:2),0); let result; let thrown;
        tx.oncomplete = () => resolve(result);
        tx.onabort = () => reject(thrown || tx.error || s.wbError('WORKBENCH_TRANSACTION_ABORTED'));
        tx.onerror = () => {};
        const loaded = () => {
          if (--pending) return;
          try {
            for (const n of names) { original[n] = new Map(maps[n].keys.map((k,i) => [k,maps[n].values[i]]).filter(([,v])=>v!==undefined)); maps[n] = new Map(original[n]); touched[n]=new Set(); maps[n].set=(key,value)=>{touched[n].add(key);Map.prototype.set.call(maps[n],key,value);return maps[n];}; }
            result = fn(maps); if (result?.then) throw s.wbError('WORKBENCH_ASYNC_TRANSACTION');
            for (const n of names) { const store = tx.objectStore(n); for (const k of original[n].keys()) if (!maps[n].has(k)) store.delete(k); for (const k of touched[n]) if(maps[n].has(k)) store.put(maps[n].get(k),k); }
          } catch(e) { thrown=e; tx.abort(); }
        };
        for (const n of names) {
          if(selections[n]){maps[n]={keys:selections[n],values:[]};selections[n].forEach((key,index)=>{const request=tx.objectStore(n).get(key);request.onsuccess=()=>{maps[n].values[index]=request.result;loaded();};});continue;}
          maps[n] = {}; const store = tx.objectStore(n); const keys=store.getAllKeys(); const values=store.getAll();
          keys.onsuccess=()=>{maps[n].keys=keys.result;loaded();}; values.onsuccess=()=>{maps[n].values=values.result;loaded();};
        }
      });
    } };
  }
  function createResearchWorkbenchStore({ indexedDB = globalThis.indexedDB, backend, locks = globalThis.navigator?.locks } = {}) {
    backend ||= createIndexedDbResearchWorkbenchBackend(indexedDB);
    const guardedAtomic=(names,fn,selections,precondition)=>{const run=()=>backend.transaction(names,maps=>{precondition?.();return fn(maps);},selections);return precondition?.commit?precondition.commit(run):run();};
    const atomic=(names,fn,selections)=>guardedAtomic(names,fn,selections);
    const withProjectLock = (id,fn) => locks?.request ? locks.request(`brevess-workbench-project:${s.wbId(id)}`, {mode:'exclusive'}, fn) : fn();
    function expected(current, revision, proposed, maps) {
      if (!Number.isSafeInteger(revision) || revision < 0) throw s.wbError('WORKBENCH_EXPECTED_REVISION_REQUIRED');
      if ((current?.revision || 0) === revision) return null;
      const conflict = { id:s.wbNewId('conflict'), projectId:proposed.id, expectedRevision:revision, actualRevision:current?.revision || 0, proposed:s.wbClone(proposed), createdAt:Date.now() };
      maps.conflicts.set(conflict.id, conflict); return conflict;
    }
    function putRevision(maps, project, old, deleted = false) {
      project=s.wbValidateProject(project);
      if(old&&!deleted)for(const hypothesis of project.hypotheses){
        const previous=old.project.hypotheses.find(h=>h.id===hypothesis.id);if(!previous)continue;
        const semantic=h=>s.wbJson(s.wbScientificProjection({hypotheses:[h],plans:[],assets:[]}));
        const changed=semantic(previous)!==semantic(hypothesis);hypothesis.revision=(Number.isSafeInteger(previous.revision)?previous.revision:0)+Number(changed);
        if(changed)for(const plan of project.plans)for(const figure of plan.figures)for(const panel of figure.panels)for(const link of panel.links || [])if(link.hypothesisId===hypothesis.id&&link.revision!==hypothesis.revision)link.needsReview=true;
      }
      const revision=(old?.revision || 0)+1;
      const changedContent = !old || deleted !== old.deleted || s.wbJson(s.wbScientificProjection(project)) !== s.wbJson(s.wbScientificProjection(old.project));
      const changedLayout = !old || s.wbJson(s.wbLayoutProjection(project)) !== s.wbJson(s.wbLayoutProjection(old.project));
      const envelope={id:project.id,revision,contentRevision:(old?.contentRevision || 0)+Number(changedContent),layoutRevision:(old?.layoutRevision || 0)+Number(changedLayout),deleted,project:s.wbClone(project)};
      maps.projects.set(project.id,envelope);
      maps.outbox.set(`${project.id}:${revision}`,{id:`${project.id}:${revision}`,projectId:project.id,revision,deleted,snapshot:s.wbClone(envelope),state:'pending',attempts:0});
      maps.meta.set(`sync:${project.id}`,{localSaved:true,localSavedAt:Date.now(),syncedAt:maps.meta.get(`sync:${project.id}`)?.syncedAt||null,state:'pendingDir',revision,syncedRevision:maps.meta.get(`sync:${project.id}`)?.syncedRevision || 0});
      return envelope;
    }
    async function mutate(id, revision, update, precondition) { const atomic=(names,fn,selections)=>guardedAtomic(names,fn,selections,precondition);
      return withProjectLock(id, async () => {
        const result=await atomic(['projects','outbox','recycle','conflicts','meta','views'],maps=>{
          const old=maps.projects.get(id); if (!old) throw s.wbError('WORKBENCH_PROJECT_NOT_FOUND');
          const conflict=expected(old,revision,{id,operation:'mutation'},maps); if(conflict)return {conflict};
          const next=update(maps,s.wbClone(old)); return {value:next};
        });
        if(result.conflict)throw s.wbError('WORKBENCH_REVISION_CONFLICT',result.conflict); return result.value;
      });
    }
    const api = {
      backend, locks, withProjectLock,
      async getProject(id,{includeDeleted=false}={}) {
        const key=s.wbId(id);
        const r=backend.get ? await backend.get('projects',key) : await atomic(['projects'],m=>m.projects.get(key));
        return r && (includeDeleted || !r.deleted) ? s.wbClone(r) : null;
      },
      async listProjects() { return atomic(['projects'],m=>[...m.projects.values()].filter(r=>!r.deleted).map(s.wbClone)); },
      async listReadingQueues() {
        if (backend.listReadingQueues) return backend.listReadingQueues();
        return atomic(['projects'], maps => {
          const queues = [];
          for (const row of maps.projects.values()) collectReadingQueue(queues, row);
          return queues;
        });
      },
      async saveProject(project,{precondition,expectedRevision,assets=[]}={}) { const atomic=(names,fn,selections)=>guardedAtomic(names,fn,selections,precondition);
        project=s.wbValidateProject(project); const prepared=[];
        for(const asset of assets) { s.wbId(asset.id);const bytes=await s.wbBytes(asset.bytes);const sha256=await s.wbSha256(bytes);if(asset.sha256 && asset.sha256!==sha256)throw s.wbError('WORKBENCH_ASSET_HASH_MISMATCH');if(!project.assets.some(a=>a.id===asset.id))throw s.wbError('WORKBENCH_ASSET_NOT_REFERENCED');prepared.push({id:asset.id,projectId:project.id,bytes,sha256,mimeType:asset.mimeType || 'application/octet-stream'}); }
        return withProjectLock(project.id,async()=>{
          const result=await atomic(['projects','assets','outbox','conflicts','meta'],m=>{
            const old=m.projects.get(project.id);const conflict=expected(old,expectedRevision,project,m);if(conflict)return {conflict};
            if(old?.deleted)throw s.wbError('WORKBENCH_PROJECT_DELETED');
            for(const a of prepared) {
              const key=`${project.id}/${a.id}`;const existing=m.assets.get(key);
              if(existing && existing.sha256!==a.sha256)throw s.wbError('WORKBENCH_ASSET_IMMUTABLE');
              m.assets.set(key,a);const meta=project.assets.find(x=>x.id===a.id);meta.sha256=a.sha256;meta.mimeType=a.mimeType;meta.byteLength=a.bytes.length;
            }
            return {value:putRevision(m,project,old)};
          }, {
            // A revision only reads this project, its sync marker and new asset keys.
            // Conflicts and outbox entries are append-only in this transaction.
            projects:[project.id], meta:['sync:'+project.id], outbox:[], conflicts:[],
            assets:prepared.map(a=>project.id+'/'+a.id)
          });if(result.conflict)throw s.wbError('WORKBENCH_REVISION_CONFLICT',result.conflict);return result.value;
        });
      },
      async getAsset(projectId,id) { const key=`${s.wbId(projectId)}/${s.wbId(id)}`;return backend.get?s.wbClone(await backend.get('assets',key) || null):atomic(['assets'],m=>s.wbClone(m.assets.get(key) || null)); },
      async saveView(projectId,view,{precondition,expectedRevision}={}) { const atomic=(names,fn,selections)=>guardedAtomic(names,fn,selections,precondition);
        s.wbJson(view);return atomic(['projects','views','meta'],m=>{
          const p=m.projects.get(s.wbId(projectId));if(!p || p.deleted)throw s.wbError('WORKBENCH_PROJECT_NOT_FOUND');
          const old=m.views.get(projectId);if(!Number.isSafeInteger(expectedRevision) || (old?.revision || 0)!==expectedRevision)throw s.wbError('WORKBENCH_VIEW_CONFLICT');
          const row={projectId,revision:expectedRevision+1,view:s.wbClone(view)};m.views.set(projectId,row);m.meta.set('lastProject',projectId);return row;
        });
      },
      async getView(projectId) { return atomic(['views'],m=>s.wbClone(m.views.get(projectId) || null)); },
      async getLastProjectId() { return atomic(['meta'],m=>m.meta.get('lastProject') || null); },
      async getWorkbenchSelection() { return atomic(['meta'],m=>s.wbClone(m.meta.get('workbenchSelection') || {revision:0,selection:{projectId:null,mode:'overview',hypothesisId:null,planId:null,figureId:null}})); },
      async saveWorkbenchSelection(selection,{precondition,expectedRevision}={}) { const atomic=(names,fn,selections)=>guardedAtomic(names,fn,selections,precondition);
        s.wbJson(selection);return atomic(['projects','meta'],m=>{
          const old=m.meta.get('workbenchSelection');if(!Number.isSafeInteger(expectedRevision)||(old?.revision || 0)!==expectedRevision)throw s.wbError('WORKBENCH_SELECTION_CONFLICT');
          const p=selection.projectId?m.projects.get(s.wbId(selection.projectId)):null;if(selection.projectId&&(!p||p.deleted))throw s.wbError('WORKBENCH_PROJECT_NOT_FOUND');
          if(selection.hypothesisId&&!p?.project.hypotheses.some(h=>h.id===selection.hypothesisId))throw s.wbError('WORKBENCH_ENTITY_NOT_FOUND');
          const plan=selection.planId?p?.project.plans.find(plan=>plan.id===selection.planId):null;if(selection.planId&&!plan)throw s.wbError('WORKBENCH_ENTITY_NOT_FOUND');if(selection.figureId&&!plan?.figures.some(f=>f.id===selection.figureId))throw s.wbError('WORKBENCH_ENTITY_NOT_FOUND');
          const row={revision:expectedRevision+1,selection:s.wbClone(selection)};m.meta.set('workbenchSelection',row);m.meta.set('lastProject',selection.projectId || null);return row;
        });
      },
      async setLastProjectId(projectId,{precondition,expectedRevision}={}) { const atomic=(names,fn,selections)=>guardedAtomic(names,fn,selections,precondition); return api.saveWorkbenchSelection({projectId,mode:'overview',hypothesisId:null,planId:null,figureId:null},{precondition,expectedRevision}); },
      async getEntityView(projectId,{kind,id,planId}={}) {
        if(!['hypothesis','figure'].includes(kind))throw s.wbError('WORKBENCH_INVALID_VIEW_SCOPE');const key=`${s.wbId(projectId)}/${kind}/${kind==='figure'?s.wbId(planId)+'/':''}${s.wbId(id)}`;
        return atomic(['views'],m=>s.wbClone(m.views.get(key) || null));
      },
      async saveEntityView(projectId,{kind,id,planId},view,{precondition,expectedRevision}={}) { const atomic=(names,fn,selections)=>guardedAtomic(names,fn,selections,precondition);
        s.wbJson(view);if(!['hypothesis','figure'].includes(kind))throw s.wbError('WORKBENCH_INVALID_VIEW_SCOPE');const key=`${s.wbId(projectId)}/${kind}/${kind==='figure'?s.wbId(planId)+'/':''}${s.wbId(id)}`;
        return atomic(['projects','views'],m=>{
          const p=m.projects.get(projectId);if(!p||p.deleted)throw s.wbError('WORKBENCH_PROJECT_NOT_FOUND');const exists=kind==='hypothesis'?p.project.hypotheses.some(h=>h.id===id):p.project.plans.find(plan=>plan.id===planId)?.figures.some(f=>f.id===id);if(!exists)throw s.wbError('WORKBENCH_ENTITY_NOT_FOUND');
          const old=m.views.get(key);if(!Number.isSafeInteger(expectedRevision)||(old?.revision || 0)!==expectedRevision)throw s.wbError('WORKBENCH_VIEW_CONFLICT');const row={projectId,kind,id,planId:planId || null,revision:expectedRevision+1,view:s.wbClone(view)};m.views.set(key,row);return row;
        });
      },
      async listViews(projectId) { return atomic(['views'],m=>[...m.views.values()].filter(r=>r.projectId===projectId).map(s.wbClone)); },
      async listConflicts() { return atomic(['conflicts'],m=>[...m.conflicts.values()].map(s.wbClone)); },
      async deleteProject(id,{precondition,expectedRevision}={}) { const atomic=(names,fn,selections)=>guardedAtomic(names,fn,selections,precondition); return mutate(id,expectedRevision,(m,old)=>{
        if(old.deleted)throw s.wbError('WORKBENCH_PROJECT_DELETED');const recycle={id:s.wbNewId('recycle'),projectId:id,kind:'project',original:old.project,createdAt:Date.now()};m.recycle.set(recycle.id,recycle);
        if(m.meta.get('lastProject')===id)m.meta.set('lastProject',null);const selected=m.meta.get('workbenchSelection');if(selected?.selection.projectId===id)m.meta.set('workbenchSelection',{revision:selected.revision+1,selection:{...selected.selection,projectId:null,mode:'overview',hypothesisId:null,planId:null,figureId:null}});return {...putRevision(m,old.project,old,true),recycleId:recycle.id};
      },precondition); },
      async deleteEntity(projectId,{kind,id,parentId,precondition,expectedRevision}={}) { const atomic=(names,fn,selections)=>guardedAtomic(names,fn,selections,precondition); return mutate(projectId,expectedRevision,(m,old)=>{
        if(old.deleted)throw s.wbError('WORKBENCH_PROJECT_DELETED');const previous=s.wbClone(old);const p=old.project;let list;
        if(kind==='plan')list=p.plans;else if(kind==='hypothesis')list=p.hypotheses;else if(kind==='figure')list=p.plans.find(x=>x.id===parentId)?.figures;else throw s.wbError('WORKBENCH_INVALID_RECYCLE_KIND');
        const index=list?.findIndex(x=>x.id===id) ?? -1;if(index<0)throw s.wbError('WORKBENCH_ENTITY_NOT_FOUND');
        const [original]=list.splice(index,1);const recycle={id:s.wbNewId('recycle'),projectId,kind,parentId:parentId || null,original,index,createdAt:Date.now()};
        const removedIds=removedEntityIds(original);
        // Remove navigation selections only; retain scientific references for explicit review.
        if(kind==='hypothesis'){recycle.associatedPlanIds=p.plans.filter(plan=>plan.hypothesisIds.includes(id)).map(plan=>plan.id);for(const plan of p.plans)plan.hypothesisIds=plan.hypothesisIds.filter(x=>x!==id);
          // Target-bound associations travel with the hypothesis; source records stay in the project.
          recycle.materialLinks=s.wbClone((p.materialLinks||[]).filter(link=>link.hypothesisId===id));
          if(p.materialLinks)p.materialLinks=p.materialLinks.filter(link=>link.hypothesisId!==id);
        }
        const clear=value=>clearNavigationSelection(value,removedIds);
        clear(p.lastView);for(const h of p.hypotheses)clear(h.view);for(const plan of p.plans){clear(plan.view);for(const f of plan.figures)clear(f.view);}recycle.viewSnapshots=[];for(const [key,view]of m.views)if(view.projectId===projectId){const before=s.wbClone(view);clear(view.view);if(s.wbJson(before.view)!==s.wbJson(view.view)||removedIds.has(view.id)){view.revision++;recycle.viewSnapshots.push({key,row:before,after:s.wbClone(view)});m.views.set(key,view);}}const selection=m.meta.get('workbenchSelection');if(selection?.selection.projectId===projectId){const before=s.wbJson(selection.selection);clear(selection.selection);if(s.wbJson(selection.selection)!==before){selection.revision++;m.meta.set('workbenchSelection',selection);}}
        m.recycle.set(recycle.id,recycle);return {...putRevision(m,p,previous),recycleId:recycle.id};
      },precondition); },
      async listRecycle(projectId) { return atomic(['recycle'],m=>[...m.recycle.values()].filter(r=>!projectId || r.projectId===projectId).map(s.wbClone)); },
      async restoreRecycle(recycleId,{precondition,expectedRevision}={}) { const atomic=(names,fn,selections)=>guardedAtomic(names,fn,selections,precondition);
        const item=await atomic(['recycle'],m=>s.wbClone(m.recycle.get(s.wbId(recycleId)) || null));if(!item)throw s.wbError('WORKBENCH_RECYCLE_NOT_FOUND');
        return mutate(item.projectId,expectedRevision,(m,old)=>{
          const current=m.recycle.get(recycleId);if(!current)throw s.wbError('WORKBENCH_RECYCLE_NOT_FOUND');const previous=s.wbClone(old);const p=old.project;
          if(item.kind==='project'){if(!old.deleted)throw s.wbError('WORKBENCH_RESTORE_CONFLICT');old.project=s.wbClone(item.original);}
          else {if(old.deleted)throw s.wbError('WORKBENCH_PROJECT_DELETED');const list=item.kind==='plan'?p.plans:item.kind==='hypothesis'?p.hypotheses:p.plans.find(x=>x.id===item.parentId)?.figures;if(!list)throw s.wbError('WORKBENCH_RESTORE_PARENT_MISSING');if(list.some(x=>x.id===item.original.id))throw s.wbError('WORKBENCH_RESTORE_CONFLICT');list.splice(Math.min(item.index,list.length),0,s.wbClone(item.original));if(item.kind==='hypothesis')for(const plan of p.plans)if(item.associatedPlanIds?.includes(plan.id)&&!plan.hypothesisIds.includes(item.original.id))plan.hypothesisIds.push(item.original.id);}
          if(item.kind==='hypothesis'&&item.materialLinks?.length){
            p.materialLinks||=[];
            for(const link of item.materialLinks){
              if(p.materialLinks.some(existing=>existing.id===link.id))throw s.wbError('WORKBENCH_RESTORE_CONFLICT');
              p.materialLinks.push(s.wbClone(link));
            }
          }
          const removedIds=removedEntityIds(item.original);
          for(const snapshot of item.viewSnapshots || []){
            const current=m.views.get(snapshot.key);let after=snapshot.after;
            // Legacy recycle rows omitted the deletion result; reconstruct it using
            // the same navigation clearing rule without changing stored old data.
            if(!after){after=s.wbClone(snapshot.row);after.revision++;clearNavigationSelection(after.view,removedIds);}
            if(current&&s.wbJson(current)!==s.wbJson(after))continue;
            m.views.set(snapshot.key,{...s.wbClone(snapshot.row),revision:(current?.revision || 0)+1});
          }m.recycle.delete(recycleId);return putRevision(m,old.project,previous,false);
        },precondition);
      },
      async listOutbox() { return atomic(['outbox'],m=>[...m.outbox.values()].sort((a,b)=>a.revision-b.revision).map(s.wbClone)); },
      async getSyncStatus(projectId) { return atomic(['meta'],m=>s.wbClone(m.meta.get(`sync:${projectId}`) || {localSaved:false,state:'localSaved',revision:0,syncedRevision:0})); },
      async settleOutbox(item,state,error=null) { return atomic(['projects','outbox','meta'],m=>{
        const queued=m.outbox.get(item.id);if(!queued)return;const p=m.projects.get(item.projectId);queued.state=state;queued.attempts++;queued.error=error;m.outbox.set(item.id,queued);
        if(p?.revision===item.revision && p.deleted===item.deleted)m.meta.set(`sync:${item.projectId}`,{localSaved:true,localSavedAt:m.meta.get(`sync:${item.projectId}`)?.localSavedAt||null,syncedAt:state==='synced'?Date.now():m.meta.get(`sync:${item.projectId}`)?.syncedAt||null,state:state==='synced'?'synced':state==='pending'?'pendingDir':state==='obsolete'?'pendingDir':'failed',revision:p.revision,syncedRevision:state==='synced'?p.revision:(m.meta.get(`sync:${item.projectId}`)?.syncedRevision || 0),error});
      },{projects:[item.projectId],outbox:[item.id],meta:['sync:'+item.projectId]}); },
      // All validation/hash work happens before one transaction: invalid imports cannot partially appear.
      async importProjects(entries,{selection,precondition}={}) { const atomic=(names,fn,selections)=>guardedAtomic(names,fn,selections,precondition);
        for(const entry of entries){s.wbValidateProject(entry.project);for(const a of entry.assets || [])if(await s.wbSha256(a.bytes)!==a.sha256)throw s.wbError('WORKBENCH_ASSET_HASH_MISMATCH');}
        return atomic(['projects','assets','outbox','meta','views'],m=>{
          for(const e of entries)if(m.projects.has(e.project.id))throw s.wbError('WORKBENCH_IMPORT_ID_COLLISION');
          const rows=entries.map(e=>{for(const a of e.assets || [])m.assets.set(`${e.project.id}/${a.id}`,{...s.wbClone(a),projectId:e.project.id});if(e.view)m.views.set(e.project.id,{projectId:e.project.id,revision:1,view:s.wbClone(e.view)});for(const v of e.entityViews || []){const key=`${e.project.id}/${v.kind}/${v.kind==='figure'?v.planId+'/':''}${v.id}`;m.views.set(key,{...s.wbClone(v),projectId:e.project.id,revision:1});}return putRevision(m,e.project,null);});if(selection){m.meta.set('workbenchSelection',{revision:(m.meta.get('workbenchSelection')?.revision || 0)+1,selection:s.wbClone(selection)});m.meta.set('lastProject',selection.projectId || null);}return rows;
        },{assets:entries.flatMap(e=>(e.assets || []).map(a=>`${e.project.id}/${a.id}`))});
      }
    };return api;
  }
  return { createMemoryResearchWorkbenchBackend, createIndexedDbResearchWorkbenchBackend, createResearchWorkbenchStore };
});


;/* native/core/library-classification.js */
(() => {
  'use strict';
  let catalogStore, projectStore, pending;
  const catalog=()=>catalogStore ||= BrevessLibraryCatalog.createLibraryCatalogStore();
  const projects=()=>projectStore ||= SciLLM.createResearchWorkbenchStore();
  const fold=s=>String(s).normalize('NFKC').trim().toLowerCase();
  const diff=(a,b)=>[...a].filter(id=>!b.has(id));
  function el(tag,text,cls) {
    const node=document.createElement(tag);
    if(text!==undefined)node.textContent=text;
    if(cls)node.className=cls;
    return node;
  }
  function button(label,action) {
    const node=el('button',label);node.type='button';node.onclick=action;return node;
  }

  function choose(options={}) {
    if(pending)return pending;
    const dialog=el('dialog',undefined,'library-classification');
    const form=el('form');form.method='dialog';dialog.append(form);
    const edit=options.mode==='edit';
    form.append(el('h2',edit?'编辑文献分类':options.pdf?'保存 PDF':'保存当前资料'));
    if(options.title)form.append(el('p',options.title,'classification-title'));
    let page;
    if(!edit&&!options.pdf){
      const label=el('label',undefined,'classification-page');page=el('input');page.type='checkbox';page.name='page';page.checked=true;
      label.append(page,'包含网页与离线阅读副本');form.append(label);
    }
    const fields=el('section'),status=el('p','正在读取课题和标签…','classification-status');status.setAttribute('role','status');
    const actions=el('footer'),cancel=button('取消',()=>dialog.close()),confirm=el('button',edit?'保存分类':'保存');
    confirm.type='submit';confirm.className='primary';confirm.disabled=edit;
    actions.append(cancel,confirm);form.append(fields,status,actions);
    let readChanges=()=>null;
    pending=new Promise(resolve=>{
      let settled=false;
      const finish=result=>{
        if(settled)return;
        settled=true;
        if(dialog.open)dialog.close();
        dialog.remove();
        pending=null;
        resolve(result);
      };
      form.onsubmit=e=>{
        e.preventDefault();
        const result={page:page?.checked??true,classification:readChanges()};
        options.onConfirm?.();
        finish(result);
      };
      cancel.onclick=()=>finish(null);
      dialog.addEventListener('cancel',e=>{e.preventDefault();finish(null);},{once:true});
      dialog.addEventListener('close',()=>finish(null),{once:true});
    });
    document.body.append(dialog);dialog.showModal();
    (async()=>{
      const [state,projectRows,aliases,legacyOptions]=await Promise.all([catalog().read(),projects().listProjects(),options.aliases(),
        typeof options.legacyOptions==='function'?options.legacyOptions().catch(()=>[]):options.legacyOptions||[]]);
      if(!dialog.open)return;
      const matches=state.entries.filter(e=>e.aliases.some(a=>aliases.includes(a)));
      if(matches.length>1||matches[0]?.removedAt)throw Error('此条目的身份存在冲突或已移除');
      const knownProjects=new Set([...(matches[0]?.projectIds||[]),...(options.queueProjects||[]).filter(id=>!matches[0]?.excludedQueueProjects?.includes(id))]),pickedProjects=new Set(knownProjects);
      const knownTags=new Set(matches[0]?.tagIds||[]),pickedTags=new Set(knownTags),created=new Map();
      const projectList=projectRows.map(r=>({id:r.id,name:r.project.name})).sort((a,b)=>a.name.localeCompare(b.name));
      const tagList=state.groups.filter(g=>!g.removedAt).flatMap(group=>group.tags.filter(t=>!t.removedAt).map(t=>({...t,group})));
      const legacy=new Set(legacyOptions.filter(s=>!tagList.some(t=>fold(t.name)===fold(s))));
      function section(title,placeholder,render){
        const section=el('section'),head=el('h3',title),input=el('input'),list=el('div',undefined,'classification-options');
        input.type='search';input.placeholder=placeholder;input.setAttribute('aria-label',placeholder);list.setAttribute('aria-label',title);
        section.append(head,input,list);fields.append(section);
        const refresh=()=>{list.replaceChildren();render(list,input,refresh);};
        input.oninput=refresh;input.addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();list.querySelector('[data-create-tag]')?.click();}});
        refresh();
      }
      function chip(list,label,selected,action,groupName){
        const b=button(label,action);b.setAttribute('aria-pressed',String(selected));
        if(groupName){const g=el('small',groupName);b.append(g);}list.append(b);return b;
      }
      section('所属课题','搜索课题，可多选',(list,input,refresh)=>{
        for(const project of projectList.filter(p=>fold(p.name).includes(fold(input.value)))){
          chip(list,project.name,pickedProjects.has(project.id),()=>{pickedProjects.has(project.id)?pickedProjects.delete(project.id):pickedProjects.add(project.id);refresh();});
        }
        if(!list.children.length)list.append(el('small',projectList.length?'没有匹配的课题':'暂无课题，可稍后在课题工作台创建。'));
      });
      section('标签','搜索或新建标签',(list,input,refresh)=>{
        const query=fold(input.value);
        for(const tag of tagList.filter(t=>fold(t.name).includes(query)||fold(t.group.name).includes(query))){
          chip(list,tag.name,pickedTags.has(tag.id),()=>{
            if(pickedTags.has(tag.id))pickedTags.delete(tag.id);
            else{if(tag.group.mode==='single')for(const old of tag.group.tags)pickedTags.delete(old.id);pickedTags.add(tag.id);}
            refresh();
          },tag.group.name);
        }
        for(const label of new Set([...legacy,...created.values()])){
          const key=fold(label);
          if(!key.includes(query)||tagList.some(t=>fold(t.name)===key))continue;
          chip(list,label,created.has(key),()=>{created.has(key)?created.delete(key):created.set(key,label);refresh();});
        }
        const label=input.value.trim();
        if(query&&!created.has(query)&&!tagList.some(t=>fold(t.name)===query)&&![...legacy].some(s=>fold(s)===query)){
          const add=button('＋ 新建「'+label+'」',()=>{created.set(query,label);input.value='';refresh();input.focus();});
          add.dataset.createTag='';add.disabled=label.length>240;list.append(add);
        }
      });
      if(options.legacyTags?.length)fields.append(el('small','来源标签 · '+options.legacyTags.join('、')));
      status.textContent=edit?'':'两项都可留空，稍后可在文献总库「未分类」补充。';
      readChanges=()=>{
        const delta={addProjects:diff(pickedProjects,knownProjects),removeProjects:diff(knownProjects,pickedProjects),
          addTags:diff(pickedTags,knownTags),removeTags:diff(knownTags,pickedTags),newTags:[...created.values()]};
        return Object.values(delta).some(arr=>arr.length)?{aliases,delta}:null;
      };
      confirm.disabled=false;
    })().catch(e=>{if(dialog.open)status.textContent=edit?'读取分类失败：'+e.message:'暂时无法读取分类，可先保存资料。';});
    return pending;
  }

  async function apply(choice,aliases=choice?.aliases) {
    if(!choice)return;
    const store=catalog(),key=crypto.randomUUID();
    const availableProjects=new Set((await projects().listProjects()).map(p=>p.id));
    if(choice.delta.addProjects.some(id=>!availableProjects.has(id)))throw Error('所选课题已移除，请重新选择。');
    for(let attempt=0;attempt<3;attempt++){
      const state=await store.read();
      try{return await store.execute({expectedRevision:state.revision,idempotencyKey:key,command:{type:'entry.classify',aliases,...choice.delta}});}
      catch(error){if(error.code!=='LIBRARY_CATALOG_REVISION_CONFLICT'||attempt===2)throw error;}
    }
  }
  globalThis.BrevessClassification={choose,apply};
})();


;/* native/workspace-storage-choices.js */
(() => {
    'use strict';
    let pending = null;
    function choose(mode, options) {
        if (mode === 'save') return globalThis.BrevessClassification.choose(options);
        if (pending) return pending;
        const dialog = document.createElement('dialog');
        dialog.className = 'brevess-storage-choice';
        dialog.setAttribute('aria-labelledby', 'deleteLocalTitle');
        dialog.innerHTML = `<form method="dialog">
          <h3 id="deleteLocalTitle">删除当前资料</h3>
          <label><input name="page" type="checkbox">网页正文与离线副本</label>
          <fieldset><legend>用户数据</legend>
            <label><input name="modules" value="highlights" type="checkbox">高亮和备注</label>
            <label><input name="modules" value="figures" type="checkbox">图解</label>
            <label><input name="modules" value="chat" type="checkbox">问答</label>
            <label><input name="modules" value="notes" type="checkbox">笔记</label>
            <label><input name="modules" value="reading" type="checkbox">大纲分析、缩略词表与翻译</label>
          </fieldset>
          <small>只删除当前资料中勾选的内容。删除后无法撤销。</small>
          <div><button value="cancel" autofocus>取消</button><button value="confirm" disabled>删除所选内容</button></div>
        </form>`;
        const form = dialog.querySelector('form');
        form.addEventListener('change', () => {
            form.querySelector('[value="confirm"]').disabled = !form.querySelector('input:checked');
        });
        document.body.append(dialog);
        pending = new Promise(resolve => {
            dialog.addEventListener('close', () => {
                const values = new FormData(form);
                const choice = { page: values.has('page'), modules: values.getAll('modules') };
                dialog.remove();
                pending = null;
                resolve(dialog.returnValue === 'confirm' && (choice.page || choice.modules.length) ? choice : null);
            }, { once: true });
            dialog.showModal();
        });
        return pending;
    }
    globalThis.BrevessWorkspaceChoices = { choose };
})();


;/* native/web-filters-general/ux-context.js */
(function(g,factory){const api=factory();if(typeof module==='object')module.exports=api;g.WFGUXContext=api;})(globalThis,function(){
'use strict';
function cleanReadingRequest(question){
 const text=String(question||'').trim().normalize('NFKC');
 if(/^(?:请(?:帮我)?|帮我)?(?:开启|切换到|做一个|做成)?(?:纯净|专注)阅读(?:界面|模式)?[。!]?$/u.test(text)||
    /^\/?(?:优化阅读滤镜|阅读滤镜|出版社论文纯净阅读|clean reading(?: filter)?|clean publisher article)$/iu.test(text))return true;
 const catalog=globalThis.SciLLM;
 const builtin=catalog?.DEFAULT_DISPLAY_QUICK_PROMPTS?.find(row=>row.id==='publisher_clean');
 if(builtin&&text===builtin.prompt.normalize('NFKC'))return true;
 if(!/^Identify the article column,/i.test(text))return false;
 return catalog?.getBuiltinCatalog?.('en')?.settings?.displayQuickPrompts?.some(row=>row.id==='publisher_clean'&&row.prompt.normalize('NFKC')===text)===true;
}
function outlineIntent(question){const q=String(question||'').trim();return /(?:调整|修改|自定义|重做|设置|分组|过滤).{0,18}(?:插件)?(?:大纲|目录)|(?:提取|生成).{0,12}(?:插件|侧栏).{0,8}(?:大纲|目录)|(?:大纲|目录).{0,18}(?:提取|分组|层级|范围|字段|排除)|(?:按|每)(?:每)?(?:条|个|篇|项).{0,20}(?:动态|帖子|消息|文章|事件|活动|结果).{0,25}(?:列出|提取|显示|分组)|(?:adjust|customize|change|extract|group).{0,30}(?:outline|toc)/i.test(q);}
function route({question='',adjustmentMode='display',contextScope={},webSearch={mode:'off'},sourceIds=[],adjusting=false,hasAuxiliarySources=false}={}){
 const mode=webSearch?.mode??'off';
 if(!['off','on','deep','auto'].includes(mode))throw Error('WEB_SEARCH_MODE_INVALID');
 const scoped=['sectionIds','sectionTitles','scopes'].some(k=>Array.isArray(contextScope?.[k])&&contextScope[k].length>0);
 if(adjusting&&(adjustmentMode==='outline'||outlineIntent(question))){if(scoped)throw Error('ORIGINAL_CONTEXT_COMBINATION_UNSUPPORTED');return {kind:'outline',webSearch:{mode:'off',enabled:false},contextScope};}
 if(adjusting){if(scoped)throw Error('ORIGINAL_CONTEXT_COMBINATION_UNSUPPORTED');return {kind:'display',webSearch:{mode:'off',enabled:false},contextScope};}
 if(sourceIds.length<=1&&(!hasAuxiliarySources||scoped||mode!=='off'))return {kind:'original',scoped,webSearch:{mode,enabled:['on','deep'].includes(mode)},contextScope};
 if(scoped||mode!=='off')throw Error('ORIGINAL_CONTEXT_COMBINATION_UNSUPPORTED');
 return {kind:'research',webSearch:{mode:'off',enabled:false},contextScope};
}
function shouldSubmit(e){return e.key==='Enter'&&!e.shiftKey&&!e.altKey&&!e.ctrlKey&&!e.metaKey&&!e.isComposing&&!e.composing&&e.keyCode!==229;}
return {route,shouldSubmit,outlineIntent,cleanReadingRequest};
});


;/* native/providers/provider-registry.js */
(function attach(root, factory) {
  const api = factory(root.SciLLM || {});
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.SciLLM = Object.assign(root.SciLLM || {}, api);
})(typeof globalThis !== 'undefined' ? globalThis : this, function factory(shared) {
  const DEFINITIONS = {
    openai: {
      label: 'OpenAI', defaultModel: 'gpt-5-mini',
      models: ['gpt-5-mini', 'gpt-5', 'gpt-4.1'],
      supportsVision: true, visionInputFormat: 'openai',
      contextWindowTokens: 128000, maxOutputTokens: 65536
    },
    anthropic: {
      label: 'Anthropic Claude', defaultModel: 'claude-sonnet-4-6',
      models: ['claude-sonnet-4-6', 'claude-opus-4-7', 'claude-opus-4-6', 'claude-haiku-4-5'],
      supportsVision: true, visionInputFormat: 'anthropic',
      contextWindowTokens: 200000, maxOutputTokens: 65536
    },
    gemini: {
      label: 'Google Gemini', defaultModel: 'gemini-3.6-flash',
      models: ['gemini-3.6-flash', 'gemini-3.5-flash', 'gemini-3.5-flash-lite', 'gemini-2.5-pro', 'gemini-2.5-flash'],
      supportsVision: true, visionInputFormat: 'gemini',
      contextWindowTokens: 128000, maxOutputTokens: 65536
    },
    deepseek: {
      label: 'DeepSeek', defaultModel: 'deepseek-flash',
      models: [
        'deepseek-flash', 'deepseek-v4-pro', 'deepseek-v4-flash', 'deepseek-v4-flash-vision-exp'
      ],
      supportsVision: false, visionInputFormat: 'none',
      contextWindowTokens: 128000, maxOutputTokens: 65536
    },
    typesafe: {
      label: 'TypeSafe Jev（文本判定）', defaultModel: 'jev-latest',
      models: ['jev-latest', 'jev-1.13.0', 'jev-preview'],
      supportsVision: false, visionInputFormat: 'none',
      supportedTaskIds: ['document_highlight', 'semantic_find'], textGeneration: false,
      typedDecisions: true, decisionTypes: ['noul', 'choice'],
      contextWindowTokens: 64000, maxStateQuestionTokens: 32000,
      maxOutputTokens: 32768
    },
    'codex-local': {
      label: '本机 Codex', defaultModel: 'auto',
      models: ['auto'],
      supportsVision: true, visionInputFormat: 'codex-local',
      contextWindowTokens: 400000, maxOutputTokens: 65536,
      localOnly: true
    },
    'deepseek-harness': {
      label: '本机 DeepSeek Harness', defaultModel: 'deepseek-flash',
      models: ['deepseek-flash', 'deepseek-v4-pro'],
      supportsVision: false, visionInputFormat: 'deepseek-harness',
      contextWindowTokens: 1000000, maxOutputTokens: 256000,
      localOnly: true
    },
    'openai-compatible': {
      label: '自定义 OpenAI 兼容接口', defaultModel: '', requiresBaseUrl: true,
      models: [], supportsVision: false, visionInputFormat: 'openai',
      contextWindowTokens: 32768, maxOutputTokens: 65536
    }
  };

  const COMPATIBLE_PROVIDER_PRESETS = [
    {
      id: 'custom', label: '自定义 OpenAI 兼容接口',
      description: '手动填写服务地址、模型名称和鉴权方式。',
      baseUrl: '', defaultModel: '', authHeader: 'Authorization', authPrefix: 'Bearer',
      jsonMode: true, supportsVision: false
    },
    {
      id: 'grok', label: 'Grok（xAI）',
      description: 'xAI 官方 OpenAI 兼容接口。',
      baseUrl: 'https://api.x.ai/v1', defaultModel: 'grok-4.7',
      authHeader: 'Authorization', authPrefix: 'Bearer', jsonMode: true, supportsVision: true
    },
    {
      id: 'kimi', group: 'domestic', label: 'Kimi（月之暗面）',
      description: 'Kimi 官方 OpenAI Chat Completions 接口。',
      baseUrl: 'https://api.moonshot.cn/v1', defaultModel: 'kimi-k3',
      authHeader: 'Authorization', authPrefix: 'Bearer', jsonMode: true, supportsVision: true
    },
    {
      id: 'zhipu', group: 'domestic', label: '智谱 GLM',
      description: '智谱开放平台通用 API。',
      baseUrl: 'https://open.bigmodel.cn/api/paas/v4', defaultModel: 'glm-5.2',
      authHeader: 'Authorization', authPrefix: 'Bearer', jsonMode: true, supportsVision: false
    },
    {
      id: 'doubao', group: 'domestic', label: '豆包（火山方舟）',
      description: '火山方舟 OpenAI 兼容 Chat 接口。',
      baseUrl: 'https://ark.cn-beijing.volces.com/api/v3',
      defaultModel: 'doubao-seed-2-0-lite-260215',
      authHeader: 'Authorization', authPrefix: 'Bearer', jsonMode: true, supportsVision: false
    },
    {
      id: 'qwen', group: 'domestic', label: '通义千问（阿里云百炼）',
      description: '阿里云百炼 OpenAI 兼容接口（北京地域）。',
      baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1', defaultModel: 'qwen-flash',
      authHeader: 'Authorization', authPrefix: 'Bearer', jsonMode: true, supportsVision: false
    },
    {
      id: 'hunyuan-tokenhub', group: 'domestic', label: '腾讯混元（TokenHub）',
      description: '腾讯云当前推荐的 TokenHub 接口，需要 TokenHub API Key。',
      baseUrl: 'https://tokenhub.tencentmaas.com/v1', defaultModel: 'hy3-preview',
      authHeader: 'Authorization', authPrefix: 'Bearer', jsonMode: true, supportsVision: false
    },
    {
      id: 'hunyuan-classic', group: 'domestic', label: '腾讯混元（经典 API）',
      description: '适用于已有混元经典 API Key 的账户。',
      baseUrl: 'https://api.hunyuan.cloud.tencent.com/v1', defaultModel: 'hunyuan-turbos-latest',
      authHeader: 'Authorization', authPrefix: 'Bearer', jsonMode: true, supportsVision: false
    },
    {
      id: 'qianfan', group: 'domestic', label: '百度千帆',
      description: '千帆 v2 OpenAI 兼容接口。',
      baseUrl: 'https://qianfan.baidubce.com/v2', defaultModel: 'ernie-4.5-turbo-32k',
      authHeader: 'Authorization', authPrefix: 'Bearer', jsonMode: true, supportsVision: false
    },
    {
      id: 'minimax', group: 'domestic', label: 'MiniMax',
      description: 'MiniMax M2.7 OpenAI 兼容文本接口。',
      baseUrl: 'https://api.minimaxi.com/v1', defaultModel: 'MiniMax-M2.7',
      authHeader: 'Authorization', authPrefix: 'Bearer', jsonMode: true, supportsVision: false
    }
  ];

  const FACTORY_EXPORTS = {
    openai: 'createOpenAIAdapter',
    anthropic: 'createAnthropicAdapter',
    gemini: 'createGeminiAdapter',
    deepseek: 'createDeepSeekAdapter',
    typesafe: 'createTypeSafeAdapter',
    'codex-local': 'createCodexLocalAdapter',
    'deepseek-harness': 'createDeepSeekHarnessAdapter',
    'openai-compatible': 'createOpenAICompatibleAdapter'
  };

  function runtimeShared() {
    if (typeof globalThis !== 'undefined' && globalThis.SciLLM) {
      return globalThis.SciLLM;
    }
    return shared;
  }

  function getProviderDefinitions() {
    const definitions = JSON.parse(JSON.stringify(DEFINITIONS));
    const highlightVersion = runtimeShared().JEV_HIGHLIGHT_ALGORITHM_VERSION;
    const semanticFindVersion = runtimeShared().SEMANTIC_FIND_VERSION || 'semantic-find-v1';
    definitions.typesafe.taskAlgorithmVersions = {
      semantic_find: String(semanticFindVersion)
    };
    if (typeof highlightVersion === 'string' && highlightVersion) {
      definitions.typesafe.taskAlgorithmVersions.document_highlight = highlightVersion;
    }
    return definitions;
  }

  function getCompatibleProviderPresets() {
    return JSON.parse(JSON.stringify(COMPATIBLE_PROVIDER_PRESETS));
  }

  function noReasoningCapability() {
    return {
      supported: false,
      mode: 'none',
      levels: [],
      defaultLevel: 'auto'
    };
  }

  function reasoningCapability(mode, levels, defaultLevel = 'auto') {
    return {
      supported: true,
      mode,
      levels: [...levels],
      defaultLevel
    };
  }

  // Model catalogs carry capabilities, not credentials or page content. Bind
  // them to the service endpoint so a different gateway cannot inherit them.
  function modelCapabilityScope(providerId, config = {}) {
    return JSON.stringify([providerId, String(config.baseUrl || '').trim().replace(/\/+$/, ''), String(config.presetId || '')]);
  }

  function modelReasoningMetadata(item, providerId) {
    let raw = item?.reasoningEfforts ?? item?.supportedReasoningEfforts ?? item?.supported_reasoning_efforts;
    const thinking = item?.capabilities?.thinking;
    const effort = item?.capabilities?.effort;
    if (providerId === 'anthropic' && effort && typeof effort.supported === 'boolean') {
      raw = effort.supported ? Object.keys(effort).filter(key => key !== 'supported' && effort[key]?.supported === true) : [];
    }
    if (!Array.isArray(raw)) return thinking?.supported === false ? noReasoningCapability() : null;
    const levels = [...new Set(raw.map(value => typeof value === 'string' ? value : value?.reasoningEffort ?? value?.effort ?? value?.id)
      .filter(value => typeof value === 'string' && /^[a-z][a-z0-9_-]{0,63}$/.test(value)))].slice(0, 32);
    if (!levels.length) return noReasoningCapability();
    const advertisedDefault = item.defaultReasoningEffort ?? item.default_reasoning_effort;
    const offLevel = levels.find(level => ['off', 'none', 'disabled'].includes(level));
    return { supported: true, mode: 'effort', levels: ['auto', ...levels.filter(level => level !== 'auto')],
      defaultLevel: levels.includes(advertisedDefault) ? advertisedDefault : 'auto',
      canDisable: Boolean(offLevel) || thinking?.types?.disabled?.supported === true,
      offLevel: offLevel || 'auto',
      ...(thinking?.types?.adaptive?.supported === true ? { thinkingType: 'adaptive' } : {}) };
  }

  function buildModelCapabilityCatalog(providerId, config, models, fetchedAt = Date.now()) {
    const entries = [];
    for (const item of (Array.isArray(models) ? models : []).slice(0, 500)) {
      const id = String(item?.id || item?.model || '').trim();
      if (!id || id.length > 256) continue;
      const reasoning = modelReasoningMetadata(item, providerId);
      const web = item?.capabilities?.server_tools?.web_search?.supported ?? item?.webSearchSupported;
      if (!reasoning && typeof web !== 'boolean') continue;
      entries.push({ id, ...(reasoning ? { reasoning } : {}), ...(typeof web === 'boolean' ? { webSearch: web } : {}) });
      if (providerId === 'codex-local' && item.isDefault === true) entries.push({ ...entries[entries.length - 1], id: 'auto' });
    }
    return { scope: modelCapabilityScope(providerId, config), fetchedAt, models: entries };
  }

  function getDeclaredModelCapabilities(providerId, config = {}) {
    const catalog = config.modelCapabilityCatalog;
    if (!catalog || catalog.scope !== modelCapabilityScope(providerId, config)) return null;
    if (!Array.isArray(catalog.models)) return null;
    const item = catalog.models.find(item => item?.id === String(config.model || '').trim());
    if (!item) return null;
    const raw = item.reasoning;
    const levels = Array.isArray(raw?.levels) ? [...new Set(raw.levels.filter(value =>
      typeof value === 'string' && /^[a-z][a-z0-9_-]{0,63}$/.test(value)))].slice(0, 32) : [];
    const reasoning = raw?.supported === false ? noReasoningCapability() :
      raw?.supported === true && levels.length ? {
        supported: true, mode: raw.mode === 'toggle' ? 'toggle' : 'effort', levels,
        defaultLevel: levels.includes(raw.defaultLevel) ? raw.defaultLevel : levels.includes('auto') ? 'auto' : levels[0],
        ...(typeof raw.canDisable === 'boolean' ? { canDisable: raw.canDisable } : {}),
        ...(levels.includes(raw.offLevel) ? { offLevel: raw.offLevel } : {}),
        ...(raw.thinkingType === 'adaptive' ? { thinkingType: 'adaptive' } : {})
      } : null;
    return { ...(reasoning ? { reasoning } : {}), ...(typeof item.webSearch === 'boolean' ? { webSearch: item.webSearch } : {}) };
  }

  function reasoningCanDisable(providerId, config, capability = getProviderReasoningCapabilities(providerId, config)) {
    if (!capability?.supported) return false;
    if (typeof capability.canDisable === 'boolean') return capability.canDisable;
    return capability.mode === 'toggle' || ['deepseek', 'deepseek-harness'].includes(providerId) ||
      capability.levels.some(level => ['none', 'off', 'disabled'].includes(level));
  }

  function getProviderReasoningCapabilities(providerId, config = {}) {
    const declared = getDeclaredModelCapabilities(providerId, config)?.reasoning;
    if (declared && ['openai', 'anthropic', 'gemini', 'deepseek', 'codex-local', 'deepseek-harness', 'openai-compatible'].includes(providerId)) {
      // A catalog cannot enable a parameter on a protocol the adapter lacks.
      if (providerId === 'openai' && /\/chat\/completions(?:[/?#]|$)/i.test(String(config.baseUrl || ''))) return noReasoningCapability();
      return { ...declared, levels: [...declared.levels] };
    }
    const model = normalizedModelName(config);
    if (providerId === 'openai') {
      if (/\/chat\/completions(?:[/?#]|$)/i.test(String(config.baseUrl || ''))) {
        return noReasoningCapability();
      }
      if (/^(?:gpt-5(?:[-_.]|$)|o(?:1|3|4)(?:[-_.]|$))/.test(model)) {
        if (/^gpt-5-pro(?:[-_.]|$)/.test(model)) {
          return reasoningCapability('effort', ['auto', 'high']);
        }
        if (/^gpt-5\.(?:2|4)-pro(?:[-_.]|$)/.test(model)) {
          return reasoningCapability('effort', ['auto', 'medium', 'high', 'xhigh']);
        }
        if (/^gpt-5\.6(?:[-_.]|$)/.test(model)) {
          return reasoningCapability('effort', [
            'auto', 'none', 'low', 'medium', 'high', 'xhigh', 'max'
          ]);
        }
        if (/^gpt-5\.1(?:[-_.]|$)/.test(model)) {
          return reasoningCapability('effort', [
            'auto', 'none', 'low', 'medium', 'high'
          ]);
        }
        if (/^gpt-5\.(?:2|4)(?:[-_.]|$)/.test(model)) {
          return reasoningCapability('effort', [
            'auto', 'none', 'low', 'medium', 'high', 'xhigh'
          ]);
        }
        if (/^gpt-5(?:$|-20\d{2}|-(?:mini|nano|codex)(?:[-_.]|$))/.test(model)) {
          return reasoningCapability('effort', [
            'auto', 'minimal', 'low', 'medium', 'high'
          ]);
        }
        if (/^o(?:1|3|4)(?:[-_.]|$)/.test(model)) {
          return reasoningCapability('effort', /(?:^|[-_.])pro(?:[-_.]|$)/.test(model)
            ? ['auto', 'high'] : ['auto', 'low', 'medium', 'high']);
        }
      }
      return noReasoningCapability();
    }
    if (providerId === 'anthropic') {
      const opus47Plus = /^claude-opus-4-(?:7|8)(?:[-_.]|$)/.test(model);
      const opus45 = /^claude-opus-4-5(?:[-_.]|$)/.test(model);
      const effortModel = /^claude-(?:sonnet-4-6|opus-4-(?:5|6|7|8))(?:[-_.]|$)/
        .test(model);
      if (!effortModel) return noReasoningCapability();
      return reasoningCapability('effort', opus47Plus
        ? ['auto', 'low', 'medium', 'high', 'xhigh', 'max']
        : opus45
          ? ['auto', 'low', 'medium', 'high']
          : ['auto', 'low', 'medium', 'high', 'max']);
    }
    if (providerId === 'gemini') {
      if (/^gemini-3\.1-flash-lite-image(?:[-_.]|$)/.test(model)) {
        return reasoningCapability('effort', ['auto', 'minimal', 'high']);
      }
      if (/^gemini-3-pro-preview(?:[-_.]|$)/.test(model)) {
        return reasoningCapability('effort', ['auto', 'low', 'high']);
      }
      if (/^gemini-3\.1-pro-preview(?:[-_.]|$)/.test(model)) {
        return reasoningCapability('effort', ['auto', 'low', 'medium', 'high']);
      }
      if (/^gemini-(?:3\.(?:5|6)-flash(?:-lite)?|3\.1-flash-lite|3-flash-preview)(?:[-_.]|$)/
        .test(model)) {
        return reasoningCapability('effort', [
          'auto', 'minimal', 'low', 'medium', 'high'
        ]);
      }
      return noReasoningCapability();
    }
    if (providerId === 'deepseek') {
      // The official Chat Completions API lists deepseek-flash as a current
      // alias with the same explicit thinking toggle and effort controls.
      // Keep this exact so an undocumented future model is not inferred.
      return /^deepseek-(?:flash$|v4(?:[-_.]|$)|chat$|reasoner$)/.test(model)
        ? reasoningCapability('effort', ['low', 'high', 'max'], 'high')
        : noReasoningCapability();
    }
    if (providerId === 'codex-local') {
      return reasoningCapability('effort', [
        'auto', 'low', 'medium', 'high', 'xhigh'
      ]);
    }
    if (providerId === 'deepseek-harness' && ['deepseek-flash', 'deepseek-v4-pro'].includes(String(config?.model || '').trim())) {
      return reasoningCapability('effort', ['auto', 'low', 'high', 'max']);
    }
    if (providerId === 'openai-compatible') {
      const mode = String(config.reasoningMode || '').trim().toLowerCase();
      if (mode === 'effort') {
        return reasoningCapability('effort', [
          'auto', 'minimal', 'low', 'medium', 'high', 'xhigh'
        ]);
      }
      if (mode === 'toggle') {
        return reasoningCapability('toggle', ['auto', 'enabled', 'disabled']);
      }
    }
    return noReasoningCapability();
  }

  function normalizeReasoningForProvider(providerId, config = {}, requested = {}) {
    const requestedEnabled = requested?.enabled === true;
    const capability = getProviderReasoningCapabilities(providerId, config);
    if (!requestedEnabled) {
      const offLevel = capability.offLevel || capability.levels.find(level => ['none', 'off', 'disabled'].includes(level));
      return { enabled: false, effort: offLevel || 'auto' };
    }
    if (capability.supported !== true || !Array.isArray(capability.levels)) {
      return { enabled: false, effort: 'auto' };
    }
    if (capability.mode === 'toggle') {
      return capability.levels.includes('enabled')
        ? { enabled: true, effort: 'enabled' }
        : { enabled: false, effort: 'auto' };
    }

    let effort = String(requested?.effort || 'auto').trim().toLowerCase() || 'auto';
    if (providerId === 'deepseek' && !getDeclaredModelCapabilities(providerId, config)?.reasoning) {
      if (effort === 'disabled' || effort === 'none') {
        return { enabled: false, effort: 'auto' };
      }
      if (effort === 'enabled' || effort === 'auto') effort = capability.defaultLevel;
      else if (effort === 'minimal') effort = 'low';
      else if (effort === 'medium' || effort === 'xhigh') effort = 'high';
    }
    if (['none', 'disabled', 'off'].includes(effort)) {
      return normalizeReasoningForProvider(providerId, config, { enabled: false });
    }
    if (effort === 'auto' || capability.levels.includes(effort)) {
      return { enabled: true, effort };
    }
    const fallback = capability.levels.includes(capability.defaultLevel)
      ? capability.defaultLevel : 'auto';
    return { enabled: true, effort: fallback };
  }

  function getProviderCapabilities(providerId, config = {}) {
    const definition = DEFINITIONS[providerId];
    if (!definition) return {
      supportsVision: false,
      visionInputFormat: 'none',
      reasoning: noReasoningCapability()
    };
    // Official model aliases served by DeepSeek-V4.1-Flash (2026-09-25).
    // Match the documented API names only; Pro and speculative suffixes stay text-only.
    const deepSeekVision = providerId === 'deepseek' && [
      'deepseek-flash', 'deepseek-v4-flash', 'deepseek-v4-flash-vision-exp'
    ].includes(normalizedModelName(config));
    const harnessVision = providerId === 'deepseek-harness' && String(config?.model || '').trim() === 'deepseek-flash';
    const supportsVision = providerId === 'openai-compatible'
      ? config.supportsVision === true
      : harnessVision || deepSeekVision || definition.supportsVision === true;
    const capabilities = {
      supportsVision,
      visionInputFormat: supportsVision
        ? (deepSeekVision ? 'openai' : definition.visionInputFormat)
        : 'none',
      reasoning: getProviderReasoningCapabilities(providerId, config)
    };
    if (Array.isArray(definition.supportedTaskIds)) {
      capabilities.supportedTaskIds = [...definition.supportedTaskIds];
    }
    if (definition.textGeneration === false) capabilities.textGeneration = false;
    if (definition.typedDecisions === true) capabilities.typedDecisions = true;
    if (Array.isArray(definition.decisionTypes)) {
      capabilities.decisionTypes = [...definition.decisionTypes];
    }
    const algorithmVersion = runtimeShared().JEV_HIGHLIGHT_ALGORITHM_VERSION;
    const semanticFindVersion = runtimeShared().SEMANTIC_FIND_VERSION || 'semantic-find-v1';
    const taskAlgorithmVersions = definition.taskAlgorithmVersions || (
      providerId === 'typesafe'
        ? { semantic_find: String(semanticFindVersion) }
        : null
    );
    if (providerId === 'typesafe' && typeof algorithmVersion === 'string' &&
        algorithmVersion && taskAlgorithmVersions) {
      taskAlgorithmVersions.document_highlight = algorithmVersion;
    }
    if (taskAlgorithmVersions) {
      capabilities.taskAlgorithmVersions = { ...taskAlgorithmVersions };
    }
    if (Number(definition.maxStateQuestionTokens) > 0) {
      capabilities.maxStateQuestionTokens = Number(definition.maxStateQuestionTokens);
    }
    return capabilities;
  }

  function providerSupportsTask(providerId, taskId) {
    const definition = DEFINITIONS[providerId];
    if (!definition) return false;
    return !Array.isArray(definition.supportedTaskIds) ||
      definition.supportedTaskIds.includes(String(taskId || ''));
  }

  function validContextWindowOverride(value) {
    const numeric = Number(value);
    if (!Number.isFinite(numeric) || numeric < 8192 || numeric > 2000000) return null;
    return Math.round(numeric / 1024) * 1024;
  }

  function normalizedModelName(config = {}) {
    const model = String(config?.model || '').trim().toLowerCase();
    return model.split('/').at(-1) || model;
  }

  function knownModelCapacity(config = {}) {
    const model = normalizedModelName(config);
    if (model === 'deepseek-flash' || /^deepseek-v4-(?:pro|flash)(?:[-_.]|$)/.test(model)) {
      return { contextWindowTokens: 1000000, maxOutputTokens: 384000 };
    }
    if (/^grok-4\.7(?:[-_.]|$)/.test(model)) return { contextWindowTokens: 500000, maxOutputTokens: 32768 };
    if (/^gpt-4\.1(?:[-_.]|$)/.test(model)) {
      return { contextWindowTokens: 1047576, maxOutputTokens: 65536 };
    }
    if (/^gpt-5(?:[-_.]|$)/.test(model)) {
      return { contextWindowTokens: 400000, maxOutputTokens: 65536 };
    }
    if (/^gemini-(?:2\.5|3(?:\.|-|$))/.test(model)) {
      return { contextWindowTokens: 1000000, maxOutputTokens: 65536 };
    }
    if (/^jev(?:[-_.]|$)/.test(model)) {
      return { contextWindowTokens: 64000, maxOutputTokens: 32768 };
    }
    return null;
  }

  function getProviderContextWindowTokens(providerId, config = {}, override = null) {
    // Context limits are derived from the selected model; legacy overrides remain stored but no longer control allocation.
    const known = knownModelCapacity(config);
    if (known) return known.contextWindowTokens;
    return DEFINITIONS[providerId]?.contextWindowTokens || 32768;
  }

  function validOutputTokenOverride(value) {
    const numeric = Number(value);
    if (!Number.isFinite(numeric) || numeric < 512 || numeric > 2000000) return null;
    return Math.round(numeric);
  }

  function getProviderMaxOutputTokens(providerId, config = {}, override = null) {
    const explicit = validOutputTokenOverride(override);
    if (providerId === 'deepseek-harness') return Math.min(explicit || 256000, 256000);
    if (explicit) return explicit;
    const known = knownModelCapacity(config);
    if (known) return known.maxOutputTokens;
    return DEFINITIONS[providerId]?.maxOutputTokens || 65536;
  }

  function isHttpUrl(value) {
    try {
      const url = new URL(value);
      const loopback = url.hostname === 'localhost' || url.hostname === '127.0.0.1';
      return url.protocol === 'https:' || (url.protocol === 'http:' && loopback);
    } catch {
      return false;
    }
  }

  function validateProviderConfig(providerId, config) {
    const errors = [];
    if (!DEFINITIONS[providerId]) return ['providerId'];
    if (providerId === 'codex-local') {
      if (!String(config?.model || '').trim()) errors.push('model');
      const effort = String(config?.reasoningEffort || 'auto');
      if (!getProviderReasoningCapabilities(providerId, config).levels.includes(effort)) {
        errors.push('reasoningEffort');
      }
      return errors;
    }
    if (providerId === 'deepseek-harness') {
      if (!String(config?.model || '').trim() || String(config.model).trim() === 'auto') errors.push('model');
      if (!['auto', 'off', ...getProviderReasoningCapabilities(providerId, config).levels].includes(String(config?.reasoningEffort || 'auto'))) errors.push('reasoningEffort');
      return errors;
    }
    if (!String(config?.apiKey || '').trim()) errors.push('apiKey');
    if (!String(config?.model || '').trim()) errors.push('model');
    const baseUrl = String(config?.baseUrl || '').trim();
    if (providerId === 'typesafe' && baseUrl) {
      const normalized = baseUrl.replace(/\/+$/u, '');
      if (normalized !== 'https://api.typesafe.ai/v1' &&
          normalized !== 'https://api.typesafe.ai/v1/systemone') {
        errors.push('baseUrl');
      }
      return errors;
    }
    if ((DEFINITIONS[providerId].requiresBaseUrl || baseUrl) && !isHttpUrl(baseUrl)) {
      errors.push('baseUrl');
    }
    return errors;
  }

  function createProviderAdapter({ providerId, config, fetchImpl, nativeClient, harnessClient }) {
    const errors = validateProviderConfig(providerId, config);
    if (errors.length) throw new Error(`Invalid provider config: ${errors.join(',')}`);
    const factory = runtimeShared()[FACTORY_EXPORTS[providerId]];
    if (typeof factory !== 'function') {
      throw new Error(`Provider adapter is unavailable: ${providerId}`);
    }
    const adapterConfig = {
      ...config,
      __providerCapabilities: getProviderCapabilities(providerId, config),
      __reasoningCapabilities: getProviderReasoningCapabilities(providerId, config)
    };
    const adapter = providerId === 'deepseek-harness'
      ? factory(adapterConfig, harnessClient)
      : providerId === 'codex-local'
      ? factory(adapterConfig, nativeClient)
      : factory(adapterConfig, fetchImpl || fetch);
    adapter.maxOutputTokens = getProviderMaxOutputTokens(providerId, config);
    adapter.contextWindowTokens = getProviderContextWindowTokens(providerId, config);
    return adapter;
  }

  return {
    getProviderDefinitions,
    getCompatibleProviderPresets,
    getProviderCapabilities,
    providerSupportsTask,
    modelCapabilityScope,
    modelReasoningMetadata,
    buildModelCapabilityCatalog,
    getDeclaredModelCapabilities,
    reasoningCanDisable,
    getProviderReasoningCapabilities,
    normalizeReasoningForProvider,
    getProviderContextWindowTokens,
    getProviderMaxOutputTokens,
    validateProviderConfig,
    createProviderAdapter
  };
});


;/* native/web-filters-general/ux-composer.js */
(function(g,factory){const api=factory(g);if(typeof module==='object')module.exports=api;g.WFGComposer=api;})(globalThis,function(g){
'use strict';
const LEVEL_LABELS={auto:'自动',minimal:'最少',low:'低',medium:'中',high:'高',xhigh:'更高',max:'最高',ultra:'极高',enabled:'开启'};
function reasoningState(settings,selectedProfileId,api){
 const policy=settings?.taskPolicies?.article_chat||{},profileId=selectedProfileId||(policy.mode==='profile'?policy.profileId:settings?.globalProfileId),profile=settings?.profiles?.[profileId];
 if(!profile||typeof api?.getProviderReasoningCapabilities!=='function')return {supported:false,label:'思考',reason:'请先配置支持思考的模型',options:[],profileId:profileId||''};
 const config={...profile.config};config.model=api.taskModelForProfile?.(policy,profile,profileId)||config.model;
 const capability=api.getProviderReasoningCapabilities(profile.providerId,config);
 if(capability?.supported!==true)return {supported:false,label:'思考',reason:'当前模型不支持调节思考',options:[],profileId};
 const normalized=api.normalizeReasoningForProvider(profile.providerId,config,{enabled:policy.reasoningEnabled===true,effort:policy.reasoningEffort||'auto'});
 const canDisable=api.reasoningCanDisable?.(profile.providerId,config,capability)===true;
 const levels=capability.mode==='toggle'?['enabled']:(capability.levels||[]).filter(x=>!['none','disabled','off'].includes(x));
 const options=[...(canDisable?[{value:'off',label:'关闭',enabled:false,effort:'auto'}]:[]),...levels.map(level=>({value:level,label:LEVEL_LABELS[level]||level,enabled:true,effort:level}))];
 const value=normalized.enabled?normalized.effort:canDisable?'off':(levels.includes('auto')?'auto':capability.defaultLevel),label=normalized.enabled?'思考 · '+(LEVEL_LABELS[normalized.effort]||normalized.effort):'思考';
 return {supported:true,label,options,value,profileId,providerId:profile.providerId,config,normalized,canDisable};
}
const views=new WeakMap(),activeViews=new Set();let wrapped=false,nativeNetworkSync=null;
function icon(name){
 const paths={
  brain:'M6.6 15.5c-2.5.3-4.2-1.1-4.2-3.4 0-2 1-3.6 2.5-4.3.8-2.1 2.9-3.2 5-2.9 2-1.4 4.7-1.1 6.4.3 3.3.4 5.4 3.2 5.4 6.2 0 2.4-1.2 4.1-3.2 4.8l.7 3.3h-2.6l-1.8-3.9c-1.6.2-2.9 1.3-4.7 1.3-1.5 0-2.7-.5-3.5-1.4Z M6.6 13c.7-2 2.4-3 4.4-3 .3-1.4 1-2.3 2.2-3 M13 13.4c2.3-1.6 4.6-1.9 6.4-1.5',
  globe:'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0ZM3 12h18M12 3a17 17 0 0 1 0 18 17 17 0 0 1 0-18Z'
 };
 if(paths[name]){const ns='http://www.w3.org/2000/svg',svg=document.createElementNS(ns,'svg'),path=document.createElementNS(ns,'path');svg.setAttribute('viewBox','0 0 24 24');svg.setAttribute('width','20');svg.setAttribute('height','20');svg.setAttribute('fill','none');svg.setAttribute('stroke','currentColor');svg.setAttribute('stroke-width','1.6');svg.setAttribute('stroke-linecap','round');svg.setAttribute('stroke-linejoin','round');svg.setAttribute('aria-hidden','true');path.setAttribute('d',paths[name]);svg.append(path);return svg;}
 const i=document.createElement('i');i.className='ph ph-'+name;i.setAttribute('aria-hidden','true');return i;}
function control(text,name){const b=document.createElement('button');b.type='button';b.className='btn btn-secondary';if(name)b.append(icon(name));const span=document.createElement('span');span.textContent=text;b.append(span);return b;}
function node(tag,cls){const n=document.createElement(tag);n.className=cls;return n;}
function settings(){return typeof llmSettingsState!=='undefined'?llmSettingsState?.settings:null;}
function announce(v,message){const status=v.form.querySelector('.wfg-ux-status');if(status)status.textContent=message;}
function close(v,focus=false){if(!v.open)return;const {button,popup}=v.open;popup.hidden=true;button.setAttribute('aria-expanded','false');v.open=null;if(focus)button.focus();}
function open(v,button,popup,focus=true){if(v.open?.popup===popup){close(v,true);return;}close(v);popup.hidden=false;button.setAttribute('aria-expanded','true');v.open={button,popup};if(focus)popup.querySelector('[role^="menuitem"]:not(:disabled)')?.focus();}
function menuKeys(v,popup,event){const items=[...popup.querySelectorAll('[role^="menuitem"]:not(:disabled)')],at=items.indexOf(document.activeElement);let index=null;if((event.key==='Enter'||event.key===' ')&&items.includes(document.activeElement)){event.preventDefault();event.stopPropagation();document.activeElement.click();return;}if(event.key==='Escape'){event.preventDefault();event.stopPropagation();close(v,true);return;}if(event.key==='ArrowDown')index=(at+1)%items.length;if(event.key==='ArrowUp')index=(at-1+items.length)%items.length;if(event.key==='Home')index=0;if(event.key==='End')index=items.length-1;if(index!==null){event.preventDefault();event.stopPropagation();items[index]?.focus();}if(event.key==='Tab')close(v,true);}
function decorateFiles(v){const host=v.form.querySelector('#articleChatAttachments'),files=typeof articleChatAttachments!=='undefined'?articleChatAttachments:[];if(!host)return;for(const [i,chip]of [...host.children].entries()){if(chip.hasAttribute('data-composer-file'))continue;const file=files[i],name=chip.firstElementChild;if(!file||!name)continue;chip.dataset.composerFile='';const body=node('span','wfg-file-body'),kind=String(file.mediaType||file.mimeType||file.type||'').toLowerCase(),isImage=kind.startsWith('image/')||String(file.dataUrl||'').startsWith('data:image/');let art;if(isImage&&/^data:image\/(png|jpeg|webp);base64,/i.test(file.dataUrl||'')){art=document.createElement('img');art.src=file.dataUrl;art.alt='';}else art=icon(/\.pdf$/i.test(file.name)?'file-magnifying-glass':isImage?'image':'file-magnifying-glass');art.classList.add('wfg-file-art');body.append(name);const size=node('small','wfg-file-size'),bytes=Number(file.byteLength)||0,ext=String(file.name||'').split('.').at(-1).toUpperCase();size.textContent=(ext.length<=8?ext:'文件')+(bytes?' · '+(bytes>=1048576?(bytes/1048576).toFixed(1)+' MB':Math.max(1,Math.ceil(bytes/1024))+' KB'):'');body.append(size);chip.prepend(art,body);}}
function networkState(settings,selectedProfileId,api,sourceCount=1){
 const policy=settings?.taskPolicies?.article_chat||{},id=selectedProfileId||(policy.mode==='profile'?policy.profileId:settings?.globalProfileId),profile=settings?.profiles?.[id];
 const config={...profile?.config};config.model=api?.taskModelForProfile?.(policy,profile,id)||config.model;
 const capability=api?.getTaskWebSearchCapabilities?.(profile?.providerId,config,'article_chat')||{supported:false,modes:[]};
 return sourceCount>1?{supported:false,modes:[]}:capability;
}
function updateNetwork(v){const b=v.network;if(!b)return;
 const capability=networkState(settings(),v.profile?.value||'',g.SciLLM,v.state?.sourceIds?.length||1);
 b.hidden=v.state?.adjusting===true;b.disabled=!capability.supported||b.hidden;
 if(v.networkSlot)v.networkSlot.hidden=b.hidden;
 if(b.disabled&&v.open?.popup===v.networkMenu)close(v);
 if(typeof articleChatWebSearchMode==='undefined')return;
 if(!capability.modes.includes(articleChatWebSearchMode)){articleChatWebSearchMode='off';articleChatWebSearchEnabled=false;}
 const mode=articleChatWebSearchMode,on=mode!=='off',label={off:'关闭',on:'开启',deep:'深度检索',auto:'按需'}[mode]||'关闭';
 const description=capability.supported?'联网：'+label+'；点击选择模式':'联网已关闭；当前模型或问答范围不支持联网';
 b.setAttribute('aria-pressed',String(on));b.setAttribute('aria-label',description);b.dataset.searchMode=mode;
 b.title=description;
 if(!v.networkMenu)return;
 v.networkMenu.replaceChildren();
 for(const value of capability.modes){
  const item=control({off:'关闭 · 仅当前材料',on:'联网 · 搜索与读取链接',deep:'深度检索 · 多步查证',auto:'按需联网'}[value]||value);item.setAttribute('role','menuitemradio');item.setAttribute('aria-checked',String(value===mode));item.dataset.networkMode=value;
  item.addEventListener('click',()=>{articleChatWebSearchCustomized=true;articleChatWebSearchMode=value;articleChatWebSearchEnabled=['on','deep'].includes(value);close(v,true);if(typeof syncArticleChatWebSearchToggle==='function')syncArticleChatWebSearchToggle();});v.networkMenu.append(item);
 }
}
// Refresh once per connection, without delaying page reading or sending text.
const capabilityRequests=new Map();
function refreshModelCapabilities(v){
 const data=settings(),policy=data?.taskPolicies?.article_chat||{},id=v.profile?.value||(policy.mode==='profile'?policy.profileId:data?.globalProfileId),profile=data?.profiles?.[id];
 if(!profile||typeof sendLlmMessage!=='function'||!g.SciLLM.modelCapabilityScope)return;
 const scope=g.SciLLM.modelCapabilityScope(profile.providerId,profile.config),key=id+'|'+scope;
 const cached=profile.config?.modelCapabilityCatalog;
 if(cached?.scope===scope&&Date.now()-cached.fetchedAt<86400000||Date.now()-(capabilityRequests.get(key)||0)<300000)return;
 capabilityRequests.set(key,Date.now());
 void sendLlmMessage({type:'LLM_LIST_MODELS',profileId:id,cacheCapabilities:true}).then(result=>{
  const current=settings()?.profiles?.[id];
  if(!result.modelCapabilityCatalog||!current||g.SciLLM.modelCapabilityScope(current.providerId,current.config)!==scope)return;
  current.config.modelCapabilityCatalog=result.modelCapabilityCatalog;
  refreshReasoning(v);if(nativeNetworkSync)nativeNetworkSync();updateNetwork(v);
 }).catch(()=>{});
}
function refreshReasoning(v){const d=reasoningState(settings(),v.profile?.value||'',g.SciLLM);v.reasoning=d;v.thinking.hidden=!d.supported||v.state?.adjusting===true;if(v.thinkingSlot)v.thinkingSlot.hidden=v.thinking.hidden;if(v.thinking.hidden&&v.open?.popup===v.thinkingMenu)close(v);v.thinking.disabled=!d.supported||v.saving||v.state?.busy===true;v.thinking.setAttribute('aria-pressed',String(d.normalized?.enabled===true));v.thinking.title=d.supported?'思考：'+(d.options.find(x=>x.value===d.value)?.label||'跟随模型')+'；点击调整':d.reason;v.thinking.dataset.effort=d.value||'';v.thinking.setAttribute('aria-label',d.supported?'思考深度：'+(d.options.find(x=>x.value===d.value)?.label||d.label):d.reason);
 const previouslyFocused=document.activeElement?.dataset?.thinkingLevel;v.thinkingMenu.replaceChildren();for(const option of d.options){const b=control(option.label);b.setAttribute('role','menuitemradio');b.setAttribute('aria-checked',String(option.value===d.value));b.dataset.thinkingLevel=option.value;b.disabled=!!v.saving;b.addEventListener('click',()=>void saveReasoning(v,option));v.thinkingMenu.append(b);}if(v.open?.popup===v.thinkingMenu&&previouslyFocused)v.thinkingMenu.querySelector('[data-thinking-level="'+previouslyFocused+'"]')?.focus();
}
async function saveReasoning(v,option){if(v.saving||!v.reasoning?.supported)return;if(option.value===v.reasoning.value){close(v,true);return;}const menuHadFocus=v.thinkingMenu.contains(document.activeElement),selectedProfileId=v.profile?.value||'',initialSettings=settings(),expected=g.SciLLM.normalizeReasoningForProvider(v.reasoning.providerId,v.reasoning.config,{enabled:option.enabled,effort:option.effort});v.saving=true;refreshReasoning(v);try{
 if(typeof sendLlmMessage!=='function')throw Error('当前组件无法保存思考设置');
 const result=await sendLlmMessage({type:'LLM_UPDATE_PROFILE_ROUTING',articleChatReasoning:{enabled:option.enabled,effort:option.effort,profileId:selectedProfileId}}),p=result?.settings?.taskPolicies?.article_chat;
 if(!p||p.reasoningEnabled!==expected.enabled||p.reasoningEffort!==expected.effort)throw Error('当前后台尚未支持此思考设置，原设置已保留');
 if(settings()!==initialSettings||(v.profile?.value||'')!==selectedProfileId)return;
 if(typeof llmSettingsState!=='undefined')llmSettingsState=result;close(v,true);if(nativeNetworkSync)nativeNetworkSync();updateNetwork(v);
 }catch(e){announce(v,e.message||'思考设置未保存，请重试');}finally{v.saving=false;refreshReasoning(v);if(menuHadFocus&&!v.thinking.hidden&&(v.profile?.value||'')===selectedProfileId&&document.activeElement===document.body){if(v.open?.popup===v.thinkingMenu)v.thinkingMenu.querySelector('[data-thinking-level="'+option.value+'"]')?.focus();else v.thinking.focus();}}}
function wrapNative(){if(wrapped)return;wrapped=true;if(typeof syncArticleChatWebSearchToggle==='function'){nativeNetworkSync=syncArticleChatWebSearchToggle;syncArticleChatWebSearchToggle=function(...args){const result=nativeNetworkSync(...args);for(const v of activeViews)updateNetwork(v);return result;};}if(typeof renderArticleChatAttachmentChips==='function'){const original=renderArticleChatAttachmentChips;renderArticleChatAttachmentChips=function(...args){const result=original(...args);for(const v of activeViews)decorateFiles(v);return result;};}}
function mount(form){if(form.id!=='articleChatForm'||views.has(form))return;const u=form.querySelector('[data-wfg-ux]'),inputRow=form.querySelector('.article-chat-input-row'),profile=form.querySelector('#articleChatProfile'),add=form.querySelector('#addArticleChatAttachment'),network=form.querySelector('#articleChatWebSearch'),send=form.querySelector('#sendArticleChat');if(!u||!inputRow||!profile||!add||!network||!send)return;
 const v={form,u,profile,add,network,send,state:null,saving:false,open:null};views.set(form,v);activeViews.add(v);wrapNative();form.dataset.wfgComposer='';
 const header=node('div','wfg-composer-header'),deck=node('div','wfg-composer-deck'),toolbar=node('div','wfg-composer-toolbar'),left=node('div','wfg-composer-actions'),right=node('div','wfg-composer-actions wfg-composer-send'),tools=u.querySelector('.wfg-ux-tools'),sources=u.querySelector('[data-add-sources]'),picker=profile.closest('.article-chat-model-picker');
 for(const selector of ['#articleChatReadingQuote','#articleChatContextScopes','#articleChatAttachments','.wfg-ux-chips']){const n=form.querySelector(selector);if(n)deck.append(n);}const box=u.querySelector('.wfg-ux-sources'),preview=u.querySelector('.wfg-ux-preview'),status=u.querySelector('.wfg-ux-status');
 const thinking=control('','brain');thinking.querySelector('span')?.remove();thinking.dataset.thinking='';thinking.setAttribute('aria-haspopup','menu');thinking.setAttribute('aria-expanded','false');v.thinking=thinking;
 const attachmentMenu=node('div','wfg-composer-menu'),thinkingMenu=node('div','wfg-composer-menu wfg-thinking-menu');attachmentMenu.dataset.composerAttachmentsMenu='';attachmentMenu.setAttribute('role','menu');attachmentMenu.setAttribute('aria-label','添加附件或网页');thinkingMenu.setAttribute('role','menu');thinkingMenu.setAttribute('aria-label','思考深度');for(const m of [attachmentMenu,thinkingMenu]){m.hidden=true;m.setAttribute('data-sidebar-focus-escape-priority','');m.addEventListener('keydown',e=>menuKeys(v,m,e));}v.attachmentMenu=attachmentMenu;v.thinkingMenu=thinkingMenu;
 const local=control('本地文件','upload');local.dataset.composerLocal='';local.setAttribute('role','menuitem');local.addEventListener('click',()=>{close(v);form.querySelector('#articleChatAttachmentFiles')?.click();});sources.setAttribute('role','menuitem');sources.replaceChildren(icon('compass'),document.createTextNode('其他网页'));sources.addEventListener('click',()=>close(v));attachmentMenu.append(local,sources);
 const attachmentSlot=node('div','wfg-composer-menu-anchor'),thinkingSlot=node('div','wfg-composer-menu-anchor');attachmentSlot.append(add,attachmentMenu);thinkingSlot.append(thinking,thinkingMenu);v.thinkingSlot=thinkingSlot;add.setAttribute('aria-label','添加附件或网页');add.title='添加本地文件或其他网页';add.setAttribute('aria-haspopup','menu');add.setAttribute('aria-expanded','false');
 add.addEventListener('click',event=>{event.preventDefault();event.stopImmediatePropagation();if(!add.disabled)open(v,add,attachmentMenu);},true);thinking.addEventListener('click',()=>{refreshReasoning(v);if(!thinking.disabled)open(v,thinking,thinkingMenu);});for(const [button,menu]of [[add,attachmentMenu],[thinking,thinkingMenu]])button.addEventListener('keydown',e=>{if(e.key==='ArrowDown'&&!button.disabled){e.preventDefault();if(v.open?.popup!==menu)open(v,button,menu);else menu.querySelector('[role^="menuitem"]')?.focus();}});
 network.replaceChildren(icon('globe'));
 const networkMenu=node('div','wfg-composer-menu wfg-network-menu'),networkSlot=node('div','wfg-composer-menu-anchor');networkMenu.hidden=true;networkMenu.setAttribute('role','menu');networkMenu.setAttribute('aria-label','联网模式');networkMenu.setAttribute('data-sidebar-focus-escape-priority','');networkMenu.addEventListener('keydown',e=>menuKeys(v,networkMenu,e));v.networkMenu=networkMenu;v.networkSlot=networkSlot;networkSlot.append(network,networkMenu);network.setAttribute('aria-haspopup','menu');network.setAttribute('aria-expanded','false');
 network.addEventListener('click',event=>{event.preventDefault();event.stopImmediatePropagation();if(network.disabled)return;updateNetwork(v);open(v,network,networkMenu);},true);network.addEventListener('keydown',e=>{if(e.key==='ArrowDown'&&!network.disabled){e.preventDefault();updateNetwork(v);open(v,network,networkMenu);}});
 const oldControls=form.querySelector('.article-chat-submit-controls');left.append(thinkingSlot,networkSlot,tools);right.append(picker,attachmentSlot,send);toolbar.append(left,right);oldControls?.remove();const help=form.querySelector('#articleChatSearchOption');if(help)help.classList.add('visually-hidden');const generalization=u.querySelector('[data-generalization]');u.replaceChildren(deck,box,preview,...(generalization?[generalization]:[]),inputRow,toolbar,...(status?[status]:[]));box.setAttribute('data-sidebar-focus-escape-priority','');box.addEventListener('keydown',e=>{if(e.key==='Escape'){e.preventDefault();e.stopPropagation();box.hidden=true;add.focus();}});
 form.addEventListener('change',e=>{if(e.target===profile){close(v);refreshReasoning(v);updateNetwork(v);refreshModelCapabilities(v);}});document.addEventListener('pointerdown',e=>{if(v.open&&!v.open.popup.contains(e.target)&&!v.open.button.contains(e.target))close(v);});form.addEventListener('submit',()=>close(v),true);
 g.BrevessChatAgentControls?.mountComposer(right);
 decorateFiles(v);refreshReasoning(v);refreshModelCapabilities(v);if(nativeNetworkSync)nativeNetworkSync();updateNetwork(v);
 const initialSettings=settings();if(typeof sendLlmMessage==='function')void sendLlmMessage({type:'LLM_GET_SETTINGS'}).then(result=>{if(settings()!==initialSettings||v.saving)return;if(typeof llmSettingsState!=='undefined')llmSettingsState=result;refreshReasoning(v);if(nativeNetworkSync)nativeNetworkSync();updateNetwork(v);}).catch(()=>{});
}
function render(form,state){const v=views.get(form);if(!v)return;v.state=state;refreshReasoning(v);refreshModelCapabilities(v);if(nativeNetworkSync)nativeNetworkSync();updateNetwork(v);decorateFiles(v);}
return {reasoningState,networkState,mount,render};
});


;/* native/web-filters-general/ux-workflow.js */
(function(g){'use strict';
const views=new WeakMap(),all=new Set();
function element(tag,cls,text){const n=document.createElement(tag);if(cls)n.className=cls;if(text)n.textContent=text;return n;}
function mount(form,u,api){
 const v={form,u,api,key:null,drafts:new Map(),state:null};views.set(form,v);all.add(v);
 const box=element('section','wfg-workflow');box.dataset.filterWorkflow='';box.setAttribute('aria-label','网页滤镜编辑');
 const head=element('div','wfg-workflow-head'),heading=element('strong','','网页滤镜'),close=u.querySelector('[data-exit-display]');close.textContent='返回问答';close.title='退出编辑并取消未保存的预览';close.setAttribute('aria-label','返回普通问答');const collapse=api.button('收起',()=>{v.collapsed=!v.collapsed;body.hidden=v.collapsed;collapse.textContent=v.collapsed?'展开':'收起';collapse.setAttribute('aria-expanded',String(!v.collapsed));});collapse.className+=' wfg-workflow-collapse';collapse.setAttribute('aria-expanded','true');const scripts=api.button('我的脚本',()=>api.scripts());scripts.title='管理已保存的网页脚本';if(form.id==='articleChatForm') { close.hidden=true; head.append(heading,collapse,close); } else head.append(heading,scripts,collapse,close);
 const steps=element('ol','wfg-workflow-steps');for(const label of ['描述调整','预览与微调','保存滤镜'])steps.append(element('li','',label));
 const target=element('div','wfg-workflow-target'),title=element('span','wfg-workflow-page');title.dataset.workflowPage='';
 target.append(title);
 const chips=u.querySelector('.wfg-ux-chips'),hint=element('p','wfg-workflow-hint');hint.dataset.workflowHint='';
 const review=element('div','wfg-workflow-review');review.append(u.querySelector('[data-generalization]'),u.querySelector('.wfg-ux-preview'));
 const body=element('div','wfg-workflow-body');body.append(steps,target,chips,hint,review);box.append(head,body);u.prepend(box);
 Object.assign(v,{box,body,heading,collapse,steps,title,hint,chips});
 api.input().addEventListener('input',()=>{if(v.key)v.drafts.set(v.key,api.input().value);});
}
function isDisplay(form) {
 return views.get(form)?.active === true;
}
function openPageCommands(form) {
 const view = views.get(form);
 if (!view?.active) return;
 const field = view.api.input();
 const space = field.selectionStart && !/\s$/u.test(field.value.slice(0, field.selectionStart)) ? ' ' : '';
 field.setRangeText(space + '@@', field.selectionStart, field.selectionEnd, 'end');
 field.focus();
 field.dispatchEvent(new Event('input', {bubbles: true}));
}
function refreshTabs(form) {
 return views.get(form)?.api.refreshTabs();
}
function targetCommands(form, symbol) {
 const view = views.get(form);
 if (!view?.active || view.state.busy || view.state.generalization?.busy) return [];
 if (symbol === '@') {
  return [{name: view.picking ? '完成选取' : '选择页面元素',
   detail: view.picking ? '使用已选的页面元素' : '在网页上点选要调整的区域',
   action: view.api.pick}];
 }
 if (view.picking) return [];
 const state = view.state, draft = state.generalization, samples = draft?.samples || [];
 const origin = draft?.wholePage && samples.length ? new URL(samples[0].url).origin : null;
 const host = new URL(state.url).hostname;
 return view.api.tabs().filter(tab => tab.id !== state.tabId && (!origin || new URL(tab.url).origin === origin))
  .sort((a,b) => Number(new URL(b.url).hostname === host) - Number(new URL(a.url).hostname === host))
  .map(tab => {
   const item = {name: tab.title || tab.url, detail: tab.url,
    action: () => view.api.switch(tab.id, !!draft && !samples.some(sample => sample.tabId === tab.id))};
   const included = state.referenceIds.includes(tab.id);
   if (!draft && (included || state.sourceIds.length < 6)) {
    item.referenceLabel = included ? '移除参考' : '作参考';
    item.referenceAction = () => view.api.toggleReference(tab.id);
   }
   return item;
  });
}
function render(form,state,picking){const v=views.get(form);if(!v)return;
 const availabilityChanged=v.picking!==picking || v.state?.busy!==state.busy ||
  v.state?.generalization?.busy!==state.generalization?.busy;
 v.state=state;
 const active=state.adjusting;
 const key=state.tabId+':'+state.documentKey+':'+(active?state.adjustmentMode:'chat');
 if(v.active&&!active){v.drafts.delete(v.key);v.key=null;const status=v.u.querySelector('.wfg-ux-status');if(status)status.textContent='';v.u.querySelector('.wfg-ux-sources').hidden=true;v.collapsed=false;v.body.hidden=false;v.collapse.textContent='收起';v.collapse.setAttribute('aria-expanded','true');}
 v.active=!!active;v.picking=picking;v.u.dataset.filterEditing=String(!!active);if(v.key!==key){if(v.key)v.drafts.set(v.key,v.api.input().value);v.key=key;v.api.input().value=v.drafts.get(key)||'';v.api.input().dispatchEvent(new Event('input',{bubbles:true}));}
 v.box.hidden=!active;
 if(active)v.body.insertBefore(v.chips,v.hint);else v.u.querySelector('.wfg-composer-deck')?.append(v.chips);
 v.u.querySelector('[data-pick]').hidden=active;v.title.textContent=(state.generalization?'当前验证页 · ':'当前页 · ')+state.title;v.title.title=state.url;
 const stage=state.generalization||state.saved?2:state.plan?1:0;
 [...v.steps.children].forEach((li,i)=>{li.dataset.active=String(i===stage);if(i===stage)li.setAttribute('aria-current','step');else li.removeAttribute('aria-current');});
 v.heading.textContent=state.generalization?'网页滤镜 · 跨页验证':state.adjustmentMode==='outline'?'调整显示 · 导航大纲':'网页滤镜';v.hint.hidden=!!state.generalization||!picking&&!state.busy&&!!(state.targets.length||state.plan);v.hint.textContent=picking?'点击要调整的区域；选好后点网页上的「完成选取」。':state.busy?'正在核对所选元素并准备预览…':!active?'滤镜已保留，可切换原貌或继续编辑。':!state.targets.length?'':state.plan?'预览已显示在网页上。可继续提要求，或对比原貌后保存。':'已选 '+state.targets.length+' 个元素。输入调整要求，再发送预览。';
 if(!v.hint.textContent)v.hint.hidden=true;
 if(availabilityChanged && active && form.querySelector('#articleChatCommandMenu')?.hidden===false &&
    typeof updateArticleChatCommandMenu==='function')updateArticleChatCommandMenu();
 const send=form.querySelector('[type=submit]');if(active&&send){send.setAttribute('aria-label',state.busy?'正在生成预览':'发送要求并预览');send.title='发送要求并在网页预览';}else if(send){send.removeAttribute('aria-label');send.removeAttribute('title');}
}
function suspend(){if(typeof closeArticleChatCommandMenu==='function')closeArticleChatCommandMenu();for(const v of all){if(v.key)v.drafts.set(v.key,v.api.input().value);v.key=null;v.active=false;v.u.dataset.filterEditing='false';v.api.input().value='';v.box.hidden=true;}}
g.WFGWorkflow={mount,render,suspend,isDisplay,refreshTabs,targetCommands,openPageCommands};
})(globalThis);


;/* native/web-filters-general/ux-panel.js */
(function(){'use strict';
let state=null,tabs=[],busy=false,refreshing=false,scheduled=false,picking=false,modeBusy=false,pickSequence=0,pickTask=null;const mounted=new WeakSet();let outline=null,outlineSequence=0,outlineTimer=null;

let pendingSelectTab=null, focusedFilterKey=null;
let reconnectTimer=null,reconnectAttempt=0,reportedConnectionError=false;
const reconnectDelays=[120,350,800,1600,3200,5000];
let navigationGeneration=0,refreshSequence=0,contextPending=true,nativeSequenceFloor=-1,contextTarget=null,contextWindowId=null;
function binding(value){return value?{tabId:value.tabId,navigationUrl:value.navigationUrl||value.url||'',documentKey:value.documentKey||''}:null;}
function sameBinding(a,b){return !!a&&!!b&&a.tabId===b.tabId&&a.navigationUrl===b.navigationUrl&&a.documentKey===b.documentKey;}
function clearTimeline(){for(const log of document.querySelectorAll('#articleChatMessages,#webHistory')){log.querySelectorAll('.article-chat-turn,[data-wfg-turn],[data-turn-id],.article-chat-draft,.workspace-empty').forEach(n=>n.remove());delete log.dataset.wfgDocument;}liveProcess.clear();}
function invalidateContext(){clearTimeout(reconnectTimer);reconnectAttempt=0;reportedConnectionError=false;pdfOutlineEditor=null;acceptedOutlinePlan='';displayOutlinePreview(null);document.querySelector('dialog.wfg-script-library[open]')?.close();globalThis.WFGWorkflow?.suspend();navigationGeneration++;refreshSequence++;contextPending=true;state=null;tabs=[];busy=false;picking=false;modeBusy=false;pickSequence++;clearTimeout(outlineTimer);outlineSequence++;outline=null;clearTimeline();
 for(const f of forms()){f.querySelector('.wfg-ux-chips')?.replaceChildren();for(const n of f.querySelectorAll('.wfg-ux-preview,.wfg-ux-sources'))n.hidden=true;const send=f.querySelector('[type=submit]');if(send&&send.dataset.mode!=='cancel')send.disabled=true;}

 if(typeof activePanelTabContext!=='undefined'&&typeof scheduleActiveTabContextSync==='function'){nativeSequenceFloor=Number(activePanelTabContext.tabContextSequence)||0;scheduleActiveTabContextSync({force:true});}
}
function trustedPdfReader(value){try{const url=new URL(value),own=new URL(chrome.runtime.getURL(''));return url.protocol===own.protocol&&url.host===own.host&&url.pathname==='/pdf-reader.html';}catch{return false;}}
function savedNativeContext(context,snapshot){
 if(!context?.activated||!snapshot?.documentId)return false;
 if(context.pdfMode)return trustedPdfReader(context.url)&&typeof currentWorkspaceSnapshot!=='undefined'&&snapshot.documentId===currentWorkspaceSnapshot?.documentId&&snapshot.documentHash===currentWorkspaceSnapshot?.documentHash&&snapshot.url===currentWorkspaceSnapshot?.url;
 if(!context.offlineMode)return false;
 const reader=globalThis.SciLLM?.parseOfflineArticleReaderUrl?.(context.url,chrome.runtime.getURL(''));
 return !!reader&&snapshot.localWorkspace?.workspaceId===reader.workspaceId&&
  (reader.workspaceGeneration===null||Number(snapshot.localWorkspace.workspaceGeneration||1)===reader.workspaceGeneration);
}
function acceptNativeContext(context,snapshot){
 if(savedNativeContext(context,snapshot))return true;
 const target=state||contextTarget;
 if(contextPending||!target||!context?.activated||context.tabId!==target.tabId)return false;
 const normalize=value=>{try{const u=new URL(value);u.hash='';return u.href;}catch{return String(value||'');}};
 if(normalize(context.url)!==normalize(target.navigationUrl||target.url))return false;
 const sequence=Number(context.tabContextSequence)||0;
 if(target.browserDocumentId&&context.browserDocumentId){
  // Both observers may finish the same navigation in either order. The browser's
  // top-frame document ID also distinguishes two successive loads of the same URL.
  if(target.browserDocumentId!==context.browserDocumentId||sequence<nativeSequenceFloor)return false;
  if(snapshot&&typeof currentWorkspaceSnapshot!=='undefined'&&currentWorkspaceSnapshot){
   if(snapshot.documentId!==currentWorkspaceSnapshot.documentId||snapshot.documentHash!==currentWorkspaceSnapshot.documentHash)return false;
  }
  return true;
 }
 return nativeSequenceFloor<0||sequence>nativeSequenceFloor;
}
function restoreNativeTimeline(){if(typeof renderArticleChatSnapshot==='function'&&typeof currentWorkspaceSnapshot!=='undefined'&&typeof activePanelTabContext!=='undefined'&&currentWorkspaceSnapshot&&acceptNativeContext(activePanelTabContext,currentWorkspaceSnapshot))renderArticleChatSnapshot(currentWorkspaceSnapshot);}
async function call(command,data={}){
 const generation=navigationGeneration,expected=state?binding(state):null;
 const windowId=(await chrome.windows.getCurrent()).id;
 if(generation!==navigationGeneration)throw Error('PAGE_CHANGED');
 const r=await chrome.runtime.sendMessage({type:'WFG_UX',command,windowId,...(expected&&!['STATE','LIST'].includes(command)?{expectedContext:expected}:{}),...data});
 if(generation!==navigationGeneration&&command!=='SWITCH_TAB')throw Error('PAGE_CHANGED');
 if(!r?.ok)throw Error(r?.error||'请求未完成');
 if(expected&&r.data&&typeof r.data==='object'&&'sourceIds'in r.data&&command!=='STATE'&&!sameBinding(expected,binding(r.data)))throw Error('PAGE_CHANGED');
 return r.data;
}
let acceptedOutlinePlan = '';
function publishOutline(result) {
 document.dispatchEvent(new CustomEvent('brevess:temporary-outline',{detail:result}));
}
function displayOutlinePreview(result) {
 const host=document.getElementById('navigationOutlinePreview');
 if (!host) return;
 const drafting=state?.adjusting && state.adjustmentMode==='outline' && state.plan && state.preview;
 const frames=drafting && result?.frames || [];
 const rows=frames.flatMap(frame=>(frame.groups||[]).flatMap(group=>(group.items||[]).map(item=>({
   title:item.title, level:item.level||1,
   ref:{tabId:result.tabId,frameId:frame.frameId,session:frame.session,version:frame.version,id:item.id}
 }))));
 host.hidden=!rows.length;
 if (!rows.length) { if(host.firstChild)host.replaceChildren(); delete host.dataset.signature;return; }
 const signature=JSON.stringify(rows);
 if(host.dataset.signature===signature)return;
 host.dataset.signature=signature;host.replaceChildren();
 const head=document.createElement('div');head.className='wfg-outline-preview-head';
 const title=document.createElement('strong');title.textContent='大纲预览 · '+rows.length+' 项';
 const apply=document.createElement('button');apply.type='button';apply.className='btn btn-secondary';apply.textContent='采用并查看大纲';
 apply.onclick=()=>{acceptedOutlinePlan=JSON.stringify(state.plan);publishOutline(outline);switchWorkspaceView('navigation');renderArticleNavigationTree();};
 head.append(title,apply);
 const tree=document.createElement('div');tree.className='wfg-outline-preview-tree';
 const stack=[];
 for (const row of rows) {
   const li=document.createElement('li'), jump=document.createElement('button');jump.type='button';jump.className='workspace-tree-jump';
   jump.textContent=row.title;jump.onclick=()=>void call('LOCATE_OUTLINE',{ref:row.ref}).catch(e=>showStatus(errorText(e.message),'error'));
   while(stack.length&&stack.at(-1).level>=row.level)stack.pop();
   const parent=stack.at(-1)?.node||tree;
   let list=parent.lastElementChild;
   if(list?.tagName!=='UL'){list=document.createElement('ul');parent.append(list);}
   li.append(jump);list.append(li);stack.push({level:row.level,node:li});
 }
 host.append(head,tree);
}

async function refreshOutline(){
 const seq=++outlineSequence;
 try {
   const result=await call('OUTLINE');
   if(result.tabId!==state?.tabId) throw Error('OUTLINE_PAGE_CHANGED');
   if(seq===outlineSequence){
     outline=result;displayOutlinePreview(result);
     const draft=state.adjusting&&state.adjustmentMode==='outline'&&state.plan&&!state.saved;
     if(!draft || acceptedOutlinePlan===JSON.stringify(state.plan)) publishOutline(result);
   }
   return result;
 } catch(error){if(seq===outlineSequence){outline=null;displayOutlinePreview(null);publishOutline(null);}throw error;}
}
function forms(){return [...document.querySelectorAll('#articleChatForm,#webQuestionForm')];}
function input(form){return form.querySelector('#articleChatQuestion,#webQuestion');}
function defaultQuestionHint(){
 const text='/填入内置提示词，@引用特定段落，@@跨网页问答';
 return globalThis.SciLLM?.translateInterfaceText?.(text)||text;
}
function icon(name){
 if(name==='sliders-horizontal'){const ns='http://www.w3.org/2000/svg',svg=document.createElementNS(ns,'svg');for(const [k,v]of Object.entries({viewBox:'0 0 24 24',width:'20',height:'20',fill:'none',stroke:'currentColor','stroke-width':'1.6','stroke-linecap':'round','aria-hidden':'true'}))svg.setAttribute(k,v);const path=document.createElementNS(ns,'path');path.setAttribute('d','M3 6h4m4 0h10M3 12h10m4 0h4M3 18h4m4 0h10');svg.append(path);for(const [x,y]of [[9,6],[15,12],[9,18]]){const c=document.createElementNS(ns,'circle');c.setAttribute('cx',x);c.setAttribute('cy',y);c.setAttribute('r','2');svg.append(c);}return svg;}
 const i=document.createElement('i');i.className='ph ph-'+name;i.setAttribute('aria-hidden','true');return i;
}
function labelButton(b,text,name){b.replaceChildren();if(name)b.append(icon(name));const label=document.createElement('span');label.textContent=text;b.append(label);}
function btn(text,action,title=''){const b=document.createElement('button');b.type='button';b.className='btn btn-secondary';b.textContent=text;if(title)b.title=title;b.onclick=()=>{if(b.disabled)return;const controls=[...document.querySelectorAll('[data-pick],[data-toggle],[data-undo],[data-save],[data-cancel],[data-add-sources],[data-share],[data-disable],[data-filter-confirm],[data-filter-decline]')];for(const c of controls)c.disabled=true;void run(action).finally(()=>{for(const c of controls)c.disabled=false;render();});};return b;}

async function showSavedScripts(){
 const dialog=document.createElement('dialog');dialog.className='wfg-script-library';
 dialog.setAttribute('aria-label','我的脚本');
 const head=document.createElement('header'),title=document.createElement('strong'),close=document.createElement('button');
 title.textContent='我的脚本';close.type='button';close.textContent='关闭';close.onclick=()=>dialog.close();
 const list=document.createElement('div'),notice=document.createElement('p');notice.setAttribute('role','status');
 head.append(title,close);dialog.append(head,list,notice);document.body.append(dialog);
 dialog.addEventListener('close',()=>dialog.remove(),{once:true});dialog.showModal();
 const generation=navigationGeneration;
 function draw(items){
  if(!dialog.open)return;
  if(navigationGeneration!==generation){dialog.close();return;}
  list.replaceChildren();
  if(!items.length){list.textContent='还没有保存的脚本';return;}
  for(const relevant of [true,false]){
   const group=items.filter(s=>s.matches===relevant).sort((a,b)=>Number(!!a.builtin)-Number(!!b.builtin));if(!group.length)continue;
   const label=document.createElement('h3');label.textContent=relevant?'当前网页':'其他网页';list.append(label);
   for(const item of group){
    const row=document.createElement('div'),label=document.createElement('label'),info=document.createElement('span'),name=document.createElement('b'),scope=document.createElement('small'),toggle=document.createElement('input');
    row.className='wfg-script-row';
    name.textContent=item.name+' · V'+Math.max(1,item.version);scope.textContent=item.scope;
    if(item.builtin||item.kind==='preview'){
     const origin=document.createElement('span');origin.textContent=item.builtin?'内置脚本':'临时预览';
     scope.prepend(origin,document.createTextNode(' · '));
    }
    toggle.type='checkbox';toggle.checked=item.enabled;toggle.setAttribute('role','switch');toggle.setAttribute('aria-label','启用 '+item.name);
    async function update(command,data,message){
     if(list.inert)return;
     list.inert=true;notice.textContent='正在更新…';
     try{
      draw(await call(command,{kind:item.kind,id:item.id,generation:item.generation,...data}));
      notice.textContent=message;
     }catch(e){
      toggle.checked=item.enabled;
      notice.textContent=e.message==='GENERATION_CONFLICT'?'脚本列表已更新，请重新选择。':errorText(e.message);
      try{draw(await call('SCRIPTS_LIST'));}catch{}
     }finally{
      list.inert=false;
      if(dialog.open){
       const switches=[...list.querySelectorAll('[role="switch"]')];
       (switches.find(el=>el.dataset.scriptId===item.id&&el.dataset.kind===item.kind)||switches[0]||close).focus();
      }
     }
    }
    toggle.dataset.scriptId=item.id;toggle.dataset.kind=item.kind;
    toggle.onchange=()=>update('SCRIPT_ENABLE',{enabled:toggle.checked},'已更新');
    const remove=document.createElement('button');
    remove.type='button';remove.className='wfg-delete-script';remove.title='删除脚本';
    remove.setAttribute('aria-label','删除 '+item.name);remove.append(icon('trash'));
    remove.onclick=()=>update('SCRIPT_DELETE',{},'已删除「'+item.name+'」');
    info.append(name,scope);label.append(info);
    if(item.kind==='preview'){
     remove.textContent='撤销预览';remove.title='撤销预览';remove.setAttribute('aria-label','撤销预览');
     remove.onclick=()=>update('SCRIPT_DISMISS_PREVIEW',{version:item.version,documentKey:item.documentKey},'已撤销预览');
    }else label.append(toggle);
    row.append(label,remove);list.append(row);
   }
  }
 }
 try{draw(await call('SCRIPTS_LIST'));}catch(e){notice.textContent=errorText(e.message);}
}
function renderFilterControls(preview){
 const confirmation=preview.querySelector('[data-filter-confirmation]');
 const proposal=state?.saveConfirmation;
 confirmation.hidden=!proposal;
 confirmation.querySelector('[data-filter-confirmation-text]').textContent=proposal?
  '保存到本地，并自动套用于：'+proposal.scopeLabel+'。'+(proposal.replaces?'将停用 '+proposal.replaces+' 个匹配的旧滤镜，旧记录保留。':''):'';
 const scopeInput=confirmation.querySelector('[data-filter-scope]');
 if(proposal && scopeInput.dataset.token!==proposal.token){scopeInput.value=proposal.scopeUrl||'';scopeInput.dataset.token=proposal.token;}
 const scopeDirty=!!proposal&&scopeInput.value!==proposal.scopeUrl;
 const toggle=preview.querySelector('[data-toggle]');
 toggle.textContent=state.preview?'查看原貌':'查看滤镜';
 toggle.setAttribute('aria-label',state.preview?'查看原貌，保留滤镜供再次预览':'查看滤镜，重新应用当前页预览');
 toggle.setAttribute('aria-pressed',String(state.preview));
 toggle.disabled=!!state.busy;
 const save=preview.querySelector('[data-save]');
 preview.querySelector('[data-similar-save]').hidden=!state.preview||state.saved;save.textContent='保存到当前网页';save.disabled=!state.preview||state.saved||state.busy;
 confirmation.querySelector('[data-filter-confirm]').disabled=!!state.busy||scopeDirty;
 preview.querySelector('[data-phase]').textContent=!state.preview?'正在看原貌':state.saved?'已保存 · 自动套用':state.layoutReview?'本页预览 · '+state.layoutReview:'仅本次预览';
}
function explicitFilterSaveReply(question){return !!state?.saveConfirmation&&['确认保存','确认自动套用','确认保存并自动套用','确认保存到本地并自动套用'].includes(String(question||'').trim().replace(/[。！!！]$/u,''));}

function r17ChatNotice(value) {
 const text=String(value||'');
 const last=typeof state==='undefined'?null:state?.turns?.at(-1);
 if(last&&['failed','error'].includes(last.status)&&!last.answer&&text===errorText(last.error||last.status))return '';
 const redundant=new Set(['页面含编辑器、表单或工具画布','已退出调整显示，继续内容问答。','正在调整显示：点选元素，或在下方描述修改。','已在原网页临时预览；继续在这里提出修改，满意后保存。','回答与引用已保存。','正在生成显示指令…','正在阅读所选内容…']);
 if(redundant.has(text)||/^按原文问答处理，保留(?:所选章节|当前原文)与(?:联网开启|按需联网|联网关闭)。$/u.test(text))return '';
 return text.split('；').filter(part=>!redundant.has(part.trim())).join('；');
}

function message(text,level='info'){
 const detail=level==='error'?String(text||''):r17ChatNotice(text);
 if(detail&&typeof showStatus==='function')showStatus(detail,level);
}
function errorText(code){const outlineCode=String(code).split(/[;:]/)[0];if(/^OUTLINE_/.test(outlineCode)&&outlineCode!==code)return errorText(outlineCode);const rollback=/^(MODEL_PLAN_INVALID|MODEL_PLAN_UNSUPPORTED|MODEL_PLAN_TARGET_UNREAD|COLOR_SCOPE_LIMIT); rolled back (\d+)$/.exec(String(code||''));if(rollback)return errorText(rollback[1])+' 回退回执：已还原 '+rollback[2]+' 项修改。';return ({READING_BODY_HIDDEN:'本轮修改遮住了正文，已撤回。请缩小要调整的范围。',INTERACTIVE_PAGE:'候选正文范围包含表单或编辑器，未保存。请重新比较或缩小正文范围。',MODULE_MEDIA_CROPPING_DENIED:'自动套用需保留完整图片，请使用高度 auto、max-height none 和 object-fit contain。',GENERALIZE_REPLACE_PREVIEW:'此页已有调整。请先取消本页预览，再沿用样例效果；原样例会保留。',GENERALIZE_SELECTOR_OVERFIT:'候选规则依赖单页编号或固定位置，无法可靠泛化；请补充样例后重新比较。',GENERALIZE_TWO_PAGES_REQUIRED:'套用到相似网页前，请在至少两个不同网页选取对应区域并确认预览，再用 AI 比较验证。',GENERALIZE_SELECT_REQUIRED:'请先选取与当前规则对应的区域并测试预览，确认效果后再加入样例。',GENERALIZE_SAMPLE_CHANGED:'样例页面已变化或预览已失效，请回到该页重新选取、预览并加入样例。',GENERALIZE_EFFECT_MISMATCH:'各样例的调整效果不一致，请使用相同的字号、颜色或隐藏要求，再加入样例。',GENERALIZE_TARGET_MISMATCH:'候选规则在样例中多选或漏选了区域，验证未通过，未保存。',GENERALIZE_SCOPE_UNTESTED:'候选适用范围未被样例覆盖，未保存。',GENERALIZE_STRUCTURE_REQUIRED:'候选规则缺少可靠的正文和页面结构条件，未保存。',GENERALIZE_REPLY_INVALID:'模型返回的泛化规则格式不完整，请重新比较。',GENERALIZE_OPERATION_UNSUPPORTED:'当前样例流程支持顶层网页的样式、隐藏和颜色替换；请每次测试不超过8项调整。',GENERALIZE_SAMPLE_LIMIT:'每组最多6个不同网页样例，请先移除不需要的样例。',GENERALIZE_BUSY:'正在比较或保存样例，请等待完成。',GENERALIZE_START_NEW:'这组规则已保存，请关闭结果后建立新样例集。',GENERALIZE_INSUFFICIENT_EVIDENCE:'样例不足以推导可靠规则，请补充更有代表性的网页和对应区域。',OUTLINE_NONPAPER_REQUIRED:'当前是论文页面；大纲提取调整仅用于非论文网页。',OUTLINE_RELATIVE_SELECTOR:'字段必须使用条目内部的安全选择器。',OUTLINE_NO_MATCHES:'提取规则没有匹配当前已加载条目，未应用大纲。',OUTLINE_FIELD_REQUIRED:'必需字段未在当前条目中找到，请调整字段规则。',OUTLINE_FIELD_AMBIGUOUS:'标题字段匹配了多个位置，请区分当前条目和转发引用。',OUTLINE_FIELD_LIMIT:'单个字段匹配过多，请缩小字段范围。',OUTLINE_OUTPUT_LIMIT:'提取结果超过安全上限，请缩小范围或字段。',OUTLINE_NESTED_ITEMS:'规则同时选中了嵌套条目，请限定独立条目。',OUTLINE_ITEM_LIMIT:'条目超过当前核验上限，请缩小提取范围。',MODEL_PLAN_INVALID:'修改指令不符合安全格式，未应用修改。请简化要求后重试。',MODEL_PLAN_UNSUPPORTED:'当前不支持该修改操作，未应用修改。请改用隐藏、排版或颜色调整等操作。',MODEL_PLAN_TARGET_UNREAD:'修改范围未经当前页面核验，未应用修改。请重新选取目标后重试。',COLOR_SCOPE_LIMIT:'匹配范围过大，未应用修改。请缩小所选范围后重试。',SAVE_SCOPE_INVALID:'请填写当前同站点的网址前缀，须涵盖当前页面且不含查询参数或片段。',SAVE_SCOPE_EXTRACTION:'大纲提取规则只能保存为当前已核验路径。',SAVE_CONFIRMATION_EXPIRED:'当前预览或页面已变化，请重新点击保存并确认适用范围。',PREVIEW_FIRST:'请先点击查看滤镜，再保存当前预览。',READING_ROOT_REQUIRED:'当前页面尚未确认可靠的正文区域，预览已保留，暂不能保存为自动阅读模块。',READING_REPLAY_UNVERIFIED:'当前规则不能在已识别的正文范围重放，暂未保存。',PROTECTED_CONTENT_HIDE:'隐藏规则涉及受保护正文或未确认的区域，预览保留，暂不保存为自动模块。',MODULE_AUTOMATIC_OPERATION_UNSUPPORTED:'此操作可以临时预览，但目前不能保存为自动阅读模块。',MODULE_STYLE_NOT_PORTABLE:'当前样式可以预览，但不能全部保存为自动阅读模块。请改用字号、颜色、换行等阅读排版样式后再保存。',MODULE_WRAPPING_REQUIRED:'自动阅读模块需要保留文字换行。请使用正常换行后再保存，当前预览已保留。',MODULE_POSITIONAL_GROUP_NOT_REUSABLE:'当前规则枚举了固定条目，无法覆盖以后新增的结果。请继续要求按全部同类条目应用，再预览保存。',MODULE_SELECTOR_NOT_PORTABLE:'规则包含本次页面专用标识，暂不能作为自动阅读模块保存。',SOURCE_DOCUMENT_CHANGED:'来源页面已更新，未应用修改。请等待页面稳定后重新选择目标并重试。',SOURCE_TARGET_CHANGED:'所选元素或原文已变化，未应用修改。请重新选择要调整的元素后再试。',SOURCE_EVIDENCE_CHANGED:'已读取的页面内容或结构发生变化，未应用修改。请重新选择目标并重试。',SOURCE_CLOSED_OR_NAVIGATED:'来源页面已关闭或跳转，未应用修改。请回到目标页面后重新选择。',SOURCE_REVALIDATION_LIMIT:'页面持续更新，本次核验已停止，未应用修改。请等待页面稳定或缩小目标范围后重试。',DOCUMENT_CHANGED:'文档已重新加载，未应用修改。请在当前页面重新选择目标。',SELECTION_STALE:'所选元素已过期，未应用修改。请重新选择目标。',MODEL_REQUEST_TIMEOUT:"模型请求超时，未应用修改。",...{"MODEL_AUTH_INVALID":"模型认证失败，请检查原模型配置中的 API Key。","MODEL_AUTH_MISSING":"模型配置缺少 API Key。","MODEL_RATE_LIMITED":"模型服务限流，请稍后重试。","MODEL_PROVIDER_UNAVAILABLE":"模型服务暂时不可用，请稍后重试。","MODEL_NETWORK_ERROR":"模型服务连接失败，请检查网络和原模型服务地址。","MODEL_OUTPUT_TRUNCATED":"模型输出被截断，未应用修改；请缩小本次调整范围后重试。","MODEL_TIMEOUT":"模型请求超时，未应用修改。","MODEL_CANCELLED":"已停止这次请求。","RESEARCH_CANCELLED":"已停止这次请求。","MODEL_INCOMPLETE":"模型响应未完整结束，未应用修改。","MODEL_JSON_INVALID":"模型返回格式错误，自动纠正一次后仍无效；未应用修改。","MODEL_REPLY_INVALID":"模型返回了不支持的响应格式，未应用修改。","MODEL_PROVIDER_ERROR":"模型服务返回未知错误，未应用修改。","MULTI_CONTEXT_BUDGET_EXCEEDED":"所选网页、目标或附件超出当前模型上下文预算。请减少来源或本次调整范围。","MULTI_BUDGET_TOO_SMALL":"当前模型上下文预算不足，尚未发出请求。","MODEL_PLAN_FIELDS":"模型返回了协议以外的字段，修改已拒绝。"},VISION_UNSUPPORTED:'当前模型不支持图片输入。图片未发送，请换用支持视觉的原模型配置。',PREVIEW_NOT_VERIFIED:'目标未匹配或页面已变化，暂不能保存滤镜。请重新选择目标或调整要求后再预览。',PREVIEW_DOCUMENT_CHANGED:'页面已变化，当前预览不能直接保存；请重新提出要求或取消预览。',SELECTION_CANCELLED:'已取消目标选择。',QUESTION_CANCELLED:'已停止这次请求。',ORIGINAL_CONTEXT_COMBINATION_UNSUPPORTED:'本轮包含章节限制或联网设置，暂不能同时处理多网页或显示预览。请移除额外来源和显示目标、取消预览，或调整原章节/联网选项；当前范围没有被扩大。',ORIGINAL_CONTEXT_UNAVAILABLE:'当前页面无法使用原问答上下文，请等待正文载入后重试。'})[code]||({failed:"本次请求未完成；旧记录未保留具体原因。",cancelled:"已停止这次请求。",pending:"请求尚未完成。"})[code]||("未完成："+code);}
async function run(fn){const generation=navigationGeneration;try{const result=await fn();if(generation!==navigationGeneration)return;if(result&&typeof result==='object'&&'sourceIds'in result){if(!state||!sameBinding(binding(state),binding(result)))return;state=result;render();}}catch(e){if(generation!==navigationGeneration)return;const detail=errorText(e.message);if(state)state.notice=detail;message(detail,'error');}}
function toggleDisplayReference(tabId) {
 return run(() => {
  const remove = state.referenceIds.includes(tabId);
  const sources = state.sourceIds.filter(id => id !== tabId);
  const references = state.referenceIds.filter(id => id !== tabId);
  return call('SOURCES', {tabIds: remove ? sources : [...sources, tabId],
   referenceIds: remove ? references : [...references, tabId]});
 });
}
async function switchPage(tabId,pick=false){pendingSelectTab=pick?tabId:null;try{await call('SWITCH_TAB',{tabId});}catch(e){pendingSelectTab=null;throw e;}}
function sourceLabel(id){return tabs.find(t=>t.id===id)?.title||(state?.tabId===id?state.title:'来源 '+id);}
function chip(text,remove,locate){const c=document.createElement('span');c.className='article-chat-attachment-chip';const label=locate?btn(text,locate):document.createElement('span');if(!locate)label.textContent=text;label.classList.add('wfg-chip-label');label.title=text;c.append(label);if(remove){const x=btn('',remove);x.append(icon('x'));x.title='移除来源或目标';x.setAttribute('aria-label','移除 '+text);c.append(x);}return c;}

function appendPlan(answer,plan,turn){
 const colorLabel=op=>{const names={color:'文字颜色','background-color':'背景颜色','border-top-color':'上边框','border-right-color':'右边框','border-bottom-color':'下边框','border-left-color':'左边框','outline-color':'轮廓颜色','text-decoration-color':'文字装饰颜色',fill:'填充颜色',stroke:'描边颜色'};const properties=Array.isArray(op.properties)?op.properties.map(p=>names[p]||p).join('、'):'';const rgba=value=>Array.isArray(value)?'RGBA('+value.join(', ')+')':'';return '（'+properties+'：'+rgba(op.from)+' → '+rgba(op.to)+'）';};
 if(!plan||!Array.isArray(plan.operations))return;
 const box=document.createElement('details');box.className='wfg-ux-plan';box.dataset.filterPlan='';box.open=false;
 const summary=document.createElement('summary');summary.textContent='查看 '+plan.operations.length+' 项修改';box.append(summary);
 const card=document.createElement('section');card.className='wfg-script-card';
 const header=document.createElement('header'),name=document.createElement('strong'),version=document.createElement('small');
 name.textContent=plan.name;const index=state.turns.filter(t=>t.displayPlan||t.displayProposal).indexOf(turn);
 version.textContent='V'+(turn.displayVersion||index+1);
 header.append(icon('code'),name,version);card.append(header);
 if(turn.displayReview){const note=document.createElement('p');note.textContent=turn.displayReview;card.append(note);}
 const annotations=document.createElement('ol');const verbs={pubmedAbstracts:'显示完整摘要',replaceColor:'按颜色替换',hide:'隐藏',show:'显示',collapse:'折叠',sort:'排序',group:'分组',reorder:'重排',outline:'建立大纲',generatedText:'添加独立生成文本',style:'调整样式'};
 for(const op of plan.operations){const line=document.createElement('li');line.textContent=(verbs[op.type]||'网页操作')+'：'+(op.target?.selector||'指定目标')+(op.type==='replaceColor'?colorLabel(op):op.type==='style'?'（'+Object.keys(op.styles||{}).join('、')+'）':'')+(op.type==='outline'&&op.placement==='sidebar'?'，显示在侧栏':'');annotations.append(line);}
 const pre=document.createElement('pre'),code=document.createElement('code');code.textContent=JSON.stringify(plan,null,2);pre.append(code);box.append(annotations,pre);card.append(box);if(turn.status!=='failed')card.append(btn('应用此版本',()=>call('APPLY_VERSION',{turnId:turn.turnId})));answer.append(card);
}
function beginPick(){
 if(!state?.adjusting||picking)return pickTask;
 const seq=++pickSequence;picking=true;render();
 const job=call('PICK').then(async next=>{if(seq===pickSequence&&state?.tabId===next.tabId&&next.adjusting){state=next;render();const d=next.generalization;if(d?.canTransfer&&!d.candidate&&!d.samples.some(s=>s.tabId===next.tabId)&&next.targets.length&&!next.plan){state=await call('GENERALIZE_PREVIEW');render();}}}).catch(e=>{if(seq===pickSequence&&state?.adjusting&&e.message!=='SELECTION_CANCELLED')message(errorText(e.message));}).finally(()=>{if(seq===pickSequence){picking=false;render();}});
 pickTask=job;return job;
}
async function finishPendingPick(){if(!picking)return;const task=pickTask;try{await call('FINISH_PICK');}catch(e){if(e.message!=='请先在网页选择元素')throw e;await call('CANCEL_PICK');}await task;}
const liveProcess=new Map();
function reconcile(log){
 const nodes=[...log.children].filter(n=>n.matches('.article-chat-turn,[data-wfg-turn]'));
 for(const n of nodes)n.hidden=Boolean(state?.adjusting)!==(n.dataset.wfgMode==='adjustment');
 const ordered=nodes.map((node,index)=>({node,index,time:Number(node.dataset.chatCreated)||0})).sort((a,b)=>a.time-b.time||a.index-b.index).map(x=>x.node);
 ordered.forEach((node,index)=>{const current=log.children[index];if(current!==node)log.insertBefore(node,current||null);});
}
globalThis.WFGChatTimeline={reconcile,acceptNativeContext};
function r17ChatTurnMetadata(turn = {}) {
    const text = value => typeof value === 'string' ? value.trim().slice(0,200) : '';
    const actualModel = value => ['configured','simulation'].includes(text(value)) ? '' : text(value);
    const model = actualModel(turn.model) || actualModel(turn.route?.model);
    const profile = text(turn.profileName) || text(turn.route?.effectiveProfileName);
    const labels = [...new Set([profile,model].filter(Boolean))], details = [];
    const coverage = turn.coverage;
    const count = value => Number.isSafeInteger(value) && value >= 0;
    if (Array.isArray(coverage) && coverage.length) {
        const rows = coverage.filter(row => row && count(row.readElements));
        if (rows.length) {
            labels.push('上下文 ' + rows.length + ' 个网页 · ' + rows.reduce((n,row)=>n+row.readElements,0) + ' 个元素');
            details.push(...rows.map(row=>(text(row.title)||'网页')+'：读取 '+row.readElements+' 个元素'+(count(row.omitted)&&row.omitted?'，省略 '+row.omitted:'')).slice(0,6));
        }
    } else if (coverage && count(coverage.sentParagraphs) && count(coverage.totalParagraphs)) {
        labels.push('上下文 ' + coverage.sentParagraphs + '/' + coverage.totalParagraphs + ' 段');
        if (coverage.truncated === true) details.push('按问题选择相关章节，未发送全部正文');
    }
    return {label:labels.join(' · '),title:details.join('；')};
}

function history(form){
 const log=document.getElementById(form.id==='articleChatForm'?'articleChatMessages':'webHistory');if(!log||!state)return;
 const context=JSON.stringify(binding(state));
 if(log.dataset.wfgDocument!==context){for(const old of log.querySelectorAll('[data-wfg-turn]'))old.remove();liveProcess.clear();log.dataset.wfgDocument=context;}
 const ids=new Set((state.turns||[]).map(t=>t.turnId));
 for(const old of log.querySelectorAll('[data-wfg-turn]'))if(!ids.has(old.dataset.wfgTurn)){liveProcess.delete(old.dataset.wfgTurn);old.remove();}
 const nearBottom=log.scrollHeight-log.scrollTop-log.clientHeight<100;
 let changed=false;
 for(const turn of state.turns||[]){
   const live=liveProcess.get(turn.turnId),signature=JSON.stringify([turn.question,turn.status,turn.answer,turn.error,turn.displayPlan,turn.displayVersion,turn.displayReview,turn.multiSources,turn.coverage,turn.model,turn.profileName,turn.route,live]);
   let card=[...log.querySelectorAll('[data-wfg-turn]')].find(n=>n.dataset.wfgTurn===turn.turnId);
   if(card){card.dataset.wfgMode=turn.interactionMode||((turn.displayPlan||turn.displayProposal)?'adjustment':'chat');}
   if(card?.dataset.signature===signature)continue;
   const folds=new Map([...card?.querySelectorAll('details')||[]].map(n=>[n.className,n.open]));
   const previousStatus=card?.dataset.status;
   if(!card){card=document.createElement('article');card.className='article-chat-turn';card.dataset.wfgTurn=turn.turnId;log.append(card);}
   card.replaceChildren();card.dataset.signature=signature;card.dataset.status=turn.status;card.dataset.chatCreated=String(Number(turn.createdAt)||Date.parse(turn.createdAt)||0);
   const q=document.createElement('div');q.className='article-chat-message is-user article-chat-question';const qc=document.createElement('div');qc.className='article-chat-message-content';qc.textContent=turn.question;qc.setAttribute('translate','no');q.append(qc);
   const a=document.createElement('div');a.className='article-chat-message is-assistant article-chat-answer';if(typeof articleChatResponseModelLabel==='function'){const heading=document.createElement('div');heading.className='article-chat-answer-heading';heading.textContent=articleChatResponseModelLabel(turn);a.append(heading);}
   if(live?.process?.items.length){const panel=document.createElement('details');panel.className='article-chat-process-details';panel.open=turn.status==='pending';const sum=document.createElement('summary');sum.textContent=turn.status==='pending'?'正在处理':'处理过程';panel.append(sum);const entries=document.createElement('div');entries.className='article-chat-process-log';for(const item of live.process.items){const p=document.createElement('div');p.className='article-chat-process-entry';p.dataset.kind=item.kind;p.textContent=item.text;entries.append(p);}panel.append(entries);a.append(panel);}
   const text=document.createElement('div');text.className='article-chat-message-content';text.style.whiteSpace='pre-wrap';
   text.textContent=turn.status==='pending'?(live?.text||'等待模型响应'):(turn.answer||(['complete','completed'].includes(turn.status)?'':errorText(turn.error||turn.status)));a.append(text);appendPlan(a,turn.displayPlan||turn.displayProposal,turn);
   if(turn.status==='pending'&&live?.text){const label=document.createElement('small');label.className='article-chat-draft-label';label.textContent='正在生成 · 待核验';a.insertBefore(label,text);}
   for(const ref of turn.multiSources||[]){const b=btn('['+ref.citation+'] '+ref.title+' · '+String(ref.quote||'').slice(0,100),()=>call('LOCATE',{turnId:turn.turnId,citation:ref.citation}));b.className='article-chat-inline-citation';a.append(b);}
   if(turn.coverage?.length){const coverage=document.createElement('details');coverage.className='article-chat-source-details';const title=document.createElement('summary');title.textContent='来源 · '+turn.coverage.length;coverage.append(title);const body=document.createElement('div');body.textContent=turn.coverage.map(c=>c.title+'：读取 '+c.readElements+' 个元素'+(c.omitted?'，省略 '+c.omitted:'')).join('；');coverage.append(body);a.append(coverage);}
   const metadata=r17ChatTurnMetadata(turn);
   if(metadata.label){const footer=document.createElement('footer');footer.className='article-chat-turn-footer';const meta=document.createElement('span');meta.className='article-chat-message-meta';meta.textContent=metadata.label;meta.title=metadata.title;footer.append(meta);a.append(footer);}
   card.dataset.wfgMode=turn.interactionMode||((turn.displayPlan||turn.displayProposal)?'adjustment':'chat');
   const promptKey = card.dataset.wfgMode === 'adjustment' ? 'displayQuickPrompts' : 'articleChatQuickPrompts';
   card.append(q,createSaveQuestionButton(()=>turn.question,promptKey),a);[...card.querySelectorAll('details')].forEach(n=>{if(folds.has(n.className)&&!(n.className==='article-chat-process-details'&&previousStatus==='pending'&&turn.status!=='pending'))n.open=folds.get(n.className);});
   log.querySelector('.workspace-empty')?.remove();changed=true;
 }
 reconcile(log);if(changed&&nearBottom)requestAnimationFrame(()=>{log.scrollTop=log.scrollHeight;});
}
function render(){if(!state)return;if(!state.adjusting&&picking){picking=false;pickSequence++;}clearTimeout(outlineTimer);outlineTimer=setTimeout(()=>void refreshOutline().catch(()=>{}),60);for(const f of forms()){const u=f.querySelector('[data-wfg-ux]');if(!u)continue;const chips=u.querySelector('.wfg-ux-chips');chips.replaceChildren();for(const id of state.sourceIds){const c=chip(id===state.tabId?'当前页 · '+sourceLabel(id):state.referenceIds.includes(id)?'参考 · '+sourceLabel(id):sourceLabel(id),id===state.tabId?null:()=>call('SOURCES',{tabIds:state.sourceIds.filter(x=>x!==id),referenceIds:state.referenceIds.filter(x=>x!==id)}));if(id===state.tabId)c.dataset.current='';chips.append(c);}for(const [targetIndex,target] of state.targets.entries()){const text=(targetIndex+1)+' · '+target.sourceTitle+' · '+(target.attributes?.alt||target.displayText||target.text||target.tag).slice(0,55);const c=chip(text,()=>call('TARGETS',{targets:state.targets.filter(t=>t.id!==target.id)}),()=>call('LOCATE_TARGET',{id:target.id}));const l=document.createElement('label'),check=document.createElement('input');check.type='checkbox';check.checked=!!target.sameKind;check.onchange=()=>run(()=>call('TARGETS',{targets:state.targets.map(t=>t.id===target.id?{...t,sameKind:check.checked}:t)}));l.append(check,'作用同类');c.append(l);chips.append(c);}
const outlining=!!state.adjusting&&state.adjustmentMode==='outline';u.querySelector('[data-outline-mode]')?.setAttribute('aria-pressed',String(outlining));u.querySelector('[data-outline-reset]').hidden=!outlining;const outlineUndo=u.querySelector('[data-outline-undo]');outlineUndo.hidden=!outlining||!!state.plan||!state.canUndo;outlineUndo.disabled=state.busy;const active=!!state.adjusting;if(f.id==='articleChatForm')syncChatModeTool(typeof activePanelTabContext!=='undefined' && !!(activePanelTabContext.pdfMode||activePanelTabContext.offlineMode));const pick=u.querySelector('[data-pick]');pick.setAttribute('aria-pressed',String(active));pick.title=active?'正在调整显示；点击退出并回到内容问答':'调整整页显示，或选择具体元素';pick.disabled=modeBusy;pick.hidden=typeof activePanelTabContext!=='undefined'&&!!activePanelTabContext?.pdfMode;u.querySelector('[data-exit-display]').hidden=!state.adjusting;input(f).placeholder=active?(outlining?'描述你想要的大纲…':'描述调整，或输入 / 选指令、@ 选元素、@@ 换网页'):defaultQuestionHint();const preview=u.querySelector('.wfg-ux-preview');preview.hidden=!state.plan;preview.querySelector('[data-heading]').textContent=outlining?(state.saved?'已保存大纲规则':'大纲预览'):state.saved?'已保存滤镜':'显示预览';preview.querySelector('[data-phase]').textContent=state.saved?'自动套用':state.preview?'尚未保存':'正在看原貌';preview.querySelector('[data-info]').textContent=(state.saved?'适用范围：':'保存后用于：')+(state.saved?state.scopeLabel:state.saveScopeLabel);preview.querySelector('[data-toggle]').textContent=state.preview?'看原貌':'看预览';preview.querySelector('[data-save]').disabled=!state.preview||state.saved||state.busy;preview.querySelector('[data-save]').hidden=state.saved||!!state.generalization;preview.querySelector('[data-save]').textContent='仅保存本页';preview.querySelector('[data-info]').hidden=!!state.generalization;preview.querySelector('[data-toggle]').setAttribute('aria-pressed',String(!state.preview));preview.querySelector('[data-undo]').disabled=!state.canUndo||state.busy;preview.querySelector('[data-disable]').hidden=!state.saved;preview.querySelector('[data-cancel]').hidden=state.saved;renderFilterControls(preview);renderGeneralization(u);u.querySelector('[data-stop]').hidden=!state.busy&&!picking;u.querySelector('[data-stop]').textContent=picking?'取消选择':'停止';const send=f.querySelector('[type=submit]');if(send&&send.dataset.mode!=='cancel'&&!(typeof articleChatSubmitPending!=='undefined'&&articleChatSubmitPending))send.disabled=state.busy||busy||modeBusy;if(send&&send.dataset.mode!=='cancel'){send.classList.toggle('wfg-send-running',!!state.busy||busy);send.setAttribute('aria-busy',String(!!state.busy||busy));}globalThis.WFGComposer?.render(f,state);globalThis.WFGWorkflow?.render(f,state,picking);history(f);if(!u.querySelector(".wfg-ux-sources").hidden)list(f);}}
function list(form){
const box=form.querySelector('.wfg-ux-sources'),search=box.querySelector('input[type=search]'),rows=box.querySelector('[data-rows]');rows.replaceChildren();
for(const t of tabs.filter(t=>(t.title+' '+t.url).toLowerCase().includes(search.value.toLowerCase()))){
const row=document.createElement('div');row.className='wfg-ux-source-row';
const l=document.createElement('label'),c=document.createElement('input'),name=document.createElement('span');name.className='wfg-ux-source-title';name.textContent=t.title+(t.id===state?.tabId?'（当前页）':'');name.title=t.title+'\n'+t.url;
c.type='checkbox';c.dataset.sourceId=t.id;c.checked=state?.sourceIds.includes(t.id);c.disabled=t.id===state?.tabId;
c.onchange=()=>run(()=>call('SOURCES',{tabIds:c.checked?[...state.sourceIds,t.id]:state.sourceIds.filter(id=>id!==t.id),referenceIds:state.referenceIds}));l.append(c,name);row.append(l);
if(t.id!==state?.tabId&&state?.adjusting){const ref=document.createElement('label'),check=document.createElement('input');check.type='checkbox';check.checked=state?.referenceIds.includes(t.id);check.title='将此网页作为风格参考';check.onchange=()=>run(()=>call('SOURCES',{tabIds:state.sourceIds.includes(t.id)?state.sourceIds:[...state.sourceIds,t.id],referenceIds:check.checked?[...state.referenceIds,t.id]:state.referenceIds.filter(id=>id!==t.id)}));ref.append(check,'参考风格');row.append(ref);}
rows.append(row);}
if(!rows.childElementCount){const empty=document.createElement('p');empty.className='wfg-ux-empty';empty.textContent='未找到匹配的网页';rows.append(empty);}
}
function createGeneralization(){
 const box=document.createElement('details');box.dataset.generalization='';box.className='wfg-generalization';box.setAttribute('aria-label','相似网页套用');
 const title=document.createElement('summary');title.textContent='套用到相似网页';
 const help=document.createElement('p');help.dataset.generalizationHelp='';help.textContent='先确认本页效果，再补充另一篇论文。两页都通过测试后，AI 才会生成适用范围。';
 const list=document.createElement('ul');list.dataset.generalizationSamples='';
 const add=btn('效果正确，选另一篇验证',async()=>{const next=await call('GENERALIZE_ADD');state=next;render();const valid=next.generalization?.samples.filter(s=>!s.stale).length||0;if(valid>=2)return call('GENERALIZE_GENERATE',{profileId:document.getElementById('articleChatProfile')?.value||''});globalThis.WFGWorkflow.openPageCommands(box.closest('form'));return next;});add.dataset.generalizationAdd='';
 const next=btn('选择另一网页测试',async()=>{const form=box.closest('form');globalThis.WFGWorkflow.openPageCommands(form);});next.dataset.generalizationNext='';
 const transfer=btn('沿用样例效果并预览',()=>call('GENERALIZE_PREVIEW'));transfer.dataset.generalizationTransfer='';
 const reuse=btn('沿用原要求',()=>{const i=input(box.closest('form'));i.value=state?.generalization?.request||'';i.dispatchEvent(new Event('input',{bubbles:true}));i.focus();});reuse.dataset.generalizationReuse='';
 const generate=btn('AI 比较并验证',()=>call('GENERALIZE_GENERATE',{profileId:document.getElementById('articleChatProfile')?.value||''}));generate.dataset.generalizationGenerate='';
 const result=document.createElement('div');result.dataset.generalizationResult='';result.setAttribute('aria-live','polite');
 const save=btn('确认范围并保存滤镜',()=>call('GENERALIZE_SAVE',{token:state?.generalization?.candidate?.token}));save.dataset.generalizationSave='';
 const cancel=btn('结束这组验证',()=>call('GENERALIZE_CANCEL'));cancel.dataset.generalizationCancel='';
 box.append(title,help,list,add,next,transfer,reuse,generate,result,save,cancel);return box;
}
function renderGeneralization(u){
 const box=u.querySelector('[data-generalization]'),d=state.generalization;
 box.hidden=!d&&(!state.plan||state.saved||state.adjustmentMode==='outline');
 if(state.plan&&!d)box.open=true;if(d&&box.dataset.draft!==d.id){box.open=true;box.dataset.draft=d.id;}
 const blocked=!!d?.busy||state.busy||picking;
 const current=d?.samples.find(s=>s.tabId===state.tabId),valid=d?.samples.filter(s=>!s.stale).length||0;
 box.querySelector('summary').textContent=d?.saved?'相似网页滤镜已保存':d?'跨页验证 · '+valid+' 个网页已确认':'套用到相似网页';
 box.dataset.phase=d?.saved?'saved':d?.candidate?'save':d?.busy?'generating':valid>=2?'ready':current?'choose':'confirm';
 box.querySelector('[data-generalization-help]').textContent=d?.saved?'以后打开适用范围内且结构匹配的论文，会自动套用。':d?.candidate?'两页验证已通过。在这里保存即可，无需返回第一篇。':d?.busy?'正在对比网页结构并逐页测试…':!valid?'本页效果满意后，再选一篇类似论文验证，即可自动套用到同类网页。':valid===1&&d.wholePage?(current?'选另一篇同站点论文，验证整页效果。':state.preview?'检查正文、图表和引用，满意后确认。':'预览同一组调整，检查这篇论文上的效果。'):valid===1?(current?'第 1 页已确认。下一步：选另一篇论文的对应区域。':state.preview?'第 2 页已预览相同效果。确认后直接生成通用滤镜，无需返回第一篇。':'第 2 页：选取相同区域，完成选取后会自动预览。无需返回第一篇。'):'样例已确认，可在当前页生成并保存通用滤镜。';
 const add=box.querySelector('[data-generalization-add]');add.hidden=!!d?.saved||!!d?.candidate||!!current&&!current.stale||!!d&&!state.plan;add.disabled=blocked||!state.preview||!state.plan||!state.sampleReady;add.textContent=current?.stale?'重新确认并验证':valid?'效果正确，生成通用滤镜':'效果正确，选另一篇验证';add.classList.add('wfg-flow-primary');
 const next=box.querySelector('[data-generalization-next]');next.hidden=!d||!!d.saved||!!d.candidate||!current;next.textContent=valid>=2?'再添加一篇（可选）':'选择第二篇论文';next.disabled=blocked;
 const canPreviewSample=!state.plan||!!(d?.wholePage&&state.saved&&state.automaticModuleView);
 const transfer=box.querySelector('[data-generalization-transfer]');transfer.hidden=!d?.canTransfer||!!current||!canPreviewSample;transfer.textContent=d?.wholePage?'预览本页整页效果':'沿用样例效果并预览';transfer.disabled=blocked||(!d?.wholePage&&!state.targets.length)||!canPreviewSample;transfer.title=d?.wholePage?'在这篇论文上核验对应区域，预览整页调整':state.plan?'先取消本页旧预览，再沿用样例效果':'将样例的相同字号、样式或隐藏效果用于当前所选区域';
 const reuse=box.querySelector('[data-generalization-reuse]');reuse.hidden=!d?.request||!!d.saved||!!current||(d.canTransfer&&!(d.wholePage&&canPreviewSample));reuse.disabled=blocked;
 const list=box.querySelector('[data-generalization-samples]');list.replaceChildren();
 for(const sample of d?.samples||[]){const li=document.createElement('li'),label=btn(sample.title,()=>switchPage(sample.tabId,false));label.title=sample.url;label.disabled=blocked||sample.tabId===state.tabId;const status=document.createElement('small');status.textContent=sample.stale?'已变化 · 请重测':sample.count+' 处已确认';status.dataset.stale=String(sample.stale);li.append(label,status);if(!d.saved){const remove=btn('移除',()=>call('GENERALIZE_REMOVE',{tabId:sample.tabId}));remove.setAttribute('aria-label','移除样例 '+sample.title);remove.disabled=blocked;li.append(remove);}list.append(li);}
 const generate=box.querySelector('[data-generalization-generate]');generate.hidden=!!d?.saved||!d||!!d.candidate||valid<2;generate.disabled=blocked||valid<2||d.samples.some(s=>s.stale);generate.textContent=d?.busy?'正在逐页核验…':'比较并验证';
 const result=box.querySelector('[data-generalization-result]');const signature=JSON.stringify([d?.error,d?.candidate,d?.saved]);
 if(result.dataset.signature!==signature){result.dataset.signature=signature;result.replaceChildren();const line=text=>{const p=document.createElement('p');p.textContent=text;result.append(p);};
 if(d?.error)line(errorText(d.error));
 if(d?.candidate){line((d.saved?'已保存，自动套用于：':'候选适用范围：')+d.candidate.scopeLabel);const details=document.createElement('details'),summary=document.createElement('summary');summary.textContent='查看适用范围与逐页验证';details.append(summary);const p=document.createElement('p');p.textContent='共同点：'+d.candidate.common+'\n差异：'+d.candidate.differences+'\n范围依据：'+d.candidate.scopeReason;p.style.whiteSpace='pre-wrap';details.append(p);for(const check of d.candidate.checks){const p=document.createElement('p');p.textContent='验证通过 · '+check.title+' · '+check.matches.join(' / ')+' 处命中';details.append(p);}result.append(details);if(d.candidate.replaces&&!d.saved)line('保存将停用 '+d.candidate.replaces+' 个覆盖样例页的旧规则，旧记录保留。');}}
 const save=box.querySelector('[data-generalization-save]');save.classList.add('wfg-flow-primary');save.hidden=!d?.candidate||!!d.saved;save.disabled=blocked;
 const cancel=box.querySelector('[data-generalization-cancel]');cancel.hidden=!d;cancel.disabled=!!d?.busy;cancel.textContent=d?.saved?'关闭验证结果':'结束这组验证';
}
function mount(form){if(mounted.has(form))return;mounted.add(form);const u=document.createElement('div');u.dataset.wfgUx='';const tools=document.createElement('div');tools.className='wfg-ux-tools';const sources=btn('添加网页',async()=>{tabs=await call('LIST');box.hidden=!box.hidden;list(form);if(!box.hidden)search.focus();});sources.dataset.addSources='';labelButton(sources,'添加网页','file-magnifying-glass');const pick=btn('调整显示',()=>{},'描述整页效果，也可以点选局部调整');pick.dataset.pick='';pick.setAttribute('aria-label','网页滤镜');pick.setAttribute('aria-pressed','false');labelButton(pick,'调整显示','sliders-horizontal');pick.onclick=()=>{if(modeBusy)return;modeBusy=true;render();void run(async()=>{const next=await call('MODE',{active:!state?.adjusting,mode:'display'});state=next;render();return next;}).finally(()=>{modeBusy=false;render();});};

const outlineReset=btn('恢复默认大纲',()=>call('RESET_OUTLINE'));outlineReset.dataset.outlineReset='';outlineReset.hidden=true;
const outlineUndo=btn('撤销大纲调整',()=>call('UNDO'));outlineUndo.dataset.outlineUndo='';outlineUndo.hidden=true;
const exitDisplay=btn('退出',()=>call('MODE',{active:false}),'返回普通问答，取消未保存的预览和元素选择');exitDisplay.dataset.exitDisplay='';exitDisplay.hidden=true;
const stop=btn('停止',()=>call(picking?'CANCEL_PICK':'CANCEL'));stop.dataset.stop='';stop.hidden=true;tools.append(sources,pick,outlineReset,outlineUndo,exitDisplay,stop);const chips=document.createElement('div');chips.className='wfg-ux-chips';const box=document.createElement('div');box.className='wfg-ux-sources';box.hidden=true;const search=document.createElement('input');search.type='search';search.placeholder='按网页标题搜索';search.setAttribute('aria-label','搜索已打开网页');search.oninput=()=>list(form);const rows=document.createElement('div');rows.dataset.rows='';const searchWrap=document.createElement('label');searchWrap.className='wfg-ux-search';searchWrap.append(icon('magnifying-glass'),search);const sourceHead=document.createElement('div');sourceHead.className='wfg-ux-source-head';sourceHead.append('选择要一起阅读的网页',btn('收起',()=>{box.hidden=true;}));box.append(sourceHead,searchWrap,rows);const preview=document.createElement('div');preview.className='wfg-ux-preview';preview.hidden=true;const head=document.createElement('div');head.className='wfg-ux-preview-head';if(form.id==='articleChatForm'){const list=document.createElement('section');list.id='navigationOutlinePreview';list.hidden=true;preview.append(list);}const heading=document.createElement('strong');heading.dataset.heading='';const phase=document.createElement('small');phase.dataset.phase='';head.append(heading,phase);const info=document.createElement('p');info.className='wfg-ux-scope';info.dataset.info='';const primary=document.createElement('div');primary.className='wfg-ux-primary-actions';const secondary=document.createElement('div');secondary.className='wfg-ux-secondary-actions';preview.append(head,info,primary,secondary);const share=btn('分享滤镜',async()=>{const data=await call('EXPORT'),url=URL.createObjectURL(new Blob([data.raw],{type:'application/json'})),a=document.createElement('a');a.href=url;a.download='Brevess-filter-'+data.id+'.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),3000);message('已导出滤镜 JSON；通过原附件按钮导入，预览后保存。');});share.dataset.share='';labelButton(share,'分享','export');share.title='导出滤镜 JSON';secondary.append(share);for(const [text,key,command]of [['查看原貌','toggle','TOGGLE'],['撤销一步','undo','UNDO'],['取消预览','cancel','CANCEL'],['保存并自动套用','save','PREPARE_SAVE'],['停用滤镜','disable','DISABLE']]){const b=btn(text,()=>call(command));b.dataset[key]='';if(key==='save'){labelButton(b,text,'floppy-disk');primary.prepend(b);}else if(key==='toggle')primary.append(b);else {if(key==='undo')labelButton(b,text,'arrow-counter-clockwise');secondary.append(b);}}const confirmation=document.createElement('div');confirmation.dataset.filterConfirmation='';confirmation.className='wfg-filter-confirmation';confirmation.hidden=true;confirmation.setAttribute('role','group');confirmation.setAttribute('aria-label','确认保存滤镜');
const confirmationText=document.createElement('p');confirmationText.dataset.filterConfirmationText='';
const confirmSave=btn('确认保存',()=>call('SAVE',{confirmationToken:state?.saveConfirmation?.token}));confirmSave.dataset.filterConfirm='';
const declineSave=btn('仅本次预览',()=>call('CANCEL_SAVE'));declineSave.dataset.filterDecline='';
const scopeLabel=document.createElement('label');scopeLabel.textContent='适用网址';const scopeInput=document.createElement('input');scopeInput.type='url';scopeInput.readOnly=true;scopeInput.dataset.filterScope='';scopeInput.setAttribute('aria-label','适用网址前缀');scopeInput.oninput=()=>{confirmSave.disabled=scopeInput.value!==state?.saveConfirmation?.scopeUrl;};scopeLabel.append(scopeInput);const checkScope=btn('检查范围',()=>call('PREPARE_SAVE',{scopeUrl:scopeInput.value}));checkScope.dataset.filterScopeCheck='';checkScope.hidden=true;const similar=btn('套用到同类网页',()=>call('PREPARE_SAVE',{similar:true}));similar.dataset.similarSave='';
 primary.append(similar);confirmation.append(scopeLabel,checkScope,confirmationText,confirmSave,declineSave);preview.append(confirmation);
u.append(chips,tools,box,preview,createGeneralization());form.prepend(u);globalThis.WFGComposer?.mount(form);globalThis.WFGWorkflow?.mount(form,u,{button:btn,input:()=>input(form),scripts:showSavedScripts,toggleReference:toggleDisplayReference,tabs:()=>tabs,refreshTabs:async()=>{tabs=await call('LIST');},pick:()=>run(()=>picking?call('FINISH_PICK'):beginPick()),switch:(id,pick)=>run(()=>switchPage(id,pick))});

let composing=false,justComposed=false;
input(form).addEventListener('compositionstart',()=>{composing=true;});
input(form).addEventListener('compositionend',()=>{composing=false;justComposed=true;setTimeout(()=>justComposed=false,0);});
form.addEventListener('keydown',event=>{if(event.target!==input(form)||event.key!=='Enter')return;if(composing||justComposed||event.isComposing||event.keyCode===229){event.stopImmediatePropagation();return;}if(event.shiftKey){event.stopImmediatePropagation();return;}const menu=document.getElementById('articleChatCommandMenu');if(menu&&!menu.hidden&&menu.getBoundingClientRect().height>0)return;if(!WFGUXContext.shouldSubmit(event))return;event.preventDefault();event.stopImmediatePropagation();if(!busy&&!state?.busy)form.requestSubmit();},true);

form.addEventListener('submit',e=>{e.preventDefault();e.stopImmediatePropagation();if(form.id==='articleChatForm'&&pdfOutlineEditor){void generatePdfOutline(input(form).value.trim()).catch(error=>showStatus(error.message,'error'));return;}if(form.id==='articleChatForm'&&((typeof activeReadingQuote==='function'&&activeReadingQuote())||(typeof activePanelTabContext!=='undefined'&&savedNativeContext(activePanelTabContext,currentWorkspaceSnapshot)))){void (document.getElementById('sendArticleChat')?.dataset.mode==='cancel'?cancelArticleChat():submitArticleChat(e));return;}if(form.id==='articleChatForm'&&document.getElementById('sendArticleChat')?.dataset.mode==='cancel'){void run(()=>cancelArticleChat());return;}const text=input(form).value.trim();if(!text||busy||modeBusy)return;if(form.id==='articleChatForm'&&globalThis.SciLLM?.articleChatMentionedModules?.(text).length){void submitArticleChat(e);return;}const cleanShortcut=form.id==='articleChatForm'&&!state?.adjusting&&state?.sourceIds?.length===1&&
 !articleChatContextScopePayload().scopes?.length&&!articleChatAttachments.length&&
 (WFGUXContext.cleanReadingRequest(text)||input(form).dataset.readingFilterPreset==='true');
 if(form.id==='articleChatForm'&&!cleanShortcut&&!state?.adjusting&&(globalThis.BrevessPresentationUI?.isRequest(input(form))||globalThis.BrevessChatAgentControls?.route())){void submitArticleChat(e);return;}form.querySelector('.wfg-ux-sources').hidden=true;const submissionGeneration=navigationGeneration;busy=true;render();const attachments=form.id==='articleChatForm'&&typeof articleChatAttachments!=='undefined'?articleChatAttachments:[];void run(async()=>{try{if(cleanShortcut){
   state=await call('MODE',{active:true,mode:'display'});
   delete input(form).dataset.readingFilterPreset;
   if(submissionGeneration!==navigationGeneration)return null;
  }if(state?.adjusting&&state.adjustmentMode!=='outline')await finishPendingPick();const contextScope=!globalThis.WFGWorkflow?.isDisplay(form)&&form.id==='articleChatForm'&&typeof articleChatContextScopePayload==='function'?articleChatContextScopePayload():{};const webSearch={mode:form.id==='articleChatForm'&&typeof articleChatWebSearchMode!=='undefined'?articleChatWebSearchMode:'off'};const route=explicitFilterSaveReply(text)?{kind:'display',webSearch:{mode:'off',enabled:false}}:WFGUXContext.route({contextScope,webSearch,...state,question:text});if(route.kind==='original'){if(form.id!=='articleChatForm'||typeof submitArticleChat!=='function'||typeof activePanelTabContext==='undefined'||(Number.isInteger(state?.tabId)?activePanelTabContext.tabId!==state.tabId:!activePanelTabContext.activated||!currentWorkspaceSnapshot?.documentHash))throw Error('ORIGINAL_CONTEXT_UNAVAILABLE');message('');await submitArticleChat();return null;}input(form).value='';input(form).dispatchEvent(new Event('input',{bubbles:true}));const result=await call('RUN',{question:text,attachments,contextScope,webSearch:route.webSearch,profileId:document.getElementById('articleChatProfile')?.value||''});if(form.id==='articleChatForm'&&typeof articleChatAttachments!=='undefined'&&articleChatAttachments===attachments){articleChatAttachments=[];if(typeof renderArticleChatAttachmentChips==='function')renderArticleChatAttachmentChips();}return result;}finally{if(submissionGeneration===navigationGeneration){busy=false;render();}}});},true);
form.addEventListener('change',event=>{const fileInput=event.target;if(fileInput.id!=='articleChatAttachmentFiles'||![...fileInput.files].some(f=>/\.json$/i.test(f.name)))return;event.stopImmediatePropagation();const files=[...fileInput.files];fileInput.value='';void run(async()=>{const other=[];for(const file of files){if(/\.json$/i.test(file.name)&&file.size<=64000){const raw=await file.text();let value;try{value=JSON.parse(raw);}catch{}if(value?.format==='brevess.reading-module'){state=await call('IMPORT_MODULE',{raw});render();continue;}if(value?.schemaVersion===2&&Array.isArray(value.operations)){state=await call('IMPORT',{raw});render();continue;}}other.push(file);}if(other.length&&typeof addArticleChatAttachmentFiles==='function')await addArticleChatAttachmentFiles(other);});},true);
const scope=form.querySelector('#webScope');if(scope){scope.hidden=true;form.querySelector('label[for=webScope]')?.setAttribute('hidden','');form.querySelector('#webScopeInfo')?.setAttribute('hidden','');}
}
async function refresh(){
 clearTimeout(reconnectTimer);
 const sequence=++refreshSequence,generation=navigationGeneration;
 const current=()=>sequence===refreshSequence&&generation===navigationGeneration;
 try{
  for(const f of forms())mount(f);if(!forms().length)return;
  const windowId=(await chrome.windows.getCurrent()).id;if(!current())return;contextWindowId=windowId;
  const [target]=await chrome.tabs.query({active:true,windowId});if(!current())return;
  contextTarget=target?{tabId:target.id,navigationUrl:target.url||target.pendingUrl||''}:null;
  const saved=globalThis.SciLLM?.parseOfflineArticleReaderUrl?.(contextTarget?.navigationUrl,chrome.runtime.getURL(''));
  if(saved||trustedPdfReader(contextTarget?.navigationUrl)){
    state=null;contextPending=false;message('');
    for(const f of forms()){
      for(const n of f.querySelectorAll('[data-filter-workflow],.wfg-ux-preview,.wfg-ux-sources,[data-generalization],[data-add-sources]'))n.hidden=true;
      const u=f.querySelector('[data-wfg-ux]');if(u)u.dataset.filterEditing='false';
      globalThis.WFGComposer?.render(f,{adjusting:false,sourceIds:[]});
    }
    syncPdfDisplayControls();restoreNativeTimeline();return;
  }
  for(const f of forms())for(const n of f.querySelectorAll('[data-add-sources]'))n.hidden=false;
  const next=await call('STATE');if(!current())return;
  const [liveTarget]=await chrome.tabs.query({active:true,windowId});if(!current())return;
  if(!target||!liveTarget||next.tabId!==liveTarget.id||(next.navigationUrl||next.url)!==(liveTarget.url||liveTarget.pendingUrl)||liveTarget.id!==target.id)throw Error('PAGE_CHANGED');
  if(state&&!sameBinding(binding(state),binding(next)))clearTimeline();
  state=next;contextPending=false;reconnectAttempt=0;reportedConnectionError=false;render();if(state.adjusting&&focusedFilterKey!==state.documentKey){focusedFilterKey=state.documentKey;if(typeof switchWorkspaceView==='function')switchWorkspaceView('chat',{persist:false});}restoreNativeTimeline();if(pendingSelectTab===state.tabId){pendingSelectTab=null;if(state.generalization?.wholePage){if(!state.plan||(state.saved&&state.automaticModuleView))void call('GENERALIZE_PREVIEW').then(next=>{if(state?.tabId===next.tabId){state=next;render();}}).catch(e=>message(errorText(e.message),'error'));}else void beginPick();}
  // Page readiness belongs to STATE. Optional history and the tab picker can be loaded independently.
  const [list,history]=await Promise.allSettled([call('LIST'),!state.turns.length?call('HISTORY'):null]);
  if(!current()||!sameBinding(binding(state),binding(next)))return;
  if(list.status==='fulfilled')tabs=list.value;
  if(history.status==='fulfilled'&&history.value&&sameBinding(binding(state),binding(history.value))&&!state.turns.length)state=history.value;
  render();
 }catch(e){
  if(!current())return;
  restoreNativeTimeline();
  if(reconnectAttempt<reconnectDelays.length){
   const delay=reconnectDelays[reconnectAttempt++];
   reconnectTimer=setTimeout(()=>{if(current())void refresh();},delay);
  }else{
   contextPending=false;
   if(!reportedConnectionError&&/^https?:/i.test(contextTarget?.navigationUrl||'')){
    reportedConnectionError=true;message('侧栏多次尝试后仍未能连接当前网页。请检查扩展对该网站的访问权限。','error');
   }
  }
 }
}
chrome.runtime.onMessage.addListener((m,s)=>{
 if(m?.type==='WFG_UX_PROGRESS'&&s.id===chrome.runtime.id&&!contextPending&&sameBinding(binding(state),binding(m))&&state.busy){
   const turn=state.turns.find(t=>t.turnId===m.turnId);if(!turn||turn.status!=='pending')return;
   const prior=liveProcess.get(m.turnId)||{items:[],text:'',sequence:0};const event=m.event||{};
   if(event.type==='answer_preview')prior.text=String(event.text||'').slice(0,32768);
   else {const normalized=globalThis.SciLLM?.normalizeArticleChatProcess?.(event);
     if(normalized){const next=globalThis.SciLLM.reduceArticleChatProcess(prior.process,{...normalized,sequence:++prior.sequence},m.turnId);prior.process=next;}}
   liveProcess.set(m.turnId,prior);while(liveProcess.size>40)liveProcess.delete(liveProcess.keys().next().value);
   for(const form of forms())history(form);return;
 }
 if(m?.type==='WFG_UX_STATE'&&s.id===chrome.runtime.id&&!contextPending&&sameBinding(binding(state),binding(m.state))){state=m.state;render();}});
let pdfOutlineEditor = null;
const pdfOutlines = new Map();

function pdfOutlineSource(snapshot, navigation) {
 if (!snapshot || !activePanelTabContext.pdfMode || !snapshot.documentHash) return null;
 const anchors = [], seen = new Set();
 const add = (key, text, section, page, target, level = 0, workspaceTarget = false) => {
   if (!key || !text || seen.has(key)) return;
   seen.add(key); anchors.push({id:anchors.length, key, text:String(text).trim().slice(0,360), section, page, target, level, workspaceTarget});
 };
 const visit = (sections, depth = 1) => {
   for (const section of sections || []) {
     const header = section.headerTarget;
     if (header && isTrustedPopupPdfOutlineHeaderTarget(header, navigation, section))
       add('h:' + (header.headingId || section.sectionId), section.title, section.title, header.pageNumber, header, depth);
     for (const p of section.paragraphTargets || [])
       add('p:' + p.paragraphId, p.expectedNormalizedQuote, section.title, p.pageNumber, p);
     visit(section.children, depth+1);
   }
 };
 if (navigation) visit(popupPdfNavigationSections(navigation));
 // Native page text also represents pages with no bookmarks. Keep its original
 // workspace target available when a later semantic index replaces the tree.
 for (const p of snapshot.paragraphs || []) {
   const page = p.pageNumber || p.anchor?.pageNumber || Number(/^pdf-page-(\d+)$/.exec(p.paragraphId)?.[1]);
   if (p.paragraphId && page > 0) add('p:' + p.paragraphId, p.text, p.sectionTitle, page, paragraphJumpTarget(p), 0, true);
 }
 anchors.sort((a,b) => a.page - b.page);
 anchors.forEach((anchor, index) => {anchor.id = index;});
 return {key:'brevess.pdfOutline.' + snapshot.documentHash, anchors};
}
function storedPdfOutline(snapshot, navigation) {
 if (!snapshot?.documentHash || !activePanelTabContext.pdfMode) return null;
 const key = 'brevess.pdfOutline.' + snapshot.documentHash;
 if (!pdfOutlines.has(key)) {
   pdfOutlines.set(key, null);
   void chrome.storage.local.get(key).then(data => {
     if (data[key]?.length && !pdfOutlines.get(key)) {pdfOutlines.set(key,data[key]);renderArticleNavigationTree();}
   }).catch(()=>{});
 }
 const rows = pdfOutlines.get(key);
 if (!Array.isArray(rows) || !rows.length) return null;
 const source=pdfOutlineSource(snapshot,navigation);
 const known=new Map(source.anchors.map(a=>[a.key,a])), nodes=[], parents=[];
 for (const row of rows) {
   const a=known.get(row.key);
   if (!a || a.text!==row.quote || row.level>parents.length+1) return null;
   const node={sectionId:'pdf-ai:'+a.key,title:row.title,level:row.level,children:[],
     pdfOutlineTarget:a.target,pdfOutlineUsesWorkspaceSource:a.workspaceTarget,paragraphs:[],analysisSectionIds:[]};
   parents.length=row.level-1; (parents.length?parents.at(-1).children:nodes).push(node);parents.push(node);
 }
 return nodes;
}
function closePdfOutlineEditor() {
 pdfOutlineEditor=null;
 const field=document.getElementById('articleChatQuestion');
 if (field) field.placeholder=defaultQuestionHint();
 syncPdfDisplayControls();
}
async function startNavigationOutline() {
 const generation=navigationGeneration;
 const pdf=activePanelTabContext.pdfMode, field=document.getElementById('articleChatQuestion');
 switchWorkspaceView('chat');
 if (pdf) {
   pdfOutlineEditor={context:capturePanelContext(),busy:false};
   field.placeholder='描述希望得到的 PDF 大纲…';
   syncPdfDisplayControls();
 } else {
   const next=await call('MODE',{active:true,mode:'outline'});
   if(generation!==navigationGeneration)return;
   state=next;render();
 }
 field.value=BrevessNavigationOutline.prompt;field.dispatchEvent(new Event('input',{bubbles:true}));field.focus();
}
async function readyPdfOutlineSource(editor) {
 const deadline = Date.now() + 120000;
 let readySince = 0, lastProgress = '';
 while (pdfOutlineEditor === editor && isCurrentPanelContext(editor.context)) {
   const snapshot = currentWorkspaceSnapshot;
   const navigation = normalizePopupPdfSemanticNavigation(currentPdfSemanticNavigation, snapshot);
   const runtime = await sendTabMessage(editor.context.tabId, {action:'getPdfWorkspaceState'}).catch(() => null);
   if (pdfOutlineEditor !== editor || !isCurrentPanelContext(editor.context)) return null;
   if (runtime?.state === 'error') throw Error('PDF 读取失败，请重新打开原文后再生成大纲。');
   const coverage = runtime?.textCoverage;
   const source = pdfOutlineSource(snapshot, navigation);
   const textReady = coverage ? coverage.checkedComplete : runtime?.indexed;
   if (source?.anchors.length && textReady) {
     const pages = new Set(source.anchors.map(anchor => anchor.page));
     if (navigation?.sections?.length && pages.size >= (coverage?.textPages || 1)) return source;
     // Wait briefly for the final workspace/semantic update after native indexing.
     // Text-less pages, or an evicted page, should not prevent using the available anchors.
     readySince ||= Date.now();
     if (Date.now() - readySince >= 1500) return source;
   }
   if (coverage?.checkedComplete && !coverage.textPages && !source?.anchors.length && !runtime?.indexed)
     throw Error('PDF 没有可定位的文字或书签，请先使用增强文本识别。');
   if (Date.now() >= deadline) {
     if (source?.anchors.length && !coverage?.pendingPages) return source;
     throw Error('PDF 文字索引尚未就绪，完成后可重新生成大纲。');
   }
   const progress = coverage?.totalPages ? '正在读取 PDF 大纲素材，已检查 ' + coverage.checkedPages + '/' + coverage.totalPages + ' 页…' : '正在读取 PDF 书签和文字层…';
   if (progress !== lastProgress) {showStatus(progress, 'info'); lastProgress = progress;}
   await new Promise(resolve => setTimeout(resolve, 300));
 }
 return null;
}
async function generatePdfOutline(question) {
 const editor = pdfOutlineEditor;
 if (!editor || editor.busy || !question.trim()) return;
 editor.busy = true;
 try {
   const source = await readyPdfOutlineSource(editor);
   if (!source) return;
   const current = () => pdfOutlineEditor === editor && isCurrentPanelContext(editor.context) &&
     'brevess.pdfOutline.' + currentWorkspaceSnapshot?.documentHash === source.key;
   if (!current()) return;
   showStatus('正在根据 PDF 原文生成大纲…','info');
   const anchors=BrevessNavigationOutline.samplePdfAnchors(source.anchors,128).map(({id,text,level,page})=>({id,text,level,page}));
   const result=await chrome.runtime.sendMessage({type:'GENERATE_PDF_NAVIGATION_OUTLINE', question,
     tabId:editor.context.tabId,url:activePanelTabContext.url,profileId:document.getElementById('articleChatProfile')?.value||'',anchors});
   if (!current()) return;
   if (!result?.success) throw Error(result?.error || '大纲生成失败');
   const rows=BrevessNavigationOutline.validate(result.rows,anchors).map(row=>{
     const a=source.anchors[row.id];return {key:a.key,quote:a.text,title:row.title,level:row.level};
   });
   await chrome.storage.local.set({[source.key]:rows});
   pdfOutlines.set(source.key,rows);
   if (!current())return;
   closePdfOutlineEditor();document.getElementById('articleChatQuestion').value='';
   switchWorkspaceView('navigation');renderArticleNavigationTree();showStatus('PDF 大纲已更新，可点击标题定位原文。','success');
 } finally {editor.busy=false;}
}
document.getElementById('requestNavigationOutline')?.addEventListener('click',()=>void startNavigationOutline().catch(error=>showStatus(errorText(error.message),'error')));

function syncChatModeTool(pdf) {
 const tool=document.getElementById('chatDisplayMode'); if(!tool)return;
 const editing=!!state?.adjusting || !!pdfOutlineEditor;
 tool.disabled=(pdf&&!activePanelTabContext.pdfMode) || modeBusy || !document.querySelector('#articleChatForm [data-pick]');
 tool.setAttribute('aria-pressed',String(editing));
 const modeLabel=editing?'调整显示':'普通问答';
 tool.querySelector('.chat-mode-label')?.remove();
 tool.title='当前：'+modeLabel+'；'+(editing?'切换到普通问答':'切换到调整显示'); tool.setAttribute('aria-label',tool.title);
 tool.dataset.mode=editing?'display':'chat';
 tool.onclick=()=>pdf&&activePanelTabContext.pdfMode?(pdfOutlineEditor?closePdfOutlineEditor():startNavigationOutline()):document.querySelector(editing?'#articleChatForm [data-exit-display]':'#articleChatForm [data-pick]')?.click();
}
function syncPdfDisplayControls(){const pdf=typeof activePanelTabContext!=='undefined'&&!!(activePanelTabContext?.pdfMode||activePanelTabContext?.offlineMode);syncChatModeTool(pdf);for(const n of document.querySelectorAll('[data-pick],[data-exit-display]')){if(pdf)n.hidden=true;else if(n.hasAttribute('data-pick'))n.hidden=!!state?.adjusting&&state.adjustmentMode!=='outline';}}
const observer=new MutationObserver(()=>{if(scheduled)return;scheduled=true;setTimeout(()=>{scheduled=false;syncPdfDisplayControls();for(const f of forms())if(!mounted.has(f))void refresh();if(state)for(const f of forms())history(f);},100);});observer.observe(document.documentElement,{childList:true,subtree:true});if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',refresh);else void refresh();
function observeActiveTab(tabId,windowId){
 if(contextWindowId!==null&&windowId!==contextWindowId||contextTarget?.tabId===tabId)return;
 contextTarget={tabId,navigationUrl:''};invalidateContext();void refresh();
}
chrome.tabs.onActivated.addListener(({tabId,windowId})=>observeActiveTab(tabId,windowId));chrome.tabs.onUpdated.addListener((id,c)=>{if(id===(state?.tabId??contextTarget?.tabId)&&(c.status==='loading'||c.url)){invalidateContext();void refresh();}else if(id===(state?.tabId??contextTarget?.tabId)&&c.status==='complete')void refresh();});
globalThis.BrevessUnifiedComposer={storedPdfOutline,observeActiveTab,showSavedScripts,isEditing:()=>!!state?.adjusting||pendingSelectTab!==null,setFilterOriginal:async original=>{if(state?.plan&&state.preview===original)await call('TOGGLE');},inspectFilter:async()=>{const exported=await call('EXPORT');const exportedValue=JSON.parse(exported.raw),value=exportedValue.module||exportedValue,u=new URL(state.navigationUrl);return {raw:exported.raw,scope:value.scope?value.scope.origin+value.scope.path:u.origin+(value.match?.pathPrefixes?.[0]||u.pathname),basePlan:JSON.stringify(state.plan||null)};},saveFilter:async data=>{const next=await call('EDIT_FILTER',data);state=next;render();return next;},refresh,mount,getOutline:refreshOutline,get outline(){return outline;},locateOutline:ref=>call('LOCATE_OUTLINE',{ref}),version:2};
})();


;/* native/web-filters-general/compare-composer.js */
/* @@ selects explicit sources; normal single-document QA retains its own route. */
(function () {
  'use strict';
  const sessions = new Map();
  let current = null, picker = null, preview = null, sequence = 0, rendering = false;
  const form = () => document.getElementById('articleChatForm');
  const input = () => document.getElementById('articleChatQuestion');
  const el = (tag, cls, text) => { const n = document.createElement(tag); n.className = cls || ''; if (text) n.textContent = text; return n; };
  function button(text, action, cls = '') { const b = el('button', cls, text); b.type = 'button'; b.onclick = action; return b; }
  async function call(command, fields = {}) {
    const response = await chrome.runtime.sendMessage({ type: 'WFG_RESEARCH', command, ...fields });
    if (!response?.ok) throw Error(response?.error || '请求未完成');
    return response.data;
  }
  function payload(s) { return { tabIds: s.sources.map(t => t.id), sourceNumbers: s.sources.map(t => t.number) }; }
  function usesSelectedSources(s) { return !!s?.explicitSources && s.sources.length > 0; }
  function notice(text) { if (current) current.notice = text; render(); }
  function errorText(e) {
    const code = String(e?.message || e);
    return ({ BODY_CITATIONS_MISSING:'已读取正文，但模型没有给出能核对的引用。请重试或切换模型。', SOURCE_BODY_UNAVAILABLE:'所选来源没有可读取的正文。请在原标签页打开全文，再重新发送。', BODY_REVIEW_INVALID:'模型未能完成分批阅读，请重试或切换模型。', MODEL_JSON_INVALID: '模型返回格式不完整，请重试。', MODEL_TIMEOUT: '模型响应超时，请稍后重试。', TOOL_ARGUMENT_INVALID: '模型请求的原文位置无效，请重试。', PDF_SOURCE_NOT_READY: '这份 PDF 还在读取文字，请稍后重试。',
      SOURCE_CLOSED_OR_NAVIGATED: '所选网页已关闭或跳转，请重新选择后发送。',
      SOURCE_DOCUMENT_CHANGED: '所选内容发生了变化，请重新发送以使用最新正文。',
      PAGE_NOT_PERMITTED: '这个页面暂时不能读取，请改选普通网页或 BREVESS PDF 阅读器。',
      RESEARCH_CANCELLED: '已停止生成', RESEARCH_BUSY: '上一条问题仍在处理，请稍后再发送。',
      SOURCE_CITATION_NOT_LOCATED: '原文引用暂时无法定位，请核对来源。'
    })[code] || code;
  }
  function closePicker(focus = false) { picker?.remove(); picker = null; if (focus) input()?.focus(); }
  async function sync() {
    const seq = ++sequence;
    closePicker();
    closePreview();
    current = null;
    const { id: windowId } = await chrome.windows.getCurrent();
    const [tab] = await chrome.tabs.query({ active: true, windowId });
    if (seq !== sequence || !tab) return;
    const key = tab.id + ':' + tab.url;
    if (!sessions.has(key)) sessions.set(key, { key, tabId: tab.id, sources: [{ id: tab.id, title: tab.title, number: 1 }], nextNumber: 2, turns: [], notice: '', busy: false });
    current = sessions.get(key);
    render();
  }
  async function history(s) {
    if (!usesSelectedSources(s) || s.busy) return;
    const identity = JSON.stringify(payload(s));
    try {
      const result = await call('HISTORY', payload(s));
      if (identity !== JSON.stringify(payload(s))) return;
      s.turns = result.items || []; render();
    } catch (e) { if (s === current) notice(errorText(e)); }
  }
  let typedSourceShortcut = null;
  function commitSourceShortcut(shortcut) {
    if (!shortcut || typedSourceShortcut!==shortcut) return;
    typedSourceShortcut=null;
    const field=input();
    if (field.value.slice(shortcut.at-2,shortcut.at)==='@@')
      field.setRangeText('',shortcut.at-2,shortcut.at,'end');
  }
  async function chooseSources(shortcut = null) {
    if (!current) await sync();
    const s = current;
    if (!s || s.busy) return;
    closePicker();
    try {
      const { id: windowId } = await chrome.windows.getCurrent();
      const tabs = await call('LIST', { windowId });
      if (s !== current || (shortcut && typedSourceShortcut!==shortcut)) return;
      if (!tabs.some(t => t.id === s.tabId)) throw Error('PAGE_NOT_PERMITTED');
      if (!s.sources.length) { s.sources.push({ ...tabs.find(t => t.id === s.tabId), number: 1 }); s.nextNumber = 2; }
      for (const source of s.sources) source.title = tabs.find(t => t.id === source.id)?.title || source.title;
      if (!shortcut) s.explicitSources = true;
      render();
      const box = el('section', 'brevess-compare-picker'); picker = box;
      box.setAttribute('role', 'dialog'); box.setAttribute('aria-label', '选择网页或 PDF');
      const head = el('div', 'brevess-compare-picker-head');
      const dismiss=button('×', () => { commitSourceShortcut(shortcut); closePicker(true); void history(s); });
      dismiss.setAttribute('aria-label','关闭');head.append(el('strong', '', '选择网页或 PDF'),dismiss);
      const search = el('input'); search.type = 'search'; search.placeholder = '搜索已打开的标签页'; search.setAttribute('aria-label', search.placeholder);
      const rows = el('div', 'brevess-compare-rows');
      const hint = el('small', '', '最多 6 篇。模型会分批读取所选网页的正文来查找证据。仅勾选可发送的来源。');
      function list() {
        rows.replaceChildren();
        for (const tab of tabs.filter(t => (t.title + ' ' + t.url).toLowerCase().includes(search.value.toLowerCase()))) {
          const row = el('label', 'brevess-compare-source');
          const check = el('input'); check.type = 'checkbox'; check.checked = s.sources.some(t => t.id === tab.id);
          check.disabled = !check.checked && s.sources.length >= 6;
          const selected = s.sources.find(t => t.id === tab.id);
          const text = el('span'); text.append(el('span', 'brevess-compare-source-name', tab.title || tab.url), el('small', '', (selected ? '网页 ' + selected.number + ' · ' : '') + (tab.kind === 'pdf' ? 'PDF' : tab.url) + (tab.id === s.tabId ? ' · 当前页' : '')));
          check.onchange = () => {
            commitSourceShortcut(shortcut); s.explicitSources=true;
            if (check.checked) s.sources.push({ ...tab, number: s.nextNumber++ });
            else s.sources = s.sources.filter(t => t.id !== tab.id);
            s.turns = []; s.notice = ''; list(); render();
          };
          row.append(check, text); rows.append(row);
        }
        if (!rows.childElementCount) rows.append(el('p', '', '没有匹配的标签页'));
      }
      search.oninput = list;
      box.append(head, search, rows, hint); document.body.append(box);
      const rect = input().getBoundingClientRect();
      box.style.left = Math.max(8, rect.left) + 'px';
      box.style.width = Math.min(rect.width, innerWidth - 16) + 'px';
      box.style.bottom = Math.max(8, innerHeight - rect.top + 8) + 'px';
      list(); if (!shortcut) search.focus();
    } catch (e) { notice(errorText(e)); }
  }
  async function locate(turn, ref, sources) {
    try { await call('LOCATE', { ...sources, turnId: turn.turnId, citation: ref.citation }); }
    catch (e) { notice(errorText(e)); }
  }
  function closePreview(restoreFocus = false) {
    if (!preview) return;
    const anchor = preview.anchor; preview.remove(); preview = null;
    if (restoreFocus && anchor?.isConnected) anchor.focus();
  }
  function showSource(turn, ref, sources, anchor) {
    closePicker(); closePreview();
    const box = el('section', 'brevess-source-preview'); preview = box; box.anchor = anchor;
    box.setAttribute('role', 'dialog'); box.setAttribute('aria-label', '引用来源');
    const head = el('div', 'brevess-compare-picker-head');
    const close = button('×', () => closePreview(true)); close.setAttribute('aria-label', '关闭引用来源');
    head.append(el('strong', '', '引用来源'), close);
    const title = el('div', 'brevess-source-title', ref.title);
    const pages = ref.target?.nativePdf?.pageNumbers;
    const page = pages?.length ? pages.join('、') : ref.target?.nativePdf?.pageNumber;
    let location = page ? 'PDF · 第 ' + page + ' 页' : ref.target?.nativePdf ? 'PDF' : '';
    if (!location) try { location = new URL(ref.sourceUrl).hostname; } catch {}
    const quote = String(ref.quote || ref.text || ''), context = String(ref.excerpt || quote);
    const body = el('blockquote', 'brevess-source-excerpt');
    const at = context.indexOf(quote);
    if (at >= 0 && quote) body.append(document.createTextNode(context.slice(0, at)), el('mark', '', quote), document.createTextNode(context.slice(at + quote.length)));
    else body.textContent = quote;
    const open = button('打开原文 ↗', () => { closePreview(); void locate(turn, ref, sources); }, 'brevess-source-open');
    box.append(head, title, el('small', '', location), body, open); document.body.append(box);
    const anchorRect = anchor.getBoundingClientRect();
    box.style.left = '12px'; box.style.right = '12px';
    box.style.top = Math.max(12, Math.min(anchorRect.bottom + 8, innerHeight - box.offsetHeight - 16)) + 'px';
    close.focus();
  }
  function turnCard(turn, s) {
    const card = el('article', 'article-chat-turn');
    card.dataset.compareTurn = turn.turnId;
    card.append(el('div', 'article-chat-message is-user article-chat-question', turn.question));
    card.append(createSaveQuestionButton(() => turn.question));
    const answer = el('div', 'article-chat-message is-assistant article-chat-answer');if(typeof articleChatResponseModelLabel==='function')answer.append(el('div','article-chat-answer-heading',articleChatResponseModelLabel(turn)));
    const sources = payload(s);
    const refs = (turn.multiSources || []).map(c => ({ ...c, marker: String(c.citation) }));
    const renderer = BrevessChatMessageUI.createRenderer({ createCitation: ref => {
      const b = button('[' + ref.citation + ']', () => showSource(turn, ref, sources, b), 'article-chat-inline-citation');
      b.title = ref.title + '\n' + ref.quote; b.setAttribute('aria-label', '原文 ' + ref.citation + ' · ' + ref.title); return b;
    } });
    const markdown = String(turn.answer || '').replace(/\[(\d+)\]/g, '[[$1]]');
    answer.append(renderer.renderArticleChatMarkdown(markdown || (turn.status === 'pending' ? '正在读取所选文献…' : errorText(turn.error || turn.status)), { evidence: refs }));
    const footer = el('div', 'brevess-compare-meta', '多文献问答' + (turn.model ? ' · ' + turn.model : ''));
    if (turn.coverage?.some(c=>Number.isInteger(c.availablePassages))) {
      const details=el('details','article-chat-source-details'), summary=el('summary','','正文来源 · '+turn.coverage.length);
      details.append(summary);for(const c of turn.coverage)details.append(el('div','',c.title+' · 已读 '+(c.reviewedPassages??c.readElements)+' / '+c.availablePassages+' 段'+((c.reviewedPassages||0)>c.readElements?' · 本轮作答选用 '+c.readElements+' 段':'')+(c.indexTruncated?' · 部分内容不可读':'')));answer.append(details);
    }
    if (turn.status === 'failed' || turn.status === 'cancelled') footer.append(button('重试', () => { input().value = turn.question; input().focus(); }));
    if (turn.status === 'complete') footer.append(button('复制', () => navigator.clipboard.writeText(turn.answer).catch(e => notice(e.message))));
    answer.append(footer); card.append(answer); return card;
  }
  function render() {
    if (rendering || !current || !form()) return;
    rendering = true;
    try {
      const s = current, f = form();
      let deck = f.querySelector('[data-compare-sources]');
      if (!deck) { deck = el('div', 'brevess-compare-chips'); deck.dataset.compareSources = ''; (f.querySelector('.wfg-composer-deck') || f).append(deck); }
      const signature = JSON.stringify([s.sources, s.busy, s.explicitSources]);
      if (deck.dataset.signature !== signature) {
        deck.dataset.signature = signature; deck.replaceChildren(); deck.hidden = !usesSelectedSources(s);
        if (usesSelectedSources(s)) for (const source of s.sources) {
          const chip = el('span', 'brevess-compare-chip');
          const label = el('span', '', '网页 ' + source.number + ' · ' + source.title); label.title = label.textContent;
          chip.append(label);
          const remove = button('×', () => { s.sources = s.sources.filter(t => t.id !== source.id); s.turns = []; s.notice = ''; closePreview(); render(); void history(s); });
          remove.disabled = s.busy; remove.setAttribute('aria-label', '移除网页 ' + source.number); remove.title = '移除网页 ' + source.number; chip.append(remove);
          deck.append(chip);
        }
      }
      let status = f.querySelector('[data-compare-status]');
      if (!status) { status = el('div', 'brevess-compare-status'); status.dataset.compareStatus = ''; status.setAttribute('role', 'status'); f.append(status); }
      const statusText = s.notice || '';
      if (status.dataset.text !== statusText + s.busy) { status.dataset.text = statusText + s.busy; status.replaceChildren(document.createTextNode(statusText)); if (s.busy) status.append(button('停止', () => void call('CANCEL'))); status.hidden = !statusText && !s.busy; }
      const log = document.getElementById('articleChatMessages');
      if (log) {
        let thread = log.querySelector('[data-compare-thread]');
        const sig = JSON.stringify([s.key, s.turns]);
        if (s.turns.length && (!thread || thread.dataset.signature !== sig)) {
          const next = el('section'); next.dataset.compareThread = ''; next.dataset.signature = sig;
          for (const turn of s.turns) next.append(turnCard(turn, s));
          const follow = s.scrollToLatest || log.scrollHeight - log.scrollTop - log.clientHeight < 100;
          if (thread) thread.replaceWith(next); else log.append(next);
          if (follow) { log.scrollTop = log.scrollHeight; s.scrollToLatest = false; }
        } else if (!s.turns.length) thread?.remove();
      }
    } finally { rendering = false; }
  }
  async function ask() {
    const s = current, question = input()?.value.trim();
    if (!s || s.busy || !question) return;
    if (typeof llmSettingsState === 'undefined' || llmSettingsState?.settings?.consentGranted !== true) { notice('请先在设置中配置模型并确认正文发送。'); return; }
    if (typeof articleChatContextScopes !== 'undefined' && articleChatContextScopes.size) { notice('跨文献问答使用所选文献，请先移除单篇章节限定。'); return; }
    const request = { ...payload(s), profileId: document.getElementById('articleChatProfile')?.value || '', question,
      attachments: typeof articleChatAttachments !== 'undefined' ? articleChatAttachments : [], requestId: crypto.randomUUID() };
    s.scrollToLatest = true; s.busy = true; s.notice = '正在比较 ' + s.sources.length + ' 篇文献'; s.requestId = request.requestId;
    const pending = { turnId: request.requestId, question, answer: '', status: 'pending' }; s.turns.push(pending);
    input().value = ''; closePicker(); render();
    try {
      const result = await call('ASK', request);
      s.turns = s.turns.filter(t => t !== pending).concat(result.turn); s.notice = '';
      if (typeof articleChatAttachments !== 'undefined' && articleChatAttachments === request.attachments) { articleChatAttachments = []; renderArticleChatAttachmentChips(); }
    } catch (e) { pending.status = 'failed'; pending.error = errorText(e); s.notice = ''; }
    finally { s.busy = false; render(); }
  }
  window.addEventListener('input', event => {
    if (event.target !== input() || event.isComposing || globalThis.WFGWorkflow?.isDisplay(form())) return;
    const field = event.target, at = field.selectionStart;
    const prefix = field.value.slice(0,at);
    if (typedSourceShortcut) {
      typedSourceShortcut=null;
      closePicker();
    }
    if (/(?<![@＠])@@$/u.test(prefix)) {
      event.stopImmediatePropagation();
      if (typeof closeArticleChatCommandMenu === 'function') closeArticleChatCommandMenu();
      typedSourceShortcut={at};
      void chooseSources(typedSourceShortcut);
    }
  }, true);
  window.addEventListener('keydown', event => {
    if (globalThis.WFGWorkflow?.isDisplay(form()) || document.getElementById('articleChatCommandMenu')?.hidden === false) return;
    if (event.target !== input() || !usesSelectedSources(current) || event.key !== 'Enter' || event.shiftKey || event.isComposing) return;
    event.preventDefault(); event.stopImmediatePropagation();
    form().requestSubmit();
  }, true);
  window.addEventListener('submit', event => {
    if (event.target !== form() || !usesSelectedSources(current) || globalThis.WFGWorkflow?.isDisplay(form())) return;
    event.preventDefault(); event.stopImmediatePropagation();
    if (globalThis.BrevessUnifiedComposer?.isEditing()) { notice('请先退出网页滤镜，再进行跨文献问答。'); return; }
    if (globalThis.SciLLM?.articleChatMentionedModules?.(input().value).length) {
      notice('模块操作作用于当前论文。请先移除跨网页来源。');
      return;
    }
    void ask();
  }, true);
  window.addEventListener('click', event => { if (event.target.closest?.('[data-add-sources]')) { event.preventDefault(); event.stopImmediatePropagation(); void chooseSources(); } }, true);
  document.addEventListener('pointerdown', event => { if (preview && !preview.contains(event.target) && !event.target.closest?.('.article-chat-inline-citation')) closePreview(); if (picker && !picker.contains(event.target)) { closePicker(); if (current) void history(current); } });
  document.addEventListener('keydown', event => { if (preview && event.key === 'Escape') { event.preventDefault(); event.stopImmediatePropagation(); closePreview(true); } if (picker && event.key === 'Escape') { event.preventDefault(); closePicker(true); if (current) void history(current); } }, true);
  chrome.runtime.onMessage.addListener((m, sender) => {
    if (sender.id !== chrome.runtime.id || m?.type !== 'BREVESS_COMPARE_PROGRESS') return;
    const s = [...sessions.values()].find(s => s.busy && s.requestId === m.requestId); if (!s) return;
    const pending = s.turns.find(t => t.turnId === m.requestId);
    if (m.event?.type === 'public_summary') { s.notice = m.event.text; render(); }
    if (pending && m.event?.type === 'answer_preview') { pending.answer = String(m.event.text || '').slice(0,32768); render(); }
  });
  chrome.tabs.onActivated.addListener(() => void sync());
  chrome.tabs.onUpdated.addListener((id, change) => { if (id === current?.tabId && change.url) void sync(); });
  chrome.tabs.onRemoved.addListener(id => { for (const [key, s] of sessions) if (s.tabId === id) sessions.delete(key); });
  let queued = false;
  new MutationObserver(() => { if (queued) return; queued = true; queueMicrotask(() => { queued = false; render(); }); }).observe(document.documentElement, { childList: true, subtree: true });
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => void sync()); else void sync();
})();


;/* native/core/sidebar-toolbar-icons.js */
/* Original BREVESS toolbar drawings, on the sidebar's 24-unit grid.
 * The toolbar uses the original controls, events and task receipts.
 * All paths are local. */
(function () {
  'use strict';

  const line = (d, cls = '') => '<path class="' + cls + '" d="' + d + '"/>';
  const ink = (d, cls = '') => '<path stroke="none" fill="currentColor" class="' + cls + '" d="' + d + '"/>';
  const group = (cls, art) => '<g class="' + cls + '">' + art + '</g>';
  const dot = (x, y, r, cls = '') => '<circle stroke="none" fill="currentColor" class="' + cls + '" cx="' + x + '" cy="' + y + '" r="' + r + '"/>';
  // One translucent plane inside a fine outline. Small marks remain legible
  // when drawn at 18px; the sloped I and ribbon echo the BREVESS wordmark.
  const shade = d => ink(d, 'bt-shade');
  const ribbon = (x,y,w) => ink('M'+x+' '+y+'h'+w+'l-1.3 1.3 1.3 1.3H'+x+'Z');
  const ai = ink('M1.2 18.7 9 4.4q.42-.8 1.3-.8h1.1q.89 0 1.07.92l2.8 14.15c.32 1.75-2.25 2.23-2.54.48l-2.23-12L3.42 19.8c-.82 1.5-3.01.39-2.22-1.1Z') +
    ribbon(6.7,13.1,5.1) + ink('M18.8 4.8c.27-1.77 3-1.51 2.73.38l-1.96 14c-.25 1.82-3 1.44-2.74-.38Z');
  const analysis = group('bt-idle', ai) +
    group('bt-busy', ink('M7 5a1.4 1.4 0 0 1 2.8 0v9a1.4 1.4 0 0 1-2.8 0ZM14.2 5a1.4 1.4 0 0 1 2.8 0v9a1.4 1.4 0 0 1-2.8 0Z','bt-pause') +
      ink('M8.6 4.3h6.8q2.1 0 2.1 2.1v6.8q0 2.1-2.1 2.1H8.6q-2.1 0-2.1-2.1V6.4q0-2.1 2.1-2.1Z','bt-stop') +
      line('M4 20h16','bt-shade') + line('M4 20h7','bt-scan')) +
    ink('M7 5.8q0-2.6 2.2-1.2l10 6.1q2.2 1.3 0 2.6l-10 6.1Q7 20.8 7 18.2Z','bt-play');

  // One browser window, two layouts. The reader has a text column and
  // a cut-out confirmation mark. The source view keeps the page's sidebar.
  const filter = line('M2 8V5.8Q2 3 4.8 3h14.4Q22 3 22 5.8V8ZM2 8v10.3Q2 21 4.8 21h5.5') +
    shade('M3 4h18v3H3Z') + dot(5.3,5.55,.88) +
    group('bt-on', line('M22 8v3.2M5.6 12h7.6m-7.6 4h4') +
      dot(17.7,17.45,5.8) + line('m15.1 17.45 1.8 1.8 3.46-3.68','bt-cut')) +
    group('bt-off',line('M22 8v10.2q0 2.8-2.8 2.8h-8.9M9 8v13m3.3-8.8h6.2m-6.2 4.3h4.3')+
      shade('M3 9h5v11H3Z')) +
    group('bt-na',line('M22 8v5M14 18h7')) +
    group('bt-loading', line('M22 8v3M5.5 12h5M5.5 16h3') +
      line('M18 12a5.2 5.2 0 1 1-5.2 5.2','bt-rotate'));

  // The small characters are hand-drawn paths, independent of system fonts.
  const wen = line('M8.1 2v2.4M2.2 4.7h12M11.8 5c-.94 4.9-4.22 8.36-9.5 10.55M4.7 7.7c1.6 3.5 4 5.82 7.4 7.12', 'bt-source');
  const language = wen + group('bt-target',
    shade('M12 21 16.8 9.4 21.7 21Z') +
    line('m11.5 21.1 4.6-11q.6-1.36 1.19 0l4.6 11M13.1 17.5h7.1'));
  const titleLanguage = wen + group('bt-target', line('M15.4 10.5h6.1m-7.5 4.9h7.5M3.2 20H20') + ribbon(3.1,18.7,6.5));
  // A disclosure beside a parent line and two indented entries.
  const disclosureList = group('bt-disclose', line('M2.5 2.8 6 6.3l-3.5 3.5')) +
    line('M9.5 6.3H21.5M11.5 12.6H21.5M11.5 18.9H21.5') +
    line('M5 12.6v4.3a2 2 0 0 0 2 2h.8');
  const refresh = line('M20.6 9a9 9 0 0 0-16-2.3M3.4 15a9 9 0 0 0 16 2.3') +
    ink('m2.52 4.45 5.9 4.1q.6.52-.25.7l-5.6.6q-.97.1-.92-.88l.14-4.2q.05-.78.73-.32ZM21.48 19.55l-5.9-4.1q-.6-.52.25-.7l5.6-.6q.97-.1.92.88l-.14 4.2q-.05.78-.73.32Z');
  const trash = shade('M5.5 7h13l-1 13h-11Z') + line('M5 7.1 6 19q.16 2 2.3 2h7.4q2.1 0 2.3-2l1-11.9M3.3 6.4h17.4M9 5.9V4q0-1.4 1.4-1.4h3.2Q15 2.6 15 4v1.9M10 10.8l.25 6.1M14 10.8l-.25 6.1');
  const tune = line('M2.5 7h3m6.5 0h9.5M2.5 17H12m6.5 0h3') +
    line('M5.5 7A3.2 3.2 0 1 0 12 7a3.2 3.2 0 1 0-6.5 0Z') + dot(15.25,17,3.45,'bt-detail');
  const eye = line('M1.6 12Q6 4.9 12 4.9T22.4 12Q18 19.1 12 19.1T1.6 12Z') +
    dot(12,12,3.6,'bt-detail') + dot(13.3,10.8,1,'bt-cut');
  const displayEye = line('M1.6 12Q6 4.9 12 4.9T22.4 12Q18 19.1 12 19.1T1.6 12Z') +
    group('bt-iris', ink('M11 6.9h2l.45 1.3 1.12.46 1.25-.57 1.4 1.42-.6 1.2.47 1.1 1.25.49v1.9l-1.25.46-.47 1.1.6 1.24-1.4 1.4-1.25-.58-1.12.47L13 19.6h-2l-.45-1.31-1.12-.47-1.25.58-1.4-1.4.6-1.24-.47-1.1-1.25-.46v-1.9l1.25-.49.47-1.1-.6-1.2 1.4-1.42 1.25.57 1.12-.46ZM9.6 13.25a2.4 2.4 0 1 0 4.8 0 2.4 2.4 0 1 0-4.8 0Z'));
  const conversation = line('M8 19.5 3.2 22l1.2-5A8.1 8.1 0 0 1 2 11C2 6 6.2 2.6 12 2.6S22 6 22 11s-4.2 8.7-10 8.7c-1.4 0-2.6-.12-4-.2Z') +
    dot(7.6,11,1.15) + dot(12,11,1.15) + dot(16.4,11,1.15);
  const disk = shade('M3 13.4h4.4l2 2.5h5.2l2-2.5H21V19q0 2-2 2H5q-2 0-2-2Z') +
    line('m6.3 8.3-3 4.6q-.54.83-.54 1.9V18q0 2.5 2.6 2.5h13.28q2.6 0 2.6-2.5v-3.2q0-1.06-.54-1.9l-3-4.6M3 13.5h4.65l2 2.7h4.7l2-2.7H21') +
    line('M12 2v9m-3.3-3.4L12 11l3.3-3.4','bt-write');
  const page = line('M4.5 2.8h10l5 5V21H4.5zM14 3v5h5');
  const tray = line('M3 15v5.7h18V15');
  const menuArt = {
    scanArticleWorkspace: line('M2.8 17.7V5H10l2.4 2.7h8V11M2.8 19.5 6 11h16l-3.3 8.5Z'),
    importCurrentArticleArchiveButton: tray + line('M12 3v12M7 8l5-5 5 5'),
    exportCurrentArticleArchive: tray + line('M12 3v12m-5-5 5 5 5-5'),
    exportPptMaterials: line('M3.3 8h17.4v12.4H3.3zM2 7.7l2.7-4h14.6l2.7 4M12 4v3.5') + ink('M9 11h4.2c4.6 0 4.6 5.5 0 5.5H11V19H9Zm2 1.8v2h2.3c1.7 0 1.7-2 0-2Z'),
    exportJournalClubPpt: line('M3 4h18v13H3Zm9 13v4m-4 0h8') +
      ink('M6 10.5h2.5V14H6zm4.5-3.8H13V14h-2.5zm4.5 2H18V14h-3Z','bt-detail'),
    exportEnhancedSnapshotToZotero: ink('M4.7 3h15v2.5L9 18.3h10.7V21H4.3v-2.5L15 5.7H4.7z'),
    exportAdapterDiagnosticBundle: line('M2 12h4l3-7 5.4 14 3.1-7H22') + dot(20.7,5,1.7),
    clearArticleWorkspace: trash
  };
  const art = {
    sidePanelDocumentStatusText: filter,
    sidePanelNotificationSummary: shade('M5 15c3-5 0-11 7-11v13H4Z') +
      line('M4.9 17.5q-2.1 0-1.06-1.8C5 14 5.8 12.7 5.8 9.5A6.2 6.2 0 0 1 12 3.3a6.2 6.2 0 0 1 6.2 6.2c0 3.2.8 4.5 1.96 6.2q1.04 1.8-1.06 1.8ZM12 2v1') +
      ink('M9.5 19.5H15a2.76 2.76 0 0 1-5.5 0Z'),
    showArticleAbbreviations: shade('M7.4 3 5.8 17.2H3.6L5 4Z') +
      line('M18.7 17.1H6.2a2 2 0 0 0 0 4h12.4M4.2 19 5.5 5.3Q5.7 3 8 3h10.4Q20.5 3 20.3 5L19 17.1M17.5 17.3l-.3 3.6M8.8 13.6l3.8-7 2.5 7m-4.8-2.4h3.8') +
      ink('M15.6 3h3.1l-.5 5-1.5-1.35L15 8Z'),
    toggleBilingualTranslation: language,
    saveCurrentArticleWorkspace: disk,
    openSidePanelSettings: line('M9.7 3.3c.6-1.4 4-1.4 4.6 0l.58 1.42 2 .98 1.48-.25c1.55-.22 3.2 2.72 2.32 3.98l-.94 1.3v2.54l.94 1.3c.88 1.26-.77 4.2-2.32 3.98l-1.48-.25-2 .98-.58 1.42c-.6 1.4-4 1.4-4.6 0l-.58-1.42-2-.98-1.48.25c-1.55.22-3.2-2.72-2.32-3.98l.94-1.3v-2.54l-.94-1.3c-.88-1.26.77-4.2 2.32-3.98l1.48.25 2-.98Z') +
      dot(12,12,4.5,'bt-shade') + line('M8.4 12a3.6 3.6 0 1 0 7.2 0 3.6 3.6 0 1 0-7.2 0Z'),
    sidePanelMoreToolsSummary: dot(4,12,1.85) + dot(12,12,1.85) + dot(20,12,1.85),
    ...menuArt,

    collapseAllOutlineLevels: disclosureList, collapseAllFigureLevels: disclosureList,
    collapseAllNoteLevels: disclosureList,
    translateNavigationTitles: titleLanguage,
    refreshArticleNavigation: refresh, refreshFigureInventory: refresh,
    requestNavigationOutline: line('M4.7 3.2 3.1 17q-.3 2 1.7 2h3.4M4.8 5.5h7.6M4 12.2h4.6') +
      ink('M9.5 21.7 11 17l7.94-9q1-1.08 2-.18l1.2 1.11q.95.94.1 2L14 20.1Zm3.5-2.6-1.4-1.3-.69 2.14Z'),
    batchHighlights: analysis, batchOutline: analysis, batchFigures: analysis, batchNotes: analysis,
    openHighlightSettings: tune,
    figurePanelHeaderFieldsButton: tune,
    pdfPanelWorkspaceOpen: line('M2.8 8V5.3q0-2.5 2.5-2.5H8m8 0h2.7q2.5 0 2.5 2.5V8m0 8v2.7q0 2.5-2.5 2.5H16m-8 0H5.3q-2.5 0-2.5-2.5V16') +
      ink('M6.6 7.8q0-1.2 1.2-1.2h2.6v10.8H7.8q-1.2 0-1.2-1.2Z') + shade('M12.4 6.6h5v10.8h-5Z') + line('M13.2 7.2h3a1 1 0 0 1 1 1v7.6a1 1 0 0 1-1 1h-3Z'),
    figureBoardOpen: line('M6 7v9m0-4h10q2 0 2 2v2') + dot(6,5.5,3.3,'bt-nodes') +
      line('M3.3 18.6a2.7 2.7 0 1 0 5.4 0 2.7 2.7 0 1 0-5.4 0Zm12 0a2.7 2.7 0 1 0 5.4 0 2.7 2.7 0 1 0-5.4 0Z'),
    figureBoardReview: page + line('m8 14 2.5 2.5 5-5'),
    openSupplementalFigureImport: shade('M3.5 16.5 9 11l5 5 2.5-2.5L20 17v3H4Z') + line('M11.6 4H6.4Q3 4 3 7.4v9.8q0 3.3 3.4 3.3h10.2q3.4 0 3.4-3.3V13M3 16.7l4.7-4.6q1.4-1.4 2.9 0l3.4 3.5 1.2-1q1.1-1.1 2.3 0L20 17M18 2v8m-4-4h8') + dot(7.2,8,1.3),
    clearFigureResults: trash, clearArticleChat: trash,
    copyLiteratureNote: shade('M8.5 9H20v12H8.5Z') + line('M11 8.4h7.1q2.7 0 2.7 2.7v7.4q0 2.7-2.7 2.7H11q-2.7 0-2.7-2.7v-7.4q0-2.7 2.7-2.7ZM15.8 5.4q0-2.6-2.7-2.6H5.8q-2.6 0-2.6 2.6v7.4q0 2.6 2.6 2.6'),
    exportLiteratureNoteMarkdown: line('M2.7 18V6l5.1 6.5L13 6v12m5.8-12v12M16 15l2.8 3 3-3'),
    toggleLiteratureNoteMarkdown: group('bt-rest', line('M7 6 2 12l5 6M17 6l5 6-5 6M14 3l-4 18')) + group('bt-alt', eye),
    autofillLiteratureNote: page + line('M8 12h7m-7 4h4'),
    chatDisplayMode: group('bt-rest', displayEye) + group('bt-alt', conversation),
    sidePanelSavedScripts: shade('M3 8h18v11H3Z') + line('M2.6 6.7q0-2.6 2.6-2.6h4.3l2.4 2.2h6.9q2.6 0 2.6 2.6v8.3q0 2.6-2.6 2.6H5.2q-2.6 0-2.6-2.6ZM9.3 10.6l-2.5 2.5 2.5 2.5m5.4-5 2.5 2.5-2.5 2.5'),

    importArticleAbbreviationsToGlobal: disk,
    configureAbbreviationLookup: line('m9 15 6-6m-7 1-4 4a4.3 4.3 0 0 0 6 6l4-4M10 8l4-4a4.3 4.3 0 0 1 6 6l-4 4'),
    addArticleAbbreviationEntry: line('M12 4v16M4 12h16'),
    editArticleAbbreviationEntry: line('M4 16 15.8 4.2a2.5 2.5 0 0 1 3.6 3.6L7.6 19.6 3 21ZM14 6l3.6 3.6M12 20h9'),
    removeArticleAbbreviationEntry: trash, translateArticleAbbreviations: ai
  };

  // Use task state, not a click or a timer. A paused analysis is still
  // aria-busy, but its button now means "resume" and must be stationary.
  const phases = {
    checking: 'prepare', rechecking: 'prepare', initializing: 'prepare',
    'preparing-document': 'prepare', downloading: 'download', glossary: 'prepare',
    queued: 'prepare', translating: 'translate', running: 'translate',
    'awaiting-user': 'wait', 'awaiting-gesture': 'wait', paused: 'paused',
    stopping: 'prepare', 'pending-receipt': 'wait',
    complete: 'done', partial: 'warn', unavailable: 'warn', error: 'warn'
  };
  function motion(button) {
    const busy = button.getAttribute('aria-busy') === 'true';
    if (button.id === 'toggleBilingualTranslation' || button.id === 'translateNavigationTitles') {
      const phase = button.dataset.translationPhase || button.dataset.translationState;
      if (busy && !['translating','running','downloading'].includes(phase)) return 'prepare';
      return Object.hasOwn(phases, phase) ? phases[phase] : 'idle';
    }
    if (button.hasAttribute('data-batch-shortcut')) {
      if (button.dataset.analysisAction === 'resume') return 'resume';
      if (button.dataset.analysisAction === 'pause') return 'pause';
      if (busy) return 'stop';
    }
    return busy ? 'working' : 'idle';
  }

  const status = group('bt-status', dot(19,18.8,6.1,'bt-disc') +
    line('m16.4 19 1.6 1.7 3.6-4', 'bt-done') +
    ink('M18.1 15.2h1.8v4.5h-1.8zm0 5.6h1.8v1.8h-1.8Z','bt-warn') +
    ink('M16.5 16h1.8v5.6h-1.8zm3.2 0h1.8v5.6h-1.8Z','bt-paused') +
    line('M19 15.9v3l2 1.2', 'bt-wait'));
  const translation = new Set(['toggleBilingualTranslation', 'translateNavigationTitles']);
  const legacyGlyph = ':scope > svg,:scope > i,:scope > .side-panel-tool-letter,:scope > .side-panel-more-glyph,:scope > .figure-panel-header-fields-triangle';
  function paint(button) {
    if (!button || !Object.hasOwn(art, button.id)) return;
    const id = button.id;
    let svg = button.querySelector(':scope > svg[data-toolbar-icon]');
    if (!svg) {
      const old = button.querySelector(legacyGlyph);
      svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      const attrs = {viewBox:'0 0 24 24',width:18,height:18,fill:'none',stroke:'currentColor',
        'stroke-width':1.65,'stroke-linecap':'round','stroke-linejoin':'round','fill-rule':'evenodd',
        'aria-hidden':'true',focusable:'false','data-toolbar-icon':id};
      for (const [k,v] of Object.entries(attrs)) svg.setAttribute(k,v);
      // Only hard-coded local artwork is parsed. Keep notification text, menu
      // labels, progress controls and every original event target in place.
      svg.innerHTML = art[id] + (translation.has(id) ? status : '');
      if (old) old.replaceWith(svg); else button.prepend(svg);
    }
    const next = motion(button);
    if (svg.dataset.motion !== next) svg.dataset.motion = next;
  }
  // renderAnalysisShortcut sets data-analysis-action before calling this hook.
  globalThis.BrevessAnalysisIcon = paint;
  for (const id of Object.keys(art)) paint(document.getElementById(id));
  // A view may rebuild its figure actions or rewrite a label after first paint.
  // Ignore mutations inside icons and never reinsert on a progress tick.
  const observer = new MutationObserver(changes => {
    for (const change of changes) {
      paint(change.target);
      for (const node of change.addedNodes) {
        if (node.nodeType !== 1 || node.localName === 'svg') continue;
        paint(node);
        node.querySelectorAll('button[id],summary[id]').forEach(paint);
      }
    }
  });
  for (const id of ['sidePanelHeader','sidePanelDocumentStatus']) {
    const root = document.getElementById(id);
    if (root) observer.observe(root,{childList:true,subtree:true,attributes:true,
      attributeFilter:['aria-busy','data-analysis-action','data-translation-phase','data-translation-state']});
  }
  const bar = document.getElementById('sidePanelToolbar');
  if (!bar) return;
  const header = document.getElementById('sidePanelHeader');
  const statusRow = document.getElementById('sidePanelDocumentStatus');
  const tools = statusRow.querySelector('.side-panel-global-tools');
  // Keep all five shared controls visible. The two less frequent commands
  // live in More at every width, including after a module switch.
  function fit() {
    const width = bar.getBoundingClientRect().width;
    if (!width || !header.getClientRects().length) return;
    const visible = [...tools.querySelectorAll('button,select')].filter(el =>
      !el.closest('[hidden]') && el.getClientRects().length);
    const hasChoice = visible.some(el => el.matches('select,.researcher-choice'));
    const slots = visible.length - Number(hasChoice) + 5 +
      Number(!!document.getElementById('sidePanelDocumentStatusText').getClientRects().length);
    const available = width - (statusRow.getClientRects().length ? 21 : 10);
    const choice = hasChoice ? Math.max(46, Math.min(122, available - slots * 24, width * .23)) : 0;
    const pitch = Math.max(20, Math.min(33, 9 + width * .055, (available - choice) / slots));
    bar.style.setProperty('--bt-slot', Math.floor(pitch * 64) / 64 + 'px');
    bar.style.setProperty('--bt-choice', choice + 'px');
    // Reserve space for a rule at every width so showing it cannot reflow
    // the toolbar. Only draw it when the two sets actually meet.
    const left = tools.getBoundingClientRect(), right = header.getBoundingClientRect();
    bar.classList.toggle('tools-adjacent', visible.length > 0 && left.width > 0 &&
      right.left - left.right <= 12);
  }
  let frame;
  function scheduleFit() {
    if (frame) return;
    frame = requestAnimationFrame(() => { frame = 0; fit(); });
  }
  new ResizeObserver(fit).observe(bar);
  new MutationObserver(scheduleFit).observe(tools, {
    childList:true, subtree:true, attributes:true, attributeFilter:['hidden']
  });
  new MutationObserver(scheduleFit).observe(document.getElementById('sidePanelApp'),
    {attributes:true,attributeFilter:['class']});
  fit();

  // Normal connection metadata stays available to the filter's accessible
  // description. Keep exceptions and partial-access warnings in plain sight.
  const label = document.getElementById('sidePanelDocumentLabel');
  const loading = document.getElementById('articleOutlineLoading');
  const notice = document.getElementById('sidePanelToolbarNotice');
  // Track navigation independently of article mutations. A change in the
  // old document or a stale timer must never clear a newer tab's indicator.
  let owner = null, navigating = false, changing = false, settled;
  const filterButton = document.getElementById('sidePanelDocumentStatusText');
  function activity() {
    if (!owner || owner !== activePanelTabContext || owner.pdfMode || owner.offlineMode ||
        !/^https?:/i.test(owner.url)) return '';
    if (navigating) return 'loading';
    if (changing) return 'changing';
    if (!loading.hidden || (!statusRow.classList.contains('is-ready') &&
        !statusRow.classList.contains('is-error') && /正在加载|等待正文加载|正在读取|loading|reading/i.test(label.textContent))) return 'loading';
    return '';
  }
  function draw() {
    const phase = activity();
    if ((filterButton.dataset.pageActivity || '') === phase) return;
    if (phase) filterButton.dataset.pageActivity = phase;
    else delete filterButton.dataset.pageActivity;
    renderPublisherReaderLayoutToggle();
  }
  globalThis.BrevessFilterActivity = {
    bind(context, tab) {
      if (context !== owner) {
        clearTimeout(settled);
        changing = false;
        owner = context;
      }
      navigating = tab?.status === 'loading';
      draw();
    },
    status(tabId, status) {
      if (owner?.tabId !== tabId || !['loading','complete'].includes(status)) return;
      navigating = status === 'loading';
      if (navigating) { clearTimeout(settled); changing = false; }
      draw();
    },
    mutation(sender, pending) {
      if (owner?.tabId !== sender?.tab?.id || sender?.frameId !== 0 ||
          (owner.browserDocumentId && sender.documentId && sender.documentId !== owner.browserDocumentId)) return;
      if (!pending && !changing) return;
      changing = true;
      clearTimeout(settled);
      settled = setTimeout(() => { changing = false; draw(); }, pending ? 1800 : 300);
      draw();
    }
  };
  function syncNotice() {
    draw();
    const text = label.textContent.trim();
    const ready = statusRow.classList.contains('is-ready') && !statusRow.classList.contains('is-error');
    const regular = label.querySelector('.side-panel-status-base') ||
      text === label.dataset.layoutStatusBase || /^(本机原文|Local original)/i.test(text);
    const show = !ready || !regular || /仅公开预览|public preview/i.test(text);
    const message = [show ? text : '', loading.hidden ? '' : loading.textContent.trim()].filter(Boolean).join(' · ');
    if (notice.textContent !== message) notice.textContent = message;
    notice.hidden = !message;
  }
  const changes = new MutationObserver(syncNotice);
  changes.observe(statusRow,{attributes:true,attributeFilter:['class']});
  changes.observe(label,{childList:true,characterData:true,subtree:true});
  changes.observe(loading,{childList:true,characterData:true,subtree:true,attributes:true,attributeFilter:['hidden']});
  syncNotice();
})();


;/* native/core/pdf-panel-sidebar.js */
/* Sidebar is a separate extension document. Bind every action to the same
 * active tab before and after the asynchronous reader response. */
(() => {
  const open = document.getElementById('pdfPanelWorkspaceOpen');
  let target, timer, closeTimer, selection, gallery;
  const sizeKey = 'brevessFigurePreviewSize';
  let previewSize, sidebarScreenLeft;
  const pinned = new Map();
  chrome.storage.local.get(sizeKey).then(values=>{if(previewSize===undefined)previewSize=values[sizeKey];}).catch(()=>{});
  chrome.storage.onChanged.addListener((changes,area)=>{if(area==='local' && sizeKey in changes)previewSize=changes[sizeKey].newValue;});
  function validSize(value) {
    return value && [value.width, value.height].every(n => Number.isInteger(n) && n > 0 && n <= 16384);
  }
  function dismiss(item, soft = false) {
    if (!item) return;
    void sendTabMessage(item.scope.tabId, {
      action: 'hideArticleFigurePreview',
      token: item.token,
      soft,
      expectedDocumentIdentity: item.scope.panelDocumentIdentity || '',
      pageUrl: item.scope.url
    }).catch(() => {});
  }
  function hide() {
    clearTimeout(timer);
    clearTimeout(closeTimer);
    if (!selection?.pinned) dismiss(selection);
    selection = null;
    target = null;
  }
  const view = document.getElementById('workspace-figures');
  const isWeb = (scope) => !scope.pdfMode && !scope.offlineMode && /^(?:https?|file):/.test(scope.url || '');
  function scopeValid(scope) {
    if (!isWeb(scope)) return isCurrentPanelContext(scope);
    const now = capturePanelContext();
    return now.tabId === scope.tabId && now.key === scope.key && now.browserDocumentId === scope.browserDocumentId && isCurrentPanelContext(now);
  }
  let scan, scanTimer;
  function stopScan() {
    clearTimeout(scanTimer);
    scan = null;
  }
  async function scanNext(state) {
    if (scan !== state || view.hidden || !scopeValid(state.scope)) return;
    try {
      if (!state.items) state.items = await request(state.scope, 'listWebPanelFigures');
      if (scan !== state || view.hidden) return;
      if (!state.items.length) {
        stopScan();
        return;
      }
      const item = state.items.shift();
      await request(state.scope, 'warmWebPanelFigure', { figureId: item.figureId, index: item.index });
    } catch (_) {
      /* Individual Figures can be retried in the gallery. */
    }
    if (scan === state && state.items?.length) scanTimer = setTimeout(() => scanNext(state), 400);
  }
  function sync() {
    const scope = capturePanelContext();
    const web = isWeb(scope) && isCurrentPanelContext(scope);
    for (const [token,item] of pinned) if (!scopeValid(item.scope)) {
      dismiss(item);
      pinned.delete(token);
    }
    open.hidden = !scope.pdfMode && !web;
    if (!web || view.hidden || (scan && !scopeValid(scan.scope))) stopScan();
    if (web && !view.hidden && !scan) {
      const state = (scan = { scope, items: null });
      scanTimer = setTimeout(() => scanNext(state), 350);
    }
    if (gallery && !scopeValid(gallery.scope)) gallery = null;
    if ((view.hidden && !selection?.pinned && !target?.closest('#figureQuickNav')) || (selection && !scopeValid(selection.scope))) hide();
  }
  const editionPreviews = new WeakMap();
  function locate(el) {
    const editionTag = el.closest?.('[data-edition-preview]');
    if (editionTag && editionPreviews.has(editionTag)) {
      return { badge: editionTag, figureId: editionTag.dataset.editionPreview, label: '' };
    }
    const badge = el.closest?.(
      '[data-figure-badge],.figure-quick-nav-marker,.workspace-panel-id,.workspace-panel-description,.figure-quick-nav-panel-button'
    );
    const row = badge?.closest('[data-figure-id]');
    if (!row) return null;
    return { badge, figureId: row.dataset.figureId, label: row.dataset.panelId || '' };
  }
  function replacement(info) {
    if (info.badge.isConnected) return info.badge;
    const id = CSS.escape(info.figureId);
    if (info.badge.hasAttribute('data-edition-preview'))
      return view.querySelector('[data-edition-preview="' + id + '"]');
    if (info.badge.hasAttribute('data-figure-badge'))
      return view.querySelector('[data-figure-badge="' + id + '"]');
    const kind = [
      'figure-quick-nav-marker',
      'figure-quick-nav-panel-button',
      'workspace-panel-id',
      'workspace-panel-description'
    ].find((cls) => info.badge.classList.contains(cls));
    const row =
      '[data-figure-id="' +
      id +
      '"]' +
      (info.label ? '[data-panel-id="' + CSS.escape(info.label) + '"]' : '');
    return (
      kind && document.querySelector(row + (kind === 'figure-quick-nav-panel-button' ? '' : ' ') + '.' + kind)
    );
  }
  async function request(scope, action, extra = {}) {
    if (!scopeValid(scope)) throw Error('当前文献已切换');
    const response = await sendTabMessage(scope.tabId, {
      action,
      ...extra,
      ...(isWeb(scope)
        ? { pageUrl: scope.url, expectedDocumentIdentity: scope.panelDocumentIdentity || '' }
        : {})
    });
    if (!scopeValid(scope)) throw Error('当前文献已切换');
    if (!response?.success) throw Error(response?.error?.message || '无法读取 Panel');
    if (isWeb(scope)) {
      if (
        !response.documentIdentity ||
        (scope.panelDocumentIdentity && response.documentIdentity !== scope.panelDocumentIdentity)
      )
        throw Error('当前网页已重新加载');
      scope.panelDocumentIdentity = response.documentIdentity;
    }
    return response.data;
  }
  globalThis.BrevessNotePanels = {
    registerEditionPreview(tag, identity, load) {
      tag.dataset.editionPreview = 'edition-' + identity;
      editionPreviews.set(tag,load);
    },
    editFigure: (scope,id) => editor(scope,id),
    list: scope => request(scope,'listNoteFigures'),
    labels: (scope,item) => request(scope,'listNotePanels',{figureId:item.figureId,index:item.index}),
    crop: (scope,item,label) => request(scope,scope.pdfMode ? 'readPdfPanelCrop' : 'readWebPanelCrop',
      {figureId:item.figureId,index:item.index,label,edge:1600})
  };
  async function show(info, existing) {
    const badge = replacement(info),
      scope = capturePanelContext();
    if (!badge || (view.hidden && !badge.closest('#figureQuickNav')) || !scopeValid(scope)) return;
    const rect = badge.getBoundingClientRect(),
      selected = existing || { scope, figureId: info.figureId, label: info.label, token: crypto.randomUUID() };
    const catalog = badge.dataset.catalogDocument;
    if (catalog) selected.scope.panelDocumentIdentity = catalog;
    target = badge;
    selection = selected;
    try {
      const size = previewSize;
      const loadEdition = editionPreviews.get(badge);
      const editionImage = loadEdition ? await loadEdition() : null;
      if (loadEdition && !editionImage) return;
      if (selection !== selected || !scopeValid(scope)) return;
      await request(selected.scope, 'showArticleFigurePreview', {
        size: validSize(size) ? size : null,
        ...(editionImage ? {editionImage} : {}),
        figureId: info.figureId,
        label: info.label,
        token: selected.token,
        ...(catalog ? { catalogSequence: Number(badge.dataset.catalogSequence) } : {}),
        sidebarPixelRatio: devicePixelRatio,
        sidebarWidth: innerWidth,
        sidebarScreenLeft,
        anchor: Math.max(0, Math.min(1, (rect.top + rect.height / 2) / innerHeight))
      });
      if (selection !== selected && !selected.pinned) dismiss(selected);
    } catch (e) {
      if (selection === selected) {
        hide();
        if (scopeValid(scope)) showStatus(e.message, 'error');
      }
    }
  }
  function enter(e) {
    const info = locate(e.target);
    if (!info || e.pointerType === 'touch') return;
    if (e.type === 'pointerover' && e.isTrusted) sidebarScreenLeft = e.screenX - e.clientX;
    clearTimeout(closeTimer);
    if (selection && scopeValid(selection.scope) && selection.figureId === info.figureId && selection.label === info.label) {
      target = info.badge;
      // A snapshot refresh may replace the hovered DOM node. Keep the same preview
      // and reader request, even if the new element receives another pointerover.
      if (selection.softDismissed) {
        selection.softDismissed = false;
        void show(info, selection);
      }
      return;
    }
    if (target === info.badge) return;
    const alreadyPinned = [...pinned.values()].find(item => item.pinned && item.figureId === info.figureId &&
      item.label === info.label && scopeValid(item.scope));
    if (alreadyPinned) { hide(); selection = alreadyPinned; target = info.badge; return; }
    if (scan?.items) {
      const index = scan.items.findIndex(item => item.figureId === info.figureId);
      if (index > 0) scan.items.unshift(scan.items.splice(index,1)[0]);
    }
    hide();
    target = info.badge;
    timer = setTimeout(() => show(info), 75);
  }
  function leave(e) {
    if (!target?.contains(e.target) || (e.relatedTarget instanceof Node && target.contains(e.relatedTarget)))
      return;
    clearTimeout(timer);
    target = null;
    const item = selection;
    if (item) closeTimer = setTimeout(() => {
      item.softDismissed = true;
      dismiss(item, true);
    }, 240);
  }
  for (const key of ['pointerover', 'focusin']) document.addEventListener(key, enter);
  for (const key of ['pointerout', 'focusout']) document.addEventListener(key, leave);
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') hide();
  });
  view.addEventListener('scroll', () => { if (!selection?.pinned) hide(); }, { passive: true });
  addEventListener('pagehide', () => {
    hide();
    for (const item of pinned.values()) dismiss(item);
    pinned.clear();
  });
  function attach(p) {
    const name = [p.name, p.label].filter(Boolean).join(' ');
    const extension = {'image/jpeg':'.jpg','image/webp':'.webp','image/png':'.png'}[p.mediaType] || '.png';
    const file = {
      attachmentId: p.attachmentId || crypto.randomUUID(),
      kind: 'image',
      name: name + extension,
      mediaType: p.mediaType,
      dataUrl: p.dataUrl
    };
    const wasAttached = articleChatAttachments.some(f => f.attachmentId === file.attachmentId);
    articleChatAttachments = SciLLM.normalizeArticleChatAttachments([
      ...articleChatAttachments.filter((f) => f.attachmentId !== file.attachmentId),
      file
    ]);
    renderArticleChatAttachmentChips();
    const input = document.getElementById('articleChatQuestion');
    const pages = p.pages?.length ? p.pages : p.page ? [p.page] : [];
    const lines = [
      name + (pages.length ? '（PDF 第 ' + pages.join('、') + ' 页）' : p.label ? '（网页原图裁片）' : '（网页整图）'),
      p.caption,
      p.ambiguous ? '此裁图的自动定位待核对。' : '',
      '我的问题：'
    ].filter(Boolean);
    if (!wasAttached) {
      input.value = [input.value.trim(), lines.join('\n')].filter(Boolean).join('\n\n');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    }
    if (activeWorkspaceView === 'chat') input.focus();
  }
  async function askWithImage(scope, figureId, label, index) {
    const button = document.getElementById('addArticleChatAttachment');
    if (button.getAttribute('aria-busy') === 'true') {
      showStatus('正在读取附件，请稍候。', 'info'); return;
    }
    switchWorkspaceView('chat');
    hide();
    document.getElementById('articleChatQuestion').focus();
    const sequence = ++articleChatAttachmentReadSequence;
    button.disabled = true;
    button.setAttribute('aria-busy', 'true');
    showStatus(label ? '正在添加 Panel 图片…' : '正在添加 Figure 整图…', 'info');
    try {
      const action = label ? (scope.pdfMode ? 'readPdfPanelCrop' : 'readWebPanelCrop') : 'readWholeFigureAttachment';
      const image = await request(scope, action, {figureId, label, index, edge:1400});
      if (!scopeValid(scope) || sequence !== articleChatAttachmentReadSequence) return;
      attach(image);
      showStatus('已添加图片，可继续输入问题。', 'success');
    } catch (error) {
      if (scopeValid(scope) && sequence === articleChatAttachmentReadSequence) showStatus(error.message, 'error');
    } finally {
      button.disabled = false;
      button.removeAttribute('aria-busy');
    }
  }
  async function editor(scope, figureId, label, index, redrawFigure = false) {
    const token = crypto.randomUUID();
    gallery = { scope, token };
    await request(scope, 'openArticleFigureGallery', { figureId, label, index, token, redrawFigure });
  }
  open.onclick = () => editor(capturePanelContext()).catch((e) => showStatus(e.message, 'error'));
  chrome.runtime.onMessage.addListener((m, sender) => {
    if (m?.type !== 'BREVESS_FIGURE_SURFACE_ACTION' || sender.id !== chrome.runtime.id) return;
    const item = [selection, gallery, pinned.get(m.token)].find(
      (x) => x && x.token === m.token && x.scope.tabId === sender.tab?.id
    );
    if (
      !item ||
      !scopeValid(item.scope) ||
      (item.scope.panelDocumentIdentity && m.documentIdentity !== item.scope.panelDocumentIdentity)
    )
      return;
    if (m.kind === 'pin-child' && m.figureId === item.figureId && typeof m.childToken === 'string' && m.label) {
      pinned.set(m.childToken,{scope:item.scope,figureId:item.figureId,label:m.label,token:m.childToken,pinned:true});
      return;
    }
    if (m.kind === 'closed') { pinned.delete(m.token); if (selection === item) selection = null; return; }
    if (item !== gallery && (m.kind === 'pin' || m.kind === 'unpin')) {
      item.pinned = m.kind === 'pin';
      if (item.pinned) pinned.set(m.token,item);
      else if (item === selection) pinned.delete(m.token);
      clearTimeout(closeTimer);
      return;
    }
    if (m.kind === 'resize' && item !== gallery && validSize(m.size)) {
      void chrome.storage.local.set({ [sizeKey]: { width: m.size.width, height: m.size.height } })
        .catch(() => showStatus('预览尺寸未保存', 'error'));
      return;
    }
    if (m.kind === 'pages' && item !== gallery && item.scope.pdfMode && !item.label && item.figureId === m.figureId) {
      const figure = currentWorkspaceSnapshot?.figures?.figures?.find(f => f.figureId === item.figureId);
      if (figure?.sourceKind !== 'pdf-page-caption') return;
      const trigger = target;
      hide();
      void openPdfFigureArtworkDialog(figure, trigger);
    }
    const reframe = m.kind === 'reframe' && item !== gallery && item.scope.pdfMode &&
      !item.label && item.figureId === m.figureId;
    if (m.kind === 'review' || reframe) {
      hide();
      void editor(item.scope, m.figureId, m.label, m.index, reframe).catch((e) => showStatus(e.message, 'error'));
    }
    if (m.kind === 'ask') void askWithImage(item.scope, m.figureId, m.label, m.index);
  });
  new MutationObserver(sync).observe(document.getElementById('workspace-figures'), {
    attributes: true,
    attributeFilter: ['hidden']
  });
  new MutationObserver(sync).observe(document.getElementById('sidePanelPaperTitle'), {
    childList: true,
    subtree: true,
    characterData: true
  });
  sync();
})();

// Keep the edge itself available to the scrollbar and the article view.
(() => {
  const nav = document.getElementById('figureQuickNav');
  const workspace = document.querySelector('.workspace-main');
  if (!nav || !workspace) return;
  const edgeWidth = 3;
  const margin = 8;
  let anchor = null;
  let renderedSnapshot = null;

  function close() {
    delete nav.dataset.edgeOpen;
    anchor = null;
  }

  function workspaceBounds() {
    const rect = workspace.getBoundingClientRect();
    return {top: Math.max(0, rect.top) + margin, bottom: Math.min(innerHeight, rect.bottom) - margin};
  }

  function place(y, bounds = workspaceBounds()) {
    const count = nav.querySelectorAll('.figure-quick-nav-marker').length;
    const available = Math.floor(bounds.bottom - bounds.top - 8);
    if (!count || available < 16 || nav.hidden || document.querySelector('dialog:modal')) return close();
    const columnWidth = parseFloat(nav.style.getPropertyValue('--figure-nav-width')) || 34;
    const maxColumns = Math.max(1, Math.floor((innerWidth - margin - 2) / columnWidth));
    const rowHeight = Math.max(16, Math.min(25, Math.floor(available / Math.ceil(count / maxColumns))));
    const maxRows = Math.max(1, Math.floor(available / rowHeight));
    const columns = Math.ceil(count / maxRows);
    const rows = Math.ceil(count / columns);
    const height = Math.min(available, rows * rowHeight) + 8;
    nav.style.setProperty('--edge-rows', rows);
    nav.style.setProperty('--edge-row-height', rowHeight + 'px');
    nav.style.maxHeight = (available + 8) + 'px';
    nav.style.top = Math.max(bounds.top, Math.min(bounds.bottom - height, y - height / 2)) + 'px';
    nav.dataset.edgeOpen = 'true';
    anchor = y;
  }

  function openAt(y, bounds = workspaceBounds()) {
    if (anchor === null) {
      const data = currentWorkspaceSnapshot?.figures;
      if (!data?.figures?.length) return close();
      if (renderedSnapshot !== currentWorkspaceSnapshot || nav.hidden || !nav.firstElementChild) {
        const draft = data.draft || currentWorkspaceSnapshot.figureWorkspaceDraft;
        renderFigureQuickNav(SciLLM.orderFigureWorkspaceItems(data.figures,
          draft?.supplementalPlacements, draft?.figureDisplayOrder));
        renderedSnapshot = currentWorkspaceSnapshot;
      }
    }
    place(y, bounds);
  }

  document.addEventListener('pointermove', event => {
    if (event.pointerType === 'touch' || event.buttons) return;
    if (anchor !== null && nav.contains(event.target)) return;
    if (event.clientX < innerWidth - edgeWidth ||
        event.target.closest?.('#sidePanelHeader, #sidePanelDocumentStatus, .workspace-bottom-nav, [role="menu"], dialog')) {
      if (anchor !== null) close();
      return;
    }
    const bounds = workspaceBounds();
    if (event.clientY >= bounds.top && event.clientY < bounds.bottom) openAt(event.clientY, bounds);
    else if (anchor !== null) close();
  }, { passive: true });
  document.addEventListener('pointerout', event => { if (!event.relatedTarget) close(); });
  nav.addEventListener('focusin', () => { if (anchor === null) openAt(innerHeight / 2); });
  nav.addEventListener('focusout', event => {
    if (!nav.contains(event.relatedTarget) && !nav.matches(':hover')) close();
  });
  nav.addEventListener('keydown', event => {
    if (event.key === 'Escape') { close(); event.target.blur(); }
    if (event.key === 'Enter' && event.target === nav) {
      openAt(innerHeight / 2);
      nav.querySelector('button')?.focus();
    }
  });
  new ResizeObserver(() => { if (anchor !== null) place(anchor); }).observe(workspace);
  new MutationObserver(() => {
    if (nav.hidden) close();
    else if (anchor !== null) place(anchor);
  }).observe(nav, { attributes: true, attributeFilter: ['hidden'], childList: true });
})();


;/* native/core/highlight-distribution.js */
(function attach(root, factory) {
  const api = factory(root.SciLLM || {});
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.SciLLM = Object.assign(root.SciLLM || {}, api);
})(typeof globalThis !== 'undefined' ? globalThis : this, function factory(shared) {
  const HIGHLIGHT_DISTRIBUTION_VERSION = '3';
  const HIGHLIGHT_SOURCES = ['manual', 'llm', 'regex', 'other'];

  function normalize(value) {
    return String(value || '').normalize('NFKC').replace(/\s+/gu, ' ').trim();
  }

  function flatten(nodes) {
    if (typeof shared.flattenStructureNodes === 'function') {
      return shared.flattenStructureNodes(nodes);
    }
    const result = [];
    (Array.isArray(nodes) ? nodes : []).forEach(node => {
      result.push(node);
      result.push(...flatten(node.children));
    });
    return result;
  }

  function normalizeSource(value) {
    const source = normalize(value).toLowerCase();
    if (source === 'manual') return 'manual';
    if (source === 'llm' || source === 'ai') return 'llm';
    if (source === 'regex' || source === 'rule') return 'regex';
    return 'other';
  }

  function buildHighlightDistribution(structure = {}, occurrences = []) {
    const nodes = flatten(structure.nodes);
    const paragraphs = Array.isArray(structure.paragraphs) ? structure.paragraphs : [];
    const paragraphSection = new Map(
      paragraphs.map(item => [normalize(item.paragraphId), normalize(item.sectionId)])
    );
    const categoryMap = new Map();
    const rowMap = new Map(nodes.map(node => [
      normalize(node.sectionId),
      {
        sectionId: normalize(node.sectionId),
        title: normalize(node.title) || '未命名章节',
        level: Math.max(1, Number(node.level) || 1),
        order: Number(node.order) || 0,
        cells: {},
        total: 0
      }
    ]));
    const unresolved = [];
    const sourceCounts = Object.fromEntries(HIGHLIGHT_SOURCES.map(source => [source, 0]));
    const seenAutomaticOccurrences = new Set();
    let deduplicatedHighlights = 0;

    (Array.isArray(occurrences) ? occurrences : []).forEach((item, index) => {
      const categoryId = normalize(item?.categoryId) || 'uncategorized';
      const sectionId = normalize(item?.sectionId) ||
        paragraphSection.get(normalize(item?.paragraphId)) || '';
      const occurrence = {
        ...item,
        highlightId: normalize(item?.highlightId) || `highlight-${index + 1}`,
        categoryId,
        categoryName: normalize(item?.categoryName) || categoryId,
        color: normalize(item?.color) || '#D9D6CE',
        sectionId,
        source: normalizeSource(item?.source),
        sourceStart: Number.isInteger(item?.sourceStart) ? item.sourceStart : null,
        sourceEnd: Number.isInteger(item?.sourceEnd) ? item.sourceEnd : null
      };
      const positionKey = occurrence.source !== 'manual' &&
        occurrence.paragraphId && Number.isInteger(occurrence.sourceStart)
        ? [
            occurrence.source,
            occurrence.categoryId,
            normalize(occurrence.paragraphId),
            occurrence.sourceStart,
            occurrence.sourceEnd
          ].join('\n')
        : '';
      if (positionKey && seenAutomaticOccurrences.has(positionKey)) {
        deduplicatedHighlights += 1;
        return;
      }
      if (positionKey) seenAutomaticOccurrences.add(positionKey);

      const category = categoryMap.get(categoryId) || {
        categoryId,
        name: normalize(item?.categoryName) || categoryId,
        color: normalize(item?.color) || '#D9D6CE',
        count: 0
      };
      category.count += 1;
      categoryMap.set(categoryId, category);
      occurrence.categoryName = category.name;
      occurrence.color = category.color;
      sourceCounts[occurrence.source] += 1;
      const row = rowMap.get(sectionId);
      if (!row) {
        unresolved.push(occurrence);
        return;
      }
      const cell = row.cells[categoryId] || { count: 0, items: [], sources: {} };
      cell.count += 1;
      cell.items.push(occurrence);
      const sourceCell = cell.sources[occurrence.source] || { count: 0, items: [] };
      sourceCell.count += 1;
      sourceCell.items.push(occurrence);
      cell.sources[occurrence.source] = sourceCell;
      row.cells[categoryId] = cell;
      row.total += 1;
    });

    const categories = [...categoryMap.values()];
    const rows = [...rowMap.values()]
      .filter(row => row.total > 0)
      .sort((first, second) => first.order - second.order);

    return {
      version: HIGHLIGHT_DISTRIBUTION_VERSION,
      categories,
      rows,
      unresolved,
      sourceCounts,
      totalHighlights: Object.values(sourceCounts).reduce((sum, count) => sum + count, 0),
      deduplicatedHighlights
    };
  }

  return {
    HIGHLIGHT_DISTRIBUTION_VERSION,
    HIGHLIGHT_SOURCES,
    buildHighlightDistribution
  };
});


;/* highlight-examples.js */
/* Public examples. Category definitions come from the shipping catalog. */
window.BVHighlightExamples = (api,d) => {
 const catalog=api.createUnifiedCategoryCatalog();
 const terms=d.highlightTerms||[['term_msa','序列比对','#4ECDC4','\\b(?:MSAs?|multi-sequence alignments)\\b'],['term_model','模型与评估','#FFB6C1','\\b(?:AlphaFold|CASP14|PDB)\\b'],['term_metric','精度指标','#87CEEB','\\b(?:GDT|lDDT-Cα|atomic accuracy)\\b']];
 terms.forEach(([categoryId,name,color,expression])=>catalog[categoryId]=api.toUnifiedCategory({categoryId,name,color,builtIn:false,enabledEngines:['regex','llm'],regex:{phrases:[],expressions:[expression],excludePhrases:[],caseSensitive:false,wholeWord:false},prompt:{definition:'标记原文中的'+name}}));
 const views={quick_story:{name:'快速主线',categoryIds:['known_background','method','result','comparison','limitation','significance_novelty']},paper_terms:{name:d.web?'网页术语（示例情境）':'论文术语（示例情境）',categoryIds:terms.map(x=>x[0])}};
 const slices=d.highlightSlices||[
  ['abstract','known_background',0,'Through an',.94,'说明结构知识与序列数量之间的背景差距。'],
  ['accuracy','significance_novelty',0,'We validated',.91,'作者声明的方法创新，需与后续验证结果分开阅读。'],
  ['accuracy','result','We validated',null,.95,'CASP14 验证结果；多数情况并不代表每一个目标。'],
  ['network','method',0,null,.9,'说明算法如何整合结构知识和多序列比对。'],
  ['interpretation','method',0,'Domains are',.89,'描述消融实验的两个测试集及样本量。'],
  ['interpretation','comparison','Domains are',null,.86,'不同测试集使用不同评分，比较时需区分指标。'],
  ['msa','limitation',0,'We observe',.95,'浅 MSA 下性能下降，是模型应用的边界。'],
  ['msa','result','We observe',null,.87,'超过约 100 条序列后的收益趋缓，是数据中观察到的结果。']
 ];
 const llm=slices.map(([p,categoryId,from,to,confidence,note],i)=>{
  const text=d.paragraphs.find(x=>x.id===p).text,start=typeof from==='number'?from:text.indexOf(from),end=to?text.indexOf(to):text.length;
  if(start<0||end<=start)throw Error('Invalid public highlight excerpt');
  const quote=text.slice(start,end).trimEnd();
  return{id:'llm-'+i,source:'llm',categoryId,confidence,note,segments:[{p,start,end:start+quote.length}],text:quote};
 });
 const labelSources=new Map([...Object.values(catalog),...Object.values(views)].map(item=>[item,item.name]));
 const localize=()=>{for(const [item,name] of labelSources)item.name=window.BV_I18N?.text(name)||name;};
 localize();document.addEventListener('brevess-demo-languagechange',localize);
 return{catalog,views,llm};
};


;/* native-highlights.js */
/* Wire the production highlight controls and renderer to public example data. */
window.BVSetupHighlights = ({d,demo,send}) => {
 const example=BVHighlightExamples(SciLLM,d),byId=id=>document.getElementById(id);
 let last={items:[],groups:[]};
 llmSettingsState.availableCategories=Object.entries(example.catalog).map(([categoryId,c])=>({...c,categoryId}));
 llmSettingsState.readingViews=structuredClone(example.views);llmSettingsState.effectiveMode='llm';
 llmSettingsState.settings.analysisMode='regex';readingViewId='paper_terms';analysisMode='regex';
 selectedCategories=new Set(example.views.paper_terms.categoryIds);llmSelectedCategories=new Set(example.views.quick_story.categoryIds);
 preparedDocumentState={documentHash:'a'.repeat(64),activeCategories:[],categorySources:[]};
 const config=()=>({engine:analysisMode,viewId:readingViewId,ids:[...getConfiguredViewSelection()],confidence:confidenceThreshold,mode:highlightMode});
 const render=()=>{matchCounts={};for(const a of last.items.filter(a=>a.source===analysisMode))matchCounts[a.categoryId]=(matchCounts[a.categoryId]||0)+1;
  confidenceDistributionState={key:confidenceDistributionContextKey(),status:'ready',data:last.llmRan?{groups:last.groups}:null};
  renderCategories();updateAnalysisModeUi();renderManualAnnotationSummary();
  byId('llmDiagnostics').textContent=last.llmRan?'语义结果与匹配分数为预置示例；此页面不调用模型。':'双击底部高亮图标，展示预置语义识别结果。';
 };
 const sync=()=>{for(const c of llmSettingsState.availableCategories)c.name=example.catalog[c.categoryId]?.name||c.name;for(const [id,view] of Object.entries(llmSettingsState.readingViews))view.name=example.views[id]?.name||view.name;render();send('highlight-engine',{engine:analysisMode});send('highlight-config',{config:config()});};
 const run=()=>send('highlight-run',{engine:analysisMode,config:config()});
 queueCategorySelectionMutation=async(id,enabled)=>{const view=llmSettingsState.readingViews[readingViewId];view.categoryIds=enabled?[...new Set([...view.categoryIds,id])]:view.categoryIds.filter(x=>x!==id);selectedCategories=new Set(view.categoryIds);llmSelectedCategories=new Set(view.categoryIds);sync();};
 saveSettings=async()=>{};
 refreshConfidenceDistribution=async()=>{confidenceDistributionState={key:confidenceDistributionContextKey(),status:'ready',data:last.llmRan?{groups:last.groups}:null};renderConfidenceDistribution();};
 openCategoryRuleEditor=id=>{send('toast',{message:'此处展示插件原生规则入口。完整规则编辑可在安装后的设置中使用；官网可切换情境、类别与匹配模式。'});return Promise.resolve();};
 byId('toggleAnalysisEngine').addEventListener('click',()=>{analysisMode=analysisMode==='regex'?'llm':'regex';readingViewId=analysisMode==='llm'?'quick_story':'paper_terms';sync();});
 byId('readingViewOptions').addEventListener('change',e=>{readingViewId=e.target.value;sync();});
 byId('confidenceThreshold').addEventListener('input',e=>{confidenceThreshold=Number(e.target.value);sync();});
 document.querySelectorAll('[name=highlightMode]').forEach(r=>r.addEventListener('change',e=>{highlightMode=e.target.value;if(last.regexRan)run();else sync();}));
 byId('moreCategories').addEventListener('click',()=>{const panel=byId('moreCategoriesPanel');panel.hidden=!panel.hidden;byId('moreCategories').setAttribute('aria-expanded',String(!panel.hidden));renderCategories();});
 byId('categorySearch').addEventListener('input',()=>renderCategories());
 byId('clearAutomaticHighlights').addEventListener('click',()=>send('highlight-clear',{target:'automatic'}));
 byId('clearManualAnnotations').addEventListener('click',()=>send('highlight-clear',{target:'manual'}));
 byId('applyHighlight').addEventListener('click',run);
 byId('editReadingScenarios').addEventListener('click',()=>{send('toast',{message:'示例已准备“快速主线”和“论文术语”两种情境。安装后可自由编辑情境与规则。'});});
 byId('highlightControls').open=true;
 document.addEventListener('brevess-demo-languagechange',sync);
 return{run,sync,complete(){byId('highlightControls').open=false;byId('workspace-highlights').scrollTop=0;},receive(state){last=state;demo.reading.annotations=state.items;manualAnnotationState.annotationCount=new Set(state.items.filter(a=>a.source==='manual').map(a=>a.id)).size;
  currentWorkspaceSnapshot.highlightDistribution=SciLLM.buildHighlightDistribution(currentWorkspaceSnapshot,state.items);
  render();renderHighlightDistributionSnapshot(currentWorkspaceSnapshot);
 },engine:()=>analysisMode};
};


;/* reading-tools-data.js */
/* Editorial examples tied to the public AlphaFold excerpts; no model requests. */
window.BV_READER_EXAMPLES = {
 title:'利用 AlphaFold 实现高精度蛋白质结构预测',
 headings:{abstract:'摘要',accuracy:'AlphaFold 的预测精度',network:'AlphaFold 网络',interpretation:'解读神经网络',msa:'MSA 深度与链间接触'},
 figures:['AlphaFold 能够生成高精度结构。','AlphaFold 对近期 PDB 结构的预测精度。','架构细节。','解读神经网络。','MSA 深度与链间接触的影响。'],
 abbreviations:[
  {abbreviation:'CASP14',fullName:'14th Critical Assessment of protein Structure Prediction',paragraphId:'accuracy',meaningZh:'第十四届蛋白质结构预测关键评估',definitionZh:'采用盲测目标比较蛋白质结构预测方法。本文以 CASP14 结果检验模型精度。'},
  {abbreviation:'MSA',fullName:'multiple sequence alignment',paragraphId:'msa',meaningZh:'多序列比对',definitionZh:'将同源序列按位置对齐，用序列变化模式提供结构约束线索。本文指出浅 MSA 下精度会下降。'},
  {abbreviation:'PDB',fullName:'Protein Data Bank',paragraphId:'interpretation',meaningZh:'蛋白质结构数据库',definitionZh:'保存实验解析的大分子三维结构；本文使用 PDB 结构构建独立测试集。'},
  {abbreviation:'GDT',fullName:'global distance test',paragraphId:'interpretation',meaningZh:'全局距离检验',definitionZh:'衡量预测结构与参考结构的整体相似程度。图 4a 对结构域使用 GDT 评分。'},
  {abbreviation:'lDDT-Cα',fullName:'local Distance Difference Test (Cα atoms)',paragraphId:'interpretation',meaningZh:'基于 Cα 原子的局部距离差异检验',definitionZh:'比较局部原子间距离的保持情况。图 4a 对蛋白质链使用此评分；不能将它与 GDT 直接视为同一量。'}
 ],
 semanticQueries:[
  {query:'比对序列不足时，预测还可靠吗？',aliases:/比对|序列不足|msa|序列深度|同源|alignment|shallow|homolog/i,score:s=>s.paragraphId==='msa'?(s.text.startsWith('The model')? .98 : .84):s.paragraphId==='network'? .76 : .12},
  {query:'模型通过哪些测试证明预测精度？',aliases:/测试|验证|精度|评估|盲测|准确|验证集|accuracy|assess|validat|benchmark|test/i,score:s=>s.paragraphId==='accuracy'?(s.text.startsWith('We validated')? .96 : .78):s.paragraphId==='interpretation'? .86 : .12},
  {query:'如何把生物学知识融入网络？',aliases:/生物|物理|知识|网络|算法|方法|架构|network|biolog|physical|architect|method/i,score:s=>s.paragraphId==='network'? .97 : s.paragraphId==='abstract'? .74 : .1}
 ]
};


;/* native-sidebar-tools.js */
/* Production outline and abbreviation controls; only the data boundary is adapted. */
window.BVSetupSidebarTools=({d,demo,send})=>{
 const examples=d.readerExamples||BV_READER_EXAMPLES,byId=id=>document.getElementById(id);
 const extracted=SciLLM.extractArticleAbbreviations(d.paragraphs.map(p=>({paragraphId:p.id,text:p.text})));
 let entries=examples.abbreviations.map(entry=>({...entry,meaningZh:'',definitionZh:'',sourceType:extracted.some(a=>a.abbreviation.toUpperCase()===entry.abbreviation.toUpperCase())?'automatic':'manual'})).sort((a,b)=>a.abbreviation.localeCompare(b.abbreviation));
 let memory=SciLLM.normalizeGlobalAbbreviationMemory({entries:[]});
 const snapshot=()=>({documentKey:panelTabDocumentKey({id:1,url:d.source}),documentHash:'a'.repeat(64),documentIdentity:'public-alphafold-demo',tabId:1,entries:structuredClone(entries),automaticCount:entries.filter(e=>e.sourceType==='automatic').length,manualCount:entries.filter(e=>e.sourceType==='manual').length,globalCount:0,translatedCount:entries.filter(e=>e.meaningZh).length,definedCount:entries.filter(e=>e.definitionZh).length});
 const handle=demo.handleMessage;
 demo.handleMessage=async m=>{
  if(m.action==='getArticleAbbreviations')return {success:true,abbreviations:snapshot()};
  if(m.action==='updateArticleAbbreviationTranslations'){
   for(const update of m.translations){const entry=entries.find(e=>abbreviationPairKey(e)===abbreviationPairKey(update));if(!entry)continue;for(const field of ['meaningZh','definitionZh'])if(update[field]!==undefined&&(!m.onlyEmpty||!entry[field]))entry[field]=update[field];}
   return {success:true,abbreviations:snapshot()};
  }
  if(m.action==='removeArticleAbbreviation'){entries=entries.filter(e=>e.abbreviation!==m.abbreviation);return {success:true};}
  if(m.type==='ABBREVIATION_MEMORY_GET')return {success:true,data:{memory}};
  if(m.type==='ABBREVIATION_MEMORY_MERGE'){const result=SciLLM.mergeGlobalAbbreviationMemory(memory,m.entries,{incrementSupport:m.incrementSupport});memory=result.memory;return {success:true,data:result};}
  return handle(m);
 };
 loadArticleAbbreviationSnapshot=async()=>currentArticleAbbreviationSnapshot=snapshot();
 enrichArticleAbbreviations=async({entry=null,fields=['meaningZh']}={})=>{
  const binding=abbreviationBinding(),targets=entry?[entry]:entries,updates=[];
  for(const target of targets){const example=examples.abbreviations.find(e=>abbreviationPairKey(e)===abbreviationPairKey(target));if(!example)continue;
   const update={abbreviation:target.abbreviation,fullName:target.fullName,origin:'prepared-example'};
   for(const field of fields)if(!target[field]&&!abbreviationDraft(target,field).value.trim())update[field]=example[field];
   updates.push(update);
  }
  const next=await persistArticleAbbreviationTranslations(updates,{binding,onlyEmpty:true});
  if(isCurrentAbbreviationBinding(binding,true))renderArticleAbbreviationTable(next);
  send('toast',{message:'已补齐空白项；保留手动填写内容。释义为预置示例，未调用在线模型。'});
 };
 setupAbbreviationDialogs();
 byId('showArticleAbbreviations').addEventListener('click',()=>{void showArticleAbbreviationTable();send('toast',{message:entries.length+' 项缩略词示例；可编辑或补齐空白释义。'});});
 byId('translateArticleAbbreviations').addEventListener('click',()=>void enrichArticleAbbreviations());
 byId('importArticleAbbreviationsToGlobal').addEventListener('click',()=>void importCurrentArticleAbbreviationsToGlobal());
 byId('translateNavigationTitles').disabled=false;
 byId('translateNavigationTitles').title='翻译大纲标题';
 byId('translateNavigationTitles').addEventListener('click',()=>{
  for(const p of d.paragraphs)if(examples.headings[p.id])outlineTitleTranslations.set(outlineExpansionKey('html',p.id),['html',p.id,p.heading,examples.headings[p.id],'public-prepared-translation']);
  renderArticleNavigationTree(currentWorkspaceSnapshot);
  byId('translateNavigationTitles').disabled=false;
  send('toast',{message:Object.keys(examples.headings).length?'大纲已显示中英对照，可点击标题定位原文。译文为预置示例。':'此完整网页暂未准备大纲译文；安装插件后可翻译当前网页标题。'});
 });
 return {add(entry){
  const existing=entries.find(e=>abbreviationPairKey(e)===abbreviationPairKey(entry));
  if(!existing)entries.push({...entry,paragraphId:entry.paragraphId||entry.blockId||'msa',sourceType:'manual'});
  entries.sort((a,b)=>a.abbreviation.localeCompare(b.abbreviation));
  currentArticleAbbreviationSnapshot=snapshot();
  if(byId('articleAbbreviationDialog').open)renderArticleAbbreviationTable(currentArticleAbbreviationSnapshot);
 }};
};


;/* native-sidebar.js */
/* Bind prepared data to production renderers. No HTML/CSS imitation of the sidebar. */
(() => {
 const start=()=>{
  try {
   const d=window.BV_DEMO_DATA, demo=window.__websiteDemo;
   let busy=false, mode='navigation';
   const en=()=>document.documentElement.lang==='en',pick=values=>values[en()&&values[1]?1:0],t=value=>BV_I18N.text(value);
   figurePanelHeaderFieldsState={purpose:true,evidenceType:false,experimentalMethods:false,statisticalMethods:false,comparison:false,directObservation:false};
   const send=(type,data)=>demo.send(type,data), byId=id=>document.getElementById(id);
   pollSidebarRuntimeTasks=async()=>{};
   refreshArticleWorkspace=async()=>currentWorkspaceSnapshot;
   // The website has no extension receiver handshake. Keep the native controls,
   // and route their content-script commands to this isolated in-memory adapter.
   sendTabMessage=async(tabId,message)=>chrome.tabs.sendMessage(tabId,message);
   llmSettingsState=demo.profile;
   activePanelTabContext={...activePanelTabContext,tabId:1,url:d.source,title:d.title,activated:true,key:d.source};
   demo.draft=SciLLM.createFigureWorkspaceDraft(demo.figures());
   demo.snapshot=()=>currentWorkspaceSnapshot;
   currentWorkspaceSnapshot={...demo.structure(),publisher:d.publisher||'springer-nature',figures:{figures:demo.figures(),inventoryReady:true,workspaceLifecycle:1,draft:demo.draft},chat:{turns:[]}};
   if(d.web)for(const node of d.outline||[])outlineExpansionState.set(outlineExpansionKey('html',node.sectionId),true);
   manualAnnotationState={documentId:d.documentId||'alphafold-example',annotationCount:0,unresolvedCount:0};
   focusWorkspaceSource=async target=>{target.kind==='highlight'?send('annotation',{id:target.highlightId}):send('jump',{id:target.evidence?.paragraphId||target.sectionId||target.paragraphId||'abstract'});return true;};
   handleFigureWorkspaceJump=async figure=>send('jump',{id:'figure-'+String(figure.figureId).replace(/\D/g,'')});
   async function generate(module=mode, specific){
     if(busy)return;busy=true;send('generation',{module});
     const button=document.querySelector(`[data-workspace-target="${module==='note'?'notes':module}"]`);
     button?.setAttribute('aria-busy','true');
     try {
       // The brief transition only reveals prepared output, not model latency.
       await new Promise(r=>setTimeout(r,350));
       if(module==='figures'){
         const ids=specific?[Number(specific.replace(/\D/g,''))]:figureSelectedIds.size?[...figureSelectedIds].map(id=>Number(id.replace(/\D/g,''))):d.figures.map(f=>f.id);
         demo.reading.figures=[...new Set([...demo.reading.figures,...ids])];
         demo.draft=SciLLM.createFigureWorkspaceDraft(demo.figures(),demo.draft);demo.reading.draft=structuredClone(demo.draft);
         currentWorkspaceSnapshot.figures={figures:demo.figures(),inventoryReady:true,workspaceLifecycle:1,draft:demo.draft};
         figureWorkspaceViewState.clear?.();
         figureExpansionState.set('Fig'+ids[0],true);
         renderFigureWorkspaceSnapshot(currentWorkspaceSnapshot,{coordinated:true});
       } else if(module==='navigation') {
         currentWorkspaceSnapshot.paragraphSummaries=d.paragraphs.map(p=>({paragraphId:p.id,summary:pick(p.summary)}));
         d.paragraphs.forEach(p=>outlineExpansionState.set(outlineExpansionKey('html',p.id),true));
         renderArticleNavigationTree(currentWorkspaceSnapshot);
         document.querySelectorAll('#articleNavigationTree details.workspace-tree-node').forEach(n=>{n.open=true;});
       } else if(module==='highlights') {highlights.run();}
       else if(module==='notes'||module==='note'){
         const fields=d.notes||{research_background:'蛋白质序列数量远多于已解析结构，结构预测可以帮助缩小这一差距。',scientific_questions:'如何在没有已知相似结构时，从氨基酸序列预测可靠的三维结构？',experimental_design:'CASP14 盲测；训练时间之后的 PDB 测试集；组件消融；MSA 深度分析。',important_methods:'MSA 与残基对表示；Evoformer；Invariant Point Attention；recycling。',main_findings:'在多数 CASP14 目标上取得很高精度。低 MSA 深度仍是重要的适用边界（Fig 5a）。',innovations:'将共进化信息与几何推理整合到端到端网络。',limitations:'高局部置信度不等于已验证生物学功能；浅 MSA 和链间接触仍需谨慎。',open_questions:'哪些低置信区域值得优先实验验证？',transferable_ideas:'先用结构与置信度提出可检验的问题，再结合实验对照验证。'};
         literatureNoteDocumentState={schemaVersion:3,templateId:'basic_research',valuesByTemplate:{basic_research:{...Object.fromEntries(Object.entries(fields).map(([k,v])=>[k,t(v)])),...demo.reading.notes}},fieldStatusByTemplate:{basic_research:Object.fromEntries(Object.keys(fields).map(k=>[k,'supported']))},fieldEvidenceByTemplate:{},fieldUpdatedAtByTemplate:{},updatedAt:Date.now()};
         demo.reading.notes=literatureNoteDocumentState.valuesByTemplate.basic_research;renderLiteratureNoteDrawer();
       } else if(module==='chat') await answer(pick(d.questions[0].q));
       send('generated',{module,reading:demo.reading});
     }finally{busy=false;button?.setAttribute('aria-busy','false');}
   }
   function switchMode(view){mode=view;switchWorkspaceView(view,{persist:false,loadNotes:false});if(view==='notes')renderLiteratureNoteDrawer();if(view==='chat')renderArticleChatSnapshot(currentWorkspaceSnapshot);send('module',{module:view});}
   runSingleFigureAnalysis=async id=>generate('figures',id);
   performSidebarModuleBatch=async module=>generate(module);
   generateSelectedLiteratureNoteFields=async()=>generate('notes');
   runSingleFigurePanelAnalysis=async id=>generate('figures',id);
   persistLiteratureNote=async()=>{};
   async function answer(question){
     const q=d.questions.find(x=>x.q.includes(question)||x.match?.test(question))||(d.web?null:(/msa|比对|序列/i.test(question)?d.questions[0]:/evoformer|recycl|结构模块|架构|流程/i.test(question)?d.questions[1]:/局限|验证|置信|可靠|不足/i.test(question)?d.questions[2]:null));
     const turn={turnId:'example-'+Date.now(),question,status:'completed',answer:q?`${pick(q.answer)}\n\n${pick(q.details)}\n\n${d.web?'**'+t('依据当前网页内容整理。')+'**':'**'+t('回到原图核对：')+'** '+q.refs.map(i=>`Fig ${i}`).join(' · ')}\n\n*${t('预置示例，未调用在线模型。')}*`:(en()?'Try a prepared example: ':'这是官网预置体验。试问：')+d.questions.map(x=>pick(x.q)).join(en()?'; ':'；')+(en()?'. Install BREVESS to ask your configured model any question.':'。安装插件后可向已配置的模型自由提问。'),createdAt:Date.now(),profileName:t('预置 AI 示例')};
     if(q){
       const evidenceIds=q.evidenceIds||(q===d.questions[0]?['msa']:[]);
       if(evidenceIds.length)turn.answer=turn.answer.replace(pick(q.details),pick(q.details)+' '+evidenceIds.map((_,i)=>'[['+(i+1)+']]').join(' '));
       const evidence=evidenceIds.map((id,index)=>{const p=d.paragraphs.find(p=>p.id===id);return {marker:String(index+1),paragraphId:id,sectionTitle:p.heading,quote:p.text,documentRevision:1};});
       if(!d.web&&q===d.questions[1])turn.answer+=en()?'\n\n| Component | Role |\n| --- | --- |\n| Evoformer | Exchanges information between MSA and pair representations |\n| Structure module | Converts representations into 3D coordinates |\n| Recycling | Feeds predictions back into the network for refinement |':'\n\n| 组件 | 作用 |\n| --- | --- |\n| Evoformer | 让 MSA 与残基对表示交换信息 |\n| 结构模块 | 将表示转成三维坐标 |\n| Recycling | 把预测反馈给网络继续精炼 |';
       turn.answerBlocks=[{blockId:turn.turnId+'-answer',markdown:turn.answer,evidence}];
     }
     currentWorkspaceSnapshot.chat.turns.push(turn);demo.reading.chat=currentWorkspaceSnapshot.chat.turns;
     renderArticleChatSnapshot(currentWorkspaceSnapshot);byId('articleChatQuestion').value='';
     byId('articleChatMessages').scrollTop=byId('articleChatMessages').scrollHeight;
     send('generated',{module:'chat',reading:demo.reading});
   }
   submitArticleChat=async event=>{event?.preventDefault();const q=byId('articleChatQuestion').value.trim();if(q)await answer(q);};
   setupSidebarBatchActions();
   setupSidePanelNotificationCenter();setupSidePanelMoreTools();setupSidebarFocusMode();
   const highlights=BVSetupHighlights({d,demo,send});
   byId('sidePanelPaperTitle').textContent=d.title;
   byId('articleNavigationStatus').textContent=d.web?d.publisher+' · 完整正文':'springer-nature · 5 个标题 · 论文节选';
   byId('sidePanelDocumentLabel').textContent=d.publisher||'Nature';
   const filter=byId('sidePanelDocumentStatusText');
   filter.disabled=!!d.web;
   if(!d.web){
     filter.title=filter.ariaLabel=en()?'Try web filters':'体验网页滤镜';
     filter.addEventListener('click',()=>send('open-filter'));
   }
   renderArticleNavigationTree(currentWorkspaceSnapshot);renderFigureWorkspaceSnapshot(currentWorkspaceSnapshot,{coordinated:true});renderHighlightDistributionSnapshot(currentWorkspaceSnapshot);renderManualAnnotationSummary();renderLiteratureNoteDrawer();
   highlights.sync();
   const readerTools=BVSetupSidebarTools({d,demo,send});
   setupOutlineLevelControl();setupFigurePanelHeaderFieldsMenu();setupFigureKeyboardNavigation();
   byId('collapseAllFigureLevels').addEventListener('click',()=>setAllFigureLevelsExpanded(false));
   byId('toggleLiteratureNoteMarkdown').addEventListener('click',()=>setLiteratureNotePreview(!literatureNotePreviewing,{userInitiated:true}));
   byId('copyLiteratureNote').addEventListener('click',()=>void copyLiteratureNote());
   byId('exportLiteratureNoteMarkdown').addEventListener('click',()=>exportLiteratureNoteMarkdown());
   byId('articleChatMessages').addEventListener('click',async e=>{
     const button=e.target.closest('[data-article-chat-action]');if(!button)return;
     const turns=currentWorkspaceSnapshot.chat.turns,turn=turns.find(t=>t.turnId===button.dataset.turnId);if(!turn)return;
     const action=button.dataset.articleChatAction;
     if(action==='copy-answer'){try{await navigator.clipboard.writeText(turn.answer);send('toast',{message:'已复制回答'});}catch{send('toast',{message:'浏览器未允许复制，可选中回答手动复制。'});}return;}
     if(action==='delete-answer'){turn.answer='';turn.answerBlocks=[];}
     else {currentWorkspaceSnapshot.chat.turns=turns.filter(t=>t!==turn);if(action==='regenerate')await answer(turn.question);}
     demo.reading.chat=currentWorkspaceSnapshot.chat.turns;renderArticleChatSnapshot(currentWorkspaceSnapshot);
   });
   byId('literatureNoteTemplateSelect').addEventListener('change',()=>{
     literatureNoteDocumentState ||= {schemaVersion:3,valuesByTemplate:{},fieldStatusByTemplate:{},fieldEvidenceByTemplate:{},fieldUpdatedAtByTemplate:{}};
     literatureNoteDocumentState.templateId=byId('literatureNoteTemplateSelect').value;
     renderLiteratureNoteDrawer();
   });
   byId('clearArticleChat').addEventListener('click',()=>{currentWorkspaceSnapshot.chat.turns=[];demo.reading.chat=[];renderArticleChatSnapshot(currentWorkspaceSnapshot);});
   byId('refreshFigureInventory').addEventListener('click',()=>renderFigureWorkspaceSnapshot(currentWorkspaceSnapshot,{coordinated:true}));
   document.querySelectorAll('[data-workspace-target]').forEach(b=>{
     b.addEventListener('click',()=>switchMode(b.dataset.workspaceTarget));
     if(['notes','chat'].includes(b.dataset.workspaceTarget))b.addEventListener('dblclick',()=>generate(b.dataset.workspaceTarget));
   });
   document.addEventListener('submit',e=>{if(e.target.id==='articleChatForm'&&!window.BrevessUnifiedComposer?.isEditing()){e.preventDefault();e.stopImmediatePropagation();void submitArticleChat(e);}},true);
   byId('articleChatQuestion').addEventListener('keydown',e=>{if(e.key==='Enter'&&!e.shiftKey&&!window.BrevessUnifiedComposer?.isEditing()){e.preventDefault();void submitArticleChat(e);}});
   byId('saveCurrentArticleWorkspace').addEventListener('click',()=>send('save',{reading:demo.reading}));
   byId('refreshArticleNavigation').addEventListener('click',()=>{renderArticleNavigationTree(currentWorkspaceSnapshot);send('toast',{message:'大纲已刷新'});});
   document.querySelector('[aria-label="打开识别规则与模型设置"]')?.addEventListener('click',()=>send('install'));
   document.addEventListener('click',e=>{const a=e.target.closest('a');if(a?.hash.startsWith('#figure-')){e.preventDefault();send('jump',{id:a.hash.slice(1)});}});
   byId('literatureNoteForm').addEventListener('input',()=>{
     for(const field of document.querySelectorAll('[data-literature-note-field]'))demo.reading.notes[field.dataset.literatureNoteField]=field.value;
     if(literatureNoteDocumentState)literatureNoteDocumentState.valuesByTemplate[literatureNoteDocumentState.templateId]={...demo.reading.notes};
   });
   // Keep generated content, user edits and highlights on this page only.
   addEventListener('message',e=>{if(e.source!==parent||e.origin!==location.origin||e.data?.source!=='brevess-website')return;
     const m=e.data;if(m.type==='module')switchMode(m.module);if(m.type==='generate')generate(m.module||mode);if(m.type==='ask'){switchMode('chat');void answer(m.question);}
     if(m.type==='language')SciLLM.setInterfaceLanguage(m.language,document);
     if(m.type==='highlight-complete')highlights.complete();
     if(m.type==='annotations')highlights.receive(m);
     if(m.type==='abbreviation-add')readerTools.add(m.entry);
     if(m.type==='image-note'){
       demo.draft=SciLLM.applyFigureWorkspaceMutation(demo.draft,{type:'set_figure_field',figureId:m.figureId,field:'note',value:m.value,expectedRevision:demo.draft.revision});
       demo.reading.draft=structuredClone(demo.draft);currentWorkspaceSnapshot.figures.draft=demo.draft;
       renderFigureWorkspaceSnapshot(currentWorkspaceSnapshot,{coordinated:true});
     }
     if(m.type==='image-viewer'){
       const previous=figureOriginalViewerState.captionVisible;figureOriginalViewerState={...figureOriginalViewerState,...m.state};
       if(m.state.open&&m.state.captionVisible){switchMode('figures');showFigureCaptionSidebar(m.state.figureId);}
       else if(previous)hideFigureCaptionSidebar(m.state.figureId);
     }
   });
   // Feature links reveal prepared examples through the same native renderers.
   // Reopening an example keeps annotations, generated results and note edits.
   let featureRequest=0;
   demo.openFeature=async feature=>{
     const view={outline:'navigation',evidence:'chat',search:'navigation',highlights:'highlights',figures:'figures',chat:'chat',notes:'notes',translate:'navigation'}[feature];
     if(!view)return;
     const request=++featureRequest;
     while(busy){await new Promise(resolve=>setTimeout(resolve,40));if(request!==featureRequest)return;}
     switchMode(view);
     if(feature==='outline'&&!currentWorkspaceSnapshot.paragraphSummaries?.length)await generate('navigation');
     if(feature==='figures'){
       if(!demo.reading.figures.length)await generate('figures','Fig1');
       else{figureExpansionState.set('Fig'+demo.reading.figures[0],true);renderFigureWorkspaceSnapshot(currentWorkspaceSnapshot,{coordinated:true});}
     }
     if(feature==='notes'&&!Object.keys(demo.reading.notes).length)await generate('notes');
     if(feature==='chat'&&!currentWorkspaceSnapshot.chat.turns.length)await answer(pick(d.questions[0].q));
     if(feature==='evidence'){
       let turn=currentWorkspaceSnapshot.chat.turns.find(turn=>turn.answerBlocks?.some(block=>block.evidence?.some(source=>source.paragraphId==='msa')));
       if(!turn){await answer(pick(d.questions[0].q));turn=currentWorkspaceSnapshot.chat.turns.at(-1);}
       else renderArticleChatSnapshot(currentWorkspaceSnapshot);
       const log=byId('articleChatMessages'),citation=log.querySelector('[data-turn-id="'+turn.turnId+'"] .article-chat-inline-citation[data-paragraph-id="msa"]');
       if(citation)log.scrollTop+=citation.getBoundingClientRect().top-log.getBoundingClientRect().top-log.clientHeight/2;
     }
     if(request===featureRequest)document.querySelector('[data-workspace-target="'+view+'"]')?.focus({preventScroll:true});
     return view;
   };
   switchMode('navigation');demo.ready=true;BV_I18N.activate();demo.generate=generate;demo.send('ready',{surface:'sidebar'});
  }catch(e){__websiteDemo.errors.push(e.stack);console.error(e);}
 };
 if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',start);else start();
})();

