(() => {
  'use strict';
  const clamp = (x, lo, hi) => Math.max(lo, Math.min(x, hi));
  const gap = 8;
  const midX = r => (r.left + r.right) / 2;
  const midY = r => (r.top + r.bottom) / 2;

  // Keep the gaps between columns available. A single union rectangle can
  // consume the whole viewport even when the selection is only a few lines.
  function visibleLines(rects, area) {
    const rows = [];
    for (const rect of rects.map(r => ({
      left: Math.max(area.left, r.left), right: Math.min(area.right, r.right),
      top: Math.max(area.top, r.top), bottom: Math.min(area.bottom, r.bottom)
    })).filter(r => r.right > r.left && r.bottom > r.top)
      .sort((a, b) => a.top - b.top || a.left - b.left)) {
      const row = rows.at(-1);
      const h = rect.bottom - rect.top;
      if (row && Math.abs(midY(rect) - midY(row)) < Math.min(h, row.bottom - row.top) * .4 &&
          rect.left <= row.right + h && rect.right >= row.left - h) {
        row.left = Math.min(row.left, rect.left);
        row.right = Math.max(row.right, rect.right);
        row.bottom = Math.max(row.bottom, rect.bottom);
        row.top = Math.min(row.top, rect.top);
      } else rows.push(rect);
    }
    return rows;
  }

  // Measure the real UI for each width, including wrapped colors and expanded
  // editors. Consider every free vertical band at that width before allowing
  // any overlap. When trapped, use the smallest usable panel and minimize ink
  // covered, accounting for the individual lines rather than the bounding box.
  function choosePlacement(area, rows, focus, preferred, measure) {
    const available = area.right - area.left, tall = area.bottom - area.top;
    const minWidth = Math.min(244, available);
    const left = Math.min(...rows.map(r => r.left)), right = Math.max(...rows.map(r => r.right));
    const widths = new Set([preferred, preferred + 120, preferred + 300, available,
      left - area.left - gap, area.right - right - gap,
      focus.left - area.left - gap, area.right - focus.right - gap, minWidth]
      .map(w => clamp(Math.floor(w), minWidth, available)));
    let best;
    const trials = [];
    function consider(x, y, height, size, overlap = 0, tight = false) {
      const {width, natural, chrome} = size;
      const lost = Math.max(0, natural - height) / Math.max(1, natural - chrome);
      const dx = Math.max(0, x - focus.right, focus.left - x - width);
      const dy = Math.max(0, y - focus.bottom, focus.top - y - height);
      const score = Math.hypot(dx, dy) + Math.abs(midX(focus) - (x + width / 2)) * .14 +
        Math.abs(midY(focus) - (y + height / 2)) * .04 + Math.abs(width - preferred) * .16 +
        (y < focus.top ? 2 : 0) + (tight ? 36 : 0);
      if (!best || overlap < best.overlap || (overlap === best.overlap &&
          (lost < best.lost || (lost === best.lost && score < best.score)))) {
        best = {left:x, top:y, width, height, overlap, lost, score};
      }
    }
    for (const width of widths) {
      const size = {...measure(width), width};
      const {natural, minimum} = size;
      const xs = new Set([midX(focus) - width / 2, left - width - gap, right + gap,
        focus.left - width - gap, focus.right + gap, area.left, area.right - width]
        .map(x => clamp(x, area.left, area.right - width)));
      for (const x of xs) {
        const obstacles = rows.filter(r => r.right > x && r.left < x + width);
        trials.push({x, size, obstacles});
        for (const margin of [gap, 0]) {
          let start = area.top;
          function band(end) {
            if (end - start < minimum) return;
            const height = Math.min(natural, end - start);
            const y = clamp(midY(focus) - height / 2, start, end - height);
            consider(x, y, height, size, 0, !margin);
          }
          for (const r of obstacles) {
            band(r.top - margin);
            start = Math.max(start, r.bottom + margin);
          }
          band(area.bottom);
        }
      }
      if (width === preferred && best?.lost === 0 && best.overlap === 0 && best.score < 26) break;
    }
    if (!best) for (const {x, size, obstacles} of trials) {
      const height = Math.min(size.minimum, tall);
      const ys = new Set([area.top, area.bottom - height, ...obstacles.flatMap(r => [r.top - height, r.bottom])]);
      for (const y of ys) {
        if (y < area.top || y + height > area.bottom) continue;
        let overlap = 0;
        for (const r of obstacles) {
          const w = Math.min(r.right, x + size.width) - Math.max(r.left, x);
          overlap += w * Math.max(0, Math.min(r.bottom, y + height) - Math.max(r.top, y));
          if (best && overlap > best.overlap) break;
        }
        consider(x, y, height, size, overlap);
      }
    }
    return best;
  }

  function pdfReadingBounds(doc, area) {
    if (!doc.body?.hasAttribute('data-pdf-toolbar-pinned')) return area;
    const edge = doc.getElementById('pdfReaderToolbar')?.getBoundingClientRect().bottom;
    return edge && edge + 68 < area.bottom ? {...area, top:Math.max(area.top, edge + 6)} : area;
  }

  // A note can point at multiple lines or columns. Reuse the same free-space
  // calculation for the hover preview and the editor. Clip to the actual pane
  // so an off-screen PDF line cannot exclude space in the translation pane.
  function visiblePdfRects(doc, rects) {
    const pane = doc.getElementById('pdfNativeViewer')?.getBoundingClientRect();
    return pane ? visibleLines(rects,pane) : rects;
  }

  function placePdfNotePreview(host, card, badge, area) {
    const doc = badge.ownerDocument;
    const {selectionGroupId, annotationId} = badge.dataset;
    const selector = selectionGroupId ? '[data-selection-group-id="' + CSS.escape(selectionGroupId) + '"]'
      : '[data-annotation-id="' + CSS.escape(annotationId) + '"]';
    const hits = [...doc.querySelectorAll('.pdf-native-annotation-hit' + selector)];
    const rects = visiblePdfRects(doc,hits.map(el => el.getBoundingClientRect()));
    const focus = badge.getBoundingClientRect();
    const controls = doc.querySelector('.pdf-bilingual-tools')?.getClientRects() || [];
    const rows = visibleLines([...rects,focus,...controls], area);
    if (!rows.length || area.right <= area.left || area.bottom <= area.top) return;
    host.dataset.pdfNotePreview = '';
    host.style.maxWidth = (area.right - area.left) + 'px';
    card.style.cssText += ';font-size:14px;line-height:1.55;border-radius:10px;padding:10px 14px;' +
      'border:1px solid #ffffff24;background:#25312f;box-shadow:0 6px 22px #17292130;' +
      'max-height:none;scrollbar-width:thin;';
    card.firstElementChild.style.color = '#a4e5cf';
    const preferred = Math.min(360,area.right-area.left,Math.max(244,Math.ceil(host.getBoundingClientRect().width)));
    const box = choosePlacement(area,rows,focus,preferred,w => {
      host.style.width = w + 'px';
      const natural = Math.ceil(card.getBoundingClientRect().height);
      return {natural,minimum:Math.min(78,natural),chrome:44};
    });
    Object.assign(host.style,{width:box.width+'px',left:box.left+'px',top:box.top+'px'});
    card.style.maxHeight = box.height+'px';
  }

  // Lazy activation can land between pointerdown and pointerup. Do not focus
  // a toolbar on the unfinished selection or manufacture an activation event.
  function watchInitialWebSelection(win, onSettled) {
    const controller = new win.AbortController();
    const options = { capture: true, passive: true, signal: controller.signal };
    let timer;
    const stop = () => controller.abort();
    controller.signal.addEventListener('abort', () => win.clearTimeout(timer), { once: true });
    const settle = delay => {
      win.clearTimeout(timer);
      timer = win.setTimeout(() => {
        stop();
        onSettled();
      }, delay);
    };
    // A selection completed before startup has no remaining release event.
    settle(650);
    win.addEventListener('pointermove', event => {
      if (!event.isTrusted || !event.isPrimary) return;
      if (event.buttons & 1) win.clearTimeout(timer);
      else settle(0);
    }, options);
    win.addEventListener('pointerup', event => {
      if (event.isTrusted && event.isPrimary) settle(0);
    }, options);
    for (const type of ['pointerdown', 'pointercancel', 'blur', 'keydown']) {
      win.addEventListener(type, stop, options);
    }
    return controller;
  }

  function bindSelectionPlacement(toolbar, {ranges, mark, editing, annotations, fallback, viewport, event}) {
    const doc = toolbar.ownerDocument, win = doc.defaultView;
    const pdfNote = editing?.pdfAnchor && editing.note && mark?.matches?.('.pdf-native-note-badge,.pdf-native-annotation-hit');
    const setEditing = globalThis.SciLLM?.setPdfNoteEditing;
    if (pdfNote) setEditing?.(doc,editing);
    const content = toolbar.querySelector('.sci-selection-content');
    const tabs = toolbar.querySelector('.sci-selection-tabs');
    const cache = new Map();
    const pointer = event && {x:event.clientX, y:event.clientY};
    let frame, closed = false, focusIndex, previous, oldWidth, oldHeight;
    toolbar.dataset.adaptive = 'true';
    tabs?.setAttribute('aria-orientation', 'horizontal');
    function sourceRects() {
      const ids = new Set(annotations().map(a => a.annotationId).filter(Boolean));
      if (ids.size) {
        const selector = Array.from(ids, id =>
          ':is(.sci-manual-highlight,.pdf-native-annotation-hit)[data-annotation-id="' + CSS.escape(id) + '"]').join(',');
        const hits = [...doc.querySelectorAll(selector)].flatMap(m => [...m.getClientRects()]);
        if (hits.length) {
          if (!pdfNote) return hits;
          const quote = visiblePdfRects(doc,hits);
          const badge = doc.querySelector('.pdf-native-note-badge.is-note-editing');
          if (badge?.offsetWidth) quote.push(badge.getBoundingClientRect());
          return quote;
        }
      }
      if (mark?.isConnected) return [...mark.getClientRects()];
      const rects = ranges.flatMap(r => r.startContainer?.isConnected ? [...r.getClientRects()] : []);
      return rects.length ? rects : [fallback];
    }
    function place(refresh = true) {
      if (closed || !toolbar.isConnected || toolbar.hidden || toolbar.dataset.manualPositioned === 'true') return;
      const area = viewport(), rects = sourceRects();
      const width = area.right - area.left, height = area.bottom - area.top;
      if (!width || !height) return;
      if (refresh || width !== oldWidth || height !== oldHeight) cache.clear();
      oldWidth = width; oldHeight = height;
      const rows = visibleLines(rects, area);
      // Do not chase an unmounted source or jump to the opposite edge when
      // the reader scrolls away from the quote while editing a note.
      if (!rows.length && previous && !refresh && cache.size) return;
      if (focusIndex === undefined && Number.isFinite(pointer?.x) && Number.isFinite(pointer?.y)) {
        const distance = r => Math.hypot(midY(r) - pointer.y, pointer.x - clamp(pointer.x, r.left, r.right));
        focusIndex = rects.reduce((i, r, j) => distance(r) < distance(rects[i]) ? j : i, 0);
      }
      const target = rects[focusIndex] || rects.at(-1) || fallback;
      const focus = rows.find(r => midY(target) >= r.top && midY(target) <= r.bottom &&
        midX(target) >= r.left && midX(target) <= r.right) || rows.at(-1) || previous || fallback;
      if (rows.length) previous = focus;
      const count = toolbar.querySelectorAll('.sci-selection-palette:not([hidden]) .sci-selection-color').length;
      const singleRow = 250 + 20 * count;
      const preferred = Math.min(width, Math.max(452, Math.min(singleRow + 24, 620)));
      const scroll = content.scrollTop;
      function setWidth(w) {
        toolbar.toggleAttribute('data-stacked', w < singleRow);
        toolbar.style.width = w + 'px';
      }
      function measure(w) {
        if (!cache.has(w)) {
          setWidth(w);
          Object.assign(toolbar.style, {height:'auto', maxHeight:'none'});
          const natural = Math.ceil(toolbar.getBoundingClientRect().height);
          const chrome = natural - content.getBoundingClientRect().height;
          const line = parseFloat(win.getComputedStyle(content).lineHeight) || 22;
          cache.set(w, {natural, chrome, minimum:Math.min(natural, Math.ceil(chrome + line + 12))});
        }
        return cache.get(w);
      }
      const box = choosePlacement(area, rows, focus, preferred, measure);
      setWidth(box.width);
      Object.assign(toolbar.style, {maxHeight:'', height:box.height + 'px',
        left:box.left + 'px', top:box.top + 'px'});
      content.scrollTop = scroll;
    }
    function schedule() {
      if (!closed && !frame) frame = win.requestAnimationFrame(() => { frame = 0; place(false); });
    }
    function invalidate() { cache.clear(); schedule(); }
    const observer = new win.MutationObserver(changes => {
      if (changes.some(m => !m.target.closest?.('.sci-selection-category-tip'))) invalidate();
    });
    observer.observe(toolbar, {subtree:true, childList:true, characterData:true, attributes:true,
      attributeFilter:['hidden', 'open', 'data-mode']});
    const resize = new win.ResizeObserver(invalidate);
    for (const el of [doc.getElementById('pdfNativeViewer'), doc.querySelector('.pdf-bilingual-reading')]) {
      if (el) resize.observe(el);
    }
    win.visualViewport?.addEventListener('resize', invalidate);
    win.visualViewport?.addEventListener('scroll', schedule);
    if (pdfNote) {
      doc.addEventListener('brevess:pdf-page-rendered',schedule);
      doc.addEventListener('brevess:pdf-annotations-updated',schedule);
    }
    const zoom = e => { if (e.ctrlKey || e.altKey) invalidate(); };
    toolbar.addEventListener('wheel', zoom, {passive:true});
    return {place, schedule, dispose() {
      closed = true;
      if (pdfNote) {
        setEditing?.(doc,null);
        doc.removeEventListener('brevess:pdf-page-rendered',schedule);
        doc.removeEventListener('brevess:pdf-annotations-updated',schedule);
      }
      win.cancelAnimationFrame(frame);
      observer.disconnect();
      resize.disconnect();
      win.visualViewport?.removeEventListener('resize', invalidate);
      win.visualViewport?.removeEventListener('scroll', schedule);
      toolbar.removeEventListener('wheel', zoom);
    }};
  }

  Object.assign(globalThis.SciLLM ||= {}, {watchInitialWebSelection, bindSelectionPlacement, placePdfNotePreview, pdfReadingBounds});
  if (typeof module === 'object' && module.exports) module.exports = {visibleLines, choosePlacement};
})();
