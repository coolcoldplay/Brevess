
;/* native/core/library-source-actions.js */
(function(root,factory){const api=factory(typeof module==='object'&&module.exports?require('./pdf-workspace.js'):root.SciLLM||{});if(typeof module==='object'&&module.exports)module.exports=api;Object.assign(root.SciLLM||={},api);})(globalThis,function(pdf){
  'use strict';
  function libraryOnlineUrl(value){
    try{const url=new URL(String(value||''));return ['http:','https:'].includes(url.protocol)&&!url.username&&!url.password?url.href:'';}catch{return '';}
  }
  function libraryOriginalReaderUrl(value,{getURL}={}){
    if(typeof getURL!=='function')return libraryOnlineUrl(value);
    try{
      const source=new URL(String(value||''));
      if(source.username||source.password)return '';
      const local=pdf.withLocalPdfWorkspaceSource?.(getURL('pdf-reader.html'),source.href);
      if(local)return local;
      let pathname=source.pathname;try{pathname=decodeURIComponent(pathname);}catch{return '';}
      const ordinaryPdf=source.protocol==='file:'&&!source.host&&!source.search&&!source.hash&&!/[\u0000-\u001f\u007f]/u.test(pathname)&&/\.pdf$/iu.test(pathname);
      if(ordinaryPdf||libraryOnlineUrl(source.href)&&pdf.isLikelyPdfUrl?.(source.href))return pdf.createPdfReaderUrl?.(getURL,source.href)||'';
      return libraryOnlineUrl(source.href);
    }catch{return '';}
  }
  function describeLibrarySource(source={},options={}){
    const imported=source.inventoryOnly===true,kind=source.sourceKind==='pdf'?'pdf':'html';
    const raw=source.url||source.canonicalUrl||source.sourceUrl||'';
    const localPdf=!imported&&kind==='pdf'?libraryOriginalReaderUrl(raw,options):'';
    const offline=!imported&&source.hasOfflineSnapshot===true&&typeof source.workspaceId==='string'&&source.workspaceId&&typeof options.getURL==='function'
      ?options.getURL('offline-reader.html?workspaceId='+encodeURIComponent(source.workspaceId)):'';
    const online=libraryOnlineUrl(raw)||libraryOnlineUrl(source.publisherUrl)||'';
    const links=[];
    if(offline)links.push({kind:'offline-html',label:'本地 HTML',url:offline});
    if(localPdf&&new URL(raw).protocol==='file:')links.push({kind:'local-pdf',label:'本地 PDF',url:localPdf});
    if(online)links.push({kind:'online',label:'在线原文',url:kind==='pdf'?libraryOriginalReaderUrl(online,options):online});
    const state=imported?'inventory-only':offline?(source.offlineSnapshotStatus==='complete'?'complete':source.offlineSnapshotStatus==='partial'?'partial':'unknown'):links.some(link=>link.kind==='local-pdf')?'local-pdf':'missing';
    const status={
      'inventory-only':'来源设备的附件清单，原件未导入本机',complete:'本地 HTML 与阅读图片已保存',partial:'本地 HTML 部分资源未保存',unknown:'本地 HTML 的资源完整度未记录','local-pdf':'本地 PDF 入口；打开时核验原件是否可用',missing:'尚无本机原件，可使用在线原文或添加附件'
    }[state];
    const latestAttempt=state==='complete'&&source.lastSaveAttemptStatus==='partial'?'；最近一次保存未完成，当前打开的是此前完整快照':'';
    return {kind,state,status:status+latestAttempt,links,workspaceId:imported?'':source.workspaceId||'',workspaceGeneration:imported?null:source.workspaceGeneration??null};
  }
  return {libraryOnlineUrl,libraryOriginalReaderUrl,describeLibrarySource};
});


;/* native/core/pdf-panel-evidence.js */
/* PDF artwork is addressed by the SHA-256 of its original bytes. The index
 * stores page-space geometry and author text. Pixels are rendered on demand. */
