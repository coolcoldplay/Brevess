/* These surfaces live in the article's viewport, beside the native side panel. */
(() => {
  if (globalThis.BrevessArticleFigures) return;
  let preview, gallery, closeTimer;
  const page = () => location.href.split('#')[0];
  const askButton = '<button type="button" class="image-action" data-ask aria-label="带图提问" title="带图提问">' +
    '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M5.5 4h13A2.5 2.5 0 0 1 21 6.5v8a2.5 2.5 0 0 1-2.5 2.5H10l-4.5 3.5V17A2.5 2.5 0 0 1 3 14.5v-8A2.5 2.5 0 0 1 5.5 4Z"/><path d="m6.5 13 3.2-3.3 2.7 2.7 2-2 2.6 2.6"/><circle cx="15.4" cy="7.8" r="1" fill="currentColor" stroke="none"/></svg></button>';
  const reviewButton = '<button type="button" class="image-action" data-review aria-label="核对原图" title="核对原图">' +
    '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><circle cx="10.4" cy="10.4" r="6.7"/><path d="m15.4 15.4 5.1 5.1M6.9 12l2.5-2.6 2.2 2.1 1.8-1.9"/></svg></button>';
  const pageButton = '<button type="button" class="image-action" data-pages aria-label="核对图像页" title="核对图像页">' +
    '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M13.5 3H6a1.5 1.5 0 0 0-1.5 1.5v15A1.5 1.5 0 0 0 6 21h12a1.5 1.5 0 0 0 1.5-1.5V9L13.5 3Z"/><path d="M13 3v6h6m-11 6 2.4 2.4L16 12"/></svg></button>';
  const cropButton = '<button type="button" class="image-action" data-review aria-label="重新框选" title="重新框选">' +
    '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M7 3v12a2 2 0 0 0 2 2h12M3 7h12a2 2 0 0 1 2 2v12"/></svg></button>';
  function surface(tag, css, html) {
    const host = document.createElement('div');
    host.dataset.sciPluginUi = 'true';
    host.setAttribute('data-brevess-figure-surface', tag);
    const shadow = host.attachShadow({ mode: 'closed' });
    const rules =
      ':host{all:initial}*{box-sizing:border-box}[hidden]{display:none!important}button,select,input{font:inherit;color:inherit}button,select{cursor:pointer}button{background:transparent;border:0;border-radius:5px;padding:6px 9px}button:hover{background:var(--bv-hover,#ededed)}button:focus-visible,select:focus-visible,input:focus-visible{outline:2px solid var(--bv-focus,#286aa1)}button:disabled{opacity:.4}' +
        css + ' button.image-action{display:inline-grid;place-items:center;width:32px;height:32px;flex:none;padding:5px}' +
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
      if (mask?.cuts?.some(cut => contains(cut,px,py))) continue;
      const mx = px*mask?.width, my = py*mask?.height;
      if (mask?.hidden?.some(([l,t,r,b]) => mx>=l && mx<r && my>=t && my<b)) continue;
      if (!match || rect.width*rect.height < match.rect.width*match.rect.height) match = region;
    }
    return match;
  }
  function hidePreview(token, soft = false) {
    if (!preview || (token && preview.token !== token)) return;
    clearTimeout(closeTimer);
    if (soft && (preview.hovered || preview.focused || preview.dragging || preview.detailActive)) return;
    const old = preview;
    if (soft) {
      closeTimer = setTimeout(() => hidePreview(old.token), 300);
      return;
    }
    preview = null;
    old.dispose?.();
    old.host.remove();
  }
  async function showPreview({ token, figureId, label, anchor = 0.5, size, sidebarPixelRatio,
    sidebarWidth = 0, sidebarScreenLeft, catalogSequence, pdfFigure = false }, reader, onAction, canReview) {
    if (preview && preview.token === token && preview.owner === page()) {
      clearTimeout(closeTimer);
      return;
    }
    hidePreview();
    const pdfTools = pdfFigure && !label && canReview && catalogSequence === undefined;
    const v = surface(
      'preview',
      `aside{${base}position:fixed;inset:auto 8px auto auto;margin:0;padding:10px;max-width:calc(100vw - 16px);width:min(440px,53vw);max-height:90vh;overflow:auto;border:1px solid var(--bv-line,#d5d7d9);border-radius:10px;box-shadow:0 6px 22px #0002}strong{font-size:14px}p{margin:6px 0;font-size:12px;max-height:6em;overflow:auto}section{display:grid;gap:4px}img{display:block;width:100%;max-height:53vh;object-fit:contain}aside:popover-open{display:flex;flex-direction:column}
        aside[data-sized] section{flex:1;min-height:0;grid-auto-rows:minmax(0,1fr)}
        aside[data-sized] img{height:100%;max-height:none;min-height:0}
        aside[data-foreground]{inset:var(--sci-window-top,0px) auto auto var(--sci-window-left,0px)!important;width:var(--sci-window-width,100vw)!important;height:var(--sci-window-height,100vh)!important;max-width:100vw;max-height:100vh!important;overflow:hidden}
        aside[data-foreground]:popover-open{display:grid;grid-template: auto minmax(0,1fr) auto / minmax(0,1fr) auto;gap:3px 6px;padding:6px}
        aside[data-foreground] section{grid-area:2/1/3/3;min-height:0;grid-auto-rows:minmax(0,1fr)}
        aside[data-foreground] img{height:100%;max-height:100%;min-height:0}
        aside[data-foreground] p{grid-area:3/1/4/3;margin:0;max-height:min(14vh,4.2em);overflow:auto}
        aside[data-foreground] footer{grid-area:1/2}
        aside[data-foreground] [data-resize]{display:none}
        aside[data-foreground] strong{grid-area:1/1;align-self:center;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
        strong,p,footer{flex:none}footer{display:flex;align-items:center;justify-content:flex-end;gap:3px}
        [data-resize]{margin-right:auto;width:24px;height:24px;padding:4px;touch-action:none;user-select:none;cursor:nesw-resize;color:var(--bv-muted,#555);flex:none}
        [data-resize] svg{display:block;pointer-events:none}`,
      '<aside popover="manual" aria-label="图像预览"><strong></strong><section></section><p role="status">正在读取原图…</p><footer><button type="button" data-resize aria-label="调整预览大小" title="拖动调整预览大小"><svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path d="m3 7 6 6M3 11l2 2M4 3l9 9" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg></button>' + askButton + (pdfTools ? pageButton + cropButton : reviewButton) + '</footer></aside>'
    );
    Object.assign(v, { token, owner: page() });
    preview = v;
    const card = v.el('aside'),
      caption = v.el('p'),
      ask = v.el('[data-ask]'),
      review = v.el('[data-review]');
    const grip = v.el('[data-resize]');
    let preferred = size && Number.isFinite(size.width) && Number.isFinite(size.height) ? size : null;
    let drag = null;
    let articleRect, floating, poll = 0, obscuredToolbar, closingWindow;
    const clamp = (n, min, max) => Math.min(max, Math.max(min, n));
    const fit = (width, height) => ({
      width: Math.round(clamp(width, 190, Math.max(1, innerWidth - 16))),
      height: Math.round(clamp(height, 150, Math.max(1, innerHeight - 12)))
    });
    function placeOnArticle() {
      if (preferred) {
        const fitted = fit(preferred.width, preferred.height);
        card.dataset.sized = '';
        card.style.width = fitted.width + 'px';
        card.style.height = fitted.height + 'px';
        card.style.maxHeight = 'calc(100vh - 12px)';
      } else {
        delete card.dataset.sized;
        card.style.width = card.style.height = card.style.maxHeight = '';
      }
      const top = drag ? drag.top : anchor * innerHeight - card.offsetHeight / 2;
      card.style.top = clamp(top, 6, innerHeight - card.offsetHeight - 6) + 'px';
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
      if (preview !== v || drag) return;
      const win = window.documentPictureInPicture?.window;
      const toolbar = win && win !== closingWindow && !win.closed &&
        win.document.querySelector('#sci-manual-toolbar[data-pinned="true"][data-detached]');
      watchFloating(toolbar ? win : null);
      const foreground = !!toolbar && overFloatingWindow(win);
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
      if (preview !== v) return;
      if (v.host.ownerDocument === document) placeOnArticle();
      stackPreview();
      placeDetail();
    }
    function onTopLayerChange(event) {
      const other = event.target;
      if (event.newState !== 'open' || other === card || other === v.host || other === detail?.host || other === detailCard ||
          other.ownerDocument !== card.ownerDocument || !other.matches?.(':popover-open,dialog[open]') ||
          !card.matches(':popover-open')) return;
      const focused = v.root.activeElement;
      card.hidePopover();
      card.showPopover();
      focused?.focus({preventScroll:true});
    }
    let detail, detailCard, detailTimer, detailRequest, detailInside = false;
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
        if (!detailInside && !detail?.root.activeElement) clearDetail();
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
      const preferredWidth = Math.min(440,innerWidth-12,sideSpace >= 160 ? sideSpace : innerWidth*.52);
      const targetLeft = Math.max(5,Math.min(innerWidth-preferredWidth-5,left-preferredWidth-6));
      const height = detailCard.offsetHeight || 80;
      const targetTop = Math.max(4,Math.min(innerHeight-height-4,top));
      const covered = floating && win === window && overFloatingWindow(floating,{
        left:targetLeft, right:targetLeft+preferredWidth, top:targetTop, bottom:targetTop+height
      });
      const doc = covered ? floating.document : win !== window && sideSpace < 160 ? win.document : document;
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
      const width = Math.max(1, doc === document ? preferredWidth : Math.min(440,vw-12,covered ? vw : vw*.52));
      detailCard.style.width = width+'px';
      detailCard.style.left = (doc === document ? targetLeft : 5)+'px';
      if (!detailCard.matches(':popover-open')) detailCard.showPopover();
      detailCard.style.top = Math.max(4,Math.min(vh-detailCard.offsetHeight-4,doc === document ? top : 6))+'px';
    }
    function openDetail(panel, index) {
      clearTimeout(detailTimer);
      if (detailRequest?.label === panel.label && detailRequest.index === index) return;
      const job = detailRequest = {label:panel.label,index};
      if (!detail) {
        detail = surface('panel-detail',
          `aside{${base}position:fixed;inset:auto;margin:0;padding:10px;border:1px solid var(--bv-line,#d5d7d9);border-radius:10px;box-shadow:0 6px 22px #0002;max-height:90vh;overflow:auto}
           img{display:block;width:100%;max-height:53vh;object-fit:contain}p{font-size:12px;margin:6px 0;max-height:6em;overflow:auto}footer{display:flex;justify-content:flex-end;gap:3px}
           aside[data-foreground]:popover-open{display:grid;grid-template:auto minmax(0,1fr) auto / minmax(0,1fr) auto;gap:3px 6px;padding:6px;height:calc(100vh - 12px);max-height:100vh;overflow:hidden}
           aside[data-foreground] strong{grid-area:1/1;align-self:center;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
           aside[data-foreground] footer{grid-area:1/2}
           aside[data-foreground] img{grid-area:2/1/3/3;height:100%;max-height:100%;min-height:0}
           aside[data-foreground] p{grid-area:3/1/4/3;margin:0;max-height:min(14vh,4.2em)}`,
          '<aside popover="manual" aria-label="Panel 预览"><strong></strong><img hidden><p role="status"></p><footer>'+askButton+reviewButton+'</footer></aside>');
        detailCard = detail.el('aside');
        detailCard.onpointerenter = detailCard.onfocusin = () => {
          detailInside = v.detailActive = true;
          clearTimeout(detailTimer); clearTimeout(closeTimer);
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
        if (preview !== v || detailRequest !== job || v.owner !== page()) return;
        detail.el('strong').textContent = [data.name,job.label,data.page && '第 '+data.page+' 页'].filter(Boolean).join(' · ');
        status.textContent = [data.caption || data.legend,data.needsReview && '建议核对边界'].filter(Boolean).join(' · ');
        image.alt = detail.el('strong').textContent;
        image.onload = placeDetail;
        image.src = data.dataUrl;
        askPanel.disabled = image.hidden = false;
        placeDetail();
      }).catch(error => { if (detailRequest === job) { status.textContent = error.message; placeDetail(); } });
    }
    function bindPlate(img, item) {
      if (!Number.isInteger(item.panelIndex)) return;
      let regions = item.panelRegions, point, pending;
      function move(event) {
        point = {clientX:event.clientX, clientY:event.clientY};
        if (!regions) {
          if (!pending && reader.panelRegions) pending = reader.panelRegions(figureId,item.panelIndex)
            .then(found => { regions = found; if (point && preview === v) move(point); })
            .catch(() => { pending = null; });
          return;
        }
        const panel = hoveredPanel(img,regions,point);
        if (panel) openDetail(panel,item.panelIndex);
        else leaveDetailSoon();
      }
      img.addEventListener('pointermove',move);
      img.addEventListener('pointerenter',move);
      img.addEventListener('pointerleave',() => { point=null; leaveDetailSoon(); });
    }
    function commit() {
      if (preferred) onAction('resize', preferred);
    }
    grip.onpointerdown = e => {
      if (e.button !== 0 || !e.isPrimary || drag) return;
      e.preventDefault();
      clearTimeout(closeTimer);
      const rect = card.getBoundingClientRect();
      drag = { id: e.pointerId, x: e.clientX, y: e.clientY, top: rect.top,
        width: rect.width, height: rect.height, previous: preferred, moved: false };
      v.dragging = true;
      grip.setPointerCapture(e.pointerId);
    };
    grip.onpointermove = e => {
      if (drag?.id !== e.pointerId) return;
      const dx = drag.x - e.clientX, dy = e.clientY - drag.y;
      if (!drag.moved && Math.abs(dx) + Math.abs(dy) < 3) return;
      drag.moved = true;
      preferred = fit(drag.width + dx, drag.height + dy);
      place();
    };
    function endDrag(e) {
      if (drag?.id !== e.pointerId) return;
      if (e.type !== 'pointerup') preferred = drag.previous;
      else if (drag.moved) commit();
      drag = null;
      v.dragging = false;
      if (grip.hasPointerCapture(e.pointerId)) grip.releasePointerCapture(e.pointerId);
      place();
      if (!card.matches(':hover') && !v.focused) hidePreview(token, true);
    }
    grip.onpointerup = grip.onpointercancel = grip.onlostpointercapture = endDrag;
    grip.onkeydown = e => {
      const delta = { ArrowLeft: [16,0], ArrowRight: [-16,0], ArrowDown: [0,16], ArrowUp: [0,-16] }[e.key];
      if (!delta) return;
      e.preventDefault();
      preferred = fit(card.offsetWidth + delta[0], card.offsetHeight + delta[1]);
      place();
      commit();
    };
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
      clearDetail();
      watchFloating(null);
      restoreToolbar();
      removeEventListener('resize', place);
      document.removeEventListener('toggle', onTopLayerChange, true);
      document.removeEventListener('brevess:pinned-reader-window', place);
      document.removeEventListener('brevess:pdf-figure-preparation',showPreparation);
    };
    card.showPopover();
    v.el('strong').textContent = [figureId, label].filter(Boolean).join(' · ');
    place();
    card.onpointerenter = () => {
      v.hovered = true;
      clearTimeout(closeTimer);
    };
    card.onpointerleave = () => {
      v.hovered = false;
      hidePreview(token, true);
    };
    card.onfocusin = () => {
      v.focused = true;
      clearTimeout(closeTimer);
    };
    card.onfocusout = (e) => {
      v.focused = card.contains(e.relatedTarget);
      if (!v.focused) hidePreview(token, true);
    };
    card.onkeydown = (e) => {
      if (e.key === 'Escape') hidePreview(token);
    };
    ask.disabled = true;
    ask.hidden = catalogSequence !== undefined;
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
      const data = label ? await reader.picture(figureId, label, 780) : await reader.preview(figureId, 920);
      if (preview !== v || v.owner !== page()) return;
      v.el('strong').textContent = [data.name, label, data.page && '第 ' + data.page + ' 页']
        .filter(Boolean)
        .join(' · ');
      caption.textContent = [data.caption || data.legend, data.needsReview && '建议核对边界']
        .filter(Boolean)
        .join(' · ');
      const images = label ? [data] : data.images;
      v.el('section').style.gridTemplateColumns =
        'repeat(' + Math.ceil(Math.sqrt(images.length)) + ',minmax(0,1fr))';
      for (const item of images) {
        const img = document.createElement('img');
        img.decoding = 'async';
        img.alt = [data.name, item.label].filter(Boolean).join(' ');
        const current = () => preview === v && v.owner === page() && img.isConnected;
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
        if (!label) bindPlate(img,item);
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
      ask.disabled = false;
      place();
    } catch (e) {
      if (preview === v) {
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
    hidePreview();
    gallery?.close();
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
      [data-region]{position:absolute;border:2px solid #2470a8;box-shadow:0 0 0 1px #fff7;pointer-events:none}
      [data-frame]{position:absolute;box-sizing:border-box;border:2px dashed #996215;pointer-events:none}
      [data-region] i{position:absolute;background:repeating-linear-gradient(135deg,#bb34444a 0 2px,#fff8 2px 6px);outline:1px solid #a83747}
      [data-gesture]{position:absolute;pointer-events:none;border:2px dashed #17649f;background:#2277a922}
      [data-gesture].cut{border-color:#a83747;background:#bb344432}
      aside{overflow:auto;padding:8px;border-left:1px solid var(--bv-line,#ddd)}aside button{width:100%;display:grid;gap:3px;text-align:left;margin-bottom:6px;border:1px solid var(--bv-line,#ddd)}
      aside button[aria-pressed=true]{outline:2px solid var(--bv-focus,#303235);outline-offset:-2px}aside img{width:100%;height:76px;object-fit:contain}
      footer{border-top:1px solid var(--bv-line,#ddd)}footer p{margin:0;flex:1;min-width:9em;font-size:12px}nav{padding:0;gap:2px;flex-wrap:nowrap}header{gap:clamp(3px,1vw,14px)}@media(max-width:420px){header{padding:5px;gap:3px}header button{padding-inline:3px}header select{max-width:24vw}}nav output{min-width:3em;text-align:center}
      @media(max-width:520px){main{grid-template-columns:minmax(0,1fr) 83px}aside img{height:44px}}
    `,
      '<dialog aria-label="核对 Figure 与 Panel 图像"><header><strong>核对图像</strong><nav aria-label="图像缩放"><button data-zoom="fit">适应</button><button data-zoom="actual">1:1</button><button data-zoom="out" aria-label="缩小">−</button><output></output><button data-zoom="in" aria-label="放大">＋</button></nav><select aria-label="选择 Figure 原图"></select><button data-close aria-label="关闭">✕</button></header><main><div data-stage><div data-surface><canvas data-original role="img" aria-label="Figure 原图"></canvas><span data-frame hidden></span><span data-region hidden></span><span data-gesture hidden></span></div><i class="eraser-ring" hidden></i></div><aside aria-label="Panel 裁片"></aside></main><footer><p role="status"></p><div data-actions><button data-frame-edit hidden>重选整图</button><button data-draw>校正边界</button><button data-add>补选 Panel</button><button data-download>下载裁片</button>' + askButton + '</div><form hidden><label>Panel <input size="2" maxlength="1" pattern="[A-Za-z]" required></label><button type="button" data-undo>撤回框选</button><button type="submit">保存</button><button type="button" data-cancel>取消</button></form></footer></dialog>'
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
      draft, firstInclude, preserveMask, history = [], wheelFrame = 0, wheelDelta = 0, wheelPointer;
    const gesture = v.el('[data-gesture]'), undo = v.el('[data-undo]');
    const geometry = SciLLM.PdfPanelEvidence;
    const active = (n) => dialog.open && owner === page() && n === serial;
    gallery = dialog;
    dialog.showModal();
    if (!onAsk) v.el('[data-ask]').hidden=true;
    const controls = v.el('nav');
    controls.style.visibility = 'hidden';
    const viewport = panelViewport(stage, v.el('[data-surface]'), v.el('output'));
    function placeRect(element, rect) {
      element.hidden = !rect;
      if (rect) Object.assign(element.style,{left:rect.x*100+'%',top:rect.y*100+'%',width:rect.width*100+'%',height:rect.height*100+'%'});
    }
    function outline(rect, cuts = []) {
      placeRect(region,rect);
      region.replaceChildren();
      for (const cut of cuts) {
        const hatch=document.createElement('i');
        placeRect(hatch,cut); region.append(hatch);
      }
    }
    function redraw() {
      outline(draft?.rect,draft?.cuts);
      undo.disabled = !history.length;
      v.el('[type=submit]').disabled = !draft;
      gesture.hidden = true;
    }
    undo.onclick = () => {
      if (history.length) ({draft,firstInclude,preserveMask}=history.pop());
      redraw();
    };
    function select(name) {
      selected = model?.panels.find((p) => p.label === name);
      outline(selected?.rect,selected?.cuts);
      for (const b of tiles.children) b.setAttribute('aria-pressed', String(b.dataset.label === name));
      for (const b of v.root.querySelectorAll('[data-draw],[data-download],[data-ask]'))
        b.disabled = !selected;
      v.el('[data-add]').disabled = !model;
      status.textContent = selected
        ? [selected.label, selected.caption, selected.needsReview ? '建议核对边界' : '']
            .filter(Boolean)
            .join(' · ')
        : model
          ? (model.page ? 'PDF 第 '+model.page+' 页 · 可重选整图或补选 Panel' : '可在原图上补选 Panel')
          : '';
    }
    function edit(mode) {
      drawing = mode;
      form.hidden = !drawing;
      v.el('[data-actions]').hidden = drawing;
      stage.classList.toggle('drawing', drawing);
      drag = null;
      draft = null;
      history = []; firstInclude = true; preserveMask = false; gesture.hidden = true;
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
        draft = {rect:selected.rect,cuts:selected.cuts || []}; preserveMask = true;
      }
      redraw();
      status.textContent = mode === 'frame' ? '在整页上拖动，框住这幅 Figure 的所有 Panel。' : '拖动框选 Panel，可继续框选纳入。按住 Ctrl 或 Option 拖动剪除。';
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
      drag = {point:point(e), x:e.clientX, y:e.clientY, id:e.pointerId, cut:e.ctrlKey || e.altKey};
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
      if (drawing && drag.rect && drag.rect.width*model.width>=2 && drag.rect.height*model.height>=2) {
        try {
          const next = drawing === 'frame' ? {rect:drag.rect,cuts:[]} : geometry.editRegion(!drag.cut && firstInclude ? null : draft, drag.rect, drag.cut);
          if (next && next!==draft) {
            history.push({draft,firstInclude,preserveMask});
            if (!drag.cut) preserveMask=false;
            firstInclude=false; draft=next;
          } else if (!draft) status.textContent='请先框选需要保留的 Panel。';
        } catch (err) { status.textContent=err.message; }
        redraw();
      }
      gesture.hidden=true;
      drag = null;
    };
    stage.onpointercancel = () => {
      gesture.hidden=true; drag = null;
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
          rect:draft.rect, cuts:draft.cuts, preserveMask,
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
    v.el('[data-ask]').onclick = () => {
      if (selected) {
        onAsk(model.figureId, selected.label, model.index);
        dialog.close();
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
  addEventListener('pagehide', () => {
    hidePreview();
    gallery?.close();
  });
  function handleEscape(event) {
    if (preview) {
      hidePreview();
      event.preventDefault();
      event.stopPropagation();
      return true;
    }
    // The browser dismisses the modal. Keep the pinned reader open underneath.
    return gallery?.open === true;
  }
  globalThis.BrevessArticleFigures = { showPreview, hidePreview, openGallery, readWholeFigureAttachment, handleEscape };
})();
