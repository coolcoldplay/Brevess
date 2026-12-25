(function attach(root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.SciLLM = Object.assign(root.SciLLM || {}, api);
})(typeof globalThis !== 'undefined' ? globalThis : this, function factory() {
  const canonical = value => String(value || '').normalize('NFKC')
    .replace(/\s+/gu, ' ').trim();
  const headingMatchKey = value => canonical(value).toUpperCase();
  const clamp = (value, minimum, maximum) => Math.max(minimum,
    Math.min(maximum, Number(value) || 0));

  function segmentPdfGraphemes(value) {
    const rawText = String(value || '');
    if (typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function') {
      return [...new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(rawText)]
        .map(item => ({ segment: item.segment, index: item.index }));
    }
    const output = [];
    let index = 0;
    const isMark = character => /^\p{M}$/u.test(character) ||
      /^[\uFE00-\uFE0F\u{E0100}-\u{E01EF}]$/u.test(character);
    const isJamo = character => /^[\u1100-\u11FF\uA960-\uA97F\uD7B0-\uD7FF]$/u
      .test(character);
    for (const character of rawText) {
      const previous = output.at(-1);
      const join = previous && (isMark(character) || character === '\u200D' ||
        previous.segment.endsWith('\u200D') ||
        (isJamo(character) && [...previous.segment].every(isJamo)));
      if (join) previous.segment += character;
      else output.push({ segment: character, index });
      index += character.length;
    }
    return output;
  }

  function normalizedProjection(value) {
    const rawText = String(value || '');
    const normalized = [];
    const starts = [];
    const ends = [];
    const segments = segmentPdfGraphemes(rawText);
    let pendingWhitespace = null;
    for (const entry of segments) {
      const start = entry.index;
      const end = start + entry.segment.length;
      if (/^\s+$/u.test(entry.segment)) {
        pendingWhitespace ||= { start, end };
        pendingWhitespace.end = end;
        continue;
      }
      if (pendingWhitespace && normalized.length) {
        normalized.push(' ');
        starts.push(pendingWhitespace.start);
        ends.push(pendingWhitespace.end);
      }
      pendingWhitespace = null;
      // Fold before indexing so expansions (for example ß -> SS) retain raw offsets.
      const text = entry.segment.normalize('NFKC').toUpperCase();
      for (let offset = 0; offset < text.length; offset += 1) {
        normalized.push(text[offset]);
        starts.push(start);
        ends.push(end);
      }
    }
    return { text: normalized.join(''), starts, ends };
  }

  function headingLevel(text, fallback = 2) {
    const match = canonical(text).match(/^(\d+(?:\.\d+)*|[A-Z](?:\.\d+)+)[.)]?(?:\s+|(?=\p{Script=Han}))/u);
    if (match) return clamp(match[1].split('.').length + 1, 2, 6);
    return clamp(fallback, 1, 6) || 2;
  }

  function withinPage(x, y, page = {}) {
    const width = Number(page.pageWidth) || Math.abs(Number(page.view?.[2]) - Number(page.view?.[0]));
    const height = Number(page.pageHeight) || Math.abs(Number(page.view?.[3]) - Number(page.view?.[1]));
    return x >= 0 && y >= 0 && (!width || x <= width) && (!height || y <= height);
  }

  function validatePdfQuadPoints(value, page = {}) {
    const points = Array.isArray(value) ? value.map(Number) : [];
    if (points.length < 8 || points.length % 8 !== 0 || !points.every(Number.isFinite)) return [];
    const epsilon = 1e-7;
    const cross = (a, b, c) => (b.x - a.x) * (c.y - b.y) -
      (b.y - a.y) * (c.x - b.x);
    for (let offset = 0; offset < points.length; offset += 8) {
      const pdfOrder = [0, 1, 2, 3].map(index => ({
        x: points[offset + index * 2], y: points[offset + index * 2 + 1]
      }));
      if (!pdfOrder.every(point => withinPage(point.x, point.y, page))) return [];
      const unique = new Set(pdfOrder.map(point => `${point.x}:${point.y}`));
      if (unique.size !== 4) return [];
      const xs = pdfOrder.map(point => point.x);
      const ys = pdfOrder.map(point => point.y);
      if (Math.max(...xs) - Math.min(...xs) <= epsilon ||
          Math.max(...ys) - Math.min(...ys) <= epsilon) return [];
      const polygon = [pdfOrder[0], pdfOrder[1], pdfOrder[3], pdfOrder[2]];
      const turns = polygon.map((point, index) => cross(point,
        polygon[(index + 1) % 4], polygon[(index + 2) % 4]));
      if (turns.some(turn => Math.abs(turn) <= epsilon) ||
          !(turns.every(turn => turn > 0) || turns.every(turn => turn < 0))) return [];
      const twiceArea = Math.abs(polygon.reduce((sum, point, index) => {
        const next = polygon[(index + 1) % 4];
        return sum + point.x * next.y - next.x * point.y;
      }, 0));
      if (twiceArea <= epsilon) return [];
    }
    return points;
  }

  function candidateGeometry(span, pageNumber, start, end, page = {}) {
    const quadPoints = validatePdfQuadPoints(span?.quadPoints, page);
    if (quadPoints.length) {
      return { kind: 'quad', pageNumber, quadPoints };
    }
    const rect = span?.rect;
    const values = rect && [rect.left, rect.top, rect.right, rect.bottom].map(Number);
    if (values?.every(Number.isFinite) && values[2] > values[0] && values[3] > values[1] &&
        withinPage(values[0], values[1], page) && withinPage(values[2], values[3], page)) {
      return { kind: 'rect', pageNumber, rect: {
        left: values[0], top: values[1], right: values[2], bottom: values[3]
      } };
    }
    return { kind: 'page-range-fallback', pageNumber, start, end };
  }

  function pageLines(page = {}) {
    const raw = String(page.text || '');
    const supplied = (Array.isArray(page.spans) ? page.spans : []).map((item, order) => {
      const text = String(item?.text ?? '');
      const start = Number.isInteger(item?.start) ? item.start : raw.indexOf(text);
      const end = Number.isInteger(item?.end) ? item.end : start + text.length;
      return start >= 0 && end > start && end <= raw.length
        ? { ...item, text, start, end, order } : null;
    }).filter(Boolean);
    if (supplied.length) return supplied.sort((left, right) =>
      left.start - right.start || left.order - right.order);
    const lines = [];
    const pattern = /[^\r\n]+/gu;
    let match;
    while ((match = pattern.exec(raw))) {
      lines.push({ text: match[0], start: match.index,
        end: match.index + match[0].length, order: lines.length });
    }
    return lines;
  }

  function isFurniture(line, page, repeatedFurniture) {
    const normalized = canonical(line.text).toLowerCase();
    if (!normalized) return true;
    const rect = line.rect;
    const height = Number(page.pageHeight) || 0;
    const topRatio = rect && height > 0 ? Number(rect.top) / height : NaN;
    const bottomRatio = rect && height > 0 ? Number(rect.bottom) / height : NaN;
    if (repeatedFurniture.has(normalized) &&
        (!Number.isFinite(topRatio) || topRatio <= 0.1 || bottomRatio >= 0.9)) return true;
    return /^(?:research article|article|neuroscience|doi\b|https?:\/\/|\d+\s+of\s+\d+)$/iu
      .test(normalized);
  }

  function isKnownSectionHeading(text) {
    const value = canonical(text);
    const firstLetter = value.match(/\p{L}/u)?.[0] || '';
    return /^(?:abstract|introduction|background|results?|discussion|conclusions?|methods?|materials(?: and methods)?|references|acknowledg(?:e)?ments?|摘要|引言|结果|讨论|结论|方法|材料与方法)$/iu.test(value) &&
      (!firstLetter || firstLetter === firstLetter.toUpperCase());
  }

  const typeStyle = line => String(line.fontName || '') + ':' + Math.round(Number(line.fontSize) * 2);

  // Some TeX documents emulate bold by drawing a glyph several times.
  // A repeated character in a different cell (e.g. 人人) must survive.
  // This builds a display label only. The full raw range remains the anchor.
  function pdfHanRowLabel(spans, raw) {
    const cells = [];
    let repeats = 0;
    for (const { start, end, rect } of spans) {
      const value = canonical(raw.slice(start, end));
      if (!rect || !value) return null;
      const parts = /^\p{Script=Han}+$/u.test(value) ? [...value] : [value];
      const width = (rect.right - rect.left) / parts.length;
      parts.forEach((text, i) => cells.push({ text, x: rect.left + i * width, width }));
    }
    let previous, text = '';
    for (const cell of cells.sort((a, b) => a.x - b.x)) {
      if (previous && previous.text === cell.text && cell.x - previous.x < cell.width * 0.12 &&
          Math.abs(previous.width - cell.width) < cell.width * 0.15) {
        repeats++;
        continue;
      }
      if (previous && cell.x - previous.x - previous.width > Math.min(cell.width, previous.width) * 0.38) text += ' ';
      text += cell.text;
      previous = cell;
    }
    return { text, repeats };
  }

  function hanHeadingRows(page) {
    const rows = [];
    for (const span of pageLines(page)) {
      const first = rows.at(-1)?.[0];
      if (span.rect && first?.rect && Math.abs(first.rect.top - span.rect.top) < 1.5 &&
          !page.text.slice(rows.at(-1).at(-1).end, span.start).trim()) rows.at(-1).push(span);
      else rows.push([span]);
    }
    const labels = [];
    for (let i = 0; i < rows.length; i++) {
      let row = rows[i];
      const first = row[0];
      if (!first.rect || row.length > 180) continue;
      // A bilingual cover often prints the translated title and a second
      // byline between its Chinese and English abstracts.
      if (page.pageNumber === 1 && labels.some(label => label.text === '摘要') &&
          row.length === 1 && first.fontSize >= 13 && first.fontSize <= 22 &&
          /^[A-Z].+\s+[A-Za-z]+/u.test(first.text)) {
        const next = rows[i + 1]?.[0];
        if (next?.rect && rows[i + 1].length === 1 && Math.abs(first.fontSize - next.fontSize) < 0.3 &&
            next.rect.top >= first.rect.bottom && next.rect.top - first.rect.bottom <= first.fontSize &&
            Math.abs(next.rect.left + next.rect.right - first.rect.left - first.rect.right) < first.fontSize) {
          row = [first, next];
          i++;
        }
        const rect = { ...first.rect, bottom: row.at(-1).rect.bottom };
        labels.push({ ...first, rect, lastRect: rect, end: row.at(-1).end, text: row.map(s => s.text).join(' '),
          memberCount: row.length, hanTitle: true, translatedTitle: true, cover: true });
        continue;
      }
      if (page.pageNumber <= 2 && first.text === '关') {
        const end = row.findIndex(s => /^[:：]$/u.test(s.text));
        if (end >= 3 && end < 16) {
          let last = end;
          while (/^[:：]$/u.test(row[last + 1]?.text)) last++;
          if (pdfHanRowLabel(row.slice(0, last + 1), page.text)?.text === '关键词:') row = row.slice(0, last + 1);
        }
      }
      const label = pdfHanRowLabel(row, page.text);
      if (!label) continue;
      const { text, repeats } = label;
      const title = page.pageNumber === 1 && first.fontSize >= 13 && first.rect.top < page.pageHeight * 0.17;
      const known = isKnownSectionHeading(text) || /^(?:参考文献|致谢|相关工作|结语|关键词:)$/u.test(text);
      const numbered = /^\d{1,2}(?:\.\d+)*[.)、]?\s*\p{L}/u.test(text);
      if (!known && (!(title || numbered) || !/\p{Script=Han}/u.test(text) ||
          (repeats < 2 && !first.bold && first.fontSize < 11.5))) continue;
      if (text.length > 68 || /[。；，！？]$/u.test(text)) continue;
      const rect = { ...first.rect, left: Math.min(...row.map(s => s.rect.left)),
        right: Math.max(...row.map(s => s.rect.right)) };
      labels.push({ ...first, end: row.at(-1).end, text, rect, lastRect: rect, quadPoints: null,
        memberCount: row.length, hanTitle: true, cover: title });
    }
    return labels;
  }

  function inferSectionFonts(pages) {
    const fonts = new Map();
    const styles = new Map();
    let totalCharacters = 0;
    for (const page of pages) {
      for (const line of pageLines(page)) {
        const size = canonical(line.text).length;
        totalCharacters += size;
        const name = String(line.fontName || '');
        if (!name) continue;
        const entry = fonts.get(name) || { characters: 0, anchors: new Set() };
        entry.characters += size;
        const label = canonical(line.text).replace(/^\d{1,2}[.)]?\s+/u, '');
        const known = isKnownSectionHeading(label);
        if (known) entry.anchors.add(headingMatchKey(label));
        fonts.set(name, entry);
        if (!line.rect || !(line.fontSize > 0)) continue;
        const key = typeStyle(line);
        const style = styles.get(key) || { name, size: line.fontSize, mass: 0,
          anchors: new Set(), labels: new Set(), pages: new Set() };
        if (size >= 24) style.mass += size;
        if (known && !/^abstract$/iu.test(label)) style.anchors.add(headingMatchKey(label));
        if (size >= 5 && size <= 100 && /^[\p{Lu}\d]/u.test(label) && !/[.,;:]$/u.test(label) &&
            line.rect.top > page.pageHeight * 0.06 && line.rect.bottom < page.pageHeight * 0.93) {
          style.labels.add(label);
          style.pages.add(page.pageNumber);
        }
        styles.set(key, style);
      }
    }
    // PDF.js font IDs often hide weight. Learn only a distinct, uncommon section
    // font supported by multiple section names; never learn the main body font.
    const sectionFonts = new Set([...fonts].filter(([, entry]) => entry.anchors.size >= 2 &&
      entry.characters <= totalCharacters * 0.35).map(([name]) => name));
    // Estimate body type by text mass, not the number of PDF fragments. A
    // diagram with hundreds of tiny labels must not set the body font size.
    const [bodyKey, body] = [...styles].sort((a, b) => b[1].mass - a[1].mass)[0] || [];
    const bodySize = body?.mass >= 400 ? body.size : 0;
    const secondary = new Set(), primary = new Set();
    for (const [key, style] of styles) {
      if (sectionFonts.has(style.name) && style.anchors.size >= 2) primary.add(key);
      if (!bodySize || key === bodyKey || style.size < bodySize * 1.06 ||
          style.size > bodySize * 1.45 || style.mass > totalCharacters * 0.12 ||
          style.labels.size < 3 || style.pages.size < 2) continue;
      secondary.add(key);
    }
    return { sectionFonts, secondary, primary, bodySize, bodyKey };
  }

  function adjacentTitleRow(left, right) {
    const valid = rect => rect && [rect.left, rect.top, rect.right, rect.bottom]
      .every(Number.isFinite) && rect.right > rect.left && rect.bottom > rect.top;
    if (!valid(left) || !valid(right)) return false;
    const height = Math.min(left.bottom - left.top, right.bottom - right.top);
    return Math.min(left.bottom, right.bottom) - Math.max(left.top, right.top) >= height * 0.65 &&
      right.left >= left.right - 0.5 && right.left - left.right <= Math.max(3, height * 0.8);
  }

  // Typesetters may put a section number in its own run, with a wider
  // tab stop than the ordinary inter-word space. Keep the number in the
  // source range so that it cannot reappear as the preceding section's P1.
  const numberLabel = /^(?:\d{1,2}(?:\.\d{1,2})*|[A-Z](?:\.\d{1,2})*)[.)]?$/u;
  function sameTitleRow(left, right, gapInEms = 2.5) {
    const a = left?.rect, b = right?.rect;
    if (!a || !b) return false;
    const h = Math.min(a.bottom - a.top, b.bottom - b.top);
    return h > 0 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) >= h * 0.7 &&
      b.left >= a.right - 0.5 && b.left - a.right <= h * gapInEms;
  }

  function isSectionNumber(left, right) {
    return left && right && numberLabel.test(canonical(left.text)) && /^\p{L}/u.test(canonical(right.text)) &&
      sameTitleRow(left, right) && left.fontName === right.fontName &&
      Math.abs(left.fontSize - right.fontSize) <= Math.max(0.25, right.fontSize * 0.06);
  }

  // Match whole runs only. The PDF bookmark often omits the printed number
  // or terminal period. Font switches for ligatures may also add virtual
  // spaces. Compare compact keys but keep the exact page offsets and quote.
  function typesetBookmarkCandidates(lines, page, title) {
    // A C1 control occasionally replaces a space in publisher bookmarks.
    // Ignore it only for whole-run comparisons, not for substring search.
    const compact = value => headingMatchKey(value).replace(/[\s\u0092]+/gu, '').replace(/[.。]$/u, '');
    const key = compact(title);
    if (!key || key.length > 500) return [];
    const candidates = [];
    for (let i = 0; i < lines.length; i++) {
      const first = lines[i];
      if (!first.rect || isSectionNumber(lines[i - 1], first)) continue;
      let rect = { ...first.rect };
      let value = '';
      for (let j = i; j < Math.min(i + 16, lines.length); j++) {
        const line = lines[j], r = line.rect;
        if (!r || !(r.bottom > r.top && r.right > r.left)) break;
        if (j > i) {
          const prev = lines[j - 1], h = r.bottom - r.top;
          // Ligatures may use a separate font with slight negative kerning.
          const kerned = Math.abs(prev.rect.top - r.top) <= h * 0.12 &&
            Math.abs(prev.rect.bottom - r.bottom) <= h * 0.12 && r.right > prev.rect.right &&
            r.left >= prev.rect.right - h * 0.2 && r.left < prev.rect.right;
          if (page.text.slice(prev.end, line.start).trim() ||
              !(sameTitleRow(prev, line) || kerned || (r.top >= prev.rect.bottom - h * 0.2 &&
                r.top - prev.rect.bottom <= h * 1.4 && Math.abs(r.left - rect.left) <= h * 3))) break;
          rect = { left: Math.min(rect.left, r.left), right: Math.max(rect.right, r.right),
            top: Math.min(rect.top, r.top), bottom: Math.max(rect.bottom, r.bottom) };
        }
        value += ' ' + line.text;
        const printed = canonical(value);
        const unnumbered = printed.replace(/^(?:\d{1,2}(?:\.\d{1,2})*[.)]?|[A-Z](?:\.\d{1,2})+[.)]?|[A-Z][.)])\s+(?=\p{L})/u, '');
        const full = compact(printed), bare = compact(unnumbered);
        if (full === key || bare === key) {
          candidates.push({ ...first, rect, end: line.end, text: page.text.slice(first.start, line.end),
            quadPoints: j === i ? first.quadPoints : null });
          break;
        }
        if (key.startsWith(full) || key.startsWith(bare) || (j === i && isSectionNumber(first, lines[i + 1]))) continue;
        // Drop only a discretionary line-end hyphen. A compound whose
        // bookmark already contains the hyphen took the exact branch above.
        const next = lines[j + 1];
        if (!/\p{L}-$/u.test(value) || !/^\p{Ll}/u.test(next?.text || '') ||
            !(next.rect?.top >= r.bottom - (r.bottom - r.top) * 0.2) ||
            !(key.startsWith(full.slice(0, -1)) || key.startsWith(bare.slice(0, -1)))) break;
        value = value.slice(0, -1);
      }
    }
    return candidates;
  }

  function fallbackTitleLines(page, sectionFonts, secondary) {
    const output = [];
    const lines = pageLines(page);
    const captionMembers = captionRowMembers(lines);
    const validRect = rect => rect && [rect.left, rect.top, rect.right, rect.bottom]
      .every(Number.isFinite) && rect.right > rect.left && rect.bottom > rect.top;
    for (let index = 0; index < lines.length; index += 1) {
      const line = lines[index], next = lines[index + 1];
      const previous = output.at(-1), before = previous?.lastRect, rect = line.rect;
      const fontSize = Number(line.fontSize) || 0;
      const styled = sectionFonts.has(String(line.fontName || '')) || secondary.has(typeStyle(line)) || line.bold === true ||
        /(?:bold|black|semibold|demi)/iu.test(String(line.fontName || ''));
      const symbolBridge = previous && /^[\p{S}\p{P}]$/u.test(line.text) &&
        sectionFonts.has(String(previous.fontName || '')) && next?.fontName === previous.fontName &&
        adjacentTitleRow(before, rect) && adjacentTitleRow(rect, next.rect);
      const sameStyle = previous && ((styled && line.fontName === previous.fontName) || symbolBridge) &&
        Math.abs(fontSize - (Number(previous.fontSize) || 0)) <= Math.max(0.2, fontSize * 0.05);
      // Scientific super/subscripts can be smaller PDF text runs beside a
      // heading. Use their baseline and keep the original evidence range.
      const baseSize = Number(previous?.fontSize) || 0;
      const glyphs = line.text.trim();
      const scriptRun = validRect(before) && validRect(rect) && baseSize > 0 &&
        fontSize >= baseSize * 0.4 && fontSize <= baseSize * 0.85 &&
        /^(?:[0-9]{1,3}[+−-]?|[+−-])$/u.test(glyphs) && /[\p{L}\p{N})]$/u.test(previous.text.trim()) &&
        Math.abs(rect.left - before.right) <= baseSize * 0.22;
      const raised = scriptRun && rect.top <= before.top + baseSize * 0.25 &&
        rect.bottom >= before.top && rect.bottom < before.bottom - baseSize * 0.12;
      const lowered = scriptRun && rect.top > before.top + baseSize * 0.45 &&
        rect.top < before.bottom && rect.bottom > before.bottom + baseSize * 0.08;
      let adjacent = raised || lowered;
      if (sameStyle && validRect(before) && validRect(rect)) {
        const height = Math.min(before.bottom - before.top, rect.bottom - rect.top);
        const overlap = Math.min(before.bottom, rect.bottom) - Math.max(before.top, rect.top);
        const centeredTitle = (page.pageNumber === 1 || /^appendix\b/iu.test(previous.text)) && fontSize >= 11.8 &&
          Math.abs(rect.left + rect.right - before.left - before.right) <= height;
        adjacent = isSectionNumber(previous, line) ||
          (overlap >= height * 0.65 && rect.left >= before.right - 0.5 &&
          rect.left - before.right <= Math.max(3, height * 1.3)) ||
          (rect.top >= before.top && rect.top - before.bottom >= -0.2 &&
          rect.top - before.bottom <= Math.max(3, height * 0.65) &&
          (centeredTitle || Math.abs(rect.left - (previous.contentLeft ?? previous.rect.left)) <= Math.max(3, height * 0.3)));
      }
      const combined = previous ? page.text.slice(previous.start, line.end) : '';
      if (adjacent && previous.captionMember === captionMembers.has(line) && previous.memberCount < 10 && canonical(combined).length <= 180 &&
          !isKnownSectionHeading(previous.text) && (!/[.!?。！？]$/u.test(canonical(previous.text)) || isSectionNumber(previous, line)) &&
          /^\s*$/u.test(page.text.slice(previous.end, line.start))) {
        if (raised || lowered) {
          const signs = lowered ? '₊₋' : '⁺⁻', digits = lowered ? '₀₁₂₃₄₅₆₇₈₉' : '⁰¹²³⁴⁵⁶⁷⁸⁹';
          const script = [...glyphs].map(char => char === '+' ? signs[0] :
            char === '-' || char === '−' ? signs[1] : digits[Number(char)]).join('');
          previous.displayTitle = (previous.displayTitle || previous.text.replace(/\s+/gu,' ')).trimEnd() + script;
        } else if (previous.displayTitle) {
          previous.displayTitle += page.text.slice(previous.end, line.end).replace(/\s+/gu, ' ');
        }
        if (isSectionNumber(previous, line)) previous.contentLeft = rect.left;
        previous.text = combined;
        previous.end = line.end;
        previous.rect = { left: Math.min(previous.rect.left, rect.left),
          top: Math.min(previous.rect.top, rect.top), right: Math.max(previous.rect.right, rect.right),
          bottom: Math.max(previous.rect.bottom, rect.bottom) };
        previous.quadPoints = null;
        previous.lastRect = raised || lowered ? {...before, right: Math.max(before.right, rect.right)} : rect;
        previous.memberCount += 1;
      } else output.push({ ...line, memberCount: 1, lastRect: rect, captionMember: captionMembers.has(line) });
    }
    return output;
  }

  function isNegativeHeading(text, maximumLength = 76) {
    const value = canonical(text);
    if (!value || /^\d+(?:[.\s]\d+)*[.]?$/u.test(value)) return true;
    if (/^(?:fig(?:ure)?|table|supplementary\s+(?:fig(?:ure)?|table)|图|表)\s*[\dA-Z一二三四五六七八九十]*[.:：]?/iu
      .test(value)) return true;
    if (/^\[\d+\]\s+/u.test(value)) return true;
    if (/^(?:[A-Za-z]\s*=|[+−–—=<>≤≥±∑∫∆Δ]|p\s*[<=>])|[=±∑∫∆Δ]\s*\S/u.test(value)) return true;
    if (/\s{2,}[-+−]?\d+(?:\.\d+)?(?:\s*±\s*\d+(?:\.\d+)?)?/u.test(String(text))) return true;
    if (value.length > maximumLength || (value.length > 38 && /[.!?。！？]$/u.test(value))) return true;
    return false;
  }

  function captionRowMembers(lines) {
    const excluded = new Set();
    const rows = [];
    for (const line of lines) {
      const rect = line.rect;
      const valid = rect && [rect.left, rect.top, rect.right, rect.bottom].every(Number.isFinite) &&
        rect.right > rect.left && rect.bottom > rect.top;
      const previous = rows.at(-1), before = previous?.rect;
      const height = valid ? rect.bottom - rect.top : 0;
      const overlap = before && valid ? Math.min(before.bottom, rect.bottom) -
        Math.max(before.top, rect.top) : 0;
      // Bound context to neighbouring fragments on one physical row. A caption
      // in another column or a real section below it is independent evidence.
      const sameRow = before && valid &&
        overlap >= Math.min(height, before.bottom - before.top) * 0.4 &&
        rect.left >= before.left - 2 && rect.left - before.right <=
          Math.max(3, Math.min(height, before.bottom - before.top) * 0.8);
      if (sameRow) {
        previous.lines.push(line);
        previous.rect = { left: Math.min(before.left, rect.left), top: Math.min(before.top, rect.top),
          right: Math.max(before.right, rect.right), bottom: Math.max(before.bottom, rect.bottom) };
      } else rows.push({ lines: [line], rect: valid ? { ...rect } : null });
    }
    let caption = null;
    for (const row of rows) {
      const value = canonical(row.lines.map(line => line.text).join(' '));
      const rect = row.rect;
      const labelled = /^(?:(?:fig(?:ure)?|table|supplementary\s+(?:fig(?:ure)?|table))\b|图|表)/iu.test(value);
      if (labelled) {
        for (const line of row.lines) excluded.add(line);
        // Prose can start with “Figure 1 shows…”. Follow subsequent rows
        // only from a numbered caption label with its own delimiter.
        const anchor = /^(?:(?:supplementary\s+)?(?:fig(?:ure)?\.?|table)|图|表)\s*(?:S\s*)?(?:\d+|[IVX]+|[一二三四五六七八九十]+)\s*[.:：|–—]/iu.test(value);
        caption = rect && anchor ? { first: rect, previous: rect, fonts: row.lines } : null;
        continue;
      }
      if (!caption || !rect) { caption = null; continue; }
      const height = caption.previous.bottom - caption.previous.top;
      const gap = rect.top - caption.previous.bottom;
      const sameColumn = Math.abs(rect.left - caption.first.left) <= height * 1.5 &&
        rect.right <= Math.max(caption.first.right, caption.previous.right) + height * 1.5;
      const sameType = row.lines.some(line => line.fontName && caption.fonts.some(previous =>
        line.fontName === previous.fontName && Math.abs(line.fontSize - previous.fontSize) <= height * 0.08));
      if (sameColumn && sameType && gap >= -height * 0.2 && gap <= height * 0.5 &&
          !isKnownSectionHeading(value)) {
        for (const line of row.lines) excluded.add(line);
        caption.previous = rect;
      } else caption = null;
    }
    return excluded;
  }

  function isBareNumberBodyContinuation(line, previous) {
    // A bare quantity in a continuous prose run is weak section-number evidence.
    // Keep explicit numbering and independently styled or spaced titles intact.
    if (!/^\d+\s+\p{Ll}/u.test(canonical(line?.text)) || !previous ||
        canonical(previous.text).length < 22 ||
        (line.bold === true) !== (previous.bold === true)) return false;
    const rect = line.rect, before = previous.rect;
    const fontSize = Number(line.fontSize), previousSize = Number(previous.fontSize);
    if (!rect || !before || ![rect.left, rect.top, rect.right, rect.bottom,
      before.left, before.top, before.right, before.bottom, fontSize, previousSize]
      .every(Number.isFinite) || rect.right <= rect.left || rect.bottom <= rect.top ||
      before.right <= before.left || before.bottom <= before.top ||
      fontSize <= 0 || previousSize <= 0) return false;
    const gap = rect.top - before.bottom;
    return String(line.fontName || '') === String(previous.fontName || '') &&
      Math.abs(fontSize - previousSize) <= Math.max(0.2, fontSize * 0.05) &&
      Math.abs(rect.left - before.left) <= 2 &&
      gap >= -0.2 && gap <= Math.max(3, fontSize * 0.65);
  }

  function joinFragmentedPdfHeadings(headings, pages, sectionFonts) {
    const validRect = rect => rect && [rect.left, rect.top, rect.right, rect.bottom]
      .every(Number.isFinite) && rect.right > rect.left && rect.bottom > rect.top;
    const removed = new Set();
    const replacements = new Map();
    for (const page of pages) {
      const spans = pageLines(page);
      const candidates = headings.filter(heading => heading.pageNumber === page.pageNumber &&
        heading.source === 'inferred' && heading.signals?.sectionFont &&
        heading.geometry?.kind === 'rect');
      const members = heading => spans.filter(span => span.start >= heading.start && span.end <= heading.end);
      for (const first of candidates) {
        if (removed.has(first) || !/\p{L}-$/u.test(first.normalizedText)) continue;
        const firstMembers = members(first);
        const font = firstMembers[0]?.fontName;
        const size = Number(firstMembers[0]?.fontSize);
        const before = first.geometry.rect;
        if (!sectionFonts.has(font) || !validRect(before) || !(size > 0) ||
            !firstMembers.length || firstMembers.some(span => span.fontName !== font ||
              Math.abs(Number(span.fontSize) - size) > Math.max(0.2, size * 0.05))) continue;
        const continuations = candidates.filter(next => {
          if (next === first || removed.has(next) || next.start <= first.end ||
              !/^\p{Ll}/u.test(next.normalizedText)) return false;
          const rect = next.geometry.rect;
          if (!validRect(rect) || Math.abs(rect.left - before.left) > Math.max(3, size * 0.3) ||
              rect.top - before.bottom < -0.2 ||
              rect.top - before.bottom > Math.max(3, size * 0.65) ||
              rect.bottom - rect.top > size * 1.1) return false;
          const pieces = members(next);
          return pieces.length > 0 && pieces.every(span => span.fontName === font &&
            Math.abs(Number(span.fontSize) - size) <= Math.max(0.2, size * 0.05) &&
            validRect(span.rect));
        });
        // Do not choose between ambiguous neighbouring rows or columns.
        if (continuations.length !== 1) continue;
        const next = continuations[0];
        const row = members(next).sort((left, right) => left.rect.left - right.rect.left);
        const titleParts = [];
        let ambiguous = false;
        for (let index = 0; index < row.length; index += 1) {
          const part = row[index], after = row[index + 1];
          titleParts.push(part);
          if (!after) continue;
          // A smaller, raised sign must be geometrically between two same-font
          // title pieces. Its raw position may precede both due to PDF ordering.
          const signs = spans.filter(span => /^[+−]$/u.test(span.text) &&
            span.fontName === font && validRect(span.rect) &&
            Number(span.fontSize) >= size * 0.5 && Number(span.fontSize) <= size * 0.85 &&
            span.rect.left >= part.rect.right - 0.5 &&
            span.rect.left - part.rect.right <= Math.max(2, size * 0.3) &&
            after.rect.left >= span.rect.right - 0.5 &&
            after.rect.left - span.rect.right <= Math.max(3, size * 0.5) &&
            span.rect.top >= part.rect.top - size * 0.65 &&
            span.rect.top <= part.rect.top + size * 0.2 &&
            span.rect.bottom > part.rect.top + size * 0.25 &&
            span.rect.bottom <= part.rect.bottom + 0.5);
          if (signs.length > 1) { ambiguous = true; break; }
          if (signs.length) titleParts.push(signs[0]);
        }
        if (ambiguous) continue;
        const titleMembers = new Set([...firstMembers, ...titleParts]);
        const right = Math.max(before.right, next.geometry.rect.right);
        // Other-column text may occur between raw offsets. Any intervening
        // same-column item means this is not a safe continuous physical title.
        if (spans.some(span => !titleMembers.has(span) && validRect(span.rect) &&
            span.rect.left < right && span.rect.right > before.left &&
            span.rect.top < next.geometry.rect.bottom && span.rect.bottom > before.top)) continue;
        const titleRanges = [{ start: first.start, end: first.end },
          ...titleParts.map(part => ({ start: part.start, end: part.end }))];
        const sorted = [...titleRanges].sort((left, right) => left.start - right.start);
        if (sorted.some((range, index) => !Number.isInteger(range.start) ||
            !Number.isInteger(range.end) || range.start < 0 || range.end > page.text.length ||
            range.end <= range.start || (index && range.start < sorted[index - 1].end))) continue;
        const normalizedText = canonical(titleRanges.map(range => page.text.slice(range.start, range.end)).join(' '))
          .replace(/-\s+(?=\p{Ll})/gu, '-').replace(/\s+([+−])(?=\s|$)/gu, '$1');
        if (normalizedText.length > 180) continue;
        // Keep identity, rawText and focus geometry anchored to the original
        // first continuous slice. Only these disjoint ranges are title text.
        replacements.set(first, { ...first, normalizedText, titleRanges });
        removed.add(next);
      }
    }
    return headings.filter(heading => !removed.has(heading))
      .map(heading => replacements.get(heading) || heading);
  }

  // In a journal issue the previous article may end halfway down a page.
  // A new article can span just two of its three columns and use the same
  // typeface for the title and the much smaller, fragmented author list.
  function issueTitleBlocks(page, bodySize) {
    const blocks = [];
    if (!bodySize || !page.pageWidth || !page.pageHeight || !Array.isArray(page.spans) ||
        !page.spans.some(line => line?.fontSize >= bodySize * 1.75)) return blocks;
    const lines = pageLines(page);
    for (let i = 1; i < lines.length; i++) {
      const first = lines[i], r = first.rect, size = first.fontSize;
      if (!r || size < bodySize * 1.75 || !first.fontName || r.top < page.pageHeight * 0.15 ||
          first.start < 200 || first.text.length < 8 || !/\p{Lu}/u.test(first.text)) continue;
      let j = i + 1;
      for (; j < Math.min(i + 5, lines.length); j++) {
        const row = lines[j], prev = lines[j - 1], box = row.rect;
        if (!box || row.fontName !== first.fontName || Math.abs(row.fontSize - size) > 0.25 ||
            !/\p{L}/u.test(row.text) || box.top < prev.rect.bottom - size * 0.2 ||
            box.top > prev.rect.bottom + size * 0.6 || page.text.slice(prev.end, row.start).trim() ||
            (Math.abs(box.left - r.left) > size * 0.5 &&
             Math.abs(box.left + box.right - r.left - r.right) > size)) break;
      }
      const last = lines[j - 1];
      if (j === i + 1 || !lines[j]?.rect || lines[j].fontSize > size * 0.7 ||
          isNegativeHeading(page.text.slice(first.start, last.end), 180)) continue;
      const abstract = lines.slice(j + 1, j + 48).find((line, k) => {
        const next = lines[j + 2 + k];
        return line.rect && next?.rect && line.text.length >= 48 && next.text.length >= 48 &&
          line.rect.right - line.rect.left > page.pageWidth * 0.45 &&
          Math.abs(line.rect.left - next.rect.left) < bodySize && line.rect.top > last.rect.bottom &&
          line.rect.top < last.rect.bottom + size * 4 && next.rect.top > line.rect.top &&
          next.rect.top < line.rect.bottom + bodySize;
      });
      if (!abstract) continue;
      const byline = page.text.slice(last.end, abstract.start);
      if (byline.length > 320 || !/\p{Lu}\p{Ll}{2,}/u.test(byline) ||
          !/(?:\b\p{Lu}\.|[,∗*†‡]|\d\s*,\s*\d)/u.test(byline)) continue;
      const title = lines.slice(i, j);
      blocks.push({ start: first.start, end: last.end, bodyStart: abstract.start,
        rect: { left: Math.min(...title.map(row => row.rect.left)), top: r.top,
          right: Math.max(...title.map(row => row.rect.right)), bottom: last.rect.bottom } });
      i = j - 1;
    }
    return blocks;
  }

  // A publisher may bookmark only the main article. Admit a small set of
  // printed sections with independent typographic evidence, never the entire
  // fallback outline (which may include labels, tables or a printed TOC).
  function supplementPrintedHeadings(headings, entries, pageMap, documentHash, revision, bodyKey, bodySize) {
    const resolved = entries.filter(entry => entry.status === 'resolved');
    const isPlate = entry => /^fig(?:ure)?\.?\s*\d+$/iu.test(entry.title) && entry.pageNumber>0;
    const plates = entries.filter(isPlate);
    const platesOnly = plates.length >= 2 && entries.every(entry =>
      isPlate(entry) || /^(?:article file|main text|manuscript|article)$/iu.test(entry.title));
    const embedded = resolved.length > 0 || platesOnly;
    if (!embedded && entries.length) return;
    const roots = entries.filter(entry => !entry.parentOutlineId);
    const container = roots.length === 1 && roots[0].status === 'resolved' &&
      entries.some(entry => entry.parentOutlineId === roots[0].outlineId && entry.status === 'resolved')
      ? roots[0] : null;
    const sectionLevel = container ? container.level + 1 : 1;
    if (sectionLevel > 6) return;
    const linesByPage = new Map();
    const rows = page => {
      if (!linesByPage.has(page)) linesByPage.set(page, pageLines(page));
      return linesByPage.get(page);
    };
    const key = text => canonical(text).toLowerCase().replace(/^\d+(?:\.\d+)*[.)]?\s+/u, '').replace(/[.。]$/u, '');
    const existing = new Set(entries.map(entry => key(entry.title)));
    const overlaps = (a, b) => a.pageNumber === b.pageNumber && a.start < b.end && b.start < a.end;
    const precedes = (a, b) => a.pageNumber < b.pageNumber || a.pageNumber === b.pageNumber && a.start < b.start;
    function add(page, line, level, details) {
      const { start, end } = line, pageNumber = page.pageNumber;
      const range = { pageNumber, start, end };
      if ((embedded ? resolved : headings).some(entry => overlaps(range, entry))) return;
      const geometry = candidateGeometry(line, pageNumber, start, end, page);
      if (geometry.kind === 'page-range-fallback') return;
      const rawText = page.text.slice(start, end);
      let heading = headings.find(h => h.pageNumber === pageNumber && h.start === start && h.end === end);
      if (!heading) {
        heading = { headingId: `pdf-heading:${documentHash}:${revision}:${pageNumber}:${start}:${end}`,
          ...range, rawText, normalizedText: canonical(rawText), range, geometry,
          confidence: 0.9, source: 'inferred', correction: { allowed: true, mode: 'replace-or-remove' } };
        headings.push(heading);
      }
      Object.assign(heading, embedded ? { supplemental: true, level } : { level }, details);
    }

    // Manuscript bundles may only bookmark the wrapper and appended plates.
    // Require independent page-leading, printed sections with actual geometry.
    if (platesOnly) {
      const printed = new Map(), duplicates = new Set();
      const firstPlate = Math.min(...plates.map(entry => entry.pageNumber));
      for (const page of pageMap.values()) {
        if (page.pageNumber >= firstPlate) continue;
        const line = rows(page).find(row => /\p{L}/u.test(row.text));
        if (!line) continue;
        const name = key(line.text);
        if (!/^(?:abstract|introduction|results|discussion|(?:materials and )?methods|references|figure legends)$/u.test(name)) continue;
        if (printed.has(name)) duplicates.add(name);
        printed.set(name, { page, line });
      }
      for (const name of duplicates) printed.delete(name);
      if (printed.size >= 3 && printed.get('introduction')?.page.pageNumber < printed.get('discussion')?.page.pageNumber) {
        for (const { page, line } of printed.values()) add(page, line, 1, {});
      }
      return;
    }

    // Some TeX destinations remain at the bottom of a preceding page, even
    // when a float pushes the printed title well down the next page. Require
    // a unique, numbered, standalone title in the correct bookmark interval.
    // This is evidence for paragraph ownership only, never a new destination.
    for (const entry of entries) {
      if (entry.reason !== 'title-not-found' || entry.level > 6 || !Number.isFinite(entry.targetTop) ||
          entries.some(other => other !== entry && other.pageNumber === entry.pageNumber &&
            key(other.title) === key(entry.title))) continue;
      const abstract = key(entry.title) === 'abstract' && entry.pageNumber === 2 && resolved.some(other =>
        other.pageNumber === 2 && other.targetTop === entry.targetTop && other.targetLeft === entry.targetLeft);
      if (!abstract && !(entry.targetTop >= pageMap.get(entry.pageNumber)?.pageHeight * 0.8)) continue;
      const page = pageMap.get(abstract ? 1 : entry.pageNumber + 1);
      if (!page) continue;
      const lines = rows(page);
      const matches = typesetBookmarkCandidates(lines, page, entry.title);
      if (matches.length !== 1) continue;
      const line = matches[0], index = lines.findIndex(row => row.start === line.start);
      const next = lines.find(row => row.start >= line.end);
      if (typeStyle(line) === bodyKey || !line.fontName || !next || sameTitleRow(lines[index - 1], line) ||
          (!abstract && (!/^\d+(?:\.\d+)*[.)]?\s+\p{L}/u.test(canonical(line.text)) || sameTitleRow(line, next)))) continue;
      const position = { pageNumber: page.pageNumber, start: line.start };
      if (resolved.some(other => other.pageNumber === position.pageNumber &&
          (other.order < entry.order ? precedes(position, other) : precedes(other, position)))) continue;
      add(page, line, entry.level, { bindingOutlineId: entry.outlineId });
    }

    const methods = embedded ? [] : headings.filter(h => /^(?:materials and )?methods$/u.test(key(h.normalizedText)));
    const availability = [];
    for (const heading of embedded ? headings : []) {
      if (heading.source !== 'inferred' || heading.supplemental || !heading.signals ||
          heading.geometry.kind === 'page-range-fallback' || resolved.some(entry => overlaps(heading, entry))) continue;
      const label = key(heading.normalizedText);
      const { enlarged, sectionFont, bold, adjacentBody } = heading.signals;
      if (existing.has(label) || !/^(?:abstract|(?:materials and )?methods|references|contents|supporting information|author contributions|(?:data|code) availability)$/u.test(label) ||
          !(enlarged || bold) || !(sectionFont || adjacentBody) || (container && !precedes(container, heading))) continue;
      if (label === 'abstract' && heading.pageNumber !== 1) continue;
      if (label === 'contents' && (heading.pageNumber > 3 ||
          rows(pageMap.get(heading.pageNumber)).filter(row => /(?:\.\s*){5}/u.test(row.text)).length < 2)) continue;
      if (label.endsWith('methods') && (heading.pageNumber === 1 ||
          [...existing].some(name => /\bmethods\b/u.test(name)))) continue;
      const lines = rows(pageMap.get(heading.pageNumber));
      const line = lines.find(row => row.start === heading.start);
      const next = lines.find(row => row.start >= heading.end);
      if (!line?.rect || !next?.rect || typeStyle(line) === bodyKey ||
          next.rect.top < line.rect.bottom - 1 || next.rect.top - line.rect.bottom > 3 * line.fontSize) continue;
      Object.assign(heading, { supplemental: true, level: sectionLevel,
        parentOutlineId: container?.outlineId || null });
      existing.add(label);
      if (label.endsWith('methods')) methods.push(heading);
      if (label.endsWith('availability')) availability.push(heading);
    }

    // A free-standing abstract otherwise inherits cover metadata because
    // there is no preceding bookmark. Require one prominent, centered title.
    const abstract = headings.find(h => h.supplemental && h.pageNumber === 1 && key(h.normalizedText) === 'abstract');
    if (abstract && !container && bodySize && !resolved.some(h => precedes(h, abstract))) {
      const page = pageMap.get(1);
      const title = rows(page).filter(line => line.start < abstract.start && line.rect &&
        line.fontSize >= bodySize * 1.4 && Math.abs(line.rect.left + line.rect.right - page.pageWidth) < page.pageWidth * 0.1 &&
        line.text.length >= 12 && !isNegativeHeading(line.text, 100));
      const cover = headings.find(h => h.pageNumber === 1 && h.level === 1 && h.start === title[0]?.start &&
        h.end === title.at(-1)?.end);
      if (title.length === 1 || cover) {
        const line = cover ? { ...title[0], end: cover.end } : title[0];
        if (!existing.has(key(page.text.slice(line.start, line.end)))) add(page, line, 1, {});
      }
    }

    // Declarations are often smaller than body text and run into the first
    // line. Require a cluster of distinct labels in a consistent style.
    if (availability.length) {
      const from = availability.at(-1);
      for (const n of [from.pageNumber, from.pageNumber + 1]) {
        const page = pageMap.get(n);
        if (!page) continue;
        const labels = rows(page).filter((line, i, lines) => {
          const name = key(line.text);
          return /^(?:acknowledgements?|author contributions|competing interests|additional information)$/u.test(name) &&
            !existing.has(name) && line.rect && line.fontName && typeStyle(line) !== bodyKey &&
            !sameTitleRow(lines[i - 1], line) && (n > from.pageNumber || line.start > from.end);
        });
        if (new Set(labels.map(line => key(line.text))).size < 3 ||
            new Set(labels.map(typeStyle)).size !== 1) continue;
        for (const line of labels) add(page, line, sectionLevel, { parentOutlineId: container?.outlineId || null });
        break;
      }
    }

    // Learn small subhead type from the first line immediately after Methods.
    // It must recur with an aligned block of prose. Inline emphasis, running
    // furniture and bare chart labels lack this combination of signals.
    for (const method of methods) {
      if (!bodySize || method.level >= 6) continue;
      const end = headings.find(h => (embedded ? h.source === 'outline' || h.supplemental : h.level <= method.level) &&
        precedes(method, h));
      const candidates = [];
      let style;
      for (let n = method.pageNumber; pageMap.has(n) && (!end || n <= end.pageNumber); n++) {
        const page = pageMap.get(n), lines = rows(page);
        if (!style) {
          const first = lines.find(row => row.start >= method.end);
          if (!first?.fontName || typeStyle(first) === bodyKey || first.fontSize < bodySize * 0.95 ||
              first.fontSize > bodySize * 1.25) break;
          style = typeStyle(first);
        }
        for (let i = 0; i < lines.length; i++) {
          const line = lines[i], r = line.rect;
          if (typeStyle(line) !== style || !r || (n === method.pageNumber && line.start < method.end) ||
              (n === end?.pageNumber && line.start >= end.start) || sameTitleRow(lines[i - 1], line)) continue;
          // A scientific subscript may occupy its own smaller run.
          let last = line;
          while (adjacentTitleRow(last.rect, lines[i + 1]?.rect) &&
              (lines[i + 1].fontName === line.fontName || (!embedded && typeStyle(lines[i + 1]) !== bodyKey &&
              Math.abs(line.fontSize - lines[i + 1].fontSize) < bodySize * 0.1))) last = lines[++i];
          const text = canonical(page.text.slice(line.start, last.end));
          const next = lines[i + 1], box = next?.rect;
          if (!box || !/^(?:\p{Lu}|\d+-\p{Lu}|[a-z]{1,3}\p{Lu})/u.test(text) || text.length < 3 || isNegativeHeading(text) ||
              /[.!?:;,]$/u.test(text) || existing.has(key(text)) || Math.abs(box.left - r.left) > bodySize ||
              box.top < r.bottom - 1 || box.top - r.bottom > bodySize * 1.8) continue;
          const prose = lines.slice(i + 1, i + 17).some(row => row.rect &&
            (typeStyle(row) === bodyKey || (!embedded && row.fontName === bodyKey.slice(0, bodyKey.lastIndexOf(':')) &&
              Math.abs(row.fontSize - bodySize) < bodySize * 0.1)) &&
            row.text.length >= 24 && row.rect.top >= box.top - 1 && row.rect.top < box.top + bodySize * 2 &&
            row.rect.left >= box.left - bodySize && row.rect.left < Math.max(box.right, last.rect.right) + bodySize);
          if (prose) candidates.push({ page, line: last === line ? line :
            { ...line, end: last.end, rect: { ...r, right: last.rect.right }, quadPoints: null } });
        }
      }
      if (new Set(candidates.map(({ page, line }) => key(page.text.slice(line.start, line.end)))).size < 2) continue;
      for (const { page, line } of candidates) {
        const displayTitle = canonical(page.text.slice(line.start, line.end)).replace(/^([A-Z])\s+\.\s+/u, '$1. ');
        add(page, line, method.level + 1, { parentHeadingId: method.headingId, displayTitle });
      }
    }
    if (!embedded || !bodySize) return;

    // A peer-review statement can have its own run-in heading inside
    // the publisher's information block. Limit ownership to that statement.
    for (const entry of resolved) {
      if (entry.level >= 6 || key(entry.title) !== 'additional information' || existing.has('peer review information')) continue;
      const page = pageMap.get(entry.pageNumber), lines = rows(page);
      const i = lines.findIndex(row => row.start >= entry.end && key(row.text) === 'peer review information');
      const label = lines[i];
      if (!label?.fontName || sameTitleRow(lines[i - 1], label) || !sameTitleRow(label, lines[i + 1]) ||
          typeStyle(label) === typeStyle(lines[i + 1])) continue;
      const stop = lines.slice(i + 2, i + 32).find(row => typeStyle(row) === typeStyle(label) &&
        /^reprints and permissions\b/iu.test(row.text));
      if (stop && !resolved.some(other => other.pageNumber === entry.pageNumber &&
          other.start > entry.start && other.start < stop.start)) {
        add(page, label, entry.level + 1, { parentOutlineId: entry.outlineId, returnToParentAt: stop.start });
      }
    }

    // Run-in headings can be the same size as body text. Require either
    // a wide word gap or a repeated, period-terminated Methods label.
    // The title must precede its body in both the text and the page layout.
    const styles = new Map(), numberedLabels = new Map();
    const anchors = headings.filter(h => h.source === 'outline' || h.supplemental)
      .sort((a, b) => a.pageNumber - b.pageNumber || a.start - b.start);
    const owners = new Map(resolved.map(entry => [entry.headingId, entry.outlineId]));
    const methodIds = new Set(methods.map(h => h.headingId));
    let anchor = -1;
    for (const page of pageMap.values()) {
      const lines = rows(page);
      for (let i = 0; i + 2 < lines.length; i++) {
        const line = lines[i], next = lines[i + 1];
        const a = line.rect, b = next.rect, size = line.fontSize;
        if (!a || !b || !line.fontName || !size || Math.abs(size - bodySize) > 0.1 * bodySize ||
            typeStyle(line) === bodyKey || !sameTitleRow(line, next, 1.6) || sameTitleRow(lines[i - 1], line) ||
            !/^(?:\p{Lu}|\p{Ll}\p{Lu}|\p{Ll}+-\p{Ll})/u.test(line.text) || line.text.length < 4 ||
            isNegativeHeading(line.text.replace(/\.$/u, '')) || /[:,;!?]$/u.test(line.text) ||
            existing.has(key(line.text)) || next.text.length < 8) continue;
        const position = { pageNumber: page.pageNumber, start: line.start };
        while (anchors[anchor + 1] && precedes(anchors[anchor + 1], position)) anchor++;
        const parent = anchors[anchor];
        if (!parent || parent.level >= 6) continue;
        const methodChild = methodIds.has(parent.parentHeadingId);
        // Some typesetters put a numbered subheading and its description
        // on one line using two runs of the same proven heading typeface.
        if (methodChild && typeStyle(line) === typeStyle(next) && /^\p{Lu}\p{L}+$/u.test(line.text) &&
            /^\d+\s*\([^)]+\):\s+.+\.$/u.test(next.text) && next.text.length < 120 &&
            lines[i + 2].rect?.top >= a.bottom - 1 && !page.text.slice(line.end, next.start).trim()) {
          const name = parent.headingId + ':' + line.text;
          const items = numberedLabels.get(name) || [];
          items.push({ page, line: { ...line, end: next.end, quadPoints: null, rect: { ...a, right: b.right } },
            level: parent.level + 1, parentHeadingId: parent.headingId });
          numberedLabels.set(name, items);
        }
        if (typeStyle(next) !== bodyKey || !/^\p{Lu}/u.test(next.text)) continue;
        const gap = (b.left - a.right) / size;
        if (methodChild ? !/\.$/u.test(line.text) || gap < 0.08 : /\.$/u.test(line.text) || gap < 0.5) continue;
        const lower = lines.slice(i + 2, i + 10).find(row => row.rect && row.rect.top > a.bottom - size * 0.2);
        if (!lower || lower.rect.top > a.bottom + size * 1.2 ||
            Math.abs(lower.rect.left - a.left) > size * 0.8) continue;
        const parentOutlineId = parent.bindingOutlineId || owners.get(parent.headingId);
        if (!methodChild && !parentOutlineId) continue;
        const details = methodChild ? { parentHeadingId: parent.headingId } : { parentOutlineId };
        const style = typeStyle(line) + ':' + methodChild;
        const group = styles.get(style) || [];
        const previous = lines[i - 1];
        const wrapped = methodChild && previous?.rect && typeStyle(previous) === typeStyle(line) &&
          !/[.!?]$/u.test(previous.text) && previous.text.length >= 25 &&
          Math.abs(previous.rect.left - a.left) < size * 0.4 &&
          a.top >= previous.rect.bottom - 1 && a.top - previous.rect.bottom < size &&
          previous.start > parent.end && !page.text.slice(previous.end, line.start).trim();
        group.push({ page, line: wrapped ? { ...previous, end: line.end, quadPoints: null,
          rect: { ...previous.rect, bottom: a.bottom, right: Math.max(a.right, previous.rect.right) } } : line,
          details, level: parent.level + 1 });
        styles.set(style, group);
      }
    }
    for (const items of numberedLabels.values()) {
      if (items.length < 2 || !styles.has(typeStyle(items[0].line) + ':true')) continue;
      for (const { page, line, level, parentHeadingId } of items) add(page, line, level, { parentHeadingId });
    }
    for (const group of styles.values()) {
      if (new Set(group.map(item => item.page.pageNumber)).size < 2 ||
          new Set(group.map(item => item.line.text)).size < 3) continue;
      for (const { page, line, level, details } of group) add(page, line, level, details);
    }
  }

  function analyzePdfHeadings(input = {}) {
    const documentHash = canonical(input.documentHash).replace(/^sha256:/u, '').toLowerCase();
    const revision = Number.isFinite(Number(input.revision)) ? Number(input.revision) : 0;
    const pages = (Array.isArray(input.pages) ? input.pages : [])
      .map(page => ({ ...page, pageNumber: Math.max(1, Math.floor(Number(page.pageNumber) || 1)),
        text: String(page.text || '') }))
      .sort((left, right) => left.pageNumber - right.pageNumber);
    const appearances = new Map();
    let glyphs = 0, itemCount = 0;
    for (const page of pages) {
      for (const line of pageLines(page)) {
        itemCount++;
        if (line.rect && /^\p{Script=Han}$/u.test(line.text)) glyphs++;
        const key = canonical(line.text).toLowerCase();
        if (!key) continue;
        const set = appearances.get(key) || new Set();
        set.add(page.pageNumber);
        appearances.set(key, set);
      }
    }
    const repeatedFurniture = new Set([...appearances]
      .filter(([, pageNumbers]) => pageNumbers.size >= 2).map(([key]) => key));
    const pageMap = new Map(pages.map(page => [page.pageNumber, page]));
    const accepted = new Map();
    const outlineEntries = [];
    const outlineParents = [];

    for (const outline of Array.isArray(input.outline) ? input.outline : []) {
      const pageNumber = Number.isSafeInteger(outline?.pageNumber) && outline.pageNumber > 0
        ? outline.pageNumber : null;
      const page = pageMap.get(pageNumber);
      const title = canonical(outline?.title);
      const displayTitle = String(outline?.displayTitle || outline?.title || '').normalize('NFC').replace(/\s+/gu,' ').trim();
      const rawOutlineLevel = Number(outline?.level);
      const outlineLevel = Number.isSafeInteger(rawOutlineLevel) && rawOutlineLevel > 0
        ? rawOutlineLevel : 1;
      while (outlineParents.length && outlineParents.at(-1).level >= outlineLevel) outlineParents.pop();
      const structure = { outlineId: `pdf-outline:${documentHash}:${outlineEntries.length}`,
        parentOutlineId: outlineParents.at(-1)?.outlineId || null, title,
        ...(displayTitle !== title && canonical(displayTitle) === title ? { displayTitle } : {}),
        outlinePath: Array.isArray(outline?.outlinePath) ? [...outline.outlinePath] : null,
        targetLeft: typeof outline?.targetLeft === 'number' && Number.isFinite(outline.targetLeft)
          ? outline.targetLeft : null,
        destinationKind: String(outline?.destinationKind || ''), order: outlineEntries.length };
      outlineParents.push({ outlineId: structure.outlineId, level: outlineLevel });
      if (!page || !title) {
        outlineEntries.push({ ...structure, status: 'unresolved', reason: !page ? 'page-unavailable' : 'empty-title',
          pageNumber, level: outlineLevel });
        continue;
      }
      const lines = pageLines(page);
      const titleKey = headingMatchKey(title);
      let candidates = typesetBookmarkCandidates(lines, page, title);
      if (!candidates.length) candidates = lines.filter(item => headingMatchKey(item.text) === titleKey);
      if (!candidates.length) {
        const projection = normalizedProjection(page.text);
        let from = 0;
        while (from <= projection.text.length - titleKey.length) {
          const normalizedStart = projection.text.indexOf(titleKey, from);
          if (normalizedStart < 0) break;
          const normalizedEnd = normalizedStart + titleKey.length;
          const start = projection.starts[normalizedStart];
          const end = projection.ends[normalizedEnd - 1];
          const matched = lines.filter(item => item.end > start && item.start < end);
          const completeTitleLines = matched.length &&
            headingMatchKey(page.text.slice(matched[0].start, matched.at(-1).end)) === titleKey &&
            matched.every((item, index) => {
              const r = item.rect;
              if (!r || ![r.left, r.top, r.right, r.bottom].every(Number.isFinite) ||
                  r.right <= r.left || r.bottom <= r.top) return false;
              if (!index) return true;
              const previous = matched[index - 1].rect, h = r.bottom - r.top;
              const overlap = Math.min(previous.bottom, r.bottom) - Math.max(previous.top, r.top);
              return (overlap >= Math.min(h, previous.bottom - previous.top) * 0.4 &&
                r.left >= previous.left && r.left - previous.right <= Math.max(24, h * 2.8)) ||
                (r.top >= previous.top && r.top - previous.bottom <= Math.max(8, h * 1.5) &&
                Math.abs(r.left - matched[0].rect.left) <= Math.max(24, h * 2));
            });
          from = normalizedStart + Math.max(1, titleKey.length);
          // Preserve the existing exact-case substring fallback. New case-insensitive
          // matches must cover complete, geometrically continuous title lines.
          if (!completeTitleLines && canonical(page.text.slice(start, end)) !== title) continue;
          const rect = completeTitleLines ? {
            left: Math.min(...matched.map(item => item.rect.left)),
            top: Math.min(...matched.map(item => item.rect.top)),
            right: Math.max(...matched.map(item => item.rect.right)),
            bottom: Math.max(...matched.map(item => item.rect.bottom))
          } : null;
          candidates.push({ text: page.text.slice(start, end), start, end,
            ...(rect ? { rect, fontSize: Math.max(...matched.map(item => Number(item.fontSize) || 0)) } : {}) });
        }
      }
      const rawTargetTop = outline?.targetTop;
      const hasTarget = typeof rawTargetTop === 'number' && Number.isFinite(rawTargetTop);
      const targetTop = hasTarget ? rawTargetTop : null;
      if (hasTarget) {
        candidates = candidates.map(line => ({ line,
          verticalDistance: line.rect ? Math.max(line.rect.top - targetTop, 0, targetTop - line.rect.bottom) : Infinity,
          distance: line.rect ? Math.hypot(Math.max(line.rect.top - targetTop, 0, targetTop - line.rect.bottom),
            typeof outline.targetLeft === 'number' && Number.isFinite(outline.targetLeft)
              ? Math.max(line.rect.left - outline.targetLeft, 0, outline.targetLeft - line.rect.right) : 0) : Infinity }))
          .sort((left, right) => left.distance - right.distance);
      }
      let line = hasTarget ? candidates[0]?.line : candidates[0];
      let reason = '';
      if (!line) reason = 'title-not-found';
      else if (!hasTarget && candidates.length > 1) reason = 'ambiguous-title-without-target';
      else if (hasTarget) {
        const distance = candidates[0].distance;
        const tolerance = Math.max(24, (Number(line.fontSize) || 10) * 2.5);
        // PDF destinations can use the page margin for X. It disambiguates
        // columns, while the existing Y tolerance remains the acceptance gate.
        if (!Number.isFinite(distance) || candidates[0].verticalDistance > tolerance) reason = 'target-coordinate-mismatch';
        else if (candidates.length > 1 && Math.abs(candidates[1].distance - distance) < 0.001) {
          reason = 'ambiguous-title-at-target';
        }
      }
      if (reason) {
        outlineEntries.push({ ...structure, status: 'unresolved', reason, pageNumber,
          level: outlineLevel, targetTop: hasTarget ? targetTop : null });
        continue;
      }
      const start = line.start;
      const end = line.end;
      const key = `${pageNumber}:${start}:${end}`;
      const headingId = `pdf-heading:${documentHash}:${revision}:${pageNumber}:${start}:${end}`;
      const resolved = {
        ...structure, status: 'resolved', pageNumber, start, end, level: outlineLevel,
        ...(/\u0092/u.test(title) ? { displayTitle: canonical(title.replace(/\u0092/gu, ' ')) } : {}),
        targetTop: hasTarget ? targetTop : null,
        targetDistance: hasTarget ? Number(candidates[0].distance.toFixed(3)) : null,
        headingId
      };
      outlineEntries.push(resolved);
      accepted.set(key, {
        headingId,
        pageNumber, rawText: page.text.slice(start, end), normalizedText: title,
        start, end, level: clamp(outlineLevel, 1, 6),
        confidence: hasTarget ? 0.99 : 0.96, source: 'outline', range: { pageNumber, start, end },
        outlineTarget: { status: 'resolved', targetTop: resolved.targetTop,
          distance: resolved.targetDistance },
        geometry: candidateGeometry(line, pageNumber, start, end, page),
        correction: { allowed: true, mode: 'replace-or-remove' }
      });
    }

    const glyphDocument = glyphs >= 80 && glyphs > itemCount * 0.35;
    const { sectionFonts, secondary, primary, bodySize: documentSize, bodyKey } = inferSectionFonts(pages);
    for (const page of pages) {
      const lines = glyphDocument ? hanHeadingRows(page) : fallbackTitleLines(page, sectionFonts, secondary);
      const articleTitles = glyphDocument || outlineEntries.length ? [] : issueTitleBlocks(page, documentSize);
      for (const { start, end, rect } of articleTitles) {
        const pageNumber = page.pageNumber, rawText = page.text.slice(start, end);
        accepted.set(`${pageNumber}:${start}:${end}`, {
          headingId: `pdf-heading:${documentHash}:${revision}:${pageNumber}:${start}:${end}`,
          pageNumber, rawText, normalizedText: canonical(rawText), start, end, level: 1,
          source: 'inferred', confidence: 0.95, range: { pageNumber, start, end },
          geometry: candidateGeometry({ rect }, pageNumber, start, end, page),
          correction: { allowed: true, mode: 'replace-or-remove' }
        });
      }
      const fontSizes = lines.map(line => Number(line.fontSize)).filter(value => value > 0)
        .sort((left, right) => left - right);
      const bodySize = documentSize || (fontSizes.length ? fontSizes[Math.floor((fontSizes.length - 1) / 2)] : 10);
      const abstractIndex = lines.findIndex(row => /^abstract$/iu.test(canonical(row.text)));
      const abstractLabels = new Set();
      if (abstractIndex >= 0 && page.pageNumber === 1) {
        const titleSize = lines[abstractIndex].fontSize;
        for (const label of lines.slice(abstractIndex + 1)) {
          if (/^(?:introduction|background|keywords)$/iu.test(canonical(label.text)) || label.fontSize >= titleSize) break;
          if (/^(?:aims?|objectives?|purpose|methods?|results?|conclusions?|design|findings|interpretation)$/iu.test(canonical(label.text)))
            abstractLabels.add(label);
        }
      }
      const largestFont = Math.max(...fontSizes, bodySize);
      for (let index = 0; index < lines.length; index += 1) {
        const line = lines[index];
        const value = canonical(line.text);
        const style = typeStyle(line);
        const sectionFont = line.hanTitle || sectionFonts.has(String(line.fontName || '')) || secondary.has(style);
        const coverTitle = line.hanTitle ? line.cover :
          page.pageNumber === 1 && line.fontSize >= largestFont * 0.95 && line.fontSize >= bodySize * 1.3;
        const known = isKnownSectionHeading(value);
        if (articleTitles.some(block => line.start >= block.start && line.start < block.bodyStart)) continue;
        if (known && line.fontSize < documentSize * 0.9 && lines.slice(Math.max(0, index - 6), index)
          .some(row => /^supporting online material$/iu.test(canonical(row.text)))) continue;
        if (line.captionMember || (isFurniture(line, page, repeatedFurniture) && !(known && sectionFont)) ||
            isNegativeHeading(line.text, (sectionFont || coverTitle) && line.memberCount > 1 ? 180 : 76)) continue;
        if (!line.hanTitle && page.pageNumber === 1 && abstractIndex > index &&
            Number(line.fontSize) < largestFont * 0.95 && !isKnownSectionHeading(value)) continue;
        const numbered = /^(?:\d{1,2}(?:\.\d+)*|[IVXLC]+|[A-Z](?:\.\d+)+)[.)]?\s+\p{L}/u.test(value) &&
          !isBareNumberBodyContinuation(line, lines[index - 1]);
        const fontSize = Number(line.fontSize) || bodySize;
        const enlarged = fontSize >= bodySize * 1.18;
        const bold = line.bold === true || /(?:bold|black|semibold|demi)/iu.test(String(line.fontName || ''));
        const short = value.length <= 58;
        const next = lines[index + 1];
        if (!known && (!/\p{L}/u.test(value) || /^[A-Za-z]$|^S?\d+[A-Za-z]?(?:\s*[,–-]\s*[A-Za-z\d]+)*$/u.test(value))) continue;
        if (!line.hanTitle && documentSize && !known && (fontSize < documentSize * 0.93 ||
            (style === bodyKey && !bold && !enlarged))) continue;
        // Inline emphasis, figure callouts and table cells can reuse the
        // heading font. Run-in labels are safe only at the beginning of a row.
        if (sameTitleRow(lines[index - 1], line, 1.4) ||
            (sameTitleRow({ rect: line.lastRect }, next, 1.4) &&
              !(sectionFont && (known || (value.length >= 5 && /[\s.:]/u.test(value)))))) continue;
        // A section word inside a plain same-row run (for example "Nat. Methods 9")
        // is not an independent heading. Distinct heading typography remains valid.
        if (known && !sectionFont && !bold && !enlarged && adjacentTitleRow(line.rect, next?.rect)) continue;
        const gap = line.rect && next?.rect
          ? Number(next.rect.top) - Number(line.rect.bottom) : 0;
        const spaced = Number.isFinite(gap) && gap >= Math.max(8, fontSize * 0.65);
        const adjacentBody = next && canonical(next.text).length >= 22 &&
          !sectionFonts.has(String(next.fontName || '')) &&
          !isNegativeHeading(canonical(next.text).replace(/[.!?。！？]$/u, ''), Infinity);
        let confidence = 0;
        if (numbered) confidence += 0.36;
        if (known) confidence += 0.5;
        else if (sectionFont) confidence += 0.5;
        if (sectionFont && line.memberCount > 1) confidence += 0.08;
        if (enlarged) confidence += 0.18;
        if (bold) confidence += 0.14;
        if (enlarged && bold && adjacentBody) confidence += 0.18;
        if (short) confidence += 0.08;
        if (spaced) confidence += 0.08;
        if (adjacentBody) confidence += 0.08;
        confidence = Math.min(0.97, confidence);
        if (confidence < 0.57) continue;
        const key = `${page.pageNumber}:${line.start}:${line.end}`;
        if (accepted.has(key)) continue;
        accepted.set(key, {
          headingId: `pdf-heading:${documentHash}:${revision}:${page.pageNumber}:${line.start}:${line.end}`,
          pageNumber: page.pageNumber, rawText: page.text.slice(line.start, line.end),
          normalizedText: value, start: line.start, end: line.end,
          ...(line.displayTitle ? {displayTitle: line.displayTitle} : {}),
          ...(line.hanTitle && !line.translatedTitle ? { hanTitle: true } : {}),
          level: coverTitle ? 1 : line.hanTitle ? headingLevel(value, 2) : headingLevel(value, (abstractLabels.size >= 2 && abstractLabels.has(line)) ||
            (sectionFont && !primary.has(style) && !known) ? 3 : 2), confidence: Number(confidence.toFixed(3)),
          source: 'inferred', range: { pageNumber: page.pageNumber,
            start: line.start, end: line.end },
          signals: { numbered, known, enlarged, bold, short, spaced, adjacentBody, sectionFont },
          geometry: candidateGeometry(line, page.pageNumber, line.start, line.end, page),
          correction: { allowed: true, mode: 'replace-or-remove' }
        });
      }
    }
    const byPosition = (left, right) =>
      left.pageNumber - right.pageNumber || left.start - right.start || left.end - right.end;
    const headings = joinFragmentedPdfHeadings([...accepted.values()], pages, sectionFonts).sort(byPosition);
    if (outlineEntries.length || (!glyphDocument && headings.some(h => /methods$/iu.test(h.normalizedText)))) {
      supplementPrintedHeadings(headings, outlineEntries, pageMap, documentHash, revision, bodyKey, documentSize);
      headings.sort(byPosition);
    }
    return { headings, outlineEntries };
  }

  function extractPdfHeadings(input = {}) {
    return analyzePdfHeadings(input).headings;
  }

  return { analyzePdfHeadings, extractPdfHeadings, headingLevel, pdfHanRowLabel,
    segmentPdfGraphemes, validatePdfQuadPoints };
});
