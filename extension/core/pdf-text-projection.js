(function attach(root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.SciLLM = Object.assign(root.SciLLM || {}, api);
})(typeof globalThis !== 'undefined' ? globalThis : this, function factory() {
  // Selection boundary handling adapted from Mozilla PDF.js 5.4.624,
  // web/text_layer_builder.js, Copyright 2012 Mozilla Foundation, Apache-2.0.
  // The empty endOfContent boundary follows the changing selection endpoint so
  // Chromium's blank-area caret does not sweep unrelated source spans. Source
  // spans, BRs, marked-content wrappers and Selection endpoints stay intact.
  function createPdfTextSelectionController(options = {}) {
    const doc = options.document || globalThis.document;
    const win = options.window || doc?.defaultView || globalThis;
    const layers = new Map();
    let globalCleanup = null;
    let pointerDown = false;
    let previousRange = null;
    let destroyed = false;

    function resetLayer(layer, end) {
      if (end.parentElement !== layer || end.nextSibling) layer.append(end);
      end.style.width = '';
      end.style.height = '';
      end.style.userSelect = '';
      layer.classList.remove('selecting');
    }

    function reset() {
      previousRange = null;
      for (const [layer, { end }] of layers) resetLayer(layer, end);
    }

    function onSelectionChange() {
      const selection = doc.getSelection();
      if (!selection?.rangeCount) { reset(); return; }
      const ranges = [];
      for (let index = 0; index < selection.rangeCount; index += 1) {
        ranges.push(selection.getRangeAt(index));
      }
      const activeLayers = new Set();
      for (const [layer, { end }] of layers) {
        const selected = ranges.some(range => {
          try { return range.intersectsNode(layer); } catch (_) { return false; }
        });
        if (selected) { activeLayers.add(layer); layer.classList.add('selecting'); }
        else resetLayer(layer, end);
      }
      if (!activeLayers.size) { previousRange = null; return; }
      // Firefox already limits its blank-space selection without relocating the
      // boundary. Match the generic PDF.js viewer's capability check.
      if (win.getComputedStyle?.(layers.get(activeLayers.values().next().value).end)
        ?.getPropertyValue?.('-moz-user-select') === 'none') return;
      const range = ranges[0];
      const rangeType = win.Range || globalThis.Range;
      let modifyStart = false;
      try {
        modifyStart = !!previousRange &&
          (range.compareBoundaryPoints(rangeType.END_TO_END, previousRange) === 0 ||
           range.compareBoundaryPoints(rangeType.START_TO_END, previousRange) === 0);
      } catch (_) {
        // A virtualized page can retire a prior Range between pointer events.
        previousRange = null;
      }
      let anchor = modifyStart ? range.startContainer : range.endContainer;
      if (anchor?.nodeType === 3) anchor = anchor.parentElement;
      const sourceLayer = anchor?.closest?.('.textLayer');
      if (!modifyStart && range.endOffset === 0 && sourceLayer && layers.has(sourceLayer)) {
        // An endpoint at offset zero belongs to the previous nonempty source
        // node. Walk across BRs/wrappers without escaping this text layer.
        do {
          while (anchor !== sourceLayer && !anchor.previousSibling) anchor = anchor.parentElement;
          if (!anchor || anchor === sourceLayer) { anchor = null; break; }
          anchor = anchor.previousSibling;
        } while (anchor && !anchor.childNodes.length);
      }
      const parentLayer = anchor?.parentElement?.closest?.('.textLayer');
      const end = layers.get(parentLayer)?.end;
      if (end && activeLayers.has(parentLayer) && anchor !== end) {
        end.style.width = parentLayer.style.width;
        end.style.height = parentLayer.style.height;
        end.style.userSelect = 'text';
        const before = modifyStart ? anchor : anchor.nextSibling;
        if (before !== end) anchor.parentElement.insertBefore(end, before);
      }
      previousRange = range.cloneRange();
    }

    function enableGlobalListeners() {
      if (globalCleanup) return;
      const removals = [];
      const listen = (target, type, handler) => {
        target.addEventListener(type, handler);
        removals.push(() => target.removeEventListener(type, handler));
      };
      const pinReleasedSelection = () => pinPdfSelectionTextEndpoints(doc.getSelection(), node => {
        const element = node?.nodeType === 1 ? node : node?.parentElement;
        const layer = element?.closest?.('.textLayer');
        return layers.has(layer) ? layer : null;
      });
      const finishPointer = event => {
        pointerDown = false;
        if (event?.type === 'pointerup') pinReleasedSelection();
        reset();
      };
      listen(doc, 'pointerdown', () => { pointerDown = true; });
      listen(doc, 'pointerup', finishPointer);
      listen(doc, 'pointercancel', finishPointer);
      listen(win, 'blur', finishPointer);
      listen(doc, 'keyup', () => { if (!pointerDown) { pinReleasedSelection(); reset(); } });
      listen(doc, 'selectionchange', onSelectionChange);
      globalCleanup = () => {
        removals.forEach(remove => remove());
        globalCleanup = null;
        pointerDown = false;
        previousRange = null;
      };
    }

    function register(layer) {
      if (destroyed || !layer || !doc) return null;
      if (layers.has(layer)) return layers.get(layer).end;
      const end = layer.querySelector?.('.endOfContent') || doc.createElement('div');
      end.className = 'endOfContent';
      layer.append(end);
      const mouseDown = event => {
        if (event.button === undefined || event.button === 0) layer.classList.add('selecting');
      };
      layer.addEventListener('mousedown', mouseDown);
      layers.set(layer, { end, mouseDown });
      enableGlobalListeners();
      return end;
    }

    function unregister(layer) {
      const record = layers.get(layer);
      if (!record) return;
      resetLayer(layer, record.end);
      layer.removeEventListener('mousedown', record.mouseDown);
      layers.delete(layer);
      previousRange = null;
      if (!layers.size) globalCleanup?.();
    }

    function clear() {
      for (const layer of [...layers.keys()]) unregister(layer);
    }

    function destroy() { clear(); destroyed = true; }
    return { register, unregister, reset, clear, destroy };
  }

  function normalizedRect(value) {
    const rect = value && typeof value === 'object' ? value : {};
    const left = Number(rect.left), top = Number(rect.top);
    const right = Number(rect.right), bottom = Number(rect.bottom);
    return [left, top, right, bottom].every(Number.isFinite) && right > left && bottom > top
      ? { left, top, right, bottom } : null;
  }

  function verticalOrder(left, right) {
    const leftRect = normalizedRect(left?.rect), rightRect = normalizedRect(right?.rect);
    if (!leftRect || !rightRect) return Number(left?.sourceIndex) - Number(right?.sourceIndex);
    const minimumHeight = Math.min(leftRect.bottom - leftRect.top, rightRect.bottom - rightRect.top);
    const overlap = Math.min(leftRect.bottom, rightRect.bottom) - Math.max(leftRect.top, rightRect.top);
    // Citation superscripts overlap their source line even though their top
    // and baseline differ. Sort these inline items by x, preserving the words.
    if (overlap < minimumHeight * 0.4) {
      return leftRect.top - rightRect.top;
    }
    return leftRect.left - rightRect.left ||
      Number(left?.sourceIndex) - Number(right?.sourceIndex);
  }

  function hasRowContinuationEvidence(left, right, pageWidth) {
    const leftRect = normalizedRect(left?.rect), rightRect = normalizedRect(right?.rect);
    if (!leftRect || !rightRect || rightRect.left <= leftRect.right) return '';
    const leftHeight = leftRect.bottom - leftRect.top;
    const rightHeight = rightRect.bottom - rightRect.top;
    const baselineTolerance = Math.max(2, Math.min(leftHeight, rightHeight) * 0.45);
    if (Math.abs(leftRect.bottom - rightRect.bottom) > baselineTolerance) return '';
    if (rightRect.left - leftRect.right > pageWidth * 0.62) return '';
    const leftText = String(left?.text || '').normalize('NFKC').trim();
    const rightText = String(right?.text || '').normalize('NFKC').trim();
    if (!leftText || !rightText) return '';
    const leftIsShortLabel =
      /^(?:[\[(]?[A-Za-z0-9]{1,4}[\]).:]?|[+−–—=<>≤≥±∑∫∆Δ].*)$/u.test(leftText);
    const formulaPair = /(?:^|\s)[A-Za-z]\s*=\s*$/u.test(leftText) ||
      /^[\d.]+\s*(?:±|%|[+−–—=<>≤≥])/u.test(rightText);
    const tableValue = /^[-+−]?\d+(?:\.\d+)?(?:\s*±\s*\d+(?:\.\d+)?)?%?$/u.test(rightText);
    const rightContinues = /^[\p{Ll}\d[(+−–—=<>≤≥±%]/u.test(rightText);
    const leftIsOpen = !/[.!?。！？;；:]$/u.test(leftText);
    if (leftIsShortLabel || formulaPair || tableValue) return 'strong';
    return leftIsOpen && rightContinues ? 'weak' : '';
  }

  // Narrow prose columns need continuously clear gutters. Derive the
  // column starts from repeated left edges, never from page quarters alone.
  function narrowColumnLayout(items, bounds, gutter) {
    if (items.length < 18) return null;
    const width = bounds.right - bounds.left, height = bounds.bottom - bounds.top;
    const lines = items.filter(({ rect: r, text }) => {
      const ratio = (r.right - r.left) / width;
      if (ratio < .115 || ratio > .235 || r.bottom - r.top > width * .03) return false;
      const value = String(text || '').trim();
      return (value.match(/\p{L}/gu) || []).length >= 15 &&
        (/\p{L}\s+\p{L}.*\p{L}\s+\p{L}/u.test(value) || /\p{Script=Han}{10}/u.test(value));
    }).sort((a, b) => a.rect.left - b.rect.left);
    if (lines.length < 18) return null;
    const groups = [];
    for (const line of lines) {
      const cluster = groups.at(-1);
      if (!cluster || line.rect.left - cluster[0].rect.left > gutter * .6) groups.push([line]);
      else cluster.push(line);
    }
    const bands = groups.filter(group => group.length >= 6);
    if (bands.length !== 4 && bands.length !== 3) return null;
    const three = bands.length === 3;
    const edges = bands.map(group => ({
      left: group[0].rect.left, right: Math.max(...group.map(s => s.rect.right)),
      top: Math.min(...group.map(s => s.rect.top)), bottom: Math.max(...group.map(s => s.rect.bottom))
    }));
    const top = Math.max(...edges.map(e => e.top)), bottom = Math.min(...edges.map(e => e.bottom));
    if (bottom - top < Math.max(gutter * 7, height * .16) ||
        edges[0].left > bounds.left + width * .15 || edges.at(-1).right < bounds.right - width * .15) return null;
    // Numeric grids and rows of labels do not provide multiple continuous
    // prose lines within each band. Count different baselines, not glyphs.
    for (const group of bands) {
      const rows = group.filter(s => s.rect.bottom > top && s.rect.top < bottom)
        .sort((a, b) => a.rect.top - b.rect.top);
      const baselines = new Set(rows.map(s => Math.round(s.rect.bottom / gutter)));
      if (baselines.size < 6 || !rows.some(s => /[.!?。！？][)\]”’]*$/u.test(s.text.trim())) ||
          rows.filter((s, i) => i && s.rect.top >= rows[i-1].rect.bottom - gutter * .25 &&
            s.rect.top - rows[i-1].rect.bottom <= gutter &&
            !/[.!?。！？]$/u.test(rows[i-1].text.trim())).length < 3) return null;
    }
    const cuts = [];
    for (let i = 1; i < edges.length; i++) {
      const prev = edges[i - 1], next = edges[i];
      const step = next.left - prev.left, gap = next.left - prev.right;
      if (step < width * (three ? .245 : .18) || step > width * (three ? .35 : .28) ||
          gap < gutter || gap > width * (three ? .125 : .105)) return null;
      const cut = (next.left + prev.right) / 2;
      if (items.some(({ rect: r }) => r.bottom > top && r.top < bottom &&
          r.left < cut + gutter / 2 && r.right > cut - gutter / 2)) return null;
      cuts.push(cut);
    }
    return { cuts, restartAt: null };
  }

  // Require three sustained, non-overlapping bands of prose. A single wide
  // row, a numeric table, or an author list cannot establish two gutters.
  function threeColumnLayout(items, bounds, gutter) {
    if (items.length < 12) return null;
    const width = bounds.right - bounds.left;
    const bands = [[], [], []];
    for (const { rect, text } of items) {
      const size = (rect.right - rect.left) / width;
      if (size < 0.215 || size > 0.30 || rect.bottom - rect.top > width * 0.035 ||
          String(text || '').replace(/[^\p{L}]/gu, '').length < 15) continue;
      const x = (rect.left - bounds.left) / width;
      const band = Math.round((x - 0.075) / 0.295);
      if (bands[band] && Math.abs(x - 0.075 - band * 0.295) < 0.07) bands[band].push(rect);
    }
    if (bands.some(rows => rows.length < 4)) return null;
    const edges = bands.map(rows => ({
      left: Math.min(...rows.map(r => r.left)), right: Math.max(...rows.map(r => r.right)),
      top: Math.min(...rows.map(r => r.top)), bottom: Math.max(...rows.map(r => r.bottom))
    }));
    const top = Math.max(...edges.map(e => e.top));
    const bottom = Math.min(...edges.map(e => e.bottom));
    if (bottom - top < gutter * 3) return null;
    const cuts = [];
    for (let i = 1; i < edges.length; i++) {
      // Citation numbers can occupy the apparent gap before a reference.
      const prefixes = items.filter(({ text, rect: r }) => r.left > edges[i - 1].right &&
        r.right <= edges[i].left + gutter * 0.4 && edges[i].left - r.right < gutter &&
        /^\d{1,4}[.)]$/u.test(text?.trim()));
      const left = prefixes.length >= 3 ? Math.min(...prefixes.map(p => p.rect.left)) : edges[i].left;
      const gap = left - edges[i - 1].right;
      if (gap < gutter || gap > width * 0.075) return null;
      cuts.push((left + edges[i - 1].right) / 2);
    }
    // A bibliography may restart in three columns below two-column prose.
    // Isolate it only at a clear horizontal break with wide text on both sides.
    const wide = items.filter(({rect: r}) => r.bottom <= top && r.right - r.left > width * 0.35);
    const middle = bounds.left + width / 2;
    let restartAt = null;
    if (wide.filter(({rect: r}) => r.right <= middle).length >= 3 &&
        wide.filter(({rect: r}) => r.left >= middle).length >= 3) {
      // A short citation may precede the first measurable long line by
      // several rows. Find the actual empty band after the wide prose.
      let edge = Math.max(...wide.map(item => item.rect.bottom));
      for (const {rect: r} of items.filter(item => item.rect.top <= top)
        .sort((a,b) => a.rect.top - b.rect.top)) {
        if (r.top - edge > gutter * 1.5) restartAt = (r.top + edge) / 2;
        edge = Math.max(edge, r.bottom);
      }
    }
    return { cuts, restartAt };
  }

  // PDF source order is not necessarily visual reading order. A confident
  // gutter lets the DOM place a complete left column before the right one,
  // which prevents a native drag in one column from selecting the other.
  // A wide figure legend alongside a narrow prose column has its gutter
  // outside the normal centre search. Require repeated aligned prose on
  // both sides of the gap, in the same vertical band as the figure label.
  function wideLegendLayout(items, bounds, gutter) {
    const width = bounds.right - bounds.left;
    const label = items.find(({rect:r,text}) => r.left < bounds.left+width*.15 &&
      /^fig(?:ure)?\.?\s+S?\d+[.:]/iu.test(text?.trim()));
    if (!label) return null;
    const rows = items.filter(({rect:r,text}) => r.top >= label.rect.top-gutter &&
      r.top < label.rect.top+gutter*36 && String(text).replace(/[^\p{L}]/gu,'').length >= 14);
    const wide = rows.filter(({rect:r}) => r.right-r.left>width*.5 && r.right<bounds.left+width*.75);
    if (wide.length<4) return null;
    const edge = Math.max(...wide.map(item=>item.rect.right));
    const narrow = rows.filter(({rect:r}) => r.left>=edge+gutter && r.right-r.left>=width*.18);
    if (narrow.length<4) return null;
    const start = Math.min(...narrow.map(item=>item.rect.left));
    if (start-edge > gutter*3 || wide.filter(({rect:r})=>edge-r.right<gutter).length<4 ||
        narrow.filter(({rect:r})=>r.left-start<gutter && wide.some(({rect:w}) =>
          Math.abs(w.top-r.top)<gutter)).length<3) return null;
    return { cuts:[(edge+start)/2] };
  }

  function orderPdfTextSegmentsByGeometry(segments = [], pageRect = {}, options = {}) {
    if (!options.furnitureSeparated) {
      const classified = classifyPdfPageFurnitureSegments(segments, pageRect, options);
      if (classified.some(item => item.furniture)) {
        // Keep every original item available to legacy raw-offset anchors, but
        // keep unrelated running margins and publication sidebars out of a
        // continuous body drag. Visual positions are unchanged by DOM order.
        const headers = classified.filter(item => item.kind === 'running-header').sort(verticalOrder);
        const body = classified.filter(item => !item.furniture);
        const margins = classified.filter(item => item.furniture && item.kind !== 'running-header').sort(verticalOrder);
        return [...headers, ...orderPdfTextSegmentsByGeometry(body, pageRect,
          { ...options, furnitureSeparated: true }), ...margins];
      }
    }
    const source = (Array.isArray(segments) ? segments : []).map((segment, sourceIndex) => ({
      ...segment, sourceIndex, rect: normalizedRect(segment?.rect)
    }));
    const bounds = normalizedRect(pageRect);
    const measurable = source.filter(item => item.rect);
    if (!bounds || measurable.length < 4) return Array.isArray(segments) ? segments : [];
    const width = bounds.right - bounds.left;
    const heights = measurable.map(item => item.rect.bottom - item.rect.top).sort((a,b) => a-b);
    const gutter = Math.max(3, heights[Math.floor(heights.length / 2)] * 0.85);
    const layout = options.columnCuts ? null :
      threeColumnLayout(measurable, bounds, gutter) || narrowColumnLayout(measurable, bounds, gutter) ||
      wideLegendLayout(measurable, bounds, gutter);
    if (layout?.restartAt != null) {
      const upper = source.filter(item => item.rect && item.rect.top < layout.restartAt);
      const lower = source.filter(item => !item.rect || item.rect.top >= layout.restartAt);
      return [
        ...orderPdfTextSegmentsByGeometry(upper, bounds, { furnitureSeparated: true, columnCuts: [] }),
        ...orderPdfTextSegmentsByGeometry(lower, bounds, { furnitureSeparated: true, columnCuts: layout.cuts })
      ].map(({ sourceIndex: _sourceIndex, ...item }) => item);
    }
    const cuts = options.columnCuts || layout?.cuts;
    if (layout) {
      // A centred rubric above a new multi-column title ends *all* columns
      // of the previous article. The running head also precedes all columns.
      const middle = bounds.left + width / 2;
      const starts = measurable.filter(({ rect: r, text }) =>
        Math.abs(r.left - middle) < width * 0.12 && r.right < middle + width * 0.12 &&
        r.bottom - r.top >= gutter && /^[A-Z ]+$/u.test(text?.trim()));
      const separators = [];
      for (const {rect: r} of starts) {
        if (separators.some(row => row.includes(r))) continue;
        const row = measurable.filter(item => Math.abs(item.rect.top - r.top) < gutter * 0.5)
          .sort(verticalOrder);
        if (!/^(?:RESEARCHARTICLES?|REPORTS|REVIEWS?)$/u.test(row.map(item => item.text).join('').replace(/\s/gu, '')) ||
            Math.abs((row[0].rect.left + row.at(-1).rect.right) / 2 - middle) > width * 0.035) continue;
        if (r.top - bounds.top < (bounds.bottom - bounds.top) * 0.08 ||
            measurable.some(({rect: a}) => a.top > r.bottom && a.top < r.bottom + 3 * gutter &&
              a.bottom - a.top > gutter * 1.8 && a.right - a.left > width * 0.32)) {
          separators.push(row.map(item => item.rect));
        }
      }
      if (separators.length) {
        let remaining = source;
        const ordered = [];
        const sortBand = block => orderPdfTextSegmentsByGeometry(block, bounds,
          { furnitureSeparated: true, columnCuts: cuts });
        for (const row of separators.sort((a,b) => a[0].top - b[0].top)) {
          const above = remaining.filter(item => item.rect && item.rect.bottom <= row[0].top);
          ordered.push(...sortBand(above), ...remaining.filter(item => row.includes(item.rect)).sort(verticalOrder));
          remaining = remaining.filter(item => !item.rect || item.rect.bottom > row[0].top && !row.includes(item.rect));
        }
        return [...ordered, ...sortBand(remaining)].map(({sourceIndex: _sourceIndex, ...item}) => item);
      }
    }
    const candidates = [];
    for (let ratio = 0.4; ratio <= 0.6; ratio += 0.02) candidates.push(bounds.left + width * ratio);
    // Some journals run publication metadata down a narrow left column.
    // A centre-only gutter search interleaves its lines with the abstract.
    // Require several different labels and an adjacent broad prose column.
    const metadataLabels = new Set(measurable.filter(item =>
      item.rect.right < bounds.left + width * 0.32 && item.rect.left < bounds.left + width * 0.15 &&
      /^(?:open access|edited by|reviewed by|authorship note|citation|editor|received|submitted|accepted|published|copyright|funding|competing interests|conflict of interest):?$/iu.test(item.text?.trim()))
      .map(item => item.text.trim().toLowerCase()));
    if (metadataLabels.size >= 2) {
      const prose = measurable.filter(item => item.rect.left > bounds.left + width * 0.21 &&
        item.rect.left < bounds.left + width * 0.39 && item.rect.right - item.rect.left > width * 0.45);
      if (prose.length >= 4) {
        const start = Math.min(...prose.map(item => item.rect.left));
        const side = measurable.filter(item => item.rect.right <= start - gutter);
        if (side.length >= 6) candidates.push((Math.max(...side.map(item => item.rect.right)) + start) / 2);
      }
    }
    // Journals can have a narrow, off-centre gutter. A fixed 2% scan can miss
    // it entirely and choose a split through the middle of the left column.
    // Small author/citation fragments in a full-width region can fill a real
    // gutter's edge list. Also derive candidates from substantive text boxes.
    for (const geometryItems of [measurable,
      measurable.filter(item => item.rect.right - item.rect.left >= width * 0.2)]) {
      const edges = [...new Set(geometryItems.flatMap(item => [item.rect.left, item.rect.right]))]
        .filter(edge => edge >= bounds.left + width * 0.4 && edge <= bounds.left + width * 0.6)
        .sort((a,b) => a-b);
      for (let index = 1; index < edges.length; index += 1) {
        if (edges[index] - edges[index-1] >= gutter) candidates.push((edges[index]+edges[index-1])/2);
      }
    }
    // A mixed-layout first page can put broad abstract/author fragments above
    // narrow body columns. Their unrelated x edges fill the true gutter in the
    // whole-page edge list, while the fixed scan steps over it. Also use gaps
    // between substantive boxes sharing a visual row. They only nominate a
    // split: the existing overlap, spanning and row-continuation checks still
    // decide whether it is a column gutter rather than a formula/table gap.
    const substantive = measurable.filter(item =>
      item.rect.right - item.rect.left >= width * 0.2).sort((a, b) => a.rect.top - b.rect.top);
    const localSplits = new Set();
    for (let first = 0; first < substantive.length; first += 1) {
      const a = substantive[first].rect;
      for (let next = first + 1; next < substantive.length; next += 1) {
        const b = substantive[next].rect;
        if (b.top >= a.bottom) break;
        const overlap = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
        if (overlap < Math.min(a.bottom - a.top, b.bottom - b.top) * 0.4) continue;
        const leftBox = a.left < b.left ? a : b, rightBox = leftBox === a ? b : a;
        const gap = rightBox.left - leftBox.right;
        const split = (leftBox.right + rightBox.left) / 2;
        if (gap < gutter || gap > width * 0.2 ||
            split < bounds.left + width * 0.4 || split > bounds.left + width * 0.6) continue;
        localSplits.add(Math.round(split * 100) / 100);
      }
    }
    candidates.push(...localSplits);
    let best = null;
    // Split a four-column page at the centre first. Each half then has
    // one independent cut for the existing recursive column pass.
    const splits = cuts?.length === 3 ? [cuts[1]] : cuts?.length ? cuts : candidates;
    for (const split of splits) {
      const left = measurable.filter(item => item.rect.right <= split - gutter / 2);
      const right = measurable.filter(item => item.rect.left >= split + gutter / 2);
      const sided = new Set([...left, ...right]);
      const spanning = measurable.filter(item => !sided.has(item));
      if (left.length < 2 || right.length < 2) continue;
      const leftTop = Math.min(...left.map(item => item.rect.top));
      const leftBottom = Math.max(...left.map(item => item.rect.bottom));
      const rightTop = Math.min(...right.map(item => item.rect.top));
      const rightBottom = Math.max(...right.map(item => item.rect.bottom));
      const overlap = Math.max(0, Math.min(leftBottom, rightBottom) - Math.max(leftTop, rightTop));
      const shorterHeight = Math.max(1,
        Math.min(leftBottom - leftTop, rightBottom - rightTop));
      if (!cuts?.length && overlap / shorterHeight < 0.35) continue;
      // Apply the spanning veto locally when a long full-width top/bottom
      // otherwise masks columns in their overlapping vertical region.
      if (!cuts?.length && spanning.length / measurable.length > 0.45) {
        const overlapsColumns = item => item.rect.bottom > Math.max(leftTop, rightTop) &&
          item.rect.top < Math.min(leftBottom, rightBottom);
        const local = measurable.filter(overlapsColumns);
        if (left.filter(overlapsColumns).length < 2 || right.filter(overlapsColumns).length < 2 ||
            spanning.filter(overlapsColumns).length / local.length > 0.45) continue;
      }
      // Counting glyph fragments gives a false gutter inside a broad body
      // column more votes than its complete lines. Use their horizontal mass.
      const weight = values => values.reduce((sum, item) => sum +
        Math.min(item.rect.right - item.rect.left, width * 0.4) / width, 0);
      // Prefer the uninterrupted gutter. A two-column illustration or title
      // should only divide the columns it actually covers.
      const score = cuts?.length ? -weight(spanning) :
        Math.min(weight(left), weight(right)) * 5 - weight(spanning) * 2;
      if (!best || score > best.score) best = { split, left, right, spanning, score };
    }
    if (!best) return Array.isArray(segments) ? segments : [];

    const pairedRight = new Set();
    let rowContinuations = 0;
    let strongRowContinuations = 0;
    for (const leftItem of best.left) {
      const candidate = best.right.filter(rightItem => !pairedRight.has(rightItem))
        .sort((first, second) =>
          Math.abs(first.rect.bottom - leftItem.rect.bottom) -
          Math.abs(second.rect.bottom - leftItem.rect.bottom))[0];
      const continuationKind = candidate &&
        hasRowContinuationEvidence(leftItem, candidate, width);
      if (continuationKind) {
        pairedRight.add(candidate);
        rowContinuations += 1;
        strongRowContinuations += Number(continuationKind === 'strong');
      }
    }
    const pairedRows = Math.max(1, Math.min(best.left.length, best.right.length));
    const continuationRatio = rowContinuations / pairedRows;
    const strongContinuationRatio = strongRowContinuations / pairedRows;
    if (!cuts?.length && ((strongRowContinuations >= 2 && strongContinuationRatio >= 0.6) ||
        (pairedRows <= 6 && rowContinuations >= 2 && continuationRatio >= 0.6))) {
      return Array.isArray(segments) ? segments : [];
    }

    const left = new Set(best.left), right = new Set(best.right);
    // An indented bibliography can place a whole series of right-column
    // numbers just left of the winning split. Bind them to the adjacent
    // full-width citation lines before emitting the two columns.
    const prefixes = best.left.filter(item => item.rect.left > bounds.left + width * 0.47 &&
      /^\d{1,4}[.)]$/u.test(item.text?.trim()) && best.right.some(other => {
        const height = item.rect.bottom - item.rect.top;
        return Math.abs(other.rect.top - item.rect.top) <= height * 0.3 &&
          other.rect.left >= item.rect.right && other.rect.left - item.rect.right <= height * 2.5 &&
          other.rect.right - other.rect.left >= width * 0.18;
      }));
    if (prefixes.length >= 3) {
      for (const item of prefixes) { left.delete(item); right.add(item); }
      best.right.push(...prefixes);
    }
    // Inline font changes split a full-width caption into several PDF items.
    // Keep neighbours touching a spanning item on that same visual row; they
    // are not independent column fragments (e.g. the bold "Figure 2." label).
    const spanningItems = measurable.filter(item => !left.has(item) && !right.has(item));
    const connectedInline = (first, second) => {
      const a = first.rect, b = second.rect;
      const height = Math.min(a.bottom - a.top, b.bottom - b.top);
      const lineHeight = Math.max(a.bottom - a.top, b.bottom - b.top);
      if (Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) < height * 0.4) return false;
      const gap = Math.max(a.left, b.left) - Math.min(a.right, b.right);
      // A combining accent printed as a separate fragment can extend back
      // over its base letter. Keep its trailing superscript in the same run.
      const accent = /^\p{M}/u.test(a.left < b.left ? second.text : first.text);
      return gap >= (accent ? -height * 0.65 : -1) && gap <= Math.max(3, Math.min(lineHeight * 0.8, 12));
    };
    for (let index = 0; index < spanningItems.length; index += 1) {
      for (const candidate of [...left, ...right]) {
        if (!connectedInline(spanningItems[index], candidate)) continue;
        left.delete(candidate);
        right.delete(candidate);
        spanningItems.push(candidate);
      }
    }
    // An isolated left-aligned label can sit one line above a wide legend.
    // Bind it before flushing either column. A legend confined to one column
    // must not interrupt the body running alongside it in the other column.
    for (const label of best.left) {
      if (!left.has(label) || !/^(?:fig(?:ure)?\.?|table)\s+S?\d+[a-z]?[.:]?$/iu.test(label.text?.trim())) continue;
      const a = label.rect, h = a.bottom - a.top;
      const first = spanningItems.find(({ rect: b }) =>
        Math.abs(b.left - a.left) < h && b.top >= a.bottom - h * 0.3 && b.top < a.bottom + h &&
        b.bottom - b.top <= h * 1.3);
      const wide = first && spanningItems.some(({ rect: b }) => b.right > best.split + gutter &&
          Math.abs(b.top - first.rect.top) < h * 0.4);
      // A legend can wrap down a narrow strip and continue across the bottom
      // of a figure. Both adjacent columns must end together above the label.
      const stopsBefore = items => items.some(({rect: b}) =>
        b.bottom < a.top && b.bottom > a.top - 3 * h && b.right - b.left > width * 0.20);
      const wrapped = cuts?.length && stopsBefore(best.left) && stopsBefore(best.right) &&
        !best.right.some(({rect: b}) => b.top >= a.top - h * 0.3) &&
        spanningItems.some(({rect: b}) => b.top > a.bottom + h * 3 && Math.abs(b.left - a.left) < h &&
          b.right > best.split + gutter && Math.abs(b.bottom - b.top - h) < h * 0.2);
      if (wide || wrapped) left.delete(label);
    }
    best.left = best.left.filter(item => left.has(item));
    best.right = best.right.filter(item => right.has(item));
    // Some journals restart both columns part-way down the page for a
    // smaller bibliography. The title occupies just the left column. Check
    // for an aligned gap and smaller citation rows on *both* sides before
    // treating it as a full-width break.
    const referenceTitle = best.left.find(item => /^(?:references|bibliography|参考文献)$/iu.test(item.text?.trim()));
    if (referenceTitle) {
      const { top, bottom } = referenceTitle.rect;
      const h = bottom - top;
      const restart = column => {
        const rows = column.filter(item => item !== referenceTitle && item.rect.right - item.rect.left > width * 0.2);
        const below = rows.filter(item => item.rect.top >= top - h * 0.3);
        return rows.some(item => item.rect.bottom < top - h) &&
          !column.some(item => item !== referenceTitle && item.rect.bottom > top - h && item.rect.top < top - h * 0.3) &&
          below.length >= 4 && below.some(item => item.rect.top < bottom + h * 2) &&
          below.filter(item => item.rect.bottom - item.rect.top < h * 0.8).length >= below.length * 0.8;
      };
      if (h > 0 && restart(best.left) && restart(best.right)) {
        left.delete(referenceTitle);
        best.left = best.left.filter(item => item !== referenceTitle);
      }
    }
    const spanning = source.filter(item => item.rect && !left.has(item) && !right.has(item))
      .sort(verticalOrder);
    const columns = source.filter(item => left.has(item) || right.has(item));
    const ordered = [];
    const emitted = new Set();
    const emitColumnsBefore = boundary => {
      for (const column of [best.left, best.right]) {
        const block = column.filter(item => !emitted.has(item) &&
          (boundary === Infinity || (item.rect.top + item.rect.bottom) / 2 < boundary))
          .sort(verticalOrder);
        block.forEach(item => emitted.add(item));
        const inner = cuts?.find(cut => column === best.left ? cut < best.split : cut > best.split);
        if (inner && block.length >= 4) {
          ordered.push(...orderPdfTextSegmentsByGeometry(block, bounds,
            { furnitureSeparated: true, columnCuts: [inner] }));
        } else ordered.push(...block);
      }
    };
    for (const item of spanning) {
      emitColumnsBefore(item === referenceTitle ? item.rect.top - 0.3 * (item.rect.bottom - item.rect.top)
        : (item.rect.top + item.rect.bottom) / 2);
      emitted.add(item);
      ordered.push(item);
    }
    emitColumnsBefore(Infinity);
    source.filter(item => !item.rect).forEach(item => ordered.push(item));
    if (ordered.length !== source.length || columns.some(item => !emitted.has(item))) {
      return Array.isArray(segments) ? segments : [];
    }
    return ordered.map(({ sourceIndex: _sourceIndex, ...item }) => item);
  }

  function reorderPdfTextLayerForReadingOrder(textLayer) {
    if (!textLayer?.children || typeof textLayer.appendChild !== 'function' ||
        typeof textLayer.getBoundingClientRect !== 'function') return false;
    const children = Array.from(textLayer.children).filter(child =>
      child?.classList?.contains?.('endOfContent') !== true &&
      typeof child?.getBoundingClientRect === 'function' && String(child.textContent || '').trim());
    const segments = children.map(node => ({
      node, text: node.textContent, rect: node.getBoundingClientRect()
    }));
    const ordered = orderPdfTextSegmentsByGeometry(segments, textLayer.getBoundingClientRect());
    if (ordered.length !== children.length || ordered.every((item, index) => item.node === children[index])) {
      return false;
    }
    ordered.forEach(item => textLayer.appendChild(item.node));
    return true;
  }

  function mergePdfSelectionRects(rects = []) {
    const source = rects.map(rect => ({rect:normalizedRect(rect),lineId:rect.lineId})).filter(item=>item.rect)
      .sort(verticalOrder);
    const result=[];
    let previousLineId;
    for (const {rect,lineId} of source) {
      const previous=result.at(-1);
      const height=previous && Math.min(previous.bottom-previous.top,rect.bottom-rect.top);
      const overlap=previous && Math.min(previous.bottom,rect.bottom)-Math.max(previous.top,rect.top);
      const knownLines=lineId !== undefined && previousLineId !== undefined;
      const sameLine=knownLines && lineId === previousLineId;
      // Explicit PDF.js line breaks let us bridge justified spaces without
      // guessing across a narrower gutter between independent column lines.
      const maxGap=Math.max(2,height*(sameLine ? 1.5 : 0.45));
      if (previous && (!knownLines || sameLine) && overlap >= height*0.4 && rect.left-previous.right <= maxGap &&
          rect.left >= previous.left-1) {
        previous.right=Math.max(previous.right,rect.right);
        previous.top=Math.min(previous.top,rect.top);
        previous.bottom=Math.max(previous.bottom,rect.bottom);
      } else result.push({...rect});
      previousLineId=lineId;
    }
    return result;
  }

  function pdfTextLeafEntries(textLayer, includeFurniture = false) {
    if (!textLayer?.querySelectorAll) return [];
    const children = Array.from(textLayer.querySelectorAll('span, br'));
    const explicitLines = children.some(node => node.tagName === 'BR');
    const entries = [];
    let lineId = 0;
    for (const node of children) {
      if (node.tagName === 'BR') { lineId += 1; continue; }
      if (node.childElementCount || (!includeFurniture && node.dataset?.pdfPageFurniture) ||
          !String(node.textContent || '').trim()) continue;
      entries.push({ node, lineId: explicitLines ? lineId : undefined });
    }
    return entries;
  }

  function pdfPaintLine(node, lineId) {
    const visual = pdfVisualLineIndex(node);
    return visual === undefined ? lineId : 'visual-' + visual;
  }

  function repairPdfSelectionLineEnd(selection, textLayer, point, anchorPoint = null) {
    if (!selection || selection.isCollapsed || selection.rangeCount !== 1 ||
        typeof selection.setBaseAndExtent !== 'function' ||
        !textLayer?.contains?.(selection.anchorNode) || !textLayer.contains(selection.focusNode)) return false;
    const rotation = Number(textLayer.dataset?.mainRotation || 0);
    if (!Number.isFinite(rotation) || rotation % 360 !== 0) return false;
    const hasForwardHorizontalText = node => {
      const style = textLayer.ownerDocument?.defaultView?.getComputedStyle?.(node);
      if (!style || style.direction === 'rtl') return false;
      if (!style.transform || style.transform === 'none') return true;
      const matrix = String(style.transform).match(/^matrix\(([^)]+)\)$/);
      const values = matrix?.[1].split(',').map(Number);
      return values?.length === 6 && values.every(Number.isFinite) &&
        values[0] > 0 && values[3] > 0 && Math.abs(values[1]) <= 0.0001 && Math.abs(values[2]) <= 0.0001;
    };
    if (!hasForwardHorizontalText(textLayer)) return false;
    const isGhost = node => node === textLayer || node?.tagName === 'BR' ||
      (node?.nodeType === 1 && node.className === 'endOfContent' && !node.childNodes?.length &&
        node.closest?.('.textLayer') === textLayer);
    if (!isGhost(selection.focusNode) && !isGhost(selection.anchorNode)) return false;
    const entries = pdfTextLeafEntries(textLayer).map(entry => ({ ...entry,
      rect: normalizedRect(entry.node.getBoundingClientRect()) })).filter(entry => entry.rect);
    const ends = new Map();
    for (const entry of entries) if (entry.lineId !== undefined) ends.set(entry.lineId, entry);
    const rows = new Map();
    for (const { lineId, rect } of entries) {
      if (lineId === undefined) continue;
      const row = rows.get(lineId);
      rows.set(lineId, row ? { lineId, left: Math.min(row.left, rect.left), right: Math.max(row.right, rect.right),
        top: Math.min(row.top, rect.top), bottom: Math.max(row.bottom, rect.bottom) } : { lineId, ...rect });
    }
    const insideProvenColumn = (entry, location, oppositeNode, oppositePoint, limit) => {
      const target = rows.get(entry.lineId), height = target.bottom - target.top;
      // A short final row can end well before its column's justified edge. Only
      // borrow that edge from two adjacent aligned rows that agree with each
      // other; a heading, another column or a lone wider row is not evidence.
      const aligned = [...rows.values()].filter(row => Math.abs(row.left - target.left) <= limit);
      const nearby = aligned.filter(row => row.lineId !== target.lineId &&
        Math.abs(row.top - target.top) <= height * 4 && row.right > target.right + limit);
      const cluster = nearby.filter(row => nearby.some(other => other !== row &&
        Math.abs(other.right - row.right) <= limit));
      if (cluster.length < 2) return false;
      const columnRight = Math.min(...cluster.map(row => row.right)) + limit;
      if (location.x > columnRight) return false;
      const source = entries.find(({ node }) => node === oppositeNode || node.contains?.(oppositeNode) || node === oppositeNode?.parentElement);
      const anchor = source ? rows.get(source.lineId) : aligned.find(row =>
        Number.isFinite(oppositePoint?.x) && Number.isFinite(oppositePoint?.y) &&
        oppositePoint.x >= row.left && oppositePoint.x <= columnRight &&
        oppositePoint.y >= row.top && oppositePoint.y <= row.bottom);
      if (!anchor || Math.abs(anchor.left - target.left) > limit ||
          Math.abs(anchor.right - (columnRight - limit)) > limit) return false;
      const chain = aligned.filter(row => row.top >= Math.min(anchor.top, target.top) &&
        row.top <= Math.max(anchor.top, target.top)).sort((a, b) => a.top - b.top);
      for (let index = 1; index < chain.length; index++) {
        const previous = chain[index - 1], current = chain[index];
        const lineHeight = Math.min(previous.bottom - previous.top, current.bottom - current.top);
        if (current.top - previous.bottom > Math.max(5, lineHeight * 0.85) || current.right > columnRight) return false;
      }
      return true;
    };
    const atLineEnd = (location, oppositeNode, oppositePoint) => {
      if (!Number.isFinite(location?.x) || !Number.isFinite(location?.y)) return null;
      const { x, y } = location;
      // Do not replace a hit on actual text, including text in another column.
      if (entries.some(({ rect: r }) => x >= r.left && x <= r.right && y >= r.top && y <= r.bottom)) return null;
      const candidates = [];
      for (const entry of ends.values()) {
        const { node, rect: r } = entry;
        if (y < r.top || y > r.bottom || node.lastChild?.nodeType !== 3) continue;
        if (!hasForwardHorizontalText(node)) continue;
        const limit = Math.min(8, (r.bottom - r.top) / 2);
        const gap = x - r.right;
        if (gap <= 0 || (gap > limit && !insideProvenColumn(entry, location, oppositeNode, oppositePoint, limit))) continue;
        // A narrow column gutter is ambiguous; keep the browser's own endpoint.
        if (entries.some(other => other.lineId !== entry.lineId &&
            other.rect.left > r.right && other.rect.left - r.right <= limit * 2 &&
            y >= other.rect.top && y <= other.rect.bottom)) continue;
        candidates.push(node.lastChild);
      }
      return candidates.length === 1 ? candidates[0] : null;
    };
    const anchor = isGhost(selection.anchorNode) ? atLineEnd(anchorPoint, selection.focusNode, point) : null;
    const focus = isGhost(selection.focusNode) ? atLineEnd(point, selection.anchorNode, anchorPoint) : null;
    if (!anchor && !focus) return false;
    selection.setBaseAndExtent(anchor || selection.anchorNode,
      anchor ? anchor.textContent.length : selection.anchorOffset,
      focus || selection.focusNode, focus ? focus.textContent.length : selection.focusOffset);
    return true;
  }

  // Read the selected portion of each original leaf, not a marked-content
  // ancestor's bounding box. Ancestors can span columns or contain unselected
  // leaves. The source Range and its UTF-16 endpoints are never changed.
  function readPdfRangeRects(range, textLayer, includeFurniture = false) {
    const ownerDocument = textLayer?.ownerDocument;
    if (!ownerDocument?.createRange || typeof range?.intersectsNode !== 'function') return null;
    const entries = pdfTextLeafEntries(textLayer, includeFurniture);
    if (!entries.length) return null;
    const rects = [];
    try {
      for (const { node, lineId } of entries) {
        if (!range.intersectsNode(node)) continue;
        const leaf = ownerDocument.createRange();
        leaf.selectNodeContents(node);
        if (leaf.compareBoundaryPoints(0, range) < 0) {
          leaf.setStart(range.startContainer, range.startOffset);
        }
        if (leaf.compareBoundaryPoints(2, range) > 0) {
          leaf.setEnd(range.endContainer, range.endOffset);
        }
        for (const rect of leaf.getClientRects()) {
          const normalized = normalizedRect(rect);
          if (normalized) rects.push({ ...normalized, lineId: pdfPaintLine(node, lineId) });
        }
      }
    } catch (_) { return []; } // A virtualized layer lost its original owner.
    return mergePdfSelectionRects(rects);
  }

  // Legacy anchors retain every stored quad. Match their display rectangles to
  // current PDF.js rows before bridging justified spaces; never infer a shared
  // row across the gutter merely because two quads have the same baseline.
  function mergePdfRectsWithTextLayer(rects, textLayer, origin = {}) {
    const entries = pdfTextLeafEntries(textLayer).flatMap(({ node, lineId }) => {
      const bounds = normalizedRect(node.getBoundingClientRect?.());
      const sourceLine = pdfPaintLine(node, lineId);
      return bounds && sourceLine !== undefined ? [{ lineId:sourceLine, rect: {
        left: bounds.left - (Number(origin.left) || 0), right: bounds.right - (Number(origin.left) || 0),
        top: bounds.top - (Number(origin.top) || 0), bottom: bounds.bottom - (Number(origin.top) || 0)
      } }] : [];
    });
    return mergePdfSelectionRects(rects.map((rect, index) => {
      const matches = entries.filter(item => {
        const a = item.rect;
        const height = Math.min(a.bottom - a.top, rect.bottom - rect.top);
        return Math.min(a.right, rect.right) - Math.max(a.left, rect.left) > 0.01 &&
          Math.min(a.bottom, rect.bottom) - Math.max(a.top, rect.top) >= height * 0.4;
      });
      const ids = new Set(matches.map(item => item.lineId));
      return { ...rect, lineId: ids.size === 1 ? matches[0].lineId : `unresolved-quad-${index}` };
    }));
  }

  function classifyPdfPageFurnitureSegments(segments = [], pageRect = {}, options = {}) {
    const bounds = normalizedRect(pageRect);
    const source = (Array.isArray(segments) ? segments : []).map((segment, index) => ({
      ...segment, sourceIndex: index, rect: normalizedRect(segment?.rect),
      furniture: false, kind: ''
    }));
    if (!bounds) return source;
    const measurable = source.filter(item => item.rect && String(item.text || '').trim());
    if (measurable.length < 2) return source;
    const pageHeight = bounds.bottom - bounds.top;
    const pageWidth = bounds.right - bounds.left;
    const heights = measurable.map(item => item.rect.bottom - item.rect.top)
      .sort((left, right) => left - right);
    const medianHeight = heights[Math.floor(heights.length / 2)] || 0;
    if (!(pageHeight > 0) || !(pageWidth > 0) || !(medianHeight > 0)) return source;

    const rows = [];
    for (const item of [...measurable].sort(verticalOrder)) {
      const center = (item.rect.top + item.rect.bottom) / 2;
      const row = rows.find(candidate => Math.abs(candidate.center - center) <=
        Math.max(2, Math.min(candidate.height, item.rect.bottom - item.rect.top) * 0.55));
      if (row) {
        row.items.push(item);
        row.top = Math.min(row.top, item.rect.top);
        row.bottom = Math.max(row.bottom, item.rect.bottom);
        row.left = Math.min(row.left, item.rect.left);
        row.right = Math.max(row.right, item.rect.right);
        row.center = (row.top + row.bottom) / 2;
        row.height = row.bottom - row.top;
      } else {
        rows.push({ items: [item], top: item.rect.top, bottom: item.rect.bottom,
          left: item.rect.left, right: item.rect.right, center,
          height: item.rect.bottom - item.rect.top });
      }
    }
    rows.sort((left, right) => left.top - right.top || left.left - right.left);
    const minimumGap = Math.max(8, medianHeight * 1.2);
    const headerPattern = /(?:\bresearch\s+article\b|\boriginal\s+article\b|\bbrief\s+communication\b|\bneuroscience\b|\beLife\b|^articles?$)/iu;
    const footerPattern = /(?:\bdoi\s*:|\b\d+\s+(?:of|\/)\s+\d+\b|\bet\s+al\.\s+\S*\d{4}|www\.[\w.-]+\s+Vol\.?\s*\d+)/iu;
    const pageNumber = Math.max(1, Math.floor(Number(options.pageNumber) || 1));

    // A rotated page can put its original footer along a vertical edge. Keep
    // this exception tied to a complete publication footer and its geometry;
    // ordinary tall scientific labels at the edge remain selectable.
    for (const item of measurable) {
      const width = item.rect.right - item.rect.left;
      const height = item.rect.bottom - item.rect.top;
      const pageLabel=String(item.text || '').trim().match(/^Page\s+(\d+)$/u);
      if(pageLabel && Number(pageLabel[1])===pageNumber && height<=12 &&
          item.rect.bottom<=bounds.top+pageHeight*.08 && item.rect.left>=bounds.left+pageWidth*.75){
        item.furniture=true;item.kind='page-number';
      }
      if (width < height * 0.2 &&
          (item.rect.right <= bounds.left + pageWidth * 0.08 ||
            item.rect.left >= bounds.left + pageWidth * 0.92) &&
          (/^www\.[\w.-]+\s+Vol\.?\s*\d+/iu.test(String(item.text || '').trim()) ||
            /\bdownloaded\s+from\s+https?:\/\//iu.test(String(item.text || '')) &&
            /\b(?:terms\s+and\s+conditions|creative\s+commons|licen[cs]e)\b/iu.test(String(item.text || '')))) {
        item.furniture = true;
        item.kind = 'running-footer';
      }
    }

    rows.forEach((row, rowIndex) => {
      const text = row.items.slice().sort((left, right) => left.rect.left - right.rect.left)
        .map(item => String(item.text || '').normalize('NFKC').trim())
        .filter(Boolean).join(' ');
      const previous = rows[rowIndex - 1];
      const next = rows[rowIndex + 1];
      const topRatio = (row.bottom - bounds.top) / pageHeight;
      const bottomRatio = (row.top - bounds.top) / pageHeight;
      const separatedAbove = !previous || row.top - previous.bottom >= minimumGap;
      const separatedBelow = !next || next.top - row.bottom >= minimumGap;
      const scientificRow = /^(?:fig(?:ure)?|table)\s*\S*\d|\bcontinued\b|\b[pP]\s*[<>=]|\([a-z]\)/u.test(text);
      // Short author name and DOI are often at opposite ends of the running
      // head. Sorting the DOI as column two would insert it mid-sentence.
      const pairedHeader = topRatio <= 0.065 && row.left < bounds.left + pageWidth * 0.2 &&
        row.right > bounds.left + pageWidth * 0.8 && row.items.length >= 2 &&
        (/\s10\.\d{4,9}\/\S+$/iu.test(text) || /^(?:researcharticle|originalarticle)|(?:researcharticle|originalarticle)$/iu
          .test(text.replace(/\s+/gu, '')));
      const spacedRubric = topRatio <= 0.08 && row.items.length > 1 && rowIndex === 0 &&
        Math.abs(row.left + row.right - bounds.left - bounds.right) < pageWidth * 0.06 &&
        /^(?:RESEARCHARTICLES?|REPORTS|REVIEWS?)$/u.test(text.replace(/\s/gu, '')) &&
        next && next.top - row.bottom >= medianHeight * 0.7;
      const header = spacedRubric || (topRatio <= 0.14 && separatedBelow && text.length <= 180 &&
        !scientificRow && (pairedHeader || headerPattern.test(text) ||
          /(?:https?:\/\/(?:dx\.)?doi\.org\/|\bwww\.[\w.-]+\.(?:com|org|net)\b)/iu.test(text)));
      const edgePageNumber = /^\d{1,5}$/u.test(text) && separatedAbove &&
        (row.right < bounds.left + pageWidth * 0.25 || row.left > bounds.left + pageWidth * 0.75);
      const doiFolio = bottomRatio >= 0.93 && /https?:\/\/(?:dx\.)?doi\.org\//iu.test(text) &&
        row.items.some(item => (item.rect.left > bounds.left + pageWidth * 0.8 || item.rect.right < bounds.left + pageWidth * 0.2) &&
          /^\d(?:\s?\d){0,4}(?:\s*\/\s*\d{1,5})?$/u.test(String(item.text || '').trim()));
      const footer = bottomRatio >= 0.86 && separatedAbove && text.length <= 220 &&
        (footerPattern.test(text) || edgePageNumber || doiFolio ||
          bottomRatio >= 0.94 && separatedAbove && !scientificRow &&
          (/\b(?:volume|vol\.?|issue)\s+\d+/iu.test(text) ||
            /\b\d{1,4}\s*[,;]\s*\d+\s*[-–]\s*\d+.*\b(?:19|20)\d{2}\b/u.test(text)));
      if (!header && !footer) return;
      for (const item of row.items) {
        item.furniture = true;
        item.kind = header ? 'running-header' : 'running-footer';
      }
    });
    // First-page publication details can form a narrow side island beside a
    // full-width abstract. A strong metadata seed, an outer-margin position
    // and a wider adjacent body flow are all required; narrow scientific
    // columns or numbers alone are never enough to hide selectable text.
    const metadataSeed = /(?:^published\s+online\b|^https?:\/\/doi\.org\/|\b\d{4}\s*;\s*\d+\s*:)/iu;
    const sideCandidates = measurable.filter(item => !item.furniture &&
      item.rect.right - item.rect.left <= pageWidth * 0.22 &&
      (item.rect.left >= bounds.left + pageWidth * 0.74 || item.rect.right <= bounds.left + pageWidth * 0.26));
    for (const seed of sideCandidates.filter(item => metadataSeed.test(String(item.text || '').trim()))) {
      const tolerance = Math.max(3, medianHeight * 0.6);
      const island = sideCandidates.filter(item => Math.abs(item.rect.left - seed.rect.left) <= tolerance &&
        Math.abs((item.rect.top + item.rect.bottom - seed.rect.top - seed.rect.bottom) / 2) <= medianHeight * 14);
      if (island.length < 2) continue;
      const top = Math.min(...island.map(item => item.rect.top));
      const bottom = Math.max(...island.map(item => item.rect.bottom));
      const hasBody = measurable.some(item => !island.includes(item) && !item.furniture &&
        item.rect.right - item.rect.left >= pageWidth * 0.45 &&
        item.rect.bottom >= top && item.rect.top <= bottom &&
        (item.rect.right + tolerance < seed.rect.left || item.rect.left > seed.rect.right + tolerance));
      if (!hasBody) continue;
      for (const item of island) { item.furniture = true; item.kind = 'publication-metadata'; }
    }
    return source.sort((left, right) => left.sourceIndex - right.sourceIndex);
  }

  function markPdfTextLayerFurniture(textLayer, options = {}) {
    if (!textLayer?.querySelectorAll || typeof textLayer.getBoundingClientRect !== 'function') {
      return { marked: 0, total: 0 };
    }
    const nodes = [...textLayer.querySelectorAll('span')]
      .filter(node => !node.querySelector?.('span') && String(node.textContent || '').trim() &&
        typeof node.getBoundingClientRect === 'function');
    const classified = classifyPdfPageFurnitureSegments(nodes.map(node => ({
      node, text: node.textContent, rect: node.getBoundingClientRect()
    })), textLayer.getBoundingClientRect(), options);
    let marked = 0;
    for (const item of classified) {
      const node = item.node;
      if (!node?.style || !node?.dataset) continue;
      if (item.furniture) {
        node.dataset.pdfPageFurniture = item.kind;
        node.style.userSelect = 'none';
        node.style.webkitUserSelect = 'none';
        marked += 1;
      } else {
        delete node.dataset.pdfPageFurniture;
        node.style.removeProperty?.('user-select');
        node.style.removeProperty?.('-webkit-user-select');
      }
    }
    textLayer.dataset.pdfPageFurnitureCount = String(marked);
    const result = { marked, total: classified.length };
    // Furniture and selection rows are computed in one synchronous commit.
    // Reuse these absolute client rectangles before any resize/unmount; do
    // not retain a geometry cache across layers or render generations.
    if (options.captureGeometry === true) result.geometry = { segments: classified };
    return result;
  }

  function withoutPdfMarginArtifacts(content, page) {
    const filtered = withoutPdfLineNumbers(content, page);
    const view = page?.view, items = filtered?.items;
    if (!Array.isArray(view) || !Array.isArray(items) || page.rotate) return filtered;
    // Keep rotated axis labels. Only the complete publisher download stamp
    // (notice, host and date on a common outer baseline) is page furniture.
    const stamp = items.filter(item => {
      const m = item?.transform;
      return m && m[0]===0 && m[3]===0 && m[1]*m[2]<0 && item.str?.trim() &&
        m[4] >= view[0]+.92*(view[2]-view[0]);
    });
    if (stamp.length!==3 || !stamp.every(t=>Math.abs(t.transform[4]-stamp[0].transform[4])<1) ||
        !stamp.some(t=>/^Downloaded from$/iu.test(t.str.trim())) ||
        !stamp.some(t=>/^[\w.-]+\.[a-z]{2,}$/iu.test(t.str.trim())) ||
        !stamp.some(t=>/^on [a-z]+ \d{1,2}, \d{4}$/iu.test(t.str.trim()))) return filtered;
    return { ...filtered, items:items.map(item => stamp.includes(item)
      ? { ...item, str:'', width:0, height:0, marginSpacer:true } : item) };
  }

  // Review manuscripts sometimes paint one counter per line after the
  // corresponding text. Preserve item offsets for notes and cross-format
  // links, while omitting that gutter from the selectable/searchable layer.
  function withoutPdfLineNumbers(content, page) {
    const view = page?.view, items = content?.items;
    if (!Array.isArray(items) || !Array.isArray(view) || view.length !== 4 ||
        !view.every(Number.isFinite) || !(view[2] > view[0]) || page.rotate) return content;
    const edge = view[0] + (view[2] - view[0]) * .09;
    const counters = [], baselines = new Set();
    for (const item of items) {
      const t = item?.transform, text = item?.str?.trim();
      if (!text || !t || t[1] || t[2] || t[0] <= 0 || !Number.isFinite(t[5])) continue;
      const right = t[4] + item.width;
      if (t[4] >= view[0] && right <= edge && item.width > 0 && /^[1-9]\d{0,4}$/u.test(text)) {
        counters.push({item, right, y:t[5], number:Number(text)});
      } else if (t[4] >= edge && text.length >= 5) baselines.add(Math.round(t[5]));
    }
    if (counters.length < 4 || counters.length > 200) return content;
    counters.sort((a,b) => b.y - a.y);
    // A table/list column is not evidence of line numbering. Require
    // continuous numbering, a stable right edge, body-text alignment and
    // a separate margin containing no other text.
    const first = counters[0], drop = new Set();
    let matches = 0;
    for (const [i,c] of counters.entries()) {
      if (i && (c.number !== first.number + i || Math.abs(c.right - first.right) > 1.5 ||
          counters[i-1].y - c.y < 6 || counters[i-1].y - c.y > 36)) return content;
      const y = Math.round(c.y);
      if (baselines.has(y) || baselines.has(y-1) || baselines.has(y+1)) matches++;
      drop.add(c.item);
    }
    if (matches < Math.max(3, counters.length * .6) ||
        (counters.length < 8 && first.number <= 1) ||
        items.some(item => item?.str?.trim() && !drop.has(item) && item.transform?.[4] < first.right + 7 &&
          item.transform[5] <= first.y + 3 && item.transform[5] >= counters.at(-1).y - 3)) return content;
    return { ...content, items:items.map(item => drop.has(item)
      ? { ...item, str:'', width:0, height:0, marginSpacer:true, lineCounter:Number(item.str) } : item) };
  }

  function orderPdfTextContentForReading(textContent, page = {}) {
    const items = Array.isArray(textContent?.items) ? textContent.items : [];
    const view = Array.isArray(page?.view) ? page.view.map(Number) : [];
    const rotation = ((Number(page?.rotate) || 0) % 360 + 360) % 360;
    if (items.length < 4 || view.length !== 4 || !view.every(Number.isFinite) ||
        view[2] <= view[0] || view[3] <= view[1] || rotation !== 0) return textContent;

    // When all horizontal text is painted sideways the unrotated
    // rectangle approximation below would scramble the native stream.
    const textItems = items.filter(item => typeof item?.str === 'string' && item.str.trim());
    if (textItems.length && textItems.every(({ dir, transform: m }) => dir !== 'ttb' &&
        Array.isArray(m) && Math.abs(m[0]) < 1e-6 && Math.abs(m[3]) < 1e-6 &&
        m[1] * m[2] < 0 && Math.sign(m[1]) === Math.sign(textItems[0].transform[1]))) return textContent;

    const rootScope = { children: [] };
    const stack = [rootScope];
    const originalScopeItems = group => group.children
      ? [group.begin, ...group.children.flatMap(originalScopeItems), group.end, ...group.trailingItems]
      : group.items;
    for (const item of items) {
      const scope = stack.at(-1), previous = scope.children.at(-1);
      if (/^beginMarkedContent/u.test(String(item?.type || ''))) {
        const child = { begin: item, end: null, children: [], hasText: false, trailingItems: [] };
        scope.children.push(child);
        stack.push(child);
        // Malformed/extreme nesting must not exhaust the recursive sorter.
        if (stack.length > 129) return textContent;
      } else if (item?.type === 'endMarkedContent') {
        if (stack.length === 1) return textContent;
        const child = stack.pop();
        child.end = item;
        const parent = stack.at(-1), preceding = parent.children.at(-2);
        parent.hasText ||= child.hasText;
        if (!child.hasText && preceding?.hasText) {
          // Some native streams put an empty balanced mark between a glyph
          // and its inline space. Keep all three beside the preceding text.
          parent.children.pop();
          const emptyItems = originalScopeItems(child);
          if (preceding.children) preceding.trailingItems.push(...emptyItems);
          else preceding.items.push(...emptyItems);
        }
      } else if (typeof item?.str === 'string' && !item.str.trim() && previous?.hasText) {
        // PDF.js encodes many inline spaces with zero height. They have no
        // sortable rectangle, but still belong beside their preceding item;
        // moving them to the page end makes a drag select the footer too.
        if (previous.children) previous.trailingItems.push(item);
        else previous.items.push(item);
      } else {
        const hasText = typeof item?.str === 'string' && Boolean(item.str.trim());
        scope.children.push({ items: [item], textItems: typeof item?.str === 'string' ? [item] : [], hasText });
        scope.hasText ||= hasText;
      }
    }
    if (stack.length !== 1) return textContent;

    const segmentFor = group => {
      const rects = group.textItems.flatMap(item => {
        const transform = Array.isArray(item?.transform) ? item.transform.map(Number) : [];
        const width = Math.abs(Number(item?.width));
        const height = Math.abs(Number(item?.height));
        if (transform.length < 6 || !transform.slice(0, 6).every(Number.isFinite) ||
            !Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
          return [];
        }
        const left = transform[4] - view[0];
        const bottom = view[3] - transform[5];
        return [{ left, top: bottom - height, right: left + width, bottom }];
      });
      const rect = rects.length ? {
        left: Math.min(...rects.map(item => item.left)),
        top: Math.min(...rects.map(item => item.top)),
        right: Math.max(...rects.map(item => item.right)),
        bottom: Math.max(...rects.map(item => item.bottom))
      } : null;
      return { group, text: group.textItems.map(item => item.str).join(' '), rect };
    };
    const orderScope = scope => {
      for (const child of scope.children) {
        if (!child.children) continue;
        const orderedChildren = orderScope(child);
        child.items = [child.begin, ...orderedChildren.flatMap(segment => segment.group.items),
          child.end, ...child.trailingItems];
        child.textItems = orderedChildren.flatMap(segment => segment.group.textItems);
      }
      // Sort siblings inside each balanced scope; never split/reopen a marker
      // or duplicate its DOM ID/Artifact attributes to interleave scopes.
      return orderPdfTextSegmentsByGeometry(scope.children.map(segmentFor), {
        left: 0, top: 0, right: view[2] - view[0], bottom: view[3] - view[1]
      });
    };
    const orderedItems = orderScope(rootScope).flatMap(segment => segment.group.items);
    if (orderedItems.length !== items.length || orderedItems.every((item, index) => item === items[index])) {
      return textContent;
    }
    return { ...textContent, items: orderedItems };
  }

  // An absent binding keeps standalone/legacy projections compatible. An
  // explicitly invalid binding must fail closed instead of guessing separators.
  const pdfTextLayerSourceItems = new WeakMap();
  const pdfOriginalTextItems = new WeakMap();
  const pdfTextLayerOriginalItems = new WeakMap();
  const pdfItemColors = new WeakMap(), pdfColorBindings = new WeakMap();

  // The selectable spans in the PDF viewer are transparent. Associate the
  // painted glyphs with original PDF.js items before applying reading order.
  function bindPdfTextPaint(content, operators, ops) {
    if (!operators?.fnArray || !ops) return;
    const items = pdfOriginalTextItems.get(content)?.map(entry => entry.item) || content.items;
    const normalized = s => s.normalize('NFKC').replace(/[\s\u00ad\u200b-\u200f\ufeff]/gu,'');
    const letters = [], ink = [], stack = [];
    let state = {fill:'#000000',stroke:'#000000',mode:0};
    for (let i=0;i<operators.fnArray.length;i++) {
      const op=operators.fnArray[i], args=operators.argsArray[i] || [];
      if (op===ops.save || op===ops.paintFormXObjectBegin || op===ops.beginGroup) stack.push({...state});
      else if (op===ops.restore || op===ops.paintFormXObjectEnd || op===ops.endGroup) state=stack.pop() || state;
      else if (op===ops.setFillRGBColor) state.fill=args[0];
      else if (op===ops.setStrokeRGBColor) state.stroke=args[0];
      else if (op===ops.setFillTransparent || op===ops.setFillColorN) state.fill=null;
      else if (op===ops.setStrokeTransparent || op===ops.setStrokeColorN) state.stroke=null;
      else if (op===ops.setTextRenderingMode) state.mode=args[0] & 3;
      else if (op===ops.showText || op===ops.showSpacedText || op===ops.nextLineShowText || op===ops.nextLineSetSpacingShowText) {
        const glyphs=args.at(-1), color=state.mode===1 ? state.stroke : state.mode===3 ? null : state.fill;
        if (!Array.isArray(glyphs)) continue;
        for (const glyph of glyphs) {
          if (typeof glyph?.unicode !== 'string') continue;
          const value=normalized(glyph.unicode);
          letters.push(value);
          for (let j=0;j<value.length;j++) ink.push(color);
        }
      }
    }
    const painted=letters.join('');
    let cursor=0;
    for (const item of items) {
      if (!item?.str) continue;
      const needle=normalized(item.str);
      if (!needle) continue;
      // Some documents contain unmappable glyphs or layout-only spaces. Short
      // repeated labels must not borrow a color from a distant part of the page.
      const lookahead=needle.length<4 ? 10 : needle.length<9 ? 192 : 4096;
      const offset=painted.slice(cursor,cursor+needle.length+lookahead).indexOf(needle);
      if (offset===-1) continue;
      cursor+=offset;
      const runs=[];
      let glyph=cursor, start=0;
      for (const char of item.str) {
        const count=normalized(char).length, end=start+char.length;
        const color=count ? ink[glyph] : runs.at(-1)?.color;
        if (typeof color==='string' && /^#[0-9a-f]{6}$/iu.test(color)) {
          const last=runs.at(-1);
          if (last?.color===color && last.end===start) last.end=end;
          else runs.push({start,end,color});
        }
        glyph+=count; start=end;
      }
      if (runs.length) pdfItemColors.set(item,runs);
      cursor+=needle.length;
    }
  }
  function pdfTextNodeColors(node) {
    const binding=pdfColorBindings.get(node);
    if (!binding) return;
    const {item,start,end}=binding;
    const runs=pdfItemColors.get(item) || [];
    if (!start && end===item.str.length) return runs;
    return runs.filter(run=>run.start<end && start<run.end)
      .map(run=>({start:Math.max(run.start,start)-start,end:Math.min(run.end,end)-start,color:run.color}));
  }

  function retainPdfOriginalTextContent(ordered, original) {
    if (!ordered || typeof ordered !== 'object') return ordered;
    pdfOriginalTextItems.set(ordered, null);
    const originals = original?.items, rendered = ordered.items;
    if (!Array.isArray(originals) || !Array.isArray(rendered) || originals.length !== rendered.length ||
        new Set(originals).size !== originals.length || new Set(rendered).size !== rendered.length) return ordered;
    const identities = new Set(originals);
    if (rendered.some(item => !identities.has(item))) return ordered;
    pdfOriginalTextItems.set(ordered, originals.map((item, index) => ({
      item, index, text: item?.str, hasEOL: Boolean(item?.hasEOL)
    })));
    return ordered;
  }

  function pdfSourceTextNodes(span) {
    const nodes = [];
    const walker = span.ownerDocument.createTreeWalker(span, 4);
    let node;
    while ((node = walker.nextNode())) nodes.push({ node, text: node.textContent });
    return nodes;
  }

  function pdfTextContentInSourceOrder(textContent) {
    const originals = pdfOriginalTextItems.get(textContent);
    return originals ? { ...textContent, items: originals.map(entry => entry.item) } : textContent;
  }

  function readPdfOriginalCrossFormatBlocks(textContent, { pageNumber } = {}) {
    const originals = pdfOriginalTextItems.get(textContent);
    const current = textContent?.items;
    const identities = new Set(Array.isArray(current) ? current : []);
    if (!Number.isSafeInteger(pageNumber) || pageNumber < 1 || !originals ||
        !Array.isArray(current) || current.length !== originals.length ||
        identities.size !== current.length ||
        originals.some(entry => !identities.has(entry.item) || entry.item?.str !== entry.text ||
          Boolean(entry.item?.hasEOL) !== entry.hasEOL)) throw Error('PDF_SOURCE_MAPPING_UNAVAILABLE');
    const blocks = []; let separatorBefore = '';
    for (const item of originals) {
      if (typeof item.text !== 'string') continue;
      if (item.text.length) {
        const blockId = `pdf-source-${pageNumber}-item-${item.index}`;
        blocks.push({ blockId, blockFingerprint: blockId, text: item.text, separatorBefore,
          pageNumber, sourceItemIndex: item.index });
        separatorBefore = item.hasEOL ? '\n' : '';
      } else if (item.hasEOL) separatorBefore = '\n';
    }
    return blocks;
  }

  // A single bounded document snapshot is shared across publication refreshes.
  // Invalidation also rejects an already pending read before it can be cached.
  function createPdfCrossFormatBlockReader({ pageCount, readPage, isCurrent }) {
    let revision = 0, cached = null, pending = null;
    const assertCurrent = token => {
      if (token !== revision || !isCurrent()) throw Error('PDF_TEXT_DOCUMENT_CHANGED');
    };
    return {
      invalidate() { revision++; cached = null; pending = null; },
      async read() {
        const token = revision; assertCurrent(token);
        if (cached) return cached;
        if (pending) return pending;
        if (!Number.isSafeInteger(pageCount) || pageCount < 1 || pageCount > 10000) throw Error('INVALID_TARGET_BLOCKS');
        const load = (async () => {
          const blocks = []; let length = 0;
          for (let pageNumber = 1; pageNumber <= pageCount; pageNumber++) {
            assertCurrent(token);
            const textContent = await readPage(pageNumber);
            assertCurrent(token);
            let first = true;
            for (const block of readPdfOriginalCrossFormatBlocks(textContent, { pageNumber })) {
              if (blocks.length && first) block.separatorBefore = '\n\n';
              first = false;
              length += block.text.length + block.separatorBefore.length;
              if (block.text.length > 500000 || length > 2000000) throw Error('TARGET_TEXT_TOO_LARGE');
              if (blocks.length >= 10000) throw Error('INVALID_TARGET_BLOCKS');
              blocks.push(Object.freeze(block));
            }
          }
          assertCurrent(token);
          cached = Object.freeze(blocks); return cached;
        })();
        pending = load;
        try { return await load; } finally { if (pending === load) pending = null; }
      }
    };
  }

  function pdfSourceBindingIsCurrent(textLayer, items) {
    const leaves = [...textLayer.querySelectorAll('span')]
      .filter(span => !span.querySelector('span') && span.textContent);
    const visible = items.filter(item => item.text.length);
    if (leaves.length !== visible.length) return false;
    for (let index = 0; index < visible.length; index += 1) {
      const item = visible[index];
      if (leaves[index] !== item.span || !textLayer.contains(item.span) ||
          item.span.ownerDocument !== textLayer.ownerDocument ||
          item.span.textContent !== item.text) return false;
      const nodes = pdfSourceTextNodes(item.span);
      if (nodes.length !== item.nodes.length || nodes.some((entry, at) =>
        entry.node !== item.nodes[at].node || entry.text !== item.nodes[at].text)) return false;
    }
    return true;
  }

  // Geometry is in unzoomed PDF space. Build column-local lines from glyph runs,
  // keeping note numbers and exponents with the baseline they visually touch.
  const translationParagraphBySpan = new WeakMap();
  // Reuse the page's geometric line index. PDF paint order and text selection order
  // frequently disagree for two-column articles and separately painted citations.
  const pdfLineBySpan = new WeakMap();
  function pdfVisualLineIndex(span) {
    return pdfLineBySpan.get(span)?.index;
  }

  // A visual drag can produce one DOM Range per word. Join only neighbours
  // in this drag, with the same verified column-local baseline and no omitted
  // glyphs in DOM order. Never expand across a discarded hyphen or a citation.
  function coalescePdfVisualRanges(pieces) {
    const ranges = [];
    for (const piece of pieces) {
      const last = ranges.at(-1);
      if (last) {
        const left = pdfLineBySpan.get(last.endContainer.parentElement?.closest?.('span'));
        const right = pdfLineBySpan.get(piece.startContainer.parentElement?.closest?.('span'));
        if (left && left === right && !left.line.angle &&
            last.comparePoint(piece.startContainer, piece.startOffset) >= 0) {
          const gap = last.cloneRange();
          gap.setStart(last.endContainer, last.endOffset);
          gap.setEnd(piece.startContainer, piece.startOffset);
          if (!gap.toString().trim()) {
            last.setEnd(piece.endContainer, piece.endOffset);
            continue;
          }
        }
      }
      ranges.push(piece.cloneRange());
    }
    return ranges;
  }

  function pdfVisualLineEdge(from, x, y) {
    const startSpan=from?.node?.parentElement?.closest('span');
    const location=startSpan && pdfLineBySpan.get(startSpan);
    if (!location || location.line.angle!==0) return null;
    let nearest=null, distance=Infinity, left=Infinity, right=-Infinity;
    for (const line of location.group) {
      const first=line.runs[0].span, last=line.runs.at(-1).span;
      if (!first?.isConnected || !last?.isConnected) continue;
      const a=first.getBoundingClientRect(), b=last.getBoundingClientRect();
      left=Math.min(left,a.left);right=Math.max(right,b.right);
      const gap=Math.abs(y-(a.top+a.bottom)/2);
      if (gap<=a.height*.78 && gap<distance) {nearest={first,last,a,b};distance=gap;}
    }
    if (!nearest) return null;
    const {first,last,a,b}=nearest;
    if (x<left-a.height || x>right+a.height || (x>a.left && x<b.right)) return null;
    const before=x<=a.left, nodes=pdfSourceTextNodes(before?first:last);
    const node=(before?nodes[0]:nodes.at(-1))?.node;
    return node?{node,offset:before?0:node.length}:null;
  }

  function readPdfVisualSelection(from, to) {
    if (!from || !to) return null;
    const locate = point => {
      for (let el = point.node?.parentElement; el; el = el.parentElement) {
        if (pdfLineBySpan.has(el)) return pdfLineBySpan.get(el);
        if (el.classList?.contains('textLayer')) break;
      }
      return null;
    };
    const a = locate(from), b = locate(to);
    if (!a || !b || a.lines !== b.lines || a.line.angle !== b.line.angle) return null;
    let selectedLines = a.group;
    if (a.group !== b.group) {
      const bounds = group => [Math.min(...group.map(l=>l.x)), Math.max(...group.map(l=>l.right))];
      const [ax, ar] = bounds(a.group), [bx, br] = bounds(b.group);
      const em = Math.max(a.line.em,b.line.em), width = Math.min(ar-ax,br-bx);
      if (Math.min(ar,br)-Math.max(ax,bx) < width*.45 || Math.abs(ax-bx)>Math.max(em*3,width*.2)) return null;
      const first=Math.min(a.index,b.index), last=Math.max(a.index,b.index);
      const left=Math.min(ax,bx)-em, right=Math.max(ar,br)+em;
      selectedLines=a.lines.slice(first,last+1).filter(line =>
        line.angle===a.line.angle && (line===a.line || line===b.line || (line.x>=left && line.right<=right)));
    }
    const segments = [];
    const source = projectPdfTranslationGroup(selectedLines,segments);
    const offset = point => {
      const pieces = segments.filter(s => s.node === point.node);
      if (!pieces.length) return null;
      const segment = pieces.find(s => point.offset <= s.endOffset) || pieces.at(-1);
      return Math.max(segment.textStart, Math.min(segment.textEnd, segment.textStart + point.offset-segment.startOffset));
    };
    const p=offset(from), q=offset(to);
    if (p===null || q===null || p===q) return null;
    const start=Math.min(p,q), end=Math.max(p,q);
    const text=source.text.slice(start,end);
    const clipped=segments.filter(s => s.textEnd>start && s.textStart<end).map(s => ({
      ...s, textStart:Math.max(0,s.textStart-start), textEnd:Math.min(end,s.textEnd)-start,
      startOffset:s.startOffset+Math.max(0,start-s.textStart), endOffset:s.endOffset-Math.max(0,s.textEnd-end)
    }));
    const scientificContext=source.scientificContext.filter(s=>s.sourceStart>=start && s.sourceEnd<=end)
      .map(s=>({...s,sourceStart:s.sourceStart-start,sourceEnd:s.sourceEnd-start}));
    const appearance=source.appearance && {...source.appearance,text,runs:source.appearance.runs
      .filter(c=>c.end>start && c.start<end).map(c=>({...c,start:Math.max(0,c.start-start),end:Math.min(end,c.end)-start}))};
    return {text,segments:clipped,scientificContext,appearance};
  }

  // Reflow only the translation projection. Keep the existing physical groups
  // for mouse drags and as an exact index into saved, pre-reflow translations.
  const pdfLineText = line => line.runs.map(r=>r.text.trim()).join(' ');
  const pdfLineFont = line => line.runs.reduce((a,b)=>
    (!b.script && (a.script || b.text.length>a.text.length)) ? b : a).font;
  const pdfCaptionStart = value => /^(?:fig(?:ure)?\.?|(?:supplementary\s+)?table|图|表)\s*S?\d+[a-z]?\s*(?:[.:|—–]|\s+[A-Z])/iu.test(value);
  const pdfSectionHeading = value => /^(?:\d+(?:\.\d+)*\.?\s+)?(?:references|acknowledg(?:e)?ments|abstract|introduction|background|discussion|(?:materials and )?methods|results|conclusions?|摘要|讨论|结果|参考文献)$/iu.test(value) ||
    /^[A-Z][A-Z ]{3,}$/u.test(value);
  function pdfTranslationColumns(lines) {
    // Repeated left edges of real prose establish candidate columns. A
    // full-width heading or a run of numbers cannot establish a gutter.
    if(lines.length<4 || lines.some(l=>l.runs.some(r=>r.sourceItem.dir==='rtl')))return null;
    const candidates=lines.filter(l=>{
      if(l.angle || l.right-l.x<8*l.em)return false;
      const t=pdfLineText(l);
      return (t.match(/\p{L}/gu)||[]).length>=12 && (/\p{L}\s+\p{L}/u.test(t)||/\p{Script=Han}{8}/u.test(t));
    }).sort((a,b)=>a.em-b.em || a.x-b.x);
    if(candidates.length<4)return null;
    const bands=[];
    for(const l of candidates){
      let b=bands.find(b=>Math.abs(l.em-b.em)<=.045*l.em && Math.abs(l.x-b.x)<=1.18*l.em);
      if(!b){b={x:l.x,em:l.em,rows:[]};bands.push(b);}
      b.rows.push(l);
    }
    // Independent labels in repeated artwork can have the same x coordinates
    // hundreds of points apart. At least one real line pair must be adjacent.
    const strong=bands.filter(b=>{
      if(b.rows.length<2)return false;
      b.rows.sort((a,b)=>b.y-a.y);
      return b.rows.some((l,i)=>i && b.rows[i-1].y-l.y>b.em*.65 && b.rows[i-1].y-l.y<b.em*1.65);
    }).sort((a,b)=>b.rows.length-a.rows.length).slice(0,16);
    for(const b of strong){
      const xs=b.rows.map(l=>l.x).sort((a,b)=>a-b);
      const ends=b.rows.map(l=>l.right).sort((a,b)=>a-b);
      b.x=xs[Math.floor(xs.length*.15)];
      b.right=ends[Math.floor(ends.length*.75)];
      b.width=b.right-b.x;
      b.top=Math.max(...b.rows.map(l=>l.y));b.bottom=Math.min(...b.rows.map(l=>l.y));
    }
    strong.sort((a,b)=>a.x-b.x);
    function neighbours(a,b){
      const gap=b.x-a.right;
      return Math.abs(a.em-b.em)<=a.em*.05 && gap>=a.em*.45 && gap<=Math.max(a.em*6,a.width*.31) &&
        Math.min(a.width,b.width)>=Math.max(a.width,b.width)*.7 &&
        Math.min(a.top,b.top)-Math.max(a.bottom,b.bottom)>=a.em*.9;
    }
    let chosen=null,score=0;
    for(const a of strong)for(const b of strong)if(neighbours(a,b)){
      const c=strong.find(c=>neighbours(b,c)&&Math.abs(b.x-a.x-(c.x-b.x))<a.width*.25);
      const group=c?[a,b,c]:[a,b];
      const rank=group.reduce((n,x)=>n+x.rows.length,0);
      if(rank>score){chosen=group;score=rank;}
    }
    return chosen;
  }

  function orderPdfTranslationGroups(groups,lines){
    const columns=pdfTranslationColumns(lines);
    if(!columns)return groups;
    // Numbered reference lists use hanging indents and often paint the
    // number separately. Leave their dedicated bibliography ordering intact.
    const referenceStarts=lines.filter(line=>/^\d{1,4}\.\s*(?:$|\p{Lu})/u.test(pdfLineText(line)));
    if(referenceStarts.length>=4 && referenceStarts.length*10>=lines.length)return groups;
    const original=new Map();
    const em=columns[0].em;
    const separators=[];
    for(const [index,group] of groups.entries()){
      for(const line of group)original.set(line,index);
      // A spanning title, caption or table divides the page into reading
      // regions. Never continue across it even if the body fonts match.
      if(group.some(l=>!l.angle && l.right-l.x>columns[0].width*1.35 &&
        columns.slice(1).some(b=>l.x<b.x-em*3 && l.right>b.x+em)))
        separators.push(group[0].y);
    }
    const region=y=>separators.filter(split=>split>y).length;
    const assigned=new Map(),placed=new Set();
    for(const [index,group] of groups.entries()){
      const col=columns.find(c=>group.every(l=>!l.angle && l.x>=c.x-em*.45 && l.right<=c.right+em*.66 &&
        (Math.abs(l.em-em)<em*.08 || (l.em<=em*1.6 && pdfSectionHeading(pdfLineText(l)))) &&
        l.y>=c.bottom-em*2 && l.y<=c.top+em*2));
      if(!col)continue;
      const id=region(group[0].y);
      if(!assigned.has(id))assigned.set(id,columns.map(()=>[]));
      assigned.get(id)[columns.indexOf(col)].push(...group);
      placed.add(index);
    }
    if(!placed.size)return groups;
    // The old paragraph text is the authoritative offset space used by
    // local edits. Record each run before reordering or joining fragments.
    for(const i of placed)projectPdfTranslationGroup(groups[i],null,true);
    function repair(rows,col) {
      // PDF.js can paint a justified column as separate runs on the same
      // baseline. Rejoin within the measured gutter only, never across it.
      const fixed=[];
      for(const l of rows.sort((a,b)=>Math.abs(a.y-b.y)<em*.22?a.x-b.x:b.y-a.y)){
        const last=fixed.at(-1), gap=last && (l.x-last.right)/em;
        if(last && Math.abs(last.y-l.y)<em*.22 && gap>=-.1 && gap<=1.38 &&
          last.x<=col.x+em*1.25 && pdfLineFont(last)===pdfLineFont(l) &&
          /\p{L}/u.test(pdfLineText(last)+pdfLineText(l))){
          fixed[fixed.length-1]={...last,runs:last.runs.concat(l.runs),right:l.right,joined:true};
        }else fixed.push({...l,index:original.get(l)});
      }
      const paragraphs=[];
      for(const line of fixed){
        const prev=paragraphs.at(-1), last=prev?.at(-1);
        const adjacent=last && last.y-line.y>em*.65 && last.y-line.y<em*1.65;
        const splitHeading=last && (pdfSectionHeading(pdfLineText(last)) ||
          (pdfLineFont(last)!==pdfLineFont(line) && last.right<col.right-em*2 &&
            !/[.!?。！？]$/u.test(pdfLineText(last))));
        if(!splitHeading && last && (last.index===line.index ||
          (adjacent && last.joined && continues(prev,[line],col,col))))prev.push(line);
        else paragraphs.push([line]);
      }
      return paragraphs;
    }
    function continues(before,after,left,right){
      const end=before.at(-1),start=after[0];
      if(!end||!start||Math.abs(start.x-right.x)>.48*em || left.right-end.right>1.65*em ||
        end.right-end.x<left.width*.7 || Math.abs(end.em-start.em)>.045*em ||
        pdfLineFont(end)!==pdfLineFont(start))return false;
      const tail=pdfLineText(end),head=pdfLineText(start);
      if(pdfCaptionStart(pdfLineText(before[0]))||pdfCaptionStart(head)||pdfSectionHeading(head)||
        /^(?:\d{1,4}[.)]\s|[•▪])/u.test(head) || !/\p{L}/u.test(tail) || !/\p{L}/u.test(head))return false;
      // A column-local title may sit just outside the fitted body because
      // its font size differs. It still prevents a jump into the next section.
      if(left!==right && lines.some(l=>!l.angle && l.y-start.y>em*.45 && l.y-start.y<=em*3 &&
        l.x>=right.x-em*.6 && l.right<=right.right+em &&
        (l.em>em*1.08 || pdfSectionHeading(pdfLineText(l)) || pdfCaptionStart(pdfLineText(l)))))return false;
      if(/[.!?。！？][”’")\]]*(?:\s*\d+(?:[,–-]\d+)*)?$/u.test(tail)){
        // A flushed line ending exactly on a sentence boundary is ambiguous.
        // Join only if this layout regularly indents its new paragraphs.
        return left.right-end.right<.45*em && right.rows.some(l=>l.x-right.x>em*.65) &&
          start.right-start.x>right.width*.8;
      }
      return !/[:：]$/u.test(tail) && (start.right-start.x>=right.width*.48 ||
        /^[\p{Ll}\[(]/u.test(head) || /[-‐\u00ad]$/u.test(tail));
    }
    const output=groups.flatMap((group,index)=>placed.has(index)?[]:[{index,group}]);
    for(const rowsets of assigned.values()){
      const ordered=[];
      let prior;
      for(const [i,rows] of rowsets.entries()){
        const col=columns[i],local=repair(rows,col);
        if(prior && local.length && continues(ordered.at(-1),local[0],prior,col)){
          ordered.at(-1).push(...local.shift());
        }
        ordered.push(...local);
        prior=rows.length?col:null;
      }
      // Reassign only slots occupied by the detected regions. Keep page
      // furniture, rotated labels and spanning content in the native stream.
      const slots=ordered.map(group=>group[0].index).sort((a,b)=>a-b);
      ordered.forEach((group,i)=>output.push({index:slots[i],group}));
    }
    return output.sort((a,b)=>a.index-b.index).map(row=>row.group);
  }

  function indexPdfTranslationParagraphs(items,legacy=false) {
    // A verified, consecutive gutter distinguishes double-spaced manuscripts
    // from unrelated labels at a similar distance on ordinary pages.
    const counterByY = new Map();
    for (const {sourceItem:item} of items) {
      if (!item.marginSpacer || !Number.isInteger(item.lineCounter)) continue;
      const y = Math.round(item.transform[5]);
      for (const dy of [0,-1,1]) counterByY.set(y + dy,item.lineCounter);
    }
    const runs = [], leftEdges = new Map();
    for (const {sourceItem, span, text} of items) {
      const m = sourceItem.transform;
      if (!Array.isArray(m) || !text.trim()) continue;
      const em = Math.hypot(m[2], m[3]), dx = Math.hypot(m[0], m[1]);
      if (!em || !dx) continue;
      const ux = m[0] / dx, uy = m[1] / dx;
      const x = ux*m[4] + uy*m[5], y = ux*m[5] - uy*m[4];
      const edge = Math.round(x/2); leftEdges.set(edge,(leftEdges.get(edge) || 0)+1);
      runs.push({span, sourceItem, text, font:sourceItem.fontName, order:runs.length, x, y, right:x + Math.abs(sourceItem.width), em,
        angle:Math.round(Math.atan2(uy, ux)*180/Math.PI), script:''});
    }
    const near = new Map(), bucket = (angle, y) => angle + '/' + Math.floor(y / 16);
    for (const run of runs) {
      const key = bucket(run.angle, run.y);
      if (!near.has(key)) near.set(key, []);
      near.get(key).push(run);
    }
    for (const run of runs) {
      const label = run.text.trim();
      if (label.length > 30 || (/\p{L}/u.test(label) && !/^(?:[\p{L}\d+−–-]{1,3}|max|min|eff)$/u.test(label))) continue;
      let best, score = Infinity;
      for (const shift of [-16, 0, 16]) for (const base of near.get(bucket(run.angle, run.y + shift)) || []) {
        const ratio = run.em / base.em, rise = (run.y - base.y) / base.em;
        if (ratio < .36 || ratio > .88 || Math.abs(rise) < .12 || Math.abs(rise) > .78) continue;
        const gap = Math.min(Math.abs(run.x-base.right), Math.abs(base.x-run.right)) / base.em;
        if (gap > .85 || gap + Math.abs(rise)*.25 >= score) continue;
        best = base; score = gap + Math.abs(rise)*.25;
      }
      if (best) {
        run.script = run.y > best.y ? 'sup' : 'sub';
        if (run.span?.dataset) run.span.dataset.brevessScript = run.script;
        run.baseline = best.y; run.lineEm = best.em;
      }
    }
    runs.sort((a,b) => a.angle - b.angle || (b.baseline ?? b.y) - (a.baseline ?? a.y) || a.x-b.x);
    const rows = [];
    for (const run of runs) {
      let row = rows.at(-1);
      const y = run.baseline ?? run.y, em = run.lineEm || run.em;
      if (!row || row.angle !== run.angle || Math.abs(row.y-y) > Math.min(row.em,em)*.27) {
        row = {y, em, angle:run.angle, runs:[]}; rows.push(row);
      }
      row.runs.push(run);
    }
    const lines = [];
    for (const row of rows) {
      let line;
      for (const run of row.runs.sort((a,b) => a.x-b.x)) {
        const em = run.lineEm || run.em, y = run.baseline ?? run.y;
        const gap = line ? (run.x-line.right)/em : 0;
        const startsColumn = !run.script && (leftEdges.get(Math.round(run.x/2)) || 0) >= 4 && gap > .76;
        const differentSize = line && Math.abs(em-line.em) > .12*Math.min(em,line.em);
        if (!line || gap > 1.32 || startsColumn || (differentSize && gap > .28)) {
          line = {y, em, angle:row.angle, x:run.x, right:run.right, runs:[]}; lines.push(line);
        }
        line.runs.push(run); line.right = Math.max(line.right, run.right);
      }
    }
    const paragraphs = [];
    let nearbyParagraphs = [];
    for (const line of lines) {
      nearbyParagraphs = nearbyParagraphs.filter(group => {
        const last = group.at(-1);
        return last.angle === line.angle && last.y-line.y <= 2.5*Math.max(last.em,line.em);
      });
      let match;
      for (let i = nearbyParagraphs.length - 1; i >= 0; i--) {
        const candidate = nearbyParagraphs[i], last = candidate.at(-1), gap = (last.y-line.y)/line.em;
        if (last.angle !== line.angle || gap > 2.5) continue;
        if (gap < .65 || Math.abs(last.em - line.em) > line.em*.16) continue;
        if (gap > 1.65) {
          const counter = counterByY.get(Math.round(last.y));
          if (gap > 2.25 || line.angle || !counter || counterByY.get(Math.round(line.y)) !== counter + 1 ||
              last.right-last.x < 12*line.em || last.runs[0].font !== line.runs[0].font) continue;
        }
        const indent = (line.x - Math.min(last.x,candidate[0].x)) / line.em;
        if (indent > 1 || indent < -2.3 || last.right < line.x + line.em*2) continue;
        const previousEnd = last.runs.at(-1).text.trimEnd();
        const previousFont = last.runs[0].font;
        if (previousFont && last.runs.every(run => run.font === previousFont) &&
            line.runs.every(run => run.font !== previousFont && !run.script) && last.right < line.right - 1.8*line.em) continue;
        if (/[.!?。！？][”’")\]]?$/u.test(previousEnd) &&
            (indent > .65 || line.right - last.right > line.em*2.7)) continue;
        match = candidate; break;
      }
      if (!match) { match = []; paragraphs.push(match); nearbyParagraphs.push(match); }
      match.push(line);
    }
    const lineIndex = new Map(lines.map((line,index) => [line,index]));
    for (const group of paragraphs) for (const line of group) {
      const location = {line, group, lines, index:lineIndex.get(line)};
      for (const run of line.runs) if (run.span) {
        pdfLineBySpan.set(run.span, location);
      }
    }
    paragraphs.sort((a,b)=>a[0].runs[0].order-b[0].runs[0].order);
    if(legacy)return paragraphs;
    for(const [index,group] of paragraphs.entries())for(const line of group)
      for(const run of line.runs)run.partIndex=index;
    const ordered=orderPdfTranslationGroups(paragraphs,lines);
    for(const group of ordered)for(const line of group)for(const run of line.runs)
      if(run.span)translationParagraphBySpan.set(run.span,group);
    return ordered;
  }

  // Some PDFs paint a selectable space over the final raised glyph, causing
  // Chromium to collapse the drag or put its endpoint on the next line.
  function repairPdfScriptSelection(selection, layer, from, to) {
    if (!selection || !layer || !from || !to || Math.hypot(from.x-to.x,from.y-to.y) < 4) return false;
    const doc = layer.ownerDocument;
    function endpoint(point) {
      for (const span of doc.elementsFromPoint(point.x,point.y)) {
        if (!layer.contains(span) || !translationParagraphBySpan.has(span) || span.firstChild?.nodeType !== 3) continue;
        const node=span.firstChild, glyph=doc.createRange();
        // Use the browser caret for ordinary text and glyph boxes for scripts.
        const caret=doc.caretRangeFromPoint?.(point.x,point.y);
        if (!span.dataset.brevessScript && caret?.startContainer === node) return {node, offset:caret.startOffset};
        if (!span.dataset.brevessScript) continue;
        for (let i=0; i<node.length; i++) {
          glyph.setStart(node,i); glyph.setEnd(node,i+1);
          const r=glyph.getBoundingClientRect();
          if (point.x < r.left-1 || point.x > r.right+1 || point.y < r.top-1 || point.y > r.bottom+1) continue;
          return {node,offset:i+(point.x >= (r.left+r.right)/2 ? 1 : 0),script:true};
        }
      }
      return null;
    }
    const a=endpoint(from), b=endpoint(to);
    if (!a || !b || !(a.script || b.script)) return false;
    if (a.node===b.node && a.offset===b.offset) return false;
    selection.setBaseAndExtent(a.node,a.offset,b.node,b.offset);
    return true;
  }

  function pdfTranslationParagraphKey(span,{legacy=false}={}) {
    return !span.closest('[data-pdf-page-furniture]') &&
      (legacy ? pdfLineBySpan.get(span)?.group : translationParagraphBySpan.get(span));
  }
  function readPdfTranslationParagraph(span,options) {
    const group = pdfTranslationParagraphKey(span,options);
    if (!group || !span.isConnected) return null;
    const segments = [];
    const source = projectPdfTranslationGroup(group, segments);
    if(options?.legacy)delete source.parts;
    return source.text ? {key:group, element:span, ...source, segments} : null;
  }

  function projectPdfTranslationGroup(group, segments = null, recordLegacy = false) {
    const parts = [];
    let text = '', previous = null;
    const first=group[0].runs[0],origin=[first.x,first.y];
    const source = globalThis.BrevessTranslationSource;
    const scientificContext = [], colors = [], notation = source?.scriptNotation;
    for (const line of group) {
      for (const run of line.runs) {
        if (run.span && (!run.span.isConnected || run.span.closest('[data-pdf-page-furniture]'))) continue;
        const value = run.text.trim();
        const joinLine = previous && line !== previous.line;
        const needsSpace = previous && (joinLine || /^\s/u.test(run.text) || /\s$/u.test(previous.run.text) ||
          run.x - previous.run.right > .14*line.em);
        const continuation=joinLine && previous.run.partIndex!==run.partIndex;
        const compound=continuation && (/\b[A-Z\d]{2,}[-‐]$/u.test(text) ||
          /^(?:associated|based|dependent|derived|enhanced|induced|mediated|negative|positive|related|specific)\b/u.test(value));
        if (joinLine && !previous.run.script && (/\u00ad$/u.test(text) ||
            (/[a-z]{2}[-‐]$/iu.test(text) && /^[a-z]/u.test(value) && !compound &&
              !globalThis.SciLLM?.isPdfCompoundWrapPrefix?.(text)))) {
          text = text.slice(0, -1);
          if (recordLegacy) previous.run.oldEnd=text.length;
          else if(parts.length) {
            parts.at(-1).end=text.length;
            if(previous.run.oldEnd===undefined)parts.at(-1).sourceEnd=text.length;
          }
          const lastColor = colors.at(-1);
          if (lastColor && lastColor.end > text.length && --lastColor.end <= lastColor.start) colors.pop();
          const tail = segments?.at(-1);
          if (tail && tail.textEnd > text.length) {
            tail.textEnd--;
            tail.endOffset--;
            if (tail.textStart === tail.textEnd) segments.pop();
          }
        }
        else if (needsSpace && !(joinLine && /[\p{L}][-‐]$/u.test(text)) &&
          !(continuation && (/\d[-‐]$|[\p{L}\d]\/$/u.test(text) ||
            (/\p{Script=Han}$/u.test(text) && /^\p{Script=Han}/u.test(value)))) &&
          !/^[,.;:!?)}\]]/u.test(value) && !(run.script && !joinLine)) text += ' ';
        const sourceStart = text.length;
        text += value;
        if(recordLegacy){
          run.oldStart=sourceStart;run.oldEnd=text.length;run.oldOrigin=origin;
        } else if(Number.isInteger(run.partIndex)){
          const part=parts.at(-1),start=run.oldStart??sourceStart,end=run.oldEnd??text.length;
          if(!part || part.index!==run.partIndex || start<part.sourceEnd || start>part.sourceEnd+1)
            parts.push({index:run.partIndex,origin:run.oldOrigin||origin,
              start:sourceStart,end:text.length,sourceStart:start,sourceEnd:end});
          else { part.end=text.length;part.sourceEnd=end; }
        }
        const trimStart = run.text.length - run.text.trimStart().length;
        for (const color of pdfItemColors.get(run.sourceItem) || [])
          source?.addColor(colors,sourceStart+Math.max(0,color.start-trimStart),
            sourceStart+Math.min(value.length,color.end-trimStart),color.color);
        if (segments && run.span) {
          let pos = 0;
          for (const {node, text: part} of pdfSourceTextNodes(run.span)) {
            const start = Math.max(trimStart, pos);
            const end = Math.min(trimStart + value.length, pos + part.length);
            if (end > start) segments.push({node, startOffset:start-pos, endOffset:end-pos,
              textStart:sourceStart+start-trimStart, textEnd:sourceStart+end-trimStart});
            pos += part.length;
          }
        }
        if (run.script && notation) {
          const last = scientificContext.at(-1);
          if (last?.script === run.script && last.sourceEnd === sourceStart) {
            last.sourceEnd = text.length; last.text = text.slice(last.sourceStart);
            last.displayText = notation(last.text, last.script);
          } else scientificContext.push({sourceStart, sourceEnd:text.length, script:run.script, text:value,
            displayText:notation(value, run.script)});
        }
        previous = {line, run};
      }
    }
    globalThis.BrevessTranslationSource?.includeUnicodeScripts(text,scientificContext);
    const appearance = source?.sourceAppearance(text,colors);
    return {text, scientificContext, origin, ...(parts.length?{parts}:{}), ...(appearance ? {appearance} : {})};
  }

  function pdfTranslationPageParagraphs(textContent, {legacy=false}={}) {
    const items = (textContent?.items || []).filter(item => typeof item.str === 'string')
      .map(sourceItem => ({sourceItem, text:sourceItem.str}));
    const groups = indexPdfTranslationParagraphs(items,legacy);
    return groups.map(group => projectPdfTranslationGroup(group)).filter(p => p.text);
  }

  function bindPdfTextLayerSourceItems(textLayer, source = {}) {
    if (!textLayer || typeof textLayer !== 'object') return false;
    pdfTextLayerSourceItems.set(textLayer, null);
    pdfTextLayerOriginalItems.set(textLayer, null);
    try {
      const { textContent, textDivs, textContentItemsStr } = source;
      if (!Array.isArray(textContent?.items) || !Array.isArray(textDivs) ||
          !Array.isArray(textContentItemsStr)) return false;
      // PDF.js includes an unmounted span for an empty str item, and no slot
      // for marked-content instructions. Its public arrays preserve both facts.
      const sourceItems = textContent.items.filter(item => item?.str !== undefined);
      if (sourceItems.length !== textDivs.length || sourceItems.length !== textContentItemsStr.length ||
          new Set(textDivs).size !== textDivs.length) return false;
      const items = [];
      for (let index = 0; index < sourceItems.length; index += 1) {
        const item = sourceItems[index], span = textDivs[index];
        if (typeof item.str !== 'string' || textContentItemsStr[index] !== item.str ||
            span?.nodeType !== 1 || span.ownerDocument !== textLayer.ownerDocument ||
            span.textContent !== item.str || span.querySelector('span')) return false;
        const nodes = pdfSourceTextNodes(span);
        if (nodes.map(entry => entry.text).join('') !== item.str) return false;
        items.push({ span, text: item.str, hasEOL: Boolean(item.hasEOL), nodes, sourceItem: item });
      }
      if (!pdfSourceBindingIsCurrent(textLayer, items)) return false;
      for (const {sourceItem,nodes} of items) {
        let start=0;
        for (const {node,text} of nodes) {
          pdfColorBindings.set(node,{item:sourceItem,start,end:start+text.length}); start+=text.length;
        }
      }
      pdfTextLayerSourceItems.set(textLayer, items);
      indexPdfTranslationParagraphs(items);
      const originals = pdfOriginalTextItems.get(textContent);
      if (originals) {
        const bindings = new Map(items.map(item => [item.sourceItem, item]));
        if (originals.every(entry => entry.item?.str === entry.text && Boolean(entry.item?.hasEOL) === entry.hasEOL) &&
            originals.filter(entry => typeof entry.text === 'string').every(entry => bindings.has(entry.item))) {
          pdfTextLayerOriginalItems.set(textLayer, originals.filter(entry => typeof entry.text === 'string')
            .map(entry => ({ ...bindings.get(entry.item), sourceItemIndex: entry.index })));
        }
      }
      return true;
    } catch (_) { return false; }
  }

  function readPdfCrossFormatBlocks(textLayer, { pageNumber } = {}) {
    if (!Number.isSafeInteger(pageNumber) || pageNumber < 1) return [];
    const rendered = pdfTextLayerSourceItems.get(textLayer), originals = pdfTextLayerOriginalItems.get(textLayer);
    try {
      if (!rendered || !originals || !pdfSourceBindingIsCurrent(textLayer, rendered) ||
          originals.some(item => item.sourceItem.str !== item.text || Boolean(item.sourceItem.hasEOL) !== item.hasEOL)) return [];
      let separatorBefore = '';
      const blocks = [];
      for (const item of originals) {
        if (item.text.length) {
          const blockId = `pdf-source-${pageNumber}-item-${item.sourceItemIndex}`;
          blocks.push({ blockId, blockFingerprint: blockId, text: item.text, separatorBefore,
            element: item.span, pageNumber, sourceItemIndex: item.sourceItemIndex });
          separatorBefore = item.hasEOL ? '\n' : '';
        } else if (item.hasEOL) separatorBefore = '\n';
      }
      return blocks;
    } catch (_) { return []; }
  }

  function pdfCrossFormatFragmentRange(textLayer, { pageNumber, fragment } = {}) {
    try {
      const block = readPdfCrossFormatBlocks(textLayer, { pageNumber }).find(row => row.blockId === fragment?.blockId);
      const start = fragment?.startOffset, end = fragment?.endOffset;
      if (!block || !Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end <= start ||
          end > block.text.length || block.text.slice(start, end) !== fragment.quote) return null;
      const nodes = pdfSourceTextNodes(block.element);
      const point = (offset, beginning) => {
        let total = 0;
        for (const entry of nodes) {
          const next = total + entry.text.length;
          if (entry.text.length && (beginning ? offset < next : offset <= next)) return { node: entry.node, offset: offset - total };
          total = next;
        }
        return null;
      };
      const from = point(start, true), to = point(end, false);
      if (!from || !to) return null;
      const range = textLayer.ownerDocument.createRange();
      range.setStart(from.node, from.offset); range.setEnd(to.node, to.offset);
      return range;
    } catch (_) { return null; }
  }

  const rawOffsetControls = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/gu;
  function createBoundRawOffsetProjection(textLayer, forSearch) {
    const empty = () => ({ text: '', starts: [], ends: [], mode: 'raw-offset' });
    const items = pdfTextLayerSourceItems.get(textLayer);
    try {
      if (!items || !pdfSourceBindingIsCurrent(textLayer, items)) {
        pdfTextLayerSourceItems.set(textLayer, null);
        return empty();
      }
      const text = [], starts = [], ends = [];
      let previousHasEOL = false;
      for (const item of items) {
        // Reuse whole-item NFKC/control/whitespace handling and its atomic raw
        // offsets, including a grapheme split across multiple real Text nodes.
        // The native page index treats control glyphs as spaces. A single
        // separator in a running footer would otherwise invalidate every
        // match on this page. Preserve UTF-16 positions and leave stored
        // annotation and selection projections on their original mapping.
        const value = forSearch ? item.text.replace(rawOffsetControls, ' ') : item.text;
        const part = createRawOffsetProjection([{ node: item.span, text: value }]);
        if (!part.text) continue;
        const point = (offset, isStart) => {
          let position = 0;
          for (const entry of item.nodes) {
            const next = position + entry.text.length;
            if (entry.text.length && (isStart ? offset < next : offset <= next)) {
              return { node: entry.node, offset: offset - position };
            }
            position = next;
          }
          throw Error('PDF_SOURCE_POINT_UNMAPPED');
        };
        if (text.length) {
          const boundary = point(part.starts[0].offset, true);
          text.push(previousHasEOL ? '\n' : ' ');
          starts.push(boundary); ends.push(boundary);
        }
        for (let index = 0; index < part.text.length; index += 1) {
          text.push(part.text[index]);
          starts.push(point(part.starts[index].offset, true));
          ends.push(point(part.ends[index].offset, false));
        }
        previousHasEOL = item.hasEOL;
      }
      return { text: text.join(''), starts, ends, mode: 'raw-offset' };
    } catch (_) {
      pdfTextLayerSourceItems.set(textLayer, null);
      return empty();
    }
  }

  // Each PDF.js span is an original text item. Virtual whitespace matches the
  // native page index, but is never inserted into PDF.js's positioned DOM.
  function rawOffsetItemPieces(raw) {
    const entries = [];
    // Most PDF runs are printable ASCII. Each unit is already NFKC and one
    // whole grapheme. Leave controls, CRLF and all Unicode to the full path.
    if (/^[\x20-\x7e]+$/u.test(raw)) {
      for (let i = 0; i < raw.length; i++) {
        entries.push({ text: raw[i], start: i, end: i + 1 });
      }
      return entries;
    }
    if (typeof Intl === 'object' && typeof Intl.Segmenter === 'function') {
      const segmenter = new Intl.Segmenter('und', { granularity: 'grapheme' });
      for (const entry of segmenter.segment(raw)) {
        entries.push({ text: entry.segment, start: entry.index,
          end: entry.index + entry.segment.length });
      }
    } else {
      let offset = 0;
      for (const character of raw) {
        const start = offset;
        offset += character.length;
        if (/^\p{M}+$/u.test(character) && entries.length) {
          entries.at(-1).text += character;
          entries.at(-1).end = offset;
        } else entries.push({ text: character, start, end: offset });
      }
    }
    const pieces = entries.map(entry => ({ ...entry,
      text: entry.text.normalize('NFKC').replace(rawOffsetControls, '') }))
      .filter(entry => entry.text);
    const normalizedItem = raw.normalize('NFKC').replace(rawOffsetControls, '');
    return pieces.map(entry => entry.text).join('') === normalizedItem
      ? pieces : [{ text: normalizedItem, start: 0, end: raw.length }];
  }

  function createRawOffsetProjection(segments) {
    const chars = [], starts = [], ends = [];
    let pendingWhitespace = null;
    const emit = (text, node, start, end) => {
      for (let offset = 0; offset < text.length; offset += 1) {
        chars.push(text[offset]);
        starts.push({ node, offset: start });
        ends.push({ node, offset: end });
      }
    };
    for (const segment of segments) {
      const node = segment?.node;
      const raw = String(segment?.text ?? '');
      if (chars.length && !pendingWhitespace) {
        pendingWhitespace = { node, start: 0, end: 0, virtual: true };
      } else if (pendingWhitespace?.virtual) {
        pendingWhitespace = { node, start: 0, end: 0, virtual: true };
      }
      for (const piece of rawOffsetItemPieces(raw)) {
        let normalizedOffset = 0;
        for (const character of piece.text) {
          normalizedOffset += character.length;
          if (/^\s+$/u.test(character)) {
            if (chars.length) {
              if (!pendingWhitespace || pendingWhitespace.virtual ||
                  pendingWhitespace.node !== node) {
                pendingWhitespace = { node, start: piece.start, end: piece.end,
                  virtual: false };
              } else pendingWhitespace.end = piece.end;
            }
            continue;
          }
          if (pendingWhitespace && chars.length) {
            emit(' ', pendingWhitespace.node, pendingWhitespace.start,
              pendingWhitespace.end);
          }
          pendingWhitespace = null;
          const from = normalizedOffset - character.length;
          emit(piece.text.slice(from, normalizedOffset), node, piece.start, piece.end);
        }
      }
    }
    return { text: chars.join(''), starts, ends, mode: 'raw-offset' };
  }

  function createPdfTextProjection(segments = [], options = {}) {
    const mode = options?.mode === 'raw-offset' ? 'raw-offset' : 'selection';
    if (mode === 'raw-offset') return createRawOffsetProjection(segments);
    const chars = [], starts = [], ends = [];
    let whitespace = false;
    for (const segment of segments) {
      const raw = String(segment?.text ?? '');
      let offset = 0;
      for (const character of raw) {
        const start = offset;
        offset += character.length;
        const expanded = character.normalize('NFKC');
        for (const unit of expanded) {
          if (/\s|[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/u.test(unit)) {
            if (chars.length) whitespace = true;
            continue;
          }
          if (whitespace && chars.length) {
            chars.push(' ');
            starts.push({ node: segment.node, offset: start });
            ends.push({ node: segment.node, offset: start });
          }
          whitespace = false;
          // Index by UTF-16 units, as the analysis offsets do.
          for (let i = 0; i < unit.length; i += 1) {
            chars.push(unit[i]);
            starts.push({ node: segment.node, offset: start });
            ends.push({ node: segment.node, offset });
          }
        }
      }
      if (chars.length) whitespace = true;
    }
    return { text: chars.join(''), starts, ends };
  }

  function pdfProjectionRange(projection, annotation, documentObject) {
    const start = Number(annotation?.start), end = Number(annotation?.end);
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 ||
        end <= start || end > projection.text.length ||
        projection.text.slice(start, end) !== annotation.quote) return null;
    if (projection.mode === 'raw-offset') {
      const sameAtomicSource = (left, right) => left >= 0 && right < projection.text.length &&
        projection.starts[left]?.node === projection.starts[right]?.node &&
        projection.starts[left]?.offset === projection.starts[right]?.offset &&
        projection.ends[left]?.node === projection.ends[right]?.node &&
        projection.ends[left]?.offset === projection.ends[right]?.offset;
      if (sameAtomicSource(start - 1, start) || sameAtomicSource(end - 1, end)) return null;
    }
    const from = projection.starts[start], to = projection.ends[end - 1];
    if (!from?.node || !to?.node) return null;
    if (from.node === to.node && to.offset <= from.offset) return null;
    const range = documentObject.createRange();
    range.setStart(from.node, from.offset);
    range.setEnd(to.node, to.offset);
    return range;
  }

  function pdfProjectionSelectionOffsets(projection, range) {
    const validBoundary = (node, offset) => Number.isSafeInteger(offset) && offset >= 0 &&
      (node?.nodeType === 3 ? offset <= String(node.textContent || '').length :
        node?.nodeType === 1 && offset <= Number(node.childNodes?.length));
    if (!projection || typeof projection.text !== 'string' || !projection.text ||
        !Array.isArray(projection.starts) || !Array.isArray(projection.ends) ||
        projection.starts.length !== projection.text.length || projection.ends.length !== projection.text.length ||
        !range?.startContainer || !range?.endContainer || typeof range.comparePoint !== 'function' ||
        !validBoundary(range.startContainer, range.startOffset) ||
        !validBoundary(range.endContainer, range.endOffset) || range.collapsed === true) return null;
    // Chromium can leave a native endpoint at (TextLayer, childIndex), including
    // beside BRs and marked-content wrappers. That is a real DOM boundary, not
    // a request for the beginning/end of the whole page. Compare each original
    // projected source point with the existing Range; never modify Selection.
    const compare = point => {
      if (!validBoundary(point?.node, point?.offset)) throw Error('UNMAPPED_PDF_SOURCE');
      const result = range.comparePoint(point.node, point.offset);
      if (![-1, 0, 1].includes(result)) throw Error('UNMAPPED_PDF_BOUNDARY');
      return result;
    };
    try {
      let startOffset = -1, endOffset = -1;
      for (let index = 0; index < projection.ends.length; index++) {
        const point = projection.ends[index];
        const afterStart = point?.node === range.startContainer
          ? point.offset > range.startOffset : compare(point) >= 0;
        if (afterStart) { startOffset = index; break; }
      }
      for (let index = projection.starts.length - 1; index >= 0; index--) {
        const point = projection.starts[index];
        const beforeEnd = point?.node === range.endContainer
          ? point.offset < range.endOffset : compare(point) <= 0;
        if (beforeEnd) { endOffset = index + 1; break; }
      }
      // A virtual item separator has no selected source glyph. Do not attach
      // leading/trailing separator spaces to an otherwise exact text interval.
      while (startOffset >= 0 && startOffset < endOffset && /\s/u.test(projection.text[startOffset])) startOffset++;
      while (endOffset > startOffset && /\s/u.test(projection.text[endOffset - 1])) endOffset--;
      if (startOffset < 0 || endOffset <= startOffset) return null;
      return { startOffset, endOffset, quote: projection.text.slice(startOffset, endOffset) };
    } catch (_) {
      // A detached/unmapped endpoint must not expand into an entire page quote.
      return null;
    }
  }

  function pinPdfSelectionTextEndpoints(selection, resolveLayer) {
    if (!selection || selection.isCollapsed || selection.rangeCount !== 1 ||
        typeof selection.getRangeAt !== 'function' || typeof selection.setBaseAndExtent !== 'function' ||
        typeof resolveLayer !== 'function') return false;
    try {
      const range = selection.getRangeAt(0);
      if (range.startContainer?.nodeType === 3 && range.endContainer?.nodeType === 3) return false;
      const startLayer = resolveLayer(range.startContainer), endLayer = resolveLayer(range.endContainer);
      if (!startLayer || !endLayer) return false;
      const projections = new Map();
      const mappedEndpoint = (layer, start) => {
        let projection = projections.get(layer);
        if (!projection) { projection = readPdfTextProjection(layer, { mode: 'raw-offset' }); projections.set(layer, projection); }
        const offsets = pdfProjectionSelectionOffsets(projection, range);
        return offsets && (start ? projection.starts[offsets.startOffset] : projection.ends[offsets.endOffset - 1]);
      };
      const from = range.startContainer.nodeType === 3 ? { node: range.startContainer, offset: range.startOffset } : mappedEndpoint(startLayer, true);
      const to = range.endContainer.nodeType === 3 ? { node: range.endContainer, offset: range.endOffset } : mappedEndpoint(endLayer, false);
      if (from?.node?.nodeType !== 3 || to?.node?.nodeType !== 3) return false;
      // Moving the empty endOfContent node makes Chromium change a caret on
      // that node into a layer childOffset. Pin it to the same selected source
      // Text first, so reset cannot change the visible quote or its direction.
      const backward = selection.direction === 'backward' ||
        (selection.direction !== 'forward' && selection.anchorNode === range.endContainer &&
          selection.anchorOffset === range.endOffset &&
          (range.startContainer !== range.endContainer || range.startOffset !== range.endOffset));
      selection.setBaseAndExtent(backward ? to.node : from.node, backward ? to.offset : from.offset,
        backward ? from.node : to.node, backward ? from.offset : to.offset);
      return true;
    } catch (_) {
      // Virtualized/detached pages or unmapped source points stay unchanged.
      return false;
    }
  }

  function readPdfTextProjection(textLayer, options = {}) {
    const mode = options?.mode === 'raw-offset' ? 'raw-offset' : 'selection';
    if (mode === 'raw-offset' && pdfTextLayerSourceItems.has(textLayer)) {
      return createBoundRawOffsetProjection(textLayer, options.forSearch === true);
    }
    const documentObject = textLayer.ownerDocument;
    const spans = [...textLayer.querySelectorAll('span')]
      .filter(span => !span.querySelector('span') && span.textContent &&
        (mode === 'raw-offset' || !span.dataset?.pdfPageFurniture));
    const segments = [];
    for (const span of spans) {
      const walker = documentObject.createTreeWalker(span, 4);
      let node;
      while ((node = walker.nextNode())) segments.push({ node, text: node.textContent });
    }
    return createPdfTextProjection(segments, { mode });
  }

  // This geometry is cached once after mounting a text layer. Live visual
  // feedback uses the browser's one Range.getClientRects() result, never a
  // per-character range walk, and never changes the selected source nodes.
  const layerVisualRows = new WeakMap();
  function buildPdfSelectionVisualRows(rectangles = [], textLayer) {
    const rows = [];
    const paintOrder = (a,b) => verticalOrder({rect:a}, {rect:b}) || a.top-b.top;
    const source = rectangles.map(value => {
      const rect = normalizedRect(value);
      if (!rect || rect.right-rect.left < 0.5) return null;
      // Include narrow standalone letters in horizontal text, but keep
      // vertical axis labels out of the paint rows of neighbouring prose.
      if (rect.bottom-rect.top > (rect.right-rect.left)*2 && !value.horizontal) return null;
      return { ...rect, sourceLineId: value.sourceLineId };
    }).filter(Boolean).sort(paintOrder);
    for (const rect of source) {
      const height = rect.bottom - rect.top;
      const row = rows.find(candidate => {
        if (candidate.sourceLineId !== undefined && rect.sourceLineId !== undefined &&
            candidate.sourceLineId !== rect.sourceLineId) return false;
        const overlap = Math.min(candidate.bottom, rect.bottom) - Math.max(candidate.top, rect.top);
        const gap = Math.max(rect.left - candidate.right, candidate.left - rect.right, 0);
        return overlap >= Math.min(candidate.bottom - candidate.top, height) * 0.4 &&
          gap <= Math.max(2, height * (rect.sourceLineId === undefined ? 0.45 : 1.5));
      });
      if (row) {
        row.left = Math.min(row.left, rect.left); row.right = Math.max(row.right, rect.right);
        row.top = Math.min(row.top, rect.top); row.bottom = Math.max(row.bottom, rect.bottom);
      } else rows.push({ ...rect });
    }
    rows.sort(paintOrder);
    const result = rows.map((row, lineId) => {
      const height = row.bottom - row.top, center = (row.top + row.bottom) / 2;
      let clipTop = row.top - height * 0.25, clipBottom = row.bottom + height * 0.25;
      for (const other of rows) {
        if (other === row) continue;
        const horizontalOverlap = Math.min(row.right, other.right) - Math.max(row.left, other.left);
        if (horizontalOverlap <= 0.25) continue;
        const otherCenter = (other.top + other.bottom) / 2;
        const distance = Math.abs(otherCenter - center);
        const otherHeight = other.bottom - other.top;
        // Apply the same boundary to both rows, even for a heading next to
        // body text. A small clear strip survives fractional zoom/rasterization.
        if (distance < Math.min(height, otherHeight) * 0.42 ||
            distance > Math.max(height, otherHeight) * 3) continue;
        const middle = (center + otherCenter) / 2;
        const halfGap = Math.min(0.75, distance * 0.075);
        if (otherCenter < center) clipTop = Math.max(clipTop, middle + halfGap);
        else clipBottom = Math.min(clipBottom, middle - halfGap);
      }
      return { ...row, lineId, clipTop, clipBottom };
    });
    if (textLayer) layerVisualRows.set(textLayer, result);
    return result;
  }

  function pdfLayerVisualRows(textLayer) {
    return layerVisualRows.get(textLayer) || [];
  }

  function pdfRowForPaint(rect, rows) {
    const center = (rect.top + rect.bottom) / 2;
    let nearest = null;
    let nearestDistance = Infinity;
    for (const row of rows) {
      const height = row.bottom - row.top;
      const distance = Math.abs(center - (row.top + row.bottom) / 2);
      if (distance >= nearestDistance || distance > height * 0.7 ||
          rect.bottom - rect.top > height * 2.5 ||
          rect.right - rect.left > row.right - row.left + Math.max(24, height * 2.8) ||
          Math.min(rect.right, row.right) <= Math.max(rect.left, row.left)) continue;
      nearest = row;
      nearestDistance = distance;
    }
    return nearest;
  }

  function clipPdfAnnotationPaint(rect, rows = []) {
    const row = pdfRowForPaint(rect, rows);
    if (!row) return rect;
    const top = Math.max(rect.top, row.clipTop);
    const bottom = Math.min(rect.bottom, row.clipBottom);
    return bottom > top ? { ...rect, top, bottom } : rect;
  }

  function pdfSelectionVisualRects(rectangles = [], rows = [], { bridgeSpaces = true } = {}) {
    const matched = [];
    for (const value of rectangles) {
      const rect = normalizedRect(value);
      if (!rect) continue;
      const row = pdfRowForPaint(rect, rows);
      if (!row) continue;
      const clipped = normalizedRect({ left: Math.max(rect.left, row.left), right: Math.min(rect.right, row.right),
        top: Math.max(rect.top, row.clipTop), bottom: Math.min(rect.bottom, row.clipBottom) });
      if (clipped) matched.push({ ...clipped, lineId: row.lineId, selection: value.selection });
    }
    matched.sort((left, right) => left.lineId - right.lineId || left.left - right.left);
    const result = [];
    for (const rect of matched) {
      const previous = result.at(-1), row = rows[rect.lineId];
      if (previous && previous.lineId === rect.lineId &&
          rect.left - previous.right <= (bridgeSpaces && previous.selection === rect.selection
            ? Math.max(2, (row.bottom - row.top) * 1.5) : 0)) {
        previous.right = Math.max(previous.right, rect.right);
        previous.top = Math.min(previous.top, rect.top); previous.bottom = Math.max(previous.bottom, rect.bottom);
      } else result.push({ ...rect });
    }
    return result.map(({selection, ...rect}) => rect);
  }

  function pdfProjectionRects(range, pageRect, options = {}) {
    const seen = new Set();
    const startElement = range.startContainer?.nodeType === 1
      ? range.startContainer : range.startContainer?.parentElement;
    const textLayer = startElement?.closest?.('.pdf-native-text-layer');
    const rects = readPdfRangeRects(range, textLayer, options.includeFurniture === true) || [...range.getClientRects()];
    return rects.flatMap(rect => {
      const left = Math.max(pageRect.left, rect.left), top = Math.max(pageRect.top, rect.top);
      const right = Math.min(pageRect.right, rect.right), bottom = Math.min(pageRect.bottom, rect.bottom);
      if (right - left < 0.5 || bottom - top < 0.5) return [];
      const result = { left: left - pageRect.left, top: top - pageRect.top,
        width: right - left, height: bottom - top };
      const key = Object.values(result).map(value => Math.round(value * 10)).join(':');
      if (seen.has(key)) return [];
      seen.add(key);
      return [result];
    });
  }

  // Some PDF producers emit a separate text run for each Han character.
  // Ignore horizontal typesetting gaps only in the search view. Source text,
  // annotation offsets and stored citations must keep their original indices.
  const hanGap = /(?<=\p{Script=Han})\p{Zs}+(?=\p{Script=Han})/gu;
  // Only an isolated fi/fl run is evidence of an internal typesetting gap.
  // A word starting with these letters ("in Figure") keeps its word boundary.
  const ligatureGap = /(?<=[a-z])\p{Zs}+(?=f[il]\p{Zs}+[a-z])|(?<=[a-z]\p{Zs}+f[il])\p{Zs}+(?=[a-z])/gu;
  // Repair a one-sided break only inside a requested ffi/ffl cluster,
  // with a real ligature at the boundary. Never infer it from plain letters.
  const splitCluster = /(?<=f)\p{Zs}+(?=f[il][a-z])|(?<=ff[il])\p{Zs}+(?=[a-z])/gu;
  // A wrapped cell can be consecutive in the PDF stream but separated by
  // other columns in reading order. Keep only the two original spans. Never
  // rewrite the page string, paragraph offsets or selection projection.
  function pdfWrappedCellSearchPairs(content, page) {
    const source = pdfOriginalTextItems.get(content);
    if (!source || page?.rotation !== 0 || page.readingOrderStatus?.inputOrder !== 'reading-order' ||
        !Array.isArray(page.spans) || page.spans.length < 5 || page.spans.length > 4096) return null;
    const pairs = [];
    let byItem, checks = 0;
    for (let i = 1; i < source.length; i++) {
      const upper = source[i - 1], lower = source[i];
      if (!upper.hasEOL || !lower.hasEOL || !upper.text || !lower.text ||
          upper.text.length > 64 || lower.text.length > 64) continue;
      const a = upper.item, b = lower.item;
      const h = a.height;
      if (!(h > 0) || h !== b.height || !a.fontName || a.fontName !== b.fontName ||
          a.dir !== 'ltr' || b.dir !== 'ltr' || !a.transform || !b.transform ||
          a.transform[1] || a.transform[2] || b.transform[1] || b.transform[2] ||
          Math.abs(a.transform[4] - b.transform[4]) > h * .15) continue;
      const step = (a.transform[5] - b.transform[5]) / h;
      if (step < .95 || step > 1.6 || a.width > h * 14 || b.width > h * 14) continue;
      byItem ||= new Map(page.spans.map(span => [content.items[span.sourceOrder], span]));
      const top = byItem.get(a), bottom = byItem.get(b);
      if (!top?.rect || !bottom?.rect || bottom.readingOrder <= top.readingOrder + 1 ||
          !/[a-z]$/i.test(top.text) || !/^[a-z]/.test(bottom.text)) continue;
      // Require separated cells on both sides of the first line. Reject a
      // second row label, overlapping glyphs, and ambiguous continuations.
      if (++checks > 24) break;
      let left = false, right = false, conflict = false;
      const edge = Math.max(top.rect.right, bottom.rect.right);
      for (const span of page.spans) {
        if (!span.rect || span === top || span === bottom) continue;
        const dy = span.rect.bottom - top.rect.bottom;
        if (dy < -.25 * h || dy > (step + .25) * h) continue;
        if (span.rect.left >= edge + h) {
          if (Math.abs(dy) <= .25 * h) right = true;
        } else if (span.rect.right <= top.rect.left - h && Math.abs(dy) <= .25 * h) {
          left = true;
        } else {
          conflict = true;
          break;
        }
      }
      if (!conflict && left && right) pairs.push([top, bottom]);
    }
    return pairs.length ? pairs : null;
  }

  function findPdfTextMatches(text, query, limit = 10000, ligatures = null, cellPairs = null) {
    query = String(query || '').normalize('NFKC').trim().toLowerCase()
      .replace(hanGap, '').replace(ligatureGap, '');
    if (!query || limit <= 0) return [];
    const raw = String(text || '');
    const joinCluster = /ff[il]/u.test(query);
    const joinHan = /\p{Script=Han}/u.test(query);
    // Native pages are usually already NFKC. If folding preserves UTF-16
    // indices, avoid rebuilding two offsets for every character on every key.
    let value = raw.toLowerCase();
    function canJoinCluster(match, starts) {
      const index = match.index;
      const before = value[index - 1] === 'f';
      const position = before ? index + match[0].length : index - 2;
      const glyph = starts ? starts[position] : position;
      if (raw[glyph] !== 'ﬁ' && raw[glyph] !== 'ﬂ' && !ligatures?.has(glyph)) return false;
      // A phrase can contain both a broken cluster and a literal word
      // boundary. Preserve an explicitly requested space in the same context.
      const left = value.slice(Math.max(0, index - (before ? 2 : 4)), index);
      const right = value.slice(index + match[0].length, index + match[0].length + (before ? 3 : 1));
      return !query.includes(left + ' ' + right);
    }
    if (value.length === raw.length && raw.normalize('NFKC') === raw &&
        value.search(ligatureGap) < 0 && (!joinHan || value.search(hanGap) < 0)) {
      if (!joinCluster || !ligatures?.size) return collect(value);
      // For native pages record only the omitted gaps. Hits are ordered and
      // non-overlapping, so each gap is consumed once as offsets advance.
      let compact = '', last = 0, skipped = 0, next = 0;
      const gaps = [];
      for (const match of value.matchAll(splitCluster)) {
        if (!canJoinCluster(match)) continue;
        compact += value.slice(last, match.index);
        gaps.push({ at: compact.length, length: match[0].length });
        last = match.index + match[0].length;
      }
      if (!last) return collect(value);
      function original(index) {
        while (next < gaps.length && gaps[next].at <= index) skipped += gaps[next++].length;
        return index + skipped;
      }
      return collect(compact + value.slice(last), original, index => original(index) + 1);
    }
    const starts = [], ends = [];
    value = '';
    let offset = 0;
    for (const character of raw) {
      const normalized = character.normalize('NFKC').toLowerCase();
      value += normalized;
      // indexOf and DOM Range both use UTF-16 code units, including when
      // normalization expands a glyph or a character occupies two units.
      for (let i=0; i<normalized.length; i++) {
        starts.push(offset);
        ends.push(offset+character.length);
      }
      offset += character.length;
    }
    function omit(gaps, accept) {
      let last = 0, write = 0, compact = '';
      for (const match of value.matchAll(gaps)) {
        if (accept && !accept(match)) continue;
        compact += value.slice(last,match.index);
        for (;last<match.index;last++,write++) {
          starts[write]=starts[last];
          ends[write]=ends[last];
        }
        last += match[0].length;
      }
      if (!last) return;
      value = compact + value.slice(last);
      for (;write<value.length;last++,write++) {
        starts[write]=starts[last];
        ends[write]=ends[last];
      }
    }
    if (joinCluster) omit(splitCluster, match => canJoinCluster(match, starts));
    omit(ligatureGap);
    if (joinHan) omit(hanGap);
    return collect(value, index => starts[index], index => ends[index]);

    function collect(folded, fromOffset, endOffset) {
      const hits = [];
      const pairs = query.includes(' ') && cellPairs?.filter(([top, bottom]) =>
        raw.slice(top.start, top.end) === top.text && raw.slice(bottom.start, bottom.end) === bottom.text);
      for (let start = folded.indexOf(query); start >= 0 && hits.length < limit;
           start = folded.indexOf(query, start + query.length)) {
        const last = start + query.length - 1;
        const from = fromOffset ? fromOffset(start) : start;
        const end = endOffset ? endOffset(last) : last + 1;
        // The two old boundaries lead into other columns. Discard these
        // false phrases before counting them towards the result limit.
        if (pairs && pairs.some(([top, bottom]) =>
          (from < top.end && end > top.end) || (from < bottom.start && end > bottom.start))) continue;
        hits.push({ start: from, end, quote: raw.slice(from, end) });
      }
      if (!pairs?.length) return hits;
      for (const [top, bottom] of pairs) {
        const joined = top.text + ' ' + bottom.text;
        const foldedCell = joined.toLowerCase();
        if (joined.length !== foldedCell.length) continue;
        const seam = top.text.length;
        const at = foldedCell.indexOf(query, Math.max(0, seam + 2 - query.length));
        if (at < 0 || at >= seam) continue;
        const first = { start: top.start + at, end: top.end, quote: top.text.slice(at) };
        const length = at + query.length - seam - 1;
        const second = { start: bottom.start, end: bottom.start + length, quote: bottom.text.slice(0, length) };
        hits.push({ ...first, parts: [first, second] });
      }
      return hits.sort((a,b) => a.start - b.start).slice(0, limit);
    }
  }

  return {
    findPdfTextMatches, pdfWrappedCellSearchPairs,
    createPdfTextSelectionController,
    classifyPdfPageFurnitureSegments,
    createPdfTextProjection,
    bindPdfTextLayerSourceItems, bindPdfTextPaint, pdfTextNodeColors, readPdfTranslationParagraph, readPdfVisualSelection, pdfVisualLineEdge, pdfVisualLineIndex, pdfTranslationPageParagraphs, repairPdfScriptSelection,
    pdfTranslationParagraphKey,
    retainPdfOriginalTextContent,
    readPdfOriginalCrossFormatBlocks, pdfTextContentInSourceOrder,
    createPdfCrossFormatBlockReader,
    readPdfCrossFormatBlocks,
    pdfCrossFormatFragmentRange,
    pdfProjectionSelectionOffsets,
    pinPdfSelectionTextEndpoints,
    markPdfTextLayerFurniture,
    withoutPdfMarginArtifacts,
    orderPdfTextContentForReading,
    mergePdfSelectionRects,
    readPdfRangeRects,
    mergePdfRectsWithTextLayer,
    repairPdfSelectionLineEnd,
    orderPdfTextSegmentsByGeometry,
    reorderPdfTextLayerForReadingOrder,
    pdfProjectionRange,
    readPdfTextProjection,
    pdfProjectionRects,
    buildPdfSelectionVisualRows, pdfLayerVisualRows, coalescePdfVisualRanges, pdfSelectionVisualRects, clipPdfAnnotationPaint
  };
});
