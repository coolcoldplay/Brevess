// Fit fixed-width publisher content after the browser has reflowed the page.
(function (root) {
  function createReaderWidthFit(doc) {
    const win = doc.defaultView;
    const fitted = new Set(doc.querySelectorAll('[data-brevess-width-fit]'));
    let active = false, frame = 0, lastGeometry = '';
    const geometry = () => [doc.documentElement.clientWidth, doc.documentElement.scrollWidth,
      doc.body?.offsetHeight, doc.body?.scrollWidth].join('/');

    function restore() {
      for (const el of fitted) {
        el.removeAttribute('data-brevess-width-fit');
        el.style.removeProperty('--brevess-viewport-zoom');
      }
      fitted.clear();
    }

    function shrink(el, available, required) {
      if (available <= 0 || required <= available + 1) return;
      const authored = parseFloat(win.getComputedStyle(el).zoom) || 1;
      el.style.setProperty('--brevess-viewport-zoom', String(authored * (available - 1) / required));
      el.setAttribute('data-brevess-width-fit', '');
      fitted.add(el);
    }

    function fit() {
      frame = 0;
      restore();
      if (!active || !doc.body) return;
      const viewport = doc.documentElement.clientWidth;
      if (!viewport) return;
      // Tables and mounted diagrams can overflow a local scroller while the document itself fits.
      const media = 'figure > svg, figure > canvas, figure > video, [role="figure"] > svg';
      for (const item of doc.querySelectorAll('body > table, article table, main table, #artText table, [role="main"] table, ' + media)) {
        if (item.closest('dialog,[data-sci-plugin-ui],table table')) continue;
        const rect = item.getBoundingClientRect();
        if (rect.width < 1 || !item.parentElement.clientWidth) continue;
        const parent = item.parentElement;
        const style = win.getComputedStyle(parent);
        const room = parent.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
        shrink(item, Math.min(room, viewport - Math.max(0, rect.left)), rect.width);
      }
      if (doc.documentElement.scrollWidth > viewport + 1) {
        // Scale only the overflowing regions. A rigid masthead should not shrink readable text.
        for (const el of doc.body.children) {
          if (el.matches('script,style,link,dialog,[hidden],[data-sci-plugin-ui],[data-wfg-owned],[id^="sci-"]')) continue;
          const r = el.getBoundingClientRect();
          if (!r.width || !r.height || r.left >= viewport || r.right <= 0) continue;
          const style = win.getComputedStyle(el);
          if (style.visibility !== 'visible' || style.position === 'fixed') continue;
          const content = style.overflowX === 'visible' ? el.scrollWidth * (el.currentCSSZoom || 1) : 0;
          shrink(el, viewport - Math.max(0, r.left), Math.max(r.width, content));
        }
        if (doc.documentElement.scrollWidth > viewport + 1) {
          restore();
          shrink(doc.body, viewport, Math.max(doc.documentElement.scrollWidth, doc.body.getBoundingClientRect().width,
            doc.body.scrollWidth * (doc.body.currentCSSZoom || 1)));
        }
      }
      lastGeometry = geometry();
    }
    function schedule() {
      if (active && !frame) frame = win.requestAnimationFrame(fit);
    }
    const observer = new win.ResizeObserver(() => { if (lastGeometry !== geometry()) schedule(); });
    const inserted = new win.MutationObserver(changes => {
      if (changes.some(change => Array.from(change.addedNodes).some(node => node.nodeType === 1 &&
          !node.closest('[data-sci-plugin-ui],[data-wfg-owned]') &&
          (node.parentElement === doc.body || node.matches('table,figure,canvas,svg,video') ||
            node.querySelector('table,figure'))))) schedule();
    });
    function setActive(enabled) {
      doc.documentElement.toggleAttribute('data-brevess-fit-viewport', enabled);
      if (active === enabled) {
        if (!enabled && fitted.size) restore();
        return;
      }
      active = enabled;
      if (active) {
        observer.observe(doc.documentElement);
        if (doc.body) observer.observe(doc.body);
        if (doc.body) inserted.observe(doc.body, { childList: true, subtree: true });
        win.addEventListener('resize', schedule);
        doc.addEventListener('load', schedule, true);
        schedule();
      } else {
        observer.disconnect();
        inserted.disconnect();
        win.removeEventListener('resize', schedule);
        doc.removeEventListener('load', schedule, true);
        win.cancelAnimationFrame(frame);
        frame = 0;
        restore();
      }
    }
    return { setActive };
  }
  root.SciLLM = Object.assign(root.SciLLM || {}, { createReaderWidthFit });
})(globalThis);