(() => {
  const revision = 'panel-extract-8f90c70-3';
  const hashPattern = /^[a-f0-9]{64}$/;
  function open() {
    return new Promise((resolve, reject) => {
      const request = indexedDB.open('brevess-pdf-panel-evidence-v1', 1);
      request.onupgradeneeded = () => {
        request.result.createObjectStore('papers', {keyPath:'hash'});
        request.result.createObjectStore('figures', {keyPath:['hash','key']})
          .createIndex('paper', 'hash');
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  }
  async function transaction(names, mode, work) {
    const db = await open();
    try {
      return await new Promise((resolve, reject) => {
        const tx = db.transaction(names, mode);
        let result;
        tx.oncomplete = () => resolve(result);
        tx.onerror = tx.onabort = () => reject(tx.error || new Error('Panel 索引写入失败'));
        work(tx, value => { result = value; });
      });
    } finally { db.close(); }
  }
  function figureId(rec) {
    const prefix = {main:'figure-',supp:'figure-s',ed:'figure-ed'}[rec.kind];
    return prefix && Number.isInteger(rec.n) ? prefix + rec.n : '';
  }
  function key(rec) {
    return rec.brevessKey || (figureId(rec) || rec.kind + '-' + rec.page) + '/' + (rec.captionPage || rec.page);
  }
  async function read(hash) {
    if (!hashPattern.test(hash)) throw new Error('PDF 文档标识无效');
    return transaction(['papers','figures'], 'readonly', (tx, done) => {
      const rows = {complete:false, figures:[]};
      tx.objectStore('papers').get(hash).onsuccess = e => {
        rows.complete = e.target.result?.revision === revision; done(rows);
      };
      tx.objectStore('figures').index('paper').getAll(hash).onsuccess = e => {
        rows.figures = e.target.result.filter(r => r.revision === revision || (r.edit && (r.restore || r.galleryEdit))); done(rows);
      };
    });
  }
  async function put(hash, row, manual, expectedEdit) {
    if (!hashPattern.test(hash) || !row.key) throw new Error('无法绑定 PDF 原图');
    const saved = await transaction(['figures'], 'readwrite', (tx, done) => {
      const s = tx.objectStore('figures');
      s.get([hash,row.key]).onsuccess = e => {
        const prev = e.target.result;
        if (prev?.edit && (!manual || (expectedEdit || '') !== prev.edit)) {
          done(manual ? null : prev); return;
        }
        const record = {...row, hash, revision, edit:manual ? crypto.randomUUID() : ''};
        s.put(record); done(record);
      };
    });
    if (!saved) throw new Error('另一标签页已保存这幅图的新校正，请重新打开核对');
    return saved;
  }
  async function complete(hash) {
    if (hashPattern.test(hash)) await transaction(['papers'],'readwrite',tx =>
      tx.objectStore('papers').put({hash,revision}));
  }
  async function remove(hash) {
    if (!hashPattern.test(hash)) return;
    await transaction(['papers','figures'],'readwrite',tx => {
      tx.objectStore('papers').delete(hash);
      tx.objectStore('figures').index('paper').openKeyCursor(hash).onsuccess = e => {
        const cursor = e.target.result;
        if (cursor) { tx.objectStore('figures').delete(cursor.primaryKey); cursor.continue(); }
      };
    });
  }
  function find(catalog, figure, label) {
    const hits = [];
    for (const row of catalog?.figures || []) {
      if (row.figureId !== figure) continue;
      for (const panel of row.panels) {
        if (panel.label.toUpperCase() === String(label).toUpperCase()) hits.push({row,panel});
      }
    }
    return hits.length === 1 ? hits[0] : null;
  }
  function pageRect(box, figure, pixels, page) {
    if (![box,figure].every(r => r?.length === 4 && r.every(Number.isFinite)) ||
        ![pixels,page].every(r => r?.length === 2 && r.every(v => Number.isFinite(v) && v > 0))) return null;
    const scaleX = (figure[2] - figure[0]) / pixels[0];
    const scaleY = (figure[3] - figure[1]) / pixels[1];
    const x = Math.max(0,(figure[0] + box[0] * scaleX) / page[0]);
    const y = Math.max(0,(figure[1] + box[1] * scaleY) / page[1]);
    const width = Math.min(1,(figure[0] + box[2] * scaleX) / page[0]) - x;
    const height = Math.min(1,(figure[1] + box[3] * scaleY) / page[1]) - y;
    return width > 0 && height > 0 ? {x,y,width,height} : null;
  }
  // Manual edits use normalized rectangles relative to the whole panel crop.
  // Use rectangle differences so two inclusions may be disjoint or form an L.
  function validCuts(cuts = []) {
    return Array.isArray(cuts) && cuts.length <= 256 && cuts.every(r => r &&
      [r.x,r.y,r.width,r.height].every(Number.isFinite) && r.x >= 0 && r.y >= 0 &&
      r.width > 0 && r.height > 0 && r.x + r.width <= 1.000001 && r.y + r.height <= 1.000001);
  }
  function validOutline(polygon, additions = []) {
    if (!validCuts(additions)) return false;
    if (polygon == null) return additions.length === 0;
    if (!Array.isArray(polygon) || polygon.length < 3 || polygon.length > 1024 ||
        !polygon.every(p => p && [p.x,p.y].every(n => Number.isFinite(n) && n >= 0 && n <= 1))) return false;
    let area = 0;
    polygon.forEach((p, i) => {
      const q = polygon[(i+1) % polygon.length];
      area += p.x*q.y - q.x*p.y;
    });
    return Math.abs(area) > 1e-8;
  }
  function lassoRegion(points) {
    if (points.length < 3) throw Error('请沿 Panel 外缘拖动，围出需要保留的区域。');
    const xs = points.map(p => p.x), ys = points.map(p => p.y);
    const x = Math.min(...xs), y = Math.min(...ys);
    const rect = {x, y, width:Math.max(...xs)-x, height:Math.max(...ys)-y};
    const polygon = points.map(p => ({x:(p.x-x)/rect.width, y:(p.y-y)/rect.height}));
    if (!validOutline(polygon)) throw Error('套索没有围出有效面积，请重新框选。');
    return {rect, polygon, cuts:[]};
  }
  function insideOutline(mask, x, y) {
    if (!mask?.polygon || mask.additions?.some(r => x>=r.x && x<=r.x+r.width && y>=r.y && y<=r.y+r.height)) return true;
    let inside = false;
    for (let i=0, j=mask.polygon.length-1; i<mask.polygon.length; j=i++) {
      const a=mask.polygon[i], b=mask.polygon[j];
      if ((a.y>y)!==(b.y>y) && x<(b.x-a.x)*(y-a.y)/(b.y-a.y)+a.x) inside=!inside;
    }
    return inside;
  }
  function sameRect(a,b) {
    return a && b && ['x','y','width','height'].every(k => Math.abs(a[k]-b[k]) < 1e-7);
  }
  function project(rect, frame) {
    return {x:frame.x + rect.x*frame.width, y:frame.y + rect.y*frame.height,
      width:rect.width*frame.width, height:rect.height*frame.height};
  }
  function relative(rect,frame) {
    return {x:Math.max(0,(rect.x-frame.x)/frame.width),y:Math.max(0,(rect.y-frame.y)/frame.height),
      width:rect.width/frame.width,height:rect.height/frame.height};
  }
  function subtract(a,b) {
    const right=a.x+a.width, bottom=a.y+a.height;
    const l=Math.max(a.x,b.x), t=Math.max(a.y,b.y), r=Math.min(right,b.x+b.width), d=Math.min(bottom,b.y+b.height);
    if (r<=l || d<=t) return [a];
    return [{x:a.x,y:a.y,width:a.width,height:t-a.y}, {x:a.x,y:d,width:a.width,height:bottom-d},
      {x:a.x,y:t,width:l-a.x,height:d-t}, {x:r,y:t,width:right-r,height:d-t}]
      .filter(rect => rect.width>1e-8 && rect.height>1e-8);
  }
  function editRegion(previous, rect, exclude) {
    if (!previous) return exclude ? null : {rect,cuts:[]};
    const old=previous.rect;
    if (exclude) {
      const clipped = {x:Math.max(old.x,rect.x), y:Math.max(old.y,rect.y)};
      clipped.width=Math.min(old.x+old.width,rect.x+rect.width)-clipped.x;
      clipped.height=Math.min(old.y+old.height,rect.y+rect.height)-clipped.y;
      if (clipped.width<=0 || clipped.height<=0) return previous;
      const cut=relative(clipped,old);
      const added=previous.cuts.reduce((parts,c) => parts.flatMap(p=>subtract(p,c)),[cut]);
      const cuts=[...previous.cuts,...added];
      if (cuts.reduce((area,c)=>area+c.width*c.height,0) >= 1-1e-8) throw Error('请至少保留一部分 Panel。');
      if (!validCuts(cuts)) throw Error('剪除区域过多，请重新框选。');
      return {...previous,cuts};
    }
    const x=Math.min(old.x,rect.x), y=Math.min(old.y,rect.y);
    const bounds={x,y,width:Math.max(old.x+old.width,rect.x+rect.width)-x,height:Math.max(old.y+old.height,rect.y+rect.height)-y};
    if (previous.polygon) {
      const polygon = previous.polygon.map(p => ({
        x:Math.min(1,Math.max(0,(old.x+p.x*old.width-x)/bounds.width)),
        y:Math.min(1,Math.max(0,(old.y+p.y*old.height-y)/bounds.height))
      }));
      const additions = [...(previous.additions || []).map(r => relative(project(r,old),bounds)), relative(rect,bounds)];
      const cuts = previous.cuts.flatMap(r => subtract(project(r,old),rect)).map(r => relative(r,bounds));
      if (!validOutline(polygon,additions) || !validCuts(cuts)) throw Error('选区过于复杂，请重新框选。');
      return {rect:bounds,polygon,additions,cuts};
    }
    const holes=[...subtract(bounds,old), ...previous.cuts.map(c=>project(c,old))];
    const cuts=holes.flatMap(h=>subtract(h,rect)).map(h=>relative(h,bounds));
    if (!validCuts(cuts)) throw Error('选区过于复杂，请重新框选。');
    return {rect:bounds,cuts};
  }
  function paintMask(ctx,mask,width,height) {
    if (mask?.width && mask.height && mask.hidden?.length) {
      const sx=width/mask.width, sy=height/mask.height;
      ctx.save();
      const fill = boxes => {
        for (const [x,y,right,bottom] of boxes) {
          const x0=Math.round(x*sx),y0=Math.round(y*sy);
          ctx.fillRect(x0,y0,Math.round(right*sx)-x0,Math.round(bottom*sy)-y0);
        }
      };
      ctx.fillStyle='rgb('+mask.paper.join(',')+')'; fill(mask.hidden);
      ctx.fillStyle='#fff'; fill(mask.white || []);
      ctx.restore();
    }
    if (mask?.polygon?.length) {
      ctx.save();
      ctx.beginPath();
      ctx.rect(0,0,width,height);
      mask.polygon.forEach((p,i) => ctx[i ? 'lineTo' : 'moveTo'](p.x*width,p.y*height));
      ctx.closePath();
      ctx.clip('evenodd');
      for (const r of mask.additions || []) {
        ctx.beginPath();
        ctx.rect(0,0,width,height);
        ctx.rect(r.x*width,r.y*height,r.width*width,r.height*height);
        ctx.clip('evenodd');
      }
      ctx.fillStyle='#fff';
      ctx.fillRect(0,0,width,height);
      ctx.restore();
    }
    if (mask?.cuts?.length) {
      ctx.save(); ctx.fillStyle='#fff';
      for (const c of mask.cuts) {
        const left=Math.round(c.x*width), top=Math.round(c.y*height);
        ctx.fillRect(left,top,Math.round((c.x+c.width)*width)-left,Math.round((c.y+c.height)*height)-top);
      }
      ctx.restore();
    }
  }
  async function renderCrop(page, rect, pageSize, edge, signal, thumbnail = false, mask) {
    const viewport = page.getViewport({scale:1});
    if (!Array.isArray(pageSize) || pageSize.length !== 2 ||
        !pageSize.every(Number.isFinite) || Math.abs(pageSize[0]-viewport.width) > .1 ||
        Math.abs(pageSize[1]-viewport.height) > .1) throw Error('PDF_PANEL_PAGE_SIZE_MISMATCH');
    if (!rect || ![rect.x,rect.y,rect.width,rect.height].every(Number.isFinite) ||
        rect.x < 0 || rect.y < 0 || rect.width <= 0 || rect.height <= 0 ||
        rect.x + rect.width > 1.00001 || rect.y + rect.height > 1.00001) throw Error('PDF_PANEL_BOUNDS_INVALID');
    const width = rect.width * viewport.width, height = rect.height * viewport.height;
    const forSlides = edge === 'journal-club';
    const preservePng = forSlides || edge === 'journal-scan';
    const scale = edge === 'journal-scan' ? Math.min(5,1600/Math.max(width,height)) : forSlides ? Math.min(600/72,8192/Math.max(width,height),Math.sqrt(24000000/(width*height))) : Math.min(5, Math.max(96,Math.min(1600,Number(edge)||1200))/Math.max(width,height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1,Math.ceil(width*scale));
    canvas.height = Math.max(1,Math.ceil(height*scale));
    let task;
    const abort = () => task?.cancel();
    signal?.addEventListener('abort',abort,{once:true});
    try {
      if (signal?.aborted) throw Error('PDF_PANEL_SOURCE_CHANGED');
      task = page.render({canvas,viewport:page.getViewport({scale}),background:'white',annotationMode:0,
        transform:[1,0,0,1,-rect.x*viewport.width*scale,-rect.y*viewport.height*scale]});
      await task.promise;
      paintMask(canvas.getContext('2d'),mask,canvas.width,canvas.height);
      let dataUrl = thumbnail ? canvas.toDataURL('image/jpeg',.82) : canvas.toDataURL('image/png');
      if (!preservePng && dataUrl.length > 2.6e6) dataUrl = canvas.toDataURL('image/jpeg',.88);
      if (!preservePng && dataUrl.length > 2.6e6) dataUrl = canvas.toDataURL('image/jpeg',.68);
      if (!preservePng && dataUrl.length > 2.6e6) throw Error('PDF_PANEL_IMAGE_TOO_LARGE');
      return {dataUrl,mediaType:dataUrl.slice(5,dataUrl.indexOf(';')),width:canvas.width,height:canvas.height};
    } finally {
      signal?.removeEventListener('abort',abort);
      canvas.width = canvas.height = 0;
    }
  }
  function references(question) {
    const out = [];
    const pattern = /(?:\b(extended\s+data|supplement(?:ary|al)?)\s+)?(?:\bfig(?:ure)?\.?|图)\s*(s?)\s*(\d+)\s*(?:的\s*)?(?:panels?\s+)?[（(]?\s*([a-z])(?=[)）\s.,:;，。？！、!?–—-]|[^\x00-\x7f]|$)/giu;
    const input = String(question || '');
    for (const m of input.matchAll(pattern)) {
      const series = /^extended/i.test(m[1]) ? 'ed' : m[1] || m[2] ? 's' : '';
      const figureId = 'figure-' + series + Number(m[3]);
      const add = label => {
        if (!out.some(x => x.figureId === figureId && x.label === label)) out.push({figureId,label});
      };
      let previous = m[4].toUpperCase();
      add(previous);
      let tail = input.slice(m.index+m[0].length);
      const next = /^\s*([–—-]|[,，、/&]|and\b|和|与|及)\s*([a-z])(?![a-z0-9])/iu;
      for (let n; (n = next.exec(tail)); tail = tail.slice(n[0].length)) {
        const last = n[2].toUpperCase();
        if (['–','—','-'].includes(n[1]) && last>previous)
          for (let c=previous.charCodeAt(0)+1;c<last.charCodeAt(0);c++) add(String.fromCharCode(c));
        add(last); previous = last;
      }
    }
    return out;
  }
  function attachmentId(hash,figure,label) {
    return hashPattern.test(hash) && /^figure-(?:ed|s)?\d+$/.test(figure) && /^[a-z0-9_-]{1,24}$/i.test(label)
      ? 'pdf-panel:'+hash+':'+figure+':'+label.toUpperCase() : '';
  }
  function applyArtworkPages(figures, catalog, hash) {
    for (const figure of figures || []) {
      if (figure.sourceFingerprint !== hash || figure.sourceExternal ||
          ['manifest','user-selection'].includes(figure.artworkPageEvidence)) continue;
      const matches = catalog.figures.filter(row => row.figureId === figure.figureId);
      const row = matches.length === 1 ? matches[0] : null;
      if (row?.verifiedPage && (figure.captionPageNumbers || [figure.pageNumber]).includes(row.captionPage)) {
        figure.artworkPageEvidence = 'verified-page-regions';
        figure.artworkPageNumbers = [row.page];
        figure.artworkCoverage = 'complete';
      } else if (figure.artworkPageEvidence === 'verified-page-regions' && figure.panelExtractPageIndex) {
        figure.artworkPageEvidence = 'caption-anchor-page';
        figure.artworkPageNumbers = [figure.pageNumber];
        figure.artworkCoverage = 'partial';
      } else continue;
      figure.panelExtractPageIndex = !!row?.verifiedPage;
    }
  }
  const api = {revision, figureId, key, read, put, complete, remove, find, pageRect, validCuts, validOutline, lassoRegion, insideOutline, sameRect, project, relative, editRegion, paintMask, renderCrop, references, attachmentId, applyArtworkPages};
  globalThis.SciLLM = Object.assign(globalThis.SciLLM || {}, {PdfPanelEvidence:api});
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})();


;/* native/core/pdf-source-store.js */
(function attach(root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.SciLLM = Object.assign(root.SciLLM || {}, api);
})(typeof globalThis !== 'undefined' ? globalThis : this, function factory() {
  function localPdfSourceHash(url) {
    try {
      const value = new URL(url);
      return value.protocol === 'file:' && !value.host
        ? /^\/brevess-local-pdf\/([a-f0-9]{64})\//u.exec(value.pathname)?.[1] || '' : '';
    } catch (_) { return ''; }
  }
  function requestResult(request) {
    return new Promise((resolve, reject) => {
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error || new Error('PDF_SOURCE_STORE_FAILED'));
    });
  }
  async function openStore() {
    const request = indexedDB.open('brevess-original-pdf-sources-v1', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('sources', { keyPath: 'hash' });
    return requestResult(request);
  }
  async function saveOriginalPdfSource(hash, blob, name) {
    if (!/^[a-f0-9]{64}$/u.test(hash) || !(blob instanceof Blob) || blob.size > 300 * 1024 * 1024) {
      throw new Error('PDF_SOURCE_INVALID');
    }
    const db = await openStore();
    try {
      await new Promise((resolve, reject) => {
        const transaction = db.transaction('sources', 'readwrite');
        transaction.oncomplete = resolve;
        transaction.onabort = transaction.onerror = () => reject(transaction.error || new Error('PDF_SOURCE_SAVE_FAILED'));
        transaction.objectStore('sources').put({ hash, blob, name: String(name || 'article.pdf').slice(0, 240), savedAt: Date.now() });
      });
    } finally { db.close(); }
  }
  async function loadOriginalPdfSource(hash) {
    if (!/^[a-f0-9]{64}$/u.test(hash)) return null;
    const db = await openStore();
    try { return await requestResult(db.transaction('sources', 'readonly').objectStore('sources').get(hash)) || null; }
    finally { db.close(); }
  }
  async function deleteOriginalPdfSource(hash) {
    if (!/^[a-f0-9]{64}$/u.test(hash)) return;
    const db = await openStore();
    try {
      await new Promise((resolve, reject) => {
        const transaction = db.transaction('sources', 'readwrite');
        transaction.oncomplete = resolve;
        transaction.onabort = transaction.onerror = () => reject(transaction.error || new Error('PDF_SOURCE_DELETE_FAILED'));
        transaction.objectStore('sources').delete(hash);
      });
    } finally { db.close(); }
    await globalThis.SciLLM?.PdfPanelEvidence?.remove(hash);
  }
  // MV3 scripting serializes return values as JSON. Move the current tab's PDF
  // in bounded chunks so a large, signed-in paper never becomes one IPC message.
  async function captureBrowserPdfSource(chromeApi, tab, documentId, maximumBytes, cacheOnly = false) {
    const source = globalThis.SciLLM.normalizePdfSourceUrl(tab.url || tab.pendingUrl);
    if (!/^https?:/i.test(source)) return null;
    const token = crypto.randomUUID();
    let target = documentId ? {tabId:tab.id, documentIds:[documentId]} : {tabId:tab.id, frameIds:[0]};
    const execute = async (func, args) => (await chromeApi.scripting.executeScript({target, func, args}))[0];
    const ready = await execute(async (expected, token, limit, cacheOnly) => {
      if (location.href.split('#')[0] !== expected || !/^application\/(?:x-)?pdf\b/i.test(document.contentType)) return 0;
      // The already-open document supplies the publisher session and HTTP cache.
      const response = await fetch(location.href, {credentials:'include', signal:AbortSignal.timeout(30000),
        ...(cacheOnly ? {cache:'only-if-cached', mode:'same-origin'} : {cache:'force-cache'})});
      if (!response.ok || Number(response.headers.get('content-length')) > limit) return 0;
      const body = response.body.getReader(), parts = [];
      let size = 0;
      for (;;) {
        const {value, done} = await body.read();
        if (done) break;
        size += value.length;
        if (size > limit) { await body.cancel(); return 0; }
        parts.push(value);
      }
      const pdf = new Blob(parts, {type:'application/pdf'});
      if (await pdf.slice(0,5).text() !== '%PDF-') return 0;
      const transfers = globalThis.__brevessPdfTransfers ||= new Map();
      const expiry = setTimeout(() => transfers.delete(token), 120000);
      transfers.set(token, {pdf, expiry});
      return size;
    }, [source, token, maximumBytes, cacheOnly]);
    if (!ready?.result || ready.frameId !== 0) return null;
    if (ready.documentId) target = {tabId:tab.id, documentIds:[ready.documentId]};
    try {
      const chunkSize = 4 * 1024 * 1024;
      const parts = new Array(Math.ceil(ready.result / chunkSize));
      let next = 0;
      async function readChunk(index) {
        const offset = index * chunkSize;
        const chunk = await execute(async (token, offset, length) => {
          const transfer = globalThis.__brevessPdfTransfers?.get(token);
          if (!transfer) return '';
          const blob = transfer.pdf.slice(offset, offset + length);
          return new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(reader.result.split(',')[1]);
            reader.onerror = () => reject(reader.error);
            reader.readAsDataURL(blob);
          });
        }, [token, offset, chunkSize]);
        if (!chunk?.result) throw Error('PDF_HANDOFF_INTERRUPTED');
        const bytes = Uint8Array.fromBase64 ? Uint8Array.fromBase64(chunk.result) :
          Uint8Array.from(atob(chunk.result), character => character.charCodeAt(0));
        if (bytes.length !== Math.min(chunkSize, ready.result - offset)) throw Error('PDF_HANDOFF_INCOMPLETE');
        parts[index] = bytes;
      }
      // Two transfers can overlap decoding and browser IPC while bounding peak memory.
      async function readNext() {
        while (next < parts.length) await readChunk(next++);
      }
      await Promise.all(Array.from({length: Math.min(2, parts.length)}, readNext));
      return new Blob(parts, {type:'application/pdf'});
    } finally {
      await execute(token => {
        const transfers = globalThis.__brevessPdfTransfers;
        clearTimeout(transfers?.get(token)?.expiry);
        transfers?.delete(token);
      }, [token]).catch(() => {});
    }
  }
  return { localPdfSourceHash, saveOriginalPdfSource, loadOriginalPdfSource, deleteOriginalPdfSource, captureBrowserPdfSource };
});


;/* native/workbench/pdf-panel-reference.js */
/* Render an image only when a saved PDF panel is actually used as a reference. */
(() => {
  const pending = new Map();
  async function thumbnail(resource) {
    const hash = resource.pdfPanelHash, figureId = resource.figureId, label = resource.panelId;
    const store = SciLLM.PdfPanelEvidence;
    const hit = store.find(await store.read(hash),figureId,label);
    if (!hit || hit.panel.ambiguous) return null;
    const meta = {documentHash:hash,figureId,label:hit.panel.label,page:hit.row.page,
      rect:{...hit.panel.rect},caption:hit.panel.authorText || '',needsReview:!!hit.panel.needsReview,edit:hit.row.edit || ''};
    const local = await SciLLM.loadOriginalPdfSource(hash);
    if (local?.blob) {
      const lib = await import('../vendor/pdfjs/build/pdf.min.mjs');
      const base = chrome.runtime.getURL('vendor/pdfjs/');
      lib.GlobalWorkerOptions.workerSrc = base+'build/pdf.worker.min.mjs';
      const loading = lib.getDocument({data:new Uint8Array(await local.blob.arrayBuffer()),
        cMapUrl:base+'cmaps/',cMapPacked:true,standardFontDataUrl:base+'standard_fonts/',wasmUrl:base+'wasm/',
        iccUrl:base+'iccs/',isEvalSupported:false,verbosity:0});
      const passwordRequired = new Promise((_,reject) => {
        loading.onPassword = () => reject(new Error('请在阅读器中解锁 PDF 原文'));
      });
      try {
        const doc = await Promise.race([loading.promise,passwordRequired]);
        const page = await doc.getPage(hit.row.page);
        const image = await store.renderCrop(page,hit.panel.rect,hit.row.pageSize,400,null,true,hit.panel.mask);
        return {...meta,image:image.dataUrl};
      } catch {
        // An already open reader can still own an unlocked copy.
      } finally { await loading.destroy(); }
    }
    const contexts = await chrome.runtime.getContexts({contextTypes:['TAB']});
    for (const context of contexts) {
      if (!Number.isInteger(context.tabId) || !context.documentUrl?.startsWith(chrome.runtime.getURL('pdf-reader.html'))) continue;
      const reply = await chrome.tabs.sendMessage(context.tabId,{action:'readPdfPanelCrop',documentHash:hash,
        figureId,label,edge:400},{frameId:0}).catch(() => null);
      const data = reply?.data;
      if (data?.documentHash === hash && data.page === meta.page && !data.ambiguous)
        return {...meta,image:data.dataUrl};
    }
    return null;
  }
  function reference(resource) {
    if (resource?.type !== 'panel' || resource.sourceMismatch || !/^[a-f0-9]{64}$/.test(resource.pdfPanelHash)) return null;
    if (resource.pdfPanelPreview?.documentHash === resource.pdfPanelHash) return resource.pdfPanelPreview;
    const key = JSON.stringify([resource.pdfPanelHash,resource.figureId,resource.panelId]);
    if (!pending.has(key)) pending.set(key,thumbnail(resource).catch(() => null).finally(() => pending.delete(key)));
    return pending.get(key);
  }
  globalThis.SciLLM.pdfPanelReference = reference;

  // Use the same pixel fingerprint, geometry cache and corrections as the
  // article reader. The worker sees only locally verified raster bytes.
  async function detectLocal(bitmap,expected) {
    const {width:sourceWidth,height:sourceHeight}=bitmap;
    const scale=Math.min(1,1750/Math.max(sourceWidth,sourceHeight));
    const canvas=document.createElement('canvas');
    canvas.width=Math.max(1,Math.round(scale*sourceWidth));
    canvas.height=Math.max(1,Math.round(scale*sourceHeight));
    const ctx=canvas.getContext('2d',{alpha:false,willReadFrequently:true});
    ctx.fillStyle='white';ctx.fillRect(0,0,canvas.width,canvas.height);
    ctx.drawImage(bitmap,0,0,canvas.width,canvas.height);
    const raster=canvas.toDataURL('image/png');
    canvas.width=canvas.height=1;
    const worker=new Worker(chrome.runtime.getURL('core/web-panel-worker.js'));
    let timer;
    try {
      return await new Promise((resolve,reject)=>{
        timer=setTimeout(()=>resolve(null),12000);
        worker.onerror=reject;
        worker.onmessage=({data})=>resolve(data);
        worker.postMessage({raster,expected,direct:'',sourceWidth,sourceHeight});
      });
    } finally { clearTimeout(timer);worker.terminate(); }
  }
  function validBox(box) {
    return box && [box.x,box.y,box.width,box.height].every(Number.isFinite) &&
      box.x>=0 && box.y>=0 && box.width>0 && box.height>0 &&
      box.x+box.width<=1.000001 && box.y+box.height<=1.000001;
  }
  async function localPanelReference(row, parent, adapter) {
    if (row?.type!=='panel' || row.pdfPanelHash || row.sourceMismatch || parent?.sourceMismatch ||
        !row.source || !parent?.source || row.parentResourceId!==parent.id ||
        row.figureId!==parent.figureId || row.source.workspaceId!==parent.source.workspaceId ||
        row.source.workspaceGeneration!==parent.source.workspaceGeneration ||
        row.source.resourceId!==row.figureId+'::panel:'+row.panelId ||
        parent.source.resourceId!==row.figureId) return null;
    const label=String(row.panelId).toUpperCase();
    if (!/^[A-Z]$/.test(label)) return null;
    const inventory=parent.sourceSnapshot?.inventory;
    if (inventory?.figureId!==row.figureId || inventory.sourceMismatch) return null;
    let asset=await adapter.readSavedFigureOriginal(parent.source,null,{singlePlate:true});
    if (!asset && inventory.imageAssetPath && inventory.imageSha256) {
      asset=await adapter.readImage({source:parent.source,relativePath:inventory.imageAssetPath,
        sha256:inventory.imageSha256,mimeType:inventory.mimeType || 'image/png'});
    }
    if (!asset && inventory.analysisImages?.length===1 && inventory.analysisImages[0]?.dataUrl) {
      asset=await adapter.readInlineImage({source:parent.source,dataUrl:inventory.analysisImages[0].dataUrl});
    }
    if (asset?.availability!=='local' || !/^image\/(jpeg|png|gif|webp|avif)$/i.test(asset.mimeType)) return null;
    const bitmap=await createImageBitmap(new Blob([asset.bytes],{type:asset.mimeType}));
    try {
      const hints=inventory.panelHints?.length ? inventory.panelHints : parent.data?.panels?.map(p=>p.panelId) || [];
      const expected=[...new Set(hints.map(id=>String(id).toUpperCase()).filter(id=>/^[A-Z]$/.test(id)))].sort();
      const result=await detectLocal(bitmap,expected);
      if (!result?.fingerprint) return null;
      const matches=result.panels.filter(p=>p.label===label && !p.ambiguous);
      let panel=matches.length===1 ? matches[0] : null;
      const store=SciLLM.PdfPanelEvidence;
      if (asset.pageUrl) {
        const url=new URL(asset.pageUrl);url.hash='';
        const hash=await SciLLM.wbSha256(new TextEncoder().encode(url.href));
        const key=['webPanelRect.v1',hash,row.figureId,result.fingerprint,label].join(':');
        const edit=(await chrome.storage.local.get(key))[key];
        if (edit && validBox(edit) && store.validCuts(edit.cuts || []) && store.validOutline(edit.polygon,edit.additions)) {
          const mask=edit.preserveMask && store.sameRect(edit,panel?.rect) ? panel.mask : null;
          panel={rect:edit,mask:{...mask,cuts:edit.cuts,polygon:edit.polygon,additions:edit.additions}};
        }
      }
      const b=panel?.rect;
      if (!validBox(b) || (b.width>=.999 && b.height>=.999)) return null;
      const w=bitmap.width*b.width,h=bitmap.height*b.height,scale=Math.min(1,600/Math.max(w,h));
      const canvas=document.createElement('canvas');
      canvas.width=Math.max(1,Math.round(w*scale));canvas.height=Math.max(1,Math.round(h*scale));
      const ctx=canvas.getContext('2d',{alpha:false});
      ctx.fillStyle='white';ctx.fillRect(0,0,canvas.width,canvas.height);
      ctx.drawImage(bitmap,bitmap.width*b.x,bitmap.height*b.y,w,h,0,0,canvas.width,canvas.height);
      if(panel.mask)store.paintMask(ctx,panel.mask,canvas.width,canvas.height);
      return {resourceId:row.id,figureId:row.figureId,panelId:row.panelId,sha256:asset.sha256,
        needsReview:!!panel.needsReview,image:canvas.toDataURL('image/jpeg',.92)};
    } finally {bitmap.close();}
  }
  globalThis.SciLLM.localPanelReference=localPanelReference;
})();


;/* native/core/library-attachment-store.js */
(function attach(root, factory) {
  const common = typeof module === 'object' && module.exports;
  const api = factory(common ? require('./library-catalog-model.js') : root.BrevessLibraryCatalog,
    common ? require('./pdf-source-store.js') : root.SciLLM,
    common ? require('./pdf-workspace.js') : root.SciLLM);
  if (common) module.exports = api;
  root.BrevessLibraryAttachments = Object.assign(root.BrevessLibraryAttachments || {}, api);
})(typeof globalThis !== 'undefined' ? globalThis : this, function factory(model, defaultPdfSources, pdfWorkspace) {
  'use strict';
  const LIBRARY_ATTACHMENT_DATABASE_NAME = 'brevess-library-attachments-v1';
  const LIBRARY_ATTACHMENT_DATABASE_VERSION = 1;
  const LIBRARY_ATTACHMENT_STORE_NAME = 'blobs';
  const MAX_BYTES = 300 * 1024 * 1024, MAX_HTML_BYTES = 20 * 1024 * 1024;
  const HTML_PREVIEW_CSP = "default-src 'none'; script-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src 'none'; connect-src 'none'; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'";
  const previewObjects = new WeakSet();
  const pdfWriteQueues = new Map();
  const fail = code => { throw Object.assign(new Error(code), { code }); };
  const check = (condition, code) => { if (!condition) fail(code); };
  const validHash = hash => typeof hash === 'string' && /^[a-f0-9]{64}$/u.test(hash);
  function attachmentName(value) {
    check(typeof value === 'string' && value.length <= 240 && value.trim() &&
      !/[\\/:*?"<>|\u0000-\u001f\u007f\ud800-\udfff]/u.test(value) && !['.', '..'].includes(value.trim()), 'LIBRARY_ATTACHMENT_NAME_INVALID');
    return value.normalize('NFC').trim();
  }
  async function libraryAttachmentSha256(blob, crypto = globalThis.crypto) {
    check(blob instanceof Blob && crypto?.subtle?.digest, 'LIBRARY_ATTACHMENT_BYTES_INVALID');
    return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', await blob.arrayBuffer())), byte => byte.toString(16).padStart(2, '0')).join('');
  }
  async function validateBytes(blob, kind) {
    check(blob instanceof Blob && ['pdf', 'html', 'other'].includes(kind) && blob.size <= (kind === 'html' ? MAX_HTML_BYTES : MAX_BYTES), 'LIBRARY_ATTACHMENT_BYTES_INVALID');
    if (kind === 'pdf') check(await blob.slice(0, 5).text() === '%PDF-', 'LIBRARY_ATTACHMENT_PDF_HEADER_INVALID');
  }

  function createLibraryAttachmentStore({ indexedDB = globalThis.indexedDB, crypto = globalThis.crypto,
    databaseName = LIBRARY_ATTACHMENT_DATABASE_NAME, pdfSources = defaultPdfSources,
    readWorkspaceAsset, now = () => new Date().toISOString(), locks = globalThis.navigator?.locks } = {}) {
    let databasePromise = null;
    function open() {
      check(indexedDB?.open, 'LIBRARY_ATTACHMENT_STORE_UNAVAILABLE');
      if (databasePromise) return databasePromise;
      databasePromise = new Promise((resolve, reject) => {
        let blocked = false;
        const request = indexedDB.open(databaseName, LIBRARY_ATTACHMENT_DATABASE_VERSION);
        request.onupgradeneeded = () => {
          if (!request.result.objectStoreNames.contains(LIBRARY_ATTACHMENT_STORE_NAME)) request.result.createObjectStore(LIBRARY_ATTACHMENT_STORE_NAME);
        };
        request.onsuccess = () => {
          const db = request.result;
          if (blocked) { db.close(); return; }
          db.onversionchange = () => { db.close(); databasePromise = null; };
          resolve(db);
        };
        request.onerror = () => { databasePromise = null; reject(request.error || new Error('LIBRARY_ATTACHMENT_STORE_OPEN_FAILED')); };
        request.onblocked = () => { blocked = true; databasePromise = null; reject(new Error('LIBRARY_ATTACHMENT_STORE_BLOCKED')); };
      });
      return databasePromise;
    }
    async function storedBlob(hash, putIfMissing) {
      check(validHash(hash), 'LIBRARY_ATTACHMENT_HASH_INVALID');
      const db = await open();
      return new Promise((resolve, reject) => {
        const tx = db.transaction([LIBRARY_ATTACHMENT_STORE_NAME], putIfMissing ? 'readwrite' : 'readonly');
        const store = tx.objectStore(LIBRARY_ATTACHMENT_STORE_NAME);
        let value, failure;
        function abort(error) { failure = error; try { tx.abort(); } catch (_) { reject(error); } }
        tx.onabort = () => reject(failure || tx.error || new Error('LIBRARY_ATTACHMENT_STORE_ABORTED'));
        tx.onerror = () => { failure = failure || tx.error; };
        tx.oncomplete = () => resolve(value || null);
        const read = store.get(hash);
        read.onerror = () => abort(read.error);
        read.onsuccess = () => {
          value = read.result;
          if (!value && putIfMissing) {
            value = putIfMissing;
            const write = store.put(value, hash);
            write.onerror = () => abort(write.error);
          }
        };
      });
    }
    async function checkedBlob(record, hash, { size = null, kind = null } = {}) {
      check(record && record.hash === hash && record.blob instanceof Blob, 'LIBRARY_ATTACHMENT_BYTES_MISSING');
      check(size === null || record.blob.size === size, 'LIBRARY_ATTACHMENT_SIZE_MISMATCH');
      check(await libraryAttachmentSha256(record.blob, crypto) === hash, 'LIBRARY_ATTACHMENT_HASH_MISMATCH');
      if (kind) await validateBytes(record.blob, kind);
      return record.blob;
    }
    async function withPdfWriteLock(hash, operation) {
      if (typeof locks?.request === 'function') return locks.request(`brevess-library-attachments:pdf:${hash}`, operation);
      // Same-context fallback; browser Web Locks provide the cross-tab exclusion above.
      const before = pdfWriteQueues.get(hash) || Promise.resolve();
      const pending = before.catch(() => {}).then(operation);
      pdfWriteQueues.set(hash, pending);
      try { return await pending; } finally { if (pdfWriteQueues.get(hash) === pending) pdfWriteQueues.delete(hash); }
    }
    async function save({ blob, name, kind, attachmentId, expectedHash } = {}) {
      const safeName = attachmentName(name);
      await validateBytes(blob, kind);
      const hash = await libraryAttachmentSha256(blob, crypto);
      if (expectedHash !== undefined) check(hash === expectedHash, 'LIBRARY_ATTACHMENT_HASH_MISMATCH');
      const mime = kind === 'pdf' ? 'application/pdf' : kind === 'html' ? 'text/html' : 'application/octet-stream';
      const descriptor = model.normalizeCatalogAttachment({ id: attachmentId, assetId: `sha256:${hash}`, name: safeName,
        mime, size: blob.size, sha256: hash, kind, availability: 'available',
        locator: { type: kind === 'pdf' ? 'pdf-source' : 'catalog-blob', sha256: hash }, removedAt: null });
      if (kind === 'pdf') {
        check(typeof pdfSources?.loadOriginalPdfSource === 'function' && typeof pdfSources?.saveOriginalPdfSource === 'function', 'LIBRARY_ATTACHMENT_PDF_STORE_UNAVAILABLE');
        await withPdfWriteLock(hash, async () => {
          let existing = await pdfSources.loadOriginalPdfSource(hash);
          if (!existing) {
            await pdfSources.saveOriginalPdfSource(hash, blob, safeName);
            existing = await pdfSources.loadOriginalPdfSource(hash);
          }
          await checkedBlob(existing, hash, { size: blob.size, kind });
        });
      } else {
        // A conditional put preserves the first stored filename/time for shared bytes.
        const existing = await storedBlob(hash, { hash, blob, name: safeName, mime, savedAt: now() });
        await checkedBlob(existing, hash, { size: blob.size, kind });
      }
      return descriptor;
    }
    async function load(descriptor, { forVerification = false } = {}) {
      const attachment = model.normalizeCatalogAttachment(descriptor);
      check(!attachment.removedAt, 'LIBRARY_ATTACHMENT_ASSOCIATION_REMOVED');
      check(forVerification || ['available', 'partial'].includes(attachment.availability), 'LIBRARY_ATTACHMENT_NOT_AVAILABLE');
      const locator = attachment.locator;
      let record;
      if (locator.type === 'pdf-source') {
        check(typeof pdfSources?.loadOriginalPdfSource === 'function', 'LIBRARY_ATTACHMENT_PDF_STORE_UNAVAILABLE');
        record = await pdfSources.loadOriginalPdfSource(locator.sha256);
      } else if (locator.type === 'catalog-blob') record = await storedBlob(locator.sha256);
      else if (locator.type === 'workspace-asset') {
        check(typeof readWorkspaceAsset === 'function', 'LIBRARY_ATTACHMENT_WORKSPACE_READER_REQUIRED');
        const response = await readWorkspaceAsset({ ...locator });
        check(response && response.workspaceId === locator.workspaceId && response.workspaceGeneration === locator.workspaceGeneration &&
          response.relativePath === locator.relativePath && response.blob instanceof Blob, 'LIBRARY_ATTACHMENT_WORKSPACE_MISMATCH');
        check(attachment.size === null || response.blob.size === attachment.size, 'LIBRARY_ATTACHMENT_SIZE_MISMATCH');
        if (attachment.sha256) check(await libraryAttachmentSha256(response.blob, crypto) === attachment.sha256, 'LIBRARY_ATTACHMENT_HASH_MISMATCH');
        await validateBytes(response.blob, attachment.kind);
        return response.blob;
      } else fail('LIBRARY_ATTACHMENT_INVENTORY_ONLY');
      return checkedBlob(record, attachment.sha256, { size: attachment.size, kind: attachment.kind });
    }
    async function verify(descriptor) {
      await load(descriptor, { forVerification: true });
      return { ...model.normalizeCatalogAttachment(descriptor), availability: 'available' };
    }
    async function exportBytes(descriptor) {
      const blob = await load(descriptor);
      // Downloads retain exact bytes; HTML is never exposed as an executable top-level Blob URL.
      return { blob: blob.slice(0, blob.size, 'application/octet-stream'), name: attachmentName(descriptor.name), size: blob.size, sha256: descriptor.sha256 };
    }
    async function prepareOpen(descriptor, { getURL, document = globalThis.document } = {}) {
      const blob = await load(descriptor);
      if (descriptor.kind === 'pdf') {
        check(typeof getURL === 'function', 'LIBRARY_ATTACHMENT_PDF_READER_REQUIRED');
        const pdfDescriptor = descriptor.locator.type === 'pdf-source' ? descriptor :
          await save({ blob, name: descriptor.name, kind: 'pdf', attachmentId: descriptor.id });
        const sourceUrl = pdfWorkspace.buildLocalPdfWorkspaceUrl(pdfDescriptor.name, pdfDescriptor.sha256);
        const url = pdfWorkspace.withLocalPdfWorkspaceSource(getURL('pdf-reader.html'), sourceUrl);
        check(url, 'LIBRARY_ATTACHMENT_PDF_READER_REQUIRED');
        return { kind: 'pdf', url, name: descriptor.name };
      }
      if (descriptor.kind === 'html') return { kind: 'html', preview: await prepareLibraryHtmlAttachmentPreview(blob, { document }), name: descriptor.name };
      return { kind: 'download', ...(await exportBytes(descriptor)) };
    }
    async function close() { if (databasePromise) { const db = await databasePromise; db.close(); databasePromise = null; } }
    return { save, load, verify, exportBytes, prepareOpen, close, databaseName, version: LIBRARY_ATTACHMENT_DATABASE_VERSION };
  }

  async function prepareLibraryHtmlAttachmentPreview(blob, { document = globalThis.document } = {}) {
    await validateBytes(blob, 'html');
    check(document?.implementation?.createHTMLDocument, 'LIBRARY_ATTACHMENT_DOM_REQUIRED');
    const inert = document.implementation.createHTMLDocument('');
    const template = inert.createElement('template');
    check(template.content?.querySelectorAll, 'LIBRARY_ATTACHMENT_DOM_REQUIRED');
    // Template contents remain inert during parsing, before any source URL reaches a live document.
    template.innerHTML = await blob.text();
    const nodes = [...template.content.querySelectorAll('*')];
    check(nodes.length <= 50_000, 'LIBRARY_ATTACHMENT_HTML_TOO_COMPLEX');
    const allowedTags = new Set('article section main header footer aside nav div span p br hr h1 h2 h3 h4 h5 h6 ul ol li dl dt dd blockquote pre code kbd samp strong b em i u s sub sup small mark table caption thead tbody tfoot tr th td colgroup col figure figcaption img a style time abbr cite q address details summary'.split(' '));
    const removeTrees = new Set('script iframe frame frameset object embed applet link meta base form input textarea button select option svg math template video audio source track canvas portal noscript'.split(' '));
    const safeAttributes = new Set('class id title lang dir style colspan rowspan scope width height alt open start reversed value datetime'.split(' '));
    for (const node of nodes) {
      const tag = String(node.localName || node.tagName || '').toLowerCase();
      if (removeTrees.has(tag)) { node.remove(); continue; }
      if (!allowedTags.has(tag)) { node.replaceWith(...node.childNodes); continue; }
      for (const attribute of [...node.attributes]) {
        const attributeName = attribute.name.toLowerCase();
        if (tag === 'img' && attributeName === 'src' && /^data:image\/(?:png|jpeg|gif|webp);base64,[a-z0-9+/=\s]+$/iu.test(attribute.value)) continue;
        if (!safeAttributes.has(attributeName)) node.removeAttribute(attribute.name);
      }
    }
    const output = inert.createElement('div');
    output.appendChild(template.content);
    const preview = { srcdoc: `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${HTML_PREVIEW_CSP}"></head><body>${output.innerHTML}</body></html>` };
    previewObjects.add(preview);
    return Object.freeze(preview);
  }
  function mountLibraryHtmlAttachmentPreview(container, preview, { document = globalThis.document, title = '文献 HTML 附件' } = {}) {
    check(container?.appendChild && document?.createElement && previewObjects.has(preview), 'LIBRARY_ATTACHMENT_PREVIEW_INVALID');
    const frame = document.createElement('iframe');
    frame.setAttribute('sandbox', '');
    frame.setAttribute('referrerpolicy', 'no-referrer');
    frame.setAttribute('title', String(title).slice(0, 240));
    frame.srcdoc = preview.srcdoc;
    container.appendChild(frame);
    return { frame, dispose() { frame.remove(); } };
  }
  return { LIBRARY_ATTACHMENT_DATABASE_NAME, LIBRARY_ATTACHMENT_DATABASE_VERSION, LIBRARY_ATTACHMENT_STORE_NAME,
    HTML_PREVIEW_CSP, libraryAttachmentSha256, createLibraryAttachmentStore,
    prepareLibraryHtmlAttachmentPreview, mountLibraryHtmlAttachmentPreview };
});


;/* native/workbench/library-catalog-actions.js */
(function attach(root, factory) {
  const common = typeof module === 'object' && module.exports;
  const api = factory(common ? require('../core/library-catalog-model.js') : root.BrevessLibraryCatalog,
    common ? require('../core/library-attachment-store.js') : root.BrevessLibraryAttachments);
  if (common) module.exports = api;
  root.BrevessLibraryCatalogActions = Object.assign(root.BrevessLibraryCatalogActions || {}, api);
})(typeof globalThis !== 'undefined' ? globalThis : this, function factory(model, attachmentApi) {
  'use strict';
  const fail = code => { throw Object.assign(new Error(code), { code }); };
  const check = (condition, code) => { if (!condition) fail(code); };
  const own = (value, key) => Object.prototype.hasOwnProperty.call(value, key);
  function createCatalogActions({ catalogStore, attachmentStore, getURL, document = globalThis.document, crypto = globalThis.crypto } = {}) {
    check(catalogStore?.read && catalogStore?.execute && catalogStore?.restoreBackup, 'LIBRARY_CATALOG_ACTION_STORE_REQUIRED');
    const read = () => catalogStore.read();
    function envelope(options, command) {
      check(Number.isSafeInteger(options.expectedRevision) && options.expectedRevision >= 0 && typeof options.idempotencyKey === 'string' &&
        options.idempotencyKey.length > 0 && options.idempotencyKey.length <= 200, 'LIBRARY_CATALOG_REQUEST_INVALID');
      return { expectedRevision: options.expectedRevision, idempotencyKey: options.idempotencyKey, command };
    }
    // No authorization is minted here: caller UI/MCP must enforce its own existing approval scope.
    function execute(request, runtimeOptions) {
      check(!['attachment.add', 'attachment.setAvailability'].includes(request?.command?.type), 'LIBRARY_CATALOG_ATTACHMENT_VERIFICATION_REQUIRED');
      return catalogStore.execute(request, runtimeOptions);
    }
    function run(command, options) { return execute(envelope(options, command)); }
    async function keyHash(key) {
      check(typeof key === 'string' && key.length > 0 && key.length <= 200, 'LIBRARY_CATALOG_REQUEST_INVALID');
      return attachmentApi.libraryAttachmentSha256(new Blob([key]), crypto);
    }
    async function createEntry(options) {
      envelope(options, { type: 'entry.create' });
      const fields = own(options, 'fields') ? options.fields : {};
      check(!own(options, 'aliases') || Array.isArray(options.aliases), 'LIBRARY_CATALOG_ALIASES_INVALID');
      const aliases = [...new Set([...model.libraryCatalogIdentityAliases(fields || {}), ...(options.aliases || [])])];
      if (!aliases.length) aliases.push(`source:manual:${await keyHash(options.idempotencyKey)}`);
      return run({ type: 'entry.create', aliases, fields,
        ...(own(options, 'addedAt') ? { addedAt: options.addedAt } : {}) }, options);
    }
    const updateEntry = options => run({ type: 'entry.update', entryId: options.entryId,
      ...Object.fromEntries(['fields', 'clearOverrides', 'addedAt'].filter(key => own(options, key)).map(key => [key, options[key]])) }, options);
    const entryAction = type => options => run({ type, entryId: options.entryId }, options);
    const groupAction = type => options => run({ type, groupId: options.groupId,
      ...Object.fromEntries(['name', 'mode'].filter(key => own(options, key)).map(key => [key, options[key]])) }, options);
    const tagAction = type => options => run({ type, groupId: options.groupId, tagId: options.tagId,
      ...(own(options, 'name') ? { name: options.name } : {}) }, options);
    const setTags = options => run({ type: 'entry.tags.set', entryId: options.entryId, groupId: options.groupId, tagIds: options.tagIds }, options);
    const createGroup = options => run({ type: 'group.create', name: options.name, mode: options.mode }, options);
    const createTag = options => run({ type: 'tag.create', groupId: options.groupId, name: options.name }, options);
    const setPreferences = options => run({ type: 'preferences.set', preferences: options.preferences }, options);
    function findEntry(state, entryId, { includeRemoved = false } = {}) {
      check(typeof entryId === 'string' && /^entry:[A-Za-z0-9_-]{1,100}$/u.test(entryId), 'LIBRARY_CATALOG_ID_INVALID');
      const entry = state.entries.find(item => item.id === entryId);
      check(entry, 'LIBRARY_CATALOG_ENTRY_NOT_FOUND');
      check(includeRemoved || !entry.removedAt, 'LIBRARY_CATALOG_ENTRY_REMOVED');
      return entry;
    }
    async function entryAttachment(options, { includeRemoved = false } = {}) {
      const state = await read(), entry = findEntry(state, options.entryId);
      const attachment = entry.attachments.find(item => item.id === options.attachmentId);
      check(attachment, 'LIBRARY_CATALOG_ATTACHMENT_NOT_FOUND');
      check(includeRemoved || !attachment.removedAt, 'LIBRARY_ATTACHMENT_ASSOCIATION_REMOVED');
      return { state, entry, attachment };
    }
    function checkRevisionOrReplay(state, options) {
      envelope(options, {});
      check(state.revision === options.expectedRevision || state.receipts.some(receipt => receipt.key === options.idempotencyKey), 'LIBRARY_CATALOG_REVISION_CONFLICT');
    }
    async function addAttachment(options) {
      check(attachmentStore?.save, 'LIBRARY_CATALOG_ATTACHMENT_STORE_REQUIRED');
      envelope(options, {});
      const state = await read(); findEntry(state, options.entryId); checkRevisionOrReplay(state, options);
      const previous = state.receipts.find(receipt => receipt.key === options.idempotencyKey);
      if (previous) {
        let original; try { original = JSON.parse(previous.command); } catch (_) { fail('LIBRARY_CATALOG_IDEMPOTENCY_CONFLICT'); }
        check(original.type === 'attachment.add' && original.entryId === options.entryId && options.blob instanceof Blob &&
          original.attachment.kind === options.kind && original.attachment.name === String(options.name || '').normalize('NFC').trim() &&
          original.attachment.size === options.blob.size && original.attachment.sha256 === await attachmentApi.libraryAttachmentSha256(options.blob, crypto),
        'LIBRARY_CATALOG_IDEMPOTENCY_CONFLICT');
        return catalogStore.execute(envelope(options, original));
      }
      const descriptor = await attachmentStore.save({ blob: options.blob, name: options.name, kind: options.kind,
        attachmentId: `attachment:${await keyHash(options.idempotencyKey)}` });
      return catalogStore.execute(envelope(options, { type: 'attachment.add', entryId: options.entryId, attachment: descriptor }));
    }
    async function registerSourceAttachment(options) {
      // Read the exact existing source through its original identity guards before registration.
      check(attachmentStore?.verify, 'LIBRARY_CATALOG_ATTACHMENT_STORE_REQUIRED');
      const state = await read(); findEntry(state, options.entryId); checkRevisionOrReplay(state, options);
      const verified = await attachmentStore.verify(options.attachment);
      return catalogStore.execute(envelope(options, { type: 'attachment.add', entryId: options.entryId, attachment: verified }));
    }
    const removeAttachment = options => run({ type: 'attachment.remove', entryId: options.entryId, attachmentId: options.attachmentId }, options);
    const restoreAttachment = options => run({ type: 'attachment.restore', entryId: options.entryId, attachmentId: options.attachmentId }, options);
    async function verifyAttachment(options) {
      check(attachmentStore?.verify, 'LIBRARY_CATALOG_ATTACHMENT_STORE_REQUIRED');
      const { state, attachment } = await entryAttachment(options); checkRevisionOrReplay(state, options);
      await attachmentStore.verify(attachment);
      return catalogStore.execute(envelope(options, { type: 'attachment.setAvailability', entryId: options.entryId,
        attachmentId: options.attachmentId, availability: 'available' }));
    }
    async function openAttachment(options) {
      check(attachmentStore?.prepareOpen, 'LIBRARY_CATALOG_ATTACHMENT_STORE_REQUIRED');
      const { attachment } = await entryAttachment(options);
      if (attachment.kind === 'html' && attachment.locator?.type === 'catalog-blob' && typeof getURL === 'function') {
        await attachmentStore.load(attachment);
        const current = await entryAttachment(options);
        check(JSON.stringify(current.attachment) === JSON.stringify(attachment), 'LIBRARY_HTML_CONTEXT_STALE');
        const url = new URL(getURL('library-html-reader.html'));
        url.searchParams.set('entryId', options.entryId); url.searchParams.set('attachmentId', options.attachmentId);
        url.searchParams.set('documentHash', attachment.sha256);
        return { kind: 'html-reader', url: url.href, name: attachment.name };
      }
      const opened = await attachmentStore.prepareOpen(attachment, { getURL, document });
      if (opened.kind === 'html' && options.container) return { kind: 'html',
        ...attachmentApi.mountLibraryHtmlAttachmentPreview(options.container, opened.preview, { document, title: opened.name }) };
      return opened;
    }
    async function exportAttachment(options) {
      check(attachmentStore?.exportBytes, 'LIBRARY_CATALOG_ATTACHMENT_STORE_REQUIRED');
      const { attachment } = await entryAttachment(options);
      return attachmentStore.exportBytes(attachment);
    }
    async function exportMetadata() { return model.exportLibraryCatalog(await read()); }
    function previewMetadataImport(serialized) {
      const imported = model.importLibraryCatalog(serialized);
      let downgradedAttachments = 0;
      for (const entry of imported.entries) for (const attachment of entry.attachments) {
        if (attachment.locator.type !== 'external') {
          if (attachment.availability !== 'inventory-only') downgradedAttachments += 1;
          attachment.availability = 'inventory-only';
        }
      }
      // A receipt captured elsewhere cannot replay a local write or assert byte availability.
      imported.receipts = [];
      const catalog = model.normalizeLibraryCatalog(imported);
      return { catalog, serialized: model.exportLibraryCatalog(catalog), summary: {
        papers: catalog.entries.length, groups: catalog.groups.length,
        attachments: catalog.entries.reduce((count, entry) => count + entry.attachments.length, 0), downgradedAttachments,
        mode: 'replace-metadata-only', includesOriginalBytes: false } };
    }
    async function importMetadata({ serialized, expectedRevision, mode } = {}) {
      check(mode === 'replace', 'LIBRARY_CATALOG_IMPORT_MODE_REQUIRED');
      const preview = previewMetadataImport(serialized);
      return catalogStore.restoreBackup(preview.serialized, { expectedRevision });
    }
    return { read, execute, createEntry, updateEntry, removeEntry: entryAction('entry.remove'), restoreEntry: entryAction('entry.restore'),
      createGroup, updateGroup: groupAction('group.update'), removeGroup: groupAction('group.remove'), restoreGroup: groupAction('group.restore'),
      createTag, updateTag: tagAction('tag.update'), removeTag: tagAction('tag.remove'), restoreTag: tagAction('tag.restore'), setTags, setPreferences,
      addAttachment, registerSourceAttachment, removeAttachment, restoreAttachment, verifyAttachment, openAttachment, exportAttachment,
      exportMetadata, previewMetadataImport, importMetadata };
  }
  return { createCatalogActions };
});


;/* native/workbench/library-attachments-ui.js */
(() => {
  'use strict';
  const rt=()=>window.__workbenchRuntime;
  const E=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  let detailEpoch=0;
  const run=fn=>Promise.resolve().then(fn).catch(error=>rt()?.toast(error.code==='LIBRARY_CATALOG_REVISION_CONFLICT'?'资料已被其他窗口修改，请刷新后重试。':error.message||error.code));
  function save(blob,name){const url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),5000);}
  function request(extra={}){return {expectedRevision:rt().ui.catalogRevision,idempotencyKey:crypto.randomUUID(),...extra};}
  async function render(entry){
    const epoch=++detailEpoch,host=document.getElementById('catalog-attachments');if(!host||!rt()?.catalogActions)return;
    const catalog=await rt().catalogActions.read();if(epoch!==detailEpoch||!host.isConnected)return;
    const registered=catalog.entries.find(item=>item.id===entry.entryId)?.attachments||[];
    host.innerHTML=registered.map(attachment=>`<article class="catalog-source"><strong>${E(attachment.name)}</strong><p>${E(attachment.kind.toUpperCase())} · ${attachment.size===null?'大小未记录':Math.ceil(attachment.size/1024)+' KB'} · ${attachment.removedAt?'已移除':attachment.availability==='inventory-only'?'仅清单，需核验本机原件':attachment.availability==='available'?'本机已保存':'原件待核验'}</p><div class="actions" data-catalog-attachment="${E(attachment.id)}">${attachment.removedAt?'<button data-attachment-action="restore">恢复关联</button>':`<button data-attachment-action="open" ${attachment.availability==='inventory-only'?'disabled':''}>打开</button><button data-attachment-action="export" ${attachment.availability==='inventory-only'?'disabled':''}>导出原件</button><button data-attachment-action="verify">核验本机原件</button><button data-attachment-action="remove">移除关联</button>`}</div></article>`).join('');
    host.onclick=event=>{const button=event.target.closest('[data-attachment-action]');if(!button)return;const action=button.dataset.attachmentAction,attachmentId=button.closest('[data-catalog-attachment]').dataset.catalogAttachment,entryId=entry.entryId,options=request({entryId,attachmentId});button.disabled=true;
      run(async()=>{try{
        if(action==='open'){
          rt().modal('原文附件','<div id="catalog-preview"><p>正在核验附件…</p></div>');
          const container=document.getElementById('catalog-preview'),opened=await rt().catalogActions.openAttachment({entryId,attachmentId,container});
          container.querySelector('p')?.remove();
          if(opened.kind==='pdf'||opened.kind==='html-reader'){container.replaceChildren();const a=document.createElement('a');a.href=opened.url;a.target='_blank';a.rel='noopener';a.textContent=opened.kind==='pdf'?'在 PDF 阅读器打开 ↗':'在 HTML 阅读器打开 ↗';container.append(a);}
          else if(opened.kind==='download'){container.textContent='此附件请使用“导出原件”下载后打开。';}
        }else if(action==='export'){const result=await rt().catalogActions.exportAttachment({entryId,attachmentId});save(result.blob,result.name);}
        else {await rt().catalogActions[action==='verify'?'verifyAttachment':action==='restore'?'restoreAttachment':'removeAttachment'](options);await rt().loadGlobalLibrary();}
      }finally{button.disabled=false;}});
    };
  }
  if (typeof window.BroadcastChannel === 'function') {
    const updates = new BroadcastChannel('brevess-library-attachments');
    updates.onmessage = event => {
      if (event.data === 'saved' && rt()?.ui.library) run(rt().loadGlobalLibrary);
    };
  }
  window.addEventListener('brevess-catalog-detail',event=>run(()=>render(event.detail.entry)));
  window.addEventListener('brevess-catalog-action',event=>{
    const {action,entry}=event.detail;if(!rt()?.catalogActions)return;
    if(action==='add-attachment'&&entry){
      const revision=rt().ui.catalogRevision;
      rt().modal('添加原文附件','<label class="field"><span>选择 PDF 或 HTML 文件</span><input id="catalog-attachment-file" type="file" accept=".pdf,.html,.htm,application/pdf,text/html"></label><p class="muted">原件保存在本机。HTML 可在本机阅读器研读；移除关联不会删除原件。</p><p id="catalog-attachment-error" role="alert"></p><div class="modal-actions"><button id="catalog-attachment-save">添加</button></div>',dialog=>{
        dialog.querySelector('#catalog-attachment-save').onclick=()=>run(async()=>{
          const file=dialog.querySelector('input').files?.[0];if(!file)return;
          const button=dialog.querySelector('#catalog-attachment-save');button.disabled=true;
          try{const kind=/\.pdf$/i.test(file.name)?'pdf':/\.html?$/i.test(file.name)?'html':null;if(!kind)throw Error('请选择 PDF 或 HTML 文件。');
            const owner=await window.BrevessLibraryCatalogUI.ensureEntry(entry,revision);
            await rt().catalogActions.addAttachment({expectedRevision:owner.revision,idempotencyKey:crypto.randomUUID(),entryId:owner.entryId,blob:file,name:file.name,kind});dialog.close();await rt().loadGlobalLibrary();
          }catch(error){dialog.querySelector('#catalog-attachment-error').textContent=error.code||error.message;}finally{button.disabled=false;}
        });
      });
    }else if(action==='export-metadata')run(async()=>save(new Blob([await rt().catalogActions.exportMetadata()],{type:'application/json'}),'BREVESS-library-catalog-'+new Date().toISOString().slice(0,10)+'.json'));
    else if(action==='import-metadata'){
      const revision=rt().ui.catalogRevision;
      rt().modal('导入资料备份','<input id="catalog-metadata-file" type="file" accept=".json,application/json"><div id="catalog-import-preview"></div><p class="muted">此操作替换标签组、人工资料和附件清单，不包含原件字节。来源文库和课题引用保留。建议先导出当前备份。</p><p data-import-error role="alert"></p><button id="catalog-import-confirm" disabled>确认替换资料</button>',dialog=>{
        let serialized=null,selection=0,readySelection=0,readyFile=null,busy=false;
        const input=dialog.querySelector('input'),confirm=dialog.querySelector('#catalog-import-confirm'),previewHost=dialog.querySelector('#catalog-import-preview'),errorHost=dialog.querySelector('[data-import-error]');
        input.onchange=()=>{const token=++selection,file=input.files?.[0];serialized=null;readyFile=null;confirm.disabled=true;previewHost.textContent='';errorHost.textContent='';
          run(async()=>{try{if(!file)return;const content=await file.text();if(token!==selection||input.files?.[0]!==file)return;const preview=rt().catalogActions.previewMetadataImport(content);serialized=content;readySelection=token;readyFile=file;previewHost.textContent=`${file.name}：${preview.summary.papers} 篇人工资料，${preview.summary.groups} 个标签组，${preview.summary.attachments} 个附件清单。导入后附件须重新核验。`;confirm.disabled=false;}catch(error){if(token!==selection)return;serialized=null;errorHost.textContent=error.code||error.message;confirm.disabled=true;}});
        };
        confirm.onclick=()=>{if(busy||!serialized||readySelection!==selection||input.files?.[0]!==readyFile)return;busy=true;confirm.disabled=true;input.disabled=true;const content=serialized;
          run(async()=>{try{await rt().catalogActions.importMetadata({serialized:content,expectedRevision:revision,mode:'replace'});dialog.close();await rt().loadGlobalLibrary();}finally{busy=false;input.disabled=false;confirm.disabled=readySelection!==selection||!serialized;}});
        };
      });
    }
  });
})();

