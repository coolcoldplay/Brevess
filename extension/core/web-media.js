(function(root){
  'use strict';
  const api=root.SciLLM ||= {};
  const excluded='[data-sci-plugin-ui],[data-brevess-magnifier],#sci-logic-panel,#sci-article-navigator,#sci-figure-image-viewer';
  function safeSource(value,base){if(!value)return "";try{const u=new URL(value,base);return ['http:','https:','blob:'].includes(u.protocol)||/^data:image\//i.test(value)?u.href:'';}catch{return '';}}
  function mediaId(source){
    // Stable local locator, not a permission or content-integrity credential.
    // Actions also bind the complete source and existing workspace identities.
    const words=[2166136261,2246822519,3266489917,668265263];
    for(let i=0;i<source.length;i++)for(let j=0;j<4;j++)words[j]=Math.imul(words[j]^source.charCodeAt(i),[16777619,2246822519,3266489917,668265263][j]);
    return 'web-media-'+words.map(x=>(x>>>0).toString(16).padStart(8,'0')).join('');
  }
  const thumbnailCache = new WeakMap();
  function webMediaThumbnail(doc, element, source) {
    if (!element.complete || !element.naturalWidth || !element.naturalHeight) return '';
    const width = element.naturalWidth, height = element.naturalHeight;
    const cached = thumbnailCache.get(element);
    if (cached?.source === source && cached.width === width && cached.height === height) return cached.thumbnail;
    let thumbnail = '';
    try {
      const canvas = doc.createElement('canvas'), scale = Math.min(1, 320 / width, 220 / height);
      canvas.width = Math.max(1, Math.round(width * scale));
      canvas.height = Math.max(1, Math.round(height * scale));
      canvas.getContext('2d').drawImage(element, 0, 0, canvas.width, canvas.height);
      const url = canvas.toDataURL('image/webp', 0.72);
      if (/^data:image\/(?:webp|png);base64,/i.test(url)) thumbnail = url;
    } catch { /* A cross-origin element may display normally but disallow canvas export. */ }
    thumbnailCache.set(element, {source, width, height, thumbnail});
    return thumbnail;
  }
  function invalidateWebMediaThumbnail(element) { thumbnailCache.delete(element); }
  function collectWebMedia(doc){
    const found=[],seen=new Map();
    for(const element of doc.querySelectorAll('img,video')){
      if(element.closest(excluded))continue;
      const video=element.tagName==='VIDEO',box=element.getBoundingClientRect();
      if(!video&&Math.max(box.width,element.naturalWidth||0)<32&&Math.max(box.height,element.naturalHeight||0)<32)continue;
      const source=safeSource(video?(element.currentSrc||element.src||element.querySelector('source')?.src||element.poster):(element.currentSrc||element.src||element.dataset.src),doc.baseURI);
      if(!source)continue;
      const identity=(video?'video:':'image:')+source,id=mediaId(identity);
      const previous = seen.get(id);
      if (previous && previous.webMedia.identity !== identity) continue;
      const loaded = !video && element.complete && element.naturalWidth > 0 && element.naturalHeight > 0;
      let thumbnail = video ? safeSource(element.poster, doc.baseURI) : source;
      // A lazy placeholder or a non-CORS copy can precede a readable copy of
      // the same URL. Keep the first locator and reuse the first readable pixels.
      if (loaded && !source.startsWith('data:') && (!previous || previous.webMedia.thumbnail === source)) {
        thumbnail = webMediaThumbnail(doc, element, source) || source;
      }
      if (previous) {
        previous.mediaElements.push(element);
        if (loaded) previous.webMedia.loaded = true;
        if (!video && thumbnail !== source) previous.webMedia.thumbnail = thumbnail;
        continue;
      }
      if(video&&!element.poster&&element.readyState>=2){try{const c=doc.createElement('canvas'),scale=Math.min(1,640/element.videoWidth);c.width=element.videoWidth*scale;c.height=element.videoHeight*scale;c.getContext('2d').drawImage(element,0,0,c.width,c.height);thumbnail=c.toDataURL('image/png');}catch{thumbnail='';}}
      const caption=String(element.closest('figure')?.querySelector('figcaption')?.textContent||element.alt||element.title||element.getAttribute('aria-label')||'').trim().slice(0,4000);
      const item={figureId:id,figureLabel:(video?'视频':'图片')+' '+(found.length+1),caption,sourceKind:video?'web-video':'web-image',element,captionElement:element,imageElements:video?[]:[element],mediaElements:[element],panelHints:[],contextParagraphs:[],isSupplemental:false,
        webMedia:{kind:video?'video':'image',source,identity,thumbnail,loaded:!!loaded,title:caption||((video?'视频':'图片')+' '+(found.length+1))}};
      found.push(item);seen.set(id,item);
    }
    return found;
  }
  function webMediaImageFilename(source, contentType, fallback) {
    const mime=String(contentType || '').split(';')[0].trim().toLowerCase();
    const suffix=({'image/svg+xml':'svg','image/jpeg':'jpg','image/tif':'tiff',
      'image/vnd.microsoft.icon':'ico','image/x-icon':'ico','image/apng':'png'})[mime] ||
      /^image\/(avif|bmp|gif|jpg|jxl|png|tiff|webp|heic|heif)$/.exec(mime)?.[1] || 'img';
    let basename='';
    try {
      const url=new URL(source);
      if (['https:','http:'].includes(url.protocol)) basename=decodeURIComponent(url.pathname.split('/').pop() || '');
    } catch (_) {}
    const stem=(basename || fallback || '图片').replace(/\.[a-z0-9]{1,8}$/i,'');
    // Keep the verified image type as the final suffix, including for dynamic endpoints.
    const clean=api.sanitizeExportFilename(stem,'图片').replace(/^\.+|[\u202a-\u202e\u2066-\u2069]/g,'').slice(0,100).trim().replace(/[. ]+$/,'') || '图片';
    return (/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(clean) ? '_' + clean : clean) + '.' + suffix;
  }

  // Keep only the last few explicitly viewed public originals in this content script.
  // Identical URLs in a different document, or on a replacement element, do not match.
  function createWebMediaPreviewCache() {
    const entries = new Map();
    function remove(element) {
      const entry = entries.get(element);
      if (entry) clearTimeout(entry.timer);
      entries.delete(element);
    }
    return {
      remove,
      get(element, source, generation) {
        const entry = entries.get(element);
        if (!entry) return null;
        if (entry.source !== source || entry.generation !== generation || Date.now() >= entry.expires) {
          remove(element);
          return null;
        }
        return entry.file;
      },
      set(element, source, generation, file, lifetimeMs) {
        remove(element);
        if (!Number.isSafeInteger(file?.byteLength) || file.byteLength <= 0 || file.byteLength > 2 * 1024 * 1024 ||
            !Number.isFinite(lifetimeMs) || lifetimeMs <= 0) return;
        const duration = Math.min(lifetimeMs, 60000);
        if (entries.size >= 4) remove(entries.keys().next().value);
        const timer = setTimeout(() => remove(element), duration);
        entries.set(element, { source, generation, file, expires: Date.now() + duration, timer });
      }
    };
  }

  function renderWebMediaCards({document:doc=globalThis.document,mount,figures,getNote,onLocate,onSaveNote,onAsk,onAnnotate,onDownload,onOriginalPreview,onUnavailableThumbnail,drafts=new Map()}){
    const active=doc.activeElement,focused=mount.contains(active)&&active.tagName==='TEXTAREA'?{id:active.closest('[data-media-id]')?.dataset.mediaId,start:active.selectionStart,end:active.selectionEnd}:null;
    mount.replaceChildren();
    for(const figure of figures){
      const card=doc.createElement('section');card.className='brevess-web-media-card';card.dataset.mediaId=figure.figureId;
      card.style.cssText='border:1px solid var(--bv-line,#ddd);border-radius:8px;padding:12px;margin:10px 0;background:var(--bv-surface,#fff)';
      const title=doc.createElement('strong');title.textContent=figure.figureLabel;
      const preview=doc.createElement('div');preview.style.cssText='margin:8px 0;text-align:center;background:var(--bv-raised,#f7f7f7)';
      let onMounted;
      if (figure.webMedia.thumbnail) {
        const image = doc.createElement('img'); image.alt=figure.webMedia.title; image.loading='lazy'; image.referrerPolicy='no-referrer';
        image.style.cssText='max-width:100%;max-height:220px;object-fit:contain';
        const thumbnail=figure.webMedia.thumbnail;
        if (/^https?:/i.test(thumbnail)) {
          const show = doc.createElement('button');show.type='button';show.textContent='加载网站缩略图';
          const display = dataUrl => {
            if (!show.isConnected || show.disabled || !/^data:image\/[a-z0-9.+-]+;base64,/i.test(dataUrl)) return false;
            image.src = dataUrl;
            show.replaceWith(image);
            return true;
          };
          image.onerror = () => {
            if (!image.isConnected) return;
            show.disabled = false;
            show.textContent = api.translateInterfaceText?.('加载网站缩略图') || '加载网站缩略图';
            image.replaceWith(show);
          };
          if (onUnavailableThumbnail && figure.webMedia.kind === 'image' && figure.webMedia.loaded) {
            onMounted = () => onUnavailableThumbnail(figure, show, display);
          }
          show.addEventListener('click', async event => {
            if (!event.isTrusted || show.disabled) return;
            show.disabled = true;
            show.textContent = '正在加载缩略图…';
            let original;
            if (onOriginalPreview && figure.webMedia.kind === 'image' && figure.webMedia.source === thumbnail) {
              try { original = await onOriginalPreview(figure); } catch { /* Browser image display remains available. */ }
            }
            if (!show.isConnected) return;
            image.crossOrigin = 'anonymous';
            image.src = original?.dataUrl || thumbnail;
            show.replaceWith(image);
          });
          preview.append(show);
        } else if (/^data:image\//i.test(thumbnail)) {
          image.src=thumbnail;preview.append(image);
        } else preview.textContent='等待网页加载图片…';
      } else preview.textContent='视频缩略图暂不可用';
      const caption=doc.createElement('p');caption.textContent=figure.webMedia.title;caption.style.cssText='font-size:12px;overflow-wrap:anywhere';
      const actions=doc.createElement('div');actions.className='brevess-web-media-actions';
      const status=doc.createElement('output');status.setAttribute('aria-live','polite');status.style.cssText='display:block;font-size:12px;margin-top:6px';
      function action(label, path, fn) {
        const button = doc.createElement('button');
        button.type = 'button';
        button.title = api.translateInterfaceText?.(label) || label;
        button.setAttribute('aria-label', button.title);
        const svg = doc.createElementNS('http://www.w3.org/2000/svg','svg');
        svg.setAttribute('viewBox','0 0 24 24');
        svg.setAttribute('aria-hidden','true');
        const icon = doc.createElementNS(svg.namespaceURI,'path');
        icon.setAttribute('d',path);
        svg.append(icon);
        button.append(svg);
        button.addEventListener('click', async () => {
          button.disabled = true;
          try { await fn(); } catch (error) { status.textContent = error?.message || '操作失败'; }
          finally { button.disabled = false; }
        });
        actions.append(button);
      }
      const editor=doc.createElement('div');editor.hidden=!drafts.has(figure.figureId);
      const input=doc.createElement('textarea');input.setAttribute('aria-label',figure.figureLabel+'笔记');input.value=String(drafts.has(figure.figureId)?drafts.get(figure.figureId):getNote(figure)||'');input.addEventListener('input',()=>drafts.set(figure.figureId,input.value));input.maxLength=4000;input.style.cssText='width:100%;box-sizing:border-box;min-height:90px;margin-top:8px';
      const save=doc.createElement('button');save.type='button';save.textContent='保存笔记';
      const note=doc.createElement('p');note.style.cssText='white-space:pre-wrap;font-size:13px';note.textContent=String(getNote(figure)||'');
      save.addEventListener('click',async()=>{save.disabled=true;const value=input.value;try{await onSaveNote(figure,value);note.textContent=value;status.textContent='笔记已保存';if(drafts.get(figure.figureId)===value){drafts.delete(figure.figureId);if(input.value===value)editor.hidden=true;}}catch(e){status.textContent=e?.message||'保存失败，草稿已保留';}finally{save.disabled=false;}});
      editor.append(input,save);
      action('跳转','M14 3h7v7m0-7L10 14M10 5H5a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-5',()=>onLocate(figure));
      action('笔记','M5 3h11l3 3v15H5zM8 9h8M8 13h8M8 17h5',()=>{
        editor.hidden=!editor.hidden;
        if(!editor.hidden) input.focus();
      });
      action('提问','M4 4h16v12H9l-5 4zM8 8h8m-8 4h5',()=>onAsk(figure));
      if (figure.webMedia.kind === 'image') {
        if (onAnnotate) action('标注','m15 4 5 5-10 10-7 2 2-7zM13 6l5 5M4 21h16',()=>onAnnotate(figure));
        if (onDownload) action('下载图片','M12 3v12m-5-5 5 5 5-5M4 16v5h16v-5',()=>onDownload(figure));
        const header = doc.createElement('header');
        header.className = 'brevess-web-media-heading';
        actions.setAttribute('role', 'group');
        actions.setAttribute('aria-label', figure.figureLabel);
        header.append(title, actions);
        card.append(header, preview);
        if (figure.caption?.trim() || figure.webMedia.title !== figure.figureLabel) card.append(caption);
      } else {
        card.append(title, preview, caption, actions);
      }
      card.append(note, editor, status);
      mount.append(card);
      onMounted?.();
      if (focused?.id === figure.figureId && !editor.hidden) {
        input.focus();
        input.setSelectionRange(Math.min(focused.start,input.value.length), Math.min(focused.end,input.value.length));
      }
    }
    if(!figures.length){const empty=doc.createElement('p');empty.textContent='当前页面尚未发现图片或视频；可在加载完成后刷新。';mount.append(empty);}
  }
  const figureNoteStyle = `
    :host {
      all:initial !important; display:block !important; position:fixed !important; z-index:2147483647 !important;
      --note-width:min(368px, 100vw - 20px); --note-height:min(280px, 100dvh - 20px);
      width:var(--note-width) !important; height:var(--note-height) !important;
      left:clamp(10px, var(--note-x, calc(100vw - var(--note-width) - 24px)), 100vw - var(--note-width) - 10px) !important;
      top:clamp(10px, var(--note-y, 19dvh), 100dvh - var(--note-height) - 10px) !important;
    }
    :host([hidden]) { display:none !important; }
    * { box-sizing:border-box; }
    section {
      --ink:#182636; --quiet:#526479; --line:#dce3ea; --panel:white; --soft:#f6f8fb;
      --blue:#193f65; --on-blue:white; --focus:#7199bd; --error:#a93434;
      color-scheme:light dark; color:var(--ink); background:var(--panel); border:1px solid var(--line);
      border-radius:16px; box-shadow:0 14px 44px #132c4824,0 2px 8px #132c4810;
      display:flex; flex-direction:column; height:100%; padding:14px 16px 16px; gap:13px;
      font:14px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",system-ui,sans-serif;
      overflow:auto; scrollbar-width:thin; overscroll-behavior:contain;
    }
    header,footer,button,aside { display:flex; align-items:center; gap:8px; }
    header { cursor:grab; touch-action:none; user-select:none; gap:10px; }
    header:active { cursor:grabbing; }
    strong { font-size:16px; line-height:1.4; font-weight:650; white-space:nowrap; }
    .badge {
      color:var(--on-blue); background:var(--blue); border-radius:6px; padding:3px 7px;
      font:italic 700 14px/20px Georgia,"Times New Roman",serif; font-variant-numeric:lining-nums tabular-nums;
      overflow:hidden; white-space:nowrap; text-overflow:ellipsis;
    }
    .editor {
      --sci-editor-height:100%; flex:1; min-height:54px; width:100%; border-radius:10px; overflow:hidden;
      background:var(--soft); border:1px solid var(--line);
    }
    .editor:focus-within { border-color:var(--focus); box-shadow:0 0 0 3px color-mix(in srgb,var(--focus) 13%,transparent); }
    textarea { font:inherit; line-height:1.7; padding:11px 13px; resize:none; color:inherit; outline:0; }
    button {
      appearance:none; font:inherit; font-size:13px; font-weight:600; height:34px; cursor:pointer;
      color:var(--ink); border-radius:8px; border:1px solid var(--line); background:var(--panel);
      padding:0 14px; justify-content:center; gap:5px; flex:none;
    }
    button:focus-visible { outline:2px solid var(--focus); outline-offset:2px; }
    button:hover { background:var(--soft); }
    button:disabled { opacity:.6; cursor:wait; }
    button:active:not(:disabled) { transform:translateY(1px); }
    svg { width:16px; height:16px; fill:none; stroke:currentColor; stroke-width:2; stroke-linecap:round; stroke-linejoin:round; }
    .close { padding:0; width:30px; height:30px; margin-left:auto; margin-right:-4px; color:var(--quiet); border:0; }
    .close svg { width:18px; height:18px; }
    .save { color:var(--on-blue); background:var(--blue); border-color:transparent; }
    .save:hover { background:color-mix(in srgb,var(--blue) 88%,var(--on-blue)); }
    aside,output { font-size:12px; color:var(--quiet); margin-right:auto; }
    aside { gap:4px; }
    kbd { padding:1px 5px; font:inherit; line-height:17px; background:var(--soft); border:1px solid var(--line); border-radius:5px; }
    output { max-height:44px; overflow:auto; overflow-wrap:anywhere; }
    output:empty,output:not(:empty) + aside { display:none; }
    output.error { color:var(--error); }
    @media (prefers-color-scheme:dark) {
      section {
        --ink:#edf2f7; --quiet:#b4c2d1; --line:#3e4c5b; --panel:#202934; --soft:#17202a;
        --blue:#b6d7f6; --on-blue:#123052; --focus:#86add4; --error:#ffafad;
        box-shadow:0 14px 48px #0005,0 2px 8px #0003;
      }
    }
    @media (max-height:260px),(max-width:325px) {
      section { padding:10px 12px 12px; gap:9px; }
      footer button { padding:0 10px; }
    }
    @media (max-width:265px) { aside { display:none; } footer { justify-content:flex-end; } }
  `;

  function openFigureNoteEditor({document:doc=globalThis.document, figureLabel='', value='', anchor, onSave}) {
    if (globalThis.BrevessPageAccess?.mode === 'all') return;
    doc.querySelectorAll('[data-brevess-figure-note]').forEach(node => node.remove());
    const previousFocus = doc.activeElement;
    const t = text => api.translateInterfaceText?.(text) || text;
    const create = (tag, text) => {
      const node = doc.createElement(tag);
      if (text) node.textContent = text;
      return node;
    };
    const button = (label, className, path) => {
      const node = create('button');
      node.type = 'button';
      node.className = className;
      if (path) {
        const svg = doc.createElementNS('http://www.w3.org/2000/svg','svg');
        const icon = doc.createElementNS(svg.namespaceURI,'path');
        svg.setAttribute('viewBox','0 0 24 24');
        svg.setAttribute('aria-hidden','true');
        icon.setAttribute('d',path);
        svg.append(icon);
        node.append(svg);
      }
      if (className === 'close') node.setAttribute('aria-label',t(label));
      else node.append(t(label));
      return node;
    };
    const host = create('div');
    host.dataset.sciPluginUi = '';
    host.dataset.brevessFigureNote = '';
    const shadow = host.attachShadow({mode:'closed'});
    const dialog = create('section'), header = create('header'), footer = create('footer');
    const parsed = api.parseFigureLabel?.(figureLabel);
    const badge = parsed?.figureCode ? 'Fig ' + parsed.figureCode : figureLabel.replace(/^Figure\s+/i,'Fig ');
    const title = t('图片笔记');
    dialog.setAttribute('role','dialog');
    dialog.setAttribute('aria-label', [badge,title].filter(Boolean).join(' · '));
    header.title = t('拖动标题栏移动笔记');
    if (badge) {
      const tag = create('span', badge);
      tag.className = 'badge';
      tag.title = figureLabel;
      header.append(tag);
    }
    const close = button('关闭','close','M5 5l14 14M19 5 5 19');
    header.append(create('strong',title), close);
    const input = create('textarea');
    input.setAttribute('aria-label',title);
    input.placeholder = t('记录这张图的发现或疑问…');
    input.maxLength = 4000;
    input.value = value;
    const editor = api.privateTextField(input, {onFigureNoteCommand:command});
    editor.className = 'editor';
    const cancel = button('取消','cancel');
    const save = button('保存','save','m4 12 5 5L20 6');
    save.setAttribute('aria-keyshortcuts','Control+Enter Meta+Enter');
    const status = create('output');
    status.setAttribute('aria-live','polite');
    const hint = create('aside');
    const apple = /Mac|iPhone|iPad/i.test(doc.defaultView.navigator.platform);
    hint.append(create('kbd',apple ? '⌘' : 'Ctrl'), create('kbd','Enter'));
    footer.append(status,hint,cancel,save);
    dialog.append(header,editor,footer);
    shadow.append(create('style',figureNoteStyle),dialog);
    function message(text, failed = false) {
      status.textContent = text;
      status.classList.toggle('error',failed);
    }
    async function command(action) {
      if (!host.isConnected || save.disabled) return;
      if (action === 'cancel') {
        host.remove();
        if (previousFocus?.isConnected) previousFocus.focus({preventScroll:true});
        return;
      }
      if (action !== 'save') return;
      save.disabled = cancel.disabled = close.disabled = true;
      message(t('保存中…'));
      try {
        // Wait for the iframe's ordered response even when the click immediately follows typing.
        const submitted = await api.readPrivateTextField(input);
        if (!host.isConnected) return;
        await onSave(submitted);
        message(t(input.value === submitted ? '已保存' : '先前内容已保存；还有未保存修改'));
      } catch (error) {
        message(error?.message || t('保存失败，草稿已保留'), true);
      } finally {
        save.disabled = cancel.disabled = close.disabled = false;
      }
    }
    input.addEventListener('input', () => { if (!save.disabled) message(''); });
    for (const control of [save,cancel,close]) {
      control.addEventListener('click', e => { if (e.isTrusted) command(control === save ? 'save' : 'cancel'); });
    }
    host.addEventListener('click', e => e.stopPropagation());
    host.addEventListener('keydown', e => {
      e.stopPropagation();
      if (!e.isTrusted || e.isComposing || e.keyCode === 229) return;
      const submit = e.key === 'Enter' && (e.ctrlKey || e.metaKey);
      if (!submit && e.key !== 'Escape') return;
      e.preventDefault();
      if (!e.repeat) command(submit ? 'save' : 'cancel');
    });

    // CSS clamps both coordinates again when the reading area is resized.
    let drag;
    header.addEventListener('pointerdown', e => {
      if (!e.isPrimary || e.button !== 0 || close.contains(e.target)) return;
      const box = host.getBoundingClientRect();
      drag = {id:e.pointerId, x:e.clientX - box.left, y:e.clientY - box.top};
      header.setPointerCapture(e.pointerId);
      e.preventDefault();
    });
    header.addEventListener('pointermove', e => {
      if (drag?.id !== e.pointerId) return;
      host.style.setProperty('--note-x',(e.clientX - drag.x) + 'px');
      host.style.setProperty('--note-y',(e.clientY - drag.y) + 'px');
    });
    header.addEventListener('lostpointercapture', () => { drag = null; });
    doc.documentElement.append(host);
    const image = anchor?.getBoundingClientRect();
    if (image && image.left > doc.defaultView.innerWidth - image.right && image.right > host.getBoundingClientRect().left) {
      host.style.setProperty('--note-x','24px');
    }
    input.focus();
    return host;
  }
  globalThis.BrevessPageAccess?.observePage?.(mode => {
    const editor = globalThis.document?.querySelector('[data-brevess-figure-note]');
    if (editor) editor.hidden = mode === 'all';
  });
  Object.assign(api,{webMediaThumbnail,invalidateWebMediaThumbnail,collectWebMedia,webMediaImageFilename,renderWebMediaCards,openFigureNoteEditor,createWebMediaPreviewCache});
})(globalThis);
