(function attach(root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.SciLLM = Object.assign(root.SciLLM || {}, api);
})(typeof globalThis !== 'undefined' ? globalThis : this, function factory() {
  let nextManagerId = 0;

  // The caller validates source identity and resolves the final source glyph.
  // Rectangles are viewport CSS pixels; this module never interprets PDF data.
  function createParagraphNoteMarkerManager(options = {}) {
    const doc = options.document || globalThis.document;
    if (!doc?.createElement || typeof options.resolveAnchor !== 'function') {
      throw new TypeError('A document and synchronous resolveAnchor are required');
    }
    const view = doc.defaultView || globalThis;
    const host = options.container || doc.documentElement || doc.body;
    const isCurrent = typeof options.isCurrent === 'function' ? options.isCurrent : () => true;
    const onActivate = typeof options.onActivate === 'function' ? options.onActivate : () => {};
    const onMove = typeof options.onMove === 'function' ? options.onMove : () => {};
    const report = error => { try { options.onError?.(error); } catch (_) {} };
    const editable = typeof options.onSave === 'function';
    function overlay(parent, position) {
      const node = doc.createElement('div');
      node.className = 'brevess-paragraph-note-marker-layer';
      node.setAttribute('data-brevess-ui', 'paragraph-note-markers');
      node.setAttribute('data-sci-plugin-ui', 'paragraph-note-markers');
      node.setAttribute('data-brevess-interface', '');
      Object.assign(node.style, { all: 'initial', display: 'block', position,
        left: '0px', top: '0px', width: '0px', height: '0px', overflow: 'visible',
        pointerEvents: 'none', zIndex: '2147483000' });
      if (position === 'relative') parent.prepend(node);
      else parent.appendChild(node);
      return node;
    }
    const layer = overlay(host, 'fixed');
    const spaces = new Map();
    const floating = new Set();
    // The preview and draft must not enter publisher text, selection or
    // annotation extraction. Use a single editor per document.
    const portal = doc.createElement('div');
    layer.appendChild(portal);
    const shadow = portal.attachShadow({mode:'closed'});
    const make = (tag, style = {}, text = '') => {
      const node = doc.createElement(tag);
      Object.assign(node.style, style);
      if (text) node.textContent = text;
      return node;
    };
    const action = (text, primary = false) => {
      const button = make('button', { border:'none', padding:'5px 11px', borderRadius:'6px',
        background: primary ? '#253f56' : '#f0f1f2', color:primary ? '#fff' : '#343c45',
        font:'550 12px/18px system-ui, sans-serif', cursor:'pointer' }, text);
      button.type = 'button';
      return button;
    };
    const tooltip = make('div', { position:'absolute', boxSizing:'border-box', width:'max-content',
      maxWidth:'min(340px, calc(100vw - 16px))', maxHeight:'calc(100vh - 16px)', overflow:'auto',
      border:'1px solid #dbd7ca', borderRadius:'10px', background:'#fffef9', color:'#28261f',
      font:'14px/1.55 system-ui, sans-serif', pointerEvents:'auto', boxShadow:'0 5px 20px #1e263421' });
    tooltip.setAttribute('id', 'brevess-paragraph-note-tooltip-' + (++nextManagerId));
    tooltip.setAttribute('data-i18n-ignore', '');
    tooltip.setAttribute('aria-label', '段落笔记');
    const preview = make('button', { display:'block', boxSizing:'border-box', padding:'10px 13px',
      width:'100%', maxHeight:'min(260px, 50vh)', overflow:'auto', background:'transparent',
      color:'inherit', textAlign:'left', font:'inherit', whiteSpace:'pre-wrap', overflowWrap:'anywhere',
      border:'none', cursor:editable ? 'text' : 'default' });
    preview.type = 'button';
    preview.setAttribute('aria-label', '编辑段落笔记');
    const form = make('div', { boxSizing:'border-box', padding:'11px', width:'min(326px, calc(100vw - 18px))' });
    const field = make('textarea', { display:'block', boxSizing:'border-box', width:'100%',
      minHeight:'75px', maxHeight:'min(300px, 46vh)', resize:'vertical', border:'1px solid #b4c6ce',
      outlineColor:'#32637d', borderRadius:'6px', padding:'7px 9px', font:'inherit', color:'inherit',
      background:'#fff' });
    field.maxLength = 4000;
    field.setAttribute('aria-label', '段落笔记');
    const status = make('div', { fontSize:'12px', color:'#98351f', overflowWrap:'anywhere' });
    status.setAttribute('role','status');
    const actions = make('div',{display:'flex', gap:'7px', alignItems:'center', marginTop:'9px'});
    const reveal = action('在侧栏查看');
    reveal.style.marginRight = 'auto';
    reveal.style.background = 'none';
    reveal.style.paddingInline = '0';
    reveal.hidden = typeof options.onActivate !== 'function';
    const save = action('保存', true), cancel = action('取消');
    save.title = 'Ctrl / ⌘ + Enter';
    cancel.title = 'Esc';
    actions.append(reveal, cancel, save);
    form.append(field, status, actions);
    tooltip.append(preview, form);
    shadow.appendChild(tooltip);
    tooltip.hidden = form.hidden = true;
    tooltip.style.display = 'none';
    let editing = null;
    const records = new Map();
    const listeners = [];
    let active = null;
    let drag = null;
    let disposed = false;
    let frame = null;
    let hideTimer = null;
    let hideSequence = 0;
    let tooltipHovered = false;
    const setTimer = typeof view.setTimeout === 'function' ? view.setTimeout.bind(view) : setTimeout;
    const clearTimer = typeof view.clearTimeout === 'function' ? view.clearTimeout.bind(view) : clearTimeout;
    const listen = (element, type, listener, settings) => {
      element.addEventListener(type, listener, settings);
      listeners.push(() => element.removeEventListener(type, listener, settings));
    };
    const isolate = event => { event.preventDefault(); event.stopImmediatePropagation(); };
    const viewport = () => ({ width: Number(view.innerWidth) || doc.documentElement.clientWidth || 1024,
      height: Number(view.innerHeight) || doc.documentElement.clientHeight || 768 });
    function cancelHide() {
      hideSequence += 1;
      if (hideTimer !== null) clearTimer(hideTimer);
      hideTimer = null;
    }
    function hide() {
      cancelHide();
      tooltip.hidden = true;
      tooltip.style.display = 'none';
      preview.textContent = field.value = status.textContent = '';
      editing = null;
      form.hidden = true;
      active = null;
      tooltipHovered = false;
    }
    function current(entry) {
      try { return isCurrent(entry) === true; } catch (error) { report(error); return false; }
    }
    function markerOffset(value) {
      if (!value || typeof value !== 'object') return { dx: 0, dy: 0 };
      const dx = Number(value.dx), dy = Number(value.dy);
      if (!Number.isFinite(dx) || !Number.isFinite(dy) ||
          Math.abs(dx) > 4000 || Math.abs(dy) > 4000) return { dx: 0, dy: 0 };
      return { dx: Math.round(dx), dy: Math.round(dy) };
    }
    // Mount in the same scrolling coordinate space as the final glyph.
    // Normal document scrolling and native PDF panes move both together
    // on the compositor, without re-extracting any article text per frame.
    function spaceFor(source) {
      let parent = host, position = 'absolute';
      for (let node = source; node && node !== doc.body && node !== doc.documentElement; node = node.parentElement) {
        const css = view.getComputedStyle(node);
        if (css.position === 'fixed' || css.position === 'sticky' ||
            /^(auto|scroll|overlay|hidden)$/.test(css.overflowY) ||
            /^(auto|scroll|overlay|hidden)$/.test(css.overflowX)) {
          // A zero-size, in-flow origin lets an unpositioned block scroll
          // naturally, too. Avoid introducing grid/flex items or changing
          // the publisher's containing block.
          if (css.position === 'static') {
            if (!/^(block|flow-root)$/.test(css.display) ||
                !/^(auto|scroll|overlay)$/.test(css.overflowY)) return layer;
            position = 'relative';
          }
          parent = node;
          break;
        }
        if (node.classList.contains('pdf-native-page') && css.position !== 'static') {
          parent = node;
          break;
        }
      }
      if (!spaces.get(parent)?.isConnected) {
        const height = parent.scrollHeight, width = parent.scrollWidth;
        const space = overlay(parent, position);
        if (position === 'relative' && (height !== parent.scrollHeight || width !== parent.scrollWidth)) {
          space.remove();
          return layer;
        }
        spaces.set(parent, space);
      }
      return spaces.get(parent);
    }
    function move(record) {
      const origin = record.space === layer ? {left:0, top:0} : record.space.getBoundingClientRect();
      const transform = 'translate(' + (record.left - origin.left) + 'px,' + (record.top - origin.top) + 'px)';
      if (record.button.style.transform !== transform) record.button.style.transform = transform;
    }
    function position(record, fast = false) {
      if (drag?.record === record) return true;
      let rect;
      try {
        if (fast && record.anchor?.range?.startContainer?.isConnected) {
          rect = record.anchor.range.getBoundingClientRect();
        } else if (records.get(record.entry.paragraphId) === record && current(record.entry)) {
          record.anchor = options.resolveAnchor(record.entry);
          rect = record.anchor?.rect;
          if (rect) {
            record.space = record.anchor.source ? spaceFor(record.anchor.source) : layer;
            if (record.space === layer) floating.add(record);
            else floating.delete(record);
            if (record.button.parentNode !== record.space) record.space.appendChild(record.button);
          }
        }
      } catch (error) { report(error); }
      const { width, height } = viewport();
      const valid = rect && ['left','top','right','bottom'].every(key => Number.isFinite(rect[key])) &&
        rect.right > rect.left && rect.bottom > rect.top && (record.space !== layer ||
          (rect.right >= 0 && rect.right <= width && rect.bottom >= 0 && rect.top <= height));
      if (record.button.hidden === Boolean(valid)) {
        record.button.hidden = !valid;
        record.button.style.display = valid ? 'grid' : 'none';
      }
      if (!valid) {
        if (active === record && !editing) hide();
        return false;
      }
      const offset = markerOffset(record.entry.markerOffset);
      let left = rect.right + 3;
      let top = (rect.top + rect.bottom - 18) / 2;
      if (left + 18 > width && rect.right <= width) { left = Math.max(0, width - 20); top = rect.bottom + 2; }
      record.left = left + offset.dx;
      record.top = top + offset.dy;
      move(record);
      return true;
    }
    function positionTooltip(record) {
      const { width, height } = viewport();
      const marker = record.button.getBoundingClientRect();
      if (!marker.width || marker.bottom < 0 || marker.top > height || marker.right < 0 || marker.left > width) {
        if (!editing) hide();
        return;
      }
      const size = tooltip.getBoundingClientRect();
      tooltip.style.left = Math.max(8, Math.min(marker.left, width - size.width - 8)) + 'px';
      tooltip.style.top = Math.max(8, Math.min(height - size.height - 8,
        marker.bottom + 5 + size.height <= height - 8 ? marker.bottom + 5 : marker.top - size.height - 5)) + 'px';
    }
    function show(record) {
      if (disposed || editing || !position(record)) return;
      cancelHide();
      active = record;
      preview.textContent = record.entry.note;
      preview.style.display = 'block';
      tooltip.setAttribute('role','tooltip');
      tooltip.hidden = false;
      tooltip.style.display = 'block';
      positionTooltip(record);
    }
    function edit(record, event) {
      if (!editable || disposed || !record || !event.isTrusted) return;
      if (editing) { field.focus({preventScroll:true}); return; }
      if (!position(record)) return;
      cancelHide();
      active = record;
      editing = {entry:record.entry, saving:false};
      tooltip.setAttribute('role','dialog');
      tooltip.hidden = form.hidden = false;
      tooltip.style.display = 'block';
      preview.style.display = 'none';
      field.value = record.entry.note;
      status.textContent = '';
      setBusy(false);
      field.style.height = 'auto';
      field.style.height = Math.max(100, Math.min(240, field.scrollHeight + 8)) + 'px';
      positionTooltip(record);
      field.focus({preventScroll:true});
      field.setSelectionRange(field.value.length,field.value.length);
    }
    function setBusy(busy) {
      editing.saving = busy;
      field.readOnly = save.disabled = cancel.disabled = reveal.disabled = busy;
      save.textContent = busy ? '保存中…' : '保存';
    }
    function dismiss() {
      if (editing?.saving) return;
      const button = active?.button;
      // Focus first, while the preview is still suppressed by edit mode.
      button?.focus({preventScroll:true});
      hide();
    }
    async function commit(event) {
      if (!editing || editing.saving || disposed || !event.isTrusted) return;
      const owner = editing;
      if (!field.value.trim()) {
        status.textContent = '请输入笔记。要删除笔记，请在侧栏操作。';
        field.focus();
        positionTooltip(active);
        return;
      }
      if (field.value === owner.entry.note) { dismiss(); return; }
      setBusy(true);
      try {
        if (!current(owner.entry)) throw Object.assign(new Error(), {code:'PARAGRAPH_STALE'});
        const note = await options.onSave(owner.entry, field.value, event);
        if (editing !== owner || disposed) return;
        if (typeof note !== 'string' || !note.trim()) throw new Error('PARAGRAPH_NOTE_SAVE_FAILED');
        active.entry = {...active.entry, note};
        setBusy(false);
        dismiss();
      } catch (error) {
        if (editing !== owner || disposed) return;
        setBusy(false);
        status.textContent = error?.code === 'PARAGRAPH_NOTE_CONFLICT'
          ? '笔记已在其他位置修改。请复制当前草稿，再重新打开核对。'
          : error?.code === 'PARAGRAPH_STALE'
            ? '原文已变化，请复制当前草稿并重新打开。' : '保存失败，草稿已保留。请稍后重试。';
        positionTooltip(active);
      }
    }
    preview.addEventListener('click', event => edit(active,event));
    save.addEventListener('click',commit);
    cancel.addEventListener('click',dismiss);
    reveal.addEventListener('click', event => {
      if (!editing || editing.saving || !current(editing.entry)) return;
      try { Promise.resolve(onActivate(editing.entry,event)).catch(report); } catch (error) { report(error); }
    });
    tooltip.addEventListener('keydown', event => {
      event.stopPropagation();
      if (event.isComposing || event.keyCode === 229) return;
      if (event.key === 'Escape') { event.preventDefault(); dismiss(); }
      else if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
        event.preventDefault();
        void commit(event);
      }
    });
    for (const type of ['keyup','pointerdown','mousedown','click','dblclick','input']) {
      tooltip.addEventListener(type,event => event.stopPropagation());
    }
    function scheduleHide(record) {
      if (active !== record || editing) return;
      cancelHide();
      const pendingSequence = hideSequence;
      hideTimer = setTimer(() => {
        if (pendingSequence !== hideSequence || disposed || active !== record) return;
        hideTimer = null;
        if (!current(record.entry) || (!record.hovered && !tooltipHovered && doc.activeElement !== record.button)) hide();
      }, 150);
    }
    function makeRecord(entry) {
      const button = doc.createElement('button');
      button.type = 'button';
      button.className = 'brevess-paragraph-note-marker';
      button.setAttribute('aria-label', editable ? '编辑段落笔记' : '便签笔记');
      if (editable) button.setAttribute('aria-haspopup', 'dialog');
      button.setAttribute('data-paragraph-note-marker', entry.paragraphId);
      Object.assign(button.style, { all:'initial', left:'0', top:'0', position: 'absolute', boxSizing: 'border-box', width: '18px',
        height: '18px', minWidth: '18px', margin: '0px', padding: '1px', display: 'grid',
        placeItems: 'center', border: '1px solid #e3bd56', borderRadius: '4px',
        background: '#fff1af', color: '#78550a', cursor: 'pointer', pointerEvents: 'auto',
        touchAction: 'none', userSelect: 'none',
        lineHeight: '1', font: '12px Arial, sans-serif' });
      const svg = doc.createElementNS('http://www.w3.org/2000/svg', 'svg');
      for (const [key, value] of Object.entries({ viewBox: '0 0 16 16', width: '12', height: '12',
        fill: 'none', stroke: 'currentColor', 'stroke-width': '1.2', 'aria-hidden': 'true', focusable: 'false' })) svg.setAttribute(key, value);
      const path = doc.createElementNS('http://www.w3.org/2000/svg', 'path');
      path.setAttribute('d', 'M2 2h12v8l-4 4H2V2Zm8 12v-4h4M4 5h7M4 8h5');
      svg.appendChild(path); button.appendChild(svg); layer.appendChild(button);
      const record = { entry, button, hovered: false, suppressClickUntil: 0 };
      for (const type of ['mousedown', 'dblclick']) button.addEventListener(type, isolate, true);
      button.addEventListener('pointerdown', event => {
        isolate(event);
        if (disposed || event.button !== 0 || event.isPrimary === false ||
            !position(record)) return;
        record.suppressClickUntil = 0;
        drag = { record, pointerId: event.pointerId, startX: event.clientX,
          startY: event.clientY, startLeft: record.left, startTop: record.top,
          startOffset: markerOffset(record.entry?.markerOffset), moved: false };
        button.style.cursor = 'grabbing';
        cancelHide();
        try { button.setPointerCapture?.(event.pointerId); } catch (_) {}
      }, true);
      const movePointer = event => {
        if (!drag || drag.record !== record || event.pointerId !== drag.pointerId) return;
        const dx = event.clientX - drag.startX, dy = event.clientY - drag.startY;
        if (!drag.moved && Math.hypot(dx, dy) < 3) return;
        drag.moved = true;
        event.preventDefault();
        event.stopImmediatePropagation();
        const { width, height } = viewport();
        record.left = Math.min(Math.max(0, drag.startLeft + dx), Math.max(0, width - 18));
        record.top = Math.min(Math.max(0, drag.startTop + dy), Math.max(0, height - 18));
        record.dragOffset = {
          dx: Math.round(drag.startOffset.dx + record.left - drag.startLeft),
          dy: Math.round(drag.startOffset.dy + record.top - drag.startTop)
        };
        move(record);
        if (active === record) positionTooltip(record);
      };
      const finishPointer = (event, cancelled = false) => {
        if (!drag || drag.record !== record || event.pointerId !== drag.pointerId) return;
        const finished = drag;
        drag = null;
        button.style.cursor = 'pointer';
        try { button.releasePointerCapture?.(event.pointerId); } catch (_) {}
        if (cancelled || !finished.moved) {
          record.left = finished.startLeft;
          record.top = finished.startTop;
          move(record);
          return;
        }
        const offset = record.dragOffset || finished.startOffset;
        delete record.dragOffset;
        record.entry = { ...record.entry, markerOffset: offset };
        record.suppressClickUntil = Date.now() + 500;
        try { Promise.resolve(onMove(record.entry, offset)).catch(report); } catch (error) { report(error); }
      };
      button.addEventListener('pointermove', movePointer, true);
      button.addEventListener('pointerup', event => {
        if (!drag || drag.record !== record) return;
        if (drag.moved) isolate(event);
        finishPointer(event);
      }, true);
      button.addEventListener('pointercancel', event => { isolate(event); finishPointer(event, true); }, true);
      button.addEventListener('lostpointercapture', event => {
        if (drag?.record === record && event.pointerId === drag.pointerId) finishPointer(event, true);
      });
      button.addEventListener('click', event => {
        isolate(event);
        if (event.detail > 1 || disposed || Date.now() < record.suppressClickUntil ||
            !position(record)) return;
        record.suppressClickUntil = 0;
        if (editable && !event.shiftKey) return edit(record, event);
        try { Promise.resolve(onActivate(record.entry, event)).catch(report); } catch (error) { report(error); }
      }, true);
      button.addEventListener('mouseenter', () => { record.hovered = true; cancelHide(); show(record); });
      button.addEventListener('focus', () => {
        button.style.outline = '2px solid #37688f';
        show(record);
      });
      button.addEventListener('mouseleave', event => {
        record.hovered = false;
        if (tooltip.contains(event.relatedTarget)) { cancelHide(); return; }
        if (active === record && doc.activeElement !== button) scheduleHide(record);
      });
      button.addEventListener('blur', () => {
        button.style.outline = 'none';
        if (active === record && !record.hovered && !tooltipHovered) scheduleHide(record);
      });
      button.addEventListener('keydown', event => {
        event.stopImmediatePropagation();
        if (event.key === 'Escape') { event.preventDefault(); hide(); }
      }, true);
      button.addEventListener('keyup', event => event.stopImmediatePropagation(), true);
      return record;
    }
    tooltip.addEventListener('mouseenter', () => { tooltipHovered = true; cancelHide(); });
    tooltip.addEventListener('mouseleave', event => {
      tooltipHovered = false;
      if (active?.button.contains(event.relatedTarget)) { cancelHide(); return; }
      if (active && !active.hovered && doc.activeElement !== active.button) scheduleHide(active);
    });
    const sizeObserver = typeof view.ResizeObserver === 'function'
      ? new view.ResizeObserver(() => scheduleRefresh()) : null;
    const textObserver = typeof view.MutationObserver === 'function'
      ? new view.MutationObserver(() => scheduleRefresh()) : null;
    let reflow = false;
    function refresh(scrollOnly = false) {
      if (disposed) return;
      for (const record of scrollOnly ? floating : records.values()) position(record, scrollOnly);
      if (active) {
        if (!editing && preview.textContent !== active.entry.note) preview.textContent = active.entry.note;
        positionTooltip(active);
      }
    }
    function scheduleRefresh(scrollOnly = false) {
      if (disposed) return;
      if (scrollOnly !== true) reflow = true;
      if (frame !== null) return;
      if (typeof view.requestAnimationFrame !== 'function') { refresh(); return; }
      frame = view.requestAnimationFrame(() => { frame = null; const fast = !reflow; reflow = false; refresh(fast); });
    }
    function track() {
      sizeObserver?.disconnect();
      textObserver?.disconnect();
      if (doc.body) sizeObserver?.observe(doc.body);
      for (const record of records.values()) {
        const source = record.anchor?.source;
        if (!source || record.entry.pdfSemanticTarget) continue;
        const paragraph = source.closest('[data-sci-llm-paragraph-id],p,li,blockquote') || source;
        sizeObserver?.observe(paragraph);
        textObserver?.observe(paragraph,{subtree:true,childList:true,characterData:true});
      }
    }
    function clear() {
      hide();
      drag = null;
      for (const record of records.values()) record.button.remove();
      records.clear();
      floating.clear();
      textObserver?.disconnect();
      sizeObserver?.disconnect();
      for (const space of spaces.values()) space.remove();
      spaces.clear();
    }
    listen(doc, 'scroll', () => {
      if (active || floating.size) scheduleRefresh(true);
    }, { capture: true, passive: true });
    listen(view, 'resize', scheduleRefresh, { passive: true });
    if (doc.fonts?.addEventListener) listen(doc.fonts, 'loadingdone', scheduleRefresh);
    return {
      element: layer,
      update(entries) {
        if (disposed) return;
        const next = new Map();
        for (const entry of Array.isArray(entries) ? entries : []) {
          if (typeof entry?.paragraphId === 'string' && entry.paragraphId.trim()) next.set(entry.paragraphId, entry);
        }
        for (const [id, record] of records) {
          const entry = next.get(id);
          if (typeof entry?.note !== 'string' || !entry.note.trim()) {
            if (active === record) hide();
            record.button.remove();
            floating.delete(record);
            records.delete(id);
          }
        }
        for (const [id, entry] of next) {
          if (typeof entry.note !== 'string' || !entry.note.trim()) continue;
          const record = records.get(id);
          if (record) record.entry = entry;
          else records.set(id, makeRecord(entry));
        }
        refresh();
        track();
        for (const [parent,space] of spaces) {
          if (!space.childElementCount || !parent.isConnected) {
            space.remove();
            spaces.delete(parent);
          }
        }
      },
      refresh,
      clear,
      dispose() {
        if (disposed) return;
        clear(); disposed = true;
        for (const remove of listeners) remove();
        if (frame !== null && typeof view.cancelAnimationFrame === 'function') view.cancelAnimationFrame(frame);
        frame = null; layer.remove();
      }
    };
  }
  return { createParagraphNoteMarkerManager };
});
