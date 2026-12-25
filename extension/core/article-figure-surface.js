/* These surfaces live in the article's viewport, beside the native side panel. */
(() => {
  if (globalThis.BrevessArticleFigures) return;
  const previews = new Map();
  let gallery;
  const page = () => location.href.split('#')[0];
  const askIcon = '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M5.5 4h13A2.5 2.5 0 0 1 21 6.5v8a2.5 2.5 0 0 1-2.5 2.5H10l-4.5 3.5V17A2.5 2.5 0 0 1 3 14.5v-8A2.5 2.5 0 0 1 5.5 4Z"/><path d="m6.5 13 3.2-3.3 2.7 2.7 2-2 2.6 2.6"/><circle cx="15.4" cy="7.8" r="1" fill="currentColor" stroke="none"/></svg>';
  const askButton = '<button type="button" class="image-action" data-ask aria-label="带图提问" title="带图提问">' + askIcon + '</button>';
  const reviewButton = '<button type="button" class="image-action" data-review aria-label="核对原图" title="核对原图">' +
    '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><circle cx="10.4" cy="10.4" r="6.7"/><path d="m15.4 15.4 5.1 5.1M6.9 12l2.5-2.6 2.2 2.1 1.8-1.9"/></svg></button>';
  const pageButton = '<button type="button" class="image-action" data-pages aria-label="核对图像页" title="核对图像页">' +
    '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M13.5 3H6a1.5 1.5 0 0 0-1.5 1.5v15A1.5 1.5 0 0 0 6 21h12a1.5 1.5 0 0 0 1.5-1.5V9L13.5 3Z"/><path d="M13 3v6h6m-11 6 2.4 2.4L16 12"/></svg></button>';
  const cropButton = '<button type="button" class="image-action" data-review aria-label="重新框选" title="重新框选">' +
    '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M7 3v12a2 2 0 0 0 2 2h12M3 7h12a2 2 0 0 1 2 2v12"/></svg></button>';
  const previewHeader = '<header data-preview-title><strong></strong><button type="button" class="image-action" data-pin aria-pressed="false" title="固定预览" aria-label="固定预览"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m14 3 7 7-3 1-3 4-1 3-8-8 3-1 4-3zM10 14l-7 7"/></svg></button></header>';
  const resizeGrip = '<button type="button" data-resize aria-label="调整预览大小" title="拖动调整预览大小"><svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path d="m3 7 6 6M3 11l2 2M4 3l9 9" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg></button>';
  function headerWithActions(actions) {
    return previewHeader.replace('</header>', actions + '<button type="button" data-close aria-label="关闭预览" title="关闭预览">×</button></header>');
  }
  const previewHeaderCss = '[data-preview-title]{display:flex;align-items:center;justify-content:space-between;gap:6px;min-width:0;flex:none}[data-preview-title] strong{min-width:0;flex:1;margin-right:auto;overflow-wrap:anywhere}[data-preview-title]:has([data-tool]){flex-wrap:wrap;row-gap:2px}[data-preview-title]:has([data-tool]) strong{flex-basis:4em}[data-preview-title]{grid-column:1/-1;justify-content:flex-start}[data-preview-title] button{flex:none}[data-preview-title]:has([aria-pressed=true]){cursor:move;touch-action:none;user-select:none}[data-pin][aria-pressed=true]{color:var(--bv-focus,#286aa1);background:#4489b922}';
  const previewResizeCss = `
    [data-resize]{position:absolute;bottom:2px;left:2px;width:24px;height:24px;padding:4px;touch-action:none;user-select:none;cursor:nesw-resize;color:var(--bv-muted,#555)}
    [data-resize] svg{display:block;pointer-events:none}
    aside:has(> [data-resize]):not([data-foreground]) > p{margin-inline-start:18px}
    aside[data-foreground] > [data-resize]{display:none}
  `;
  function bindPreviewResize(surface, layout, commit, leave) {
    const card = surface.el('aside'), grip = surface.el('[data-resize]');
    let drag;
    function resize(rect, dx, dy) {
      const win = card.ownerDocument.defaultView;
      // A bottom-left grip keeps the opposite corner stationary, including on a pinned card.
      const width = Math.round(Math.min(Math.max(1, rect.right - 4), Math.max(190, rect.width + dx)));
      const height = Math.round(Math.min(Math.max(1, win.innerHeight - rect.top - 4), Math.max(150, rect.height + dy)));
      surface.size = {width, height};
      surface.resizeCorner = {right:rect.right, top:rect.top};
      if (surface.position) surface.position = {x:rect.right-width, y:rect.top};
      layout();
    }
    grip.onpointerdown = event => {
      if (event.button !== 0 || !event.isPrimary || drag) return;
      event.preventDefault();
      clearTimeout(surface.closeTimer);
      drag = {id:event.pointerId, x:event.clientX, y:event.clientY, rect:card.getBoundingClientRect(),
        previous:{size:surface.size, position:surface.position, resizeCorner:surface.resizeCorner}};
      surface.dragging = true;
      grip.setPointerCapture(event.pointerId);
    };
    grip.onpointermove = event => {
      if (drag?.id !== event.pointerId) return;
      const dx = drag.x - event.clientX, dy = event.clientY - drag.y;
      if (!drag.moved && Math.abs(dx) + Math.abs(dy) < 3) return;
      drag.moved = true;
      resize(drag.rect, dx, dy);
    };
    function end(event) {
      if (drag?.id !== event.pointerId) return;
      if (event.type !== 'pointerup') Object.assign(surface, drag.previous);
      else if (drag.moved) commit(surface.size);
      drag = null;
      surface.dragging = false;
      if (grip.hasPointerCapture(event.pointerId)) grip.releasePointerCapture(event.pointerId);
      layout();
      if (!card.matches(':hover') && !surface.root.activeElement) leave();
    }
    grip.onpointerup = grip.onpointercancel = grip.onlostpointercapture = end;
    grip.onkeydown = event => {
      const delta = {ArrowLeft:[16,0], ArrowRight:[-16,0], ArrowDown:[0,16], ArrowUp:[0,-16]}[event.key];
      if (!delta) return;
      event.preventDefault();
      resize(card.getBoundingClientRect(), ...delta);
      commit(surface.size);
    };
  }
  function bindPin(surface, changed, layout) {
    const card = surface.el('aside'), bar = surface.el('[data-preview-title]'), button = surface.el('[data-pin]');
    let drag;
    button.onclick = () => {
      const rect = card.getBoundingClientRect();
      surface.position = surface.position ? null : {x:rect.left,y:rect.top};
      button.setAttribute('aria-pressed', String(!!surface.position));
      const en = globalThis.SciLLM?.getInterfaceLanguage?.() === 'en';
      button.title = surface.position ? (en ? 'Unpin preview' : '取消固定') : (en ? 'Pin preview' : '固定预览');
      button.setAttribute('aria-label',button.title);
      if (!surface.position) { card.style.left = card.style.right = ''; }
      clearTimeout(surface.closeTimer);
      changed();
      layout();
    };
    bar.onpointerdown = event => {
      if (!surface.position || event.target.closest('button') || event.button !== 0) return;
      const rect = card.getBoundingClientRect();
      drag = {id:event.pointerId,x:event.clientX - rect.left,y:event.clientY - rect.top};
      bar.setPointerCapture(event.pointerId);
      event.preventDefault();
    };
    bar.onpointermove = event => {
      if (!drag || drag.id !== event.pointerId) return;
      surface.position = {x:event.clientX-drag.x,y:event.clientY-drag.y};
      layout();
    };
    bar.onlostpointercapture = bar.onpointercancel = bar.onpointerup = () => { drag = null; };
  }
  function placePinned(surface) {
    const card = surface.el('aside'), win = card.ownerDocument.defaultView;
    const pos = surface.position;
    pos.x = Math.max(4, Math.min(win.innerWidth-card.offsetWidth-4,pos.x));
    pos.y = Math.max(4, Math.min(win.innerHeight-card.offsetHeight-4,pos.y));
    Object.assign(card.style, {right:'auto',left:pos.x+'px',top:pos.y+'px'});
  }
  function surface(tag, css, html) {
    const host = document.createElement('div');
    host.dataset.sciPluginUi = 'true';
    host.setAttribute('data-brevess-figure-surface', tag);
    const shadow = host.attachShadow({ mode: 'closed' });
    const rules =
      ':host{all:initial}*{box-sizing:border-box}[hidden]{display:none!important}button,select,input{font:inherit;color:inherit}button,select{cursor:pointer}button{background:transparent;border:0;border-radius:5px;padding:6px 9px}button:hover{background:var(--bv-hover,#ededed)}button:focus-visible,select:focus-visible,input:focus-visible{outline:2px solid var(--bv-focus,#286aa1)}button:disabled{opacity:.4}' +
        css + previewHeaderCss + previewResizeCss + ' button.image-action{display:inline-grid;place-items:center;width:32px;height:32px;flex:none;padding:5px}' +
        ' .image-action svg{display:block;width:20px;height:20px;fill:none;stroke:currentColor;stroke-width:1.7;stroke-linecap:round;stroke-linejoin:round;pointer-events:none}' +
        ' [data-close]{color:var(--bv-text,#202020);background:transparent;border:0;font:18px/1 system-ui;padding:4px;width:26px;height:26px} [data-close]:hover{color:var(--bv-red,#bd2927);background:transparent} footer form button[type="submit"]{order:1;margin-left:auto}';
    const sheets = new WeakMap();
    function mount(doc) {
      let sheet = sheets.get(doc);
      if (!sheet) {
        sheet = new doc.defaultView.CSSStyleSheet();
        sheet.replaceSync(rules);
        sheets.set(doc, sheet);
      }
      doc.documentElement.append(host);
      shadow.adoptedStyleSheets = [sheet];
    }
    const template = document.createElement('template');
    template.innerHTML = html;
    shadow.append(template.content.cloneNode(true));
    if (globalThis.SciLLM?.getInterfaceLanguage?.() === 'en') {
      for (const button of shadow.querySelectorAll('.image-action')) {
        const label = globalThis.SciLLM.translateInterfaceText?.(button.title, 'en') || button.title;
        button.title = label;
        button.setAttribute('aria-label', label);
      }
    }
    mount(document);
    return { host, root: shadow, mount, el: (selector) => shadow.querySelector(selector) };
  }
  const base = 'color-scheme:light dark;font:14px/1.45 system-ui,sans-serif;color:var(--bv-text,#202124);background:var(--bv-surface,white);';
  // object-fit:contain can letterbox the plate, especially after a resize.
  function hoveredPanel(image, regions, event) {
    const box = image.getBoundingClientRect();
    const scale = Math.min(box.width / image.naturalWidth, box.height / image.naturalHeight);
    const w = image.naturalWidth * scale, h = image.naturalHeight * scale;
    if (!(w > 0 && h > 0)) return null;
    const x = (event.clientX - box.left - (box.width - w) / 2) / w;
    const y = (event.clientY - box.top - (box.height - h) / 2) / h;
    const contains = (rect, px, py) => px >= rect.x && px <= rect.x + rect.width &&
      py >= rect.y && py <= rect.y + rect.height;
    if (x < 0 || x > 1 || y < 0 || y > 1) return null;
    let match;
    for (const region of regions) {
      const {rect, mask} = region;
      if (!rect || !rect.width || !rect.height || !contains(rect,x,y)) continue;
      const px = (x-rect.x)/rect.width, py = (y-rect.y)/rect.height;
      if (mask?.polygon && !SciLLM.PdfPanelEvidence.insideOutline(mask,px,py)) continue;
      if (mask?.cuts?.some(cut => contains(cut,px,py))) continue;
      const mx = px*mask?.width, my = py*mask?.height;
      if (mask?.hidden?.some(([l,t,r,b]) => mx>=l && mx<r && my>=t && my<b)) continue;
      if (!match || rect.width*rect.height < match.rect.width*match.rect.height) match = region;
    }
    return match;
  }
  function hidePreview(token, soft = false) {
    if (!token) {
      for (const item of [...previews.values()]) hidePreview(item.token, soft);
      return;
    }
    const old = previews.get(token);
    if (!old) return;
    clearTimeout(old.closeTimer);
    if (soft && (old.pinned || old.hovered || old.focused || old.dragging || old.detailActive)) return;
    if (soft) {
      old.closeTimer = setTimeout(() => {
        if (!old.pinned && !old.hovered && !old.focused && !old.dragging && !old.detailActive) hidePreview(old.token);
      }, 300);
      return;
    }
    previews.delete(token);
    old.dispose?.();
    old.closed?.();
    old.host.remove();
  }
  async function showPreview({ token, figureId, label, anchor = 0.5, size, sidebarPixelRatio,
    sidebarWidth = 0, sidebarScreenLeft, catalogSequence, pdfFigure = false, index, pinnedPosition, editionImage = false }, reader, onAction, canReview, onImageTool) {
    const existing = previews.get(token);
    if (existing?.owner === page()) {
      clearTimeout(existing.closeTimer);
      return;
    }
    for (const item of [...previews.values()]) {
      if (item.owner !== page() || (!item.pinned && !pinnedPosition)) hidePreview(item.token);
    }
    const pdfTools = pdfFigure && !label && canReview && catalogSequence === undefined;
    const icons = globalThis.SciLLM?.figureQuickIcons;
    const imageTools = (panel) => {
      if (!icons || !onImageTool) return '';
      const button = (name, title) => '<button type="button" class="image-action" data-tool="' + name +
        '" aria-label="' + title + '" title="' + title + '">' + icons[name] + '</button>';
      return button('pen', panel ? '标注整图' : '图片标注') + button('notes', panel ? '整图笔记' : '图片笔记');
    };
    function bindImageTools(view) {
      for (const button of view.root.querySelectorAll('[data-tool]')) {
        button.onclick = () => {
          if (!isLive()) return;
          hidePreview(token);
          onImageTool(button.dataset.tool);
        };
      }
    }
    const v = surface(
      'preview',
      `aside{${base}position:fixed;inset:auto 8px auto auto;margin:0;padding:10px;max-width:calc(100vw - 16px);width:min(440px,53vw);max-height:90vh;overflow:auto;border:1px solid var(--bv-line,#d5d7d9);border-radius:10px;box-shadow:0 6px 22px #0002}strong{font-size:14px}p{margin:6px 0;font-size:12px;max-height:6em;overflow:auto}section{display:grid;gap:4px}img{display:block;width:100%;max-height:53vh;object-fit:contain}aside:popover-open{display:flex;flex-direction:column}
        [data-preview-title]:has([data-tool]){margin-bottom:5px}
        aside[data-sized] section{flex:1;min-height:0;grid-auto-rows:minmax(0,1fr)}
        aside[data-sized] img{height:100%;max-height:none;min-height:0}
        aside[data-foreground]{inset:var(--sci-window-top,0px) auto auto var(--sci-window-left,0px)!important;width:var(--sci-window-width,100vw)!important;height:var(--sci-window-height,100vh)!important;max-width:100vw;max-height:100vh!important;overflow:hidden}
        aside[data-foreground]:popover-open{display:grid;grid-template: auto minmax(0,1fr) auto / minmax(0,1fr) auto;gap:3px 6px;padding:6px}
        aside[data-foreground] section{grid-area:2/1/3/3;min-height:0;grid-auto-rows:minmax(0,1fr)}
        aside[data-foreground] img{height:100%;max-height:100%;min-height:0}
        aside[data-foreground] p{grid-area:3/1/4/3;margin:0;max-height:min(14vh,4.2em);overflow:auto}
        aside[data-foreground] footer{grid-area:1/2}
        aside[data-foreground] strong{grid-area:1/1;align-self:center;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
        [data-panel-state]{display:block;font-weight:550;color:var(--bv-accent,#25618a);line-height:1.6}
        [data-panel-state] button{padding:1px 6px;margin-left:4px;text-decoration:underline}
        @media(prefers-color-scheme:dark){[data-panel-state]{color:var(--bv-accent,#a5cdea)}}
        strong,p,footer{flex:none}footer{display:flex;align-items:center;justify-content:flex-end;gap:3px}`,
      '<aside popover="manual" aria-label="图像预览">' + headerWithActions(imageTools(label) + askButton + (pdfTools ? pageButton + cropButton : reviewButton)) + '<section></section><p role="status">正在读取原图…</p>' + resizeGrip + '</aside>'
    );
    Object.assign(v, { token, owner: page() });
    previews.set(token,v);
    v.closed = () => onAction('closed');
    const isLive = () => previews.get(token) === v && v.owner === page();
    bindImageTools(v);
    v.el('[data-close]').onclick = () => hidePreview(token);
    const card = v.el('aside'),
      caption = v.el('p'),
      ask = v.el('[data-ask]'),
      review = v.el('[data-review]');
    v.size = size && Number.isFinite(size.width) && Number.isFinite(size.height) ? size : null;
    let articleRect, floating, poll = 0, obscuredToolbar, closingWindow;
    const clamp = (n, min, max) => Math.min(max, Math.max(min, n));
    const fit = (width, height) => ({
      width: Math.round(clamp(width, 190, Math.max(1, innerWidth - 16))),
      height: Math.round(clamp(height, 150, Math.max(1, innerHeight - 12)))
    });
    function placeOnArticle() {
      if (v.size) {
        const fitted = fit(v.size.width, v.size.height);
        card.dataset.sized = '';
        card.style.width = fitted.width + 'px';
        card.style.height = fitted.height + 'px';
        card.style.maxHeight = 'calc(100vh - 12px)';
      } else {
        delete card.dataset.sized;
        card.style.width = card.style.height = card.style.maxHeight = '';
      }
      const top = v.resizeCorner?.top ?? (anchor * innerHeight - card.offsetHeight / 2);
      card.style.top = clamp(top, 6, innerHeight - card.offsetHeight - 6) + 'px';
      if (v.position) placePinned(v);
      articleRect = card.getBoundingClientRect();
    }
    function articleScreenOrigin(pip) {
      // CSS top layers only order elements within one document. Compare in
      // desktop coordinates, including the native window's title bar.
      const point = pip.brevessSourceScreenPoint;
      const scale = devicePixelRatio / (Number(sidebarPixelRatio) || pip.devicePixelRatio || 1);
      const chromeWidth = Math.max(0, window.outerWidth - innerWidth * scale);
      const border = Math.max(0, Math.min(12, (chromeWidth - sidebarWidth) / 2));
      const rightDock = window.screenX + border, leftDock = window.screenX + chromeWidth - border;
      const observedX = point && window.screenX + point.offsetX - point.x * scale;
      const observedY = point && window.screenY + point.offsetY - point.y * scale;
      const sideAtLeft = Number.isFinite(sidebarScreenLeft) ?
        Math.abs(sidebarScreenLeft - window.screenX) < 48 :
        Number.isFinite(observedX) && Math.abs(observedX - leftDock) < Math.abs(observedX - rightDock);
      const expectedX = sideAtLeft ? leftDock : rightDock;
      const expectedY = window.screenY + Math.max(0, window.outerHeight - innerHeight * scale) - border;
      // Keyboard pinning has no pointer reference. Discard stale input coordinates
      // after moving/resizing the browser or entering it from a native window.
      const x = Number.isFinite(observedX) && Math.abs(observedX - expectedX) < 32 ? observedX : expectedX;
      const y = Number.isFinite(observedY) && Math.abs(observedY - expectedY) < 32 ? observedY : expectedY;
      return {x,y,scale};
    }
    function overFloatingWindow(pip, rect = articleRect) {
      if (!rect) return true;
      const {x,y,scale} = articleScreenOrigin(pip);
      return x + rect.right * scale > pip.screenX - 2 &&
        x + rect.left * scale < pip.screenX + pip.outerWidth + 2 &&
        y + rect.bottom * scale > pip.screenY - 2 &&
        y + rect.top * scale < pip.screenY + pip.outerHeight + 2;
    }
    function restoreToolbar() {
      if (obscuredToolbar) obscuredToolbar.inert = false;
      obscuredToolbar = null;
    }
    function watchFloating(pip) {
      if (pip === floating) return;
      clearInterval(poll);
      floating?.removeEventListener('pagehide', onWindowClose);
      floating?.document.removeEventListener('toggle', onTopLayerChange, true);
      floating = pip;
      if (!pip) return;
      pip.addEventListener('pagehide', onWindowClose, {once:true});
      pip.document.addEventListener('toggle', onTopLayerChange, true);
      // A native title-bar drag has no window move event.
      poll = setInterval(stackPreview, 100);
    }
    function onWindowClose() {
      closingWindow = floating;
      watchFloating(null);
      stackPreview();
    }
    function stackPreview() {
      if (!isLive() || v.dragging) return;
      const win = window.documentPictureInPicture?.window;
      const toolbar = win && win !== closingWindow && !win.closed &&
        win.document.querySelector('#sci-manual-toolbar[data-pinned="true"][data-detached]');
      watchFloating(toolbar ? win : null);
      const foreground = !v.position && !!toolbar && overFloatingWindow(win);
      const doc = foreground ? win.document : document;
      if (v.host.ownerDocument === doc) { placeDetail(); return; }
      if (card.matches(':popover-open')) card.hidePopover();
      v.hovered = v.focused = false;
      restoreToolbar();
      v.mount(doc);
      card.toggleAttribute('data-foreground', foreground);
      if (foreground && !toolbar.inert) { toolbar.inert = true; obscuredToolbar = toolbar; }
      card.showPopover();
      if (!foreground) placeOnArticle();
      placeDetail();
    }
    function place() {
      if (!isLive()) return;
      if (v.host.ownerDocument === document) placeOnArticle();
      stackPreview();
      placeDetail();
    }
    function onTopLayerChange(event) {
      const other = event.target;
      if (event.newState !== 'open' || other.closest?.('[data-brevess-figure-surface]') || other.getRootNode()?.host?.hasAttribute('data-brevess-figure-surface') || other === card || other === v.host || other === detail?.host || other === detailCard ||
          other.ownerDocument !== card.ownerDocument || !other.matches?.(':popover-open,dialog[open]') ||
          !card.matches(':popover-open')) return;
      const focused = v.root.activeElement;
      card.hidePopover();
      card.showPopover();
      focused?.focus({preventScroll:true});
    }
    let detail, detailCard, detailTimer, detailRequest, detailInside = false;
    function pinChanged() {
      v.pinned = !!v.position;
      onAction(v.pinned ? 'pin' : 'unpin');
    }
    bindPin(v, () => {
      pinChanged();
      if (!v.pinned && !card.matches(':hover')) hidePreview(token,true);
    }, place);
    function clearDetail() {
      clearTimeout(detailTimer);
      detailRequest = null;
      detailInside = v.detailActive = false;
      if (detailCard?.matches(':popover-open')) detailCard.hidePopover();
      detail?.host.remove();
      detail = detailCard = null;
      if (card.ownerDocument === document) restoreToolbar();
    }
    function leaveDetailSoon() {
      clearTimeout(detailTimer);
      detailTimer = setTimeout(() => {
        if (!detail?.position && !detail?.dragging && !detailInside && !detail?.root.activeElement) clearDetail();
      }, 240);
    }
    function placeDetail() {
      if (!detailCard) return;
      // A pinned translation window can host the parent preview. Its panel
      // still opens in the article viewport immediately to its physical left.
      const rect = card.getBoundingClientRect();
      const win = card.ownerDocument.defaultView;
      let left = rect.left, top = rect.top;
      if (win !== window) {
        const origin = articleScreenOrigin(win);
        left = (win.screenX - origin.x) / origin.scale + rect.left;
        top = (win.screenY + win.outerHeight - win.innerHeight - origin.y) / origin.scale + rect.top;
      }
      const sideSpace = left - 12;
      const preferredWidth = detail.size ? Math.min(detail.size.width, innerWidth-12) : Math.min(440,innerWidth-12,sideSpace >= 160 ? sideSpace : innerWidth*.52);
      const right = detail.resizeCorner?.right ?? (left-6);
      const targetLeft = Math.max(5,Math.min(innerWidth-preferredWidth-5,right-preferredWidth));
      const height = detailCard.offsetHeight || 80;
      const targetTop = Math.max(4,Math.min(innerHeight-height-4,top));
      const covered = floating && win === window && overFloatingWindow(floating,{
        left:targetLeft, right:targetLeft+preferredWidth, top:targetTop, bottom:targetTop+height
      });
      const doc = detail.position ? document : covered ? floating.document : win !== window && sideSpace < 160 ? win.document : document;
      if (doc === document && win === window) restoreToolbar();
      if (doc !== document && !obscuredToolbar) {
        const toolbar = doc.querySelector('#sci-manual-toolbar[data-pinned="true"][data-detached]');
        if (toolbar && !toolbar.inert) { toolbar.inert = true; obscuredToolbar = toolbar; }
      }
      if (detail.host.ownerDocument !== doc) {
        if (detailCard.matches(':popover-open')) detailCard.hidePopover();
        detail.mount(doc);
      }
      detailCard.toggleAttribute('data-foreground', doc !== document);
      const vw = doc.defaultView.innerWidth, vh = doc.defaultView.innerHeight;
      const width = Math.max(1, doc === document ? (detail.position ? Math.min(detail.pinnedWidth || preferredWidth, vw-12) : preferredWidth) : Math.min(440,vw-12,covered ? vw : vw*.52));
      detailCard.style.width = width+'px';
      detailCard.toggleAttribute('data-sized', !!detail.size && doc === document);
      detailCard.style.height = detail.size && doc === document ? Math.min(detail.size.height, vh-12)+'px' : '';
      detailCard.style.left = (doc === document ? targetLeft : 5)+'px';
      if (!detailCard.matches(':popover-open')) detailCard.showPopover();
      detailCard.style.top = Math.max(4,Math.min(vh-detailCard.offsetHeight-4,doc === document ? detail.resizeCorner?.top ?? top : 6))+'px';
      if (detail.position) placePinned(detail);
    }
    function openDetail(panel, index) {
      clearTimeout(detailTimer);
      if (detail?.position) return;
      if (detailRequest?.label === panel.label && detailRequest.index === index) return;
      const job = detailRequest = {label:panel.label,index};
      if (!detail) {
        detail = surface('panel-detail',
          `aside{${base}position:fixed;inset:auto;margin:0;padding:10px;border:1px solid var(--bv-line,#d5d7d9);border-radius:10px;box-shadow:0 6px 22px #0002;max-height:90vh;overflow:auto}
           aside[data-sized]:popover-open{display:flex;flex-direction:column}aside[data-sized] img{flex:1;min-height:0;max-height:none}
           img{display:block;width:100%;max-height:53vh;object-fit:contain}p{font-size:12px;margin:6px 0;max-height:6em;overflow:auto}footer{display:flex;justify-content:flex-end;gap:3px}
           aside[data-foreground]:popover-open{display:grid;grid-template:auto minmax(0,1fr) auto / minmax(0,1fr) auto;gap:3px 6px;padding:6px;height:calc(100vh - 12px);max-height:100vh;overflow:hidden}
           aside[data-foreground] strong{grid-area:1/1;align-self:center;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
           aside[data-foreground] footer{grid-area:1/2}
           aside[data-foreground] img{grid-area:2/1/3/3;height:100%;max-height:100%;min-height:0}
           aside[data-foreground] p{grid-area:3/1/4/3;margin:0;max-height:min(14vh,4.2em)}`,
          '<aside popover="manual" aria-label="Panel 预览">' + headerWithActions(imageTools(true)+askButton+reviewButton) + '<img hidden><p role="status"></p>' + resizeGrip + '</aside>');
        bindImageTools(detail);
        detailCard = detail.el('aside');
        bindPreviewResize(detail, placeDetail, next => onAction('resize', next, detailRequest?.label, detailRequest?.index), leaveDetailSoon);
        // Promote a nested panel to its own preview so it can outlive its parent.
        detail.el('[data-pin]').onclick = () => {
          const active = detailRequest;
          if (!active) return;
          const rect = detailCard.getBoundingClientRect();
          const nestedToken = crypto.randomUUID();
          onAction('pin-child',undefined,active.label,active.index,nestedToken);
          const relay = (kind,size,nextLabel,nextIndex) =>
            onAction(kind,size,nextLabel || active.label,nextIndex ?? active.index,nestedToken);
          clearDetail();
          void showPreview({token:nestedToken,figureId,label:active.label,index:active.index,anchor,
            pinnedPosition:{x:rect.left,y:rect.top},size:{width:Math.round(rect.width),height:Math.round(rect.height)},
            sidebarPixelRatio,sidebarWidth,sidebarScreenLeft,catalogSequence},reader,relay,canReview,onImageTool);
        };
        detail.el('[data-close]').onclick = clearDetail;
        detailCard.onpointerenter = detailCard.onfocusin = () => {
          detailInside = v.detailActive = true;
          clearTimeout(detailTimer); clearTimeout(v.closeTimer);
        };
        function depart(e) {
          if (detailCard.contains(e.relatedTarget)) return;
          detailInside = v.detailActive = detailCard.matches(':hover') || !!detail.root.activeElement;
          if (!v.detailActive) { leaveDetailSoon(); hidePreview(token,true); }
        }
        detailCard.onpointerleave = detailCard.onfocusout = depart;
        detail.el('[data-review]').hidden = !canReview || catalogSequence !== undefined;
        detail.el('[data-ask]').hidden = catalogSequence !== undefined;
        for (const kind of ['ask','review']) detail.el('[data-'+kind+']').onclick = () => {
          if (detailRequest) onAction(kind,undefined,detailRequest.label,detailRequest.index);
          hidePreview(token);
        };
      }
      const image = detail.el('img'), status = detail.el('p'), askPanel = detail.el('[data-ask]');
      detail.el('strong').textContent = v.el('strong').textContent.split(' · ')[0]+' · '+job.label;
      askPanel.disabled = image.hidden = true;
      status.textContent = '正在读取 Panel…';
      placeDetail();
      reader.picture(figureId,job.label,780,index).then(data => {
        if (!isLive() || detailRequest !== job || v.owner !== page()) return;
        detail.el('strong').textContent = [data.name,job.label,data.page && '第 '+data.page+' 页'].filter(Boolean).join(' · ');
        status.textContent = data.caption || data.legend || '';
        image.alt = detail.el('strong').textContent;
        image.onload = placeDetail;
        image.src = data.dataUrl;
        askPanel.disabled = image.hidden = false;
        placeDetail();
      }).catch(error => { if (detailRequest === job) { status.textContent = error.message; placeDetail(); } });
    }
    let statusOwner;
    const progress = document.createElement('span');
    progress.dataset.panelState = '';
    function panelStatus(img, message, retry) {
      if (!isLive() || !img.isConnected || statusOwner !== img) return;
      progress.textContent = message;
      if (retry) {
        const action = document.createElement('button');
        action.type = 'button';
        action.textContent = '重试';
        action.onclick = retry;
        progress.append(action);
      }
      if (!progress.isConnected) caption.prepend(progress);
      caption.scrollTop = 0;
      place();
    }
    function bindPlate(img, item, single) {
      if (!Number.isInteger(item.panelIndex)) return;
      let regions = item.panelRegions, point, pending = false, failed = false;
      const current = () => isLive() && img.isConnected;
      function report() {
        if (pending) panelStatus(img, '正在提取 Panel…');
        else if (failed) panelStatus(img, 'Panel 提取失败', extract);
        else if (regions?.length) panelStatus(img, '已提取 ' + regions.length + ' 个 Panel · 悬停查看');
        else panelStatus(img, '未识别到独立 Panel' + (!review.hidden ? '，可点击右上角核对原图' : ''));
      }
      async function extract() {
        if (!current() || pending || !reader.panelRegions) return;
        statusOwner = img;
        failed = false;
        pending = true;
        report();
        try {
          regions = await reader.panelRegions(figureId, item.panelIndex);
        } catch (_) {
          failed = true;
        } finally {
          pending = false;
        }
        if (!current() || statusOwner !== img) return;
        report();
        if (point && regions?.length) move(point);
      }
      function move(event) {
        point = {clientX:event.clientX, clientY:event.clientY};
        if (!regions) return;
        const panel = hoveredPanel(img,regions,point);
        if (panel) openDetail(panel,item.panelIndex);
        else leaveDetailSoon();
      }
      function prepare() {
        if (!current() || !reader.panelRegions) return;
        statusOwner = img;
        if (!regions && !failed && !pending) void extract();
        else report();
      }
      img.addEventListener('pointermove',move);
      img.addEventListener('pointerenter',event => { prepare(); move(event); });
      img.addEventListener('load', () => {
        if (single && statusOwner !== img) prepare();
        if (point && regions?.length) move(point);
      });
      img.addEventListener('pointerleave',() => { point=null; leaveDetailSoon(); });
      if (single && img.complete && img.naturalWidth) prepare();
    }
    bindPreviewResize(v, place, next => onAction('resize', next), () => hidePreview(token, true));
    addEventListener('resize', place);
    document.addEventListener('toggle', onTopLayerChange, true);
    document.addEventListener('brevess:pinned-reader-window', place);
    const showPreparation = () => {
      const status = reader.preparationStatus?.();
      if (status?.phase === 'scanning') caption.textContent = '正在定位 PDF 中的 Figure 与 Panel…';
      if (status?.phase === 'figures') caption.textContent = '正在准备图像预览（' + status.finished + ' / ' + status.total + '）…';
    };
    if (reader.preparationStatus) {
      showPreparation();
      document.addEventListener('brevess:pdf-figure-preparation',showPreparation);
    }
    v.dispose = () => {
      clearTimeout(v.closeTimer);
      clearDetail();
      watchFloating(null);
      restoreToolbar();
      removeEventListener('resize', place);
      document.removeEventListener('toggle', onTopLayerChange, true);
      document.removeEventListener('brevess:pinned-reader-window', place);
      document.removeEventListener('brevess:pdf-figure-preparation',showPreparation);
    };
    card.showPopover();
    if (pinnedPosition) {
      v.el('[data-pin]').click();
      v.position = {...pinnedPosition};
    }
    v.el('strong').textContent = [figureId, label].filter(Boolean).join(' · ');
    if (label) caption.textContent = '正在提取 Panel ' + label + '…';
    place();
    card.onpointerenter = () => {
      v.hovered = true;
      clearTimeout(v.closeTimer);
    };
    card.onpointerleave = () => {
      v.hovered = false;
      hidePreview(token, true);
    };
    card.onfocusin = () => {
      v.focused = true;
      clearTimeout(v.closeTimer);
    };
    card.onfocusout = (e) => {
      v.focused = card.contains(e.relatedTarget);
      if (!v.focused) hidePreview(token, true);
    };
    card.onkeydown = (e) => {
      if (e.key === 'Escape') { e.stopPropagation(); hidePreview(token); }
    };
    ask.disabled = true;
    ask.hidden = catalogSequence !== undefined || editionImage;
    review.hidden = !canReview || catalogSequence !== undefined;
    if (pdfTools) v.el('[data-pages]').onclick = () => {
      onAction('pages');
      hidePreview(token);
    };
    review.onclick = () => {
      onAction(pdfTools ? 'reframe' : 'review');
      hidePreview(token);
    };
    ask.onclick = () => {
      onAction('ask');
      hidePreview(token);
    };
    try {
      const data = label ? await reader.picture(figureId, label, 780, index) : await reader.preview(figureId, 920);
      if (!isLive() || v.owner !== page()) return;
      v.el('strong').textContent = [data.name, label, data.page && '第 ' + data.page + ' 页']
        .filter(Boolean)
        .join(' · ');
      caption.textContent = data.caption || data.legend || '';
      const images = label ? [data] : data.images;
      v.el('section').style.gridTemplateColumns =
        'repeat(' + Math.ceil(Math.sqrt(images.length)) + ',minmax(0,1fr))';
      for (const item of images) {
        const img = document.createElement('img');
        img.decoding = 'async';
        if (editionImage) img.referrerPolicy = 'no-referrer';
        img.alt = [data.name, item.label].filter(Boolean).join(' ');
        const current = () => isLive() && v.owner === page() && img.isConnected;
        img.onload = place;
        img.onerror = async () => {
          if (!current()) return;
          img.onerror = null;
          const original = !label && !item.original && images.length === 1 &&
            await reader.fallbackPreviewOriginal?.(figureId).catch(() => null);
          if (!current()) return;
          if (original) img.src = original.dataUrl;
          else { img.remove(); caption.textContent = '预览图片未能加载'; }
        };
        img.src = item.dataUrl;
        v.el('section').append(img);
        if (!label) bindPlate(img,item,images.length === 1);
        if (!label && images.length === 1 && reader.restorePreviewOriginal) {
          const restored = item.original ? Promise.resolve(item) : reader.restorePreviewOriginal(figureId).catch(() => null);
          restored.then(async original => {
            if ((!original || Math.max(original.width, original.height) <= 192) && reader.upgradeThumbnailPreview && current()) {
              await img.decode();
              if (current() && Math.max(img.naturalWidth, img.naturalHeight) <= 192) {
                await new Promise(resolve => setTimeout(resolve, 500));
                if (!current()) return;
                original = await reader.upgradeThumbnailPreview(figureId).catch(() => null) || original;
              }
            }
            if (!original || !current() || img.src === original.dataUrl) return;
            const decoded = new Image();
            decoded.src = original.dataUrl;
            await decoded.decode();
            if (current()) img.src = original.dataUrl;
          }).catch(() => {});
        }
      }
      if (!label && !editionImage && canReview && reader.panelRegions &&
          images.length && !images.some(image => Number.isInteger(image.panelIndex))) {
        statusOwner = v.el('section img');
        if (statusOwner) panelStatus(statusOwner, '当前图源仅支持整图预览');
      }
      ask.disabled = false;
      place();
    } catch (e) {
      if (isLive()) {
        caption.textContent = e.message;
        place();
      }
    } finally { document.removeEventListener('brevess:pdf-figure-preparation',showPreparation); }
  }
  async function readWholeFigureAttachment(figureId, reader, documentId) {
    const edge = 1600;
    const figure = await (reader.attachmentImages || reader.preview)(figureId, edge);
    const images = figure.images || [];
    if (!images.length) throw Error('这幅 Figure 没有可附加的图片');
    const first = images[0].dataUrl;
    const type = /^data:(image\/(?:png|jpeg|webp));base64,/i.exec(first)?.[1];
    let image;
    if (images.length === 1 && type && figureDataUrlBytes(first) <= SciLLM.ARTICLE_CHAT_ATTACHMENT_LIMITS.maxImageBytes) {
      image = {dataUrl:first, mediaType:type};
    } else {
      const decoded = await Promise.all(images.map(async part => {
        const img = new Image();
        img.src = part.dataUrl;
        await img.decode();
        return img;
      }));
      // Preserve publication order and every part in a single attachment.
      const columns = figure.pages?.length > 1 ? 1 : Math.ceil(Math.sqrt(decoded.length));
      const widths = Array(columns).fill(0), heights = Array(Math.ceil(decoded.length / columns)).fill(0);
      decoded.forEach((img, i) => {
        widths[i % columns] = Math.max(widths[i % columns], img.naturalWidth);
        const row = Math.floor(i / columns);
        heights[row] = Math.max(heights[row], img.naturalHeight);
      });
      const offsets = sizes => {
        const result = [0];
        for (const size of sizes) result.push(result.at(-1) + size + 8);
        return result;
      };
      const x = offsets(widths), y = offsets(heights);
      const width = x.at(-1) - 8, height = y.at(-1) - 8;
      const scale = Math.min(1, edge / Math.max(width, height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.ceil(width * scale));
      canvas.height = Math.max(1, Math.ceil(height * scale));
      const ctx = canvas.getContext('2d', {alpha:false});
      ctx.fillStyle = 'white';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.scale(scale, scale);
      decoded.forEach((img, i) => ctx.drawImage(img, x[i % columns], y[Math.floor(i / columns)]));
      image = encodeFigureImageVariant(canvas, edge);
    }
    return {...image, name:figure.name || figureId, caption:figure.caption || '',
      pages:figure.pages, attachmentId:'figure:' + [documentId, figureId].map(value =>
        String(value).replace(/[^\w.-]/g, '_').slice(0, 72)).join(':')};
  }
  async function openGallery({ figureId, label, index: requestedIndex, redrawFigure }, reader, onAsk) {
    document.dispatchEvent(new Event('brevess:figure-gallery-open'));
    for (const item of previews.values()) if (!item.pinned) hidePreview(item.token);
    gallery?.close();
    const editTools = [
      ['rect','矩形重画','M3 4h18v16H3z'],
      ['include','补选矩形','M3 5h14v14H3z M18 11v10m-5-5h10'],
      ['exclude','剪除矩形','M3 3h18v12M3 3v12 M6 21l12-10M6 11l12 10 M6 11a2 2 0 1 1-4 0 2 2 0 0 1 4 0 M6 21a2 2 0 1 1-4 0 2 2 0 0 1 4 0'],
      ['lasso','不规则框选','M4 14a9 7 0 1 1 3 3 M7 21a5 5 0 0 1-2-4 M7 15.5a2 2 0 1 1-4 0 2 2 0 0 1 4 0']
    ].map(([tool,label,path]) => '<button type="button" data-edit-tool="'+tool+'" title="'+label+'" aria-pressed="false"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="'+path+'"/></svg>'+label+'</button>').join('');
    const v = surface(
      'gallery',
      `
      dialog{${base}inset:0;position:fixed;width:100vw;height:100dvh;max-width:none;max-height:none;margin:0;padding:0;border:0;display:flex;flex-direction:column}
      header,footer,nav{display:flex;align-items:center;gap:6px;padding:8px 12px;flex-wrap:wrap}
      header{border-bottom:1px solid var(--bv-line,#ddd)}header strong{white-space:nowrap}header select{max-width:min(34vw,200px);margin-left:auto}
      main{flex:1;min-height:0;display:grid;grid-template-columns:minmax(0,1fr) clamp(140px,22%,260px)}
      [data-stage]{position:relative;overflow:hidden;background:var(--bv-canvas,#eff0f1);touch-action:none;cursor:grab}
      [data-stage].drawing{cursor:crosshair}[data-surface]{position:absolute;top:0;left:0;aspect-ratio:1;transform-origin:0 0}
      [data-original]{display:block;width:100%;height:100%;user-select:none;pointer-events:none}
      [data-region]{position:absolute;box-sizing:border-box;border:2px solid #2470a8;box-shadow:0 0 0 1px #fff7;pointer-events:none}
      [data-frame]{position:absolute;box-sizing:border-box;border:2px dashed #996215;pointer-events:none}
      [data-region] i{position:absolute;background:repeating-linear-gradient(135deg,#bb34444a 0 2px,#fff8 2px 6px);outline:1px solid #a83747}
      [data-gesture]{position:absolute;pointer-events:none;border:2px dashed #17649f;background:#2277a922}
      form:not([hidden]),[data-edit-tools]:not([hidden]){display:flex;gap:4px;align-items:center;flex-wrap:wrap}
      [data-edit-tool]{display:inline-flex;align-items:center;gap:4px}[data-edit-tool] svg{width:17px;height:17px;fill:none;stroke:currentColor;stroke-width:1.6;stroke-linecap:round;stroke-linejoin:round}
      [data-edit-tool][aria-pressed=true]{color:#174d75;box-shadow:inset 0 0 0 2px #3479aa;background:#e9f3f9}
      [data-lasso]{position:absolute;inset:0;width:100%;height:100%;pointer-events:none}[data-lasso] polygon{fill:#2277a91c;stroke:#216da1;stroke-width:2px;vector-effect:non-scaling-stroke}
      [data-region].irregular{border-color:transparent;box-shadow:none}[data-region] .included{position:absolute;outline:2px solid #2470a8}
      [data-gesture].cut{border-color:#a83747;background:#bb344432}
      aside{overflow:auto;padding:8px;border-left:1px solid var(--bv-line,#ddd)}aside button{width:100%;display:grid;gap:3px;text-align:left;margin-bottom:6px;border:1px solid var(--bv-line,#ddd)}
      aside button[aria-pressed=true]{outline:2px solid var(--bv-focus,#303235);outline-offset:-2px}aside img{width:100%;height:76px;object-fit:contain}
      footer{border-top:1px solid var(--bv-line,#ddd)}footer{flex-wrap:wrap}footer p{margin:0;flex:1 1 8em;min-width:0;font-size:12px}nav{padding:0;gap:2px;flex-wrap:nowrap}header{gap:clamp(3px,1vw,14px)}@media(max-width:420px){header{padding:5px;gap:3px}header button{padding-inline:3px}header select{max-width:24vw}}nav output{min-width:3em;text-align:center}
      @media(max-width:520px){main{grid-template-columns:minmax(0,1fr) 83px}aside img{height:44px}}
    `,
      '<dialog aria-label="核对 Figure 与 Panel 图像"><header><strong>核对图像</strong><nav aria-label="图像缩放"><button data-zoom="fit">适应</button><button data-zoom="actual">1:1</button><button data-zoom="out" aria-label="缩小">−</button><output></output><button data-zoom="in" aria-label="放大">＋</button></nav><select aria-label="选择 Figure 原图"></select><button data-close aria-label="关闭">✕</button></header><main><div data-stage><div data-surface><canvas data-original role="img" aria-label="Figure 原图"></canvas><span data-frame hidden></span><span data-region hidden></span><span data-gesture hidden></span><svg data-lasso viewBox="0 0 1 1" preserveAspectRatio="none" aria-hidden="true"><polygon/></svg></div><i class="eraser-ring" hidden></i></div><aside aria-label="Panel 裁片"></aside></main><footer><p role="status"></p><div data-actions><button data-frame-edit hidden>重选整图</button><button data-draw>校正边界</button><button data-add>补选 Panel</button><button data-download>下载裁片</button></div><span data-edit-tools hidden role="group" aria-label="Panel 边界工具">' + editTools + '</span><form hidden><label>Panel <input size="2" maxlength="1" pattern="[A-Za-z]" required></label><button type="button" data-undo>撤回框选</button><button type="submit">保存</button><button type="button" data-cancel>取消</button></form></footer></dialog>'
    );
    const dialog = v.el('dialog'),
      stage = v.el('[data-stage]'),
      region = v.el('[data-region]'),
      image = v.el('[data-original]'),
      figures = v.el('select'),
      tiles = v.el('aside'),
      status = v.el('p'),
      form = v.el('form');
    const owner = page();
    let serial = 0,
      items = [],
      model,
      selected,
      drawing = false,
      drag,
      draft, preserveMask, tool, history = [], wheelFrame = 0, wheelDelta = 0, wheelPointer;
    const gesture = v.el('[data-gesture]'), undo = v.el('[data-undo]');
    const geometry = SciLLM.PdfPanelEvidence;
    const active = (n) => dialog.open && owner === page() && n === serial;
    gallery = dialog;
    dialog.showModal();
    const controls = v.el('nav');
    controls.style.visibility = 'hidden';
    const viewport = panelViewport(stage, v.el('[data-surface]'), v.el('output'));
    function placeRect(element, rect) {
      element.hidden = !rect;
      if (rect) Object.assign(element.style,{left:rect.x*100+'%',top:rect.y*100+'%',width:rect.width*100+'%',height:rect.height*100+'%'});
    }
    const line = v.el('[data-lasso] polygon'), toolset = v.el('[data-edit-tools]');
    function showPolygon(points = []) {
      line.setAttribute('points', points.map(p => p.x+','+p.y).join(' '));
    }
    function outline(rect, cuts = [], mask = {}) {
      placeRect(region,rect);
      region.replaceChildren();
      showPolygon(rect && mask.polygon ? mask.polygon.map(p => ({x:rect.x+p.x*rect.width,y:rect.y+p.y*rect.height})) : []);
      region.classList.toggle('irregular',!!mask.polygon);
      for (const r of mask.additions || []) {
        const box=document.createElement('span'); box.className='included';
        placeRect(box,r); region.append(box);
      }
      for (const cut of cuts) {
        const hatch=document.createElement('i');
        placeRect(hatch,cut); region.append(hatch);
      }
    }
    function redraw() {
      outline(draft?.rect,draft?.cuts,draft || {});
      undo.disabled = !history.length;
      v.el('[type=submit]').disabled = !draft;
      gesture.hidden = true;
    }
    undo.onclick = () => {
      if (history.length) ({draft,preserveMask}=history.pop());
      redraw();
    };
    function select(name) {
      selected = model?.panels.find((p) => p.label === name);
      outline(selected?.rect,selected?.mask?.cuts || selected?.cuts,selected?.mask || {});
      toolset.hidden = !selected;
      if (!drawing) for (const b of toolset.querySelectorAll('button')) b.setAttribute('aria-pressed','false');
      for (const b of tiles.children) b.setAttribute('aria-pressed', String(b.dataset.label === name));
      for (const b of v.root.querySelectorAll('[data-draw],[data-download]'))
        b.disabled = !selected;
      v.el('[data-add]').disabled = !model;
      status.textContent = selected
        ? ['Panel '+selected.label, selected.needsReview ? '建议核对边界' : '']
            .filter(Boolean)
            .join(' · ')
        : model
          ? (model.page ? 'PDF 第 '+model.page+' 页 · 可重选整图或补选 Panel' : '可在原图上补选 Panel')
          : '';
    }
    function chooseTool(next) {
      tool = next;
      for (const b of toolset.querySelectorAll('button')) b.setAttribute('aria-pressed',String(b.dataset.editTool===tool));
      status.textContent = {rect:'拖动矩形，重画 Panel 边界。',include:'拖动矩形，将区域补入当前 Panel。',exclude:'拖动矩形，从当前 Panel 剪除该区域。',lasso:'按住并沿 Panel 外缘拖动，松开后闭合套索。'}[tool];
    }
    for (const b of toolset.querySelectorAll('button')) b.onclick = () => {
      if (!drawing && selected) edit('draw');
      if (drawing) chooseTool(b.dataset.editTool);
    };
    function edit(mode) {
      drawing = mode;
      form.hidden = !drawing;
      toolset.hidden = mode === 'frame';
      v.el('[data-actions]').hidden = drawing;
      stage.classList.toggle('drawing', drawing);
      drag = null;
      draft = null;
      history = []; preserveMask = false; gesture.hidden = true;
      if (!mode) {
        select(selected?.label);
        return;
      }
      const field = form.querySelector('input');
      field.disabled = mode === 'frame';
      field.parentElement.hidden = field.disabled;
      field.value = mode === 'frame' ? '' :
        mode === 'add'
          ? model.expected.find((l) => !model.panels.some((p) => p.label === l)) || ''
          : selected.label;
      field.readOnly = mode !== 'add';
      if (mode === 'draw' && selected) {
        draft = {rect:selected.rect,cuts:selected.mask?.cuts || selected.cuts || [],polygon:selected.mask?.polygon,additions:selected.mask?.additions}; preserveMask = true;
      }
      redraw();
      chooseTool('rect');
      if (mode === 'frame') status.textContent = '拖动矩形重选整幅 Figure。点右侧的 Panel 可校正单个裁片。';
      if (!field.readOnly) field.focus();
    }
    function render(data, preferred, reset) {
      model = data;
      placeRect(v.el('[data-frame]'),data.figureRect);
      v.el('[data-frame-edit]').hidden = !data.figureRect;
      tiles.replaceChildren();
      if (reset) viewport.layout([0, 0, data.width, data.height], 'fit');
      controls.style.visibility = 'visible';
      for (const p of data.panels) {
        const button = document.createElement('button'),
          thumb = document.createElement('img');
        button.dataset.label = p.label;
        thumb.src = p.thumb;
        thumb.alt = '';
        button.append(thumb, 'Panel ' + p.label);
        button.onclick = () => {
          edit(false);
          select(p.label);
        };
        tiles.append(button);
      }
      edit(false);
      select(preferred || data.panels[0]?.label);
    }
    async function load(preferred, startDrawing = false) {
      const n = ++serial,
        item = items[Number(figures.value)];
      model = null;
      placeRect(v.el('[data-frame]'),null); v.el('[data-frame-edit]').hidden=true;
      controls.style.visibility = 'hidden';
      edit(false);
      tiles.replaceChildren();
      image.width = image.height = 1;
      status.textContent = '正在读取并识别原图…';
      try {
        const data = await reader.inspect(item.figureId, item.index);
        if (active(n)) {
          render(data, preferred, true);
          await reader.drawOriginal(item.figureId, item.index, image, () => active(n));
          if (active(n) && startDrawing && data.figureRect) edit('frame');
        }
      } catch (e) {
        if (active(n)) status.textContent = e.message;
      }
    }
    figures.onchange = () => load();
    v.el('[data-close]').onclick = () => dialog.close();
    v.el('[data-draw]').onclick = () => edit('draw');
    v.el('[data-add]').onclick = () => edit('add');
    v.el('[data-frame-edit]').onclick = () => edit('frame');
    v.el('[data-cancel]').onclick = () => edit(false);
    for (const b of v.root.querySelectorAll('[data-zoom]'))
      b.onclick = () => viewport.zoom({ in: 1.25, out: 0.8 }[b.dataset.zoom] || b.dataset.zoom);
    stage.onwheel = (e) => {
      e.preventDefault();
      if (!model || !e.deltaY) return;
      const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? stage.clientHeight : 1;
      wheelDelta = Math.max(-90,Math.min(90,wheelDelta + e.deltaY*unit));
      wheelPointer = {clientX:e.clientX,clientY:e.clientY};
      if (!wheelFrame) wheelFrame = requestAnimationFrame(() => {
        wheelFrame = 0;
        viewport.zoom(Math.exp(-wheelDelta*.0011),wheelPointer);
        wheelDelta = 0;
      });
    };
    function point(e) {
      const [x, y] = viewport.point(e);
      const clamp = (n) => Math.max(0, Math.min(1, n));
      return { x: clamp(x / model.width), y: clamp(y / model.height) };
    }
    stage.onpointerdown = (e) => {
      if (e.button !== 0 || !model || (drawing && !viewport.hit(e))) return;
      stage.setPointerCapture(e.pointerId);
      drag = {point:point(e), x:e.clientX, y:e.clientY, id:e.pointerId, cut:drawing && drawing!=='frame' && (tool==='exclude' || e.ctrlKey || e.altKey)};
      if (drawing && tool==='lasso' && !drag.cut) drag.points=[drag.point];
      gesture.classList.toggle('cut',drag.cut);
    };
    stage.onpointermove = (e) => {
      if (!drag || e.pointerId!==drag.id) return;
      if (!drawing) {
        viewport.pan(e.clientX - drag.x, e.clientY - drag.y);
        drag.x = e.clientX;
        drag.y = e.clientY;
        return;
      }
      const a = drag.point,
        b = point(e);
      if (drag.points) {
        const last=drag.points.at(-1);
        if (Math.hypot((b.x-last.x)*model.width,(b.y-last.y)*model.height)>=1) {
          if (drag.points.length>=1024) drag.points=drag.points.filter((_,i)=>i%2===0);
          drag.points.push(b);
        }
        showPolygon(drag.points);
        return;
      }
      drag.rect = {
        x: Math.min(a.x, b.x),
        y: Math.min(a.y, b.y),
        width: Math.abs(a.x - b.x),
        height: Math.abs(a.y - b.y)
      };
      placeRect(gesture,drag.rect);
    };
    stage.onpointerup = (e) => {
      if (!drag || e.pointerId!==drag.id) return;
      stage.onpointermove(e);
      if (drawing && (drag.points || (drag.rect && drag.rect.width*model.width>=2 && drag.rect.height*model.height>=2))) {
        try {
          const next = drag.points ? geometry.lassoRegion(drag.points)
            : geometry.editRegion(drag.cut || tool==='include' ? draft : null,drag.rect,drag.cut);
          if (next && next!==draft) {
            history.push({draft,preserveMask});
            if (!drag.cut) preserveMask=false;
            draft=next;
          } else if (!draft) status.textContent='请先框选需要保留的 Panel。';
          else if (drag.cut) status.textContent='剪除矩形与当前 Panel 没有交集。';
        } catch (err) { status.textContent=err.message; }
        redraw();
      }
      gesture.hidden=true;
      drag = null;
    };
    stage.onpointercancel = () => {
      gesture.hidden=true; drag = null;
      if (drawing) redraw();
    };
    form.onsubmit = async (e) => {
      e.preventDefault();
      const n = serial,
        l = form.querySelector('input').value.toUpperCase(),
        save = form.querySelector('[type="submit"]');
      if (!model || !draft || draft.rect.width * model.width < 4 || draft.rect.height * model.height < 4) {
        status.textContent = '请先框选 Panel。';
        return;
      }
      save.disabled = true;
      const updatingFrame = drawing === 'frame';
      if (updatingFrame) status.textContent = '正在按新范围提取 Panel…';
      try {
        const data = await reader.inspect(model.figureId, model.index, {
          label: l, target:updatingFrame ? 'figure' : 'panel',
          rect:draft.rect, cuts:draft.cuts, polygon:draft.polygon, additions:draft.additions, preserveMask,
          fingerprint: model.fingerprint
        });
        if (active(n)) {
          render(data, l, false);
          if (updatingFrame) status.textContent = data.panels.length
            ? '已更新 Figure 和 Panel 范围' : '已保存整图范围。未识别到 Panel，可手动补选。';
        }
      } catch (err) {
        if (active(n)) status.textContent = err.message;
      } finally {
        save.disabled = false;
      }
    };
    v.el('[data-download]').onclick = async () => {
      const n = serial,
        l = selected?.label;
      if (!l) return;
      try {
        const p = await reader.picture(model.figureId, l, 2400, model.index);
        if (!active(n) || selected?.label !== l) return;
        const a = document.createElement('a');
        a.download = model.figureId + '-' + l + (/jpeg/.test(p.mediaType) ? '.jpg' : '.png');
        a.href = p.dataUrl;
        a.click();
      } catch (e) {
        if (active(n)) status.textContent = e.message;
      }
    };
    dialog.addEventListener(
      'close',
      () => {
        serial++;
        cancelAnimationFrame(wheelFrame);
        viewport.dispose();
        image.width = image.height = 1;
        v.host.remove();
        if (gallery === dialog) gallery = null;
      },
      { once: true }
    );
    status.textContent = '正在读取原图目录…';
    try { items = await reader.list(figureId); }
    catch (error) { if (active(0)) status.textContent=error.message; return; }
    if (!active(0)) return;
    if (!items.length) {
      status.textContent = '没有可核对的原图。';
      return;
    }
    for (const [i, item] of items.entries()) figures.add(new Option(item.name, String(i)));
    figures.value = String(
      Math.max(
        0,
        items.findIndex((i) => i.figureId === figureId && (Number.isInteger(requestedIndex) ? i.index === requestedIndex : !i.direct || i.direct === label))
      )
    );
    void load(label, redrawFigure === true);
  }
  function closeAll() {
    hidePreview();
    gallery?.close();
  }
  addEventListener('pagehide', closeAll);
  globalThis.BrevessPageAccess?.observePage?.(mode => { if (mode === 'all') closeAll(); });
  function handleEscape(event) {
    if (previews.size && !gallery?.open) {
      hidePreview([...previews.keys()].at(-1));
      event.preventDefault();
      event.stopPropagation();
      return true;
    }
    // The browser dismisses the modal. Keep the pinned reader open underneath.
    return gallery?.open === true;
  }
  globalThis.BrevessArticleFigures = { askIcon, showPreview, hidePreview, openGallery, readWholeFigureAttachment, handleEscape };
})();
