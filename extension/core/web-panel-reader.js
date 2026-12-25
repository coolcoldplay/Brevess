// HTML Figures keep their original publisher resource. The detector sees a
// bounded raster; the final crop always comes from the owning source image.
(() => {
  const whole = {x:0,y:0,width:1,height:1};
  const currentPage = () => location.href.split('#')[0];
  const letter = v => /^[a-z]$/i.test(String(v || '').trim()) ? String(v).trim().toUpperCase() : '';
  const cleanRect = value => {
    if (!value) return null;
    const {x,y,width,height} = value;
    return [x,y,width,height].every(Number.isFinite) && x>=0 && y>=0 && width>0 && height>0 &&
      x+width<=1.000001 && y+height<=1.000001 ? {x,y,width,height} : null;
  };
  function directLabel(img) {
    if (img?.importedKey) return '';
    const explicit = img.closest('[data-panel-id],[data-subfigure],[data-panel]');
    for (const el of [...new Set([img,explicit])].filter(Boolean)) {
      for (const key of ['data-panel','data-panel-id','data-subfigure','aria-label','alt']) {
        const match = /^\s*(?:panel\s*)?\(?([a-z])\)?\s*$/i.exec(el.getAttribute(key) || '');
        if (match) return letter(match[1]);
      }
    }
    return '';
  }
  function sources(figure) {
    if (!figure || figure.sourceExternal || figure.sourceKind === 'pdf-page-caption') return [];
    const seen = new Set();
    return Array.from(figure.imageElements || []).filter(img => {
      if (!img?.isConnected) return false;
      // Nature's Extended Data plates use an <a data-supp-info-image>
      // with no src. The same declared raster can also have a lazy <img>.
      const key = linkedThumbnail(img) || img.currentSrc || img.src;
      if (!key || seen.has(key)) return false;
      seen.add(key); return true;
    });
  }
  // Imported supplements have no <img> on the article. Use the same validated
  // workspace image as the full preview, scoped to this paper and asset.
  const importedSlots = new Map();
  function panelSources(figure) {
    if (!figure?.sourceExternal) return sources(figure);
    const dataUrl = figure.analysisImages?.[0]?.dataUrl;
    if (!dataUrl && !importedPdfFigureImageRef(figure)) return [];
    const key = previewKey(figure);
    const slot = importedSlots.get(key);
    if (slot && slot.dataUrl === dataUrl) return [slot];
    const entry = {importedKey:key, dataUrl};
    importedSlots.set(key, entry);
    // Do not pin the entire imported gallery in memory.
    if (importedSlots.size > 3) importedSlots.delete(importedSlots.keys().next().value);
    return [entry];
  }
  function sourceCurrent(figure, img) {
    if (!img.importedKey) return img.isConnected;
    const current = findFigureAnalysisTarget(figure.figureId);
    return current?.sourceExternal && previewKey(current) === img.importedKey &&
      current.analysisImages?.[0]?.dataUrl === img.dataUrl &&
      (!!img.dataUrl || !!importedPdfFigureImageRef(current));
  }
  async function importedPicture(figure, slot) {
    const image = slot.dataUrl ? (await preparePersistedFigureImages(figure))[0] : await readImportedPdfFigureImage(figure);
    if (!image?.dataUrl || !sourceCurrent(figure, slot)) throw Error('补充图已变化，请重新选择');
    return image;
  }
  function expected(figure) {
    return [...new Set((figure.panelHints || []).map(letter).filter(Boolean))].sort();
  }
  function captionFor(figure,label) {
    return (SciLLM.splitFigureCaptionByPanelGroups(figure.caption) || [])
      .filter(b => b.panels.includes(label)).map(b => b.text).join(' ').slice(0,4000);
  }
  function list() {
    const inventory = typeof getFigureViewerInventory === 'function' ? getFigureViewerInventory() : getFigureWorkspaceInventory();
    return inventory.flatMap(figure => {
      const images = panelSources(figure);
      return images.map((img,index) => {
        const d = directLabel(img);
        const suffix = images.length>1 ? (d ? ' · '+d : ' · 图像 '+(index+1)) : '';
        return {figureId:figure.figureId,index,name:figure.figureLabel+suffix,title:figure.title || '',direct:d};
      });
    });
  }
  function signature(figure,img) {
    if (img.importedKey) return img.importedKey;
    const saved = getSavedFigureOriginalAnalysisSource(img,figure);
    return JSON.stringify([currentPage(), figure.figureId, SciLLM.figureImageRequestIdentity(img),
      saved?.cacheKey, saved?.sha256, directLabel(img)]);
  }
  let recent;
  const loading = new WeakMap();
  function discard(entry) {
    if (!entry) return;
    clearTimeout(entry.timer); entry.expired=true;
    if (!entry.users && entry.source!==entry.img) releaseFigureImage(entry.source);
  }
  async function withSource(figure,img,work) {
    const sig = signature(figure,img);
    let entry = recent?.img===img && recent.sig===sig ? recent : null;
    if (!entry) {
      let load = loading.get(img);
      if (!load || load.sig!==sig) {
        const read = img.importedKey
          ? importedPicture(figure,img).then(image => loadFigureImage(image.dataUrl))
          : loadPreparedFigureSource(img,Date.now()+24000,null,figure);
        const promise = read.then(source => {
          if (!sourceCurrent(figure,img) || signature(figure,img)!==sig) {
            if (source!==img) releaseFigureImage(source);
            throw Error('网页原图已切换，请重新选择');
          }
          const next = {source,img,sig,users:0,expired:false};
          discard(recent); recent=next;
          next.timer=setTimeout(() => {if(recent===next){recent=null;discard(next);}},35000);
          return next;
        });
        load = {sig,promise}; loading.set(img,load);
        promise.finally(() => {if (loading.get(img)===load) loading.delete(img);}).catch(() => {});
      }
      entry=await load.promise;
    }
    if (entry.expired) throw Error('原图已切换，请重试');
    entry.users++;
    try {
      const result=await work(entry.source,sig);
      if (!sourceCurrent(figure,img) || signature(figure,img)!==sig) throw Error('当前网页原图已变化，请重新提取');
      return result;
    } finally { if (--entry.users===0 && entry.expired && entry.source!==img) releaseFigureImage(entry.source); }
  }
  addEventListener('pagehide', () => {discard(recent); recent=null; importedSlots.clear();});
  function raster(source, edge = 1750) {
    const w = source.naturalWidth || source.width, h = source.naturalHeight || source.height;
    const scale = Math.min(1,edge/Math.max(w,h));
    const canvas = document.createElement('canvas');
    canvas.width=Math.max(1,Math.round(w*scale)); canvas.height=Math.max(1,Math.round(h*scale));
    const ctx=canvas.getContext('2d',{alpha:false,willReadFrequently:true});
    ctx.fillStyle='white'; ctx.fillRect(0,0,canvas.width,canvas.height);
    ctx.drawImage(source,0,0,canvas.width,canvas.height);
    const data=canvas.toDataURL('image/png');
    canvas.width=canvas.height=1;
    return data;
  }
  const recentModels = new Map(), sourceModels = new WeakMap(), warmed = new WeakMap();
  async function detect(source,labels,direct,w,h,edge,unletteredCaption = false) {
    const data=raster(source,edge);
    const hash = globalThis.crypto?.subtle ? Array.from(new Uint8Array(
      await crypto.subtle.digest('SHA-256',new TextEncoder().encode(data))), n=>n.toString(16).padStart(2,'0')).join('') : '';
    const key=hash && JSON.stringify([hash,w,h,direct,labels,unletteredCaption]);
    let result=key && recentModels.get(key);
    if (!result) {
      result=chrome.runtime.sendMessage({type:'WEB_FIGURE_PANEL_ANALYZE',job:{
        raster:data,expected:labels,direct,sourceWidth:w,sourceHeight:h,unletteredCaption
      }}).then(answer=>{
        if (!answer?.result) throw Error(answer?.error || '未能读取网页 Panel');
        return answer.result;
      });
      if (key) {
        recentModels.set(key,result);
        if (recentModels.size>12) recentModels.delete(recentModels.keys().next().value);
        result.catch(()=>{if(recentModels.get(key)===result)recentModels.delete(key);});
      }
    }
    return result;
  }
  async function describe(figure,img,source) {
    const labels = expected(figure), direct=directLabel(img), pageUrl=currentPage();
    const legend = String(figure.caption || '').replace(/^\s*(?:fig(?:ure)?\.?\s*)?\d+[.:\s]*/i, '').trim();
    const unletteredCaption = !direct && !labels.length && legend.length > 20 && !/\b(?:panels?|subfigures?)\b/i.test(legend);
    const w=source.naturalWidth || source.width, h=source.naturalHeight || source.height;
    const sig=JSON.stringify([signature(figure,img),labels,w,h,unletteredCaption]);
    let model=sourceModels.get(source);
    if (model?.sig!==sig) {
      model={sig,promise:detect(source,labels,direct,w,h,undefined,unletteredCaption)};
      sourceModels.set(source,model);
      model.promise.catch(()=>{if(sourceModels.get(source)===model)sourceModels.delete(source);});
    }
    const {fingerprint,panels} = await model.promise;
    if(currentPage()!==pageUrl || !sourceCurrent(figure,img)) throw Error('网页原图已切换');
    // A correction belongs to the exact image pixels and Figure. One key per
    // label also lets edits to different panels from two tabs coexist.
    const binding={figureId:figure.figureId,fingerprint,pageUrl};
    const possible=direct ? [direct] : [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'];
    const reply=await chrome.runtime.sendMessage({type:'WEB_FIGURE_PANEL_EDITS',binding,labels:possible});
    if (!reply?.rects) throw Error(reply?.error || '无法读取 Panel 校正记录');
    const output = new Map(panels.map(p=>[p.label,{...p}]));
    for (const label of possible) {
      const rect=cleanRect(reply.rects[label]);
      if (rect) {
        const saved=reply.rects[label], detected=output.get(label);
        const base=saved.preserveMask && SciLLM.PdfPanelEvidence.sameRect(rect,detected?.rect) ? detected.mask : null;
        const cuts=saved.cuts || [];
        const {polygon,additions} = saved;
        if (!SciLLM.PdfPanelEvidence.validOutline(polygon,additions)) continue;
        output.set(label,{label,rect,mask:{...base,cuts,polygon,additions},method:'manual',needsReview:false});
      }
    }
    return {fingerprint,binding,panels:[...output.values()].sort((a,b)=>a.label.localeCompare(b.label)),
      expected:direct ? [direct] : labels, sourceWidth:w,sourceHeight:h};
  }
  function getFigure(id) {
    const fig = findFigureAnalysisTarget(id);
    if (!fig || !panelSources(fig).length) throw Error('这幅 Figure 暂无可读取的网页原图');
    return fig;
  }
  function imageAt(figure,index) {
    const img = panelSources(figure)[index];
    if (!img) throw Error('原图已切换，请重新选择 Figure');
    return img;
  }
  function panelImage(figure,label) {
    const imgs=panelSources(figure), dedicated=imgs.filter(el=>directLabel(el)===label);
    if (dedicated.length===1) return dedicated[0];
    const composite=imgs.filter(el=>!directLabel(el));
    if (!dedicated.length && composite.length===1) return composite[0];
    throw Error('请在「提取与校正 Panel」选择对应的原图');
  }
  function encode(source,panel,edge) {
    return encodeFigureImageVariant(source,edge,{...panel.rect,reliable:true},true,panel.mask);
  }
  const viewedPreviews = new Map();
  const thumbnailLookups = new WeakMap();
  const viewerSourceLookups = new WeakMap();
  const pendingTiffPreviews = new Map();
  let previewBytes = 0;
  const previewKey = figure => JSON.stringify([currentPage(), figure.figureId, figure.sourceMaterialId,
    figure.sourceFingerprint, figure.imageAssetPath, figure.imageSha256, figure.identityRevision, figure.nativeTiffSource?.sourceUrl,
    figure.nativeTiffSource ? figure.caption : undefined,
    Array.from(figure.imageElements || [], el => [SciLLM.figureOriginalDisplaySourceIdentity(el), el.closest?.('a[href]')?.href])]);
  function forgetOriginal(key) {
    const entry = viewedPreviews.get(key);
    if (!entry) return;
    viewedPreviews.delete(key);
    previewBytes -= entry.size;
    if (entry.blob) URL.revokeObjectURL(entry.picture.dataUrl);
  }
  addEventListener('pagehide', () => {
    pendingTiffPreviews.clear();
    for (const key of viewedPreviews.keys()) forgetOriginal(key);
  });
  function rememberOriginal(figure, {blob, url, width, height, sourceUrl}) {
    if (!width || !height || (!blob && !/^https?:\/\//i.test(url))) return;
    const key = previewKey(figure);
    const picture = {dataUrl:blob ? URL.createObjectURL(blob) : url, width, height, original:true, sourceUrl};
    forgetOriginal(key);
    const size = (blob?.size || 0) + key.length * 2;
    viewedPreviews.set(key,{picture,blob:!!blob,size}); previewBytes += size;
    while (viewedPreviews.size > 1 && (viewedPreviews.size > 32 || previewBytes > 48*1024*1024)) {
      forgetOriginal(viewedPreviews.keys().next().value);
    }
    return picture;
  }
  function linkedThumbnail(el) {
    const source = el.getAttribute('data-supp-info-image') || el.currentSrc || el.getAttribute('data-src') ||
      el.getAttribute('data-lazy-src') || el.getAttribute('src') || el.getAttribute('data-original');
    return source && SciLLM.safeFigureSource(source,document.baseURI);
  }
  function tableFigureImage(table, edge) {
    // Paint a text-based table at its actual cell and line positions. No page
    // markup, event handlers or remote resources are copied into the preview.
    const box = table.getBoundingClientRect();
    if (!box.width || !box.height) throw Error('请展开原页的表格图后查看');
    const cells = Array.from(table.querySelectorAll('th,td'));
    if (cells.length > 600 || table.textContent.length > 16000)
      throw Error('表格图较大，点击图号可定位到原页查看');
    const scale = Math.min(2, edge / Math.max(box.width, box.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.ceil(box.width * scale));
    canvas.height = Math.max(1, Math.ceil(box.height * scale));
    const ctx = canvas.getContext('2d');
    ctx.scale(scale, scale);
    ctx.fillStyle = 'white';
    ctx.fillRect(0, 0, box.width, box.height);
    ctx.translate(-box.left, -box.top);
    const range = document.createRange();
    for (const cell of cells) {
      const rect = cell.getBoundingClientRect(), style = getComputedStyle(cell);
      for (const node of [table, cell.parentElement, cell]) {
        ctx.fillStyle = getComputedStyle(node).backgroundColor;
        ctx.fillRect(rect.x, rect.y, rect.width, rect.height);
      }
      const borders = [
        ['Top', rect.x, rect.y, rect.width, 0],
        ['Bottom', rect.x, rect.bottom, rect.width, 0],
        ['Left', rect.x, rect.y, 0, rect.height],
        ['Right', rect.right, rect.y, 0, rect.height]
      ];
      for (const [side, x, y, w, h] of borders) {
        const stroke = parseFloat(style['border' + side + 'Width']);
        if (!stroke) continue;
        ctx.fillStyle = style['border' + side + 'Color'];
        ctx.fillRect(x - (side === 'Right' ? stroke : 0), y - (side === 'Bottom' ? stroke : 0), w || stroke, h || stroke);
      }
      const walker = document.createTreeWalker(cell, NodeFilter.SHOW_TEXT);
      for (let node; (node = walker.nextNode());) {
        const textStyle = getComputedStyle(node.parentElement);
        if (textStyle.visibility !== 'visible') continue;
        ctx.font = [textStyle.fontStyle, textStyle.fontWeight, textStyle.fontSize, textStyle.fontFamily].join(' ');
        ctx.fillStyle = textStyle.color;
        ctx.textBaseline = 'middle';
        function paint(start, end) {
          range.setStart(node, start);
          range.setEnd(node, end);
          const lines = range.getClientRects();
          if (lines.length > 1 && end - start > 1) {
            const mid = start + Math.floor((end - start) / 2);
            paint(start, mid);
            paint(mid, end);
          } else if (lines[0]?.width) {
            const r = lines[0];
            ctx.fillText(node.data.slice(start, end), r.left, r.top + r.height / 2, r.width);
          }
        }
        if (node.length && node.data.trim()) paint(0, node.length);
      }
    }
    return {dataUrl: canvas.toDataURL('image/png'), width: canvas.width, height: canvas.height};
  }

  function typesetFigurePictures(figure, edge) {
    return (figure.mediaElements || []).filter(el => el.isConnected).flatMap(el => {
      if (el.tagName === 'TABLE') return [tableFigureImage(el, edge)];
      if (el.tagName !== 'OBJECT' || el.type !== 'image/svg+xml') return [];
      const url = SciLLM.safeFigureSource(el.getAttribute('data'), document.baseURI);
      // Use image decoding, never an active object/document in the preview.
      return /^https?:\/\//i.test(url) ? [{dataUrl: url, original: true}] : [];
    });
  }
  function blobOriginal(figure,resource) {
    if (!resource?.bytes?.length) return null;
    return rememberOriginal(figure,{blob:new Blob([resource.bytes],{type:resource.contentType}),
      width:resource.pixelWidth,height:resource.pixelHeight,sourceUrl:resource.requestedSourceUrl});
  }
  async function previewLinkedOriginal(figure) {
    const original = await loadSharedFigureOriginalResource(figure);
    if (!original.current()) throw Error('当前文献已切换');
    const picture = blobOriginal(figure,original.resource);
    if (picture) return picture;
    for (const src of original.sources) {
      let image;
      try { image = await loadFigureImage(src); } catch (_) { continue; }
      try {
        if (!original.current()) throw Error('当前文献已切换');
        const result = rememberOriginal(figure,{url:src,width:image.naturalWidth,height:image.naturalHeight,sourceUrl:src});
        if (result) return result;
      } finally { releaseFigureImage(image); }
    }
    throw Error('这幅 Figure 暂无可预览的原图');
  }
  // The reader shows the publisher thumbnail immediately. A previously saved
  // original may upgrade it after a local lookup, without a network request.
  async function restorePreviewOriginal(figureId) {
    const figure = findFigureAnalysisTarget(figureId);
    if (!figure || figure.imageElements?.length !== 1) return null;
    const key = previewKey(figure), known = viewedPreviews.get(key);
    if (known) return known.picture;
    const scope = figureOriginalResourceScope(figure);
    const original = scope.originalImages[0];
    const storeKey = 'sciFigureOriginalDisplayV1:' + figureOriginalDisplaySourceUrl();
    const stored = await SciLLM.publicPageStorage.get(storeKey);
    const receipt = stored[storeKey]?.find(item => item.figureId === figureId && item.imageIndex === 0 &&
      item.sourceIdentity === original.sourceIdentity && /^[a-f0-9]{64}$/.test(item.sha256 || ''));
    if (!receipt || !scope.current()) return null;
    let resource = await readStoredOriginalForFigure(figure,original,receipt).catch(()=>null);
    if (!resource) {
      resource = await fetchExportImageSource(receipt.cacheKey, {cacheMode:'read-only',requireExactSource:true});
      if (resource.cacheReceipt?.sha256 !== receipt.sha256) return null;
      resource = {...resource,pixelWidth:receipt.pixelWidth,pixelHeight:receipt.pixelHeight,requestedSourceUrl:receipt.cacheKey};
    }
    if (!scope.current() || key !== previewKey(figure)) return null;
    return viewedPreviews.get(key)?.picture || blobOriginal(figure,resource);
  }
  function readOwnedViewerSources(figure, image, link) {
    if (!image?.isConnected || !link || image.closest('a[href]')?.href !== link ||
        !SciLLM.hasOwnedFigureViewerLink(image, figure.element, figure, figure.caption, true)) return Promise.resolve([]);
    const key = previewKey(figure), source = linkedThumbnail(image);
    if (!/^https?:\/\//i.test(source || '')) return Promise.resolve([]);
    const previous = viewerSourceLookups.get(image);
    if (previous?.key === key && Date.now() < previous.expires) return previous.pending;
    const lookup = {key, expires: Date.now() + 300000};
    viewerSourceLookups.set(image, lookup);
    lookup.pending = (async () => {
      const signal = AbortSignal.timeout(6500);
      // A publisher can serve its Figure page to the article tab while
      // declining the same request from the extension's background worker.
      await globalThis.SciLLM.assertReadingResource(link);
      if (!image.isConnected || key !== previewKey(figure)) return [];
      const direct = SciLLM.jciThumbnailSources?.(image, document.baseURI, figure.figureLabel);
      if (direct?.length) return direct;
      const response = await fetch(link, {mode:'same-origin', redirect:'error', signal});
      if (!response.ok || !/^(?:text\/html|application\/xhtml\+xml)\b/i.test(response.headers.get('content-type') || '')) {
        await response.body?.cancel();
        return [];
      }
      const bytes = await readBoundedFigureImageBody(response, 1024 * 1024, {signal});
      const html = new TextDecoder().decode(bytes);
      if (!image.isConnected || key !== previewKey(figure) || SciLLM.isFigureViewerChallenge(html)) return [];
      const candidates = SciLLM.extractFigureImageCandidatesFromHtml(html, response.url);
      const origins = new Set([location.origin, new URL(source).origin]);
      return SciLLM.matchFigureViewerCandidates(candidates, {
        imageSources:[source], figureLabel:figure.figureLabel, baseUrl:response.url
      }).filter(url => url !== source && /^https?:\/\//i.test(url) && origins.has(new URL(url).origin));
    })().catch(() => []).then(urls => {
      if (!urls.length && viewerSourceLookups.get(image) === lookup) viewerSourceLookups.delete(image);
      return urls;
    });
    return lookup.pending;
  }
  async function upgradeThumbnailPreview(figureId) {
    const figure = findFigureAnalysisTarget(figureId), [image] = sources(figure);
    if (!image || figure.imageElements.length !== 1 || !image.naturalWidth ||
        Math.max(image.naturalWidth, image.naturalHeight) > 192 ||
        !SciLLM.hasOwnedFigureViewerLink(image, figure.element, figure, figure.caption)) return null;
    const key = previewKey(figure);
    const previous = thumbnailLookups.get(image);
    if (previous?.key === key && Date.now() - previous.started < 30000)
      return previous.pending || viewedPreviews.get(key)?.picture || null;
    const lookup = {key, started: Date.now()};
    thumbnailLookups.set(image, lookup);
    lookup.pending = (async () => {
      const matched = await readOwnedViewerSources(figure, image, image.closest('a[href]').href);
      const signal = AbortSignal.timeout(6500);
      const area = image.naturalWidth * image.naturalHeight;
      for (const url of matched.slice(0, 3)) {
        if (signal.aborted || !image.isConnected || key !== previewKey(figure)) return null;
        const decoded = new Image(), cancel = () => decoded.removeAttribute('src');
        signal.addEventListener('abort', cancel, {once:true});
        try {
          decoded.src = url;
          await decoded.decode();
          if (!signal.aborted && image.isConnected && key === previewKey(figure) &&
              decoded.naturalWidth * decoded.naturalHeight > area)
            return rememberOriginal(figure,{url, width:decoded.naturalWidth, height:decoded.naturalHeight, sourceUrl:url});
        } catch (_) { /* Try another publisher-declared candidate. */ }
        finally { signal.removeEventListener('abort', cancel); }
      }
      return null;
    })();
    try { return await lookup.pending; } finally { lookup.pending = null; }
  }
  async function previewNativeTiff(figure) {
    const key = previewKey(figure);
    const pending = pendingTiffPreviews.get(key);
    if (pending) return pending;
    const read = (async () => {
      const image = await ensureNativeTiffFigureImage(figure, {previewOnly:true});
      const current = findFigureAnalysisTarget(figure.figureId);
      if (pendingTiffPreviews.get(key) !== read || !current || key !== previewKey(current)) throw Error('当前文献已切换');
      const base64 = image.dataUrl.slice('data:image/png;base64,'.length);
      const bytes = typeof Uint8Array.fromBase64 === 'function' ? Uint8Array.fromBase64(base64)
        : Uint8Array.from(atob(base64), char => char.charCodeAt(0));
      return rememberOriginal(figure, {blob:new Blob([bytes], {type:'image/png'}),
        width:image.width, height:image.height, sourceUrl:image.sourceUrl});
    })();
    pendingTiffPreviews.set(key, read);
    try { return await read; }
    finally { if (pendingTiffPreviews.get(key) === read) pendingTiffPreviews.delete(key); }
  }
  async function preview(figureId, requestedEdge = 900) {
    const maxEdge = Math.max(256, Math.min(2400, Number(requestedEdge) || 900));
    const savedPage = typeof activeSavedArticleDocument === 'function' && activeSavedArticleDocument();
    if (savedPage) {
      const local = Array.from(document.querySelectorAll('img[data-brevess-figure-id][data-brevess-image-index]'))
        .filter(img => img.dataset.brevessFigureId === figureId && /^data:image\/(png|jpeg|webp);base64,/i.test(img.getAttribute('src') || ''))
        .sort((a,b) => Number(a.dataset.brevessImageIndex) - Number(b.dataset.brevessImageIndex));
      if (!local.length) throw Error('这份本机文献未保存该 Figure 的图片');
      const images = [];
      for (const img of local) {
        await img.decode();
        if (activeSavedArticleDocument() !== savedPage || !img.isConnected) throw Error('本机文献已切换');
        images.push(encode(img, {rect:whole}, Math.ceil(maxEdge / Math.sqrt(local.length))));
      }
      return {name:findFigureAnalysisTarget(figureId)?.figureLabel || figureId, images};
    }
    const figure = findFigureAnalysisTarget(figureId);
    if (!figure) throw Error('当前文献没有这幅 Figure');
    const result = pictures => ({name:figure.figureLabel, caption:figure.title, images:pictures});
    if (figure.sourceExternal) {
      const [slot] = panelSources(figure);
      if (slot) return result([{...await importedPicture(figure,slot), panelIndex:0}]);
    }
    const elements = sources(figure);
    const remembered = viewedPreviews.get(previewKey(figure))?.picture;
    if (remembered && elements.length <= 1) return result([{...remembered, panelIndex:elements.length ? 0 : undefined}]);
    if (figure.nativeTiffSource) return result([await previewNativeTiff(figure)]);
    if (!figure.sourceExternal && elements.length) {
      const images = elements.map((el,panelIndex)=>{
        if (remembered && SciLLM.collectFigureImageCandidates(el,document.baseURI).includes(remembered.sourceUrl)) return {...remembered,panelIndex};
        const dataUrl = linkedThumbnail(el);
        return dataUrl ? {dataUrl,label:directLabel(el),panelIndex} : null;
      });
      if (images.every(Boolean)) return result(images);
    }
    if (!figure.sourceExternal && !elements.length) {
      const pictures = typesetFigurePictures(figure, maxEdge);
      if (pictures.length) return result(pictures);
    }
    const saved = figure.sourceExternal ? await preparePersistedFigureImages(figure) : [];
    const images = saved.length ? saved : [await previewLinkedOriginal(figure)];
    return result(images.map(image => elements.length === 1 ? {...image, panelIndex:0} : image));
  }
  async function picture(id,rawLabel,edge,index) {
    const label=letter(rawLabel), fig=getFigure(id);
    if(!label) throw Error('Panel 字母无效');
    const img=index==null ? panelImage(fig,label) : imageAt(fig,index);
    return withSource(fig,img, async source=>{
      const data=await describe(fig,img,source), p=data.panels.find(x=>x.label===label);
      if (!p) throw Error('尚未定位到 Panel '+label+'，可在原图上框选');
      return {...encode(source,p,Math.max(256,Math.min(1400,Number(edge)||420))),
        attachmentId:'web-panel:'+String(getCanonicalArticleSnapshot().documentHash).replace(/[^A-Za-z0-9._-]/g,'_').slice(0,64)+':'+id+':'+label+':'+data.fingerprint.slice(0,16), label,
        name:fig.figureLabel,caption:captionFor(fig,label),method:p.method,needsReview:p.needsReview,ambiguous:p.needsReview};
    });
  }
  async function attachmentImages(id, edge) {
    const fig = findFigureAnalysisTarget(id);
    const elements = sources(fig);
    if (!elements.length || (typeof activeSavedArticleDocument === 'function' && activeSavedArticleDocument()))
      return preview(id, edge);
    const images = [];
    const key = previewKey(fig);
    const tileEdge = Math.ceil(edge / Math.sqrt(elements.length));
    for (const element of elements) {
      images.push(await withSource(fig, element, source => encode(source, {rect: whole}, tileEdge)));
    }
    if (previewKey(findFigureAnalysisTarget(id) || {}) !== key) throw Error('网页原图已切换，请重新选择');
    return {name: fig.figureLabel, caption: fig.caption || fig.title, images};
  }
  async function drawOriginal(id,index,canvas,stillCurrent) {
    const fig=getFigure(id),img=imageAt(fig,index);
    return withSource(fig,img,source=>{
      if(!stillCurrent())return;
      canvas.width=source.naturalWidth || source.width; canvas.height=source.naturalHeight || source.height;
      canvas.getContext('2d').drawImage(source,0,0);
    });
  }
  async function panelRegions(id,index) {
    const fig = getFigure(id), img = imageAt(fig,index);
    return withSource(fig,img,async source => {
      const data = await describe(fig,img,source);
      return data.panels.map(p => ({label:p.label, rect:p.rect, mask:p.mask}));
    });
  }
  async function labels(id,index) {
    const figure = getFigure(id), img = imageAt(figure,index);
    return withSource(figure,img,async source => (await describe(figure,img,source)).panels.map(p => p.label));
  }
  async function inspect(id,index,edit,summaryOnly=false) {
    const fig=getFigure(id),img=imageAt(fig,index);
    return withSource(fig,img,async source=>{
      const sig=signature(fig,img);
      const data=await describe(fig,img,source);
      if (!sourceCurrent(fig,img) || signature(fig,img)!==sig) throw Error('网页原图已切换');
      if (edit) {
        const rect=cleanRect(edit.rect), label=letter(edit.label);
        if (edit.fingerprint!==data.fingerprint || !label || !rect || rect.width*data.sourceWidth<4 ||
            rect.height*data.sourceHeight<4 || (directLabel(img) && directLabel(img)!==label)) throw Error('请在当前原图重新框选 Panel');
        const previous=data.panels.find(p=>p.label===label), cuts=edit.cuts || [];
        const {polygon,additions} = edit;
        if (!SciLLM.PdfPanelEvidence.validCuts(cuts) || !SciLLM.PdfPanelEvidence.validOutline(polygon,additions)) throw Error('Panel 剪除范围无效');
        const preserveMask=!!previous?.mask?.hidden?.length && edit.preserveMask===true && SciLLM.PdfPanelEvidence.sameRect(previous.rect,rect);
        const mask={...(preserveMask ? previous.mask : null),cuts,polygon,additions};
        const reply=await chrome.runtime.sendMessage({type:'WEB_FIGURE_PANEL_EDITS',binding:data.binding,labels:[label],edit:{label,rect,cuts,polygon,additions,preserveMask}});
        if(!reply?.rects) throw Error(reply?.error || 'Panel 校正未能保存');
        data.panels = [...data.panels.filter(p=>p.label!==label),{label,rect,mask,method:'manual',needsReview:false}]
          .sort((a,b)=>a.label.localeCompare(b.label));
      }
      if(summaryOnly)return {figureId:id,index,name:fig.figureLabel,width:data.sourceWidth,height:data.sourceHeight,
        expected:data.expected,panels:data.panels.map(({label,method,needsReview})=>({label,method,needsReview}))};
      return {figureId:id,index,name:fig.figureLabel,fingerprint:data.fingerprint,expected:data.expected,
        width:data.sourceWidth,height:data.sourceHeight,original:encode(source,{rect:whole},1100).dataUrl,
        panels:data.panels.map(p=>({label:p.label,rect:p.rect,mask:p.mask,method:p.method,needsReview:p.needsReview,
          caption:captionFor(fig,p.label),thumb:encode(source,p,260).dataUrl}))};
    });
  }
  async function warm(id,index=0) {
    const fig=getFigure(id),img=imageAt(fig,index);
    const sig=JSON.stringify([signature(fig,img),expected(fig)]);
    if(warmed.get(img)===sig)return;
    await withSource(fig,img,source=>describe(fig,img,source));
    warmed.set(img,sig);
  }
  async function geometry(figure,label,img,source) {
    if (panelImage(figure,letter(label))!==img) return null;
    const sig=signature(figure,img);
    const data=await describe(figure,img,source);
    if(!img.isConnected || signature(figure,img)!==sig)return null;
    return data.panels.find(p=>p.label===letter(label) && !p.needsReview) || null;
  }
  function positionalJournalPanels(caption, bitmap) {
    const positions = new Set(Array.from(String(caption || '').matchAll(
      /\b(left|right|center|centre|middle|upper|lower|top|bottom)(?:[- ]hand)?\s+panel\b/gi
    ), m => m[1].toLowerCase()).map(p => ({centre:'center',upper:'top',lower:'bottom'}[p] || p)));
    const horizontal = positions.has('left') && positions.has('right');
    const vertical = positions.has('top') && positions.has('bottom');
    if (horizontal === vertical) return null;
    const middle = positions.has('middle') || positions.has('center');
    const names = horizontal ? (middle ? ['Left','Center','Right'] : ['Left','Right'])
      : (middle ? ['Top','Middle','Bottom'] : ['Top','Bottom']);
    if (names.length !== positions.size) return null;
    const scale = Math.min(1, 1000/Math.max(bitmap.width,bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width=Math.max(1,Math.round(bitmap.width*scale));
    canvas.height=Math.max(1,Math.round(bitmap.height*scale));
    const ctx=canvas.getContext('2d',{willReadFrequently:true});
    ctx.fillStyle='#fff';ctx.fillRect(0,0,canvas.width,canvas.height);
    ctx.drawImage(bitmap,0,0,canvas.width,canvas.height);
    const {width,height}=canvas, pixels=ctx.getImageData(0,0,width,height).data;
    canvas.width=canvas.height=1;
    // Split only at an actual blank gutter between the named source panels.
    // Require enough clean space to preserve that gutter in the original.
    const span=horizontal?width:height, cross=horizontal?height:width, gaps=[];
    let start=-1;
    for (let i=0;i<=span;i++) {
      let blank=i<span;
      for (let j=0;blank && j<cross;j++) {
        const k=4*(horizontal?j*width+i:i*width+j);
        if (Math.min(pixels[k],pixels[k+1],pixels[k+2])<245) blank=false;
      }
      if (blank && start<0) start=i;
      if (!blank && start>=0) {
        if (start>0 && i<span && i-start>=3) gaps.push((start+i)/(2*span));
        start=-1;
      }
    }
    const cuts=[0];
    for (let i=1;i<names.length;i++) {
      const near=gaps.filter(v=>Math.abs(v-i/names.length)<0.12);
      if (near.length!==1) return {panels:[],warning:'图注标明 '+names.join(' / ')+'，请核对原图分界并校正 Panel 后重新导出'};
      cuts.push(near[0]);
    }
    cuts.push(1);
    return {panels:names.map((label,i)=>({label,method:'publisher-position',needsReview:false,
      rect:horizontal?{x:cuts[i],y:0,width:cuts[i+1]-cuts[i],height:1}
        :{x:0,y:cuts[i],width:1,height:cuts[i+1]-cuts[i]}}))};
  }
  async function journalSources(figure, report = () => {}) {
    report('获取出版商高清原图');
    const originals=await collectExportFigureImages(figure,0);
    const bitmaps=[];
    const release=()=>bitmaps.splice(0).forEach(bitmap=>bitmap.close());
    try {
      const result=[], warnings=[];
      for (const original of originals) {
        const el=figure.imageElements[original.imageElementIndex];
        const bitmap=await createImageBitmap(new Blob([original.data],{type:original.contentType}));
        bitmaps.push(bitmap);
        report('核对高清原图中的分图边界');
        const data=await describe(figure,el,bitmap);
        let panels = data.panels;
        // A different sampling scale can resolve a printed letter touching a
        // plot axis. Retain manual corrections and require a complete set.
        if (originals.length === 1 && data.expected.length > 1 && !panels.some(p => p.method === 'manual') &&
            data.expected.some(label => !panels.some(p => p.label === label && !p.needsReview))) {
          for (const edge of [1600, 1400, 1200]) {
            if (Math.max(bitmap.width,bitmap.height) <= edge) continue;
            const alternate = await detect(bitmap,data.expected,'',bitmap.width,bitmap.height,edge).catch(() => null);
            if (alternate?.panels.length === data.expected.length &&
                data.expected.every(label => alternate.panels.some(p => p.label === label && !p.needsReview))) {
              panels = alternate.panels;
              break;
            }
          }
        }
        const positional = originals.length === 1 && !data.expected.length && !panels.some(p=>p.method==='manual')
          ? positionalJournalPanels(figure.caption,bitmap) : null;
        if (positional) {
          panels=positional.panels;
          if (positional.warning) warnings.push(positional.warning);
        }
        result.push({aspect:bitmap.width/bitmap.height,panels,
          wholeVerified:originals.length===1 && figure.imageElements.length===1,
          render:async panel=>{
            const r=panel.rect, x=Math.round(r.x*bitmap.width), y=Math.round(r.y*bitmap.height);
            const c=document.createElement('canvas');
            c.width=Math.max(1,Math.round((r.x+r.width)*bitmap.width)-x);
            c.height=Math.max(1,Math.round((r.y+r.height)*bitmap.height)-y);
            try {
              const ctx=c.getContext('2d');
              ctx.drawImage(bitmap,x,y,c.width,c.height,0,0,c.width,c.height);
              SciLLM.PdfPanelEvidence.paintMask(ctx,panel.mask,c.width,c.height);
              return {dataUrl:c.toDataURL('image/png'),width:c.width,height:c.height};
            } finally {c.width=c.height=1;}
          }});
      }
      return {sources:result,release,warnings};
    } catch(error) {release();throw error;}
  }
  globalThis.SciLLM = Object.assign(globalThis.SciLLM || {}, {webPanelReader:{journalSources,list, labels, inspect, panelRegions, picture, preview, attachmentImages, rememberOriginal, restorePreviewOriginal, upgradeThumbnailPreview, readOwnedViewerSources,
    pendingRaster(figure,img) {
      const pending = loading.get(img);
      // Only expose a readiness signal. The decoded panel image has its own
      // lifetime and cannot be released or consumed by an analysis request.
      return pending && pending.sig === signature(figure,img)
        ? pending.promise.then(() => true, () => false) : null;
    },
    async fallbackPreviewOriginal(id) { const f=findFigureAnalysisTarget(id);return f && f.imageElements?.length <= 1 ? previewLinkedOriginal(f) : null; }, geometry, warm, drawOriginal,
    resolveSource(figure,label) {
      const img=panelImage(figure,letter(label));
      return {img,dedicated:directLabel(img)===letter(label)};
    }}});
})();
