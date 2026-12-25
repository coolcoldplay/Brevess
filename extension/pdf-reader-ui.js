(() => {
  'use strict';

  const byId = id => document.getElementById(id);
  const body = document.body;
  const toolbar = byId('pdfReaderToolbar');
  const toolbarReveal = byId('pdfReaderToolbarReveal');
  const toolbarPin = byId('pdfReaderToolbarPin');
  const pinPreference = 'pdfReaderToolbarPinned';
  const focusToggle = byId('pdfReaderFocusToggle');
  const moreToggle = byId('pdfReaderMoreToggle');
  const moreMenu = byId('pdfReaderMoreMenu');
  const readerControl = byId('pdfReaderControl');
  const readerStatus = byId('pdfReaderStatus');
  const readerProgress = readerControl?.querySelector('.pdf-reader-progress');
  const readerProgressBar = byId('pdfReaderProgressBar');
  const originalViewer = byId('pdfOriginalViewer');
  const nativeViewer = byId('pdfNativeViewer');
  const originalFrame = byId('pdfOriginalFrame');
  let scheduled = false;
  let toolbarPointerInside = false;
  let toolbarKeyboardFocus = false;
  let toolbarPressedPointer = null;
  let toolbarSafeBottom = 0;
  let toolbarPinned = false;
  let toolbarHideTimer = 0;

  function setToolbarVisible(visible) {
    clearTimeout(toolbarHideTimer);
    body.toggleAttribute('data-pdf-toolbar-visible', toolbarPinned || Boolean(visible));
  }

  const inToolbar = node => node === toolbarReveal || (node instanceof Node && toolbar.contains(node));

  function keepToolbarVisible() {
    const active = document.activeElement;
    const editing = toolbar?.contains(active) && active.matches('input, textarea, select, [contenteditable="true"]');
    return toolbarPinned || toolbarPressedPointer !== null || toolbarPointerInside || editing ||
      (inToolbar(active) && (toolbarKeyboardFocus || active.matches(':focus-visible'))) || !moreMenu.hidden;
  }

  function settleToolbar() {
    clearTimeout(toolbarHideTimer);
    if (keepToolbarVisible()) return setToolbarVisible(true);
    toolbarHideTimer = setTimeout(() => {
      if (!keepToolbarVisible()) setToolbarVisible(false);
    }, 1200);
  }

  function syncToolbarInset() {
    // Both reading panes share a single workspace. Reserve its top edge only
    // while pinned, accounting for extra rows and browser pinch scaling.
    const scale = window.visualViewport?.scale || 1;
    toolbarSafeBottom = (toolbar.offsetHeight + 16) / scale;
    if (toolbarPinned) body.style.setProperty('--pdf-toolbar-inset', toolbarSafeBottom + 'px');
    else body.style.removeProperty('--pdf-toolbar-inset');
  }

  function pinToolbar(pinned) {
    if (!toolbarPin || toolbarPinned === pinned) return;
    toolbarPinned = pinned;
    body.toggleAttribute('data-pdf-toolbar-pinned', pinned);
    toolbarPin.setAttribute('aria-pressed', String(pinned));
    toolbarPin.title = pinned ? '取消固定 PDF 阅读工具栏' : '固定 PDF 阅读工具栏';
    toolbarReveal.hidden = pinned;
    syncToolbarInset();
    settleToolbar();
  }

  function bindToolbarPin() {
    if (!toolbarPin) return;
    const storage = globalThis.chrome?.storage;
    let changed = false;
    toolbarPin.addEventListener('click', async () => {
      changed = true;
      pinToolbar(!toolbarPinned);
      try { await storage?.local?.set({[pinPreference]:toolbarPinned}); }
      catch (_) { /* Keep this window usable if preferences are unavailable. */ }
    });
    storage?.onChanged?.addListener((changes, area) => {
      if (area !== 'local' || !changes[pinPreference]) return;
      changed = true;
      pinToolbar(changes[pinPreference].newValue === true);
    });
    // A slow read must never overwrite an explicit click or a newer preference.
    (async () => {
      try {
        const values = await storage?.local?.get(pinPreference);
        if (!changed) pinToolbar(values?.[pinPreference] === true);
      } catch (_) { /* Start in auto-hide mode. */ }
    })();
    new ResizeObserver(syncToolbarInset).observe(toolbar);
  }

  function visible(node) {
    return Boolean(node && !node.hidden);
  }

  function menuItems() {
    return [...moreMenu.querySelectorAll('[role="menuitem"]')]
      .filter(item => !item.hidden && item.getAttribute('aria-disabled') !== 'true' &&
        getComputedStyle(item).display !== 'none');
  }

  function setMoreMenu(open, { restoreFocus = false } = {}) {
    const next = Boolean(open);
    moreMenu.hidden = !next;
    moreToggle.setAttribute('aria-expanded', String(next));
    body.toggleAttribute('data-pdf-more-open', next);
    if (next) menuItems()[0]?.focus();
    else if (restoreFocus) moreToggle.focus();
    settleToolbar();
  }

  function setFocusMode(active, { restoreFocus = false } = {}) {
    const next = Boolean(active);
    body.toggleAttribute('data-reading-focus', next);
    focusToggle?.setAttribute('aria-pressed', String(next));
    if (focusToggle) focusToggle.textContent = next ? '退出专注' : '专注阅读';
    focusToggle?.setAttribute('aria-label', next ? '退出专注阅读' : '进入专注阅读');
    if (next) setMoreMenu(false);
    if (restoreFocus) (focusToggle || moreToggle).focus();
  }

  function syncSurfacePresentation() {
    const originalVisible = visible(originalViewer);
    const nativeState = String(nativeViewer?.dataset.state || '');
    const frameVisible = visible(originalFrame);
    const nativeReadable = originalVisible && nativeState === 'ready';
    body.toggleAttribute('data-pdf-surface-readable', nativeReadable);

    if (originalViewer) {
      const renderer = frameVisible ? 'iframe' : (nativeState ? 'native' : 'none');
      originalViewer.dataset.renderer = renderer;
    }
  }

  function measuredPageProgress() {
    const message = String(readerStatus?.textContent || '');
    const match = message.match(/(?:已检查\s*|Checked\s*)?(\d+)\s*\/\s*(\d+)\s*(?:页|pages\b)/u);
    if (!match) return null;
    const current = Number(match[1]);
    const total = Number(match[2]);
    if (!Number.isFinite(current) || !Number.isFinite(total) || total <= 0 ||
        current < 0 || current > total) return null;
    return { current, total, percent: Math.max(0, Math.min(100, current / total * 100)) };
  }

  function syncProgressPresentation() {
    if (!readerProgress || !readerControl) return;
    const state = String(readerControl.dataset.state || '');
    const active = state === 'loading' || state === 'indexing';
    const measured = active ? measuredPageProgress() : null;
    readerControl.dataset.progressKind = measured ? 'measured' : (active ? 'stage' : 'settled');
    readerProgress.hidden = !measured;
    readerProgress.setAttribute('aria-hidden', String(!measured));
    if (!measured) {
      readerProgress.removeAttribute('aria-valuemin');
      readerProgress.removeAttribute('aria-valuemax');
      readerProgress.removeAttribute('aria-valuenow');
      readerProgress.removeAttribute('aria-valuetext');
      return;
    }
    readerProgress.setAttribute('aria-valuemin', '0');
    readerProgress.setAttribute('aria-valuemax', String(measured.total));
    readerProgress.setAttribute('aria-valuenow', String(measured.current));
    readerProgress.setAttribute('aria-valuetext', `${measured.current}/${measured.total} 页`);
    if (readerProgressBar) readerProgressBar.style.width = `${measured.percent}%`;
  }

  function sync() {
    scheduled = false;
    syncSurfacePresentation();
    syncProgressPresentation();
    if (!moreMenu.hidden && menuItems().length === 0) setMoreMenu(false, { restoreFocus: true });
  }

  function scheduleSync() {
    if (scheduled) return;
    scheduled = true;
    requestAnimationFrame(sync);
  }

  moreToggle.addEventListener('click', () => setMoreMenu(moreMenu.hidden));
  moreMenu.addEventListener('click', event => {
    if (event.target.closest('[role="menuitem"]')) setMoreMenu(false);
  });
  focusToggle?.addEventListener('click', () => {
    setFocusMode(!body.hasAttribute('data-reading-focus'), { restoreFocus: true });
  });

  document.addEventListener('pointerdown', event => {
    toolbarKeyboardFocus = false;
    if (inToolbar(event.target)) {
      toolbarPressedPointer = event.pointerId;
    } else {
      toolbarPointerInside = false;
      if (toolbar?.contains(document.activeElement)) document.activeElement.blur();
    }
    if (!moreMenu.hidden && !event.target.closest('.pdf-reader-more')) setMoreMenu(false);
    settleToolbar();
  });

  if (toolbar && toolbarReveal) {
    const releasePointer = event => {
      if (toolbarPressedPointer !== event.pointerId) return;
      toolbarPressedPointer = null;
      settleToolbar();
    };
    document.addEventListener('pointerup', releasePointer, true);
    document.addEventListener('pointercancel', releasePointer, true);
    const viewport = window.visualViewport;
    if (viewport) {
      // Fixed positioning follows the layout viewport. Only the reader controls
      // follow the panned visual viewport and counter the browser's pinch scale.
      const syncViewport = () => {
        const { offsetLeft, offsetTop, width, scale } = viewport;
        if (!(width > 0 && scale > 0)) return;
        for (const control of [toolbar, toolbarReveal]) {
          control.style.setProperty('--pdf-toolbar-view-x', offsetLeft + 'px');
          control.style.setProperty('--pdf-toolbar-view-y', offsetTop + 'px');
          control.style.setProperty('--pdf-toolbar-view-width', width * scale + 'px');
          control.style.setProperty('--pdf-toolbar-view-inverse', String(1 / scale));
        }
        syncToolbarInset();
      };
      viewport.addEventListener('resize', syncViewport, { passive: true });
      viewport.addEventListener('scroll', syncViewport, { passive: true });
      syncViewport();
    }
    function revealOnPointer() {
      toolbarPointerInside = true;
      setToolbarVisible(true);
    }
    // Keep the side gutters and the path under the slide-in animation safe
    // without covering the document with a transparent hit target.
    document.addEventListener('pointermove', event => {
      if (event.pointerType === 'touch' || toolbarPinned || !body.hasAttribute('data-pdf-toolbar-visible')) return;
      const y = event.clientY - (viewport?.offsetTop || 0);
      const inside = inToolbar(event.target) || (y >= 0 && y < toolbarSafeBottom);
      if (inside === toolbarPointerInside) return;
      toolbarPointerInside = inside;
      settleToolbar();
    }, { capture: true, passive: true });
    document.documentElement.addEventListener('pointerleave', () => {
      toolbarPointerInside = false;
      settleToolbar();
    });
    // After Escape or a window blur the pointer can still be inside the edge.
    toolbarReveal.addEventListener('pointermove', () => {
      if (!body.hasAttribute('data-pdf-toolbar-visible')) revealOnPointer();
    });
    for (const surface of [toolbar, toolbarReveal]) {
      surface.addEventListener('pointerenter', revealOnPointer);
      surface.addEventListener('pointerleave', event => {
        toolbarPointerInside = inToolbar(event.relatedTarget);
        settleToolbar();
      });
      surface.addEventListener('focusin', () => setToolbarVisible(true));
      surface.addEventListener('focusout', () => queueMicrotask(settleToolbar));
    }
    toolbarReveal.addEventListener('click', () => {
      setToolbarVisible(true);
      byId('pdfReaderPageNumber')?.focus();
    });
    document.addEventListener('keydown', event => {
      if (event.key === 'Tab' || inToolbar(event.target)) toolbarKeyboardFocus = true;
    }, true);
    window.addEventListener('blur', () => {
      toolbarPointerInside = false;
      toolbarKeyboardFocus = false;
      toolbarPressedPointer = null;
      setMoreMenu(false);
      settleToolbar();
    });
    toolbarReveal.hidden = false;
    body.setAttribute('data-pdf-toolbar-autohide', '');
    bindToolbarPin();
  }

  document.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || event.defaultPrevented || event.repeat) return;
    if (!moreMenu.hidden) {
      event.preventDefault();
      setMoreMenu(false, { restoreFocus: true });
      return;
    }
    if (!body.hasAttribute('data-reading-focus')) {
      if (!toolbarPinned && body.hasAttribute('data-pdf-toolbar-visible')) {
        if (inToolbar(document.activeElement)) document.activeElement.blur();
        toolbarPointerInside = false;
        toolbarKeyboardFocus = false;
        setToolbarVisible(false);
      }
      return;
    }
    if (event.target.closest('input, textarea, select, [contenteditable="true"], [role="dialog"]')) return;
    event.preventDefault();
    setFocusMode(false, { restoreFocus: true });
  });

  const observer = new MutationObserver(scheduleSync);
  const observed = [
    readerControl, originalViewer, nativeViewer, originalFrame,
    ...moreMenu.querySelectorAll('[role="menuitem"]')
  ].filter(Boolean);
  for (const node of observed) {
    observer.observe(node, {
      attributes: true,
      attributeFilter: ['hidden', 'data-state', 'aria-disabled'],
      childList: node === readerControl,
      subtree: node === readerControl
    });
  }

  globalThis.BrevessPdfReaderUI = Object.freeze({
    setFocusMode,
    setMoreMenu,
    syncProgressPresentation,
    sync
  });
  sync();
})();
