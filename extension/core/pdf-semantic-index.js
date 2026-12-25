(function attach(root, factory) {
  const dependency = typeof module === 'object' && module.exports
    ? { ...require('./pdf-heading-extractor.js'), ...require('./pdf-text-projection.js'),
        ...require('./paper-reading.js') } : root.SciLLM;
  const api = factory(dependency);
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.SciLLM = Object.assign(root.SciLLM || {}, api);
})(typeof globalThis !== 'undefined' ? globalThis : this, function factory(dependency = {}) {
  const SCHEMA_VERSION = 3;
  const PDF_SEMANTIC_INDEX_ALGORITHM_VERSION = 15;
  function pdfWrapFragment(text, includeDigits = false) {
    const value = String(text);
    if (!value.endsWith('-')) return '';
    const end = value.length - 1;
    let start = end;
    const allowed = includeDigits ? /^[\p{L}\p{M}\d]$/u : /^[\p{L}\p{M}]$/u;
    while (start > 0) {
      const low = value.charCodeAt(start - 1);
      const high = start > 1 ? value.charCodeAt(start - 2) : 0;
      const width = low >= 0xDC00 && low <= 0xDFFF && high >= 0xD800 && high <= 0xDBFF ? 2 : 1;
      if (!allowed.test(value.slice(start - width, start))) break;
      start -= width;
    }
    return value.slice(start, end);
  }
  const isPdfCompoundWrapPrefix = text => {
    const fragment = pdfWrapFragment(text, true);
    return /\p{L}/u.test(fragment) && ((/^[\p{Lu}\d]+$/u.test(fragment) &&
      (fragment.match(/\p{Lu}/gu) || []).length >= 2) || /\d/u.test(fragment) ||
      /^(?:non|anti|pre|post|multi)$/iu.test(fragment));
  };
  const joinsBrokenWord = text => {
    const fragment = pdfWrapFragment(text);
    return Boolean(fragment) && !isPdfCompoundWrapPrefix(text);
  };
  const canonicalHash = value => String(value || '').trim().toLowerCase()
    .replace(/^sha256:/u, '');

  function deepFreeze(value) {
    if (!value || typeof value !== 'object' || Object.isFrozen(value)) return value;
    for (const nested of Object.values(value)) {
      if (nested && typeof nested === 'object') deepFreeze(nested);
    }
    return Object.freeze(value);
  }

  function fnv64(value) {
    // The same UTF-8 FNV-1a identifier, in two unsigned 32-bit words.
    // 0x100000001b3 = 2^40 + 435. Each low-word product is below
    // 2^41, so its carry is exact without a BigInt allocation per byte.
    const bytes = new TextEncoder().encode(String(value));
    let high = 0xcbf29ce4, low = 0x84222325;
    for (let i = 0; i < bytes.length; i++) {
      low = (low ^ bytes[i]) >>> 0;
      const product = low * 435;
      const carry = Math.floor(product / 0x100000000);
      high = (Math.imul(high, 435) + (low << 8) + carry) >>> 0;
      low = product >>> 0;
    }
    return high.toString(16).padStart(8, '0') + low.toString(16).padStart(8, '0');
  }

  function normalizePdfTextWithOffsets(value) {
    const rawText = String(value || '');
    const output = [];
    const rawToNormalized = new Array(rawText.length + 1).fill(null);
    const normalizedToRawStart = [];
    const normalizedToRawEnd = [];
    let pendingWhitespace = null;
    const emit = (text, rawStart, rawEnd) => {
      const normalizedStart = output.length;
      for (let offset = 0; offset < text.length; offset += 1) {
        output.push(text[offset]);
        normalizedToRawStart.push(rawStart);
        normalizedToRawEnd.push(rawEnd);
      }
      if (rawToNormalized[rawStart] === null) rawToNormalized[rawStart] = normalizedStart;
      for (let boundary = rawStart + 1; boundary < rawEnd; boundary += 1) {
        rawToNormalized[boundary] = normalizedStart;
      }
      rawToNormalized[rawEnd] = output.length;
    };
    const segments = typeof dependency.segmentPdfGraphemes === 'function'
      ? dependency.segmentPdfGraphemes(rawText)
      : (() => { const items = []; let index = 0; for (const segment of rawText) {
        items.push({ segment, index }); index += segment.length; } return items; })();
    rawToNormalized[0] = 0;
    for (let segmentIndex = 0; segmentIndex < segments.length; segmentIndex += 1) {
      const entry = segments[segmentIndex];
      const index = entry.index;
      const end = index + entry.segment.length;
      const dehyphenation = entry.segment === '-' && !pendingWhitespace && joinsBrokenWord(`${output.join('')}-`) &&
        /\p{L}\p{M}*$/u.test(output.join('')) &&
        rawText.slice(end).match(/^(?:\r\n|\r|\n)(?=\p{Ll})/u);
      if (dehyphenation) {
        const removedEnd = end + dehyphenation[0].length;
        for (let cursor = index; cursor <= removedEnd; cursor += 1) {
          rawToNormalized[cursor] = output.length;
        }
        while (segments[segmentIndex + 1] &&
          segments[segmentIndex + 1].index < removedEnd) segmentIndex += 1;
        pendingWhitespace = null;
        continue;
      }
      if (/^\s+$/u.test(entry.segment)) {
        if (/[\r\n]/u.test(entry.segment) && output.at(-1) === '-' && isPdfCompoundWrapPrefix(output.join('')) &&
            /^[\p{L}\d]/u.test(rawText.slice(end))) {
          for (let cursor = index; cursor <= end; cursor += 1) rawToNormalized[cursor] = output.length;
          continue;
        }
        pendingWhitespace ||= { start: index, end };
        pendingWhitespace.end = end;
        continue;
      }
      if (pendingWhitespace) {
        if (output.length) emit(' ', pendingWhitespace.start, pendingWhitespace.end);
        else for (let cursor = pendingWhitespace.start; cursor <= pendingWhitespace.end; cursor += 1) {
          rawToNormalized[cursor] = 0;
        }
      }
      pendingWhitespace = null;
      emit(entry.segment.normalize('NFKC'), index, end);
    }
    if (pendingWhitespace) {
      for (let cursor = pendingWhitespace.start;
        cursor <= pendingWhitespace.end; cursor += 1) {
        rawToNormalized[cursor] = output.length;
      }
    }
    for (let cursor = 0; cursor < rawToNormalized.length; cursor += 1) {
      if (rawToNormalized[cursor] === null) {
        rawToNormalized[cursor] = cursor ? rawToNormalized[cursor - 1] : 0;
      }
    }
    return { rawText, normalizedText: output.join(''), rawToNormalized,
      normalizedToRawStart, normalizedToRawEnd };
  }

  function rawRangeToNormalized(projection, start, end) {
    const length = projection?.rawText?.length || 0;
    const from = Math.max(0, Math.min(length, Math.floor(Number(start) || 0)));
    const to = Math.max(from, Math.min(length, Math.floor(Number(end) || 0)));
    return { start: projection.rawToNormalized[from], end: projection.rawToNormalized[to] };
  }

  function normalizedRangeToRaw(projection, start, end) {
    const length = projection?.normalizedText?.length || 0;
    const from = Math.max(0, Math.min(length, Math.floor(Number(start) || 0)));
    const to = Math.max(from, Math.min(length, Math.floor(Number(end) || 0)));
    if (from === to) {
      const boundary = from === length ? projection.rawText.length
        : projection.normalizedToRawStart[from] || 0;
      return { start: boundary, end: boundary };
    }
    return { start: projection.normalizedToRawStart[from],
      end: projection.normalizedToRawEnd[to - 1] };
  }

  function pdfSemanticCacheKey(input = {}) {
    const documentHash = canonicalHash(input.documentHash);
    const revision = String(input.revision ?? '0');
    const pages = (Array.isArray(input.pages) ? input.pages : []).map(page => ({
      pageNumber: Math.max(1, Math.floor(Number(page.pageNumber) || 1)),
      text: String(page.text || ''), pageWidth: Number(page.pageWidth) || null,
      pageHeight: Number(page.pageHeight) || null, view: page.view || null,
      rotate: Number(page.rotate) || 0,
      spans: (Array.isArray(page.spans) ? page.spans : []).map(span => ({
        text: String(span?.text || ''), start: Number(span?.start), end: Number(span?.end),
        fontSize: Number(span?.fontSize) || null, fontName: String(span?.fontName || ''),
        ...(span?.physicalBreakBefore === true ? { physicalBreakBefore: true } : {}),
        bold: span?.bold === true, rect: span?.rect ? {
          left: Number(span.rect.left), top: Number(span.rect.top),
          right: Number(span.rect.right), bottom: Number(span.rect.bottom)
        } : null,
        quadPoints: Array.isArray(span?.quadPoints) ? span.quadPoints.map(Number) : null
      }))
    })).sort((left, right) => left.pageNumber - right.pageNumber);
    const outline = (Array.isArray(input.outline) ? input.outline : []).map(item => ({
      title: String(item?.title || '').normalize('NFKC').replace(/\s+/gu, ' ').trim(),
      outlinePath: Array.isArray(item?.outlinePath) ? item.outlinePath : null,
      destinationKind: String(item?.destinationKind || ''),
      targetLeft: typeof item?.targetLeft === 'number' && Number.isFinite(item.targetLeft)
        ? item.targetLeft : null,
      pageNumber: Number(item?.pageNumber) || null,
      level: Number(item?.level) || null, targetTop: Number.isFinite(Number(item?.targetTop))
        && item?.targetTop !== null && item?.targetTop !== undefined ? Number(item.targetTop) : null
    }));
    return `pdf-semantic-v${SCHEMA_VERSION}:${documentHash}:${revision}:${fnv64(JSON.stringify({
      textProjectionRevision: PDF_SEMANTIC_INDEX_ALGORITHM_VERSION, pages, outline,
      ...(input.outlineAdjustments?.length ? {outlineAdjustments:input.outlineAdjustments} : {})
    }))}`;
  }

  function pdfSemanticProvenanceKey(input = {}) {
    const documentHash = canonicalHash(input?.document?.documentHash || input.documentHash);
    const revision = Number(input?.document?.revision ?? input.revision) || 0;
    const mappings = (Array.isArray(input.mappings) ? input.mappings : []).map(mapping => ({
      pageNumber: Number(mapping?.pageNumber) || 0,
      rawText: String(mapping?.rawText || '')
    }));
    const paragraphs = (Array.isArray(input.paragraphs) ? input.paragraphs : []).map(paragraph => ({
      paragraphId: String(paragraph?.paragraphId || ''),
      order: Number(paragraph?.order) || 0,
      sectionId: paragraph?.sectionId === null ? null : String(paragraph?.sectionId || ''),
      ...(input.algorithmVersion>=8?{referenceEntry:paragraph?.referenceEntry===true,
        referenceEntryNumber:paragraph?.referenceEntryNumber??null}:{}),
      normalizedText: String(paragraph?.normalizedText || ''),
      ranges: (Array.isArray(paragraph?.ranges) ? paragraph.ranges : []).map(range => ({
        pageNumber: Number(range?.pageNumber) || 0,
        start: Number(range?.start), end: Number(range?.end)
      })),
      rawQuoteByPage: (Array.isArray(paragraph?.rawQuoteByPage)
        ? paragraph.rawQuoteByPage : []).map(range => ({
        pageNumber: Number(range?.pageNumber) || 0,
        start: Number(range?.start), end: Number(range?.end), quote: String(range?.quote || '')
      })),
      positionRuns: (Array.isArray(paragraph?.positionRuns) ? paragraph.positionRuns : [])
        .map(run => ({
          normalizedStart: Number(run?.normalizedStart),
          normalizedEnd: Number(run?.normalizedEnd),
          pageNumber: run?.pageNumber === null ? null : Number(run?.pageNumber),
          rawStart: run?.rawStart === null ? null : Number(run?.rawStart),
          rawEnd: run?.rawEnd === null ? null : Number(run?.rawEnd),
          kind: String(run?.kind || '')
        }))
    }));
    const sections = (Array.isArray(input.sections) ? input.sections : []).map((section, order) => ({
      sectionId: section?.sectionId,
      level: section?.level,
      source: section?.source,
      headingId: section?.headingId,
      parentSectionId: section?.parentSectionId,
      childSectionIds: Array.isArray(section?.childSectionIds)
        ? [...section.childSectionIds] : section?.childSectionIds,
      paragraphIds: Array.isArray(section?.paragraphIds)
        ? [...section.paragraphIds] : section?.paragraphIds,
      order
    }));
    const payload = { cacheKey: String(input.cacheKey || ''), mappings, paragraphs, sections,
      algorithmVersion: input.algorithmVersion,
      headings: input.headings || [], outlineEntries: input.headingDiagnostics?.outlineEntries || [] };
    if (input.algorithmVersion >= 6) payload.layoutDiagnostics = input.layoutDiagnostics || null;
    if (input.algorithmVersion >= 7) {
      payload.sourceGeometry=input.sourceGeometry || [];
      payload.projectedGeometry = (input.spans || []).map(span => ({
        paragraphId: span.paragraphId, pageNumber: span.pageNumber,
        start: span.start, end: span.end, rawText: span.rawText, geometry: span.geometry
      }));
    }
    return `pdf-semantic-provenance-v1:${documentHash}:${revision}:${fnv64(JSON.stringify(payload))}`;
  }

  function pdfSemanticParagraphId(documentHash, revision, ranges) {
    return `pdf-paragraph:${fnv64(`${canonicalHash(documentHash)}:${revision}:${JSON.stringify(ranges)}`)}`;
  }

  function periodIsProtected(text, index, sentenceStart) {
    const previous = text[index - 1] || '';
    const next = text[index + 1] || '';
    if (/[\p{L}\d]/u.test(previous) && /[\p{L}\d]/u.test(next)) return true;
    const context = text.slice(Math.max(sentenceStart, index - 24), index + 1);
    if (/(?:\b(?:Dr|Mr|Mrs|Ms|Prof|Fig|Figs|Eq|Eqs|Ref|Refs|vs)|\b(?:e\.g|i\.e|et\s+al))\.$/iu
      .test(context)) return true;
    if (/\b(?:U\.S|U\.K)\.$/u.test(context)) {
      const following = text.slice(index + 1).match(/^\s*([^\s])/u)?.[1] || '';
      return !following || /^[\p{Ll}\d,;:)]/u.test(following);
    }
    if (/\bNos?\.$/iu.test(context) && /^\s*\d/u.test(text.slice(index + 1))) return true;
    return false;
  }

  function splitSentenceRanges(text) {
    const ranges = [];
    let start = 0;
    for (let index = 0; index < text.length; index += 1) {
      const character = text[index];
      if (!/[.!?。！？]/u.test(character)) continue;
      if (character === '.' && periodIsProtected(text, index, start)) continue;
      let end = index + 1;
      while (/[)\]}'”’」』]/u.test(text[end] || '')) end += 1;
      const normalizedStart = text.slice(start, end).search(/\S/u);
      const actualStart = normalizedStart < 0 ? end : start + normalizedStart;
      if (end > actualStart) ranges.push({ start: actualStart, end });
      start = end;
      while (/\s/u.test(text[start] || '')) start += 1;
      index = start - 1;
    }
    if (start < text.length) {
      const offset = text.slice(start).search(/\S/u);
      if (offset >= 0) ranges.push({ start: start + offset, end: text.length });
    }
    return ranges;
  }

  function combinedLineRect(page, start, end) {
    const rects = (Array.isArray(page.spans) ? page.spans : []).filter(span =>
      Number(span?.end) > start && Number(span?.start) < end && span.rect)
      .map(span => span.rect).filter(rect => [rect.left, rect.top, rect.right, rect.bottom]
        .map(Number).every(Number.isFinite));
    if (!rects.length) return null;
    return { left: Math.min(...rects.map(rect => Number(rect.left))),
      top: Math.min(...rects.map(rect => Number(rect.top))),
      right: Math.max(...rects.map(rect => Number(rect.right))),
      bottom: Math.max(...rects.map(rect => Number(rect.bottom))) };
  }

  function parentheticalContinuation(text) {
    // A numbered item or reference can start an unrelated list.
    if (/^(?:\[\d+\]|\(\d+\))\s+\p{Lu}/u.test(text)) return false;
    return /^(?:\[[\d, –-]{1,20}\]|\((?:\d{1,4}|\d{1,3}\s*%|[\p{L}\d][\p{L}\d ,.'–-]{1,100})\))/u.test(text);
  }

  function columnContinuationEvidence(page, previous, current, previousText, currentText, captionFlow = false, terminalFlow = false) {
    const a = previous?.rect, b = current?.rect;
    const width = pageDimensions(page).width;
    if (!a || !b || !(width > 0) || previous.standalone || current.standalone || current.hanging) return false;
    const height = a.bottom - a.top, nextHeight = b.bottom - b.top;
    const value = currentText.trim();
    const glossary = /;\s*[A-Z\d-]{2,10}:\s*[^;]+;$/u.test(previousText.trim()) &&
      /^[A-Z\d-]{2,10}:\s+\p{L}/u.test(value);
    const splitCitation = /\b(?:Supplementary|Supplemental|Extended Data)$/u.test(previousText.trim()) &&
      /^(?:Table|Fig\.?)\s+\d+\)/u.test(value);
    const address = /\b(?:Inc|Co|Corp|Ltd|LLC)\.$/u.test(previousText.trim()) &&
      /^\([\p{Lu}][^()]{1,48}, [A-Z]{2,3}(?:, [A-Z]{2,3})?\)/u.test(value);
    const formula = /:$/.test(value) && /^(?:and\s+\p{L}|calculated by the formula)/iu.test(value) &&
      /\b(?:formula|equation|calculated|weighted)\b/iu.test(previousText);
    const shortTail = /^\p{Ll}.{10,65}[.!?]$/u.test(value) && b.right - b.left >= width * 0.13;
    if (!(height > 0) || nextHeight < height * 0.7 || nextHeight > height * 1.4 ||
        b.left - a.left <= 80 || b.top >= a.top - height * 2 ||
        a.right - a.left < width * 0.25 || (!shortTail && !formula && b.right - b.left < width * 0.2) ||
        (!terminalFlow && !glossary && !address && /[.!?。！？:;][)\]}'”’」』]*$/u.test(previousText.trim())) ||
        (!/^(?:[\p{L}\d]|\((?:fig(?:ure)?s?\.?|table)\s)/iu.test(value) && !parentheticalContinuation(value)) ||
        (/^(?:fig(?:ure)?|table)\s*(?:s\s*)?\d/iu.test(previousText.trim()) &&
          !/^(?:figure|table)\s+\d+[a-z]?\s+(?:shows|presents|summarizes)\b/iu.test(previousText.trim())) ||
        (!splitCitation && /^(?:fig(?:ure)?|table)\s*(?:s\s*)?\d/iu.test(value))) return false;
    const broad = (page.spans || []).filter(span => span.rect && span.end > span.start &&
      span.rect.right - span.rect.left >= width * 0.25 &&
      span.rect.right - span.rect.left <= width * 0.55 &&
      span.rect.bottom - span.rect.top >= height * 0.7 &&
      span.rect.bottom - span.rect.top <= height * 1.4);
    const left = broad.filter(span => span.rect.right < b.left + height);
    const right = broad.filter(span => span.rect.left > a.right - height);
    if (left.length < 3 || right.length < 3) return false;
    const quantile = (values, fraction) => values.sort((x, y) => x - y)[Math.floor((values.length - 1) * fraction)];
    const columnEnd = quantile(left.map(span => span.rect.right), 0.8);
    const columnStart = quantile(right.map(span => span.rect.left), 0.2);
    const endsWithConnector = /\b(?:to|the|in|of|and|with|for|from)$/iu.test(previousText.trim()) && /^\p{Ll}/u.test(value);
    return a.right >= columnEnd - height * (captionFlow || endsWithConnector ? 2.5 : 1.5) &&
      Math.abs(b.left - columnStart) <= Math.max(3, height * 0.6);
  }

  function terminalColumnContinuationEvidence(page,previous,current,previousText,currentText) {
    if (!/[.!?。！？][)\]}'”’」』]*$/u.test(previousText.trim()) ||
        !/^\p{Lu}/u.test(currentText.trim()) ||
        !columnContinuationEvidence(page,previous,current,previousText,currentText,false,true)) return false;
    const h=previous.rect.bottom-previous.rect.top,b=current.rect;
    // An observed first-line indent in this same column distinguishes new
    // paragraphs from an unindented continuation, even at a sentence boundary.
    return (page.spans || []).some(span=>span.rect &&
      span.rect.top>b.top+h && span.rect.top<b.top+h*20 &&
      span.rect.left-b.left>h*.7 && span.rect.left-b.left<h*3 &&
      span.rect.right-span.rect.left>pageDimensions(page).width*.2 &&
      span.rect.bottom-span.rect.top>=h*.75 && span.rect.bottom-span.rect.top<=h*1.3 &&
      /^\p{Lu}/u.test(page.text.slice(span.start,span.end).trim()) &&
      /[.!?。！？][)\]}'”’」』]*$/u.test(page.text.slice(0,span.start).trim()));
  }

  function flowFurnitureRangeIsValid(range, pageText) {
    const r=range?.rect,w=range?.pageWidth,h=range?.pageHeight;
    if (!r || ![r.left,r.top,r.right,r.bottom,w,h].every(Number.isFinite) ||
        w<=0 || h<=0 || r.left<0 || r.right>w || r.top<0 || r.bottom>h ||
        r.right<=r.left || r.bottom<=r.top) return false;
    const text=pageText.slice(range.start,range.end).trim();
    if (range.kind === 'folio') return /^\d{1,6}$/u.test(text) && r.bottom - r.top <= 14 &&
      (r.bottom <= h * 0.075 || r.top >= h * 0.915);
    if (range.kind === 'running-header' && /^10\.\d{4,9}\/\S+$/u.test(text))
      return r.bottom <= h * 0.06 && r.bottom - r.top <= 12;
    if (['running-header','publisher-running-header','repeated-page-furniture'].includes(range.kind) &&
        /^(?:Articles?|ll|OPEN ACCESS)$/u.test(text)) return r.bottom<=h*.14;
    if (range.kind==='page-number' && /^Page\s+\d+(?:\s+of\s+\d+)?$/u.test(text))
      return r.bottom<=h*.08 && r.left>=w*.65 && r.bottom-r.top<=12;
    if (range.kind==='publisher-citation' && /^Please cite this article in press as:/iu.test(text))
      return r.bottom<=h*.04 && r.bottom-r.top<=10;
    if (range.kind==='running-header' && /^https:\/\/doi\.org\//u.test(text))return r.bottom<=h*.05;
    if (range.kind==='running-footer')return r.top>=h*.94 && r.bottom-r.top<=12 && text.length<=80;
    if (range.kind === 'repeated-page-furniture' && r.right - r.left >= 40 &&
        r.right - r.left <= w * 0.5 && r.bottom - r.top <= 10) {
      // Require the printed journal/year/volume signature, or a small
      // right-aligned running title well above the body area. The adapter
      // also verifies that the same text recurs on a different page.
      if (r.top >= h * 0.94 && /^\p{Lu}[\p{L} &-]{4,50}\s*\|\s*\((?:19|20)\d{2}\)\s*\d{1,3}:\d{1,7}$/u.test(text)) return true;
      if (r.bottom <= h * 0.055 && r.left >= w * 0.6 &&
          /^\p{Lu}[\p{L} &,–-]{15,95}$/u.test(text) && /\s/u.test(text)) return true;
    }
    return range.kind==='repeated-page-furniture' && r.top>=h*.94 &&
      r.right-r.left>=40 && r.right-r.left<=w*.6 && r.bottom-r.top<=12 &&
      /^[\p{L}][\p{L}\d &,.:;()\-/–—]{6,100}$/u.test(text) && !/[.!?]$/u.test(text);
  }

  function terminalPageContinuation(previous, current, page) {
    const last = previous.pieces.at(-1), first = current[0]?.pieces[0], second = current[0]?.pieces[1];
    const a = last.rect, b = first?.rect, c = second?.rect, h = lineTypeHeight(last);
    if (!a || !b || !c || !last.fontName || first.fontName !== last.fontName ||
        !/^\p{Lu}/u.test(first.text.trim()) || !/[.!?][)\]”’]*$/u.test(last.text.trim()) ||
        Math.abs(b.left - c.left) > h * 0.35 || Math.abs(lineTypeHeight(first) - h) > h * 0.1 ||
        a.right - a.left < pageDimensions(page).width * .33 || b.top > pageDimensions(page).height * .7) return false;
    // Sentence boundaries can straddle a page too. Require both a nearly
    // full last line and an observed first-line indent on the receiving page.
    const preceding = previous.pieces.at(-2);
    if (!preceding?.rect || preceding.pageNumber !== last.pageNumber ||
        Math.abs(preceding.rect.right - a.right) > h * 3 || Math.abs(preceding.rect.left - a.left) > h * 2.5) return false;
    return current.slice(1, 8).some(seed => {
      const [one, two] = seed.pieces;
      return one?.rect && two?.rect && one.rect.top > c.bottom &&
        one.rect.left - b.left > h * .7 && one.rect.left - b.left < h * 2.8 &&
        Math.abs(two.rect.left - b.left) < h * .35 && Math.abs(lineTypeHeight(one) - h) < h * .1 &&
        Math.abs(one.rect.right - b.right) < h * 2 && /^\p{Lu}/u.test(one.text.trim());
    });
  }

  function crossPageContinuationEvidence(previousPage, previous, page, first, figureGap=false, trailingFigure=false) {
    if (!previousPage || (figureGap ? page.pageNumber<=previousPage.pageNumber+1 ||
        page.pageNumber>previousPage.pageNumber+3 : page.pageNumber!==previousPage.pageNumber+1)) return false;
    const last=previous.pieces.at(-1),next=first.pieces[0],a=last?.rect,b=next?.rect;
    if (last?.standalone || next?.standalone || next?.hanging) return false;
    const text=paragraphProjection(first.pieces).text;
    // Text-only callers have no physical layout to contradict canonical order.
    // Do not apply this fallback to partially positioned pages or isolated labels.
    if (![...(previousPage.spans || []),...(page.spans || [])].some(s=>s.rect || s.quadPoints?.length))
      return text.length>=8 && /\S\s+\S/u.test(text);
    const dimensions=pageDimensions(page),priorDimensions=pageDimensions(previousPage);
    if (!a || !b || !(dimensions.width>0) || !(dimensions.height>0) ||
        !(priorDimensions.width>0) || !(priorDimensions.height>0)) return false;
    const h=lineTypeHeight(last),nh=lineTypeHeight(next);
    if (!(h>0) || nh<h*.75 || nh>h*1.3 || a.right-a.left<priorDimensions.width*.2 ||
        b.right-b.left<dimensions.width*.2 || b.top<Math.max(25,dimensions.height*.045) ||
        a.bottom<priorDimensions.height*(trailingFigure ? .32 : .65) || next.text.trim().length<8) return false;
    // A two-line continuation often ends in a short last line. Require an
    // aligned, terminal sentence fragment directly below the full-width line.
    if (!figureGap && first.pieces.length === 2 && /[.!?]$/u.test(text) &&
        (/^(?:\p{Ll}|\d{4}\s+\p{Lu})/u.test(text) || /\b(?:with|the|of|and|for|to)$/u.test(last.text.trim()))) {
      const tail = first.pieces[1], r = tail.rect;
      if (r && tail.text.trim().length >= 5 && next.fontName && next.fontName === tail.fontName &&
          Math.abs(r.left - b.left) < h * 0.4 && r.top >= b.bottom && r.top <= b.bottom + h &&
          Math.abs(r.bottom - r.top - nh) < nh * 0.15) return true;
    }
    return (first.pieces.length===1 && text.length>=12 && (/\S\s+\S/u.test(text) ||
      /^\p{Script=Han}{12}/u.test(text))) || first.pieces.slice(1).some(piece=>piece.rect &&
      Math.abs(piece.rect.left-b.left)<=h && piece.rect.top>=b.bottom &&
      piece.rect.top<=b.bottom+h*2 && piece.rect.right-piece.rect.left>=dimensions.width*.2 &&
      piece.rect.bottom-piece.rect.top>=h*.75 && piece.rect.bottom-piece.rect.top<=h*1.3);
  }

  function captionMarkers(page) {
    return [...String(page.text || '').matchAll(/\b(?:fig(?:ure)?\.?)\s*(?:s\s*)?\d+\s*[.|:]/giu)]
      .map(m=>({start:m.index,end:m.index+m[0].length,rect:combinedLineRect(page,m.index,m.index+m[0].length)}))
      .filter(r=>r.rect);
  }

  // A line containing superscripts can be taller than its body type.
  function lineTypeHeight(piece) {
    return piece?.typeHeight || (piece?.rect ? piece.rect.bottom - piece.rect.top : 0);
  }

  function captionLabel(value) {
    return /^fig(?:ure)?\.?\s*[A-Z]?\d+\s*[.:|]\s/iu.test(value) ||
      /^FIGURE\s+[A-Z]?\d+\s+\S/u.test(value);
  }

  function trailingCaption(seed, body, page) {
    const last = body?.pieces.at(-1);
    if (!last?.rect || last.pageNumber !== page?.pageNumber || !seed?.pieces.length) return false;
    const h = lineTypeHeight(last), label = paragraphProjection(seed.pieces).text;
    if (label.length < 36 || !captionLabel(label) || body.pieces.length < 2 ||
        seed.pieces.some(p => !p.rect || p.pageNumber !== page.pageNumber || lineTypeHeight(p) >= h * 0.98)) return false;
    const first = seed.pieces[0].rect, end = seed.pieces.at(-1).rect;
    // Stream order may put either a bottom float or a top float last.
    return (first.top > last.rect.bottom + h && end.bottom >= pageDimensions(page).height * 0.75) ||
      (body.pieces[0].pageNumber === page.pageNumber && end.bottom < body.pieces[0].rect?.top - h);
  }

  function leadingCaptionCount(current, previous) {
    if (!previous?.pieces.at(-1)?.rect || current.length < 2) return 0;
    const h = lineTypeHeight(previous.pieces.at(-1));
    let count = 0;
    while (count < 3 && current[count]) {
      const seed = current[count], label = paragraphProjection(seed.pieces).text;
      const r = seed.pieces[0]?.rect;
      if (!r || lineTypeHeight(seed.pieces[0]) >= h * 0.98) break;
      if (/^FIGURE\s+[A-Z]?\d+$/u.test(label)) {
        const caption = current[count + 1]?.pieces;
        const next = caption?.[0]?.rect;
        if (!next || Math.abs(next.left - r.left) > h || next.top < r.bottom - 1 ||
            next.top > r.bottom + h || caption.some(p => lineTypeHeight(p) >= h * 0.98) ||
            paragraphProjection(caption).text.length < 36) break;
        count += 2;
      } else if (label.length >= 36 && captionLabel(label)) count++;
      else break;
    }
    if (!count || !current[count]) return 0;
    const next = current[count].pieces[0], b = next.rect;
    if (!b || Math.abs(lineTypeHeight(next) - h) > h * 0.15 ||
        !/^(?:\p{Ll}|[A-Z]{2,}\b|[A-Z]\p{Ll}\s+\d|\d,\d)/u.test(next.text.trim()) ||
        current.slice(0, count).some(seed => seed.pieces.some(p => !p.rect || p.rect.bottom > b.top - h * 0.5))) return 0;
    return count;
  }

  function pdfFootnoteEvidence(value, box, height) {
    return height > 0 && box?.top >= height * 0.86 && box.bottom - box.top <= height * 0.07 &&
      /^(?:©\s*(?:c\s*)?(?:19|20)\d{2}\b.*\bCreative Commons\b|Published by .{3,64} on behalf of .{3,64}\.$|\d{1,2}\s+https?:\/\/)/iu.test(value);
  }

  function trailingFootnote(seed, body, page) {
    const last = body?.pieces.at(-1);
    if (!last?.rect || last.pageNumber !== page?.pageNumber || !seed?.pieces.length) return false;
    const h = last.rect.bottom - last.rect.top;
    const first = seed.pieces[0], end = seed.pieces.at(-1);
    return first.rect && end.rect && first.rect.top >= last.rect.bottom + h * 0.5 &&
      seed.pieces.every(p => p.pageNumber === last.pageNumber && p.rect && p.rect.bottom - p.rect.top <= h * 0.96) &&
      pdfFootnoteEvidence(paragraphProjection(seed.pieces).text,
        { top: first.rect.top, bottom: end.rect.bottom }, pageDimensions(page).height);
  }

  function figureOnlyPageEvidence(page,bodyHeight,limit=String(page.text || '').length,furniture=[]) {
    const height=pageDimensions(page).height;
    if (!(bodyHeight>0) || !(height>0) || !Number.isSafeInteger(limit) || limit<=0 || limit>page.text.length) return null;
    // A running head can be excluded from paragraphs yet lack the stronger
    // evidence required for bridging a whole figure page. In that case keep
    // both body fragments separate so the adapter can still verify the index.
    if (furniture.some(range => range.start < limit && !flowFurnitureRangeIsValid(range, page.text))) {
      return null;
    }
    const excluded=span=>furniture.some(r=>r.start<=span.start && r.end>=span.end);
    const spans=(page.spans || []).filter(s=>s.start<limit && s.end>0 && !excluded(s));
    if (spans.length<6 || spans.some(s=>!s.rect || s.end>limit)) return null;
    const markers=captionMarkers(page).filter(r=>r.end<=limit && r.rect.top>=height*.3 &&
      r.rect.bottom-r.rect.top<bodyHeight*.98);
    if (!markers.length) return null;
    const caption=markers[0];
    const panels=spans.filter(s=>/^[A-Za-z]$/u.test(page.text.slice(s.start,s.end).trim()) &&
      s.rect.bottom<caption.rect.top && s.rect.bottom-s.rect.top<=bodyHeight*1.4);
    if (panels.length<2) return null;
    // Small type also occurs in ordinary prose. Three aligned, long lines
    // above the caption establish a body flow even when graph labels exist.
    const rows=[];
    for(const s of spans.filter(s=>s.rect.bottom<caption.rect.top).sort((a,b)=>a.rect.top-b.rect.top||a.rect.left-b.rect.left)){
      const r=s.rect,h=r.bottom-r.top,letters=(page.text.slice(s.start,s.end).match(/\p{L}/gu)||[]).length;
      const row=rows.find(line=>Math.min(line.rect.bottom,r.bottom)-Math.max(line.rect.top,r.top)>=
        Math.min(line.rect.bottom-line.rect.top,h)*.4 && r.left>=line.rect.left && r.left-line.rect.right<=h*2);
      if(row){row.rect.right=Math.max(row.rect.right,r.right);row.letters+=letters;}
      else rows.push({rect:{...r},letters});
    }
    const prose=rows.filter(s=>s.rect.right-s.rect.left>=pageDimensions(page).width*.2 && s.letters>=36);
    for(const first of prose){
      const h=first.rect.bottom-first.rect.top;
      const lines=prose.filter(s=>Math.abs(s.rect.left-first.rect.left)<=h &&
        s.rect.top>=first.rect.top && s.rect.bottom-s.rect.top>=h*.75 &&
        s.rect.bottom-s.rect.top<=h*1.3).sort((a,b)=>a.rect.top-b.rect.top);
      let count=1;
      for(let i=1;i<lines.length;i++){
        const gap=lines[i].rect.top-lines[i-1].rect.bottom;
        count=gap>=0&&gap<=h*1.6?count+1:1;
        if(count>=3)return null;
      }
    }
    if (spans.some(s=>{
      const rawHeight=s.rect.bottom-s.rect.top,width=s.rect.right-s.rect.left;
      const h=rawHeight>width*1.4 && width<bodyHeight*.92?width:rawHeight;
      const value=page.text.slice(s.start,s.end).trim();
      return h<=0 || (s.rect.top>=caption.rect.top-bodyHeight*.5 ? h>=bodyHeight*.98 :
        h>bodyHeight*.92 && !(value.length<=3 && h<=bodyHeight*1.4));
    })) return null;
    const covered=new Uint8Array(limit);
    for (const s of [...spans,...furniture])covered.fill(1,Math.max(0,s.start),Math.min(limit,s.end));
    for(let i=0;i<limit;i++)if(!covered[i] && /\S/u.test(page.text[i]))return null;
    return {pageNumber:page.pageNumber,limit,caption,
      panels:panels.slice(0,4).map(s=>({start:s.start,end:s.end,rect:s.rect}))};
  }

  function alignedCaptionEvidence(page,before,after,pieces) {
    if(!before?.rect || !after?.rect)return null;
    const h=before.rect.bottom-before.rect.top;
    if (!pieces.length || pieces.some(p => {
      if (!p.rect || p.rect.left < after.rect.left - h || p.rect.bottom > after.rect.top - h) return true;
      if (p.rect.bottom - p.rect.top < h * .94) return false;
      // A superscript can inflate a line box even when all source items
      // are small print. Verify each item using canonical source geometry.
      const spans = (page.spans || []).filter(s => s.end > p.start && s.start < p.end);
      return !spans.length || spans.some(s => !s.rect || s.rect.bottom - s.rect.top >= h * .94);
    })) return null;
    return captionMarkers(page).find(r=>(r.rect.left<before.rect.right ||
      (r.start===pieces[0].start && Math.abs(r.rect.left-after.rect.left)<=h)) &&
      r.rect.bottom-r.rect.top<h*.94 && Math.abs(r.rect.top-pieces[0].rect.top)<=h) || null;
  }

  function intervalIsFurniture(page,start,end,ranges) {
    const unique=[...new Map(ranges.filter(r=>r.start>=start&&r.end<=end)
      .map(r=>[r.start+':'+r.end,r])).values()].sort((a,b)=>a.start-b.start);
    let cursor=start;
    for(const r of unique){
      if(r.start<cursor || page.text.slice(cursor,r.start).trim() || !flowFurnitureRangeIsValid(r,page.text))return false;
      cursor=r.end;
    }
    return !page.text.slice(cursor,end).trim();
  }

  function floatingTableEvidence(page, before, after, cells) {
    const w=pageDimensions(page).width,h=before?.rect?.bottom-before?.rect?.top;
    if (!(w>0) || !(h>0) || !after?.rect || cells.length<8 || cells.length>100 ||
        !/^table\s+(?:s\s*)?\d+(?:\.|\s)/iu.test(cells.map(c=>c.text).join(' ')) ||
        cells.some(c=>!c.rect || c.rect.left<after.rect.left-h || c.rect.right>w ||
          c.rect.top<pageDimensions(page).height*.08 || c.rect.bottom>after.rect.top-h ||
          c.rect.bottom-c.rect.top<h*.5 || c.rect.bottom-c.rect.top>h*1.05)) return false;
    const numbers=cells.filter(c=>/^\d+(?:[.\s×x]\d+)*$/u.test(c.text.trim()));
    if (numbers.length<3) return false;
    const rows=[];
    for (const cell of numbers) {
      if (cells.some(other=>other!==cell && cell.rect.left-other.rect.left>w*.15 &&
          Math.abs(cell.rect.top-other.rect.top)<h*.3) &&
          rows.every(y=>Math.abs(y-cell.rect.top)>h*.5)) rows.push(cell.rect.top);
    }
    return rows.length>=3;
  }

  // Retain an unbookmarked run-in heading as an addressable paragraph.
  // Require a separate native font run and a second body line of the same
  // typeface. A font change within a sentence or a figure label is insufficient.
  function runInHeading(line, span, raw) {
    const title = line.text.trim(), body = raw.slice(span.start, span.end).trim();
    if (!line.fontName || !span.fontName || line.fontName === span.fontName ||
        !/^\p{Lu}/u.test(body) || !/^(?:\p{Lu}|\p{Ll}\p{Lu})/u.test(title) ||
        /^(?:fig(?:ure)?|table|box|panel|algorithm|appendix|abstract)\b|^S\d+\s/iu.test(title)) return false;
    const a = line.rect, b = span.rect, h = a.bottom - a.top;
    if (Math.abs(b.top - a.top) > h * 0.2 || Math.abs(b.bottom - a.bottom) > h * 0.2 ||
        b.left - a.right < h * 0.1 || b.left - a.right > h * 1.8) return false;
    if (/^(?:Acknowledg(?:e)?ments|Author contributions|Competing interests)$/iu.test(title)) return true;
    return /^[\p{L}\d &(),–—-]{5,70}\.$/u.test(title) &&
      (title.includes(' ') || b.left - a.right >= h * 0.65);
  }

  // A numbered display and the immediately following variable definitions
  // can belong to a single sentence. Keep the source order, including the
  // equation number and every math span. Never bridge other text or headings.
  function joinDisplayedEquations(page, paragraphs) {
    const width = pageDimensions(page).width;
    if (!(width > 0)) return;
    for (let i = 0; i + 2 < paragraphs.length; i++) {
      const pieces = paragraphs[i].pieces;
      const last = pieces.at(-1), h = lineTypeHeight(last);
      if (!last.rect || !/\b(?:as follows:|using|expressed as|given by|defined as)$/iu.test(
          pieces.slice(-2).map(p => p.text.trim()).join(' '))) continue;
      const equation = [];
      for (let j = i + 1; j < Math.min(paragraphs.length, i + 6); j++) {
        const block = paragraphs[j].pieces, first = block[0], r = first.rect;
        const prior = equation.at(-1) || last;
        if (!r || !/^\s+$/u.test(page.text.slice(prior.end, first.start)) ||
            r.top < last.rect.bottom - 1 || r.bottom > last.rect.bottom + h * 7) break;
        if (/^where\s+\p{L}/u.test(first.text.trim())) {
          if (!equation.length || Math.abs(last.rect.left - r.left) > h ||
              Math.abs(h - lineTypeHeight(first)) > h * 0.15 || r.right - r.left < 0.2 * width ||
              equation.some(p => p.rect.bottom > r.top + 1 || p.rect.left < r.left + h || p.rect.right > r.right + h) ||
              !equation.some(p => /[=+−×÷∑]/u.test(p.text)) ||
              !equation.some(p => /^\(\s*\d{1,3}\s*\)/u.test(p.text.trim()) && p.rect.right > r.right - h)) break;
          pieces.push(...equation, ...block);
          paragraphs.splice(i + 1, j - i);
          break;
        }
        if (block.length > 5 || block.some(p => !p.rect || p.text.length > 96 || p.standalone)) break;
        equation.push(...block);
      }
    }
  }

  // Check the repeated spaces and both edges against the previous
  // line before joining widely spaced words in justified prose.
  function justifiedLineEnd(page, raw, spans, index, above) {
    const first = spans[index - 1], next = spans[index];
    if (!above?.rect || !first.fontName || first.fontName !== above.fontName) return 0;
    const a = first.rect, h = a.bottom - a.top, gap = next.rect.left - a.right;
    if (gap < h * 2.5 || gap > h * 4 || Math.abs(a.left - above.rect.left) >= h * .5 ||
        a.top < above.rect.bottom - 1 || a.top >= above.rect.bottom + h) return 0;
    const width = pageDimensions(page).width;
    if (above.rect.right - a.left < width * .28 || above.rect.right - a.left > width * .52) return 0;
    for (let j = index - 1; j < Math.min(spans.length, index + 5); j++) {
      const item = spans[j], r = item.rect;
      if (Math.abs(r.top - a.top) >= 1 || first.fontName !== item.fontName ||
          (j >= index && Math.abs(r.left - spans[j - 1].rect.right - gap) >= h * .25)) return 0;
      const word = raw.slice(item.start, item.end).trim();
      const last = j > index && Math.abs(r.right - above.rect.right) < h * 1.5;
      if (!/^\p{Ll}[\p{Ll}-]{3,}\)?[.,]?$/u.test(word) && !(last && word === '(')) return 0;
      if (last) return item.end;
    }
    return 0;
  }

  function pageParagraphs(page, excludedRanges, floatingCaptionGaps = [], floatingTableGaps = []) {
    const raw = String(page.text || '');
    const paragraphs = [];
    const appendBodySlice = (sliceStart, sliceEnd) => {
      if (sliceEnd <= sliceStart) return;
      const slice = raw.slice(sliceStart, sliceEnd);
      const blocks = slice.split(/(?:\r?\n[ \t]*){2,}/u);
      let searchFrom = 0;
      for (const block of blocks) {
        const relative = slice.indexOf(block, searchFrom);
        searchFrom = relative + block.length;
        const leading = block.search(/\S/u);
        if (leading < 0) continue;
        const trailing = block.length - block.trimEnd().length;
        const blockStart = sliceStart + relative + leading;
        const blockEnd = sliceStart + relative + block.length - trailing;
        const lines = [];
        const positioned = (Array.isArray(page.spans) ? page.spans : [])
          .filter(span => span.end > blockStart && span.start < blockEnd && span.rect)
          .sort((left, right) => left.start - right.start);
        let covered = blockStart;
        const completeGeometry = positioned.length && positioned.every(span => {
          const start = Math.max(blockStart, span.start);
          const gap = raw.slice(covered, start);
          covered = Math.max(covered, Math.min(blockEnd, span.end));
          return !gap.trim();
        }) && !raw.slice(covered, blockEnd).trim();
        if (completeGeometry) {
          for (const [spanIndex, span] of positioned.entries()) {
            const start = Math.max(blockStart, span.start), end = Math.min(blockEnd, span.end);
            const previous = lines.at(-1), rect = span.rect;
            const height = rect.bottom - rect.top;
            const previousHeight = previous?.rect ? previous.rect.bottom - previous.rect.top : 0;
            const overlap = previous?.rect ? Math.min(previous.rect.bottom, rect.bottom) -
              Math.max(previous.rect.top, rect.top) : 0;
            // A raised symbol can precede the intervening inline math in the
            // PDF stream. A return to the same baseline must fill the gap.
            const follows = positioned[spanIndex + 1]?.rect;
            const inlineScript = previous && height <= previousHeight * 0.82 &&
              rect.right - rect.left <= previousHeight && follows &&
              rect.left - previous.rect.right <= previousHeight * 3 &&
              Math.abs(follows.left - previous.rect.right) <= previousHeight * 0.6 &&
              follows.right <= rect.left + 1 && follows.top < previous.rect.bottom &&
              follows.bottom > previous.rect.top;
            if (previous && previous.start === positioned[spanIndex - 1].start &&
                rect.left - previous.rect.right > Math.max(24, height * 2.8))
              previous.justifiedEnd = justifiedLineEnd(page, raw, positioned, spanIndex, lines.at(-2));
            const sameRow = previous && overlap >= Math.min(height, previousHeight) * 0.4 &&
              rect.left >= previous.rect.left - 2 &&
              (rect.left - previous.rect.right <= Math.max(24, height * 2.8) || inlineScript ||
                previous.justifiedEnd >= end);
            if (sameRow) {
              if (!previous.multiSpan && runInHeading(previous, span, raw))
                previous.runIn = { title: { ...previous }, bodyStart: start, bodyFont: span.fontName };
              previous.typeHeight = Math.max(lineTypeHeight(previous), height);
              previous.endFont = span.fontName;
              previous.multiSpan = true;
              previous.end = end;
              previous.text = raw.slice(previous.start, end);
              previous.rect = { left: Math.min(previous.rect.left, rect.left),
                top: Math.min(previous.rect.top, rect.top), right: Math.max(previous.rect.right, rect.right),
                bottom: Math.max(previous.rect.bottom, rect.bottom) };
            } else lines.push({ pageNumber: page.pageNumber, start, end, text: raw.slice(start, end), rect,
              fontName: span.fontName });
          }
        } else {
          const linePattern = /[^\r\n]+/gu;
          let line;
          while ((line = linePattern.exec(raw.slice(blockStart, blockEnd)))) {
            const text = line[0], start = blockStart + line.index;
            lines.push({ pageNumber: page.pageNumber, start, end: start + text.length, text,
              rect: combinedLineRect(page, start, start + text.length) });
          }
        }
        let pieces = [];
        for (const [i, current] of lines.entries()) {
          const previous = pieces.at(-1);
          const next = lines[i + 1];
          current.sourceGap = previous ? raw.slice(previous.end, current.start) : '';
          const previousHeight = previous?.rect
            ? Number(previous.rect.bottom) - Number(previous.rect.top) : 0;
          const verticalGap = previous?.rect && current.rect
            ? Number(current.rect.top) - Number(previous.rect.bottom) : 0;
          const indentation = previous?.rect && current.rect
            ? Number(current.rect.left) - Number(previous.rect.left) : 0;
          const columnReset = previous?.rect && current.rect &&
            Number(current.rect.top) < Number(previous.rect.top) - Math.max(4, previousHeight) &&
            Math.abs(Number(current.rect.left) - Number(previous.rect.left)) > 80;
          const columnContinuation = columnReset && current.rect.left > previous.rect.left &&
            ((!/[.!?。！？][)\]}'”’」』]*$/u.test(previous.text.trim()) &&
              /^(?:[\p{Ll}\d]|[−–-]\s*\d)/u.test(current.text.trim())) ||
              // A split genus initial shares its italic face with the
              // species epithet. A period alone is not a paragraph break.
              (previous.endFont && previous.endFont !== previous.fontName &&
                previous.endFont === current.fontName && /\s[A-Z]\.$/u.test(previous.text.trim()) &&
                /^\p{Ll}{3,}\b/u.test(current.text.trim()) && previous.rect.right < current.rect.left &&
                current.rect.left - previous.rect.right < previousHeight * 3) ||
              columnContinuationEvidence(page, previous, current,
                pieces.map(piece => piece.text).join(' '), current.text) ||
              terminalColumnContinuationEvidence(page,previous,current,
                pieces.map(piece=>piece.text).join(' '),current.text));
          const indentedSentenceStart = !columnReset && indentation > Math.max(3, previousHeight * 0.65) &&
            /[.!?。！？][)\]}'”’」』]*$/u.test(previous?.text.trim() || '') &&
            (/^[\p{Lu}\p{Script=Han}]/u.test(current.text.trim()) ||
             (current.fontName && current.fontName !== previous.fontName && /^\p{Ll}{1,2}\p{Lu}\p{L}/u.test(current.text.trim())));
          // Preserve a standalone subheading if a native outline omits it.
          // Do not hide it or fabricate a new bookmark at this position.
          if (current.fontName && next?.fontName && current.fontName !== next.fontName &&
              next.text.length >= 32 && /^[\p{Lu}][^.!?。！？;:]{2,84}$/u.test(current.text.trim())) {
            const a = current.rect, b = next.rect, h = b.bottom - b.top;
            current.standalone = !/^(?:fig(?:ure)?|table)\s+\d+$/iu.test(current.text.trim()) &&
              h > 0 && a.bottom - a.top >= h && b.top >= a.bottom - 0.2 * h &&
              b.top <= a.bottom + 1.5 * h && Math.abs(a.left - b.left) <= 0.5 * h &&
              a.right - a.left < (b.right - b.left) * 0.88 &&
              (!previous || verticalGap >= h || columnReset);
          }
          const captionStart = /^fig\.?\s*(?:s\s*)?\d+\s*\|/iu.test(current.text.trim());
          const afterByline = next?.rect && previous?.fontName && previous.fontName !== current.fontName &&
            /[,*\d†‡]$/u.test(previous.text.trim()) && verticalGap >= previousHeight * 0.55 &&
            indentation < -previousHeight * 2 && current.text.length >= 45 &&
            current.fontName === next?.fontName && Math.abs(current.rect.left - next.rect.left) < previousHeight;
          const hangingNumber = current.rect && next?.rect && /^\(\d{1,2}\)\s+\p{Lu}/u.test(current.text.trim()) &&
            next.rect.left > current.rect.left + previousHeight && next.rect.left < current.rect.left + 30 &&
            next.rect.top > current.rect.top && next.rect.top < current.rect.bottom + 12 &&
            Math.abs(current.rect.right - next.rect.right) < 10;
          current.hanging = Boolean(hangingNumber);
          const itemStart = hangingNumber || /^[•●▪◦‣]\s*\p{L}/u.test(current.text.trim());
          const abstractStart = page.pageNumber === 1 && /[.!?。！？)]$/u.test(previous?.text.trim() || '') &&
            /^(?:rationale|background|objectives?|aims?|purpose|methods?|design|results?|findings|conclusions?|interpretation)\s*[:：]\s*\p{L}/iu.test(current.text.trim());
          const scriptStart = /:\s*$/u.test(previous?.text || '') &&
            /^\s*[\w.]+\s*<-\s*function\s*\([^)]*\)\s*\{/u.test(current.text);
          const paragraphBreak = previous && (scriptStart || current.standalone || previous.standalone || itemStart ||
            abstractStart || afterByline || captionStart || (columnReset && !columnContinuation) ||
            verticalGap > Math.max(8, previousHeight * 0.65) ||
            (!previous.hanging && !columnReset && indentation > Math.max(18, previousHeight * 1.4)) ||
            (!previous.hanging && indentedSentenceStart));
          if (paragraphBreak) {
            paragraphs.push({ pieces });
            pieces = [];
          }
          if (!pieces.length && current.runIn && next?.fontName === current.runIn.bodyFont) {
            const { title, bodyStart } = current.runIn;
            const a = current.rect, b = next.rect, h = a.bottom - a.top;
            if (b.top >= a.bottom - h * 0.2 && b.top <= a.bottom + h &&
                Math.abs(a.left - b.left) <= h * 1.5 && next.text.length >= 16) {
              paragraphs.push({ pieces: [{ ...title, standalone: true }] });
              current.start = bodyStart;
              current.text = raw.slice(bodyStart, current.end);
            }
          }
          pieces.push(current);
        }
        if (pieces.length) paragraphs.push({ pieces });
      }
    };
    // Zero-width boundaries separate sideways paragraphs without adding
    // whitespace to native text or moving highlighter offsets.
    const physicalBreaks = (Array.isArray(page.spans) ? page.spans : []).filter(span =>
      span.physicalBreakBefore === true && Number.isSafeInteger(span.start) && span.start > 0 &&
      span.start < raw.length && span.rect && span.rect.bottom - span.rect.top >= 5 * (span.rect.right - span.rect.left))
      .map(span => ({ start: span.start, end: span.start }));
    let cursor = 0;
    for (const range of [...excludedRanges, ...physicalBreaks].sort((left, right) => left.start - right.start)) {
      const start = Math.max(cursor, Math.min(raw.length, Number(range.start) || 0));
      const end = Math.max(start, Math.min(raw.length, Number(range.end) || start));
      appendBodySlice(cursor, start);
      cursor = end;
    }
    appendBodySlice(cursor, raw.length);
    joinDisplayedEquations(page, paragraphs);
    const joined = [];
    // A word-by-word PDF stream may contain no column-width text item.
    // Reconstructed lines provide the physical widths for this second pass.
    const linePage = { ...page, spans: paragraphs.flatMap(seed => seed.pieces) };
    for (const paragraph of paragraphs) {
      const previous = joined.at(-1), last = previous?.pieces.at(-1), first = paragraph.pieces[0];
      const previousText=previous?.pieces.map(piece=>piece.text).join(' ') || '';
      const captionFlow=/(?:^|\s)fig(?:ure)?\.?\s*(?:s\s*)?\d+\s*[.|:]/iu.test(previousText);
      const currentText = paragraph.pieces.map(piece => piece.text).join(' ');
      let canJoin = previous && (columnContinuationEvidence(page, last, first, previousText, currentText, captionFlow) ||
        columnContinuationEvidence(linePage, last, first, previousText, currentText, captionFlow));
      canJoin ||= previous && terminalColumnContinuationEvidence(page,last,first,previousText,
        paragraph.pieces.map(piece=>piece.text).join(' '));
      // The second column may begin with the continuation of a full-width
      // figure legend. A smaller type size must not join to body text merely
      // because both lines touch the gutter across a repeated margin.
      if (canJoin && physicalBreaks.some(range => range.start === first.start)) canJoin = false;
      if (canJoin && (captionLabel(previousText) || captionLabel(currentText) || (last.rect && first.rect &&
          Math.abs(lineTypeHeight(last) - lineTypeHeight(first)) > lineTypeHeight(last) * 0.1))) canJoin = false;
      if (canJoin) {
        const between = excludedRanges.filter(range => range.end > last.end && range.start < first.start)
          .sort((a, b) => a.start - b.start);
        // Excluded headings are paragraph boundaries. Only explicitly identified
        // running furniture and whitespace may sit between the two raw pieces.
        let cursor = last.end, remaining = '';
        for (const range of between) {
          if (!flowFurnitureRangeIsValid(range,raw)) {
            canJoin = false; break;
          }
          remaining += raw.slice(cursor, Math.max(cursor, range.start));
          cursor = Math.max(cursor, Math.min(first.start, range.end));
        }
        remaining += raw.slice(cursor, first.start);
        if (remaining.trim()) canJoin = false;
      }
      if (canJoin) {
        first.sourceGap = '\n';
        previous.pieces.push(...paragraph.pieces);
      } else joined.push(paragraph);
    }
    // A detached caption can occur between the two body columns in the native
    // text stream. Keep its seed; only join the surrounding body when both the
    // column continuation and the separate physical caption are evidenced.
    for (let i = 0; i + 2 < joined.length; i += 1) {
      const beforeSeed = joined[i], caption = joined[i + 1], afterSeed = joined[i + 2];
      const before = beforeSeed.pieces.at(-1), after = afterSeed.pieces[0];
      const captionText = paragraphProjection(caption.pieces).text;
      const aligned=alignedCaptionEvidence(page,before,after,caption.pieces);
      if ((!/^fig(?:ure)?\.?\s*(?:s\s*)?\d+[.:]\s/iu.test(captionText) && !aligned) ||
          !columnContinuationEvidence(page, before, after,
            paragraphProjection(beforeSeed.pieces).text, paragraphProjection(afterSeed.pieces).text)) continue;
      const height = before.rect.bottom - before.rect.top;
      if (!aligned && !caption.pieces.every(piece => piece.rect &&
          piece.rect.bottom - piece.rect.top < height * 0.94 &&
          piece.rect.bottom - piece.rect.top >= height * 0.55 &&
          piece.rect.top >= before.rect.bottom + height &&
          piece.rect.left >= before.rect.left - height &&
          piece.rect.right <= before.rect.right + height * 2)) continue;
      const lastCaption = caption.pieces.at(-1);
      const support = (page.spans || []).filter(span => span.rect &&
        /^\([A-Z]\)\s/u.test(page.text.slice(span.start, span.end)) &&
        span.rect.top >= lastCaption.rect.bottom &&
        span.rect.top <= lastCaption.rect.bottom + height * 5 &&
        Math.abs(span.rect.left - caption.pieces[0].rect.left) <= height &&
        span.rect.bottom - span.rect.top < height * 0.94);
      if (!aligned && support.length < 2) continue;
      const captionRanges = caption.pieces.map(piece => ({ start: piece.start, end: piece.end, rect: piece.rect }));
      const between = [...captionRanges, ...excludedRanges.filter(range =>
        range.start >= before.end && range.end <= after.start)];
      between.sort((a, b) => a.start - b.start);
      let cursor = before.end, valid = true;
      for (const range of between) {
        if (range.start < cursor || page.text.slice(cursor, range.start).trim() ||
            (!captionRanges.includes(range) && !flowFurnitureRangeIsValid(range,page.text))) {
          valid = false; break;
        }
        cursor = range.end;
      }
      if (!valid || page.text.slice(cursor, after.start).trim()) continue;
      floatingCaptionGaps.push({ pageNumber: page.pageNumber,
        pageWidth: pageDimensions(page).width, pageHeight: pageDimensions(page).height,
        before: { start: before.start, end: before.end, rect: before.rect },
        after: { start: after.start, end: after.end, rect: after.rect },
        kind:aligned?'aligned-caption':'detached-caption',titleRange:aligned || null,
        captionRanges, supportRanges: support.slice(0, 2).map(span => ({
          start: span.start, end: span.end, rect: span.rect })) });
      after.sourceGap = '\n';
      beforeSeed.pieces.push(...afterSeed.pieces);
      joined.splice(i + 2, 1);
    }
    for (let i=0;i+2<joined.length;i+=1) {
      const beforeSeed=joined[i],before=beforeSeed.pieces.at(-1);
      if (!/^table\s+(?:s\s*)?\d+(?:\.|\s)/iu.test(paragraphProjection(joined[i+1].pieces).text)) continue;
      for (let k=i+2;k<Math.min(joined.length,i+26);k+=1) {
        const afterSeed=joined[k],after=afterSeed.pieces[0];
        if (!columnContinuationEvidence(page,before,after,
            paragraphProjection(beforeSeed.pieces).text,paragraphProjection(afterSeed.pieces).text)) continue;
        const detached=joined.slice(i+1,k);
        const blockRanges=detached.flatMap(seed=>{
          const projection=paragraphProjection(seed.pieces);
          return sourceRanges(projection.positionRuns,0,projection.text.length);
        });
        const cells=(page.spans || []).filter(s=>s.start>=blockRanges[0].start &&
          s.end<=blockRanges.at(-1).end).map(s=>({start:s.start,end:s.end,rect:s.rect,text:page.text.slice(s.start,s.end)}));
        if (!floatingTableEvidence(page,before,after,cells)) continue;
        const between=[...blockRanges,...excludedRanges.filter(r=>r.start>=before.end && r.end<=after.start)]
          .sort((a,b)=>a.start-b.start);
        let cursor=before.end,valid=true;
        for (const range of between) {
          if (range.start<cursor || page.text.slice(cursor,range.start).trim() ||
              (!blockRanges.includes(range) && !flowFurnitureRangeIsValid(range,page.text))) {valid=false;break;}
          cursor=range.end;
        }
        if (!valid || page.text.slice(cursor,after.start).trim()) continue;
        floatingTableGaps.push({pageNumber:page.pageNumber,...{
          pageWidth:pageDimensions(page).width,pageHeight:pageDimensions(page).height},
          before:{start:before.start,end:before.end,rect:before.rect},
          after:{start:after.start,end:after.end,rect:after.rect},blockRanges,
          cellRanges:cells.map(({start,end,rect})=>({start,end,rect}))});
        after.sourceGap='\n';beforeSeed.pieces.push(...afterSeed.pieces);joined.splice(k,1);break;
      }
    }
    return joined;
  }

  function paragraphProjection(pieces, pageMap) {
    const characters = [];
    const positionRuns = [];
    const normalizationOmissions = [];
    let previousMergeable = false;
    const appendSource = (normalizedStart, normalizedEnd, pageNumber, rawStart, rawEnd,
      mergeable) => {
      const previous = positionRuns.at(-1);
      if (mergeable && previousMergeable && previous?.kind === 'source' &&
          previous.pageNumber === pageNumber && previous.normalizedEnd === normalizedStart &&
          previous.rawEnd === rawStart) {
        previous.normalizedEnd = normalizedEnd;
        previous.rawEnd = rawEnd;
      } else {
        positionRuns.push({ normalizedStart, normalizedEnd, pageNumber,
          rawStart, rawEnd, kind: 'source' });
      }
      previousMergeable = mergeable;
    };
    const appendVirtualSpace = () => {
      const normalizedStart = characters.length;
      characters.push(' ');
      positionRuns.push({ normalizedStart, normalizedEnd: normalizedStart + 1,
        pageNumber: null, rawStart: null, rawEnd: null, kind: 'virtual-space' });
      previousMergeable = false;
    };
    const removeTrailingSourceCharacter = () => {
      characters.pop();
      const run = positionRuns.at(-1);
      if (!run || run.kind !== 'source') return;
      normalizationOmissions.push({ pageNumber: run.pageNumber, start: run.rawEnd - 1,
        end: run.rawEnd, kind: 'line-wrap-hyphen' });
      run.normalizedEnd -= 1;
      run.rawEnd -= 1;
      if (run.normalizedEnd <= run.normalizedStart) positionRuns.pop();
      const current = positionRuns.at(-1);
      previousMergeable = current?.kind === 'source' &&
        current.normalizedEnd - current.normalizedStart === current.rawEnd - current.rawStart;
    };
    for (let pieceIndex = 0; pieceIndex < pieces.length; pieceIndex += 1) {
      const piece = pieces[pieceIndex];
      const projection = normalizePdfTextWithOffsets(piece.text);
      if (!projection.normalizedText) continue;
      if (characters.length) {
        const previousPiece = pieces[pieceIndex - 1];
        const trailing = previousPiece?.text.match(/\s+$/u)?.[0] || '';
        const leading = piece.text.slice(0, projection.normalizedToRawStart[0]);
        const gap = trailing + String(piece.sourceGap || '') + leading;
        const dehyphenate = previousPiece?.pageNumber === piece.pageNumber && characters.at(-1) === '-' && joinsBrokenWord(characters.join('')) &&
          /\p{L}\p{M}*-$/u.test(characters.join('')) && /^\p{Ll}/u.test(projection.normalizedText) &&
          /^(?:\r\n|\r|\n)$/u.test(gap);
        if (dehyphenate) {
          removeTrailingSourceCharacter();
        } else if (!(previousPiece?.pageNumber === piece.pageNumber && characters.at(-1) === '-' &&
            isPdfCompoundWrapPrefix(characters.join('')) && /^[\p{L}\d]/u.test(projection.normalizedText) &&
            /^(?:\r\n|\r|\n)[ \t]*$/u.test(gap))) {
          // Real line endings are source whitespace. Mapping them atomically
          // keeps contiguous text in one focus range even in long columns.
          // Check the original text since sourceGap may instead be a placeholder
          // for furniture, a table or a caption between the two lines.
          const previousRun = positionRuns.at(-1);
          const rawEnd = piece.start + projection.normalizedToRawStart[0];
          const samePage = previousRun?.pageNumber === piece.pageNumber;
          const rawGap = samePage && pageMap
            ? pageMap.get(piece.pageNumber)?.text.slice(previousRun.rawEnd, rawEnd) : '';
          if (samePage && (pageMap ? /^\s+$/u.test(rawGap) : /^[ \t]+$/u.test(gap))) {
            const start = characters.length;
            characters.push(' ');
            appendSource(start, start + 1, piece.pageNumber, previousRun.rawEnd, rawEnd, false);
          } else appendVirtualSpace();
        }
      }
      const normalizedBase = characters.length;
      for (let offset = 0; offset < projection.normalizedText.length; offset += 1) {
        characters.push(projection.normalizedText[offset]);
      }
      let index = 0;
      while (index < projection.normalizedText.length) {
        const rawStart = projection.normalizedToRawStart[index];
        const rawEnd = projection.normalizedToRawEnd[index];
        let end = index + 1;
        while (end < projection.normalizedText.length &&
            projection.normalizedToRawStart[end] === rawStart &&
            projection.normalizedToRawEnd[end] === rawEnd) end += 1;
        appendSource(normalizedBase + index, normalizedBase + end, piece.pageNumber,
          piece.start + rawStart, piece.start + rawEnd,
          end - index === 1 && rawEnd - rawStart === 1 &&
          piece.text.slice(rawStart, rawEnd) === projection.normalizedText.slice(index, end));
        index = end;
      }
    }
    return { text: characters.join(''), positionRuns, normalizationOmissions };
  }

  function sourceRanges(positionRuns, start, end) {
    const ranges = [];
    for (const run of positionRuns) {
      if (run.kind !== 'source' || run.normalizedEnd <= start || run.normalizedStart >= end) continue;
      const normalizedStart = Math.max(start, run.normalizedStart);
      const normalizedEnd = Math.min(end, run.normalizedEnd);
      const oneToOne = run.normalizedEnd - run.normalizedStart === run.rawEnd - run.rawStart;
      const rawStart = oneToOne
        ? run.rawStart + normalizedStart - run.normalizedStart : run.rawStart;
      const rawEnd = oneToOne
        ? run.rawStart + normalizedEnd - run.normalizedStart : run.rawEnd;
      const previous = ranges.at(-1);
      if (previous && previous.pageNumber === run.pageNumber && rawStart <= previous.end + 3) {
        previous.end = Math.max(previous.end, rawEnd);
      } else {
        ranges.push({ pageNumber: run.pageNumber, start: rawStart, end: rawEnd });
      }
    }
    return ranges;
  }

  function pageDimensions(page = {}) {
    return { width: Number(page.pageWidth) ||
        Math.abs(Number(page.view?.[2]) - Number(page.view?.[0])) || 0,
    height: Number(page.pageHeight) ||
        Math.abs(Number(page.view?.[3]) - Number(page.view?.[1])) || 0 };
  }

  function pointInsidePage(x, y, page) {
    const dimensions = pageDimensions(page);
    return x >= 0 && y >= 0 && (!dimensions.width || x <= dimensions.width) &&
      (!dimensions.height || y <= dimensions.height);
  }

  const validatePdfQuadPoints = typeof dependency.validatePdfQuadPoints === 'function'
    ? dependency.validatePdfQuadPoints
    : () => [];

  function validRect(value, page) {
    if (!value) return null;
    const rect = [value.left, value.top, value.right, value.bottom].map(Number);
    if (!rect.every(Number.isFinite) || rect[2] <= rect[0] || rect[3] <= rect[1] ||
        !pointInsidePage(rect[0], rect[1], page) ||
        !pointInsidePage(rect[2], rect[3], page)) return null;
    return { left: rect[0], top: rect[1], right: rect[2], bottom: rect[3] };
  }

  function documentRanges(pages, start, end) {
    const ranges = [];
    for (const page of pages) {
      if (page.pageNumber < start.pageNumber || page.pageNumber > end.pageNumber) continue;
      const rangeStart = page.pageNumber === start.pageNumber ? start.offset : 0;
      const rangeEnd = page.pageNumber === end.pageNumber ? end.offset : page.text.length;
      if (rangeEnd > rangeStart) ranges.push({ pageNumber: page.pageNumber,
        start: rangeStart, end: rangeEnd });
    }
    return ranges;
  }

  // A printed page number can be emitted *between* columns by PDF.js. Require
  // the same physical position and printed-to-logical offset on three pages.
  // Never discard isolated numbers, statistics or figure labels on that basis.
  function marginSeries(pages, byPage) {
    const groups = new Map();
    for (const page of pages) {
      const { width, height } = pageDimensions(page);
      if (!width || !height) continue;
      const remember = (key, span, kind) => {
        const rows = groups.get(key) || [];
        rows.push({ pageNumber: page.pageNumber, start: span.start, end: span.end,
          rect: span.rect, pageWidth: width, pageHeight: height, kind });
        groups.set(key, rows);
      };
      const margin = (page.spans || []).filter(({ rect: r }) => r && r.bottom - r.top <= 14 &&
        (r.bottom <= height * 0.075 || r.top >= height * 0.915));
      // A CJK running title can be a stream of separate character boxes.
      // Require the complete row at a consistent position across pages.
      const hanRows = new Map();
      for (const span of margin) {
        if (!(span.rect.bottom < height * 0.065 || span.rect.top > height * 0.94)) continue;
        const y = Math.round(span.rect.top);
        if (!hanRows.has(y)) hanRows.set(y, []);
        hanRows.get(y).push(span);
      }
      for (const [y, row] of hanRows) {
        const value = row.map(s => page.text.slice(s.start, s.end).trim()).join('');
        if ((value.match(/\p{Script=Han}/gu) || []).length < 3 || value.length > 100 ||
            (/[。！？]$/u.test(value) && !/论文集|期刊|学报/u.test(value))) continue;
        row.forEach((span, i) => remember('margin:' + y + ':' + value + ':' + i, span,
          y < height / 2 ? 'running-header' : 'running-footer'));
      }
      // An italicized species name can split a running title into several
      // native spans. Only remove an isolated, complete row repeated at the
      // same coordinates on at least three pages (enforced by groups below).
      for (const [y, row] of hanRows) {
        if (y > height * 0.05 || row.length < 2 || row.length > 16) continue;
        const first = row[0].rect, last = row.at(-1).rect;
        if (first.left < width * 0.45 || last.right < width * 0.8 ||
            row.some((s, i) => s.rect.bottom > height * 0.065 ||
              (i && (s.rect.left < row[i-1].rect.left || s.rect.left - row[i-1].rect.right > 8)))) continue;
        const value = row.map(s => page.text.slice(s.start, s.end).trim()).join(' ');
        if (!/^\p{Lu}[\p{L}\d .,:&()'-]{24,120}$/u.test(value) || /[.!?]$/u.test(value) ||
            /^(?:fig(?:ure)?\.?|table)\s*\d/iu.test(value)) continue;
        if ((page.spans || []).some(s => s.rect && s.rect.top > first.bottom &&
           s.rect.top - first.bottom < 14 && s.rect.right > first.left)) continue;
        row.forEach((span, i) => remember('split-title:' + y + ':' + Math.round(first.left) + ':' + value + ':' + i,
          span, 'running-header'));
      }
      // Large diagonal conference watermarks are sometimes emitted between
      // ordinary lines. Never discard a value on text or font size alone.
      for (const span of page.spans || []) {
        const r = span.rect;
        if (!r || r.bottom - r.top < height * 0.16 || r.right - r.left < width * 0.2 ||
            r.left < width * 0.15 || r.right > width * 0.85 || r.top < height * 0.15 || r.bottom > height * 0.85) continue;
        const value = page.text.slice(span.start, span.end).trim();
        if (/^(?:[A-Z]{2,12}(?:\s+(?:19|20)\d{2})?|(?:19|20)\d{2})$/u.test(value))
          remember('watermark:' + value + ':' + Math.round(r.left) + ':' + Math.round(r.top), span, 'watermark');
      }
      for (const span of margin) {
        const { start, end, rect } = span;
        const text = page.text.slice(start, end).trim();
        if (!text || text.length > 140) continue;
        const number = /^\d{1,6}$/u.test(text);
        const header = rect.bottom <= height * 0.075;
        const center = (rect.left + rect.right) / 2;
        // Short running rubrics can sit close to the first heading. Require
        // the same type size and margin position across at least three pages,
        // allowing a journal to mirror the label on verso and recto pages.
        if (header && rect.bottom <= height * 0.055 && /^(?:Articles?|REPORTS)$/u.test(text) &&
            (rect.right <= width * 0.2 || rect.left >= width * 0.8) &&
            !margin.some(other => other !== span && Math.abs(other.rect.top - rect.top) < 4 &&
              Math.max(other.rect.left - rect.right, rect.left - other.rect.right) < 15)) {
          remember(['rubric', text, Math.round(rect.top), Math.round(rect.bottom - rect.top),
            Math.round(Math.min(rect.left, width - rect.right) / 4)].join('|'), span, 'running-header');
          continue;
        }
        if (number && ((header && center > width * 0.2 && center < width * 0.8) ||
            (!header && center > width * 0.2 && center < width * 0.8 &&
              Math.abs(center - width / 2) > width * 0.04))) continue;
        if (!number && !/^(?:https?:\/\/|10\.\d{4,9}\/|(?:[\w-]+\.)+(?:com|org|net)$)|\b(?:vol\.?|issue)\s*\d|^R E S E A R C H$|^A R T I C L E$/iu.test(text) &&
            !(header && /^\p{Lu}[\p{L} &-]{3,32}$/u.test(text) && margin.some(other =>
              Math.abs(other.rect.top - rect.top) < 3 && /\b(?:vol\.?|issue)\s*\d/iu.test(page.text.slice(other.start, other.end))))) continue;
        if (number && (page.spans || []).some(other => other !== span && other.rect &&
            Math.abs(other.rect.top - rect.top) < 3 &&
            Math.max(other.rect.left - rect.right, rect.left - other.rect.right) < 12)) continue;
        const key = [number ? 'n' + (Number(text) - page.pageNumber) : text,
          Math.round(center / width * 20), Math.round(rect.top / height * 100)].join('|');
        remember(key, span, number ? 'folio' : header ? 'running-header' : 'running-footer');
      }
    }
    for (const group of groups.values()) {
      if (new Set(group.map(item => item.pageNumber)).size < 3) continue;
      for (const { pageNumber, ...item } of group) {
        const ranges = byPage.get(pageNumber) || [];
        if (!ranges.some(r => r.start === item.start && r.end === item.end)) ranges.push(item);
        byPage.set(pageNumber, ranges);
      }
    }
  }

  function repeatedFurnitureByPage(pages) {
    const byPage = new Map();
    if (typeof dependency.classifyPdfPageFurnitureSegments === 'function') {
      for (const page of pages) {
        const dimensions = pageDimensions(page);
        const spans = (Array.isArray(page.spans) ? page.spans : []).filter(span => span.rect);
        const classified = dependency.classifyPdfPageFurnitureSegments(spans.map(span => ({
          ...span, text: String(page.text || '').slice(span.start, span.end)
        })), { left: 0, top: 0, right: dimensions.width, bottom: dimensions.height }, { pageNumber: page.pageNumber });
        const ranges = classified.filter(item => item.furniture).map(item => ({
          start: item.start, end: item.end, kind: item.kind, rect: item.rect,
          pageWidth: dimensions.width, pageHeight: dimensions.height
        }));
        for (const span of spans) {
          const match=page.text.slice(span.start,span.end).trim().match(/^Page\s+(\d+)\s+of\s+(\d+)$/u);
          const range={start:span.start,end:span.end,kind:'page-number',rect:span.rect,
            pageWidth:dimensions.width,pageHeight:dimensions.height};
          if (match && Number(match[1])===page.pageNumber && Number(match[2])>=page.pageNumber &&
              flowFurnitureRangeIsValid(range,page.text)) ranges.push(range);
          const value=page.text.slice(span.start,span.end).trim(),rect=span.rect;
          if (/^Please cite this article in press as:/iu.test(value) && rect.bottom<=dimensions.height*.04)
            ranges.push({...range,kind:'publisher-citation'});
          if (value==='ll' && rect.top>=0 && rect.bottom<=dimensions.height*.11 &&
              rect.bottom-rect.top>=12 && (rect.right<=dimensions.width*.2 || rect.left>=dimensions.width*.8) &&
              spans.some(s=>/^https:\/\/doi\.org\//u.test(page.text.slice(s.start,s.end)) && s.rect.bottom<=dimensions.height*.04))
            ranges.push({...range,kind:'publisher-running-header'});
        }
        // Cell/Neuron place a two-part publisher mark between column text in
        // the native stream. Identify both physical margin items, not body prose.
        for (const label of spans.filter(span => page.text.slice(span.start, span.end).trim() === 'OPEN ACCESS' &&
          span.rect.top >= 0 && span.rect.bottom <= dimensions.height * 0.14 &&
          (span.rect.left >= dimensions.width * 0.7 || span.rect.right <= dimensions.width * 0.3))) {
          const logo = spans.find(span => page.text.slice(span.start, span.end).trim() === 'll' &&
            span.rect.left >= label.rect.left && span.rect.right <= label.rect.right + 4 &&
            span.rect.bottom <= label.rect.top + 4 && label.rect.top - span.rect.bottom <= 20);
          const article=logo && spans.find(span=>/^Articles?$/u.test(page.text.slice(span.start,span.end).trim()) &&
            span.rect.bottom-span.rect.top>=12 && span.rect.bottom-span.rect.top<=24 &&
            Math.abs(span.rect.top-label.rect.top)<=20 && span.rect.bottom<=dimensions.height*.14 &&
            (label.rect.left>=dimensions.width*.7 ? span.rect.right<=dimensions.width*.3 : span.rect.left>=dimensions.width*.7) &&
            !spans.some(other=>other!==span &&
              Math.min(other.rect.bottom,span.rect.bottom)-Math.max(other.rect.top,span.rect.top)>
                Math.min(other.rect.bottom-other.rect.top,span.rect.bottom-span.rect.top)*.4 &&
              Math.max(other.rect.left-span.rect.right,span.rect.left-other.rect.right,0)<20));
          if (logo) for (const span of [logo, label,...(article?[article]:[])]) ranges.push({ start: span.start, end: span.end,
            kind: 'publisher-running-header', rect: span.rect,
            pageWidth: dimensions.width, pageHeight: dimensions.height });
        }
        if (ranges.length) byPage.set(page.pageNumber, ranges);
      }
    }
    marginSeries(pages, byPage);
    const appearances = new Map();
    for (const page of pages) {
      const supplied = (Array.isArray(page.spans) ? page.spans : []).filter(span => span.rect &&
        Number.isSafeInteger(span.start) && Number.isSafeInteger(span.end));
      const lines = supplied.length ? supplied.map(span => ({ text: page.text.slice(span.start, span.end),
        start: span.start, end: span.end, rect: span.rect })) :
        [...page.text.matchAll(/[^\r\n]+/gu)].map(match => ({ text: match[0], start: match.index,
          end: match.index + match[0].length, rect: combinedLineRect(page, match.index, match.index + match[0].length) }));
      for (const line of lines) {
        const normalizedText = line.text.normalize('NFKC').replace(/\s+/gu, ' ').trim().toLowerCase();
        if (!normalizedText) continue;
        // A native item can be a single inline glyph or citation/statistical
        // token. Repetition at a printable edge does not make "P", "0.0001"
        // or a reused figure label a running header/footer.
        if ((!/\s/u.test(normalizedText) && !/^(?:articles?|research|neuroscience)$/u.test(normalizedText)) ||
            /^(?:fig(?:ure)?|table)\s*(?:s\s*)?\d/iu.test(normalizedText)) continue;
        const { start, end, rect } = line;
        // Repeated inline statistics or a caption continuation are still body
        // text. Only an isolated margin item is a running-furniture candidate.
        if (rect && lines.some(other => {
          if (other === line || !other.rect) return false;
          const height = rect.bottom - rect.top;
          const otherHeight = other.rect.bottom - other.rect.top;
          const overlap = Math.min(rect.bottom, other.rect.bottom) -
            Math.max(rect.top, other.rect.top);
          const horizontalGap = Math.max(other.rect.left - rect.right, rect.left - other.rect.right, 0);
          if (overlap >= Math.min(height, otherHeight) * 0.4 &&
              horizontalGap <= Math.max(24, height * 2.8)) return true;
          const horizontalOverlap = Math.min(rect.right, other.rect.right) -
            Math.max(rect.left, other.rect.left);
          const verticalGap = Math.max(other.rect.top - rect.bottom, rect.top - other.rect.bottom, 0);
          return horizontalOverlap > 0 && overlap <= 0 &&
            verticalGap < Math.max(8, Math.min(height, otherHeight) * 1.2);
        })) continue;
        const entries = appearances.get(normalizedText) || [];
        entries.push({ pageNumber: page.pageNumber, start, end, rect,
          pageHeight: Number(page.pageHeight) || 0, pageWidth: Number(page.pageWidth) || 0 });
        appearances.set(normalizedText, entries);
      }
    }
    for (const entries of appearances.values()) {
      if (new Set(entries.map(item => item.pageNumber)).size < 2) continue;
      for (const entry of entries) {
        if (!entry.rect || !entry.pageHeight) continue;
        const atEdge = entry.rect.bottom / entry.pageHeight <= 0.08 ||
          entry.rect.top / entry.pageHeight >= 0.94 || (entry.pageWidth > 0 &&
          (entry.rect.left / entry.pageWidth <= 0.04 || entry.rect.right / entry.pageWidth >= 0.96));
        if (!atEdge) continue;
        const ranges = byPage.get(entry.pageNumber) || [];
        if (ranges.some(r => r.start === entry.start && r.end === entry.end)) continue;
        ranges.push({ start: entry.start, end: entry.end, kind: 'repeated-page-furniture',
          rect: entry.rect, pageWidth: entry.pageWidth, pageHeight: entry.pageHeight });
        byPage.set(entry.pageNumber, ranges);
      }
    }
    return byPage;
  }

  function pdfHeadingTitleFragments(heading, rawText) {
    const ranges = heading?.titleRanges;
    if (!Array.isArray(ranges) || ranges.length < 2 || ranges.length > 32 ||
        ranges[0]?.start !== heading.start || ranges[0]?.end !== heading.end ||
        ranges.some(range => !Number.isSafeInteger(range?.start) || !Number.isSafeInteger(range?.end) ||
          range.start < 0 || range.end <= range.start || range.end > rawText.length)) return null;
    const ordered = [...ranges].sort((a, b) => a.start - b.start);
    if (ordered.some((range, i) => i > 0 && range.start < ordered[i - 1].end)) return null;
    const title = ranges.map(range => rawText.slice(range.start, range.end)).join(' ')
      .normalize('NFKC').replace(/\s+/gu, ' ').trim()
      .replace(/-\s+(?=\p{Ll})/gu, '-').replace(/\s+([+−])(?=\s|$)/gu, '$1');
    if (title !== String(heading.normalizedText || '').normalize('NFKC').replace(/\s+/gu, ' ').trim()) return null;
    return { ranges, title };
  }

  // Draft pure helper for insertion into the existing synchronous index factory.
  // It never rewrites text or invents source offsets. References context and any
  // excluded publisher gap are supplied by the index's authoritative classifiers.
  function segmentPdfReferenceEntries(input={}) {
   const original=Array.isArray(input.seeds)?input.seeds:[];
   const ranges=Array.isArray(input.referenceRanges)?input.referenceRanges:[];
   const diagnostics=[];
   if(!ranges.length)return {seeds:original,diagnostics};
   const pages=new Map((input.pages||[]).map(p=>[p.pageNumber,p]));
   const approved=input.approvedGapRanges||[];
   const tokens=[];
   for(const seed of original)for(const piece of seed.pieces||[]){
    const page=pages.get(piece.pageNumber),raw=String(page?.text||'');
    const cuts=[piece.start,piece.end,...ranges.filter(r=>r.pageNumber===piece.pageNumber&&r.start<piece.end&&r.end>piece.start).flatMap(r=>[Math.max(piece.start,r.start),Math.min(piece.end,r.end)])].sort((a,b)=>a-b);
    for(let i=1;i<cuts.length;i++){
     const start=cuts[i-1],end=cuts[i];if(end<=start)continue;
     const value=start===piece.start&&end===piece.end?piece:{...piece,start,end,text:raw.slice(start,end)};
     tokens.push({seed,piece:value,selected:ranges.some(r=>r.pageNumber===piece.pageNumber&&r.start<=start&&r.end>=end)});
    }
   }
   const gapIsAllowed=(a,b)=>{
    if(a.pageNumber===b.pageNumber){
     if(b.start<a.end)return false;
     const raw=String(pages.get(a.pageNumber)?.text||'');let cursor=a.end;
     for(const r of approved.filter(r=>r.pageNumber===a.pageNumber&&r.end>a.end&&r.start<b.start).sort((x,y)=>x.start-y.start)){
      if(r.start<cursor||raw.slice(cursor,r.start).trim())return false;
      cursor=r.end;
     }
     return !raw.slice(cursor,b.start).trim();
    }
    if(b.pageNumber!==a.pageNumber+1||!a.rect||!b.rect)return false;
    const h=a.rect.bottom-a.rect.top,nh=b.rect.bottom-b.rect.top;
    const prior=pages.get(a.pageNumber),next=pages.get(b.pageNumber);
    const priorWidth=Number(prior?.pageWidth||prior?.width||0),nextWidth=Number(next?.pageWidth||next?.width||0);
    const priorHeight=Number(prior?.pageHeight||prior?.height||0),nextHeight=Number(next?.pageHeight||next?.height||0);
    const sameColumn=Math.abs(a.rect.left-b.rect.left)<=h*4;
    const rightBottomToLeftTop=priorWidth>0&&nextWidth>0&&a.rect.left>priorWidth*.45&&
     b.rect.left<nextWidth*.5&&a.rect.bottom>priorHeight*.8&&b.rect.top<nextHeight*.25&&
     a.rect.right-a.rect.left>priorWidth*.2&&b.rect.right-b.rect.left>nextWidth*.2;
    return h>0&&nh>=h*.75&&nh<=h*1.35&&a.rect.bottom>priorHeight*.6&&
     b.rect.top>nextHeight*.04&&b.text.trim().length>=8&&(sameColumn||rightBottomToLeftTop);
   };
   const authorStart=value=>{
    const name=value.replace(/^(?:(?:de|van|von|der|den|da|del|di|dos|la|le|du|al)[ '-]){1,2}(?=\p{Lu})/u,'');
    // U+FFFD is preserved in raw text; a PDF's missing accent glyph must not
    // erase an otherwise evidenced author/number boundary in References.
    return /^[\p{Lu}][\p{L}\p{M}\uFFFD'’ .\-‐–]{1,70},\s*\p{Lu}/u.test(name)||
     /^[\p{Lu}][\p{L}\p{M}\uFFFD'’\-–]+(?:\s+[\p{L}\uFFFD'’\-–]+){0,2}\s+[A-Z][A-Za-z\-‐–]{0,8}(?:,|\.|\s)/u.test(name);
   };
   const rawAnchor=(piece,index,following)=>{
    const value=piece.text.replace(/\s+/gu,' ').trim(),m=/^(?:\[(\d{1,4})\]|(\d{1,4})[.)])\s+(.+)$/u.exec(value);
    if(m&&(authorStart(m[3]) || /^(?:\p{Lu}\.\s*){1,4}\p{Lu}\p{L}+/u.test(m[3])))
      return {index,number:Number(m[1]||m[2]),style:'numbered',piece};
    // The year may be on a later line or at the end of the citation. In
    // those styles require a surname and initials plus a visible indent.
    const a=piece.rect,b=following?.rect;
    const indent=a&&b&&piece.pageNumber===following.pageNumber && b.top>=a.bottom &&
      b.top-a.bottom<(a.bottom-a.top)*1.5 && Math.abs(b.left-a.left)>=(a.bottom-a.top)*.45 &&
      Math.abs(b.left-a.left)<=(a.bottom-a.top)*3;
    if(authorStart(value)&&(/\((?:18|19|20)\d{2}[a-z]?\)/u.test(value) ||
       indent && /^[\p{L}][\p{L}\p{M}'’ .\-‐–]{1,60},\s*\p{Lu}\./u.test(value)))
      return {index,number:null,style:'author-year',piece,firstIndented:indent&&b.left<a.left};
    return null;
   };
   const output=[];
   const continuationGeometry=(prior,next)=>{
    if(/^[•●◦▪⁃]\s*/u.test(next.text.trim()))return false;
    if(prior.pageNumber!==next.pageNumber)return gapIsAllowed(prior,next);
    const a=prior.rect,b=next.rect;if(!a||!b)return false;
    const h=a.bottom-a.top,nh=b.bottom-b.top;
    if(!(h>0&&nh>=h*.7&&nh<=h*1.35))return false;
    const dx=b.left-a.left,dy=b.top-a.top,gap=b.top-a.bottom;
    // A completed hanging entry followed by an outdented, separated block has
    // ended. New numbered anchors are handled before this continuation guard.
    if(dx< -Math.max(3,h*.65)&&gap>Math.max(4,h*.8)&&
       /[.!?。！？][)\]}'”’」』]*$/u.test(prior.text.trim())&&/^[\p{Lu}©]/u.test(next.text.trim()))return false;
    if(Math.abs(dx)<=h*5)return dy>=-h*.5&&gap<=Math.max(12,h*2.5);
    // A real column continuation returns upward into the next column. A later
    // floating box to the right and below is a separate block, even in References.
    return dx>80&&dy< -h*2;
   };
   const appendOriginal=t=>{
    const last=output.at(-1);
    if(last?._originalSeed===t.seed)last.pieces.push(t.piece);
    else output.push({...t.seed,pieces:[t.piece],_originalSeed:t.seed});
   };
   const processRun=run=>{
    const continuation = ranges.find(r => r.continued && run[0].piece.pageNumber === r.pageNumber &&
      run[0].piece.start >= r.start && run.at(-1).piece.end <= r.end);
    const found = run.map((t, i) => {
      const number = continuation?.continued.get?.(t.piece.start);
      return number ? { index: i, number, style: 'numbered', piece: t.piece, verified: true } :
        rawAnchor(t.piece, i, run[i + 1]?.piece);
    }).filter(Boolean);
    // An author-year on an indented continuation line of a numbered reference is
    // not another entry and must not truncate the enclosing entry's year evidence.
    const candidates=found.some(a=>a.style==='numbered')?found.filter(a=>a.style==='numbered'):found;
    const accepted=candidates.filter((a,i)=>{
     const until=candidates[i+1]?.index??run.length;
     const body=run.slice(a.index,until).map(t=>t.piece.text).join(' ');
     const submitted=a.style==='numbered'&&/(?:^|[.\s])(?:submitted|in press|forthcoming)\.?$/iu.test(body)&&
      candidates.some(b=>b.number===a.number-1)&&candidates.some(b=>b.number===a.number+1);
     if((!/\b(?:18|19|20)\d{2}[a-z]?\b/u.test(body)&&!submitted)||body.length>4000)return false;
     const r=a.piece.rect,h=r?.bottom-r?.top;if(!(h>0&&h<=18))return false;
     const following=run[a.index+1]?.piece,fr=following?.rect;
     const hanging=fr&&following.pageNumber===a.piece.pageNumber&&fr.top>=r.bottom&&
      fr.top-r.bottom<h*3&&fr.left-r.left>=h*.45&&fr.left-r.left<=h*5;
     const partner=candidates.some((b,j)=>{
      if(i===j||a.style!==b.style||Boolean(a.firstIndented)!==Boolean(b.firstIndented))return false;
      if(a.style==='numbered'&&Math.abs(a.number-b.number)!==1)return false;
      const br=b.piece.rect;if(!br)return false;
      return (b.piece.pageNumber===a.piece.pageNumber&&Math.abs(br.left-r.left)<=h*.6)||
        (a.style==='numbered'&&(Math.abs(br.left-r.left)>80||
         (Math.abs(b.piece.pageNumber-a.piece.pageNumber)===1&&Math.abs(br.left-r.left)<=h*.6)));
     });
     const completeSingleLine=a.style==='numbered'&&(
      /\b(?:18|19|20)\d{2}[a-z]?\s*[;:]\s*\d/u.test(body)||
      /https?:\/\/\s*doi\.\s*org\//u.test(body)||
      /\b\d+\s*,\s*\w?\d+\s*\((?:18|19|20)\d{2}[a-z]?\)\./u.test(body)||
      /\b(?:18|19|20)\d{2}[a-z]?\)\..*\b\d+\s*,\s*\d+[–-]\d+/u.test(body));
     // Some journals indent the numbered first line instead of continuation
     // lines. Require a neighbouring number and bibliographic evidence so a
     // numbered list of prose with dates cannot trigger this exception.
     const numberedIndent=a.style==='numbered'&&fr&&following.pageNumber===a.piece.pageNumber&&
      fr.top>=r.bottom&&fr.top-r.bottom<h*1.5&&r.left-fr.left>=h*.45&&r.left-fr.left<=h*3&&
      /\(\s*(?:18|19|20)\d{2}[a-z]?\s*\)\s*\d/u.test(body)&&/\bdoi\s*:\s*10\.\d{4,9}\//iu.test(body);
     return partner&&(a.verified||hanging||completeSingleLine||a.firstIndented||numberedIndent);
    });
    if(accepted.length<2){run.forEach(appendOriginal);return;}
    let active=null,anchorIndex=0;
    for(let i=0;i<run.length;i++){
     const t=run[i],a=accepted[anchorIndex];
     if(a&&a.index===i){
      active={...t.seed,pieces:[],referenceEntry:true,referenceEntryNumber:a.number,
       referenceEntryStart:{pageNumber:t.piece.pageNumber,start:t.piece.start}};
      output.push(active);anchorIndex++;
      diagnostics.push({kind:'reference-entry-start',pageNumber:t.piece.pageNumber,start:t.piece.start,number:a.number,style:a.style});
     }
     if(active&&active.pieces.length&&!continuationGeometry(active.pieces.at(-1),t.piece))active=null;
     if(active){
      const prior=active.pieces.at(-1),piece={...t.piece};
      if(prior)piece.sourceGap=prior.pageNumber===piece.pageNumber?
       String(pages.get(piece.pageNumber)?.text||'').slice(prior.end,piece.start):'\n';
      // The provenance-bound index handles the actual approved gap, never its text.
      if(prior&&piece.sourceGap.trim())piece.sourceGap='\n';
      active.pieces.push(piece);
     }else appendOriginal(t);
    }
   };
   let run=[];
   const flush=()=>{if(run.length)processRun(run);run=[];};
   for(const t of tokens){
    if(!t.selected){flush();appendOriginal(t);continue;}
    if(run.length&&!gapIsAllowed(run.at(-1).piece,t.piece))flush();
    run.push(t);
   }
   flush();
   if(!diagnostics.length)return {seeds:original,diagnostics};
   return {seeds:output.map(({_originalSeed,...seed})=>seed),diagnostics};
  }

  // Some journals resume their numbered references after Methods with no
  // second References heading. Require a complete, consecutive series bounded
  // by back-matter labels, dated endings, and repeated author/initial syntax.
  function continuedReferenceRange(page, previousPage) {
    const spans = page.spans || [];
    const end = spans.find(s => s.rect && /^Acknowledg(?:e)?ments$/iu.test(page.text.slice(s.start, s.end).trim()))?.start;
    if (!end || !/\b(?:Data|Code) availability\b/u.test((previousPage?.text || '') + ' ' + page.text.slice(0, end))) return null;
    const numbers = spans.filter(s => s.rect && s.start < end && s.rect.bottom - s.rect.top <= 10 &&
      /^\d{2,4}\.$/u.test(page.text.slice(s.start, s.end).trim()));
    if (numbers.length < 4) return null;
    const continued = new Map();
    let authors = 0, lastNumber;
    for (const [i, span] of numbers.entries()) {
      const number = Number.parseInt(page.text.slice(span.start, span.end), 10);
      const value = page.text.slice(span.end, numbers[i + 1]?.start ?? end).trim();
      if ((i && number !== lastNumber + 1) || value.length > 1600 ||
          !/\([^()]{0,48}\b(?:18|19|20)\d{2}[a-z]?\)\.$/u.test(value)) return null;
      if (/^\p{Lu}[\p{L}'’ -]{1,48},\s+\p{Lu}\./u.test(value)) authors++;
      continued.set(span.start, number);
      lastNumber = number;
    }
    return authors >= numbers.length * 0.7 ? { pageNumber: page.pageNumber, start: numbers[0].start, end, continued } : null;
  }

  // Some journals switch directly from acknowledgements to a numbered
  // bibliography. Only accept a sustained sequence of small separate labels
  // with repeated journal year/volume/page records and author names.
  function unheadedReferenceRange(page) {
    const labels = (page.spans || []).filter(span => span.rect &&
      span.rect.bottom - span.rect.top <= 9 && /^\d{1,4}\.$/u.test(page.text.slice(span.start,span.end).trim()));
    if (labels.length < 6) return null;
    const continued = new Map();
    let last, citations = 0;
    for (const [i,label] of labels.entries()) {
      const number = Number.parseInt(page.text.slice(label.start,label.end),10);
      if (!number || (i && number !== last + 1)) return null;
      const value = page.text.slice(label.end,labels[i+1]?.start ?? page.text.length).trim();
      if (value.length > 1400) return null;
      if (/^\p{Lu}[\p{L}\p{M}'’.\- ]{1,60}(?:,|\.|\s+et al\b)/u.test(value) &&
          /\b(?:19|20)\d{2};\d{1,4}(?:\([^)]{1,16}\))?:\w/u.test(value)) citations++;
      continued.set(label.start,number);
      last = number;
    }
    if (citations < labels.length * 0.75) return null;
    return { pageNumber: page.pageNumber, start: labels[0].start, end: page.text.length, continued };
  }

  function referenceContextRanges(pages,headings,outlineEntries) {
    const isRef=value=>/^(?:references(?: and notes)?|bibliography|参考文献)$/iu.test(String(value||'').trim());
    const anchors=headings.filter(h=>isRef(h.normalizedText||h.title)).map(h=>({pageNumber:h.pageNumber,start:h.start,end:h.end}));
    for(const page of pages){
      const sizes=(page.spans||[]).filter(s=>s.rect).map(s=>s.rect.bottom-s.rect.top).filter(h=>h>0).sort((a,b)=>a-b);
      const median=sizes[Math.floor(sizes.length/2)]||0;
      for(const span of page.spans||[]){
        if(!span.rect || !isRef(page.text.slice(span.start,span.end)))continue;
        const hint=outlineEntries.some(h=>h.pageNumber===page.pageNumber&&isRef(h.title||h.normalizedText));
        const numberedNotes = /^references and notes$/iu.test(page.text.slice(span.start,span.end).trim()) &&
          /^\s*1\.\s+\p{Lu}\..{1,450}\s2\.\s+\p{Lu}\./su.test(page.text.slice(span.end,span.end+490));
        if(span.bold===true || span.rect.bottom-span.rect.top>median*1.12 || hint || numberedNotes)
          anchors.push({pageNumber:page.pageNumber,start:span.start,end:span.end});
      }
    }
    const unique=[...new Map(anchors.map(a=>[a.pageNumber+':'+a.start,a])).values()]
      .sort((a,b)=>a.pageNumber-b.pageNumber||a.start-b.start);
    const result=[];
    for(const anchor of unique){
      const next=headings.find(h=>!isRef(h.normalizedText||h.title) &&
        (h.pageNumber>anchor.pageNumber||h.pageNumber===anchor.pageNumber&&h.start>anchor.end));
      for(const page of pages){
        if(page.pageNumber<anchor.pageNumber || next&&page.pageNumber>next.pageNumber)continue;
        const start=page.pageNumber===anchor.pageNumber?anchor.end:0;
        const end=next&&page.pageNumber===next.pageNumber?next.start:page.text.length;
        if(end>start)result.push({pageNumber:page.pageNumber,start,end});
      }
    }
    for (const [i, page] of pages.entries()) {
      const range = continuedReferenceRange(page, pages[i - 1]) || unheadedReferenceRange(page);
      if (range && !result.some(r => r.pageNumber === range.pageNumber && r.start < range.end && r.end > range.start))
        result.push(range);
    }
    return result;
  }

  // Saved publisher paragraphs may confirm existing PDF line boundaries. They
  // never supply text, offsets, section titles or rectangles to the PDF reader.
  function reconcileOutlineBoundaries(seeds, hints, documentHash, pageMap, furnitureByPage, changes) {
    const {outlineComparisonText:normalize, outlineParagraphKey:key} = dependency;
    if (!normalize || !key || hints?.documentHash !== documentHash || hints.sourceHash === documentHash ||
        !/^[a-f0-9]{64}$/u.test(hints.sourceHash) || !Array.isArray(hints.keys) ||
        hints.keys.length < 3 || hints.keys.length > 5000) return seeds;
    const keys = new Set(hints.keys);
    if (keys.size !== hints.keys.length || hints.keys.some(k =>
      typeof k !== 'string' || !/^(?:[89]\d|[1-9]\d{2}|[123]\d{3}):[\da-f]{1,8}:[\da-f]{1,8}$/u.test(k))) return seeds;
    const lengths = new Set(hints.keys.map(k => Number(k.split(':')[0])));
    const texts = seeds.map(s => normalize(paragraphProjection(s.pieces, pageMap).text));
    const stream = texts.join('');
    const unique = text => {
      const at = stream.indexOf(text);
      return at >= 0 && stream.indexOf(text, at + 1) < 0;
    };
    const known = text => lengths.has(text.length) && keys.has(key(text));
    const blocked = seeds.map((s, i) => s.referenceEntry || !texts[i] ||
      s.pieces.some(p => p.standalone) || /^(?:fig(?:ure)?\.?|table)\s*S?\d/iu.test(s.pieces[0].text.trim()));
    let confirmed = 0;
    for (let i = 0; i < seeds.length; i++) {
      if (!blocked[i] && known(texts[i])) {
        blocked[i] = true;
        if (confirmed < 2 && unique(texts[i])) confirmed++;
      }
    }
    if (confirmed < 2) return seeds;
    const valid = (pieces, text) => {
      const p = paragraphProjection(pieces, pageMap);
      const ranges = sourceRanges(p.positionRuns, 0, p.text.length);
      return normalize(p.text) === text && ranges.length > 0 && ranges.length <= 64 &&
        new Set(ranges.map(r => r.pageNumber)).size <= 4;
    };
    const adjacent = (a, b) => {
      const left = pageMap.get(a.pageNumber), right = pageMap.get(b.pageNumber);
      if (left === right) return b.start > a.end && !left.text.slice(a.end, b.start).trim();
      return b.pageNumber === a.pageNumber + 1 &&
        intervalIsFurniture(left, a.end, left.text.length, furnitureByPage.get(a.pageNumber) || []) &&
        intervalIsFurniture(right, 0, b.start, furnitureByPage.get(b.pageNumber) || []);
    };
    const result = [];
    for (let i = 0; i < seeds.length; i++) {
      const seed = seeds[i], pieces = seed.pieces, text = texts[i];
      if (blocked[i] || text.length >= 8000) { result.push(seed); continue; }
      // Require a single interpretation. Never move a boundary inside a line.
      const options = [];
      let combined = text;
      for (let j = i + 1; j < Math.min(i + 4, seeds.length) && combined.length < 4000; j++) {
        if (blocked[j] || !adjacent(seeds[j-1].pieces.at(-1), seeds[j].pieces[0])) break;
        combined += texts[j];
        if (!known(combined) || !unique(combined)) continue;
        const joined = seeds.slice(i, j + 1).flatMap((s, n) => n === 0 ? s.pieces :
          [{...s.pieces[0], sourceGap:'\n'}, ...s.pieces.slice(1)]);
        if (valid(joined, combined)) options.push({end:j, groups:[joined]});
      }
      let offset = 0;
      for (let k = 1; k < pieces.length && text.length >= 160; k++) {
        offset += normalize(pieces[k-1].text).length;
        if (!lengths.has(offset) || !lengths.has(text.length - offset)) continue;
        const a = text.slice(0, offset), b = text.slice(offset);
        if (!known(a) || !known(b) || !unique(a) || !unique(b)) continue;
        const left = pieces.slice(0, k), right = pieces.slice(k);
        if (valid(left, a) && valid(right, b)) options.push({end:i, groups:[left, right]});
      }
      if (options.length !== 1) { result.push(seed); continue; }
      const {end, groups} = options[0];
      const boundary = groups[1]?.[0] || seeds[i+1].pieces[0];
      changes.push({kind:end === i ? 'split' : 'join', pageNumber:boundary.pageNumber,
        start:boundary.start, count:end === i ? 2 : end - i + 1});
      for (const group of groups) result.push({...seed, pieces:group});
      i = end;
    }
    return result;
  }

  function buildPdfSemanticIndex(input = {}) {
    const documentHash = canonicalHash(input.documentHash);
    const revision = Number.isFinite(Number(input.revision)) ? Number(input.revision) : 0;
    const pages = (Array.isArray(input.pages) ? input.pages : []).map(page => ({ ...page,
      pageNumber: Math.max(1, Math.floor(Number(page.pageNumber) || 1)),
      text: String(page.text || '') })).sort((left, right) => left.pageNumber - right.pageNumber);
    const pageMap = new Map(pages.map(page => [page.pageNumber, page]));
    const pageMappings = pages.map(page => ({ pageNumber: page.pageNumber,
      ...normalizePdfTextWithOffsets(page.text) }));
    const headingAnalysis = typeof dependency.analyzePdfHeadings === 'function'
      ? dependency.analyzePdfHeadings({ ...input, documentHash, revision, pages })
      : { headings: dependency.extractPdfHeadings({ ...input, documentHash, revision, pages }),
        outlineEntries: [] };
    // Only remove inferred text when the native tree will also display the
    // verified supplemental heading. Keep weaker guesses in the paragraph.
    const hasEmbeddedOutline = headingAnalysis.outlineEntries.some(entry =>
      Number.isSafeInteger(entry.pageNumber) && pageMap.has(entry.pageNumber));
    const headings = hasEmbeddedOutline
      ? headingAnalysis.headings.filter(heading => heading.source === 'outline' || heading.supplemental === true)
      : headingAnalysis.headings;
    const headingByPage = new Map();
    for (const heading of headings) {
      const ranges = headingByPage.get(heading.pageNumber) || [];
      const fragments = pdfHeadingTitleFragments(heading, pageMap.get(heading.pageNumber)?.text || '');
      ranges.push(...(fragments?.ranges || [{ start: heading.start, end: heading.end }]));
      headingByPage.set(heading.pageNumber, ranges);
    }
    const furnitureByPage = repeatedFurnitureByPage(pages);
    let paragraphSeeds = [];
    const floatingCaptionGaps = [];
    const floatingTableGaps = [];
    const figurePageContinuations = [];
    let flowTail=null,figurePages=[];
    for (const page of pages) {
      const current = pageParagraphs(page, [
        ...(headingByPage.get(page.pageNumber) || []),
        ...(furnitureByPage.get(page.pageNumber) || [])
      ], floatingCaptionGaps, floatingTableGaps);
      const lastSeed = paragraphSeeds.at(-1);
      const trailingFigure = trailingCaption(lastSeed, paragraphSeeds.at(-2), pageMap.get(page.pageNumber - 1));
      const previous = trailingFigure || trailingFootnote(lastSeed, paragraphSeeds.at(-2), pageMap.get(page.pageNumber - 1))
        ? paragraphSeeds.at(-2) : flowTail?.pieces.at(-1)?.pageNumber === page.pageNumber - 1 ? flowTail : lastSeed;
      const previousProjection = previous ? paragraphProjection(previous.pieces).text : '';
      // A floating caption stays independently navigable. Only join body
      // text across it if the ordinary page and heading guards also pass.
      const firstIndex = leadingCaptionCount(current, previous);
      const first = current[firstIndex];
      const firstProjection = first ? paragraphProjection(first.pieces).text : '';
      const headingBeforeFirst = first && (headingByPage.get(page.pageNumber) || [])
        .some(range => range.start < first.pieces[0].start);
      const previousLast=previous?.pieces.at(-1);
      const headingAfterPrevious=previousLast && (headingByPage.get(previousLast.pageNumber) || [])
        .some(range=>range.start>=previousLast.end);
      const isCaption = text => /^(?:fig(?:ure)?\.?|table)\s*(?:S\s*)?\d+[.\s:]/iu.test(text) &&
        !/^(?:fig(?:ure)?\.?|table)\s*(?:S\s*)?\d+\s+(?:shows|provides|compares|illustrates|summarizes)\b/iu.test(text);
      if (previous && first && previousProjection &&
          (!/[.!?。！？][)\]}'”’」』]*$/u.test(previousProjection) ||
           (!firstIndex && !trailingFigure && terminalPageContinuation(previous, current, page))) &&
          (/^[\p{L}\d]/u.test(firstProjection) || parentheticalContinuation(firstProjection)) &&
          !headingBeforeFirst && !headingAfterPrevious &&
          !isCaption(previousProjection) && !isCaption(firstProjection) &&
          (!trailingFigure || /^(?:\p{Ll}|[A-Z]{2,}|[A-Z]\p{Ll}\s+\d)/u.test(firstProjection)) &&
          crossPageContinuationEvidence(pageMap.get(previous.pieces.at(-1).pageNumber),previous,page,first,false,trailingFigure)) {
        previous.pieces.push(...first.pieces);
        current.splice(firstIndex, 1);
      }
      if (flowTail && figurePages.length) {
        const before=flowTail.pieces.at(-1),prior=pageMap.get(before.pageNumber),h=before.rect.bottom-before.rect.top;
        const k=current.findIndex(seed=>{
          const after=seed.pieces[0],text=paragraphProjection(seed.pieces).text;
          if(!/^\p{Ll}/u.test(text) || !crossPageContinuationEvidence(prior,flowTail,page,seed,true))return false;
          if(headings.some(heading=>heading.pageNumber>before.pageNumber&&heading.pageNumber<page.pageNumber ||
            heading.pageNumber===before.pageNumber&&heading.start>=before.end ||
            heading.pageNumber===page.pageNumber&&heading.start<after.start))return false;
          return intervalIsFurniture(page,0,after.start,furnitureByPage.get(page.pageNumber)||[]) ||
            Boolean(figureOnlyPageEvidence(page,h,after.start,furnitureByPage.get(page.pageNumber)||[]));
        });
        if (k>=0 && intervalIsFurniture(prior,before.end,prior.text.length,furnitureByPage.get(prior.pageNumber)||[])) {
          const seed=current[k],after=seed.pieces[0];
          figurePageContinuations.push({before:{pageNumber:before.pageNumber,start:before.start,end:before.end,rect:before.rect},
            after:{pageNumber:page.pageNumber,start:after.start,end:after.end,rect:after.rect},
            following:seed.pieces[1]?{pageNumber:page.pageNumber,start:seed.pieces[1].start,end:seed.pieces[1].end,rect:seed.pieces[1].rect}:null,
            skippedPages:[...figurePages]});
          after.sourceGap='\n';flowTail.pieces.push(...seed.pieces);current.splice(k,1);
        }
      }
      paragraphSeeds.push(...current);
      const candidates=[...current,...(flowTail?[flowTail]:[]),...(previous?[previous]:[])].filter(seed=>{
        const last=seed.pieces.at(-1),text=paragraphProjection(seed.pieces).text;
        return last?.pageNumber===page.pageNumber && last.rect && text.length>=40 &&
          !/[.!?。！？][)\]}'”’」』]*$/u.test(text) && !isCaption(text) &&
          !/^(?:references\b|\d+[.)]\s+\p{Lu})/iu.test(text) &&
          last.rect.bottom>=pageDimensions(page).height*.65 && last.rect.right-last.rect.left>=pageDimensions(page).width*.2 &&
          !(headingByPage.get(page.pageNumber)||[]).some(r=>r.start>=last.end) &&
          intervalIsFurniture(page,last.end,page.text.length,furnitureByPage.get(page.pageNumber)||[]);
      }).sort((a,b)=>b.pieces.at(-1).end-a.pieces.at(-1).end);
      if(candidates.length){flowTail=candidates[0];figurePages=[];}
      else if(flowTail && figurePages.length<2 && !(headingByPage.get(page.pageNumber)||[]).length &&
          figureOnlyPageEvidence(page,flowTail.pieces.at(-1).rect.bottom-flowTail.pieces.at(-1).rect.top,
            page.text.length,furnitureByPage.get(page.pageNumber)||[]))figurePages.push(page.pageNumber);
      else {flowTail=null;figurePages=[];}
    }

    const referenceRanges=referenceContextRanges(pages,headings,headingAnalysis.outlineEntries);
    const referenceResult=segmentPdfReferenceEntries({pages,seeds:paragraphSeeds,referenceRanges,
      // A margin can be omitted as a separate paragraph without being
      // sufficiently proven to bridge two pieces of the same reference.
      approvedGapRanges:[...furnitureByPage].flatMap(([pageNumber,ranges])=>ranges
        .filter(r=>flowFurnitureRangeIsValid(r,pageMap.get(pageNumber).text)).map(r=>({pageNumber,...r})))});
    paragraphSeeds=referenceResult.seeds;
    const outlineAdjustments = [];
    if (input.outlineHints && input.buildScope !== 'visible-adjacent-preview') {
      paragraphSeeds = reconcileOutlineBoundaries(paragraphSeeds, input.outlineHints,
        documentHash, pageMap, furnitureByPage, outlineAdjustments);
    }
    const spans = [];
    const sentences = [];
    const paragraphs = paragraphSeeds.map((seed, paragraphIndex) => {
      const projection = paragraphProjection(seed.pieces, pageMap);
      const paragraphRanges = sourceRanges(projection.positionRuns, 0, projection.text.length);
      const paragraphId = pdfSemanticParagraphId(documentHash, revision, paragraphRanges);
      const sentenceIds = [];
      for (const boundary of splitSentenceRanges(projection.text)) {
        const ranges = sourceRanges(projection.positionRuns, boundary.start, boundary.end);
        if (!ranges.length) continue;
        const sentenceId = `pdf-sentence:${fnv64(`${documentHash}:${revision}:${JSON.stringify(ranges)}`)}`;
        const spanIds = [];
        for (const range of ranges) {
          const page = pageMap.get(range.pageNumber);
          const candidates = (Array.isArray(page?.spans) ? page.spans : []).filter(item =>
            Number(item?.end) > range.start && Number(item?.start) < range.end);
          const selected = candidates.length ? candidates : [{ start: range.start, end: range.end }];
          for (const candidate of selected) {
            const start = Math.max(range.start, Number(candidate.start) || range.start);
            const end = Math.min(range.end, Number(candidate.end) || range.end);
            if (end <= start) continue;
            const quadPoints = validatePdfQuadPoints(candidate.quadPoints, page);
            const rect = validRect(candidate.rect, page);
            const geometry = quadPoints.length
              ? { kind: 'quad', pageNumber: range.pageNumber, quadPoints,
                precision: Number(candidate.start) === start && Number(candidate.end) === end
                  ? 'exact-source-span' : 'enclosing-source-span' }
              : rect
                ? { kind: 'rect', pageNumber: range.pageNumber,
                  rect,
                  precision: Number(candidate.start) === start && Number(candidate.end) === end
                    ? 'exact-source-span' : 'enclosing-source-span' }
                : { kind: 'page-paragraph-fallback', pageNumber: range.pageNumber,
                  paragraphId, start, end, precision: 'no-geometry' };
            const spanId = `pdf-span:${fnv64(`${documentHash}:${revision}:${range.pageNumber}:${start}:${end}`)}`;
            spans.push({ spanId, sentenceId, paragraphId, pageNumber: range.pageNumber,
              start, end, rawText: page.text.slice(start, end), geometry });
            spanIds.push(spanId);
          }
        }
        const rawQuoteByPage = ranges.map(range => ({ pageNumber: range.pageNumber,
          start: range.start, end: range.end,
          quote: pageMap.get(range.pageNumber).text.slice(range.start, range.end) }));
        sentences.push({ sentenceId, paragraphId, normalizedText:
          projection.text.slice(boundary.start, boundary.end), ranges, rawQuoteByPage, spanIds });
        sentenceIds.push(sentenceId);
      }
      return { paragraphId, order: paragraphIndex, ranges: paragraphRanges,
        rawQuoteByPage: paragraphRanges.map(range => ({ ...range,
          quote: pageMap.get(range.pageNumber).text.slice(range.start, range.end) })),
        normalizedText: projection.text, positionRuns: projection.positionRuns, sentenceIds,
        normalizationOmissions: projection.normalizationOmissions,
        ...(seed.referenceEntry?{referenceEntry:true,referenceEntryNumber:seed.referenceEntryNumber}: {}) };
    });

    const sections = [];
    const documentStart = { pageNumber: pages[0]?.pageNumber || 1, offset: 0 };
    const lastPage = pages.at(-1);
    const documentEnd = { pageNumber: lastPage?.pageNumber || 1,
      offset: lastPage?.text.length || 0 };
    if (!headings.length) {
      sections.push({ sectionId: `pdf-section:${fnv64(`${documentHash}:${revision}:root`)}`,
        level: 1, source: 'implicit-document', headingId: null,
        parentSectionId: null, childSectionIds: [],
        paragraphIds: paragraphs.map(item => item.paragraphId),
        ranges: documentRanges(pages, documentStart, documentEnd) });
    } else {
      const firstHeading = headings[0];
      const preambleParagraphIds = paragraphs.filter(paragraph => {
        const first = paragraph.ranges[0];
        return first && (first.pageNumber < firstHeading.pageNumber ||
          (first.pageNumber === firstHeading.pageNumber && first.start < firstHeading.start));
      }).map(item => item.paragraphId);
      if (preambleParagraphIds.length) {
        sections.push({ sectionId: `pdf-section:${fnv64(`${documentHash}:${revision}:preamble`)}`,
          level: 1, source: 'implicit-preamble', headingId: null,
          parentSectionId: null, childSectionIds: [], paragraphIds: preambleParagraphIds,
          ranges: documentRanges(pages, documentStart,
            { pageNumber: firstHeading.pageNumber, offset: firstHeading.start }) });
      }
      for (let index = 0; index < headings.length; index += 1) {
        const heading = headings[index];
        const next = headings[index + 1];
        const nextPeer = headings.slice(index + 1).find(item => item.level <= heading.level);
        const paragraphIds = paragraphs.filter(paragraph => {
          const first = paragraph.ranges[0];
          if (!first) return false;
          const after = first.pageNumber > heading.pageNumber ||
            (first.pageNumber === heading.pageNumber && first.start >= heading.end);
          const beforeNext = !next || first.pageNumber < next.pageNumber ||
            (first.pageNumber === next.pageNumber && first.start < next.start);
          return after && beforeNext;
        }).map(item => item.paragraphId);
        sections.push({ sectionId: `pdf-section:${fnv64(`${documentHash}:${revision}:${heading.headingId}`)}`,
          level: heading.level, source: heading.source, headingId: heading.headingId,
          parentSectionId: null, childSectionIds: [], paragraphIds,
          ranges: documentRanges(pages,
            { pageNumber: heading.pageNumber, offset: heading.start },
            nextPeer ? { pageNumber: nextPeer.pageNumber, offset: nextPeer.start } : documentEnd) });
      }
      const stack = [];
      for (const section of sections.filter(item => item.headingId)) {
        while (stack.length && stack.at(-1).level >= section.level) stack.pop();
        const parent = stack.at(-1);
        if (parent) {
          section.parentSectionId = parent.sectionId;
          parent.childSectionIds.push(section.sectionId);
        }
        stack.push(section);
      }
    }
    const sectionByParagraph = new Map(sections.flatMap(section =>
      section.paragraphIds.map(paragraphId => [paragraphId, section.sectionId])));
    paragraphs.forEach(paragraph => { paragraph.sectionId = sectionByParagraph.get(paragraph.paragraphId) || null; });
    const result = {
      schemaVersion: SCHEMA_VERSION,
      algorithmVersion: PDF_SEMANTIC_INDEX_ALGORITHM_VERSION,
      cacheKey: pdfSemanticCacheKey({ documentHash, revision, pages, outlineAdjustments,
        outline: Array.isArray(input.outline) ? input.outline : [] }),
      document: { documentId: `pdf-document:${documentHash}`, documentHash, revision,
        pageCount: pages.length, sectionIds: sections.map(item => item.sectionId) },
      mappings: pageMappings,
      sourceGeometry: pages.map(page=>({pageNumber:page.pageNumber,
        pageWidth:pageDimensions(page).width,pageHeight:pageDimensions(page).height,
        spans:(page.spans || []).filter(span=>Number.isSafeInteger(span.start) && Number.isSafeInteger(span.end))
          .map(span=>({start:span.start,end:span.end,rect:validRect(span.rect,page)}))})),
      headingDiagnostics: { outlineEntries: headingAnalysis.outlineEntries },
      layoutDiagnostics: { repeatedFurnitureRanges: [...furnitureByPage].flatMap(
        ([pageNumber, ranges]) => ranges.map(range => ({ pageNumber, ...range }))),
        normalizedLineWrapRanges: paragraphs.flatMap(paragraph => paragraph.normalizationOmissions),
        floatingCaptionGaps, floatingTableGaps, figurePageContinuations,
        ...(outlineAdjustments.length ? {outlineAdjustments} : {}),
        referenceRanges: referenceRanges.map(({pageNumber, start, end}) => ({pageNumber, start, end})),
        referenceEntries:referenceResult.diagnostics },
      sections, headings, paragraphs, sentences, spans,
      geometryPolicy: { missing: 'page-paragraph-fallback', fabricatedQuads: false }
    };
    result.provenanceKey = pdfSemanticProvenanceKey(result);
    return deepFreeze(result);
  }

  return { SCHEMA_VERSION, PDF_SEMANTIC_INDEX_ALGORITHM_VERSION, buildPdfSemanticIndex, normalizePdfTextWithOffsets,
    pdfHanRowLabel: dependency.pdfHanRowLabel,
    pdfFootnoteEvidence,
    pdfSemanticCacheKey, rawRangeToNormalized, normalizedRangeToRaw, splitSentenceRanges,
    pdfSemanticProvenanceKey, pdfSemanticParagraphId, isPdfCompoundWrapPrefix,
    pdfColumnContinuationEvidence: columnContinuationEvidence,
    pdfFlowFurnitureRangeIsValid: flowFurnitureRangeIsValid,
    pdfFloatingTableEvidence: floatingTableEvidence,
    pdfAlignedCaptionEvidence: alignedCaptionEvidence,
    pdfFigureOnlyPageEvidence: figureOnlyPageEvidence,
    pdfCrossPageContinuationEvidence: crossPageContinuationEvidence,
    segmentPdfReferenceEntries,
    segmentPdfGraphemes: dependency.segmentPdfGraphemes,
    validatePdfQuadPoints, pdfHeadingTitleFragments };
});
