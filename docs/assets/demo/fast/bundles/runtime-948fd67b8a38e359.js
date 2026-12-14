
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


;/* native/workbench/library-reference-export.js */
(function attach(root, factory) {
  const common = typeof module === 'object' && module.exports;
  const api = factory(common ? require('../core/export-bundle.js') : root.SciLLM);
  if (common) module.exports = api;
  root.BrevessReferenceExport = api;
})(globalThis, function (bundle) {
  'use strict';

  // EndNote XML attachment paths are literal filenames, relative to the XML's PDF folder.
  const escape = value => String(value ?? '').replace(/[^\u0009\u000a\u000d\u0020-\ud7ff\ue000-\ufffd\u{10000}-\u{10ffff}]/gu, '')
    .replace(/[&<>"']/g, c => ({'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&apos;'}[c]));
  const tag = (name, value) => value ? '<' + name + '>' + escape(value) + '</' + name + '>' : '';
  const group = (name, content) => content ? '<' + name + '>' + content + '</' + name + '>' : '';

  function authors(row) {
    const value = (row.authors || '').trim();
    const names = row.sourceRecords?.find(s => s.authorNames?.length && s.authorNames.join(', ') === value)?.authorNames;
    if (names) return names;
    if (/[;；、\n]/.test(value)) return value.split(/[;；、\n]/).map(s => s.trim()).filter(Boolean);
    const parts = value.split(/,\s*/);
    return parts.length > 1 && parts.every(p => /\s/.test(p.trim())) ? parts : [value].filter(Boolean);
  }
  function recordXml(row, number, links) {
    const web = row.contentType !== 'literature' && !row.doi && !row.journal;
    const tags = new Set([...(row.legacyTags || []), ...(row.tagGroups || []).flatMap(g => g.tags.map(t => t.name))]);
    const urls = group('web-urls', tag('url', /^https?:\/\//i.test(row.url) ? row.url : '')) +
      ['pdf-urls','text-urls','image-urls'].map(type => group(type, links.filter(link => link.type === type)
        .map(link => tag('url', 'internal-pdf://' + link.path)).join(''))).join('');
    const date = row.publicationDate || '', year = date.match(/\b\d{4}\b/)?.[0] || row.year;
    return '<record>' + tag('rec-number', number) + (web ? '<ref-type name="Web Page">16</ref-type>' : '<ref-type name="Journal Article">17</ref-type>') +
      group('contributors', group('authors', authors(row).map(a => tag('author', a)).join(''))) +
      group('titles', tag('title', row.title) + tag('secondary-title', row.journal)) +
      group('periodical', tag('full-title', row.journal)) + group('dates', tag('year', year) +
      (date !== year ? group('pub-dates', tag('date', date)) : '')) + tag('electronic-resource-num', row.doi) +
      tag('accession-num', row.pmid) + (row.pmid ? tag('remote-database-name', 'PubMed') : '') +
      tag('abstract', row.abstract) + group('keywords', [...tags].map(t => tag('keyword', t)).join('')) +
      group('urls', urls) + '</record>';
  }

  async function build(rows, {includeFiles = false, loadAttachment, loadSnapshot, loadPdf, onProgress, signal} = {}) {
    const records = [], files = [], missing = [];
    for (const [index, row] of rows.entries()) {
      signal?.throwIfAborted();
      onProgress?.(index + 1, rows.length);
      const links = [], seen = new Set();
      async function add(key, name, kind, read) {
        if (seen.has(key)) return;
        signal?.throwIfAborted();
        try {
          const result = await read();
          const blob = result?.blob || result;
          if (!(blob instanceof Blob)) throw Error('本机没有可读取的附件');
          const safeName = bundle.sanitizeExportFilename(bundle.sanitizeExportFilename(result?.name || name, 'attachment'), 'attachment');
          const path = (index + 1) + '/' + (links.length + 1) + '/' + (/^(con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/i.test(safeName) ? '_' : '') + safeName;
          links.push({type: kind === 'pdf' ? 'pdf-urls' : kind === 'html' ? 'text-urls' : 'image-urls', path});
          files.push({path:'PDF/' + path, data:blob});
          seen.add(key);
        } catch (error) {
          missing.push({number:index + 1, title:row.title, name, reason:error.message});
        }
      }
      if (includeFiles) {
        for (const item of row.attachments || []) {
          await add(item.assetId || item.id, item.name, item.kind, () => loadAttachment(item));
          if (item.locator?.type === 'workspace-asset' && seen.has(item.assetId)) {
            seen.add(item.locator.workspaceId + '/' + item.locator.relativePath);
          }
        }
        for (const source of row.sourceDocuments || []) {
          if (source.inventoryOnly) continue;
          if (source.hasOfflineSnapshot || source.hasSavedWebContent) {
            const path = source.hasOfflineSnapshot ? 'article/offline-snapshot.html' : 'reading/web-page.json';
            await add(source.workspaceId + '/' + path, '网页快照.html', 'html', () => loadSnapshot(source, path));
          }
          if (source.sourceKind === 'pdf') {
            await add('sha256:' + (source.documentHash || source.workspaceId), source.fileName || '原文.pdf', 'pdf', () => loadPdf(source));
          }
        }
      }
      records.push(recordXml(row, index + 1, links));
    }
    signal?.throwIfAborted();
    const xml = '<?xml version="1.0" encoding="UTF-8"?>\n<xml><records>\n' + records.join('\n') + '\n</records></xml>\n';
    const fileCount = files.length;
    if (!includeFiles) return {blob:new Blob([xml], {type:'application/xml;charset=utf-8'}), fileCount, missing};
    files.push({path:'references.xml', data:xml});
    if (missing.length) files.push({path:'附件清单.txt', data:'以下附件无法读取，条目信息已导出。\n' +
      missing.map(item => [item.number, item.title, item.name, item.reason].join('\t')).join('\n')});
    return {blob:await bundle.createZipBlob(files,{zip64:true, signal}), fileCount, missing};
  }
  return {build};
});


;/* native/workbench/library-catalog-reader.js */
(function(root,factory){const common=typeof module==='object'&&module.exports;const api=factory(common?require('../core/library-catalog-model.js'):root.BrevessLibraryCatalog,common?require('./global-library.js'):root.BrevessWorkbenchLibrary);if(common)module.exports=api;Object.assign(root.BrevessWorkbenchLibrary||={},api);})(globalThis,function(catalogModel,legacy){
  'use strict';
  const fail=code=>Object.assign(new Error(code),{code});
  const key=(prefix,value)=>value?prefix+encodeURIComponent(String(value)):'';
  const localId=paper=>key('local:',paper.paperId||paper.id||paper.workspaceId);
  const textScopes=new Set(['notes','fulltext','abstract','method','caption']);
  const tagKey=value=>value.normalize('NFKC').trim().toLowerCase();
  async function resolveTagFilters(result,options,allMatches,refineRows) {
    const selected=(options.tagFilters||[]).map(tagKey), choices=new Map(), matched=[];
    for(const row of result.items){
      const names=new Map([...row.legacyTags,...row.tagGroups.flatMap(group=>group.tags.map(tag=>tag.name))].map(name=>[tagKey(name),name]));
      const matches=selected.every(key=>names.has(key));
      if(matches)matched.push(row);
      for(const [key,name] of names){
        if(!choices.has(key))choices.set(key,{key,name,count:0});
        if(matches)choices.get(key).count++;
      }
    }
    // Refine the entire candidate set before slicing a page or exporting all hits.
    const visible = refineRows ? await refineRows(matched,decorateRow,allMatches) : matched;
    const pageCount=Math.max(1,Math.ceil(visible.length/result.pageSize));
    const page=Math.min(result.page,pageCount),start=(page-1)*result.pageSize;
    return {...result,items:allMatches?visible:visible.slice(start,start+result.pageSize),page,pageCount,matchedCount:visible.length,
      tagOptions:[...choices.values()].filter(t=>t.count||selected.includes(t.key)).sort((a,b)=>a.name.localeCompare(b.name))};
  }
  function queueSources(projects,state) {
    const sources=[], historical=new Map();
    const wanted=new Set(projects.flatMap(row=>row.readingQueue.filter(q=>q&&!q.addedAt).map(q=>q.radarId)));
    for(const radar of state?.radars||[]){
      if(!wanted.has(radar.id))continue;
      for(const rev of radar.revisions||[])for(const paper of rev.articles||[])
        historical.set(JSON.stringify([radar.id,paper.source||radar.source,paper.id]),paper);
    }
    for(const row of projects)for(const q of row.readingQueue){
      if(!q?.source||!q.paperId)continue;
      const original=historical.get(JSON.stringify([q.radarId,q.source,q.paperId]));
      const fields=legacy.radarBibliography(original||{...q,id:q.paperId},q.source);
      sources.push({...fields,title:fields.title||q.title,url:fields.url||q.url,
        sourceId:key('reading-queue:',q.source+':'+q.paperId),sourceKind:'reading-queue',
        queueProjectId:row.deleted?null:row.id,addedAt:q.addedAt||null});
    }
    return sources;
  }
  const authorNames=value=>Array.isArray(value)?value.map(author=>typeof author==='string'?author:author?.literal||author?.name||author?.fullName||author?.displayName||author?.collectiveName||'').filter(Boolean):[];
  function sourceRecord(paper,kind){
    const inventoryOnly=kind==='import',sourceId=kind==='local'?localId(paper):kind==='radar'?key('radar:',paper.radarId+':'+paper.id):key('import:',paper.stableId||paper.id);
    const addedAt=Object.hasOwn(paper,'addedAt')?paper.addedAt:kind==='local'&&typeof paper.createdAt==='string'&&Number.isFinite(Date.parse(paper.createdAt))?new Date(paper.createdAt).toISOString():null;
    return {...paper,sourceId,sourceKind:kind,inventoryOnly,authorNames:authorNames(paper.authors),authors:Array.isArray(paper.authors)?authorNames(paper.authors).join(', '):String(paper.authors||''),addedAt,
      sourceDocuments:(paper.sourceDocuments||[]).map(source=>({...source,...(inventoryOnly?{inventoryOnly:true}:{})}))};
  }
  function decorateRow(row){
    const sources={local:row.sourceRecords.some(source=>source.sourceKind==='local'&&!source.inventoryOnly),radar:row.sourceRecords.some(source=>source.sourceKind==='radar')};
    const localDocuments=row.sourceRecords.filter(source=>source.sourceKind==='local'&&!source.inventoryOnly).flatMap(source=>source.sourceDocuments||[]).filter(source=>!source.inventoryOnly);
    const localAttachments=(row.attachments||[]).filter(attachment=>!attachment.removedAt&&attachment.availability==='available'&&attachment.locator?.type!=='external');
    const hasLocalAttachment=localAttachments.length>0;
    let status=sources.local&&localDocuments.some(source=>source.hasOfflineSnapshot===true)?legacy.localStatus({sourceDocuments:localDocuments}):'missing';
    if(status==='missing'&&hasLocalAttachment)status=localAttachments.some(attachment=>attachment.kind==='pdf')?'complete':'unknown';
    const isSession=record=>record.crossPageSession===true||record.researchOwner?.kind==='multi-derived'||[record.url,record.canonicalUrl,record.sourceUrl].some(url=>/^https:\/\/brevess\.invalid\/research-session\//.test(url));
    const derived=row.sourceRecords.some(isSession)||localDocuments.some(isSession)||/^跨页研读[（(]派生记录[）)]\s*[｜|]/.test(row.title||'');
    return {...row,contentType:derived?'research-session':localDocuments.some(d=>d.contentType==='web')?'web':'literature',id:row.viewId,stableId:row.aliases.find(alias=>alias.startsWith('doi:'))||row.aliases.find(alias=>alias.startsWith('pmid:'))||row.viewId,
      tags:row.legacyTags,sources,radarRead:sources.radar,sourceKind:sources.local&&sources.radar?'mixed':sources.radar?'radar':'local',status,
      availability:sources.local||hasLocalAttachment?'local':'metadata-only',hasLocalAttachment,inventoryOnly:row.inventoryOnly&&!hasLocalAttachment,
      url:row.sourceRecords.find(source=>source.url)?.url||'',abstract:[...new Set(row.searchText.abstract.filter(Boolean))].join('\n'),year:String(row.publicationDate||'').slice(0,4)};
  }
  function inScope(row,scope,activeProjectIds){
    if(!scope||scope==='all')return true;
    if(scope==='unclassified')return !row.projectIds.some(id=>!activeProjectIds||activeProjectIds.has(id))||(!row.tagIds.length&&!row.legacyTags.length);
    if(scope.startsWith('project:'))return row.projectIds.includes(scope.slice(8));
    const entry=decorateRow(row);
    if(scope==='local')return entry.availability==='local';if(scope==='radar')return entry.sources.radar;
    if(scope==='literature'||scope==='web'||scope==='research-session')return entry.contentType===scope;
    if(scope==='metadata-only')return entry.availability==='metadata-only';
    if(['complete','partial','unknown','missing'].includes(scope))return entry.status===scope;
    throw fail('LIBRARY_CATALOG_SCOPE_INVALID');
  }
  function createCatalogLibraryReader({adapter,radarStore,importStore,catalogStore,projectStore}={}){
    if(!adapter?.queryLibrary||!catalogModel?.queryLibraryCatalog)throw fail('LIBRARY_CATALOG_READER_UNAVAILABLE');
    async function scanLocal(query='',scope='all',filters={}){
      const rows=[];let pages=1;
      for(let page=1;page<=pages;page++){
        const result=await adapter.queryLibrary({query,scope,page,pageSize:100,...filters});
        pages=Math.max(1,Number(result.pageCount||result.pages)||1);
        if(!Number.isSafeInteger(pages)||pages>1000)throw fail('LIBRARY_CATALOG_SOURCE_LIMIT');
        rows.push(...(result.items||[]));
      }
      return rows;
    }
    async function snapshot({includeRadarRead=true}={}){
      const [local,imported,catalog,projects]=await Promise.all([scanLocal(),importStore?.readAll?.()||[],catalogStore?.read?.()||catalogModel.createEmptyLibraryCatalog(),projectStore?.listReadingQueues()||[]]);
      const warnings=[];let state;
      const needsHistory=projects.some(row=>row.readingQueue.some(q=>q&&!q.addedAt));
      if((includeRadarRead||needsHistory)&&radarStore)try{state=await radarStore.read();}catch(error){warnings.push({code:'RADAR_LIBRARY_UNAVAILABLE',message:error.code||error.message});}
      const records=[...local.map(paper=>sourceRecord(paper,'local')),...legacy.radarReadPapers(includeRadarRead?state:null).map(paper=>sourceRecord(paper,'radar')),...imported.map(paper=>sourceRecord(paper,'import')),...queueSources(projects,state)];
      return {records,catalog,warnings};
    }
    async function query(options={}, {allMatches=false, sourceSnapshot, metadataOnly=false, refineRows}={}){
      const activeProjectIds=Array.isArray(options.activeProjectIds)?new Set(options.activeProjectIds):null;
      if(options.tagFilters!==undefined&&(!Array.isArray(options.tagFilters)||options.tagFilters.some(t=>typeof t!=='string')))throw fail('LIBRARY_CATALOG_QUERY_INVALID');
      if(options.scope&&!/^project:[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(options.scope)&&!['all','unclassified','literature','web','research-session','local','radar','metadata-only','complete','partial','missing','unknown'].includes(options.scope))throw fail('LIBRARY_CATALOG_SCOPE_INVALID');
      if(options.tags!==undefined&&(!Array.isArray(options.tags)||options.tags.some(tag=>typeof tag!=='string'))||options.tagMode&&!['any','all'].includes(options.tagMode))throw fail('LIBRARY_CATALOG_QUERY_INVALID');
      const {records,catalog,warnings}=sourceSnapshot || await snapshot(options),conditions=options.conditions?structuredClone(options.conditions):[];
      const queryText=String(options.query||'').trim(),field=options.field||'all',operator=options.operator||'contains';
      if(queryText)conditions.push({field,operator,value:queryText,...(options.groupId?{groupId:options.groupId}:{})});
      // Validate before issuing any auxiliary content query. External matches never
      // become fake document text, and all filtering stays before pagination.
      catalogModel.queryLibraryCatalog(records,{catalog,conditions,page:1,pageSize:1});
      const tagFilters=options.tags?.length?{tags:options.tags,tagMode:options.tagMode||'any'}:{};
      const taggedLocalIds=options.tags?.length?new Set((await scanLocal('','all',tagFilters)).map(localId)):null;
      const matchesLegacyTags=row=>!taggedLocalIds||row.sourceRecords.some(source=>source.sourceKind==='local'?taggedLocalIds.has(source.sourceId):
        options.tagMode==='all'?options.tags.every(tag=>source.legacyTags.includes(tag)):options.tags.some(tag=>source.legacyTags.includes(tag)));
      const external=new Map(),contentHits=new Map();
      for(const condition of conditions){
        if(metadataOnly||condition.operator!=='contains'||!(condition.field==='all'||textScopes.has(condition.field)))continue;
        const hits=await scanLocal(condition.value,condition.field==='all'?'all':condition.field,tagFilters);
        external.set(condition,new Set(hits.map(localId).filter(Boolean)));
        for(const hit of hits){const id=localId(hit);if(id)contentHits.set(id,hit);}
      }
      const result=await resolveTagFilters(catalogModel.queryLibraryCatalog(records,{catalog,conditions,allMatches:true,match:options.match||'all',
        sort:options.sort||catalog.preferences.sort,page:Math.max(1,Math.floor(Number(options.page)||1)),pageSize:Math.max(1,Math.min(100,Math.floor(Number(options.pageSize)||40))),includeRemoved:options.includeRemoved===true,
        includeRow:row=>inScope(row,options.scope,activeProjectIds)&&matchesLegacyTags(row),
        evaluateCondition:(row,condition,defaultMatch)=>{
          const hits=external.get(condition),sourceMatch=hits&&row.sourceRecords.some(source=>hits.has(source.sourceId));
          return defaultMatch||Boolean(sourceMatch);
        }}),options,allMatches,refineRows);
      const allRows=catalogModel.buildLibraryCatalogRows(records,catalog).rows.filter(row=>options.includeRemoved===true||!row.removedAt);
      const legacyTagOptions=[...new Set(allRows.flatMap(row=>row.legacyTags))].sort((a,b)=>a.localeCompare(b));
      const scopeCounts=Object.fromEntries(['all','unclassified','literature','web','research-session','local','radar','metadata-only','partial','missing'].map(scope=>[scope,allRows.filter(row=>inScope(row,scope,activeProjectIds)).length]));
      for(const row of allRows)for(const id of row.projectIds)scopeCounts['project:'+id]=(scopeCounts['project:'+id]||0)+1;
      for(const id of activeProjectIds||[])scopeCounts['project:'+id]??=0;
      const sourceCoverage=new Map(records.filter(record=>record.sourceKind==='local'&&!record.inventoryOnly).map(record=>[record.sourceId,record.coverage||{}]));
      const items=result.items.map(row=>{
        const entry=decorateRow(row),hits=row.sourceRecords.map(source=>contentHits.get(source.sourceId)).filter(Boolean);
        const coverage=Object.fromEntries(['title',...textScopes].map(scope=>[scope,
          (scope==='title'?Boolean(row.title):row.searchText[scope]?.some(Boolean))||row.sourceRecords.some(source=>sourceCoverage.get(source.sourceId)?.[scope]===true)]));
        return {...entry,coverage,hitScopes:[...new Set(hits.flatMap(hit=>hit.hitScopes||[]))],snippets:hits.flatMap(hit=>hit.snippets||[]).slice(0,12)};
      });
      return {...result,items,scopeCounts,legacyTagOptions,counts:{...result.counts,inventoryOnly:allRows.filter(row=>decorateRow(row).inventoryOnly).length},catalogRevision:catalog.revision,groups:catalog.groups,preferences:catalog.preferences,warnings:[...warnings,...result.warnings]};
    }
    return {query,snapshot};
  }
  return {createCatalogLibraryReader,libraryCatalogSourceRecord:sourceRecord,decorateLibraryCatalogRow:decorateRow};
});


;/* native/core/citation-counts.js */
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


;/* native/core/citation-counts-ui.js */
/* The same article lookup drives badges, the optional column and whole-list sorting. */
(() => {
  'use strict';
  const api = globalThis.BrevessCitations;
  if (!api || !globalThis.chrome?.runtime?.sendMessage) return;
  const search = location.pathname === '/popup.html';
  const key = search ? 'brevessCitationsSearch' : 'brevessCitationsLibrary';
  const master = 'brevessJournalMetricsEnabled';
  const text = (zh,en) => globalThis.SciLLM?.getInterfaceLanguage?.() === 'en' ? en : zh;
  const inputs = new WeakMap(), pending = new Set();
  let epoch = 0, enabled = true;
  function itemFor(paper) {
    if (!paper || paper.conflicts?.length || ['research-session','web'].includes(paper.contentType)) return {};
    const records = [paper,...(paper.sourceRecords || [])];
    const native = api.valid(paper.citationCount) ?
      {count:paper.citationCount,provider:paper.citationSource || text('检索页面','Search page')} :
      records.map(r => r.citation).filter(r => api.valid(r?.count) && r.at <= Date.now())
        .sort((a,b) => b.at-a.at)[0];
    if (native && (!native.at || Date.now()-native.at < api.day)) return {native};
    const id = api.keyFor(paper);
    if (!id) return {native};
    const origins = new Set();
    for (const r of records.concat(records.flatMap(r => r.sourceDocuments || []))) {
      for (const value of [r.origin,r.url,r.sourceUrl,r.canonicalUrl,r.publisherUrl]) {
        if (!value) continue;
        try {
          const u = new URL(value);
          if (u.protocol === 'file:') origins.add('file://');
          if (/^https?:$/.test(u.protocol)) origins.add(u.origin);
        } catch {}
      }
      if (r.source === 'pubmed') origins.add('https://pubmed.ncbi.nlm.nih.gov');
    }
    return {native, request:{key:id,origins:[...origins].sort()}};
  }
  function resolve(info, row) {
    const local = info.native;
    if (api.valid(row?.count) && (!local || row.at >= local.at)) return {...row,provider:'Europe PMC'};
    if (local) return {...local,stale:!!local.at && Date.now()-local.at >= api.day};
    return row || {};
  }
  async function lookup(items, paint, active = () => true) {
    const result = new Array(items.length), groups = new Map();
    function write(i,row) {
      result[i] = resolve(items[i],row);
      paint?.(i,result[i]);
    }
    items.forEach(({request},i) => {
      if (!request) return write(i);
      const hash = JSON.stringify(request);
      if (!groups.has(hash)) groups.set(hash,{request,indices:[]});
      groups.get(hash).indices.push(i);
    });
    const list = [...groups.values()];
    for (let i=0; i<list.length; i+=api.limit) {
      const page = list.slice(i,i+api.limit);
      for (const mode of ['read','update']) {
        if (!active()) return result;
        const data = await chrome.runtime.sendMessage({type:'BREVESS_CITATIONS',mode,items:page.map(g=>g.request)});
        if (!active()) return result;
        if (data?.disabled) return result;
        if (data?.rows?.length !== page.length) throw Error('CITATIONS_UNAVAILABLE');
        page.forEach(({indices},n) => {
          const row = data.rows[n];
          for (const index of indices) {
            if (data.due && !row.at && !row.offline && !items[index].native) continue;
            write(index,row);
          }
        });
        if (!data.due) break;
      }
    }
    return result;
  }
  function paint(el,row) {
    if (!el.isConnected) return;
    const count = api.valid(row?.count) ? String(row.count) : '—';
    const label = text('被引 ','Cited by ') + count;
    el.textContent = el.dataset.column ? count : label;
    el.classList.toggle('is-missing',count === '—');
    const note = row?.provider || (row?.offline ? text('无缓存，联网补查已关闭或受限。可查看「指标筛选」。','No cache. Online lookup is off or restricted. See Metric filters.') :
      row?.failed ? text('查询暂时失败，稍后重试','Lookup failed. Try again later.') :
      row?.at ? text('Europe PMC 未返回唯一的被引次数','No unique count in Europe PMC') :
      text('缺少可靠的论文标识或引用数据','No reliable article identifier or citation count'));
    el.title = [label,note,row?.at ? new Date(row.at).toLocaleString() : '',
      row?.stale ? text('上次记录','Last known count') : ''].filter(Boolean).join(' · ');
    el.setAttribute('aria-label',el.title);
  }
  async function flush() {
    const version = epoch, elements = [...pending].filter(el=>el.isConnected);
    pending.clear();
    if (!enabled || !elements.length) return;
    const active = () => epoch === version && elements.some(el=>el.isConnected);
    try { await lookup(elements.map(el=>inputs.get(el)),(i,row)=>paint(elements[i],row),active); }
    catch {
      if (active()) for (const el of elements) if (el.textContent.includes('…')) paint(el,{failed:true});
    }
  }
  function queue(el) {
    el.hidden = !enabled;
    if (!enabled) return;
    if (!pending.size) queueMicrotask(flush);
    pending.add(el);
  }
  function refresh() {
    epoch++;
    document.querySelectorAll('.bv-citation-count').forEach(queue);
  }
  function attach(host,paper,column = false) {
    if (!host || !paper || ['web','research-session'].includes(paper.contentType)) return;
    const el = document.createElement('span');
    el.className = 'bv-citation-count';
    if (column) el.dataset.column = 'citationCount';
    el.dataset.i18nIgnore = '';
    el.setAttribute('translate','no');
    el.textContent = column ? '…' : text('被引 …','Cited by …');
    inputs.set(el,itemFor(paper));
    host.append(el);
    queue(el);
  }
  function bindToggle(input,preference = key) {
    const checked = v => preference === 'brevessCitationsSearch' ? v !== false : v === true;
    let changed = false;
    chrome.storage.local.get(preference).then(s => { if (!changed) input.checked = checked(s[preference]); }).catch(()=>{});
    input.onchange = async () => {
      try { await chrome.storage.local.set({[preference]:input.checked}); }
      catch { input.checked = !input.checked; }
    };
    chrome.storage.onChanged.addListener((changes,area) => {
      if (area === 'local' && changes[preference]) {
        changed = true;
        input.checked = checked(changes[preference].newValue);
      }
    });
  }
  for (const id of ['brevessCitationsSearch','brevessCitationsLibrary']) {
    const el = document.getElementById(id);
    if (el) bindToggle(el,id);
  }
  chrome.storage.local.get(master).then(s => {
    if (!epoch && s[master] === false) { enabled = false; refresh(); }
  }).catch(()=>{});
  chrome.storage.onChanged.addListener((changes,area) => {
    if (area !== 'local') return;
    if (changes[master]) enabled = changes[master].newValue !== false;
    if (changes[master] || changes[key] || changes.brevessOutboundPolicyV1) refresh();
  });
  window.addEventListener('online',refresh);
  document.addEventListener('visibilitychange',()=>{ if (!document.hidden) refresh(); });
  setInterval(()=>{ if (!document.hidden) refresh(); },3600000);
  Object.assign(api,{attach,bindToggle,key,measure:(papers,active) => lookup(papers.map(itemFor),null,active)});
})();


;/* native/core/journal-metrics-ui.js */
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


;/* native/core/journal-metrics-filter.js */
/* View-only journal filters. Keep sorting local and preserve source order on ties. */
(function(root, factory) {
  const api = factory(root.BrevessJournalMetrics);
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root.BrevessJournalMetrics) Object.assign(root.BrevessJournalMetrics, api);
})(globalThis, function(metrics) {
  'use strict';
  const orders = [
    ['if-desc','影响因子从高到低','Impact factor, high to low'],
    ['if-asc','影响因子从低到高','Impact factor, low to high'],
    ['q-asc','分区 Q1 → Q4','Quartile Q1 → Q4'],
    ['q-desc','分区 Q4 → Q1','Quartile Q4 → Q1'],
    ['cites-desc','引用数从高到低','Citations, high to low'],
    ['cites-asc','引用数从低到高','Citations, low to high']
  ];
  const isOrder = value => orders.some(([key]) => value === key);
  const text = (zh, en) => globalThis.SciLLM?.getInterfaceLanguage?.() === 'en' ? en : zh;
  function refine(items, values, {sort, quartiles = [], min = null, max = null, missing = false,
      minCites = null, maxCites = null, noCites = false}) {
    const sortByIF = sort?.startsWith('if-'), direction = sort?.endsWith('-desc') ? -1 : 1;
    const ranked = [];
    items.forEach((item, i) => {
      const row = values[i], best = row?.best || '', impact = row?.impact || '';
      const cites = Number.isSafeInteger(row?.citationCount) && row.citationCount >= 0 ? row.citationCount : null;
      if (noCites ? cites !== null :
          (minCites !== null && (cites === null || cites < minCites)) ||
          (maxCites !== null && (cites === null || cites > maxCites))) return;
      if (quartiles.length && !quartiles.includes(best || 'none')) return;
      if (missing && impact) return;
      const less = impact === '<0.1';
      // A censored value lies between a reported 0.0 and 0.1. Only include
      // it in a range that covers the entire interval. Never infer a precise JIF.
      const num = !impact ? null : less ? null : Number(impact);
      if (!missing && (min !== null || max !== null)) {
        if (!impact || (less ? (min > 0 || (max !== null && max < 0.1)) :
            ((min !== null && num < min) || (max !== null && num > max)))) return;
      }
      const rank = sort?.startsWith('cites-') ? cites : sortByIF ? (less ? Number.MIN_VALUE : num) : (best ? Number(best[1]) : null);
      ranked.push({item,rank});
    });
    if (isOrder(sort)) ranked.sort((a,b) => a.rank === b.rank ? 0 :
      a.rank === null ? 1 : b.rank === null ? -1 : direction * (a.rank - b.rank));
    return ranked.map(r => r.item);
  }
  const make = (tag, name, label = '') => {
    const el = document.createElement(tag);
    el.className = 'bv-journal-' + name;
    el.textContent = label;
    return el;
  };
  function button(name, label) {
    const el = make('button', name, label);
    el.type = 'button';
    el.dataset.actionIcon = 'none';
    return el;
  }
  // The host retains its own sort select, search, scopes and pagination.
  function createFilters({sort, anchor, change}) {
    const options = orders.map(([key,zh,en]) => new Option(text(zh,en),key));
    sort.append(...options);
    const open = button('filter-button','');
    const panel = make('div','filters'), notice = make('div','filter-status');
    panel.id = sort.id + '-filters';
    panel.hidden = true;
    panel.setAttribute('role','group');
    panel.setAttribute('aria-label', text('指标筛选','Metric filters'));
    open.setAttribute('aria-controls',panel.id);
    open.setAttribute('aria-expanded','false');
    notice.setAttribute('role','status');
    sort.after(open);
    anchor.after(panel,notice);
    const group = make('div','filter-group');
    const quartiles = ['Q1','Q2','Q3','Q4','none'].map(value => {
      const el = button('chip',value === 'none' ? text('无分区','Unranked') : value);
      el.value = value;
      el.setAttribute('aria-pressed','false');
      group.append(el);
      return el;
    });
    group.setAttribute('role','group');
    group.setAttribute('aria-label',text('最高 JCR 分区，可多选','Best JCR quartile, multiple selections allowed'));
    const range = make('div','range');
    const cites = text('引用数','Citations');
    function bound(zh,en,isCount = false) {
      const el = make('input',isCount ? 'count-bound' : 'bound');
      el.type = 'number'; el.min = '0'; el.step = isCount ? '1' : 'any'; el.inputMode = isCount ? 'numeric' : 'decimal';
      el.placeholder = text(zh,en); el.setAttribute('aria-label',(isCount ? cites : 'IF') + ' ' + el.placeholder);
      return el;
    }
    const low = bound('最低','Min'), high = bound('最高','Max');
    const absent = button('chip',text('无 IF','No IF'));
    const clear = button('reset',text('重置','Reset'));
    range.append(make('span','if-label','IF'),low,make('span','dash','–'),high,absent);
    const countRange = make('div','count-range');
    const from = bound('最低','Min',true), to = bound('最高','Max',true);
    const unknown = button('chip',text('无数据','Unknown'));
    unknown.title = text('缺少引用数，不包含被引 0 次的论文','Missing counts only. Excludes zero citations.');
    unknown.setAttribute('aria-label',unknown.title);
    countRange.append(make('span','if-label',cites),from,make('span','dash','–'),to,unknown);
    const online = make('label','online'), toggle = document.createElement('input');
    toggle.type = 'checkbox';
    const service = globalThis.BrevessCitations;
    const isSearch = sort.id === 'journal-outline-sort';
    online.append(toggle,make('span','online-text',isSearch ? text('联网补查引用数','Look up citations') :
      text('总库和雷达联网补查引用数','Look up citations for the library and radar')),make('span','online-note',
      text('仅发论文编号至 Europe PMC','Only article IDs go to Europe PMC')));
    service?.bindToggle(toggle);
    panel.append(group,range,countRange,clear,online);
    const pressed = el => el.getAttribute('aria-pressed') === 'true';
    let enabled = true, generation = 0, state, timer;
    function expand(value) {
      panel.hidden = !value;
      open.setAttribute('aria-expanded',String(value));
    }
    function summary() {
      const labels = quartiles.filter(pressed).map(el => el.textContent);
      const parts = [labels.length > 2 ? text('分区 ','Quartiles ') + labels.length : labels.join('/')];
      if (state.missing) parts.push(absent.textContent);
      else if (state.min !== null && state.max !== null) parts.push('IF ' + state.min + '–' + state.max);
      else if (state.min !== null) parts.push('IF ≥ ' + state.min);
      else if (state.max !== null) parts.push('IF ≤ ' + state.max);
      if (state.noCites) parts.push(text('缺引用数','No count'));
      else if (state.minCites !== null && state.maxCites !== null) parts.push(cites + ' ' + state.minCites + '–' + state.maxCites);
      else if (state.minCites !== null) parts.push(cites + ' ≥ ' + state.minCites);
      else if (state.maxCites !== null) parts.push(cites + ' ≤ ' + state.maxCites);
      const title = parts.filter(Boolean).join(' · ');
      open.textContent = title || text('指标筛选','Metric filters');
      open.title = text('按 JCR 最高分区、影响因子和单篇引用数筛选，含边界值','Filter by best JCR quartile, impact factor and article citation count. Includes both endpoints.');
      open.classList.toggle('is-active', Boolean(title));
    }
    function active() {
      return enabled && (isOrder(sort.value) || state.quartiles.length || state.missing || state.min !== null || state.max !== null ||
        state.noCites || state.minCites !== null || state.maxCites !== null);
    }
    function commit(notify = true) {
      clearTimeout(timer);
      const missing = pressed(absent);
      low.disabled = high.disabled = missing;
      const min = missing || !low.value ? null : low.valueAsNumber;
      const max = missing || !high.value ? null : high.valueAsNumber;
      const invalid = !missing && (!low.validity.valid || !high.validity.valid || (min !== null && max !== null && min > max));
      for (const el of [low,high]) el.setAttribute('aria-invalid',String(invalid));
      const noCites = pressed(unknown);
      from.disabled = to.disabled = noCites;
      const minCites = noCites || !from.value ? null : from.valueAsNumber;
      const maxCites = noCites || !to.value ? null : to.valueAsNumber;
      const badCites = !noCites && ([from,to].some(el => !el.validity.valid || (el.value && !Number.isSafeInteger(el.valueAsNumber))) ||
        (minCites !== null && maxCites !== null && minCites > maxCites));
      for (const el of [from,to]) el.setAttribute('aria-invalid',String(badCites));
      notice.classList.toggle('is-error',invalid || badCites);
      notice.textContent = invalid ? text('请输入非负数，最低 IF 不能高于最高 IF。','Use nonnegative values with minimum ≤ maximum.') :
        badCites ? text('引用数须为非负整数，最低值不能高于最高值。','Use whole citation counts with 0 ≤ minimum ≤ maximum.') : '';
      if (invalid || badCites) return;
      const next = {min,max,missing,minCites,maxCites,noCites,quartiles:quartiles.filter(pressed).map(el => el.value)};
      const changed = JSON.stringify(state) !== JSON.stringify(next);
      state = next;
      summary();
      if (notify && changed) change();
    }
    function reset(notify = true) {
      for (const chip of [...quartiles,absent,unknown]) chip.setAttribute('aria-pressed','false');
      low.value = high.value = from.value = to.value = '';
      if (isOrder(sort.value)) sort.selectedIndex = 0;
      commit(false);
      if (notify) change();
    }
    open.onclick = () => expand(panel.hidden);
    clear.onclick = () => reset();
    for (const el of [...quartiles,absent,unknown]) el.onclick = () => {
      el.setAttribute('aria-pressed',String(!pressed(el)));
      commit();
    };
    for (const el of [low,high,from,to]) {
      el.oninput = () => { clearTimeout(timer); timer = setTimeout(commit,200); };
      el.onchange = () => commit();
    }
    panel.onkeydown = event => {
      if (event.key === 'Escape') { expand(false); open.focus(); event.stopPropagation(); }
      if (event.key === 'Enter' && event.target.tagName === 'INPUT') { event.preventDefault(); commit(); }
    };
    reset(false);
    function enable(value) {
      if (enabled === value) return;
      const revert = active();
      enabled = value;
      open.hidden = !value;
      for (const option of options) option.disabled = option.hidden = !value;
      if (!enabled) { reset(false); expand(false); }
      if (revert || sort.id === 'journal-outline-sort') change();
    }
    let toggleVersion = 0;
    const key = 'brevessJournalMetricsEnabled';
    chrome.storage.local.get(key).then(settings => {
      if (!toggleVersion) enable(settings[key] !== false);
    }).catch(() => {});
    chrome.storage.onChanged.addListener((changes,area) => {
      if (area !== 'local') return;
      if (changes[key]) { toggleVersion++; enable(changes[key].newValue !== false); }
      else if (active() && (changes.brevessJournalMetricsUpdatedAt || changes.brevessOutboundPolicyV1 || changes[service?.key])) change();
    });
    async function apply(items, paperOf, strict = false) {
      const stamp = ++generation, filters = {...state,sort:sort.value};
      const valid = () => !panel.querySelector('[aria-invalid=true]');
      if (valid()) { notice.classList.remove('is-error'); notice.textContent = ''; }
      if (!items.length || !active()) return items;
      try {
        const useCounts = filters.sort.startsWith('cites-') || filters.noCites || filters.minCites !== null || filters.maxCites !== null;
        const useJournals = filters.quartiles.length || filters.missing || filters.min !== null || filters.max !== null ||
          (isOrder(filters.sort) && !filters.sort.startsWith('cites-'));
        const papers = paperOf ? items.map(paperOf) : items;
        if (useCounts && valid()) notice.textContent = text('正在读取引用数…','Loading citation counts…');
        const [journals,counts] = await Promise.all([
          useJournals ? metrics.measure(papers) : [],
          useCounts ? service.measure(papers,()=>strict || stamp === generation) : []
        ]);
        if (useCounts && stamp === generation && valid()) {
          notice.textContent = counts.some(row => row?.failed) ? text('引用数更新失败，已保留缓存。','Using cached citation counts after an update failure.') :
            counts.some(row => row?.offline && !row.at && row.count == null) ? text('部分论文暂无数据，可在指标筛选中查看联网设置。','Some counts are unavailable. See Metric filters for online lookup.') : '';
        }
        return refine(items,items.map((_,i)=>({...journals[i],citationCount:counts[i]?.count})),filters);
      } catch {
        const error = text('指标暂不可用，已保留原列表。请稍后重试。','Metrics unavailable. Showing the original list. Retry later.');
        if (stamp === generation) { notice.classList.add('is-error'); notice.textContent = error; }
        if (strict) throw Error(error);
        return items;
      }
    }
    return {apply,reset,active,get enabled(){return enabled;},get ordered(){return enabled && isOrder(sort.value);}};
  }

  let outline;
  function outlineResults(container, rows) {
    if (!outline && !rows.length) return;
    if (!outline) {
      const host = make('div','outline'), bar = make('div','outline-tools'), count = make('span','result-count');
      const sort = make('select','sort');
      sort.id = 'journal-outline-sort';
      sort.setAttribute('aria-label',text('大纲排序','Sort outline'));
      sort.append(new Option(text('网页原顺序','Page order'),'page'));
      count.setAttribute('role','status');
      bar.append(sort,count);
      host.append(bar);
      container.before(host);
      const controls = createFilters({sort,anchor:bar,change:display});
      sort.onchange = display;
      let generation = 0, source = [], tabId;
      async function display() {
        const ticket = ++generation;
        host.hidden = !source.length || !controls.enabled;
        if (!source.length) return;
        const hits = await controls.apply(source);
        if (ticket !== generation) return;
        const visible = new Set(hits), order = new Map(hits.map((row,i) => [row,i]));
        // Reuse the original jump targets and checkbox bindings. Non-result
        // slots and nested outlines stay in their own parent.
        const groups = new Map();
        for (const row of source) {
          if (!row.element.isConnected) continue;
          row.element.hidden = !visible.has(row);
          const parent = row.element.parentNode;
          if (!groups.has(parent)) groups.set(parent,[]);
          groups.get(parent).push(row);
        }
        for (const [parent,group] of groups) {
          const sorted = group.slice().sort((a,b) => (order.get(a) ?? Infinity) - (order.get(b) ?? Infinity));
          const slots = new Set(group.map(row=>row.element));
          const current = [...parent.children].filter(el=>slots.has(el));
          if (current.every((el,i) => el === sorted[i].element)) continue;
          const markers = current.map(el => {
            const marker = document.createComment('journal');
            el.replaceWith(marker);
            return marker;
          });
          markers.forEach((marker,i) => marker.replaceWith(sorted[i].element));
        }
        count.textContent = hits.length !== source.length ? hits.length + ' / ' + source.length : '';
        count.title = text('本页匹配条目 / 已提取条目','Matches on this page / extracted results');
      }
      outline = list => {
        if (list.length && tabId !== list[0].tabId) { tabId = list[0].tabId; controls.reset(false); }
        source = list;
        void display();
      };
    }
    outline(rows);
  }
  return { createFilters, outlineResults, refine, isOrder };
});



;/* native/workbench/library-catalog-ui.js */
/* Optional catalog UI; metadata edits never change the original reading workspace. */
(() => {
  'use strict';
  const E=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const labels={title:'标题',authors:'作者',journal:'期刊',jcrQuartile:'JCR 分区',impactFactor:'影响因子',citationCount:'引用数',...window.BrevessJournalMetrics?.columns,publicationDate:'发表日期',addedAt:'添加日期',doi:'DOI',pmid:'PMID',legacyTags:'旧标签',attachments:'附件'};
  const fields=['title','authors','journal','publicationDate','doi','pmid'];
  const rt=()=>window.__workbenchRuntime;
  // Extra columns are browser preferences, never editable bibliographic data.
  const defaults=['jcrQuartile','impactFactor','citationCount'];
  const extra=Object.keys(window.BrevessJournalMetrics?.columns || {});
  const journalKeys=[...defaults,...extra];
  const legacy='brevessJournalColumnsV1',journalPreference='brevessJournalColumnsV2',enabledKey='brevessJournalMetricsEnabled';
  let journalColumns=defaults,metricsEnabled=true;
  const selectJournals=value=>Array.isArray(value)?journalKeys.filter(key=>value.includes(key)):defaults;
  function displayColumns(prefs){
    const columns=[...(prefs?.columns||['title','publicationDate','journal','addedAt'])];
    if(metricsEnabled && window.BrevessJournalMetrics){
      const after=columns.includes('journal')?columns.indexOf('journal'):columns.indexOf('title');
      columns.splice(after+1,0,...journalColumns);
    }
    return columns;
  }
  if(globalThis.chrome?.storage?.local){
    let changed=false;
    const rerender=()=>{if(rt()?.ui.library)rt().renderLibraryView();};
    chrome.storage.local.get([journalPreference,legacy,enabledKey]).then(values=>{
      if(changed)return;
      const old=Array.isArray(values[legacy])?[...values[legacy],'citationCount']:defaults;
      journalColumns=selectJournals(values[journalPreference]??old);
      metricsEnabled=values[enabledKey]!==false;
      rerender();
    }).catch(()=>{});
    chrome.storage.onChanged.addListener((changes,area)=>{
      if(area!=='local'||!(changes[journalPreference]||changes[enabledKey]))return;
      changed=true;
      if(changes[journalPreference])journalColumns=selectJournals(changes[journalPreference].newValue);
      if(changes[enabledKey])metricsEnabled=changes[enabledKey].newValue!==false;
      rerender();
    });
  }
  window.SciLLM?.registerInterfaceTranslations?.({'影响因子':'Impact factor','JCR 分区':'JCR quartile'});
  const run=fn=>Promise.resolve().then(fn).catch(error=>rt()?.toast(error.code==='LIBRARY_CATALOG_REVISION_CONFLICT'?'总库已被其他窗口修改，请刷新后重试。':error.message||error.code));
  const active=()=>rt()?.ui.libraryEntries.find(entry=>entry.id===rt().ui.librarySelected);
  const groups=()=>rt()?.ui.libraryGroups||[];
  const requestKey=()=>crypto.randomUUID();
  const scopeLabels={title:'标题',notes:'笔记',fulltext:'全文',abstract:'摘要',method:'方法',caption:'图注'};
  function addedDate(value){
    if(typeof value!=='string'||!value||!Number.isFinite(Date.parse(value)))return '';
    return new Intl.DateTimeFormat(window.SciLLM?.getInterfaceLanguage?.()==='en'?'en':'zh-CN',{year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(value));
  }
  function coverageText(entry){
    const scopes=Object.keys(scopeLabels),covered=scopes.filter(scope=>entry.coverage?.[scope]).map(scope=>scopeLabels[scope]),missing=scopes.filter(scope=>!entry.coverage?.[scope]).map(scope=>scopeLabels[scope]);
    return `<p class="muted catalog-search-coverage">可检索内容：${covered.join('、')||'尚无已知覆盖'}${missing.length?'；未覆盖：'+missing.join('、'):''}。</p>`;
  }
  function legacyTagFilters(ui){
    const selected=ui.libraryLegacyTags||[],options=ui.libraryLegacyTagOptions||[];
    if(!selected.length&&!options.length)return '';
    return `<div class="catalog-legacy-filter"><label>来源旧标签 <select data-library-legacy-choice aria-label="添加来源旧标签筛选"><option value="">${options.length?'选择旧标签…':'暂无来源旧标签'}</option>${options.filter(tag=>!selected.includes(tag)).map(tag=>`<option value="${E(tag)}">${E(tag)}</option>`).join('')}</select></label><label>匹配方式 <select data-library-legacy-mode aria-label="旧标签匹配方式"><option value="any" ${ui.libraryLegacyTagMode!=='all'?'selected':''}>任一标签</option><option value="all" ${ui.libraryLegacyTagMode==='all'?'selected':''}>全部标签</option></select></label><button data-library-legacy-clear ${selected.length?'':'disabled'}>清除旧标签筛选</button><div class="actions" aria-label="当前来源旧标签筛选">${selected.map(tag=>`<button data-library-legacy-remove="${E(tag)}" aria-label="移除筛选标签 ${E(tag)}">${E(tag)} ×</button>`).join('')}</div><small class="muted">仅筛选原有来源标签；新标签组请使用上方“标签”检索。</small></div>`;
  }
  function changeLegacyTags(){rt().ui.libraryPage=1;run(rt().loadGlobalLibrary);}
  function tagFilter(ui){
    const selected=new Set(ui.libraryTagFilters||[]), search=ui.libraryTagSearch||'';
    const term=search.normalize('NFKC').trim().toLowerCase();
    const labels=new Map((ui.libraryTagOptions||[]).map(tag=>[tag.key,tag]));
    for(const key of selected)if(!labels.has(key))labels.set(key,{key,name:key,count:0});
    const buttons=[...labels.values()].map(({key,name,count})=>`<button type="button" data-action-icon="none" data-filter-tag="${E(key)}" aria-pressed="${selected.has(key)}" ${key.includes(term)?'':'hidden'}><span data-i18n-ignore>${E(name)}</span><small>${count}</small></button>`).join('');
    return `<section class="library-tag-filter" aria-label="标签筛选"><div class="library-tag-heading"><strong>标签筛选</strong>${selected.size?'<button type="button" data-filter-tags-clear data-action-icon="none">清除</button>':''}</div><input type="search" data-filter-tags-search aria-label="搜索标签" placeholder="搜索标签" value="${E(search)}"><div class="library-tag-options">${buttons}</div><small data-filter-tags-empty ${!labels.size||[...labels.keys()].some(key=>key.includes(term))?'hidden':''}>没有匹配的标签</small></section>`;
  }
  function searchEvidence(entry){
    const scopes=entry.hitScopes||[],snippets=entry.snippets||[];
    if(!scopes.length&&!snippets.length)return '';
    return `<details class="catalog-search-evidence" open><summary>查询命中</summary>${scopes.length?`<p>命中范围：${scopes.map(scope=>E(scopeLabels[scope]||scope)).join('、')}</p>`:''}${snippets.map(hit=>`<article><small>${E(scopeLabels[hit.scope]||hit.scope||'已保存内容')}${hit.sourceLabel?' · '+E(hit.sourceLabel):''}${hit.label?' · '+E(hit.label):''}</small><p data-i18n-ignore>${E(hit.text)}</p></article>`).join('')}</details>`;
  }
  async function execute(command,revision=rt().ui.catalogRevision){
    const result=await rt().catalogStore.execute({expectedRevision:revision,idempotencyKey:requestKey(),command});
    rt().ui.catalogRevision=result.revision;
    return result;
  }
  async function ensureEntry(entry,revision=rt().ui.catalogRevision){
    if(entry.entryId)return {entryId:entry.entryId,revision};
    if(entry.conflicts?.length)throw Error('该条目存在身份冲突，请先核对 DOI / PMID 来源。');
    const result=await execute({type:'entry.create',aliases:entry.aliases,addedAt:entry.addedAt??null},revision);
    rt().ui.librarySelected=result.targetId;
    return {entryId:result.targetId,revision:result.revision};
  }
  function table(entries,ui){
    const groupSelect=document.getElementById('library-query-group');if(groupSelect){const value=ui.libraryQueryGroup||'';groupSelect.innerHTML='<option value="">全部标签组</option>'+groups().filter(g=>!g.removedAt).map(g=>`<option value="${E(g.id)}">${E(g.name)}</option>`).join('');groupSelect.value=value;groupSelect.hidden=(ui.libraryQueryField||'all')!=='tags';}
    ui.catalogSelection ||= new Map();
    const available=new Map(groups().filter(g=>!g.removedAt).map(g=>[g.id,g]));
    const columns=displayColumns(ui.libraryPreferences).filter(key=>labels[key]||available.has(key));
    if(!columns.includes('title'))columns.unshift('title');
    const metricSort=window.BrevessJournalMetrics?.isOrder(ui.librarySort);
    const headerSort=metricSort?{field:ui.librarySort.startsWith('q-')?'jcrQuartile':ui.librarySort.startsWith('cites-')?'citationCount':'impactFactor',
      direction:ui.librarySort.endsWith('-asc')?'asc':'desc'}:ui.catalogHeaderSort;
    const cell=(entry,key)=>{
      if(journalKeys.includes(key))return '';
      if(available.has(key))return (entry.tagGroups?.find(group=>group.id===key)?.tags||[]).map(tag=>`<span class="catalog-tag">${E(tag.name)}</span>`).join('')||'<span class="muted">—</span>';
      if(key==='attachments')return String(entry.attachments?.length||0);
      if(key==='legacyTags')return E((entry.legacyTags||[]).join(' · '));
      const value=key==='addedAt'?addedDate(entry.addedAt):entry[key];
      return key==='title'?`<button class="catalog-title" type="button" title="${E(value||'未命名文献')}">${E(value||'未命名文献')}</button>${entry.removedAt?'<small>已移除</small>':''}`:`<span title="${E(value||'')}">${E(value||'—')}</span>`;
    };
    const exactNote=ui.libraryQueryOperator==='exact'&&['all','notes','fulltext','abstract','method','caption'].includes(ui.libraryQueryField||'all')?'<p class="muted catalog-search-coverage">正文等内容的精确匹配仅检查已取得的索引文本；旧来源仅提供包含检索，未覆盖内容不会作为精确命中。可改用“包含”继续检索。</p>':'';
    return `${legacyTagFilters(ui)}${exactNote}<div class="catalog-summary" role="status"><span>${ui.libraryMatchedCount??entries.length} / ${ui.libraryTotalCount??entries.length} 篇${ui.libraryIncludeRemoved?' · 含已移除条目':''}</span>${ui.catalogSelection.size?`<button type="button" data-catalog-batch-remove>移除选中（${ui.catalogSelection.size}）</button>`:''}</div><div class="catalog-table-scroll"><table class="catalog-table"><thead><tr><th class="catalog-pick"><input type="checkbox" data-catalog-select-all aria-label="选择本页全部条目" ${entries.length&&entries.every(e=>ui.catalogSelection.has(e.id))?'checked':''}></th>${columns.map(key=>extra.includes(key)?`<th scope="col">${E(labels[key])}</th>`:`<th scope="col" aria-sort="${headerSort?.field===key?(headerSort.direction==='asc'?'ascending':'descending'):'none'}"><button type="button" data-catalog-sort="${E(key)}">${E(labels[key]||available.get(key)?.name)}${headerSort?.field===key?(headerSort.direction==='asc'?' ↑':' ↓'):''}</button></th>`).join('')}</tr></thead><tbody>${entries.map(entry=>`<tr data-library-entry="${E(entry.id)}" aria-selected="${entry.id===ui.librarySelected}" class="${entry.id===ui.librarySelected?'selected':''}"><td class="catalog-pick"><input type="checkbox" data-catalog-pick="${E(entry.id)}" aria-label="选择 ${E(entry.title)}" ${ui.catalogSelection.has(entry.id)?'checked':''}></td>${columns.map(key=>`<td class="catalog-col-${labels[key]?key:'tags'}" data-i18n-ignore>${cell(entry,key)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
  }
  function detail(entry){
    const getURL=path=>window.chrome?.runtime?.getURL?.(path)||new URL('../'+path,location.href).href;
    const online=window.SciLLM.libraryOnlineUrl(entry.url)||(entry.doi?`https://doi.org/${encodeURIComponent(entry.doi)}`:'');
    const canonical=value=>{try{return new URL(value).href;}catch{return '';}};
    const primaryLinks=new Set([online,entry.pmid?'https://pubmed.ncbi.nlm.nih.gov/'+entry.pmid+'/':''].map(canonical).filter(Boolean));
    const sources=(entry.sourceDocuments||[]).map((source,index)=>{
      const description=window.SciLLM.describeLibrarySource(source,{getURL});
      return `<article class="catalog-source" data-catalog-source-index="${index}">${String(source.title||source.fileName||'').trim()===String(entry.title||'').trim()?'':`<strong>${E(source.title||source.fileName||'原文版本')}</strong>`}<p>${E(description.status)}</p><div class="actions">${source.contentType==='web'&&source.hasSavedWebContent&&/^workspace:[a-f0-9]{64}$/.test(source.workspaceId)?`<a class="btn" href="../web-reading-archive.html?workspace=${encodeURIComponent(source.workspaceId)}" target="_blank" rel="noopener noreferrer">已存网页内容 ↗</a>`:''}${description.links.filter(link=>!primaryLinks.has(canonical(link.url))).map(link=>`<a class="btn" href="${E(link.url)}" target="_blank" rel="noopener noreferrer">${E(link.label)} ↗</a>`).join('')}</div>${source.hasOfflineSnapshot&&source.workspaceId?`<button type="button" data-action-icon="none" data-reading-pack="${E(source.workspaceId)}" data-generation="${Number(source.workspaceGeneration)||1}">导出完整阅读包</button>`:''}<div data-library-source-controls></div></article>`;
    }).join('');
    const tags=groups().filter(group=>!group.removedAt).map(group=>`<label class="field"><span>${E(group.name)}</span><select data-catalog-tags="${E(group.id)}" ${group.mode==='multiple'?'multiple':''} ${entry.removedAt?'disabled':''} aria-label="${E(group.name)}">${group.mode==='single'?'<option value="">未标记</option>':''}${group.tags.filter(tag=>!tag.removedAt).map(tag=>`<option value="${E(tag.id)}" ${entry.tagIds.includes(tag.id)?'selected':''}>${E(tag.name)}</option>`).join('')}</select>${group.mode==='multiple'?'<small>可按 Ctrl / Command 多选</small>':''}</label>`).join('');
    return `<section class="catalog-detail-actions"><div data-library-source-editor></div>${searchEvidence(entry)}<div class="actions catalog-record-actions"><button data-catalog-action="edit">编辑资料</button><button data-catalog-action="${entry.removedAt?'restore':'remove'}">${entry.removedAt?'恢复条目':'移除条目'}</button>${online?`<a class="btn catalog-online-link" href="${E(online)}" target="_blank" rel="noopener noreferrer" aria-label="在线原文" title="在线原文"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 4h6v6m0-6-10 10M10 5H6a2 2 0 0 0-2 2v11a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2v-4"/></svg></a>`:''}</div><p class="muted">添加日期：${E(addedDate(entry.addedAt)||'旧记录未记载')}</p>${tags}<details class="catalog-coverage-details"><summary>检索覆盖情况</summary>${coverageText(entry)}</details><details open><summary>原文与附件</summary>${sources||'<p class="muted">没有原文版本，可添加 PDF / HTML 附件。</p>'}<div id="catalog-attachments"></div><button data-catalog-action="add-attachment" ${entry.removedAt?'disabled':''}>添加 PDF / HTML 附件</button></details></section>`;
  }
  function editDialog(entry){
    const runtime=rt(),revision=runtime.ui.catalogRevision;
    runtime.modal(entry?'编辑文献资料':'新增文献',`<form id="catalog-edit-form">${fields.map(key=>`<label class="field"><span>${labels[key]}</span><input name="${key}" value="${E(entry?.[key]??'')}" ${key==='title'?'required':''}></label>`).join('')}<p class="muted">清空字段会保留为空；旧来源和原文保持原样。</p><p data-catalog-error role="alert"></p><div class="modal-actions"><button type="submit">保存</button></div></form>`,dialog=>{
      dialog.querySelector('form').onsubmit=event=>{event.preventDefault();const save=event.submitter;save.disabled=true;run(async()=>{
        try{
          const values=Object.fromEntries(new FormData(event.target));
          if(entry){const owner=await ensureEntry(entry,revision);await execute({type:'entry.update',entryId:owner.entryId,fields:values},owner.revision);}
          else {const aliases=window.BrevessLibraryCatalog.libraryCatalogIdentityAliases({...values,sourceId:'manual:'+crypto.randomUUID()});const result=await execute({type:'entry.create',aliases,fields:values},revision);runtime.ui.librarySelected=result.targetId;}
          dialog.close();await runtime.loadGlobalLibrary();
        }catch(error){dialog.querySelector('[data-catalog-error]').textContent=error.code||error.message;}finally{save.disabled=false;}
      });};
    });
  }
  function columnsDialog(){
    const runtime=rt(),revision=runtime.ui.catalogRevision,options=[...Object.entries(labels).filter(([key])=>!journalKeys.includes(key)||(metricsEnabled&&window.BrevessJournalMetrics)),...groups().filter(g=>!g.removedAt).map(g=>[g.id,g.name])],current=displayColumns(runtime.ui.libraryPreferences);
    const group=(title,accept,note='')=>{
      const rows=options.filter(([key])=>accept(key));
      if(!rows.length)return '';
      const boxes=rows.map(([key,name])=>`<label class="catalog-check"><input type="checkbox" name="column" value="${E(key)}" ${current.includes(key)||key==='title'?'checked':''} ${key==='title'?'disabled':''}>${E(name)}</label>`).join('');
      return `<fieldset><legend>${E(title)}</legend><div class="catalog-column-options">${boxes}</div>${note?'<small>'+E(note)+'</small>':''}</fieldset>`;
    };
    const sections=[
      group('文献信息',key=>!journalKeys.includes(key)&&Object.hasOwn(labels,key)),
      group('引用数与期刊指标',key=>defaults.includes(key)||['wosIndex','jcrYear','jcrRanks'].includes(key)),
      group('期刊名称与刊号',key=>extra.includes(key)&&/^(journal|print|electronic)/.test(key)),
      group('开放获取期刊 · DOAJ',key=>extra.includes(key)&&key.startsWith('doaj'),
        '按需下载公开目录，仅覆盖匹配的 DOAJ 期刊。费用请以期刊官网为准。'),
      group('标签组',key=>!Object.hasOwn(labels,key))
    ].join('');
    runtime.modal('显示列',`<form id="catalog-columns">${sections}<div class="modal-actions"><button>保存显示列</button></div></form>`,dialog=>{
      dialog.querySelector('form').onsubmit=event=>{
        event.preventDefault();
        const selected=new Set(['title',...new FormData(event.target).getAll('column')]);
        const columns=[...selected].filter(key=>!journalKeys.includes(key));
        const saved=runtime.ui.libraryPreferences?.columns||[];
        const standardChanged=columns.length!==saved.length||saved.some(key=>!selected.has(key));
        const updated=journalKeys.filter(key=>selected.has(key));
        run(async()=>{
          if(standardChanged)await execute({type:'preferences.set',preferences:{columns}},revision);
          if(metricsEnabled&&window.BrevessJournalMetrics&&updated.join()!==journalColumns.join()){
            await chrome.storage.local.set({[journalPreference]:updated});
            journalColumns=updated;
          }
          dialog.close();
          if(standardChanged)await runtime.loadGlobalLibrary();
          else runtime.renderLibraryView();
        });
      };
    });
  }
  function groupsDialog(){
    const runtime=rt(),revision=runtime.ui.catalogRevision;
    runtime.modal('标签组与标签',`<div class="catalog-group-editor">${groups().map(group=>`<section data-catalog-group="${E(group.id)}"><div class="actions"><input data-group-name aria-label="标签组名称" value="${E(group.name)}"><select data-group-mode aria-label="标签选择方式"><option value="single" ${group.mode==='single'?'selected':''}>单选</option><option value="multiple" ${group.mode==='multiple'?'selected':''}>多选</option></select><button data-group-save>保存组</button><button data-group-toggle>${group.removedAt?'恢复组':'移除组'}</button></div>${group.tags.map(tag=>`<div class="actions" data-catalog-tag="${E(tag.id)}"><input data-tag-name aria-label="标签名称" value="${E(tag.name)}"><button data-tag-save>保存标签</button><button data-tag-toggle>${tag.removedAt?'恢复':'移除'}</button></div>`).join('')}<div class="actions"><input data-new-tag placeholder="新标签名称" aria-label="新标签名称"><button data-tag-add ${group.removedAt?'disabled':''}>添加标签</button></div></section>`).join('')}<section><input id="catalog-new-group" placeholder="新标签组名称" aria-label="新标签组名称"><button data-group-add>新增标签组</button></section><p data-catalog-error role="alert"></p></div>`,dialog=>{
      dialog.onclick=event=>{const button=event.target.closest('button');if(!button||button.hasAttribute('data-close'))return;const section=button.closest('[data-catalog-group]'),group=groups().find(g=>g.id===section?.dataset.catalogGroup),tag=group?.tags.find(t=>t.id===button.closest('[data-catalog-tag]')?.dataset.catalogTag);let command;
        if(button.hasAttribute('data-group-add'))command={type:'group.create',name:dialog.querySelector('#catalog-new-group').value,mode:'single'};
        if(button.hasAttribute('data-group-save'))command={type:'group.update',groupId:group.id,name:section.querySelector('[data-group-name]').value,mode:section.querySelector('[data-group-mode]').value};
        if(button.hasAttribute('data-group-toggle'))command={type:group.removedAt?'group.restore':'group.remove',groupId:group.id};
        if(button.hasAttribute('data-tag-add'))command={type:'tag.create',groupId:group.id,name:section.querySelector('[data-new-tag]').value};
        if(button.hasAttribute('data-tag-save'))command={type:'tag.update',groupId:group.id,tagId:tag.id,name:button.closest('[data-catalog-tag]').querySelector('[data-tag-name]').value};
        if(button.hasAttribute('data-tag-toggle'))command={type:tag.removedAt?'tag.restore':'tag.remove',groupId:group.id,tagId:tag.id};
        if(command){button.disabled=true;run(async()=>{try{await execute(command,revision);await runtime.loadGlobalLibrary();groupsDialog();}catch(error){dialog.querySelector('[data-catalog-error]').textContent=error.code||error.message;button.disabled=false;}});}
      };
    });
  }
  // Capture only catalog controls so row navigation cannot consume a checkbox click.
  document.addEventListener('click',event=>{
    const target=event.target.closest?.('[data-catalog-pick],[data-catalog-select-all],[data-catalog-sort],[data-catalog-batch-remove]');
    if(!target||!rt())return;
    event.stopImmediatePropagation();const runtime=rt(),ui=runtime.ui;ui.catalogSelection ||= new Map();
    if(target.hasAttribute('data-catalog-pick')){const id=target.dataset.catalogPick,entry=ui.libraryEntries.find(e=>e.id===id);if(target.checked&&entry)ui.catalogSelection.set(id,entry);else ui.catalogSelection.delete(id);runtime.renderLibraryView();}
    else if(target.hasAttribute('data-catalog-select-all')){for(const entry of ui.libraryEntries){if(target.checked)ui.catalogSelection.set(entry.id,entry);else ui.catalogSelection.delete(entry.id);}runtime.renderLibraryView();}
    else if(defaults.includes(target.dataset.catalogSort)){
      const byQuartile=target.dataset.catalogSort==='jcrQuartile';
      const key=target.dataset.catalogSort==='citationCount'?'cites':'if';
      const first=byQuartile?'q-asc':key+'-desc', second=byQuartile?'q-desc':key+'-asc';
      const sort=document.getElementById('library-view-sort');
      sort.value=sort.value===first?second:first;
      sort.dispatchEvent(new Event('change',{bubbles:true}));
    }
    else if(target.hasAttribute('data-catalog-sort')){const field=target.dataset.catalogSort;ui.catalogHeaderSort={field,direction:ui.catalogHeaderSort?.field===field&&ui.catalogHeaderSort.direction==='asc'?'desc':'asc'};ui.libraryPage=1;run(runtime.loadGlobalLibrary);}
    else if(!ui.catalogBatchBusy){const selected=[...ui.catalogSelection.values()];if(!selected.length||!confirm('从总库删除选中的 '+selected.length+' 个条目？原文和已有课题引用保留，可在“含已移除”中恢复。'))return;
      ui.catalogBatchBusy=true;target.disabled=true;run(async()=>{let completed=0;try{for(const entry of selected){const owner=await ensureEntry(entry);await execute({type:'entry.remove',entryId:owner.entryId},owner.revision);ui.catalogSelection.delete(entry.id);completed++;}runtime.toast('已删除 '+completed+' 个条目');}catch(error){runtime.toast('已删除 '+completed+' 个；其余保留。'+(error.code||error.message));}finally{ui.catalogBatchBusy=false;await runtime.loadGlobalLibrary();}});
    }
  },true);
  document.addEventListener('change',event=>{if(event.target.id==='library-view-sort'&&rt())rt().ui.catalogHeaderSort=null;},true);
  document.addEventListener('click',event=>{
    const clear=event.target.closest('[data-library-legacy-clear]'),remove=event.target.closest('[data-library-legacy-remove]');
    if(rt()&&(clear||remove)){rt().ui.libraryLegacyTags=clear?[]:(rt().ui.libraryLegacyTags||[]).filter(tag=>tag!==remove.dataset.libraryLegacyRemove);changeLegacyTags();return;}
    const button=event.target.closest('[data-catalog-action]');if(!button||!rt())return;
    const action=button.dataset.catalogAction,entry=active();
    if(action==='new')editDialog();
    else if(action==='edit'&&entry)editDialog(entry);
    else if(action==='columns')columnsDialog();
    else if(action==='groups')groupsDialog();
    else if(action==='removed'){rt().ui.libraryIncludeRemoved=!rt().ui.libraryIncludeRemoved;rt().ui.libraryPage=1;run(rt().loadGlobalLibrary);}
    else if(['remove','restore'].includes(action)&&entry){
      if(action==='remove'&&!confirm('从总库移除此条目？原文、缓存和已有课题引用会保留，可在“含已移除”中恢复。'))return;
      run(async()=>{const owner=await ensureEntry(entry);await execute({type:'entry.'+action,entryId:owner.entryId},owner.revision);await rt().loadGlobalLibrary();});
    }
    else window.dispatchEvent(new CustomEvent('brevess-catalog-action',{detail:{action,entry}}));
  });
  document.addEventListener('change',event=>{
    const legacyChoice=event.target.closest('[data-library-legacy-choice]'),legacyMode=event.target.closest('[data-library-legacy-mode]');
    if(rt()&&(legacyChoice||legacyMode)){
      if(legacyChoice){const tags=rt().ui.libraryLegacyTags||[];if(!legacyChoice.value||tags.includes(legacyChoice.value))return;rt().ui.libraryLegacyTags=[...tags,legacyChoice.value];}
      if(legacyMode)rt().ui.libraryLegacyTagMode=legacyMode.value==='all'?'all':'any';changeLegacyTags();return;
    }
    const select=event.target.closest('[data-catalog-tags]');if(select&&active()){
      const entry=active(),groupId=select.dataset.catalogTags,tagIds=[...select.selectedOptions].map(option=>option.value).filter(Boolean),revision=rt().ui.catalogRevision;select.disabled=true;
      run(async()=>{try{const owner=await ensureEntry(entry,revision);await execute({type:'entry.tags.set',entryId:owner.entryId,groupId,tagIds},owner.revision);await rt().loadGlobalLibrary();}finally{select.disabled=false;}});
    }
    if(['library-query-field','library-query-operator','library-query-group'].includes(event.target.id)){
      rt().ui.libraryQueryField=document.getElementById('library-query-field').value;rt().ui.libraryQueryOperator=document.getElementById('library-query-operator').value;rt().ui.libraryQueryGroup=document.getElementById('library-query-group').value;document.getElementById('library-query-group').hidden=rt().ui.libraryQueryField!=='tags';
    }
  });
  document.addEventListener('keydown',event=>{if(event.key==='Enter'&&event.target.id==='library-view-query'){event.preventDefault();document.querySelector('[data-action="library-view-search"]')?.click();}});
  window.BrevessLibraryCatalogUI={table,detail,ensureEntry,execute,tagFilter};
})();


;/* native/workbench/library-source-controls.js */
(function attach(root, factory) {
  const common = typeof module === 'object' && module.exports;
  const api = factory(common ? require('../core/local-library-tags.js') : root.SciLLM);
  if (common) module.exports = api;
  root.BrevessLibrarySourceControls = Object.assign(root.BrevessLibrarySourceControls || {}, api);
  if (!common && root.document) {
    let controls;
    root.addEventListener('brevess-catalog-detail', event => {
      controls ||= api.createLibrarySourceControls({ document: root.document, window: root,
        sendMessage: message => root.chrome?.runtime?.sendMessage ? root.chrome.runtime.sendMessage(message)
          : Promise.reject(Object.assign(new Error('扩展未连接，仅可预览。'), { code: 'LIBRARY_SOURCE_RUNTIME_UNAVAILABLE' })),
        getURL: path => root.chrome?.runtime?.getURL?.(path) || new URL('../' + path, root.location.href).href,
        runtimeAvailable: typeof root.chrome?.runtime?.sendMessage === 'function',
        onSaved: () => root.__workbenchRuntime?.loadGlobalLibrary?.() });
      controls.mount(event.detail?.entry, root.document.querySelector('.catalog-detail-actions'));
    });
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function factory(tagsApi) {
  'use strict';
  const fail = code => { throw Object.assign(new Error(code), { code }); };
  function eligibleLibrarySource(source) {
    return !!source && source.inventoryOnly !== true && source.tagState !== 'aggregate' &&
      /^workspace:[a-f0-9]{64}$/u.test(source.workspaceId || '') && Number.isSafeInteger(source.workspaceGeneration) && source.workspaceGeneration >= 1;
  }
  function requireSource(source) { if (!eligibleLibrarySource(source)) fail('LIBRARY_SOURCE_IDENTITY_INVALID'); return source; }
  function librarySourceDirectoryUrl(source, getURL) {
    requireSource(source);
    return getURL(`options.html#page=storage&libraryDirectory=${encodeURIComponent(source.workspaceId)}`);
  }
  function createLibrarySourceService({ sendMessage } = {}) {
    if (typeof sendMessage !== 'function' || !tagsApi?.normalizeLocalLibraryTagsAsset) fail('LIBRARY_SOURCE_SERVICE_UNAVAILABLE');
    const path = tagsApi.LOCAL_LIBRARY_TAGS_ASSET_PATH;
    async function response(message) {
      const result = await sendMessage(message);
      if (result?.success !== true) throw Object.assign(new Error(result?.error?.message || '工作区请求未确认'), { code: result?.error?.code || 'LIBRARY_SOURCE_REQUEST_UNCONFIRMED' });
      return result.data;
    }
    async function readTags(source) {
      requireSource(source);
      const data = await response({ type: 'ARTICLE_WORKSPACE_GET_ASSET', workspaceId: source.workspaceId, relativePath: path });
      if (data?.workspaceGeneration !== source.workspaceGeneration) fail('WORKSPACE_GENERATION_CONFLICT');
      if (data.found === false && data.asset === null) return { generation: source.workspaceGeneration, revision: 0, contentHash: '', tags: [] };
      const asset = data.asset;
      if (data.found !== true || !asset || asset.relativePath !== path || !Number.isSafeInteger(asset.revision) || asset.revision < 1 ||
          typeof asset.contentHash !== 'string' || !asset.contentHash || asset.contentHash.length > 200) fail('LIBRARY_SOURCE_TAG_BASE_INVALID');
      const content = tagsApi.normalizeLocalLibraryTagsAsset(asset.content, { workspaceId: source.workspaceId });
      return { generation: source.workspaceGeneration, revision: asset.revision, contentHash: asset.contentHash, tags: [...content.tags] };
    }
    async function saveTags(source, base, tags) {
      requireSource(source);
      if (!base || base.generation !== source.workspaceGeneration || !Number.isSafeInteger(base.revision) || base.revision < 0 ||
          typeof base.contentHash !== 'string' || base.contentHash.length > 200 || (base.revision > 0 ? !base.contentHash : base.contentHash !== '')) fail('LIBRARY_SOURCE_TAG_BASE_INVALID');
      const content = tagsApi.normalizeLocalLibraryTagsAsset({ schemaVersion: 1, workspaceId: source.workspaceId, tags }, { workspaceId: source.workspaceId });
      const data = await response({ type: 'ARTICLE_WORKSPACE_SAVE_ASSET', workspaceId: source.workspaceId,
        workspaceGeneration: base.generation, relativePath: path, content, expectedRevision: base.revision,
        expectedContentHash: base.contentHash, createOnly: base.revision === 0 });
      if (data?.saved !== true || !Number.isSafeInteger(data.asset?.revision) || data.asset.revision <= base.revision ||
          typeof data.asset.contentHash !== 'string' || !data.asset.contentHash || data.asset.contentHash.length > 200 ||
          data.asset.relativePath !== undefined && data.asset.relativePath !== path) fail('TAG_SAVE_UNVERIFIED');
      return data;
    }
    return { readTags, saveTags };
  }
  function createLibrarySourceTagDraft(source, { service, onChange = () => {}, onSaved = () => {} } = {}) {
    requireSource(source);
    const owner = { workspaceId: source.workspaceId, workspaceGeneration: source.workspaceGeneration, title: String(source.title || source.fileName || '原文版本') };
    const state = { source: owner, base: null, tags: [], input: '', backups: [], latest: null, busy: false, blocked: true, closed: false, status: '' };
    const changed = () => onChange(state);
    const editable = () => { if (state.closed || state.busy) fail('LIBRARY_SOURCE_EDITOR_BUSY'); };
    const dirty = () => !!state.input || JSON.stringify(state.tags) !== JSON.stringify(state.base?.tags || []);
    function setInput(value) { editable(); state.input = String(value); }
    function addInput() {
      editable(); if (!state.input) return;
      const tags = tagsApi.normalizeLocalLibraryTags([...state.tags, state.input]);
      state.tags = [...tags]; state.input = ''; state.status = '有未保存的旧标签修改。'; changed();
    }
    function removeTag(tag) { editable(); state.tags = state.tags.filter(value => value !== tag); state.status = '有未保存的旧标签修改。'; changed(); }
    async function readLatest(initial = false) {
      editable(); state.busy = true; state.latest = null; state.status = '正在校验已保存旧标签…'; changed();
      try {
        const base = await service.readTags(owner);
        if (initial && !state.base && !dirty()) { state.base = base; state.tags = [...base.tags]; state.blocked = false; state.status = base.revision ? '已读取本机旧标签。' : '本来源尚无旧标签。'; }
        else { state.latest = base; state.blocked = true; state.status = '草稿仍保留；请核对最新旧标签，再明确选择是否重新编辑。'; }
        return base;
      } catch (error) { state.blocked = true; state.status = `旧标签无法校验（${error.code || '读取未确认'}），禁止覆盖，草稿保留。`; throw error; }
      finally { state.busy = false; changed(); }
    }
    function adoptLatest() {
      editable(); if (!state.latest) fail('LIBRARY_SOURCE_TAG_BASE_INVALID');
      if (dirty()) state.backups.push({ tags: [...state.tags], input: state.input });
      state.base = state.latest; state.tags = [...state.latest.tags]; state.input = ''; state.latest = null; state.blocked = false;
      state.status = '已采用最新旧标签；可重新增删后保存。'; changed();
    }
    async function save() {
      editable(); if (state.blocked || !state.base) fail('LIBRARY_SOURCE_TAG_BASE_INVALID'); addInput();
      const pendingTags = [...state.tags]; state.busy = true; state.status = '正在保存旧标签…'; changed();
      let result;
      try {
        result = await service.saveTags(owner, state.base, pendingTags);
        state.base = { ...state.base, revision: result.asset.revision, contentHash: result.asset.contentHash, tags: pendingTags };
        state.status = result.directoryPersisted ? '旧标签已保存到本机并同步到目录。' : '旧标签已保存到本机；目录同步尚未完成。';
      } catch (error) {
        state.blocked = true; state.latest = null;
        state.status = /CONFLICT/u.test(error.code || '') ? '保存冲突：另一页面或工作区版本已改变。草稿保留，请读取最新标签后重新编辑。'
          : '保存未确认。草稿保留，请读取最新标签确认后重新编辑；不会自动重试覆盖。';
        throw error;
      } finally { state.busy = false; changed(); }
      // A view refresh failure must not turn a confirmed successful save into an ambiguous write.
      try { await onSaved(result, owner); } catch (_) { state.status += ' 列表刷新未完成，请稍后刷新。'; changed(); }
      return result;
    }
    function close(confirmDiscard = () => false) {
      if (state.busy || dirty() && !confirmDiscard()) return false;
      state.closed = true; changed(); return true;
    }
    return { state, dirty, setInput, addInput, removeTag, readLatest, adoptLatest, save, close };
  }
  function createLibrarySourceControls({ document, window = globalThis, sendMessage, getURL, onSaved, runtimeAvailable = true } = {}) {
    const service = createLibrarySourceService({ sendMessage });
    let current = null, editorPanel = null, root = null;
    const element = (tag, content) => { const node = document.createElement(tag); if (content !== undefined) node.textContent = content; return node; };
    const button = (label, action) => { const node = element('button', label); node.type = 'button'; node.addEventListener('click', action); return node; };
    function attachEditor() { const mount = root?.querySelector('[data-library-source-editor]'); if (mount && editorPanel) mount.append(editorPanel); }
    function openTags(source) {
      if (!runtimeAvailable) fail('LIBRARY_SOURCE_RUNTIME_UNAVAILABLE');
      requireSource(source);
      if (current && !current.state.closed) {
        if (current.state.source.workspaceId === source.workspaceId && current.state.source.workspaceGeneration === source.workspaceGeneration || current.state.busy || current.dirty()) {
          if (current.state.source.workspaceId !== source.workspaceId) current.state.status = '请先保存或关闭当前来源的旧标签草稿，再编辑其他来源。';
          attachEditor(); render(); input?.focus(); return current;
        }
      }
      editorPanel = element('section'); editorPanel.className = 'catalog-source-tag-editor'; editorPanel.dataset.i18nIgnore = '';
      current = createLibrarySourceTagDraft(source, { service, onChange: () => render(), onSaved });
      buildEditor(); attachEditor(); current.readLatest(true).catch(() => {}); return current;
    }
    let input, status, chips, save, refresh, close, add, latest, adopt, backup;
    function buildEditor() {
      const source = current.state.source;
      const heading = element('h4', `来源旧标签 · ${source.title}`), identity = element('small', '已绑定此本机文献来源');
      const help = element('p', '旧标签只属于这个来源工作区，与总库标签组分别保存。Enter 添加，最多 32 个，每个最多 80 字。');
      chips = element('div'); chips.className = 'actions';
      input = element('input'); input.autocomplete = 'off'; input.setAttribute('aria-label', '新旧标签'); input.dataset.sourceTagInput = '';
      input.addEventListener('input', () => { current.setInput(input.value); });
      const addInput = () => { try { current.setInput(input.value); current.addInput(); } catch (_) { status.textContent = '标签无效：最多 32 个，每个 1–80 字；输入已保留。'; } };
      input.addEventListener('keydown', event => { if (event.key === 'Enter' && !event.isComposing) { event.preventDefault(); addInput(); } });
      add = button('添加', addInput);
      status = element('p'); status.setAttribute('role', 'status'); status.setAttribute('aria-live', 'polite'); status.dataset.sourceTagStatus = '';
      save = button('保存旧标签', () => { try { current.setInput(input.value); current.save().catch(error => {
        if (error.code === 'LOCAL_LIBRARY_TAGS_INVALID') status.textContent = '标签无效：最多 32 个，每个 1–80 字；输入已保留。';
      }); } catch (_) {} });
      refresh = button('读取最新标签', () => current.readLatest(false).catch(() => {}));
      close = button('关闭', () => { if (current.close(() => window.confirm('放弃当前来源未保存的旧标签草稿？'))) { editorPanel.remove(); editorPanel = null; current = null; } });
      const actions = element('div'); actions.className = 'actions'; actions.append(save, refresh, close);
      latest = element('p'); adopt = button('采用最新标签，重新编辑', () => current.adoptLatest());
      const backupLabel = element('label', '未保存草稿备份（供复制，不自动覆盖新版本）');
      backup = element('textarea'); backup.readOnly = true; backup.setAttribute('aria-label', '旧标签草稿备份'); backup.dataset.sourceTagBackup = ''; backupLabel.append(backup);
      editorPanel.append(heading, identity, help, chips, input, add, status, actions, latest, adopt, backupLabel);
      render();
    }
    function render() {
      if (!current || !editorPanel || !status) return;
      const state = current.state;
      input.value = state.input; status.textContent = state.status;
      [input, add, close, refresh].forEach(node => { node.disabled = state.busy; }); save.disabled = state.busy || state.blocked;
      chips.replaceChildren(...state.tags.map(tag => { const control = button(`${tag} ×`, () => current.removeTag(tag)); control.disabled = state.busy; return control; }));
      latest.hidden = adopt.hidden = !state.latest; latest.textContent = state.latest ? `最新旧标签：${state.latest.tags.join('、') || '无'}` : '';
      adopt.disabled = state.busy; backup.parentNode.hidden = !state.backups.length; backup.value = state.backups.map(value => JSON.stringify(value)).join('\n\n');
    }
    function mount(entry, container) {
      root = container; if (!root || !entry) return;
      const nodes = root.querySelectorAll('[data-catalog-source-index]');
      nodes.forEach(node => {
        const index = Number(node.dataset.catalogSourceIndex), source = entry.sourceDocuments?.[index], target = node.querySelector('[data-library-source-controls]');
        if (!target) return; target.replaceChildren();
        if (!Number.isSafeInteger(index) || index < 0 || !eligibleLibrarySource(source)) {
          target.append(element('small', '此来源没有可校验的本机工作区；旧标签与目录操作不可用。')); return;
        }
        const edit = button(source.tagState === 'invalid' ? '旧标签异常 · 查看' : '编辑来源旧标签', () => openTags(source));
        edit.disabled = !runtimeAvailable;
        edit.dataset.librarySourceEditTags = ''; edit.setAttribute('aria-label', `编辑 ${source.title || '本来源'} 的旧标签`);
        const directory = element('a', '打开文件夹…'); directory.className = 'btn';
        if (runtimeAvailable) directory.href = librarySourceDirectoryUrl(source, getURL); else directory.setAttribute('aria-disabled', 'true');
        directory.target = '_blank'; directory.rel = 'noopener noreferrer'; directory.title = '到本地保存设置核对来源并确认打开文件夹'; directory.dataset.librarySourceDirectory = '';
        target.append(edit, directory);
        if (!runtimeAvailable) target.append(element('small', '扩展未连接，仅可预览；旧标签与目录操作不可用。'));
      });
      attachEditor();
    }
    const beforeUnload = event => { if (current && (current.dirty() || current.state.busy)) { event.preventDefault(); event.returnValue = ''; } };
    window.addEventListener?.('beforeunload', beforeUnload);
    return { mount, openTags, getDraft: () => current,
      destroy() { if (current && (current.dirty() || current.state.busy)) return false; window.removeEventListener?.('beforeunload', beforeUnload); editorPanel?.remove(); current = null; return true; } };
  }
  return { eligibleLibrarySource, librarySourceDirectoryUrl, createLibrarySourceService, createLibrarySourceTagDraft, createLibrarySourceControls };
});

