(function attach(root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.SciLLM = Object.assign(root.SciLLM || {}, api);
})(typeof globalThis !== 'undefined' ? globalThis : this, function factory() {
  const geometry = typeof module === 'object' && module.exports
    ? require('./pdf-text-projection.js') : null;
  const pdfGeometry = () => geometry || globalThis.SciLLM;
  const categories = typeof module === 'object' && module.exports ? require('./category-store.js') : null;
  const MAX_PDF_ANCHOR_QUADS = 64;
  const MAX_PDF_COORDINATE = 20000;
  const MAX_PDF_QUOTE_LENGTH = 12000;
  const MAX_PDF_CONTEXT_LENGTH = 240;
  const MAX_PDF_NOTE_LENGTH = 4000;

  function fail(code) {
    const error = new Error(code);
    error.code = code;
    throw error;
  }

  function finiteCoordinate(value) {
    const number = Number(value);
    if (!Number.isFinite(number) || Math.abs(number) > MAX_PDF_COORDINATE) {
      fail('INVALID_PDF_QUAD');
    }
    return Object.is(number, -0) ? 0 : number;
  }

  function normalizePdfQuad(input) {
    if (!input || typeof input !== 'object' || Array.isArray(input)) fail('INVALID_PDF_QUAD');
    const quad = {};
    for (const key of ['x1', 'y1', 'x2', 'y2', 'x3', 'y3', 'x4', 'y4']) {
      quad[key] = finiteCoordinate(input[key]);
    }
    const width = Math.max(quad.x1, quad.x2, quad.x3, quad.x4) -
      Math.min(quad.x1, quad.x2, quad.x3, quad.x4);
    const height = Math.max(quad.y1, quad.y2, quad.y3, quad.y4) -
      Math.min(quad.y1, quad.y2, quad.y3, quad.y4);
    if (width <= 0 || height <= 0) fail('INVALID_PDF_QUAD');
    return quad;
  }

  function normalizeDocumentHash(value) {
    const hash = String(value || '').trim().toLowerCase();
    if (!/^(?:sha256:)?[a-f0-9]{64}$/.test(hash)) fail('INVALID_PDF_DOCUMENT_HASH');
    return hash;
  }

  function comparableDocumentHash(value) {
    return normalizeDocumentHash(value).replace(/^sha256:/, '');
  }

  function normalizePdfAnchor(input) {
    if (!input || typeof input !== 'object' || Array.isArray(input)) fail('INVALID_PDF_ANCHOR');
    if (input.schemaVersion !== undefined && Number(input.schemaVersion) !== 1) {
      fail('UNSUPPORTED_PDF_ANCHOR_SCHEMA');
    }
    if (input.anchorKind !== undefined && input.anchorKind !== 'pdf_quad') {
      fail('INVALID_PDF_ANCHOR_KIND');
    }
    const pageNumber = Number(input.pageNumber);
    if (!Number.isSafeInteger(pageNumber) || pageNumber < 1 || pageNumber > 100000) {
      fail('INVALID_PDF_PAGE');
    }
    const legacyQuads = Array.isArray(input.quads) ? input.quads : null;
    let quadPoints = Array.isArray(input.quadPoints) ? input.quadPoints : null;
    if (quadPoints && input.anchorKind !== 'pdf_quad') fail('INVALID_PDF_ANCHOR_KIND');
    if (!quadPoints && legacyQuads) {
      quadPoints = legacyQuads.flatMap(item => {
        const normalized = normalizePdfQuad(item);
        return ['x1', 'y1', 'x2', 'y2', 'x3', 'y3', 'x4', 'y4']
          .map(key => normalized[key]);
      });
    }
    if (!Array.isArray(quadPoints) || quadPoints.length < 8 || quadPoints.length % 8 !== 0) {
      fail('INVALID_PDF_QUADS');
    }
    if (quadPoints.length > MAX_PDF_ANCHOR_QUADS * 8) fail('PDF_ANCHOR_QUAD_LIMIT');
    const normalizedPoints = [];
    for (let index = 0; index < quadPoints.length; index += 8) {
      const normalized = normalizePdfQuad({
        x1: quadPoints[index], y1: quadPoints[index + 1],
        x2: quadPoints[index + 2], y2: quadPoints[index + 3],
        x3: quadPoints[index + 4], y3: quadPoints[index + 5],
        x4: quadPoints[index + 6], y4: quadPoints[index + 7]
      });
      normalizedPoints.push(normalized.x1, normalized.y1, normalized.x2, normalized.y2,
        normalized.x3, normalized.y3, normalized.x4, normalized.y4);
    }
    const text = (key, limit) => {
      const value = String(input[key] || '');
      if (value.length > limit) fail('INVALID_PDF_ANCHOR_TEXT');
      return value;
    };
    const quote = text('quote', MAX_PDF_QUOTE_LENGTH);
    if (!quote.trim()) fail('INVALID_PDF_ANCHOR_QUOTE');
    const contextHash = String(input.contextHash || '').trim();
    if (!contextHash || contextHash.length > 300) fail('INVALID_PDF_CONTEXT_HASH');
    return {
      schemaVersion: 1,
      anchorKind: 'pdf_quad',
      ...(input.continuousRange === true ? { continuousRange: true } : {}),
      pageNumber,
      documentHash: normalizeDocumentHash(input.documentHash),
      contextHash,
      quote,
      prefix: text('prefix', MAX_PDF_CONTEXT_LENGTH),
      suffix: text('suffix', MAX_PDF_CONTEXT_LENGTH),
      quadPoints: normalizedPoints
    };
  }

  function validViewport(viewport, method) {
    if (!viewport || typeof viewport[method] !== 'function' ||
        !Number.isFinite(Number(viewport.width)) || !Number.isFinite(Number(viewport.height)) ||
        Number(viewport.width) <= 0 || Number(viewport.height) <= 0) {
      fail('INVALID_PDF_VIEWPORT');
    }
    return viewport;
  }

  function clientRectToPdfQuad(rect, { pageRect, viewport } = {}) {
    validViewport(viewport, 'convertToPdfPoint');
    if (!rect || !pageRect) fail('INVALID_CLIENT_RECT');
    const left = Number(rect.left) - Number(pageRect.left);
    const top = Number(rect.top) - Number(pageRect.top);
    const right = Number(rect.right) - Number(pageRect.left);
    const bottom = Number(rect.bottom) - Number(pageRect.top);
    if (![left, top, right, bottom].every(Number.isFinite) || right <= left || bottom <= top) {
      fail('INVALID_CLIENT_RECT');
    }
    const tolerance = 0.5;
    if (left < -tolerance || top < -tolerance || right > Number(viewport.width) + tolerance ||
        bottom > Number(viewport.height) + tolerance) fail('PDF_QUAD_OUT_OF_BOUNDS');
    const [x1, y1] = viewport.convertToPdfPoint(Math.max(0, left), Math.max(0, top));
    const [x2, y2] = viewport.convertToPdfPoint(
      Math.min(Number(viewport.width), right), Math.max(0, top));
    const [x3, y3] = viewport.convertToPdfPoint(
      Math.max(0, left), Math.min(Number(viewport.height), bottom));
    const [x4, y4] = viewport.convertToPdfPoint(
      Math.min(Number(viewport.width), right), Math.min(Number(viewport.height), bottom));
    return normalizePdfQuad({ x1, y1, x2, y2, x3, y3, x4, y4 });
  }

  function projectPdfQuad(input, viewport) {
    validViewport(viewport, 'convertToViewportPoint');
    const quad = normalizePdfQuad(input);
    const points = [
      viewport.convertToViewportPoint(quad.x1, quad.y1),
      viewport.convertToViewportPoint(quad.x2, quad.y2),
      viewport.convertToViewportPoint(quad.x3, quad.y3),
      viewport.convertToViewportPoint(quad.x4, quad.y4)
    ];
    const xs = points.map(point => finiteCoordinate(point[0]));
    const ys = points.map(point => finiteCoordinate(point[1]));
    return {
      left: Math.min(...xs), top: Math.min(...ys),
      right: Math.max(...xs), bottom: Math.max(...ys)
    };
  }

  function createPdfSelectionAnchor(input = {}) {
    const clientRects = Array.isArray(input.clientRects) ? input.clientRects : [];
    if (!clientRects.length) fail('INVALID_CLIENT_RECTS');
    if (clientRects.length > MAX_PDF_ANCHOR_QUADS) fail('PDF_ANCHOR_QUAD_LIMIT');
    const quads = clientRects.map(rect =>
      clientRectToPdfQuad(rect, { pageRect: input.pageRect, viewport: input.viewport }));
    return normalizePdfAnchor({
      schemaVersion: 1,
      anchorKind: 'pdf_quad',
      continuousRange: input.continuousRange,
      pageNumber: input.pageNumber,
      documentHash: input.documentHash,
      contextHash: input.contextHash,
      quote: input.quote,
      prefix: input.prefix,
      suffix: input.suffix,
      quadPoints: quads.flatMap(item => [
        item.x1, item.y1, item.x2, item.y2, item.x3, item.y3, item.x4, item.y4
      ])
    });
  }

  function pdfAnchorMatchesDocument(input, documentHash) {
    try {
      const anchor = normalizePdfAnchor(input);
      return comparableDocumentHash(anchor.documentHash) === comparableDocumentHash(documentHash);
    } catch (_) {
      return false;
    }
  }

  function pdfRequestMatchesDocument({
    currentDocumentHash, currentGeneration, requestDocumentHash, requestGeneration
  } = {}) {
    try {
      const generation = Number(currentGeneration);
      return Number.isSafeInteger(generation) && generation > 0 &&
        Number(requestGeneration) === generation &&
        comparableDocumentHash(currentDocumentHash) === comparableDocumentHash(requestDocumentHash);
    } catch (_) {
      return false;
    }
  }

  function pdfSelectionMutationReady({
    pdfDocumentGeneration, pdfAnchor, documentHash
  } = {}) {
    const generation = Number(pdfDocumentGeneration);
    if (!Number.isSafeInteger(generation) || generation <= 0) return !pdfAnchor;
    return Boolean(pdfAnchor) && pdfAnchorMatchesDocument(pdfAnchor, documentHash);
  }

  function requestPdfSelectionAnchor({ detail, dispatch } = {}) {
    if (!detail || typeof dispatch !== 'function') return null;
    try {
      if (dispatch(detail) === false || !detail.pdfAnchor) return null;
      return normalizePdfAnchor(detail.pdfAnchor);
    } catch (_) {
      return null;
    }
  }

  function normalizePdfAnnotationPublication(annotation) {
    if (!annotation || typeof annotation !== 'object' || Array.isArray(annotation)) {
      fail('INVALID_PDF_ANNOTATION_PUBLICATION');
    }
    const annotationId = String(annotation.annotationId || '').trim();
    if (!/^[A-Za-z0-9][A-Za-z0-9._:-]{0,199}$/.test(annotationId)) {
      fail('INVALID_PDF_ANNOTATION_ID');
    }
    const deletedAt = String(annotation.deletedAt || '').trim();
    const deleted = annotation.deleted === true || Boolean(deletedAt);
    if (deletedAt && (deletedAt.length > 100 || !Number.isFinite(Date.parse(deletedAt)))) {
      fail('INVALID_PDF_ANNOTATION_DELETED_AT');
    }
    const name = String(annotation.categorySnapshot?.name || 'PDF').trim().slice(0, 200);
    const color = String(annotation.categorySnapshot?.color || '#F2D978').trim().toUpperCase();
    if (!name || !/^#[A-F0-9]{6}$/.test(color)) fail('INVALID_PDF_ANNOTATION_CATEGORY');
    const note = String(annotation.note ?? annotation.comment ?? '').slice(0, MAX_PDF_NOTE_LENGTH);
    const suppliedOpacity = annotation.opacity === undefined ? (categories || globalThis.SciLLM).MANUAL_HIGHLIGHT_OPACITY : Number(annotation.opacity);
    if (!Number.isFinite(suppliedOpacity)) fail('INVALID_PDF_ANNOTATION_OPACITY');
    const opacity = annotation.categoryId === null ? 0 : Math.min(1, Math.max(0, suppliedOpacity));
    let pdfAnchor;
    if (annotation.pdfAnchor !== undefined && annotation.pdfAnchor !== null) {
      pdfAnchor = normalizePdfAnchor(annotation.pdfAnchor);
    } else if (!deleted) {
      fail('INVALID_PDF_ANNOTATION_ANCHOR');
    }
    const { selectionGroupId, selectionGroupIndex, selectionGroupSize } = annotation;
    const grouped = typeof selectionGroupId === 'string' && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,199}$/.test(selectionGroupId);
    const indexed = grouped && Number.isSafeInteger(selectionGroupIndex) && selectionGroupIndex >= 0;
    return {
      annotationId,
      ...(grouped ? { selectionGroupId } : {}),
      ...(indexed ? { selectionGroupIndex } : {}),
      ...(indexed && Number.isSafeInteger(selectionGroupSize) && selectionGroupSize > selectionGroupIndex
        ? { selectionGroupSize } : {}),
      ...(annotation.categoryId === null ? { categoryId: null, categorySnapshot: null } : { categorySnapshot: { name, color } }),
      ...(pdfAnchor ? { pdfAnchor } : {}),
      note,
      opacity,
      ...(annotation.deleted === true ? { deleted: true } : {}),
      ...(deletedAt ? { deletedAt } : {})
    };
  }

  function preparePdfAnnotationPublication(records) {
    const prepared = [];
    for (const annotation of Array.isArray(records) ? records : []) {
      try { prepared.push(normalizePdfAnnotationPublication(annotation)); } catch (_) {}
    }
    return prepared;
  }

  function reconcilePdfAnnotationUpdate({
    currentDocumentHash, currentGeneration, eventDocumentHash, eventGeneration, annotations
  } = {}) {
    const source = Array.isArray(annotations) ? annotations : [];
    if (!pdfRequestMatchesDocument({
      currentDocumentHash, currentGeneration,
      requestDocumentHash: eventDocumentHash, requestGeneration: eventGeneration
    })) return { accepted: false, annotations: [], skipped: source.length };
    const accepted = [];
    let skipped = 0;
    for (const annotation of source) {
      try {
        const normalized = normalizePdfAnnotationPublication(annotation);
        if (normalized.pdfAnchor &&
            !pdfAnchorMatchesDocument(normalized.pdfAnchor, currentDocumentHash)) {
          skipped += 1;
          continue;
        }
        accepted.push(normalized);
      } catch (_) {
        skipped += 1;
      }
    }
    return { accepted: true, annotations: accepted, skipped };
  }

  function readPdfTextLayerRange(range, resolveLayer) {
    const ranges = readPdfTextLayerRanges(range, resolveLayer);
    if (!ranges.length || !ranges.every(item =>
      item.layer === ranges[0].layer && item.pageNumber === ranges[0].pageNumber)) return null;
    return ranges.length === 1 ? ranges[0] : null;
  }

  function readPdfTextLayerRanges(range, resolveLayer) {
    if (!range || typeof resolveLayer !== 'function' || typeof range.getClientRects !== 'function') {
      return [];
    }
    const startLayer = resolveLayer(range.startContainer);
    const endLayer = resolveLayer(range.endContainer);
    if (!startLayer || !endLayer) return [];
    const startPage = Number(startLayer.dataset?.pdfPageNumber);
    const endPage = Number(endLayer.dataset?.pdfPageNumber);
    if (![startPage, endPage].every(pageNumber =>
      Number.isSafeInteger(pageNumber) && pageNumber > 0)) return [];

    let layers;
    if (startLayer === endLayer) {
      layers = [startLayer];
    } else {
      const ownerDocument = startLayer.ownerDocument || endLayer.ownerDocument;
      if (!ownerDocument?.querySelectorAll || typeof range.cloneRange !== 'function') return [];
      const minimumPage = Math.min(startPage, endPage);
      const maximumPage = Math.max(startPage, endPage);
      layers = Array.from(ownerDocument.querySelectorAll('.pdf-native-text-layer'))
        .filter(layer => {
          const pageNumber = Number(layer?.dataset?.pdfPageNumber);
          if (!Number.isSafeInteger(pageNumber) || pageNumber < minimumPage ||
              pageNumber > maximumPage) return false;
          try { return range.intersectsNode(layer); } catch (_) { return false; }
        })
        .sort((left, right) =>
          Number(left.dataset?.pdfPageNumber) - Number(right.dataset?.pdfPageNumber));
      if (layers[0] !== startLayer || layers.at(-1) !== endLayer) return [];
    }

    const pageLocalRects = (selectedRange, layer, layerRect) => {
      if (!layerRect ||
          ![layerRect.left, layerRect.top, layerRect.right, layerRect.bottom].every(Number.isFinite) ||
          layerRect.right <= layerRect.left || layerRect.bottom <= layerRect.top) return [];
      const furnitureRects = typeof layer?.querySelectorAll === 'function'
        ? Array.from(layer.querySelectorAll('[data-pdf-page-furniture]'), node =>
          node.getBoundingClientRect?.()).filter(rect => rect &&
          [rect.left, rect.top, rect.right, rect.bottom].every(Number.isFinite) &&
          rect.right > rect.left && rect.bottom > rect.top)
        : [];
      const seen = new Set();
      const leafRects = pdfGeometry()?.readPdfRangeRects?.(selectedRange, layer);
      return Array.from(leafRects || selectedRange.getClientRects()).flatMap(rect => {
        const item = { left: Number(rect.left), top: Number(rect.top),
          right: Number(rect.right), bottom: Number(rect.bottom) };
        if (!Object.values(item).every(Number.isFinite) ||
            item.right <= item.left || item.bottom <= item.top ||
            furnitureRects.some(furniture => item.right > furniture.left &&
              item.left < furniture.right && item.bottom > furniture.top &&
              item.top < furniture.bottom)) return [];
        // PDF.js glyph boxes can extend outside the clipped text layer. Keep
        // only their visible page-local portion; the PDF quad validator stays strict.
        const clipped = {
          left: Math.max(item.left, layerRect.left), top: Math.max(item.top, layerRect.top),
          right: Math.min(item.right, layerRect.right), bottom: Math.min(item.bottom, layerRect.bottom)
        };
        if (clipped.right <= clipped.left || clipped.bottom <= clipped.top) return [];
        const key = [clipped.left, clipped.top, clipped.right, clipped.bottom].join(':');
        if (seen.has(key)) return [];
        seen.add(key);
        return [clipped];
      });
    };

    const selectedTextNodes = (selectedRange, layer) => {
      const ownerDocument = layer.ownerDocument;
      if (!ownerDocument?.createTreeWalker || typeof selectedRange.intersectsNode !== 'function') {
        return [];
      }
      const walker = ownerDocument.createTreeWalker(
        layer, ownerDocument.defaultView?.NodeFilter?.SHOW_TEXT || 4
      );
      const nodes = [];
      let node;
      while ((node = walker.nextNode())) {
        try {
          if (String(node.textContent || '').length &&
              !node.parentElement?.dataset?.pdfPageFurniture &&
              selectedRange.intersectsNode(node)) {
            nodes.push(node);
          }
        } catch (_) { /* Detached PDF.js nodes are ignored. */ }
      }
      return nodes;
    };

    const trimImplicitPageFurniture = (
      selectedRange, layer, layerRect, { trimStart = false, trimEnd = false } = {}
    ) => {
      const layerHeight = Number(layerRect?.height) ||
        Number(layerRect?.bottom) - Number(layerRect?.top);
      if ((!trimStart && !trimEnd) || !(layerHeight > 0) ||
          typeof selectedRange.cloneRange !== 'function') return selectedRange;
      const nodes = selectedTextNodes(selectedRange, layer);
      const entries = nodes.map(node => {
        const rect = node.parentElement?.getBoundingClientRect?.();
        return rect && [rect.left, rect.top, rect.right, rect.bottom].every(Number.isFinite) &&
          rect.right > rect.left && rect.bottom > rect.top ? { node, rect } : null;
      }).filter(Boolean);
      if (entries.length < 2 || entries.length !== nodes.length) return selectedRange;
      const heights = entries.map(item => item.rect.bottom - item.rect.top)
        .sort((left, right) => left - right);
      const medianHeight = heights[Math.floor(heights.length / 2)] || 0;
      const minimumGap = Math.max(12, medianHeight * 2);
      let first = 0;
      let last = entries.length - 1;
      const markedStartBoundary = trimStart &&
        selectedRange.startContainer !== entries[0].node;
      const markedEndBoundary = trimEnd &&
        selectedRange.endContainer !== entries.at(-1).node;
      if (trimStart) {
        let best = null;
        for (let index = 0; index < last; index += 1) {
          const current = entries[index].rect;
          const next = entries[index + 1].rect;
          const gap = next.top - current.bottom;
          const edgeRatio = (current.bottom - layerRect.top) / layerHeight;
          if (edgeRatio <= 0.2 && gap >= minimumGap && (!best || gap > best.gap)) {
            best = { index, gap };
          }
        }
        if (best) first = best.index + 1;
      }
      if (trimEnd) {
        let best = null;
        for (let index = first; index < last; index += 1) {
          const current = entries[index].rect;
          const next = entries[index + 1].rect;
          const gap = next.top - current.bottom;
          const edgeRatio = (next.top - layerRect.top) / layerHeight;
          if (edgeRatio >= 0.82 && gap >= minimumGap && (!best || gap > best.gap)) {
            best = { index, gap };
          }
        }
        if (best) last = best.index;
      }
      if (first === 0 && last === entries.length - 1 &&
          !markedStartBoundary && !markedEndBoundary) return selectedRange;
      if (first > last) return selectedRange;
      try {
        const trimmed = selectedRange.cloneRange();
        const firstNode = entries[first].node;
        const lastNode = entries[last].node;
        if (firstNode !== selectedRange.startContainer) trimmed.setStart(firstNode, 0);
        if (lastNode !== selectedRange.endContainer) {
          trimmed.setEnd(lastNode, String(lastNode.textContent || '').length);
        }
        return trimmed;
      } catch (_) {
        return selectedRange;
      }
    };

    const splitOversizedRange = (selectedRange, layer, layerRect) => {
      const rects = pageLocalRects(selectedRange, layer, layerRect);
      if (rects.length <= MAX_PDF_ANCHOR_QUADS) {
        return [{ range: selectedRange, clientRects: rects, truncated: false }];
      }
      const ownerDocument = layer.ownerDocument;
      if (!ownerDocument?.createTreeWalker || typeof selectedRange.intersectsNode !== 'function') {
        return [];
      }
      const nodes = selectedTextNodes(selectedRange, layer);
      if (!nodes.length) return [];
      const boundary = (candidate, edge) => {
        if (edge === 'start' && candidate === selectedRange.startContainer) {
          return selectedRange.startOffset;
        }
        if (edge === 'end' && candidate === selectedRange.endContainer) {
          return selectedRange.endOffset;
        }
        return edge === 'start' ? 0 : String(candidate.textContent || '').length;
      };
      const makeRange = (first, last) => {
        const candidate = selectedRange.cloneRange();
        candidate.setStart(first, boundary(first, 'start'));
        candidate.setEnd(last, boundary(last, 'end'));
        return candidate;
      };
      const chunks = [];
      let firstIndex = 0;
      for (let index = 0; index < nodes.length; index += 1) {
        const candidate = makeRange(nodes[firstIndex], nodes[index]);
        const candidateRects = pageLocalRects(candidate, layer, layerRect);
        if (candidateRects.length <= MAX_PDF_ANCHOR_QUADS) continue;
        if (index === firstIndex) return [];
        const completeRange = makeRange(nodes[firstIndex], nodes[index - 1]);
        const completeRects = pageLocalRects(completeRange, layer, layerRect);
        chunks.push({ range: completeRange, clientRects: completeRects, truncated: false });
        firstIndex = index;
      }
      const finalRange = makeRange(nodes[firstIndex], nodes.at(-1));
      chunks.push({
        range: finalRange,
        clientRects: pageLocalRects(finalRange, layer, layerRect),
        truncated: false
      });
      return chunks;
    };

    const results = [];
    for (const layer of layers) {
      const pageNumber = Number(layer.dataset?.pdfPageNumber);
      let segmentRange = range;
      if (layers.length > 1) {
        try {
          segmentRange = range.cloneRange();
          if (layer !== startLayer) segmentRange.setStart(layer, 0);
          if (layer !== endLayer) {
            segmentRange.setEnd(layer, Number(layer.childNodes?.length) || 0);
          }
        } catch (_) {
          return [];
        }
      }
      const layerRect = typeof layer.getBoundingClientRect === 'function'
        ? layer.getBoundingClientRect() : null;
      segmentRange = trimImplicitPageFurniture(segmentRange, layer, layerRect, {
        trimStart: layer !== startLayer,
        trimEnd: layer !== endLayer
      });
      const chunks = splitOversizedRange(segmentRange, layer, layerRect);
      if (!chunks.length) return [];
      for (const chunk of chunks) {
        if (!chunk.clientRects.length) continue;
        results.push({ pageNumber, layer, ...chunk });
      }
    }
    return results.length && results[0].pageNumber === startPage &&
      results.at(-1).pageNumber === endPage ? results : [];
  }

  function pickPdfAnnotationHit(elements, pageNumber) {
    return (Array.isArray(elements) ? elements : []).find(element =>
      element?.matches?.('.pdf-native-annotation-hit') &&
      Number(element.closest?.('.pdf-native-page')?.dataset?.pdfPageNumber) ===
        Number(pageNumber)
    ) || null;
  }

  // Older drags saved each word as a separate group member. Join the paint
  // only where both contexts confirm adjacency on a single measured line.
  // Keep the original hit targets, annotation ids and stored quads intact.
  function bridgeLegacySelection(group, visualRows) {
    group.sort((a,b) => a.index - b.index);
    for (let i=1; i<group.length; i++) {
      const a=group[i-1], b=group[i];
      if (a.index+1 !== b.index || a.size !== b.size || a.fill !== b.fill ||
          b.rect.left <= a.rect.right ||
          !a.anchor.suffix.trimStart().startsWith(b.anchor.quote) ||
          !b.anchor.prefix.trimEnd().endsWith(a.anchor.quote)) continue;
      const joined = pdfGeometry()?.pdfSelectionVisualRects?.([a.rect,b.rect], visualRows);
      if (joined?.length !== 1 || joined[0].left > a.rect.left + 1 || joined[0].right < b.rect.right - 1) continue;
      const middle = (b.rect.left+a.rect.right)/2;
      a.hit.style.width = (middle - a.left) + 'px';
      a.hit.style.borderTopRightRadius = a.hit.style.borderBottomRightRadius = '0';
      b.left = middle;
      b.hit.style.left = middle + 'px';
      b.hit.style.width = (b.rect.right - middle) + 'px';
      b.hit.style.borderTopLeftRadius = b.hit.style.borderBottomLeftRadius = '0';
    }
  }

  function noteKey(item) {
    const data = item?.dataset || item;
    return data?.selectionGroupId ? 'group:' + data.selectionGroupId :
      data?.annotationId ? 'annotation:' + data.annotationId : '';
  }

  // Decide ownership from the entire document snapshot, before filtering down
  // to a mounted page. A virtual page appearing must not create another badge.
  function pdfNoteOwners(annotations, hash) {
    const owners = new Map();
    for (const item of annotations) {
      if (!item || item.deleted || item.deletedAt || !String(item.note || '').trim() ||
          !pdfAnchorMatchesDocument(item.pdfAnchor,hash)) continue;
      const key = noteKey(item);
      if (key && !owners.has(key)) owners.set(key,{note:item,end:null});
    }
    if (!owners.size) return owners;
    for (const item of annotations) {
      const owner = owners.get(noteKey(item));
      if (!owner || item.deleted || item.deletedAt || !pdfAnchorMatchesDocument(item.pdfAnchor,hash)) continue;
      const last = owner.end;
      const indexed = Number.isSafeInteger(last?.selectionGroupIndex) && Number.isSafeInteger(item.selectionGroupIndex);
      if (!last || (indexed ? item.selectionGroupIndex > last.selectionGroupIndex :
          item.pdfAnchor.pageNumber >= last.pdfAnchor.pageNumber)) {
        owner.end = item;
        // A legacy group can carry the note text on the first piece alone.
        if (String(item.note || '').trim()) owner.note = item;
      }
    }
    return owners;
  }

  const noteStates = new WeakMap();
  function refreshNoteClasses(doc, state) {
    for (const target of doc.querySelectorAll?.('.pdf-native-annotation-hit,.pdf-native-note-badge') || []) {
      applyNoteClasses(target,state);
    }
  }
  function applyNoteClasses(target,state) {
    const key = noteKey(target);
    target.classList?.toggle('is-note-preview', Boolean(key && key === noteKey(state.hover || state.focus)));
    target.classList?.toggle('is-note-editing', Boolean(key && key === state.editing));
  }
  function noteState(doc) {
    if (!noteStates.has(doc)) {
      const state = {hover:null,focus:null,editing:'',hash:''};
      noteStates.set(doc,state);
      // When a page replaces the button between two pointer events Chromium
      // can omit mouseleave on both nodes. Clear that retained preview too.
      doc.addEventListener?.('pointerover',event=>{
        if (!state.hover || state.hover.contains(event.target)) return;
        state.hover=null;
        refreshNoteClasses(doc,state);
      },true);
      doc.addEventListener?.('brevess:pdf-page-unmounted',event => {
        const page = String(event.detail?.pageNumber);
        if (state.hover?.dataset.pdfPageNumber !== page && state.focus?.dataset.pdfPageNumber !== page) return;
        if (state.hover?.dataset.pdfPageNumber === page) state.hover=null;
        if (state.focus?.dataset.pdfPageNumber === page) state.focus=null;
        refreshNoteClasses(doc,state);
      });
    }
    return noteStates.get(doc);
  }
  function setPdfNoteEditing(doc, annotationOrElement) {
    const state = noteState(doc);
    state.editing = noteKey(annotationOrElement);
    refreshNoteClasses(doc,state);
  }

  const noteTargetSize = 24;
  function placePdfNoteBadge(anchor, viewport, lines, placed) {
    const size = noteTargetSize, pad = 3, step = size + pad;
    const width = Number(viewport.width), height = Number(viewport.height);
    const xMax = Math.max(0,width-size-pad), yMax = Math.max(0,height-size-pad);
    const center = (anchor.top+anchor.bottom)/2;
    const y = Math.max(pad,Math.min(center-size/2,yMax));
    const row = lines.find(r => r.left < anchor.right && r.right > anchor.left &&
      r.top <= center && r.bottom >= center) || anchor;
    const leftColumn = row.right < width*.56 && row.left < width*.3;
    const rightColumn = row.left > width*.44 && row.right > width*.7;
    // Measure the edge of this column from nearby lines, excluding full-width
    // headings and the opposite column. Keep the entire hit target off text.
    const local = lines.filter(r => Math.abs(r.top-center) < Math.max(96,(row.bottom-row.top)*6) &&
      r.left < row.right && r.right > row.left &&
      (!leftColumn || r.right < width*.56) && (!rightColumn || r.left > width*.44));
    const left = local.reduce((v,r)=>Math.min(v,r.left),row.left)-step;
    const right = local.reduce((v,r)=>Math.max(v,r.right),row.right)+pad;
    const intersects = (a,b) => a.right > b.left-1 && a.left < b.right+1 &&
      a.bottom > b.top-1 && a.top < b.bottom+1;
    const box = (x,top) => ({left:x,top,right:x+size,bottom:top+size});
    const free = rect => !placed.some(other=>intersects(rect,other));
    const clear = rect => free(rect) && !lines.some(other=>intersects(rect,other));
    const inPage = x => x >= pad && x <= xMax;
    // Try the exact endpoint once, then stack in the nearest free margin slot.
    const end = box(anchor.right+pad,y);
    if (inPage(end.left) && clear(end)) return end;
    const lanes = [...new Set((leftColumn ? [left,pad,right] : rightColumn ? [right,xMax,left] :
      [right,xMax,left,pad]).filter(inPage))];
    if (!lanes.length) lanes.push(leftColumn ? pad : xMax);
    let fallback;
    for (let distance=0;distance<=height+step;distance+=step) {
      for (const top of distance ? [y+distance,y-distance] : [y]) {
        if (top < pad || top > yMax) continue;
        for (const x of lanes) {
          const rect = box(x,top);
          if (clear(rect)) return rect;
          if (!fallback && free(rect)) fallback=rect;
        }
      }
    }
    // At small zoom the first lane can fill up. Use any remaining clear
    // page margin before accepting a position over an edge-to-edge scan.
    for (let offset=0;offset<=xMax;offset+=step) {
      const x = leftColumn ? pad+offset : xMax-offset;
      if (!inPage(x)) continue;
      for (let top=pad;top<=yMax;top+=step) {
        const rect=box(x,top);
        if (clear(rect)) return rect;
        if (!fallback && free(rect)) fallback=rect;
      }
    }
    return fallback || box(lanes[0],y);
  }

  function appendNoteBadge({layer,annotation,anchor,rect,state,onActivate,bindNoteTooltip}) {
    const doc = layer.ownerDocument;
    const button = doc.createElement('button');
    button.type = 'button';
    button.className = 'pdf-native-note-badge';
    button.dataset.annotationId = annotation.annotationId;
    button.dataset.selectionGroupId = annotation.selectionGroupId || '';
    button.dataset.pdfPageNumber = String(anchor.pageNumber);
    button.dataset.sciPluginUi = '';
    button.setAttribute('data-i18n-ignore','');
    const label = globalThis.SciLLM?.translateInterfaceText?.('编辑备注') || '编辑备注';
    button.setAttribute('aria-label',label + ' · ' + String(annotation.note).slice(0,120));
    button.style.left = rect.left+'px';
    button.style.top = rect.top+'px';
    if (doc.createElementNS) {
      const ns = 'http://www.w3.org/2000/svg';
      const svg = doc.createElementNS(ns,'svg');
      svg.setAttribute('viewBox','0 0 20 20');
      svg.setAttribute('aria-hidden','true');
      const bubble = doc.createElementNS(ns,'path');
      bubble.setAttribute('d','M4 1.5h12a3 3 0 0 1 3 3V12a3 3 0 0 1-3 3H9l-5.5 4v-4A3 3 0 0 1 1 12V4.5a3 3 0 0 1 3-3Z');
      bubble.setAttribute('fill','currentColor');
      const lines = doc.createElementNS(ns,'path');
      lines.setAttribute('d','M5 6.5h10M5 10h7');
      lines.setAttribute('stroke','var(--pdf-note-ink,white)');
      lines.setAttribute('stroke-linecap','round');
      lines.setAttribute('stroke-width','1.65');
      svg.append(bubble,lines);
      button.append(svg);
    }
    if (bindNoteTooltip) bindNoteTooltip(button,()=>annotation);
    else button.title=String(annotation.note);
    function preview(channel,active) {
      if (!active && state[channel] !== button) return;
      state[channel] = active ? button : null;
      refreshNoteClasses(doc,state);
    }
    const rememberPointer = event => { state.pointer = {x:event.clientX,y:event.clientY}; };
    button.addEventListener('mouseenter',event=>{ rememberPointer(event); preview('hover',true); });
    button.addEventListener('mousemove',rememberPointer);
    button.addEventListener('mouseleave',()=>preview('hover',false));
    button.addEventListener('focus',()=>preview('focus',button.matches(':focus-visible')));
    button.addEventListener('blur',()=>preview('focus',false));
    button.addEventListener('click',event=>{
      event.preventDefault();
      event.stopPropagation();
      const temporary = state.hover !== button && state.focus !== button;
      if (temporary) preview('focus',true);
      onActivate?.({annotationId:annotation.annotationId,documentHash:anchor.documentHash},button);
      if (temporary) preview('focus',false);
    });
    applyNoteClasses(button,state);
    layer.appendChild(button);
    return button;
  }

  function syncPdfAnnotationOverlay({
    layer, annotations = [], pageNumber, viewport, documentHash, onActivate, bindNoteTooltip, textLayer, visualRows = []
  } = {}) {
    if (!layer?.ownerDocument?.createElement || typeof layer.replaceChildren !== 'function') {
      fail('INVALID_PDF_ANNOTATION_LAYER');
    }
    const doc = layer.ownerDocument, state = noteState(doc);
    if (state.hash && state.hash !== documentHash) {
      state.editing = '';
      state.hover = state.focus = null;
    }
    state.hash = documentHash;
    const hoverKey = state.hover && layer.contains?.(state.hover) ? noteKey(state.hover) : '';
    const focusKey = state.focus && layer.contains?.(state.focus) ? noteKey(state.focus) : '';
    if (hoverKey) state.hover=null;
    if (focusKey) state.focus=null;
    layer.replaceChildren();
    let rendered = 0;
    let skipped = 0;
    const legacyGroups = new Map();
    const records = Array.isArray(annotations) ? annotations : [];
    const owners = pdfNoteOwners(records,documentHash);
    const badges = [], fragments = [];
    for (const annotation of records) {
      if (annotation?.deleted === true || annotation?.deletedAt) {
        skipped += 1;
        continue;
      }
      const pdfAnchor = annotation?.pdfAnchor;
      if (!pdfAnchorMatchesDocument(pdfAnchor, documentHash) ||
          Number(pdfAnchor?.pageNumber) !== Number(pageNumber)) {
        skipped += 1;
        continue;
      }
      const normalized = normalizePdfAnchor(pdfAnchor);
      const projected = [];
      for (let offset = 0; offset < normalized.quadPoints.length; offset += 8) {
        const item = {
          x1: normalized.quadPoints[offset], y1: normalized.quadPoints[offset + 1],
          x2: normalized.quadPoints[offset + 2], y2: normalized.quadPoints[offset + 3],
          x3: normalized.quadPoints[offset + 4], y3: normalized.quadPoints[offset + 5],
          x4: normalized.quadPoints[offset + 6], y4: normalized.quadPoints[offset + 7]
        };
        projected.push(projectPdfQuad(item, viewport));
      }
      const rects = projected.length === 1 ? projected : pdfGeometry()?.mergePdfRectsWithTextLayer?.(
        projected, textLayer, textLayer?.getBoundingClientRect?.()
      ) || projected;
      const noteOnly = annotation.categoryId === null;
      const fill = noteOnly ? 'transparent' : (categories || globalThis.SciLLM).manualHighlightColor(annotation.categorySnapshot?.color);
      for (const [quadIndex, originalRect] of rects.entries()) {
        // Stored PDF quads remain full fidelity. Fit only their painted area
        // to this zoom level and this text layer's actual line spacing.
        const rect = pdfGeometry()?.clipPdfAnnotationPaint?.(originalRect, visualRows) || originalRect;
        const hit = layer.ownerDocument.createElement('button');
        hit.type = 'button';
        hit.className = noteOnly ? 'pdf-native-annotation-hit sci-note-only' : 'pdf-native-annotation-hit';
        hit.dataset.annotationId = String(annotation.annotationId || '');
        hit.dataset.selectionGroupId = annotation.selectionGroupId || '';
        applyNoteClasses(hit,state);
        hit.dataset.pdfQuadIndex = String(quadIndex);
        hit.dataset.categoryColor = noteOnly ? '' : String(annotation.categorySnapshot?.color || '#F2D978');
        hit.style.left = `${rect.left}px`;
        hit.style.top = `${rect.top}px`;
        hit.style.width = `${rect.right - rect.left}px`;
        hit.style.height = `${rect.bottom - rect.top}px`;
        if (visualRows.length && !noteOnly && !normalized.continuousRange && rects.length === 1 &&
            annotation.selectionGroupId && Number.isSafeInteger(annotation.selectionGroupIndex)) {
          const key = annotation.selectionGroupId;
          if (!legacyGroups.has(key)) legacyGroups.set(key, []);
          legacyGroups.get(key).push({ index:annotation.selectionGroupIndex, size:annotation.selectionGroupSize,
            fill, hit, rect, left:rect.left, anchor:normalized });
        }
        hit.style.setProperty?.('--sci-manual-color', fill);
        const t = value => globalThis.SciLLM?.translateInterfaceText?.(value) || value;
        hit.setAttribute('data-i18n-ignore', '');
        if (bindNoteTooltip && annotation.note) bindNoteTooltip(hit, () => annotation);
        else hit.title = String(annotation.note || annotation.categorySnapshot?.name || t('PDF 高亮'));
        hit.setAttribute('aria-label',
          noteOnly ? t('仅备注') + ' · ' + normalized.quote.slice(0, 100) : t(`${annotation.categorySnapshot?.name || 'PDF'}高亮：${normalized.quote.slice(0, 100)}`));
        hit.addEventListener('click', event => {
          event.preventDefault?.();
          event.stopPropagation?.();
          onActivate?.({
            annotationId: String(annotation.annotationId || ''),
            documentHash: normalized.documentHash
          }, hit);
        });
        layer.appendChild(hit);
        fragments.push(rect);
        rendered += 1;
      }
      const owner = owners.get(noteKey(annotation));
      if (owner?.end === annotation && rects.length) {
        badges.push({annotation:owner.note,anchor:normalized,end:projected.at(-1)});
        owners.delete(noteKey(annotation));
      }
    }
    for (const group of legacyGroups.values()) bridgeLegacySelection(group, visualRows);
    const placed = [];
    const lines = visualRows.length ? visualRows : fragments;
    for (const {annotation,anchor,end} of badges) {
      const rect = placePdfNoteBadge(end,viewport,lines,placed);
      placed.push(rect);
      const target = appendNoteBadge({layer,annotation,anchor,rect,state,onActivate,bindNoteTooltip});
      if (focusKey === noteKey(annotation)) {
        target.focus?.({preventScroll:true});
        if (doc.activeElement === target) state.focus=target;
      }
      // Chromium can defer :hover until a later frame after replaceChildren.
      // Recheck the real pointer position, never follow a relocated badge.
      if (hoverKey === noteKey(annotation) && state.pointer &&
          doc.elementFromPoint?.(state.pointer.x,state.pointer.y) === target) state.hover=target;
    }
    if (hoverKey || focusKey) refreshNoteClasses(doc,state);
    return { rendered, skipped };
  }

  return {
    MAX_PDF_ANCHOR_QUADS,
    MAX_PDF_QUOTE_LENGTH,
    MAX_PDF_CONTEXT_LENGTH,
    MAX_PDF_NOTE_LENGTH,
    normalizePdfQuad,
    normalizePdfAnchor,
    clientRectToPdfQuad,
    projectPdfQuad,
    createPdfSelectionAnchor,
    pdfAnchorMatchesDocument,
    pdfRequestMatchesDocument,
    pdfSelectionMutationReady,
    requestPdfSelectionAnchor,
    normalizePdfAnnotationPublication,
    preparePdfAnnotationPublication,
    reconcilePdfAnnotationUpdate,
    readPdfTextLayerRange,
    readPdfTextLayerRanges,
    pickPdfAnnotationHit,
    setPdfNoteEditing,
    placePdfNoteBadge,
    syncPdfAnnotationOverlay
  };
});
