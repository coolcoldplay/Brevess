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
