/* Prepare each opened PDF once. Persist geometry; keep hover-sized images only
 * for the current reader. High-resolution export still renders from the PDF. */
(() => {
  const store = SciLLM.PdfPanelEvidence;
  const workerHost = document.getElementById('pdfPanelWorkerHost');
  const bridge = () => globalThis.__brevessPdfReaderBridge;
  const figureEdge = 920, panelEdge = 780;
  const maxPreviewBytes = 24 * 1024 * 1024;
  let session = null;
  function identity() {
    const native = globalThis.__brevessNativePdfDocument;
    return {hash:native?.structure?.documentHash, generation:native?.documentGeneration,
      url:bridge()?.sourceUrl};
  }
  function matches(owner) {
    const now = identity();
    return !!owner.hash && owner.hash === now.hash && owner.generation === now.generation && owner.url === now.url;
  }
  function current(owner) {
    if (!matches(owner)) throw new Error('PDF 已切换，请在当前论文重试');
  }
  function report(entry, phase, figureId = '') {
    if (entry !== session) return;
    entry.status = {documentHash:entry.owner.hash, phase, figureId, finished:entry.finished.size, total:entry.total};
    document.dispatchEvent(new CustomEvent('brevess:pdf-figure-preparation', {detail:entry.status}));
  }
  function dispose() {
    const entry = session;
    if (!entry) return;
    session = null;
    entry.controller.abort();
    entry.cache.clear();
    for (const pending of entry.waiting.values()) pending.resolve();
    entry.waiting.clear();
  }
  function previewKey(row, label) {
    return JSON.stringify([row.key, row.edit, label]);
  }
  function remember(entry, key, image) {
    if (entry !== session || entry.cache.has(key)) return;
    entry.cache.set(key, image);
    entry.bytes += image.dataUrl.length;
    while (entry.bytes > maxPreviewBytes) {
      const oldest = entry.cache.keys().next().value;
      entry.bytes -= entry.cache.get(oldest).dataUrl.length;
      entry.cache.delete(oldest);
    }
  }
  function cached(owner, row, label) {
    const entry = session;
    if (!entry || !matches(owner) || !matches(entry.owner)) return;
    const key = previewKey(row,label), image = entry.cache.get(key);
    if (image) {
      entry.cache.delete(key);
      entry.cache.set(key,image);
    }
    return image;
  }
  function keepRaster(entry, row, plate) {
    current(entry.owner);
    const full = store.pageRect([0,0,1,1],row.figureBox,[1,1],row.pageSize);
    if (!full) return;
    const canvas = document.createElement('canvas');
    try {
      const keep = (label, rect, edge, mask) => {
        const w = rect.width * plate.width, h = rect.height * plate.height;
        const scale = Math.min(1,edge/Math.max(w,h));
        canvas.width = Math.max(1,Math.round(w*scale));
        canvas.height = Math.max(1,Math.round(h*scale));
        const context = canvas.getContext('2d');
        context.drawImage(plate,rect.x*plate.width,rect.y*plate.height,w,h,0,0,canvas.width,canvas.height);
        store.paintMask(context,mask,canvas.width,canvas.height);
        const dataUrl = canvas.toDataURL('image/webp',.92);
        remember(entry,previewKey(row,label),{documentHash:entry.owner.hash,dataUrl,mediaType:'image/webp',
          width:canvas.width,height:canvas.height});
      };
      keep('',{x:0,y:0,width:1,height:1},figureEdge);
      for (const panel of row.panels) {
        const bounds=store.relative(panel.rect,full);
        if (panel.rect.x>=full.x-1e-6 && panel.rect.y>=full.y-1e-6 &&
            bounds.x+bounds.width<=1.000001 && bounds.y+bounds.height<=1.000001)
          keep(panel.label,bounds,panelEdge,panel.mask);
      }
    } finally {
      canvas.width = canvas.height = 0;
    }
  }
  function finishFigure(entry, id) {
    if (session !== entry) return;
    entry.finished.add(id);
    entry.waiting.get(id)?.resolve();
    entry.waiting.delete(id);
    report(entry,'figures',id);
  }
  async function warmSaved(entry, rows) {
    for (const row of rows) {
      if (session !== entry) return;
      const full = store.pageRect([0,0,1,1],row.figureBox,[1,1],row.pageSize);
      if (!full) continue;
      if (['',...row.panels.map(p=>p.label)].every(label=>entry.cache.has(previewKey(row,label)))) continue;
      // The geometry survives closing the tab. One native paint supplies the
      // entire figure and its panels, including manually corrected boundaries.
      const image = await renderArtwork(entry.owner,row,full,1600);
      const plate = new Image();
      plate.src = image.dataUrl;
      await plate.decode();
      if (session !== entry) return;
      plate.width = plate.naturalWidth; plate.height = plate.naturalHeight;
      keepRaster(entry,row,plate);
      for (const panel of row.panels) {
        if (!entry.cache.has(previewKey(row,panel.label))) {
          const crop = await renderArtwork(entry.owner,row,panel.rect,panelEdge,panel.mask);
          remember(entry,previewKey(row,panel.label),crop);
        }
      }
    }
  }
  async function withPanelDetector(entry, analyze) {
    const {owner, controller} = entry;
    const frame = document.createElement('iframe');
    frame.title = '正在本机提取 Figure 与 Panel';
    const loaded = new Promise((resolve, reject) => {
      frame.onload = resolve;
      frame.onerror = () => reject(Error('Panel 提取器加载失败'));
    });
    const {signal} = controller;
    let abort;
    const cancelled = new Promise((_, reject) => { abort = () => reject(Error('PDF 已切换')); });
    signal.addEventListener('abort', abort, {once:true});
    frame.src = chrome.runtime.getURL('vendor/panel-extract/reader.html');
    workerHost.append(frame);
    try {
      return await Promise.race([cancelled, loaded.then(() => {
        current(owner);
        const source = bridge().command('getPanelSource', owner.hash, owner.generation);
        if (!source || session !== entry) throw Error('PDF 原页尚未就绪');
        return analyze(frame.contentWindow.BrevessPanelFrame, source);
      })]);
    } finally {
      signal.removeEventListener('abort', abort);
      frame.remove();
    }
  }
  function extract(entry, catalog) {
    return withPanelDetector(entry, (detector, source) => detector.prepare(source, {
      hash:entry.owner.hash, priorRecords:new Map(catalog.figures.map(row=>[row.key,row])),
      readPlates:async()=>{
        current(entry.owner);
        if (!globalThis.__brevessNativePdfDocument?.outline?.length) return [];
        // A missing caption index must not block an independent visual scan.
        const figures=await bridge().ensureFigureInventory().catch(()=>[]);
        current(entry.owner);
        return figures.filter(f=>f.bookmarkedArtworkPage && f.sourceFingerprint===entry.owner.hash &&
            f.artworkPageEvidence!=='user-selection')
          .map(f=>({id:f.figureId,page:f.bookmarkedArtworkPage,captionPage:f.pageNumber,name:f.figureLabel,
            // A full, uninterrupted author sequence can reject a spurious trailing glyph.
            panelRun:f.captionComplete && f.panelHints?.length >= 4 &&
              f.panelHints.every((c,i)=>c===String.fromCharCode(65+i)) ? f.panelHints.join('') : '',
            resolution:3,n:f.figureNumber,kind:f.figureSeries==='main'?'main':f.figureSeries==='extended-data'?'ed':'supp'}));
      },
      nextFigure:() => entry.preferred,
      onPlan:total => { entry.total=total; report(entry,'figures'); },
      onRaster:(row,plate) => keepRaster(entry,row,plate),
      onFigure:id => finishFigure(entry,id)
    }));
  }
  function prepare(owner = identity()) {
    if (!owner.hash || !bridge()?.panelCropReady) return;
    if (session && matches(session.owner)) return session;
    dispose();
    const entry = {owner, controller:new AbortController(), cache:new Map(), bytes:0,
      finished:new Set(), waiting:new Map(), preferred:'', total:0, status:null, ended:false};
    session = entry;
    report(entry,'scanning');
    const prepareGeometry = async () => {
      current(owner);
      const catalog = await store.read(owner.hash);
      current(owner);
      if (session !== entry) return;
      let complete = catalog.complete;
      if (!complete) ({complete} = await extract(entry,catalog));
      current(owner);
      if (session !== entry) return;
      const indexed = complete && catalog.complete ? catalog : await store.read(owner.hash);
      if (session !== entry) return;
      const live = globalThis.__brevessNativePdfFigures;
      if (live?.documentHash === owner.hash && !catalog.complete) {
        store.applyArtworkPages(live.figures,indexed,owner.hash);
        document.dispatchEvent(new CustomEvent('brevess:pdf-figure-inventory-ready',{detail:{
          documentHash:owner.hash,documentGeneration:owner.generation,sourceRevision:live.sourceRevision,figureCount:live.figures.length}}));
      }
      return {catalog, complete};
    };
    // Identical reader tabs share durable geometry and cannot start duplicate scans.
    const geometry = navigator.locks.request('brevess-pdf-artwork-'+owner.hash,
      {signal:entry.controller.signal}, prepareGeometry);
    entry.ready = geometry.then(async result => {
      if (!result || session !== entry) return;
      const {catalog,complete} = result;
      const ids = new Set(catalog.figures.map(r=>r.figureId).filter(Boolean));
      entry.total = Math.max(ids.size,entry.total);
      let allReady=complete;
      while (ids.size && session === entry) {
        const id = ids.has(entry.preferred) ? entry.preferred : ids.values().next().value;
        ids.delete(id);
        try { await warmSaved(entry,artworkRows(catalog,id)); } catch { allReady=false; }
        finishFigure(entry,id);
      }
      report(entry,allReady ? 'complete' : 'partial');
    }).catch(error => {
      if (session === entry) {entry.error=error; report(entry,'partial');}
    }).finally(() => {
      entry.ended = true;
      for (const pending of entry.waiting.values()) pending.resolve();
      entry.waiting.clear();
    });
    return entry;
  }
  async function waitForFigure(owner,id) {
    let entry = prepare(owner);
    if (entry?.ended && entry.status?.phase === 'partial' && !entry.finished.has(id)) {
      dispose();
      entry = prepare(owner);
    }
    if (!entry) throw Error('PDF 原页尚未就绪');
    if (!entry.ended && !entry.finished.has(id)) {
      entry.preferred = id;
      let pending=entry.waiting.get(id);
      if (!pending) {
        pending={};
        pending.promise=new Promise(resolve=>{pending.resolve=resolve;});
        entry.waiting.set(id,pending);
      }
      await pending.promise;
    }
    current(owner);
    if (entry.error) throw entry.error;
  }
  function open(figureId = '', label = '', onAsk) {
    return globalThis.BrevessArticleFigures.openGallery({figureId,label},galleryReader(),onAsk);
  }
  async function lookupArtwork(owner, figureId, select, extract = true) {
    current(owner);
    const entry = session;
    if (extract && entry && matches(owner) && !entry.finished.has(figureId)) entry.preferred = figureId;
    let catalog = await store.read(owner.hash);
    let found = select(catalog);
    if (!catalog.complete && extract && !found) {
      await waitForFigure(owner,figureId);
      catalog = await store.read(owner.hash);
      found = select(catalog);
    }
    current(owner);
    return found;
  }
  function lookup(figureId, label, {extract=true} = {}) {
    return lookupArtwork(identity(), figureId, catalog => store.find(catalog,figureId,label), extract);
  }
  async function renderArtwork(owner, row, rect, edge, mask) {
    current(owner);
    if (!bridge().panelCropReady) {
      await new Promise((resolve,reject) => {
        const ready = () => finish(resolve);
        const finish = (fn,value) => {
          clearTimeout(timeout);
          document.removeEventListener('brevess:pdf-panel-renderer-ready',ready);
          fn(value);
        };
        const timeout = setTimeout(() => finish(reject,new Error('PDF 原页尚未就绪，请稍后再试')),15000);
        document.addEventListener('brevess:pdf-panel-renderer-ready',ready);
        if (bridge().panelCropReady) ready();
      });
      current(owner);
    }
    const image = await bridge().command('renderPanelCrop',row.page,rect,row.pageSize,owner.hash,edge,mask);
    current(owner);
    if (!image?.dataUrl || image.documentHash !== owner.hash) throw new Error('未能读取当前 PDF 的裁图');
    return image;
  }
  function artworkRows(catalog,id) {
    return catalog.figures.filter(r=>r.figureId===id && store.pageRect([0,0,1,1],r.figureBox,[1,1],r.pageSize))
      .sort((a,b)=>a.page-b.page || a.key.localeCompare(b.key));
  }
  function galleryPages(rows, figure) {
    if (figure?.artworkCoverage!=='complete' || figure.artworkPageEvidence!=='user-selection') return rows;
    return figure.artworkPageNumbers.flatMap(page=>{
      const candidates=rows.filter(r=>r.page===page), manual=candidates.filter(r=>r.manualPage);
      return manual.length ? manual : candidates.length ? candidates : [{page,unlocated:true}];
    });
  }
  async function rowsFor(owner,id) {
    const stored=await lookupArtwork(owner,id,catalog=>{
      const rows=artworkRows(catalog,id);
      return rows.length ? rows : null;
    });
    current(owner);
    const figure=globalThis.__brevessNativePdfFigures?.figures?.find(f=>f.figureId===id);
    const rows=galleryPages(stored || [],figure);
    if (!rows.length && figure) rows.push({page:figure.artworkPageRecommendation?.[0] || figure.pageNumber,unlocated:true});
    for (const [i,row] of rows.entries()) {
      if (!row.unlocated || row.pageSize) continue;
      const {pageSize}=await bridge().command('renderPanelCrop',row.page,wholePage,null,owner.hash,96);
      current(owner);
      rows[i]={...row,key:id+'/manual-page-'+row.page,figureId:id,name:figure.figureLabel,title:figure.caption,
        manualPage:true,pageSize,figureBox:[0,0,...pageSize],sourcePixels:pageSize,panels:[]};
    }
    return rows.length ? rows : null;
  }
  async function artworkAnchor(figureId,preferredPages=[],restrict=false) {
    const rows=await rowsFor(identity(),figureId);
    if (!rows) return null;
    const row=preferredPages.map(page=>rows.find(r=>r.page===page)).find(Boolean) || (!restrict && rows[0]);
    if (!row) return null;
    if (row.unlocated) return null;
    const rect=store.pageRect([0,0,1,1],row.figureBox,[1,1],row.pageSize);
    return {page:row.page,top:rect.y*row.pageSize[1]};
  }
  async function preview(figureId, requestedEdge = 900) {
    const maxEdge = Math.max(256, Math.min(2400, Number(requestedEdge) || 900));
    const owner = identity();
    const rows = await rowsFor(owner,figureId);
    if (!rows) throw Error('未找到这幅 Figure 的原图区域，可打开原页核对');
    const images = [];
    for (const row of rows) {
      const rect = store.pageRect([0,0,1,1], row.figureBox, [1,1], row.pageSize);
      if (!rect) throw Error('这幅 Figure 的原图边界需要核对');
      const warm = maxEdge <= figureEdge && cached(owner,row,'');
      const image = warm || await renderArtwork(owner,row,rect,Math.ceil(maxEdge / Math.sqrt(rows.length)));
      images.push({...image, panelIndex:images.length, panelRegions:row.panels.filter(p=>p.rect.x>=rect.x-1e-6 && p.rect.y>=rect.y-1e-6 &&
        p.rect.x+p.rect.width<=rect.x+rect.width+1e-6 && p.rect.y+p.rect.height<=rect.y+rect.height+1e-6).map(panel => ({
        label:panel.label, rect:store.relative(panel.rect,rect), mask:panel.mask
      }))});
    }
    const figure=globalThis.__brevessNativePdfFigures?.figures?.find(item=>item.figureId===figureId);
    return {name:rows[0].name, caption:figure?.caption || rows[0].title, pages:[...new Set(rows.map(row => row.page))], images};
  }
  async function picture(figureId,label,edge,index) {
    const owner = identity();
    let hit;
    if (Number.isInteger(index) && index >= 0) {
      const row=(await rowsFor(owner,figureId))?.[index];
      const panel=row?.panels.find(p=>p.label.toUpperCase()===String(label).toUpperCase());
      if (panel) hit={row,panel};
    } else hit=await lookup(figureId,label);
    if (!hit) throw new Error('未找到唯一对应的 Panel，可打开原页补选或校正');
    const {row,panel} = hit;
    const image = (edge === panelEdge && cached(owner,row,panel.label)) ||
      await renderArtwork(owner, row, panel.rect, edge, panel.mask);
    return {...image,figureId,label:panel.label,page:row.page,name:row.name,title:row.title,
      attachmentId:store.attachmentId(owner.hash,figureId,panel.label),
      caption:panel.authorText,legend:panel.legend,needsReview:panel.needsReview,ambiguous:panel.ambiguous};
  }
  const wholePage = {x:0,y:0,width:1,height:1};
  const fullRect = row => store.pageRect([0,0,1,1],row.figureBox,[1,1],row.pageSize);
  function union(a,b) {
    const x=Math.min(a.x,b.x), y=Math.min(a.y,b.y);
    return {x,y,width:Math.max(a.x+a.width,b.x+b.width)-x,height:Math.max(a.y+a.height,b.y+b.height)-y};
  }
  async function correctedArtwork(figureId, pages) {
    const owner=identity(), catalog=await store.read(owner.hash); current(owner);
    const live=globalThis.__brevessNativePdfFigures;
    const figure=live?.documentHash===owner.hash && live.figures.find(f=>f.figureId===figureId);
    const crop=figure?.nativeArtworkCrop;
    return pages.map(page => {
      const rows=artworkRows(catalog,figureId).filter(row=>row.page===page && row.edit && row.galleryEdit);
      if (!rows.length) {
        return crop?.page===page && pages.length===1 && figure.sourceFingerprint===owner.hash &&
          figure.artworkPageEvidence==='verified-page-regions' && figure.artworkCoverage==='complete' &&
          store.validCuts([crop.rect]) ? crop : null;
      }
      const rect=rows.map(fullRect).reduce(union);
      return {page,rect,pageSize:rows[0].pageSize,edit:rows.map(r=>r.edit).join('/')};
    });
  }
  function galleryReader() {
    // This adapter belongs to the PDF generation for which the dialog was opened.
    const owner=identity();
    async function list(preferred) {
      current(owner);
      const live=globalThis.__brevessNativePdfFigures;
      if (live?.documentHash!==owner.hash) throw Error('请等待 PDF 图像目录就绪。');
      const ids=live.figures.map(f=>f.figureId);
      if (preferred && ids.includes(preferred)) await rowsFor(owner,preferred);
      const catalog=await store.read(owner.hash);
      current(owner);
      const result=[];
      for (const id of new Set([...ids,...catalog.figures.map(r=>r.figureId).filter(Boolean)])) {
        const rows=galleryPages(artworkRows(catalog,id),live.figures.find(f=>f.figureId===id));
        const name=live.figures.find(f=>f.figureId===id)?.figureLabel || rows[0]?.name || id;
        if (!rows.length) result.push({figureId:id,index:0,name});
        rows.forEach((r,index)=>result.push({figureId:id,index,name:rows.length===1 ? name : name+' · 第 '+r.page+' 页'}));
      }
      return result;
    }
    async function rowFor(id,index) {
      const row=(await rowsFor(owner,id))?.[index];
      if (!row) throw Error('未找到这幅图的原图页。');
      return row;
    }
    const fingerprint=row=>JSON.stringify([owner.hash,row.key,row.page,row.figureBox,row.edit]);
    async function inspect(id,index,edit) {
      let row=await rowFor(id,index);
      const [width,height]=row.pageSize;
      if (edit) {
        const {label,rect,cuts=[],polygon,additions}=edit, frame=edit.target==='figure';
        if (fingerprint(row)!==edit.fingerprint) throw Error('校正记录已更新，请重新打开原图。');
        if ((!frame && !/^[A-Z]$/.test(label)) || !store.validCuts([rect]) || !store.validCuts(cuts) || !store.validOutline(polygon,additions) ||
            rect.width*width<4 || rect.height*height<4) throw Error('请在 PDF 原页重新框选。');
        const next=frame || row.unlocated ? rect : union(fullRect(row),rect);
        const figureBox=[next.x*width,next.y*height,(next.x+next.width)*width,(next.y+next.height)*height];
        let updated;
        if (frame) {
          const entry = prepare(owner);
          if (!entry) throw Error('PDF 原页尚未就绪');
          const figure = globalThis.__brevessNativePdfFigures?.figures?.find(item => item.figureId === id);
          const geometry = await withPanelDetector(entry, (detector, source) =>
            detector.reframe(source, row, figureBox, figure, () => matches(owner) && session === entry));
          updated = {...row, ...geometry};
        } else {
          const sourcePixels=[Math.max(1,Math.round(next.width*width*3)),Math.max(1,Math.round(next.height*height*3))];
          const previous=row.panels.find(p=>p.label.toUpperCase()===label);
          const keep=edit.preserveMask && store.sameRect(previous?.rect,rect);
          const panels=row.panels.filter(p=>p!==previous).concat({...previous,label,rect,
            mask:{...(keep ? previous.mask : null),cuts,polygon,additions},method:'manual',needsReview:false,ambiguous:false});
          for (let i=0;i<panels.length;i++) {
            const p=panels[i], box=p.rect;
            panels[i]={...p,pixelBox:[(box.x-next.x)/next.width*sourcePixels[0],(box.y-next.y)/next.height*sourcePixels[1],
              (box.x+box.width-next.x)/next.width*sourcePixels[0],(box.y+box.height-next.y)/next.height*sourcePixels[1]]};
          }
          updated = {...row,figureBox,sourcePixels,panels:panels.sort((a,b)=>a.label.localeCompare(b.label))};
        }
        current(owner);
        row=await store.put(owner.hash,{...updated,galleryEdit:true,unlocated:false},true,row.edit);
        current(owner);
        document.dispatchEvent(new CustomEvent('brevess:pdf-artwork-edited',{detail:{figureId:id,edit:row.edit}}));
      }
      const panels=[];
      for (const panel of row.panels) {
        const thumb=await renderArtwork(owner,row,panel.rect,180,panel.mask);
        panels.push({label:panel.label,rect:panel.rect,cuts:panel.mask?.cuts,mask:panel.mask,
          thumb:thumb.dataUrl,caption:panel.authorText,needsReview:panel.needsReview});
      }
      return {figureId:id,index,width,height,page:row.page,figureRect:fullRect(row),panels,
        expected:panels.map(p=>p.label),fingerprint:fingerprint(row)};
    }
    async function drawOriginal(id,index,canvas,stillCurrent) {
      const row=await rowFor(id,index);
      const crop=await renderArtwork(owner,row,wholePage,1600);
      const img=new Image(); img.src=crop.dataUrl; await img.decode();
      current(owner);
      if (stillCurrent()) {
        canvas.width=img.naturalWidth; canvas.height=img.naturalHeight;
        canvas.getContext('2d').drawImage(img,0,0);
      }
    }
    async function labels(id,index) {
      const row = await rowFor(id,index);
      return row.panels.map(p => p.label);
    }
    return {list,labels,inspect,drawOriginal,picture:(...args)=>{current(owner);return picture(...args);}};
  }
  document.getElementById('pdfReaderPanels').addEventListener('click',() => open());
  document.addEventListener('brevess:pdf-panel-renderer-ready',() => prepare());
  document.addEventListener('brevess:pdf-source-changing',dispose);
  addEventListener('pagehide',dispose,{once:true});
  async function journalSources(figure, report = () => {}) {
    report('读取 PDF 原页及分图位置');
    const owner=identity(), rows=await rowsFor(owner,figure.figureId)||[];
    const located=rows.filter(row=>!row.unlocated);
    const sources=[];
    for (const row of located) {
      const frame=fullRect(row);
      let panels=row.panels.map(p=>({...p,pageRect:p.rect,rect:store.relative(p.rect,frame)}));
      const expected=(figure.panelHints||[]).map(p=>String(p).toUpperCase());
      // Cross-check uncertain automatic PDF segmentation on the original
      // artwork alone. A page containing several Figures is never a substitute.
      if (located.length===1 && expected.length>1 && !panels.some(p=>p.method==='manual') &&
          expected.some(label=>!panels.some(p=>String(p.label).toUpperCase()===label && !p.needsReview && !p.ambiguous))) {
        report('重新渲染原图，核对分图边界');
        const image=await renderArtwork(owner,row,frame,'journal-scan');
        const worker=new Worker(chrome.runtime.getURL('core/web-panel-worker.js'));
        try {
          const detected=await new Promise((resolve,reject)=>{
            const timer=setTimeout(()=>reject(Error('PDF 分图核对超时')),25000);
            worker.onmessage=e=>{clearTimeout(timer);resolve(e.data.panels||[]);};
            worker.onerror=e=>{clearTimeout(timer);reject(Error(e.message));};
            worker.postMessage({raster:image.dataUrl,expected,direct:'',sourceWidth:image.width,sourceHeight:image.height});
          });
          current(owner);
          if (detected.length===expected.length && expected.every(label=>detected.some(p=>p.label===label && !p.needsReview))) {
            panels=detected.map(p=>({...p,pageRect:{x:frame.x+p.rect.x*frame.width,y:frame.y+p.rect.y*frame.height,
              width:p.rect.width*frame.width,height:p.rect.height*frame.height}}));
          }
        } catch(error) {current(owner);}
        finally {worker.terminate();}
      }
      sources.push({aspect:frame.width*row.pageSize[0]/(frame.height*row.pageSize[1]),panels,
        wholeVerified:rows.length===1 && !row.manualPage && (frame.width<1 || frame.height<1),
        render:p=>renderArtwork(owner,row,p.pageRect||frame,'journal-club',p.mask)});
    }
    return {sources};
  }
  globalThis.__brevessPdfPanels = {journalSources,open,lookup,picture,preview,artworkAnchor,galleryReader,correctedArtwork,
    preparationStatus: () => session?.status};
})();
