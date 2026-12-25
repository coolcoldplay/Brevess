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
  async function readPlateAsset(parent,adapter) {
    const inventory=parent.sourceSnapshot?.inventory;
    if (inventory?.figureId!==parent.figureId || inventory.sourceMismatch) return null;
    let asset=await adapter.readSavedFigureOriginal(parent.source,null,{singlePlate:true});
    if (!asset && inventory.imageAssetPath && inventory.imageSha256) {
      asset=await adapter.readImage({source:parent.source,relativePath:inventory.imageAssetPath,
        sha256:inventory.imageSha256,mimeType:inventory.mimeType || 'image/png'});
    }
    if (!asset && inventory.analysisImages?.length===1 && inventory.analysisImages[0]?.dataUrl) {
      asset=await adapter.readInlineImage({source:parent.source,dataUrl:inventory.analysisImages[0].dataUrl});
    }
    if (asset?.availability!=='local' || !/^image\/(jpeg|png|gif|webp|avif)$/i.test(asset.mimeType)) return null;
    return asset;
  }
  async function locatePanels(parent,asset,bitmap,labels) {
    const inventory=parent.sourceSnapshot.inventory;
    const hints=inventory.panelHints?.length ? inventory.panelHints : parent.data?.panels?.map(p=>p.panelId) || [];
    const expected=[...new Set(hints.map(id=>String(id).toUpperCase()).filter(id=>/^[A-Z]$/.test(id)))].sort();
    const result=await detectLocal(bitmap,expected);
    if (!result?.fingerprint) return [];
    return Promise.all(labels.map(async label=>{
      const matches=result.panels.filter(p=>p.label===label && !p.ambiguous);
      let panel=matches.length===1 ? matches[0] : null;
      const store=SciLLM.PdfPanelEvidence;
      if (asset.pageUrl) {
        const url=new URL(asset.pageUrl);url.hash='';
        const hash=await SciLLM.wbSha256(new TextEncoder().encode(url.href));
        const key=['webPanelRect.v1',hash,parent.figureId,result.fingerprint,label].join(':');
        const edit=(await chrome.storage.local.get(key))[key];
        if (edit && validBox(edit) && store.validCuts(edit.cuts || []) && store.validOutline(edit.polygon,edit.additions)) {
          const mask=edit.preserveMask && store.sameRect(edit,panel?.rect) ? panel.mask : null;
          panel={manual:true,rect:edit,mask:{...mask,cuts:edit.cuts,polygon:edit.polygon,additions:edit.additions}};
        }
      }
      const b=panel?.rect;
      if (!validBox(b) || (b.width>=.999 && b.height>=.999)) return null;
      return {...panel,label};
    }));
  }
  // A partial sequence, caption text or intersecting candidates can assign
  // a letter to the wrong experiment. Keep verified manual boxes only.
  function reliableRects(hits,expected) {
    const ok=hits.filter(Boolean);
    const overlap=(a,b)=>{
      const x=Math.min(a.x+a.width,b.x+b.width)-Math.max(a.x,b.x);
      const y=Math.min(a.y+a.height,b.y+b.height)-Math.max(a.y,b.y);
      return x>0 && y>0 && x*y>.15*Math.min(a.width*a.height,b.width*b.height);
    };
    if(ok.length!==expected || ok.some(({rect,needsReview},i)=>
      needsReview || rect.height<.075 || rect.width<.075 ||
      ok.slice(i+1).some(other=>overlap(rect,other.rect))))return ok.filter(h=>h.manual);
    return ok;
  }
  // Resolve a saved citation to the current source, not a path or a crop
  // supplied by the imported project. Both tokens must still match after OCR.
  // A local PDF may have a reviewed block but no separately saved raster.
  // Render the verified original page, never a speculative panel crop.
  function pdfEvidencePage(f) {
    if (!/^pdf-/.test(f?.sourceKind) || f.sourceExternal || f.sourceMismatch ||
        !/^[a-f0-9]{64}$/.test(f.documentHash) || f.sourceFingerprint!==f.documentHash) return null;
    const fixed=['user-selection','manifest'].includes(f.artworkPageEvidence);
    const pages=!fixed && f.artworkPageEvidence==='caption-anchor-page' && f.artworkPageRecommendation?.length
      ? f.artworkPageRecommendation : f.artworkPageNumbers;
    if (!Array.isArray(pages) || pages.length!==1 || !Number.isSafeInteger(pages[0]) ||
        pages[0]<1 || !Number.isSafeInteger(f.pdfPageCount) || pages[0]>f.pdfPageCount) return null;
    return {number:pages[0],verified:f.artworkPageEvidence==='user-selection'};
  }
  globalThis.SciLLM.pdfEvidencePage=pdfEvidencePage;
  async function renderEvidencePage(f,letters) {
    const page=pdfEvidencePage(f);
    if (!page) return null;
    const source=await SciLLM.loadOriginalPdfSource(f.documentHash);
    if (!source?.blob) return null;
    const bytes=new Uint8Array(await source.blob.arrayBuffer());
    if (await SciLLM.wbSha256(bytes)!==f.documentHash) throw Error('PDF 原件与引用版本不符。');
    const lib=await import('../vendor/pdfjs/build/pdf.min.mjs');
    const base=chrome.runtime.getURL('vendor/pdfjs/');
    lib.GlobalWorkerOptions.workerSrc=base+'build/pdf.worker.min.mjs';
    const task=lib.getDocument({data:bytes,cMapUrl:base+'cmaps/',cMapPacked:true,
      standardFontDataUrl:base+'standard_fonts/',wasmUrl:base+'wasm/',iccUrl:base+'iccs/',
      isEvalSupported:false,verbosity:0});
    const locked=new Promise((_,reject)=>{task.onPassword=()=>reject(Error('请在阅读器中解锁 PDF 原文'));});
    const canvas=document.createElement('canvas');
    try {
      const doc=await Promise.race([task.promise,locked]);
      if (doc.numPages!==f.pdfPageCount) return null;
      const sheet=await doc.getPage(page.number);
      const size=sheet.getViewport({scale:1});
      const viewport=sheet.getViewport({scale:Math.min(4,2400/Math.max(size.width,size.height))});
      canvas.width=Math.ceil(viewport.width);canvas.height=Math.ceil(viewport.height);
      await sheet.render({canvasContext:canvas.getContext('2d',{alpha:false}),viewport}).promise;
      const blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/png'));
      if (!blob) return null;
      const scope=await SciLLM.wbSha256(new TextEncoder().encode(JSON.stringify([f.documentHash,f.figureId,page.number,'page'])));
      return {blob,scope,letters,panels:[],labels:[],pdfPage:page.number,userSelected:page.verified};
    } finally { canvas.width=canvas.height=0;await task.destroy(); }
  }
  async function readEvidencePlate(row,adapter) {
    const ref=row.source;
    if(!['panel','block','figure'].includes(row.type) || row.sourceMismatch || !row.figureId ||
       !ref?.bindings?.some(b=>b.relativePath==='figures/inventory.json'))return null;
    const changed=()=>Error('来源版本已变化，请先核对素材并更新引用。');
    try {
      await adapter.validateReference(ref);
      const view=await adapter.readWorkspace(ref);
      const rows=adapter.projectResources(view,SciLLM).resources;
      const candidates=rows.filter(r=>r.type===row.type && r.figureId===row.figureId &&
        r.source.resourceId===ref.resourceId && r.panelId===row.panelId && r.blockId===row.blockId &&
        SciLLM.wbJson(r.source)===SciLLM.wbJson(ref));
      if(candidates.length!==1)throw changed();
      const saved=candidates[0];
      const parents=rows.filter(r=>r.type==='figure' && r.id===(row.type==='figure'?saved.id:saved.parentResourceId));
      if(parents.length!==1)return null;
      const parent=parents[0],asset=await readPlateAsset(parent,adapter);
      const letters=(row.type==='block'?saved.data.panelIds:row.type==='panel'?[saved.panelId]:[]) || [];
      if(!asset){
        const page=await renderEvidencePage(parent.sourceSnapshot?.inventory,letters);
        await adapter.validateReference(ref);
        return page;
      }
      const blob=new Blob([asset.bytes],{type:asset.mimeType});
      const ids=parent.data.panels.map(p=>p.panelId).filter(x=>/^[a-z]$/i.test(x));
      const labels=ids.map(x=>x.toUpperCase()).filter((x,i,all)=>all.indexOf(x)===all.lastIndexOf(x));
      let panels=[];
      if(labels.length){
        const bitmap=await createImageBitmap(blob);
        try {
          const hits=await locatePanels(parent,asset,bitmap,labels).catch(()=>[]);
          panels=reliableRects(hits,labels.length).map(({label,rect:r})=>[ids.find(id=>id.toUpperCase()===label),
            [r.x,r.y,r.x+r.width,r.y+r.height].map(v=>Math.min(100,v*100))]);
        } finally {bitmap.close();}
      }
      await adapter.validateReference(ref);
      const sha=await SciLLM.wbSha256(asset.bytes);
      const scope=await SciLLM.wbSha256(new TextEncoder().encode(
        JSON.stringify([ref.workspaceId,ref.workspaceGeneration,row.figureId,sha])));
      return {blob,panels,letters,scope,labels:ids};
    } catch(error) {
      if(error.code==='WORKBENCH_SOURCE_VERSION_CHANGED')throw changed();
      throw error;
    }
  }
  globalThis.SciLLM.readEvidencePlate=readEvidencePlate;
  async function localPanelReference(row, parent, adapter) {
    if (row?.type!=='panel' || row.pdfPanelHash || row.sourceMismatch || parent?.sourceMismatch ||
        !row.source || !parent?.source || row.parentResourceId!==parent.id ||
        row.figureId!==parent.figureId || row.source.workspaceId!==parent.source.workspaceId ||
        row.source.workspaceGeneration!==parent.source.workspaceGeneration ||
        row.source.resourceId!==row.figureId+'::panel:'+row.panelId ||
        parent.source.resourceId!==row.figureId) return null;
    const label=String(row.panelId).toUpperCase();
    if (!/^[A-Z]$/.test(label)) return null;
    const asset=await readPlateAsset(parent,adapter);
    if(!asset)return null;
    const bitmap=await createImageBitmap(new Blob([asset.bytes],{type:asset.mimeType}));
    try {
      const [panel]=await locatePanels(parent,asset,bitmap,[label]);
      if(!panel)return null;
      const b=panel.rect;
      const w=bitmap.width*b.width,h=bitmap.height*b.height,scale=Math.min(1,600/Math.max(w,h));
      const canvas=document.createElement('canvas');
      canvas.width=Math.max(1,Math.round(w*scale));canvas.height=Math.max(1,Math.round(h*scale));
      const ctx=canvas.getContext('2d',{alpha:false});
      ctx.fillStyle='white';ctx.fillRect(0,0,canvas.width,canvas.height);
      ctx.drawImage(bitmap,bitmap.width*b.x,bitmap.height*b.y,w,h,0,0,canvas.width,canvas.height);
      if(panel.mask)SciLLM.PdfPanelEvidence.paintMask(ctx,panel.mask,canvas.width,canvas.height);
      return {resourceId:row.id,figureId:row.figureId,panelId:row.panelId,sha256:asset.sha256,
        needsReview:!!panel.needsReview,image:canvas.toDataURL('image/jpeg',.92)};
    } finally {bitmap.close();}
  }
  globalThis.SciLLM.localPanelReference=localPanelReference;
})();
