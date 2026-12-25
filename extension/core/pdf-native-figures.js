(function attach(root, factory) {
  const projection = typeof module === 'object' && module.exports
    ? { ...require('./pdf-text-projection.js'), ...require('./pdf-figure-panel-inventory.js'),
      ...require('./pdf-semantic-index.js') }
    : root.SciLLM || {};
  const api = factory(Object.assign({}, root.SciLLM || {}, projection));
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.SciLLM = Object.assign(root.SciLLM || {}, api);
})(typeof globalThis !== 'undefined' ? globalThis : this, function factory(shared) {
  const MAX_PAGES = 10000;
  const MAX_LINES_PER_CAPTION = 80;
  const MAX_CAPTION_CHARS = 12000;
  const HEADER_PATTERN = /^\s*(extended\s+data\s+fig(?:ure)?|supplement(?:ary|al)\s+fig(?:ure)?|fig(?:ure)?)\.?\s*(S\s*)?(\d{1,3})(?!\d)(\s*(?:[.:|\u2010-\u2015\u2212-])\s*|\s+(?=\p{Lu})|\s*$)(.*)$/iu;
  const CAPTION_BOUNDARY_PATTERN = /^(?:abstract|introduction|results?|discussion|methods?|materials\s+and\s+methods|references?|acknowledg(?:e)?ments?|author\s+contributions?|supplementary\s+information|table\s+\d+)\s*$/iu;
  const BODY_REFERENCE_START = /^(?:shows?|showing|illustrates?|depicts?|demonstrates?|presents?|summari[sz]es?|compares?|indicates?|reveals?|provides?|is|was|were|has|contains?)\b/iu;
  const STATISTICAL_KEY = /\*{1,5}\s*p\s*[<=>]\s*0\.\d+\s*,\s*\*{1,5}\s*p\s*[<=>]\s*0\.\d+/iu;
  const TERMINAL_CAPTION = /[.!?](?:[)\]}\u201d\u2019'"]+)?\s*$/u;
  const CAPTION_ON_NEXT_PAGE = /^(?:see|refer to) (?:the )?next page for (?:the )?(?:caption|legend)\.?$/iu;

  function normalizedInlineText(value) {
    return String(value || '').normalize('NFKC').replace(/[\t\f\v ]+/g, ' ').trim();
  }

  function normalizedCaption(value) {
    // Share the semantic index's wrap policy: BAPTA-/injected and Adrb2-/
    // deficient keep compound hyphens, while co-/localization joins.
    // Separate caption rules would make exact source binding reject valid text.
    const text = String(value || '').normalize('NFKC')
      .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/gu, '');
    // A negative marker before a wrapped conjunction is not a broken
    // word when the same caption explicitly prints the positive marker.
    const positives = text.includes('+') && new Set(text.match(/\b[A-Za-z][A-Za-z0-9]{1,14}\+/gu));
    const signed = positives ? text.replace(/\b([A-Za-z][A-Za-z0-9]{1,14})-\n(?=(?:and|or)\s)/gu,
      (match, label) => positives.has(label + '+') ? label + '- ' : match) : text;
    return shared.normalizePdfTextWithOffsets(signed).normalizedText.slice(0, MAX_CAPTION_CHARS);
  }

  function positivePageNumber(value) {
    const pageNumber = Number(value);
    return Number.isSafeInteger(pageNumber) && pageNumber > 0 && pageNumber <= MAX_PAGES
      ? pageNumber : 0;
  }

  function textItemCoordinate(item, index) {
    const transform = Array.isArray(item?.transform) ? item.transform : [];
    const x = Number(transform[4]);
    const y = Number(transform[5]);
    const width = Number(item?.width);
    const angle = Math.atan2(Number(transform[1]) || 0, Number(transform[0]) || 0);
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    const height = Math.abs(Number(item?.height) || Number(transform[3]) || 0);
    const corners = Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(width)
      ? [[x, y], [x + width * cos, y + width * sin],
        [x - height * sin, y + height * cos],
        [x + width * cos - height * sin, y + width * sin + height * cos]] : [];
    return {
      index,
      text: String(item?.str || '').normalize('NFKC'),
      hasEOL: item?.hasEOL === true,
      // Use the text's own baseline, rather than unrotated page axes. Page
      // furniture can have a different orientation on landscape figure pages.
      x: Number.isFinite(x) && Number.isFinite(y) ? x * cos + y * sin : null,
      y: Number.isFinite(x) && Number.isFinite(y) ? -x * sin + y * cos : null,
      orientation: Math.round(angle * 180 / Math.PI),
      width: Number.isFinite(width) && width >= 0 ? width : 0,
      height,
      pdfRect: corners.length ? { left: Math.min(...corners.map(point => point[0])),
        right: Math.max(...corners.map(point => point[0])),
        bottom: Math.min(...corners.map(point => point[1])),
        top: Math.max(...corners.map(point => point[1])) } : null
    };
  }

  function shouldBreakPdfLine(current, item) {
    if (!current.parts.length) return false;
    const previous = current.parts.at(-1);
    const large = Math.max(previous.height, item.height);
    const small = Math.min(previous.height, item.height);
    const gap = item.x - (previous.x + previous.width);
    // A font-size change alone is not a new physical line. Both a raised
    // inline glyph and a line-leading isotope must be horizontally adjacent,
    // share orientation and overlap the normal text's vertical band.
    if (current.y != null && item.y != null && previous.x != null && item.x != null &&
        current.orientation === item.orientation && small >= large * 0.35 && small <= large * 0.85 &&
        Math.abs(current.y - item.y) <= large * 0.75 &&
        gap >= -1.5 && gap <= Math.max(3, large * 0.8)) return false;
    if (current.forcedBreak) return true;
    if (current.orientation !== item.orientation) return true;
    if (current.y === null || item.y === null) return false;
    const tolerance = Math.max(1.5, Math.min(6, Math.max(current.height, item.height) * 0.35));
    return Math.abs(current.y - item.y) > tolerance;
  }

  function appendPdfItem(current, item) {
    const previous = current.parts.at(-1);
    let separator = '';
    if (previous) {
      const estimatedEnd = previous.x === null ? null : previous.x + previous.width;
      const gap = estimatedEnd === null || item.x === null ? null : item.x - estimatedEnd;
      const joinsPunctuation = /^[,.;:!?%\])}]/u.test(item.text);
      const previousEndsSpace = /\s$/u.test(previous.text);
      if (!previousEndsSpace && !joinsPunctuation && (gap === null || gap > -0.5)) separator = ' ';
    }
    current.text += separator + item.text;
    current.parts.push(item);
    if (current.y === null && item.y !== null) current.y = item.y;
    current.orientation = item.orientation;
    if (item.height > current.height) current.y = item.y;
    current.height = Math.max(current.height, item.height);
    current.forcedBreak = item.hasEOL;
  }

  function linesFromPdfTextContent(textContent) {
    const items = Array.isArray(textContent?.items) ? textContent.items : [];
    const lines = [];
    let current = { text: '', parts: [], y: null, height: 0, forcedBreak: false };
    const flush = () => {
      const text = normalizedInlineText(current.text);
      const positioned = current.parts.filter(part => part.x !== null);
      const rects = current.parts.map(part => part.pdfRect).filter(Boolean);
      lines.push({ text, y: current.y, itemCount: current.parts.length,
        orientation: current.orientation,
        xMin: positioned.length ? Math.min(...positioned.map(part => part.x)) : null,
        xMax: positioned.length ? Math.max(...positioned.map(part => part.x + part.width)) : null,
        height: current.height,
        pdfRect: rects.length ? { left: Math.min(...rects.map(rect => rect.left)),
          right: Math.max(...rects.map(rect => rect.right)),
          bottom: Math.min(...rects.map(rect => rect.bottom)),
          top: Math.max(...rects.map(rect => rect.top)) } : null });
      current = { text: '', parts: [], y: null, height: 0, forcedBreak: false };
    };
    items.filter(item => typeof item?.str === 'string' && !item.marginSpacer).map(textItemCoordinate).forEach(item => {
      if (shouldBreakPdfLine(current, item)) flush();
      appendPdfItem(current, item);
      // Defer EOL until the next item so an adjacent scientific script can
      // stay with its visual baseline; ordinary EOL still forces a break.
    });
    if (current.parts.length) flush();
    return lines;
  }

  // A placed PDF page can include an entire earlier typesetting of the
  // article outside its Form BBox. PDF.js returns those strings even though
  // the form clips them. Only handle one axis-aligned form with independent
  // fonts, and only if ALL its extracted text lies well outside the box.
  function clippedCaptionForm(content, operators, ops, duplicates) {
    if (!operators?.fnArray || !ops) return content;
    const stack = [], inside = new Set(), outside = new Set();
    let state = { y: 0, scale: 1, form: false }, bounds;
    for (let i = 0; i < operators.fnArray.length; i++) {
      const op = operators.fnArray[i], args = operators.argsArray[i] || [];
      if (op === ops.beginGroup || op === ops.endGroup ||
          op === ops.setGState && args[0]?.some(entry => entry[0] === 'Font')) return content;
      if (op === ops.save || op === ops.paintFormXObjectBegin) {
        if (stack.length >= 256) return content;
        stack.push(state);
        state = { ...state };
        if (op === ops.paintFormXObjectBegin) {
          if (bounds || args[0] != null || args[1]?.length !== 4) return content;
          const [left, bottom, right, top] = args[1];
          if (![left,bottom,right,top].every(Number.isFinite) || right <= left || top <= bottom) return content;
          bounds = [state.y + state.scale * bottom, state.y + state.scale * top];
          if (!bounds.every(Number.isFinite) || bounds[0] >= bounds[1]) return content;
          state.form = true;
        }
      } else if (op === ops.restore || op === ops.paintFormXObjectEnd) {
        const prior = stack.pop();
        if (!prior || (op === ops.paintFormXObjectEnd) !== (prior.form !== state.form)) return content;
        state = prior;
      } else if (op === ops.transform && !state.form) {
        const [a,b,c,d,x,y] = args;
        if (![a,b,c,d,x,y].every(Number.isFinite) || b || c || a <= 0 || d <= 0) return content;
        state.y += state.scale * y;
        state.scale *= d;
      } else if (op === ops.setFont) {
        state.font = args[0];
      } else if (op === ops.showText || op === ops.showSpacedText ||
                 op === ops.nextLineShowText || op === ops.nextLineSetSpacingShowText) {
        if (!state.font) return content;
        (state.form ? inside : outside).add(state.font);
      }
    }
    if (stack.length || !bounds || !inside.size || [...inside].some(font => outside.has(font))) return content;
    const removed = new Set();
    for (const item of content.items) {
      if (!inside.has(item.fontName)) {
        if (item.str?.trim() && !outside.has(item.fontName)) return content;
        continue;
      }
      if (item.str?.trim()) {
        const m = item.transform, h = item.height;
        const style = content.styles?.[item.fontName];
        if (!style || style.vertical || !Number.isFinite(style.ascent) ||
            !Number.isFinite(style.descent)) return content;
        const above = Math.max(1.5, style.ascent + 0.5) * h;
        const below = Math.max(1, -style.descent + 0.5) * h;
        if (m?.length !== 6 || !m.every(Number.isFinite) || m[1] || m[2] ||
            !(h > 0 && m[3] > 0 && h >= m[3]) ||
            !(m[5] + above < bounds[0] || m[5] - below > bounds[1])) return content;
      }
      removed.add(item);
    }
    if (!duplicates.some(pair => pair.filter(item => removed.has(item)).length === 1)) return content;
    return { ...content, items: content.items.filter(item => !removed.has(item)) };
  }

  async function visiblePdfCaptionContent(content, page, ops) {
    if (page?.rotate || !Array.isArray(content?.items)) return content;
    const labels = new Map();
    for (const item of content.items) {
      if (item.type) return content;
      const label = item.str?.trim();
      if (!/^Fig(?:ure)?\.?\s+\d{1,3}\.$/iu.test(label) &&
          !/^\d+ of \d+$/u.test(label)) continue;
      if (!labels.has(label)) labels.set(label, []);
      labels.get(label).push(item);
    }
    const duplicates = [...labels.values()].filter(pair =>
      pair.length === 2 && pair[0].fontName !== pair[1].fontName);
    if (!duplicates.length) return content;
    // With a continuation stub the repeated item may be the folio instead
    // of the figure label. Require the physical page number in that case.
    if (!duplicates.some(([item]) => /^Fig/iu.test(item.str.trim())) &&
        !(duplicates.some(([item]) => item.str.trim().startsWith(page.pageNumber + ' of ')) &&
          linesFromPdfTextContent(content).some(line => /^Figure \d+\. Cont\.$/iu.test(line.text)))) return content;
    try {
      return clippedCaptionForm(content, await page.getOperatorList(), ops, duplicates);
    } catch {
      return content;
    }
  }

  // A table above two stacked illustrations can make a page-wide column
  // sorter interleave the legends with table cells. Restore only an isolated
  // block of consecutive, complete two-column captions in source order.
  function orderPdfCaptionBlocks(source, ordered, page) {
    if (page?.rotate || !page?.view || source === ordered || !Array.isArray(source?.items)) return ordered;
    const label = /^Fig(?:ure)?\.?\s+\d{1,3}\s*\|/iu;
    const starts = source.items.filter(item => label.test(item.str));
    if (starts.length !== 2) return ordered;
    const lines = linesFromPdfTextContent(source);
    const indices = lines.flatMap((line,i) => label.test(line.text) ? [i] : []);
    if (indices.length !== 2) return ordered;
    const [a,b] = indices;
    const first = parseCaptionHeader(lines[a].text), second = parseCaptionHeader(lines[b].text);
    if (!first || second?.figureNumber !== first.figureNumber + 1) return ordered;
    const layout = { lines, view: page.view };
    const endOf = (start, identity) => {
      const flow = captionColumnFlow(layout, start, identity);
      if (!flow || !TERMINAL_CAPTION.test(lines[flow.captionRegionEnd-1].text) ||
          !flow.lines.slice(start,flow.captionRegionEnd).every((l,i) => l.captionSourceIndex === start+i)) return -1;
      return flow.captionRegionEnd;
    };
    const middle = endOf(a,first), end = endOf(b,second);
    if (middle < 0 || end < 0 || middle > b || lines.slice(middle,b).some(l => l.text)) return ordered;
    const gap = 3 * lines[a].height;
    const top = lines[a].y + gap, bottom = Math.min(...lines.slice(b,end).map(l => l.y)) - gap;
    if (Math.min(...lines.slice(a,middle).map(l => l.y)) < lines[b].y + gap) return ordered;
    const textItems = source.items.filter(i => typeof i.str === 'string' && !i.marginSpacer);
    const count = n => lines.slice(0,n).reduce((sum,l) => sum + l.itemCount,0);
    const block = textItems.slice(count(a),count(end));
    const start = ordered.items.indexOf(block[0]);
    if (start < 0 || block.every((item,i) => ordered.items[start+i] === item)) return ordered;
    const members = new Set(block);
    const rest = [];
    let depth = 0, insertion = -1;
    for (const item of ordered.items) {
      if (item.type) {
        if (item.type === 'endMarkedContent') depth--;
        else if (/^beginMarkedContent/u.test(item.type)) depth++;
        else return ordered;
        if (depth < 0) return ordered;
      }
      if (depth && (members.has(item) || item.str?.trim())) return ordered;
      if (members.has(item)) continue;
      if (item.str?.trim()) {
        const y = item.transform?.[5];
        if (y < bottom) {
          if (insertion < 0) insertion = rest.length;
        } else if (!(y > top) || insertion >= 0) return ordered;
      }
      rest.push(item);
    }
    if (depth || rest.length + block.length !== ordered.items.length) return ordered;
    const at = insertion < 0 ? rest.length : insertion;
    return { ...ordered, items: [...rest.slice(0,at), ...block, ...rest.slice(at)] };
  }

  function nativePdfPageLines(page) {
    if (typeof page?.text === 'string') {
      return page.text.replace(/\r\n?/g, '\n').split('\n')
        .map(text => ({ text: normalizedInlineText(text), y: null, itemCount: 0 }));
    }
    const text = page?.textContent;
    // The reading-order projection may split a full-width caption's first
    // line across columns. Caption flow already uses the physical coordinates.
    const lines = linesFromPdfTextContent(shared.pdfTextContentInSourceOrder?.(text) || text);
    const view = Array.isArray(page?.view) && page.view.length === 4 ? page.view
      : Number(page?.width) > 0 && Number(page?.height) > 0
        ? [0, 0, Number(page.width), Number(page.height)] : null;
    if (!view || !view.every(Number.isFinite) || typeof shared.classifyPdfPageFurnitureSegments !== 'function') {
      return lines;
    }
    // The classifier consumes screen coordinates. Raw item transforms belong
    // to the unrotated PDF view; preserve their baseline/orientation separately
    // for caption flow and convert only the furniture classification rectangle.
    return shared.classifyPdfPageFurnitureSegments(lines.map(line => ({ ...line,
      rect: line.pdfRect ? { left: line.pdfRect.left - view[0], right: line.pdfRect.right - view[0],
        top: view[3] - line.pdfRect.top, bottom: view[3] - line.pdfRect.bottom } : null
    })), { left: 0, top: 0, right: view[2] - view[0], bottom: view[3] - view[1] },
    { pageNumber: page.pageNumber });
  }

  function parseCaptionHeader(value) {
    const text = normalizedInlineText(value);
    const match = text.match(HEADER_PATTERN);
    if (!match) return null;
    const number = Number(match[3]);
    if (!Number.isInteger(number) || number < 1 || number > 999) return null;
    const prefix = match[1].toLowerCase();
    const explicitSupplemental = Boolean(match[2]) || prefix.startsWith('supplement');
    const extended = prefix.startsWith('extended');
    const figureSeries = extended ? 'extended-data'
      : explicitSupplemental ? 'supplemental' : 'main';
    const figureCode = extended ? `ED${number}` : `${explicitSupplemental ? 'S' : ''}${number}`;
    const body = normalizedInlineText(match[5]).replace(/^[|:]\s*/u, '');
    // Supplement/video references are not a second caption for the main Figure.
    if (/^(?:figure\s+supplements?|source\s+data|videos?|animations?)\b/iu.test(body)) return null;
    const hasDelimiter = normalizedInlineText(match[4]) !== '';
    if (body && BODY_REFERENCE_START.test(body)) return null;
    if (body && !hasDelimiter && (/^(?:and|or|see|also|above|below|in|from|of|for)\b/iu.test(body) ||
        /^displays\s/u.test(body))) {
      return null;
    }
    if (/\.{3,}\s*\d{1,4}\s*$/u.test(body) || /^\.{2,}/u.test(body)) return null;
    return {
      figureNumber: number,
      figureCode,
      figureSeries,
      isSupplemental: figureSeries !== 'main',
      figureId: extended ? `figure-ed${number}` : `figure-${figureCode.toLowerCase()}`,
      figureLabel: extended ? `Extended Data Figure ${number}` : `Figure ${figureCode}`,
      header: text,
      body,
      hasDelimiter
    };
  }

  // Some publishers use bold lowercase letters with no comma and switch to
  // inline references for paired images. Keep the complete author sentence
  // for each member of a pair. Never interpolate a letter or split its claim.
  function nativePdfLetteredSentences(text) {
    if (typeof text !== 'string' || text.length > MAX_CAPTION_CHARS) return null;
    const lineSections = [];
    let headings = 0;
    let first = -1;
    for (const sentence of text.matchAll(/\S[\s\S]*?(?:[.!?](?=\s|$)|$)/gu)) {
      const value = sentence[0];
      const label = /^([a-z])\s+(?=\p{Lu}|\p{Ll}\p{Lu}|\d+[A-Z]\b)/u.exec(value);
      if (label) {
        if (first < 0) first = sentence.index;
        headings++;
      }
      if (first < 0) continue;
      const labels = label ? [label[1]] : [];
      for (const match of value.matchAll(/\(\s*([a-z])\s*\)/gu)) labels.push(match[1]);
      if (labels.length) lineSections.push({ labels, text: value });
    }
    const run = lineSections.flatMap(s => s.labels).join('');
    if (headings < 2 || run.length < 3 || !'abcdefghijklmnopqrstuvwxyz'.startsWith(run)) return null;
    return { lineLegend: text.slice(0, first).trim(), lineSections };
  }

  // Only accept explicit, paired references in a caption. Retain the whole
  // sentence so the reader can see which modifier applies to which group.
  function nativePdfPairedReferences(text) {
    if (typeof text !== 'string' || text.length > MAX_CAPTION_CHARS) return [];
    const sections = [];
    for (const [value] of text.matchAll(/\S[\s\S]*?(?:[.!?](?=\s|$)|$)/gu)) {
      if (/\b(?:see|fig(?:ure)?s?\.?\s*\d|supplementary|extended data)\b/iu.test(value)) continue;
      const labels = new Set();
      for (const [, left, right] of value.matchAll(/\b[a-z-]+\s+\(\s*([A-Z])\s*\)\s+and\s+[a-z-]+\s+\(\s*([A-Z])\s*\)/gu)) {
        labels.add(left).add(right);
      }
      for (const [,clause] of value.matchAll(/\(([^()]{3,260})\)/gu)) {
        for (const pair of clause.matchAll(/\bin\s+([A-Z])\s+and\s+(?:[a-z-]+\s+){1,3}in\s+([A-Z])\b/gu)) {
          labels.add(pair[1]).add(pair[2]);
        }
        for (const match of clause.matchAll(/(?:^|;)\s*([A-Z])\s*:\s*(?=representative\b|quantification\b|n\s*=)/gu)) {
          labels.add(match[1]);
        }
      }
      if (labels.size >= 2) sections.push({labels:[...labels], text:value});
    }
    return sections;
  }

  // A noun at the end of a panel description may also introduce a
  // variable or a unit. Reconsider only literal, separated markers with
  // independent evidence from the rest of the same construction.
  function corroboratePanelMarkers(text, panels) {
    if (!/\b(?:samples?|observations?|size|height|weight|length|volume)\s+\(\s*[a-z]\s*\)/iu.test(text)) return;
    const marks = [...text.matchAll(/(?:^|\s)\(\s*([a-z])\s*\)/giu)];
    const consecutive = (left, right) => right[1].charCodeAt(0) === left[1].charCodeAt(0) + 1;
    const between = (left, right) =>
      text.slice(left.index + left[0].length, right?.index ?? text.length);
    // Require three or more consecutive clauses beginning at A. Each
    // printed label must agree with its own ordinal, even at a line wrap.
    if (panels.has('A') && /^[Aa]$/u.test(marks[0]?.[1])) {
      const run = [];
      for (const [i,mark] of marks.entries()) {
        if (i && !consecutive(marks[i-1],mark)) break;
        const n = i + 1;
        const suffix = n >= 11 && n <= 13 ? 'th' : ['th','st','nd','rd'][n % 10] || 'th';
        const clause = between(mark,marks[i+1]);
        if (!clause.replace(/^ [Tt]he /u,' ').startsWith(' ' + n + suffix + ' ')) break;
        run.push(clause);
      }
      if (run.length >= 3) {
        for (let i = 1; i < run.length; i++) {
          if (/^[^.!?()]{1,160}\b(?:samples?|observations?)$/iu.test(run[i-1])) {
            panels.add(marks[i][1].toUpperCase());
          }
        }
      }
    }

    // Parallel measurement names can carry postfix labels. Require a
    // coordinated series, an established panel next to each candidate,
    // and exact same-case ordering. Do not treat unit strings as labels.
    const known = new Set(panels);
    const units = { size:'NS', height:'MH', weight:'GN', length:'M', volume:'L' };
    for (let i = 0; i + 1 < marks.length; i++) {
      let end = i;
      while (end + 1 < marks.length && consecutive(marks[end],marks[end+1]) &&
          /^, [\p{L} -]{2,60}$/u.test(between(marks[end],marks[end+1]))) end++;
      const group = marks.slice(i,end+1);
      if (group.length === 1 && consecutive(marks[i],marks[i+1]) &&
          /^ and [\p{L} -]{2,48} (?:value|analysis)$/u.test(between(marks[i],marks[i+1])) &&
          /^ of /u.test(between(marks[i+1],marks[i+2]))) {
        group.push(marks[++end]);
      } else if (group.length < 3 || !between(group.at(-2),group.at(-1)).startsWith(', and ')) {
        i = end;
        continue;
      }
      i = end;
      const prefix = text.slice(0,group[0].index).replace(/^fig(?:ure)?\.?\s*\d+\s*/iu,'').slice(-140);
      if (/\b(?:see|variables?|equations?|formulas?|parameters?|supplementary|extended data)\b[^!?]{0,120}$/iu.test(prefix) ||
          /\bfig(?:ure)?s?\.?\s*\d+[^.!?]*$/iu.test(prefix)) continue;
      const labels = group.map(m => m[1].toUpperCase());
      const start = labels[0].charCodeAt(0);
      if (start !== 65 && (!known.has('A') || !known.has(String.fromCharCode(start-1)))) continue;
      for (const [j,mark] of group.entries()) {
        const name = text.slice(Math.max(0,mark.index-12),mark.index).match(/\b(size|height|weight|length|volume)$/iu)?.[1];
        if (!name || !(known.has(labels[j-1]) || known.has(labels[j+1]))) continue;
        if (!units[name.toLowerCase()].includes(labels[j])) panels.add(labels[j]);
      }
    }
  }

  function conservativePanelHints(caption) {
    const panels = new Set();
    const addRange = (first, last = first) => {
      const start = first.charCodeAt(0);
      const end = last.charCodeAt(0);
      if (start < 65 || end > 90 || end < start || end - start > 25) return;
      for (let code = start; code <= end; code += 1) panels.add(String.fromCharCode(code));
    };
    // Panel notation is not a prose word: (a-\nd) still denotes a range.
    // Parse the retained caption lines without word dehyphenation.
    const text = String(caption || '').normalize('NFKC').replace(/\s+/gu, ' ').trim()
      .slice(0, MAX_CAPTION_CHARS);
    for (const match of text.matchAll(/\bpanels?\s+([A-Z])(?:\s*[-\u2010-\u2015\u2212]\s*([A-Z]))?(?![\p{L}\p{N}]|\s*[-\u2010-\u2015\u2212]\s*\p{L})/giu)) {
      addRange(match[1].toUpperCase(), (match[2] || match[1]).toUpperCase());
    }
    // Bare A) and a, markers need a caption clause boundary and a following
    // description. Do not reinterpret unit suffixes (200 μ M), variables or
    // word fragments as labels. Lists/ranges enumerate only explicit syntax.
    const raw = String(caption || '').normalize('NFKC').slice(0, MAX_CAPTION_CHARS);
    for (const match of raw.matchAll(/(?:^|[.!?]\s+|\n\s*)([a-z](?:\s*[-\u2010-\u2015\u2212]\s*[a-z])?)\)\s+(?=\p{Lu}|\p{Ll}\p{Lu})/gu)) {
      const parts = match[1].toUpperCase().split(/\s*[-\u2010-\u2015\u2212]\s*/u);
      addRange(parts[0], parts[1] || parts[0]);
    }
    for (const match of raw.matchAll(/(?:^|[.!?]\s+|\n\s*)([A-Z](?:\s*[-\u2010-\u2015\u2212]\s*[A-Z])?)\)\s+(?=\p{Lu}|\p{Ll}\p{Lu})/gu)) {
      const parts = match[1].split(/\s*[-\u2010-\u2015\u2212]\s*/u);
      addRange(parts[0], parts[1] || parts[0]);
    }
    for (const match of raw.matchAll(/(?:^|[.!?]\s+|\n\s*)((?:[a-z],\s*)+)(?=\p{Lu})/gu)) {
      for (const label of match[1].match(/[a-z]/gu)) addRange(label.toUpperCase(), label.toUpperCase());
    }
    // Journal of Neuroscience legends introduce panels with "A, ... B, ..."
    // and "C-K, ...". Require multiple clause markers to exclude a lone initial.
    const uppercaseClauses = [...text.matchAll(/(?:^|[.!?]\s+)([A-Z](?:\s*[-\u2010-\u2015\u2212]\s*[A-Z]|\s+and\s+[A-Z])?),\s+(?=\p{Lu}|\p{Ll}\p{Lu})/gu)];
    if (uppercaseClauses.length >= 2 || /\(\s*A\s*\)/u.test(text)) {
      for (const match of uppercaseClauses) {
        if (match[1].includes('and')) {
          for (const label of match[1].split(/\s+and\s+/u)) addRange(label);
          continue;
        }
        const [first, last = first] = match[1].split(/\s*[-\u2010-\u2015\u2212]\s*/u);
        addRange(first, last);
      }
    }
    // PDF text loses the bold/italic style used to identify e.g. “a Map.
    // b Distribution.” and “A: Diagram. B: Data.”. Require an ordered run
    // of explicit markers from a sentence boundary, starting at A. A single
    // indefinite article, an embedded reference or a gap proves nothing.
    for (const pattern of [
      /(?:^|[.!?]\s+)([a-z])\s+(?=\p{Lu}|\p{Ll}\p{Lu}|\d+[A-Z]\b)/gu,
      /(?:^|[.!?]\s+)([A-Za-z])\s*:\s+(?=\p{Lu})/gu
    ]) {
      const clauses = [...text.matchAll(pattern)];
      const labels = clauses.map(match => match[1]);
      // Some legends describe several panels inline between e.g. a and f:
      // "(view, b) ... (view, c) ... (d) ... (e)". Accept only the exact
      // observed sequence bounded by explicit clauses; never fill a gap.
      if (labels.length >= 3 && labels[0] === 'a' && labels[1] > 'c') {
        const inline = text.slice(clauses[0].index, clauses[1].index);
        const observed = [...inline.matchAll(/\((?:[^()]{1,60},)?\s*([a-z])\s*\)/gu)];
        labels.splice(1,0,...observed.map(match => match[1]));
      }
      if (labels.length < 2 || !/^[Aa]$/.test(labels[0]) ||
          !labels.every((label, index) => label.charCodeAt(0) === labels[0].charCodeAt(0) + index)) continue;
      for (const label of labels) addRange(label.toUpperCase());
    }
    // A unit can follow a panel range inside its parentheses. Only trust
    // adjacent ranges that begin at a and are cross-referenced as a pair.
    const ranges = [...text.matchAll(/\(\s*([a-z])\s*[-\u2010-\u2015]\s*([a-z])\s*,\s*[^()]{1,36}\)/gu)];
    if (ranges.length === 2 && ranges[0][1] === 'a' &&
        ranges.every(match => match[1] < match[2]) &&
        ranges[1][1].charCodeAt(0) === ranges[0][2].charCodeAt(0)+1 &&
        new RegExp('\\(\\s*a\\s*,\\s*' + ranges[1][1] + '\\s*[;)]','u').test(text)) {
      for (const [,first,last] of ranges) addRange(first.toUpperCase(),last.toUpperCase());
    }
    // PDF legends commonly use lower-case (i), which is a panel, not a Roman
    // numeral. Accept letter lists/ranges but not units or word suffixes: (s).
    for (const match of text.matchAll(/\(\s*([a-z](?:\s*(?:,|and|&|[-\u2010-\u2015\u2212])\s*[a-z])*)\s*\)/giu)) {
      const before = text.slice(0, match.index);
      if (/[\p{L}\p{N}]$/u.test(before)) {
        // Some text layers omit the space after a statistical method.
        // Only accept a printed capital that directly follows an established
        // panel sequence and introduces its own capitalized description.
        if (/^[D-Z]$/u.test(match[1]) && /\bsignificance\b[^.!?()]{1,100}-test$/iu.test(before) &&
            /^ \p{Lu}\p{Ll}/u.test(text.slice(match.index+match[0].length)) &&
            [...panels].sort().join('') === 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.slice(0,match[1].charCodeAt(0)-65)) {
          panels.add(match[1]);
        }
        continue;
      }
      if (/\b(?:number|size|dimension|samples?|sequences?|residues?|proteins?|observations?)\s*$/iu.test(before)) continue;
      if (/\b(?:fig(?:ure)?s?\.?|图)\s*(?:s\s*)?\d+[a-z]?\s*$/iu.test(before) && !/^\s*\([A-Z]\)\s+\p{Lu}/u.test(String(caption).slice(match.index))) continue;
      const value = match[1].toUpperCase();
      // Lower-case (i) is also used to enumerate sites within a panel.
      // Suppress only the inline first item of an actual (i), (ii) list.
      // Standalone headings, ranges and explicit references still establish I.
      if (match[1] === 'i' && /[\p{L}\p{N}:]\s*$/u.test(before) &&
          /^[^.!?()]{1,180}\(\s*ii\s*\)/u.test(text.slice(match.index+match[0].length))) continue;
      if (/^[A-Z]$/u.test(value) && /\b(?:brain|tumou?r|tissue|lesion|cortex)\s*$/iu.test(before) &&
          /^\s+(?:regions?|areas?|samples?)\b/iu.test(text.slice(match.index+match[0].length))) continue;
      // Parenthesized Roman oxidation states may be separated from their
      // element by PDF text runs ("copper (I)", "Cu (I)").
      if (/^[IVX]$/u.test(value) &&
          /\b(?:copper|silver|gold|iron|chromium|manganese|cobalt|nickel|vanadium|platinum|palladium|rhodium|iridium|cu|ag|au|fe|cr|mn|co|ni|pt|pd|rh|ir)\s*$/iu.test(before)) continue;
      if (/^[A-Z]$/u.test(value) && /(?:voltage|current|distance|length|height|width|diameter|power|temperature|time|duration|latency|mass|weight|volume|frequency|pressure|energy|charge|resistance|concentration|seconds?)\s*$/iu.test(before)) continue;
      // A bare time unit is not a panel label. A true S in an A-S series is
      // still admitted by an explicit range or "Panel S" above.
      if (value === 'S' && /(?:time|duration|latency|seconds?|\d)\s*$/iu.test(before)) continue;
      for (const part of value.split(/\s*(?:,|AND|&)\s*/u)) {
        const range = part.match(/^([A-Z])(?:\s*[-\u2010-\u2015\u2212]\s*([A-Z]))?$/u);
        if (range) addRange(range[1], range[2] || range[1]);
      }
    }
    // A single formal (A) often introduces a series of inline definitions
    // such as "(C: images; D: quantification)" and "(E: n = 4)". Require
    // corroborating definitions and retain only letters present in the text.
    if (panels.has('A') && /\(\s*A\s*\)/u.test(text)) {
      const definitions = new Set([...text.matchAll(/(?:\(|;)\s*([A-Z])\s*:\s*(?=\p{L})/gu)]
        .map(match => match[1]));
      if (definitions.size >= 2 && /(?:\(|;)\s*[A-Z]\s*:\s*(?:representative|quantification|images?)\b/iu.test(text)) {
        for (const label of definitions) panels.add(label);
        for (const match of text.matchAll(/\b(?:[Rr]epresentative images?|[Qq]uantification)\s+in\s+([A-Z])(?=\s*[,.;)]|\s+and\b)/gu)) {
          panels.add(match[1]);
        }
      }
    }
    const sentences = nativePdfLetteredSentences(text);
    for (const s of sentences?.lineSections || []) for (const letter of s.labels) addRange(letter.toUpperCase());
    if (panels.has('A') && panels.has('B')) {
      const combined = new Set(panels);
      for (const s of nativePdfPairedReferences(text)) for (const letter of s.labels) combined.add(letter);
      if ('ABCDEFGHIJKLMNOPQRSTUVWXYZ'.startsWith([...combined].sort().join(''))) {
        for (const letter of combined) panels.add(letter);
      }
    }
    corroboratePanelMarkers(text, panels);
    return [...panels].sort();
  }

  function captionPanelHints(rawCaption) {
    const repairs = [];
    // Some PDF font maps expose a printed range dash as U+0001. Only admit
    // a bracketed ascending letter range when an explicit following label
    // supports the sequence. Keep this inference out of canonical source text.
    const repaired = rawCaption.replace(/\(([a-z])\s*\u0001\s*([a-z])\)/giu,
      (rawText, first, last, offset) => {
        const before = rawCaption.slice(0, offset).trimEnd();
        const after = rawCaption.slice(offset + rawText.length).trimStart();
        // Recover only a clause-opening caption label followed by a normal
        // capitalized description. A newline alone can be a wrapped formula;
        // inline variables and references to another figure are not labels.
        if (before && !/[.!?]$/u.test(before) || !/^\p{Lu}/u.test(after) ||
            /\b(?:fig(?:ure)?|eq(?:uation)?|formula|variable)s?\.?\s*(?:\d+[a-z]?\s*)?$/iu.test(before)) return rawText;
        const from = first.toUpperCase().charCodeAt(0);
        const to = last.toUpperCase().charCodeAt(0);
        const next = String.fromCharCode(to + 1);
        if (from >= to || to >= 90 ||
            !conservativePanelHints(rawCaption.slice(offset + rawText.length)).includes(next)) return rawText;
        const replacement = `(${first}–${last})`;
        repairs.push({ rawText, replacement, rawStart: offset, rawEnd: offset + rawText.length,
          reason: 'pdf-control-glyph-in-supported-panel-range' });
        return replacement;
      });
    return { panelHints: conservativePanelHints(repaired), panelHintRepairs: repairs,
      unresolvedControlGlyphs: /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(repaired) };
  }

  function parseCaptionContinuation(value) {
    const match = normalizedInlineText(value).match(
      /^(.+?)\s*[.:]?\s*\(?continued(\s+on\s+(?:the\s+)?next\s+page)?\)?\s*\.?$/iu
    );
    const identity = match ? parseCaptionHeader(`${match[1].replace(/[.:]\s*$/u, '')}.`) : null;
    return identity ? { ...identity, direction: match[2] ? 'outgoing' : 'incoming' } : null;
  }

  function recoverSupplementalPlateCaptions(manifest, structure) {
    if (!manifest?.documentFingerprint || manifest.documentFingerprint !== structure?.documentHash ||
        !Array.isArray(manifest.figures) || !Array.isArray(structure.paragraphs)) return manifest;
    // Some supplementary PDFs have one plate legend as the only selectable text
    // on a page. The image extractor can return just its bold title.
    const pages = new Map();
    for (const paragraph of structure.paragraphs) {
      const page = positivePageNumber(paragraph.pageNumber);
      if (!page) continue;
      pages.set(page, !pages.has(page) && paragraph.kind === 'pdf-page-text'
        ? normalizedInlineText(paragraph.text) : '');
    }
    const textKey = value => value.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
    const nextHeading = /(?:^|[.!?]\s+)(?:(?:supplement(?:ary|al)\s+)?(?:fig(?:ure)?\.?|table)\s*S?\s*\d+\s*[.:|]|(?:supplement(?:ary|al)\s+)?(?:methods?|references?|materials and methods)\s*[:.](?:\s|$))/iu;
    const figures = manifest.figures.map(figure => {
      if (figure.kind !== 'supplemental') return figure;
      const key = String(figure.figureNumber || '').toUpperCase();
      const original = normalizedInlineText(figure.caption);
      const titleKey = textKey(parseCaptionHeader(original)?.body || original);
      if (titleKey.length < 12) return figure;
      const matches = [];
      // Caption and artwork can occupy adjacent pages. Match both printed
      // Figure number and the already verified title before borrowing any text.
      for (let page = Math.max(1, figure.pageIndex); page <= figure.pageIndex + 2; page++) {
        const text = pages.get(page);
        const header = text && parseCaptionHeader(text);
        if (header?.figureSeries === 'supplemental' && header.figureCode === key &&
            textKey(header.body).startsWith(titleKey) && !nextHeading.test(header.body)) {
          matches.push({ page, text });
        }
      }
      if (matches.length !== 1) return figure;
      const { page, text } = matches[0];
      let caption = text;
      const captionPageNumbers = [page];
      for (let number = page + 1; caption.length < MAX_CAPTION_CHARS; number++) {
        const next = pages.get(number);
        if (!next || parseCaptionHeader(next) || nextHeading.test(next) || isCaptionBoundary(next)) break;
        const previousPanels = conservativePanelHints(caption);
        if (!previousPanels.length) break;
        const openingPanel = next.match(/^\(\s*([a-z])\s*\)\s+\p{L}/iu)?.[1]?.toUpperCase();
        const advancesPanel = openingPanel?.charCodeAt(0) === previousPanels.at(-1).charCodeAt(0) + 1;
        const completesSentence = !TERMINAL_CAPTION.test(caption) && /^[\p{Ll}\d]/u.test(next);
        if ((!advancesPanel && !completesSentence) || caption.length + next.length + 1 > MAX_CAPTION_CHARS) break;
        caption += ' ' + next;
        captionPageNumbers.push(number);
      }
      if (textKey(parseCaptionHeader(caption)?.body || '').length <= titleKey.length ||
          caption.length > MAX_CAPTION_CHARS) return figure;
      return { ...figure, caption, captionPageNumbers };
    });
    return figures.some((figure, index) => figure !== manifest.figures[index]) ? { ...manifest, figures } : manifest;
  }

  function isCaptionBoundary(line) {
    const text = normalizedInlineText(line);
    return Boolean(
      CAPTION_BOUNDARY_PATTERN.test(text) ||
      /^(?:the online version\b|figure\s+supplement\b|source\s+data\b|https?:\/\/|research article\b)/iu.test(text) ||
      /\bDOI:\s*https?:\/\//iu.test(text) ||
      /^fig(?:ure)?\.?\s*\d+\s*[\u2010-\u2015-]\s*(?:figure supplements?|videos?|source data)\b/iu.test(text) ||
      /^table\s+(?:S\s*)?\d{1,3}\b/iu.test(text) ||
      /^\d{1,4}\s*$/u.test(text)
    );
  }

  function isAnonymousOutgoingLegend(value) {
    return /^\(?(?:legend|caption)\s+continued\s+on\s+(?:the\s+)?next\s+page\)?\.?$/iu
      .test(normalizedInlineText(value));
  }

  function compatibleCaptionLine(line, previous, anchor) {
    return line?.y != null && previous?.height > 0 &&
      line.orientation === previous.orientation &&
      line.height <= previous.height * 1.08 && line.height >= previous.height * 0.85 &&
      Math.abs((line.xMin || 0) - (anchor.xMin || 0)) <= 28;
  }

  function wrappedTableReference(line, previous) {
    return /\bsee\s+supplementary$/iu.test(previous?.text || '') &&
      /^table\s+S?\d{1,3}\s+for\s+\p{L}/iu.test(line?.text || '') &&
      compatibleCaptionLine(line, previous, previous) &&
      previous.y > line.y && previous.y - line.y <= 2 * previous.height;
  }

  function isScientificSuperscript(line, previous) {
    return /^\d{1,4}$/u.test(line?.text || '') && previous?.y != null &&
      line.y > previous.y && line.y - previous.y <= previous.height * 0.8 &&
      line.height < previous.height * 0.85 && line.orientation === previous.orientation &&
      Math.abs(line.xMin - previous.xMax) <= previous.height * 2;
  }

  function captionQuality(identity, caption, reasons, boundedTitle) {
    const body = normalizedCaption(caption).replace(
      new RegExp('^' + identity.figureLabel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\s*[.:|\\-]?\\s*', 'iu'),
      ''
    );
    const words = body.match(/[\p{L}\p{N}]+/gu) || [];
    if (body.length < 18 || words.length < 3) reasons.add('short-caption');
    if (!boundedTitle && !TERMINAL_CAPTION.test(body)) reasons.add('open-caption-boundary');
    return body;
  }

  // A short standalone title can have no period. Only admit it when
  // separated from a distinct following section and well short of the
  // end of its writing line. Do not infer completion of descriptions.
  function isolatedFigureTitle(page, anchor, last, pieces) {
    if (!page.view || !last || pieces.length>3 || anchor.orientation!==0 ||
        last.xMax > page.view[0]+.72*(page.view[2]-page.view[0]) ||
        anchor.y-last.y>2*anchor.height) return false;
    const body = pieces.join(' ').replace(/^fig(?:ure)?\.?\s+\d+\.\s+/iu,'');
    return body.length>=18 && body.length<=210 && !/[.!?]|\([A-Za-z]\)|\b(?:the|and|to|of|in|a|an|with|for|by|from|or|on|at|as|is|was|were)$/iu.test(body) &&
      /[\p{L}\d)]$/u.test(body);
  }

  // A folio can be joined to the author or journal in one PDF.js item.
  // Keep these rows out of unmarked continuation only when the number,
  // physical margin and publication imprint agree with the current page.
  function captionMargin(page, line) {
    if (!page.view || !line?.text || line.orientation !== 0 || !(line.height > 0)) return '';
    const [left, bottom, right, top] = page.view;
    if (line.xMax - line.xMin < (right - left) * .65 || line.height > 12 ||
        line.y < bottom || line.y > top) return '';
    const fraction = (line.y - bottom) / (top - bottom);
    if (fraction >= .92) {
      const match = line.text.match(/^Page\s+(\d+)\s+of\s+(\d+)\s*(\p{Lu}.{5,130}\((?:19|20)\d{2}\)\s*\d+:\d+)$/u);
      return match && Number(match[1]) === page.pageNumber && Number(match[2]) >= page.pageNumber
        ? 'header:' + match[2] + ':' + match[3] : '';
    }
    if (fraction > .065) return '';
    const centered = line.text.match(/^([\p{L} .&-]{5,120})\s+(\d{1,5})\s+([\w.-]+\.(?:org|com|net))$/iu);
    if (centered && Number(centered[2]) === page.pageNumber) {
      return 'footer:' + centered[1] + ' ' + centered[3];
    }
    const folio = line.text.match(/^(.{5,160}?(?:\.(?:org|com|net)|\|\s*\((?:19|20)\d{2}\)\s*\d+:\d+\s+|https:\/\/doi\.org\/\S+\s+Page\s+))(\d+)$/iu);
    return folio && Number(folio[2]) === page.pageNumber ? 'footer:' + folio[1] : '';
  }

  // Never treat a line break alone as punctuation. This check is called
  // only after a separate layout witness (new body, chart or page imprint).
  function endsWithinCaption(page, anchor, last, pieces) {
    if (!page.view || anchor.orientation !== 0 || last.orientation !== 0 ||
        !(anchor.height > 0) || last.height > anchor.height * 1.08 ||
        !/[\p{L}\d)]$/u.test(last.text) ||
        /\b(?:the|and|to|of|in|a|an|with|for|by|from|or|on|at|as|is|was|were|are|but|which|between|where|using|including)$/iu.test(last.text)) return false;
    const text = pieces.join(' ').replace(/^fig(?:ure)?\.?\s+\d+\.?\s+/iu, '');
    if (text.length < 18 || (text.match(/\(/gu) || []).length !== (text.match(/\)/gu) || []).length) return false;
    const width = page.view[2] - page.view[0];
    const right = Math.min(page.view[2] - .07 * width, Math.max(anchor.xMax, last.xMin + .32 * width));
    const shortLast = right - last.xMax > 5 * anchor.height;
    if (/(?:\b(?:fig(?:ure)?|table|panel)\s+\w+|\b(?:results?|details?)\s+(?:are|were)\s+shown)$/iu.test(text)) return false;
    if (/\b(?:continued|continues|next page)\s*\)?$/iu.test(text)) return false;
    const title = text.length <= 210 && !/[!?.]/u.test(text.replace(/\bvs\./giu, 'vs'));
    if (title && pieces.length <= 3) {
      const labels = [...text.matchAll(/\(([A-Za-z])\)/gu)].map(m => m[1].toUpperCase());
      if (labels.length && !(labels.length >= 3 && /\band \([a-z]\)/iu.test(text) &&
          labels.every((label, index) => label.charCodeAt(0) === 65 + index))) return false;
      const centered = pieces.length === 1 &&
        Math.abs(last.xMin + last.xMax - page.view[0] - page.view[2]) < anchor.height &&
        last.xMax - last.xMin < .7 * width;
      return centered || last.xMax < page.view[0] + .72 * width;
    }
    // A long legend needs a visibly short last line and a self-contained
    // ending, e.g. a final statistical key or a scale bar.
    return shortLast && (/(?:\b[A-Z]{2,}: [\w -]+;\s*){2,}[A-Z]{2,}: [\w -]+$/u.test(text) ||
      /\*+\s*p\s*[<=>]\s*0\.\d+(?:,\s*ns,\s*not significant)?$/iu.test(text) ||
      /\bscale bar\s+(?:represents\s+)?\d+\s*[μmn]m$/iu.test(text) ||
      (pieces.length >= 3 && /[.]\s+\p{Lu}/u.test(text) && /[\p{Ll})]$/u.test(text)));
  }

  function detachedChart(page, index, previous, anchor) {
    const line = page.lines[index], em = previous.height;
    if (!page.view || !(em > 0) || previous.orientation !== 0 ||
        previous.y - line.y < 2.2 * em || line.xMin - anchor.xMin < 6 * em) return false;
    const labels = page.lines.slice(index, index + 6).filter(row => row.text);
    return labels.length >= 3 && labels.slice(0, 3).every((row, i) =>
      row.orientation === 0 && Math.abs(row.xMax - line.xMax) < .25 * em &&
      row.xMin > anchor.xMin + 3 * em && (!i || (labels[i-1].y > row.y &&
        labels[i-1].y - row.y < 2 * em)));
  }

  function wrappedCaptionCitation(line, previous) {
    if (!(previous?.height>0 && line.y<previous.y && previous.y-line.y<2*previous.height &&
          compatibleCaptionLine(line, previous, previous))) return false;
    return /\bas a$/iu.test(previous.text) && /^source data fi\s*le\./iu.test(line.text) ||
      /\bCreated in BioRender\. .{1,90}\b(?:19|20)\d{2}\.$/iu.test(previous.text) &&
        /^https:\/\/(?:www\.)?biorender\.com\/[a-z\d]+\. \*{1,5}\s*p\s*[<=>]\s*0\.\d+\.$/iu.test(line.text) &&
        Math.abs(previous.xMin-line.xMin) < previous.height &&
        Math.abs(previous.height-line.height) < .05*previous.height ||
      /\bBioRender\b.*\(\d{4}\)$/iu.test(previous.text) && /^https:\/\/(?:www\.)?biorender\.com\//iu.test(line.text);
  }

  function captionColumnFlow(page, lineIndex, identity) {
    const anchor = page.lines[lineIndex];
    const width = page.view ? page.view[2] - page.view[0] : 0;
    if (!(width > 0) || anchor.orientation !== 0 || !(anchor.height > 0) ||
        anchor.xMin > width * 0.4 || anchor.xMax > width * 0.55) return null;
    const topCandidates = page.lines.map((line, index) => ({ line, index })).filter(({line,index}) =>
      index > lineIndex && line.text && !line.furniture &&
      line.orientation === anchor.orientation && line.xMin >= width * 0.48 &&
      line.xMin > anchor.xMax + anchor.height &&
      Math.abs(line.y - anchor.y) <= anchor.height * 0.6 &&
      line.height >= anchor.height * 0.85 && line.height <= anchor.height * 1.08);
    // Superscript/subscript runs can divide one baseline into adjacent
    // fragments. Two separated or overlapping lanes remain ambiguous.
    if (!topCandidates.length || topCandidates.slice(1).some(({line,index},i) => {
      const previous = topCandidates[i];
      return index!==previous.index+1 || Math.abs(line.y-previous.line.y)>.2*anchor.height ||
        Math.abs(line.xMin-previous.line.xMax)>.5*anchor.height;
    })) return null;
    const right = topCandidates[0];
    // Preserve explicit Figure ownership even if source order is unusual.
    if (page.lines.slice(lineIndex + 1, right.index + 1).some(line => {
      const header = parseCaptionHeader(line.text);
      return header && header.figureId !== identity.figureId;
    })) return null;
    const collect = (start, xMin, xMax) => {
      const members = [];
      let previous = null;
      for (let index = start; index < page.lines.length; index += 1) {
        const line = page.lines[index];
        if (!line.text || line.furniture) continue;
        // A new Figure owns everything below its title, even when the title
        // spans both columns and would otherwise be skipped by the lane filter.
        if (index !== lineIndex && parseCaptionHeader(line.text)) break;
        if (line.orientation !== anchor.orientation || line.xMin < xMin - 12 ||
            line.xMax > xMax || line.y > anchor.y + anchor.height * 0.6) continue;
        if (isCaptionBoundary(line.text) && !wrappedTableReference(line, previous) && !wrappedCaptionCitation(line, previous) ||
            line.height < anchor.height * 0.85 ||
            line.height > anchor.height * 1.08 || previous &&
            (previous.y - line.y > anchor.height * 2.2 || line.y - previous.y > anchor.height * 0.8)) break;
        members.push(index);
        previous = line;
        if (members.length >= MAX_LINES_PER_CAPTION || isAnonymousOutgoingLegend(line.text) ||
            parseCaptionContinuation(line.text)) break;
      }
      return members;
    };
    const left = collect(lineIndex, anchor.xMin, right.line.xMin - anchor.height);
    const rightLines = collect(right.index, right.line.xMin, width);
    if (left.length < 2 || rightLines.length < 2) return null;
    const leftText = left.map(index => page.lines[index].text).join('\n');
    const rightText = rightLines.map(index => page.lines[index].text).join('\n');
    const leftLabels = captionPanelHints(leftText).panelHints;
    const rightLabels = captionPanelHints(rightText).panelHints;
    const openContinuation = !TERMINAL_CAPTION.test(leftText) &&
      /^[\p{Ll}(]/u.test(right.line.text);
    // A compound label broken at a column boundary can resume in capitals.
    // Require the very same hyphenated term elsewhere in the legend.
    const prefix = leftText.match(/([\p{L}\d]{2,30}-)$/u)?.[1];
    const suffix = rightText.match(/^([\p{Lu}][\p{L}\d]{1,30})/u)?.[1];
    const repeatedTerm = prefix && suffix && TERMINAL_CAPTION.test(rightText) &&
      (leftText.includes(prefix + suffix) || rightText.includes(prefix + suffix));
    const coordinated = /\band$/iu.test(leftText) && /^\p{Lu}[\p{Lu}\d]+/u.test(rightText) &&
      TERMINAL_CAPTION.test(rightText) && leftLabels.length>=2;
    const quantity = /\d\s*(?:[μµmunp]?g|[munp]?M)$/u.test(leftText) &&
      /^[A-Z][\w-]+\s+compared\b/u.test(rightText) && TERMINAL_CAPTION.test(rightText);
    if (!(openContinuation || repeatedTerm || coordinated || quantity ||
        leftLabels.length && rightLabels.some(label => !leftLabels.includes(label)))) return null;
    const leftBottom = page.lines[left.at(-1)].y, rightBottom = page.lines[rightLines.at(-1)].y;
    const overlap = anchor.y - Math.max(leftBottom, rightBottom);
    if (overlap < anchor.height || Math.min(leftBottom,rightBottom) < 0) return null;
    const selected = [...left.slice(1), ...rightLines];
    const chosen = new Set(selected);
    const indexed = page.lines.map((line,index) => ({ ...line, captionSourceIndex: index }));
    return { ...page, lines: [...indexed.slice(0,lineIndex + 1),
      ...selected.map(index => indexed[index]),
      ...indexed.slice(lineIndex + 1).filter(line => !chosen.has(line.captionSourceIndex))],
      captionRegionEnd: lineIndex + 1 + selected.length };
  }

  // Some print layouts mark a continuation with a left arrow above a rule
  // at the foot of the next column. Object order can put it after all body
  // text. Use both the outgoing and incoming geometry to establish ownership.
  function arrowCaptionRegion(page, next, anchor, last, rawCaption) {
    const height = page.view?.[3] - page.view?.[1];
    const width = page.view?.[2] - page.view?.[0];
    if (!next || next.pageNumber !== page.pageNumber + 1 || !(width > 0 && height > 0) ||
        Math.abs(next.view?.[2] - next.view?.[0] - width) > 2 ||
        anchor.orientation !== 0 || last.orientation !== 0 || last.y > height * 0.14 ||
        anchor.xMax - anchor.xMin < width * 0.63 || !anchor.height ||
        !captionPanelHints(rawCaption).panelHints.length ||
        page.lines.some(line => line !== anchor && line.y < anchor.y && parseCaptionHeader(line.text))) return [];
    const arrows = next.lines.flatMap((line, index) => line.text === '←' && line.orientation === 0 &&
      Math.abs(line.xMin - anchor.xMin) <= 4 && line.y < height * 0.36 ? [index] : []);
    if (arrows.length !== 1) return [];
    let prev = next.lines[arrows[0]];
    const band = [];
    const margin = anchor.xMin;
    for (let i = arrows[0] + 1; i < next.lines.length; i++) {
      const line = next.lines[i];
      if (!line.text || line.furniture) continue;
      const sameBaseline = Math.abs(prev.y - line.y) <= 1 && Math.abs(prev.xMax - line.xMin) <= 3;
      if (line.orientation !== 0 || prev.y - line.y > anchor.height * 2.25 || line.y > prev.y + 1 ||
          line.height < anchor.height * 0.84 || line.height > anchor.height * 1.10 ||
          (!sameBaseline && Math.abs(line.xMin - margin) > 4) || line.xMax > width * 0.54 ||
          isCaptionBoundary(line.text) || parseCaptionHeader(line.text) || parseCaptionContinuation(line.text)) break;
      band.push(i);
      prev = line;
      if (band.length > MAX_LINES_PER_CAPTION) return [];
    }
    const incoming = band.map(i => next.lines[i].text).join('\n');
    return band.length >= 2 && TERMINAL_CAPTION.test(incoming) &&
      /\(\s*[A-Z]\s*\)|(?:^|[.!?]\s+)[A-Z],\s+/u.test(incoming) ? band : [];
  }

  function plosFooterDoi(page, line) {
    if (!page.view || line.y == null || line.y > page.view[1] + (page.view[3] - page.view[1]) * 0.13) return '';
    return /^PLOS\s+.+?https?:\/\/doi\.org\/(10\.1371\/journal\.[a-z]+\.\d+)\s.+?\d+\s*\/\s*\d+\s*$/iu
      .exec(line.text)?.[1]?.toLowerCase() || '';
  }

  // PeerJ's download control occurs either on the last caption baseline
  // or just below it. Keep source items intact. Mark the local caption
  // view only when the icon, article folio and figure DOI all agree.
  function markFigureDownload(page) {
    if (!page.view || !page.lines.some(l => l.text.endsWith('Full-size'))) return;
    const footers = page.lines.filter(l => l.y < page.view[1] + .1*(page.view[3]-page.view[1]) &&
      /PeerJ, DOI 10\.7717\/peerj\.\d+ \d+\/\d+$/u.test(l.text));
    if (footers.length !== 1) return;
    const [,doi,folio] = footers[0].text.match(/DOI (10\.7717\/peerj\.\d+) (\d+)\/\d+$/u);
    if (Number(folio) !== page.pageNumber) return;
    let owner;
    page.lines.forEach((line,index) => {
      const header = parseCaptionContinuation(line.text) || parseCaptionHeader(line.text);
      if (header) owner = header;
      if (owner?.figureSeries !== 'main' || !/(?:^|\s)Full-size$/u.test(line.text)) return;
      const icon = page.lines[index+1], link = page.lines[index+2];
      if (!link || !/^\p{Co}$/u.test(icon.text) || icon.orientation !== 180 ||
          line.orientation !== 0 || link.orientation !== 0 || Math.abs(line.y-link.y) > .1 ||
          Math.abs(icon.y+line.y) > .1 || !(line.xMax < link.xMin) ||
          link.text.replace(/\s/gu,'') !== 'DOI:' + doi + '/fig-' + owner.figureNumber) return;
      const standalone = line.text === 'Full-size';
      const last = standalone ? page.lines[index-1] : line;
      if (!last || !(last.height > 0) || standalone &&
          !(last.y > line.y && last.y-line.y < 1.6*last.height)) return;
      const text = last.text.replace(/\s+Full-size$/u,'');
      if (!TERMINAL_CAPTION.test(text)) return;
      last.text = text;
      last.downloadFor = owner.figureId;
    });
  }

  function plosFigureLink(page, identity) {
    if (identity.figureSeries !== 'main') return null;
    const dois = page.lines.map(line => plosFooterDoi(page, line)).filter(Boolean);
    if (dois.length !== 1) return null;
    const url = 'https://doi.org/' + dois[0] + '.g' + String(identity.figureNumber).padStart(3, '0');
    const matches = page.lines.filter(line => line.text.toLowerCase() === url);
    return matches.length === 1 ? matches[0] : null;
  }

  // The figure-specific DOI can close an unpunctuated legend. Never use
  // the article link alone, or a DOI under an unfinished full-width row.
  function printedLegendEnd(page, identity, anchor, last, next, pieces) {
    const em = anchor.height;
    if (!(em > 0 && pieces.length >= 2 && anchor.orientation === 0 && last.orientation === 0 &&
        next.orientation === 0 && Math.abs(last.xMin-anchor.xMin) < em &&
        Math.abs(next.xMin-anchor.xMin) < em && Math.abs(last.height-em) < .1*em &&
        anchor.xMax-last.xMax > 5*em)) return false;
    const text = pieces.join(' ');
    if (/^https:\/\/doi\.org\//iu.test(next.text) && last.y-next.y > em && last.y-next.y < 2.5*em &&
        !TERMINAL_CAPTION.test(last.text) && /\.\s+\p{Lu}/u.test(identity.body) &&
        (text.match(/\(/gu) || []).length === (text.match(/\)/gu) || []).length &&
        (text.match(/\[/gu) || []).length === (text.match(/\]/gu) || []).length &&
        !/\b(?:the|and|to|of|in|a|an|with|for|by|from|or|on|at|as|is|was|were|are|but|which|between|where|using|including|continued)$/iu.test(last.text) &&
        /(?:\p{Ll}{4,}|\[\d+\])$/u.test(last.text)) return plosFigureLink(page, identity) === next;

    // A glossary expansion repeated verbatim in the title can finish on
    // its own short row before a detached, consecutively numbered figure.
    if (last.y-next.y < 8*em || !/^\p{Ll}+$/u.test(last.text)) return false;
    const following = parseCaptionHeader(next.text);
    if (following?.figureSeries !== identity.figureSeries ||
        following.figureNumber !== identity.figureNumber + 1) return false;
    const gloss = text.match(/^(.+?)\. Abbreviations: ([A-Z]{2,6}) (\p{Ll}+): ([\p{Ll} ]+)$/u);
    if (!gloss || gloss[3] !== last.text || !gloss[1].includes(gloss[4])) return false;
    const words = gloss[4].split(' ');
    return words.pop() === gloss[3] && words.map(word => word[0]).join('').toUpperCase() === gloss[2];
  }

  // The next page can use a wider column. Take the whole strip above
  // its unique figure DOI, including a wrapped citation within a subpanel.
  function widerPlosLegend(page, next, anchor, last, identity, text) {
    if (!next?.view || next.pageNumber !== page.pageNumber+1 || !page.view ||
        !(last.y < page.view[3]*.16 && last.height > 0)) return [];
    const link = plosFigureLink(next, identity);
    if (!link || plosFigureLink(page, identity) || !page.lines.some(l => {
      const doi = plosFooterDoi(page,l);
      return doi && link.text.toLowerCase().startsWith('https://doi.org/' + doi + '.g');
    })) return [];
    const rows = next.lines.flatMap((l,i) => l.text && !l.furniture && l.y > link.y ? [i] : []);
    if (/^PLOS\s/iu.test(next.lines[rows[0]]?.text)) rows.shift();
    const first = next.lines[rows[0]], end = next.lines[rows.at(-1)], em = last.height;
    if (rows.length < 3 || rows.length > MAX_LINES_PER_CAPTION ||
        first.y < next.view[3]*.82 || anchor.xMin-first.xMin < 4*em ||
        Math.abs(first.xMax-anchor.xMax) > 2*em || Math.abs(first.xMin-link.xMin) > em ||
        !/^\p{Ll}/u.test(first.text) || !TERMINAL_CAPTION.test(end.text) ||
        !(end.y-link.y > em && end.y-link.y < 2.5*em)) return [];
    const panel = [...text.matchAll(/\b([A-Y]):\s/gu)].at(-1)?.[1];
    if (!panel || !first.text.includes(String.fromCharCode(panel.charCodeAt(0)+1) + ':')) return [];
    for (const [k,i] of rows.entries()) {
      const line = next.lines[i], prior = next.lines[rows[k-1]];
      if (i >= next.lines.indexOf(link) || line.orientation !== 0 ||
          Math.abs(line.xMin-first.xMin) > .25*em || Math.abs(line.height-em) > .05*em ||
          prior && !(prior.y-line.y > em && prior.y-line.y < 1.6*em) ||
          isCaptionBoundary(line.text) || parseCaptionHeader(line.text) &&
            !(/\band$/u.test(prior?.text) && /^Fig \d+\. [ivx]+:\s/u.test(line.text) &&
              bodyReference(next.lines,i))) return [];
    }
    return rows;
  }

  function sameCaptionBaseline(left, right) {
    // Superscript runs can split a line into several touching PDF items.
    return left?.orientation === 0 && right?.orientation === 0 && left.height > 0 &&
      Math.abs(left.y - right.y) < 0.5 && Math.abs(left.height - right.height) < 0.5 &&
      Math.abs(left.xMax - right.xMin) < 1;
  }

  function plosCaptionContinuationStart(previousPage, next, previousLine, anchor, identity, priorLabels = null) {
    if (identity.isSupplemental || !next.view || !previousPage.view || previousLine.y == null ||
        previousLine.y > (previousPage.view[3] - previousPage.view[1]) * 0.25) return -1;
    const articleDois = new Set(previousPage.lines.map(line => plosFooterDoi(previousPage, line)).filter(Boolean));
    if (articleDois.size !== 1) return -1;
    const figureDoi = [...articleDois][0] + '.g' + String(identity.figureNumber).padStart(3, '0');
    const ends = next.lines.map((line, index) => line.text.trim().toLowerCase() === 'https://doi.org/' + figureDoi ? index : -1)
      .filter(index => index >= 0);
    if (ends.length !== 1) return -1;
    let start = -1, below = next.lines[ends[0]];
    for (let i = ends[0] - 1; i >= 0; i--) {
      const line = next.lines[i];
      if (!line.text || line.furniture) continue;
      const adjacent = start >= 0 && sameCaptionBaseline(line, below);
      const fragment = i > 0 && sameCaptionBaseline(next.lines[i-1], line);
      if (!adjacent && ((!fragment && !compatibleCaptionLine(line, previousLine, anchor)) ||
          line.y <= below.y || line.y - below.y > previousLine.height * 2.5) ||
          isCaptionBoundary(line.text) || parseCaptionHeader(line.text)) break;
      start = i; below = line;
    }
    // A terminal sentence on the preceding page is not evidence that the
    // legend continues. Require the exact DOI above, plus the next two
    // explicit panels and a complete closing sentence in the aligned block.
    if (priorLabels) {
      const last = priorLabels.at(-1);
      if (start < 0 || !/^[A-X]$/u.test(last || '') || next.lines[start].y < (next.view[3]-next.view[1])*0.65) return -1;
      const continuation = next.lines.slice(start, ends[0]).map(item => item.text).join('\n').trim();
      const labels = captionPanelHints(continuation).panelHints;
      return TERMINAL_CAPTION.test(continuation) && labels.length >= 2 &&
        labels[0].charCodeAt(0) === last.charCodeAt(0)+1 &&
        labels[1].charCodeAt(0) === last.charCodeAt(0)+2 ? start : -1;
    }
    const range = /\bor$/iu.test(previousLine.text) && /^\d+\s*[-–]\s*\d+\s+\p{L}/u.test(next.lines[start]?.text || '');
    // A percentage key, a split figure reference or an uppercase acronym
    // can resume an unfinished clause. Require the same unique figure DOI,
    // a matching construction and a complete closing line above the DOI.
    const first = next.lines[start]?.text || '';
    const paired = /\d+%\s*$/u.test(previousLine.text) && /^\(\p{Ll}+\)\s+\p{Ll}/u.test(first) ||
      /\bFig$/u.test(previousLine.text) && /^\d+[A-Z]\s*[–-]\s*\d+[A-Z]\b/u.test(first) ||
      /\bwith$/u.test(previousLine.text) && /^[A-Z]{2,}\s+\p{L}/u.test(first);
    const closed = paired && start >= 0 &&
      TERMINAL_CAPTION.test(next.lines.slice(start, ends[0]).filter(row => row.text && !row.furniture).at(-1)?.text || '');
    return start >= 0 && (range || closed || /^\p{Ll}/u.test(next.lines[start].text)) &&
      next.lines[start].y >= (next.view[3] - next.view[1]) * 0.65 ? start : -1;
  }

  // Accept an unpunctuated statistical key only when the next page starts
  // with the next figure under the same journal heading, without intervening
  // text that could belong to this legend.
  function nextFigureAfterKey(page, next, identity, heading) {
    if (identity.isSupplemental || !page.view || !next.view ||
        heading.y < next.view[1] + .92 * (next.view[3] - next.view[1]) ||
        !/\b(?:19|20)\d{2},\s*Vol\.\s*\d+/iu.test(heading.text) ||
        !page.lines.some(row => row.text === heading.text &&
          row.y > page.view[1] + .92 * (page.view[3] - page.view[1]))) return false;
    const body = next.lines.filter(row => row !== heading && row.text && !row.furniture &&
      !(Math.abs(row.y - heading.y) < 1 && /^\d+$/u.test(row.text)) &&
      !(row.y < next.view[1] + .06 * (next.view[3] - next.view[1]) && /^https?:\/\/\S+$/u.test(row.text)));
    const first = body.reduce((top, row) => !top || row.y > top.y ? row : top, null);
    const header = first && parseCaptionHeader(first.text);
    return header && !header.isSupplemental && header.figureNumber === identity.figureNumber + 1;
  }

  function followsCaptionRunningHead({ next, previousPage, first, band, incoming, hints,
    anchor, previousLine, identity, rawCaption, expected, lastPrinted, nextPrinted, height }) {
    // A repeated, numbered running head separates a split caption from
    // its continuation. A matching type size alone cannot identify it.
    const imprint = page => {
      const row = page.lines.find(l => l.text);
      const match = row?.text.match(/^([\p{L} .&-]+ (?:19|20)\d\d, \d+, \d+) (\d+) of (\d+)$/u);
      return match && Number(match[2]) === page.pageNumber && row.y > page.view[3]*.92 &&
        Number(match[3]) >= page.pageNumber ? match[1] + '/' + match[3] : '';
    };
    const head = imprint(next);
    if (!head || head !== imprint(previousPage)) return false;
    const range = [...rawCaption.matchAll(/\(\s*([A-Z])\s*[-–]\s*([A-Z])\)/gu)].at(-1);
    const pairs = [...incoming.matchAll(/\(\s*([A-Z]),\s*([A-Z])\)/gu)];
    const completesRange = range && pairs.length === 2 && pairs[1][2] === range[2] &&
      hints.includes(range[1]) && pairs.flatMap(pair => pair.slice(1)).every((label,i) =>
        label.charCodeAt(0) === range[1].charCodeAt(0) + i + 1);
    const sharedKey = incoming.match(/\b[A-Z]{2,}[-\d]+\b/gu)?.some(key => rawCaption.includes(key));
    const continuesPanels = /^\p{Ll}/u.test(first.text) &&
      (hints.includes(expected) && hints.includes('A') && hints.includes('B') ||
        sharedKey && completesRange) ||
      range && hints.includes(range[2]) && /,$/u.test(previousLine.text) && /^\(\s*[A-Z]\)/u.test(first.text) && lastPrinted &&
        nextPrinted?.charCodeAt(0) === lastPrinted.charCodeAt(0) + 1;
    const following = next.lines.slice(band.at(-1) + 1).find(row => row.text && !row.furniture);
    const followingFigure = parseCaptionHeader(following?.text);
    return continuesPanels &&
      followingFigure?.figureSeries === identity.figureSeries &&
      followingFigure.figureNumber === identity.figureNumber + 1 &&
      next.lines[band.at(-1)].y - following.y > 3 * anchor.height &&
      first.y > height*.86 && band.length >= 3 && band.length <= MAX_LINES_PER_CAPTION &&
      next.lines.filter(l => l.text)[1] === first && TERMINAL_CAPTION.test(incoming) &&
      Math.abs(previousLine.xMax - first.xMax) < anchor.height &&
      band.every((index,i) => {
        const row = next.lines[index];
        const gap = i && next.lines[band[i-1]].y - row.y;
        return Math.abs(row.xMin-anchor.xMin) < .25*anchor.height &&
          Math.abs(row.height-anchor.height) < .05*anchor.height &&
          (!i || gap > anchor.height && gap < 1.65*anchor.height);
      });
  }

  function unmarkedCaptionRegion(next, previousPage, previousLine, anchor, rawCaption, identity, closed = false) {
    const width = next.view ? next.view[2] - next.view[0] : 0;
    const height = next.view ? next.view[3] - next.view[1] : 0;
    const previousHeight = previousPage.view ? previousPage.view[3] - previousPage.view[1] : 0;
    const labels = captionPanelHints(rawCaption).panelHints;
    const lastLabel = labels.at(-1);
    const lastPrinted = [...rawCaption.matchAll(/\(\s*([A-Z])\s*\)/gu)].at(-1)?.[1];
    const lastClause = [...rawCaption.matchAll(/\(\s*([A-Z])\s*\)\s+\p{Lu}/gu)].at(-1)?.[1];
    // A narrow top-of-page band may follow a column of body text in PDF
    // object order. It must close a sequence of three or more printed panels.
    const nearFoot = previousLine.y < previousHeight * .12;
    const span = Math.max(anchor.xMax - anchor.xMin, previousLine.xMax - previousLine.xMin);
    if (!(width > 0 && height > 0 && previousHeight > 0) ||
        previousLine.orientation !== 0 || previousLine.y > previousHeight * 0.25 ||
        span < width * (nearFoot ? .63 : .65) || !/^[A-Y]$/u.test(lastLabel || '')) return -1;
    const expected = String.fromCharCode(lastLabel.charCodeAt(0) + 1);
    const candidates = [];
    let band = [], previous = null, owner = '';
    const finish = () => {
      if (band.length < 2) return;
      const first = next.lines[band[0]];
      const incoming = band.slice(0, MAX_LINES_PER_CAPTION).map(index => next.lines[index].text).join('\n');
      const hints = captionPanelHints(incoming).panelHints;
      // A statistical key corroborates a single new panel only in a
      // continuous, full-width top band matching the last line below.
      // Use the last printed clause, not alphabetically sorted hints:
      // parenthesized group abbreviations may sort above the last panel.
      const nextPrinted = /\(\s*([A-Z])\s*\)/u.exec(incoming)?.[1];
      const splitKey = /\*{1,5}\s*p\s*[<=>]\s*0\.\d+\s+as compared with\b/giu;
      const keyed = nearFoot && labels.length >= 2 && band.length <= MAX_LINES_PER_CAPTION && first.y > height * .85 &&
        previousLine.xMax - previousLine.xMin >= width * .75 &&
        first.xMax - first.xMin >= width * .75 && Math.abs(previousLine.xMax - first.xMax) < anchor.height * 3 &&
        lastPrinted && nextPrinted && nextPrinted.charCodeAt(0) === lastPrinted.charCodeAt(0) + 1 &&
        (STATISTICAL_KEY.test(incoming) || (incoming.match(splitKey) || []).length >= 2) &&
        TERMINAL_CAPTION.test(incoming) &&
        band.every((index, i) => {
          const row = next.lines[index];
          return Math.abs(row.xMin - anchor.xMin) < previousLine.height &&
            Math.abs(row.height - previousLine.height) < .05 * previousLine.height &&
            (!i || next.lines[band[i - 1]].y > row.y &&
              next.lines[band[i - 1]].y - row.y <= 1.6 * previousLine.height);
        }) && !next.lines.some(row => row.y > first.y && row.text && !row.furniture &&
          (parseCaptionHeader(row.text) || compatibleCaptionLine(row, previousLine, anchor)));
      const acronym = /\band$/u.test(previousLine.text) && /^[A-Z]{3,},\s+respectively\b/u.test(first.text);
      const fullWidth = span >= width * .65 && first.xMax - first.xMin >= width * .65;
      const nextPanel = /^\(\p{Ll}{2,}\)\s+/u.test(first.text) && lastClause
        ? String.fromCharCode(lastClause.charCodeAt(0) + 1) : expected;
      const aligned = nearFoot && first.y > height * .8 && band.length >= 4 &&
        Math.abs(first.xMin - anchor.xMin) < anchor.height &&
        Math.abs(first.height - previousLine.height) < .05 * previousLine.height &&
        first.xMax - first.xMin >= width * .62 && TERMINAL_CAPTION.test(next.lines[band.at(-1)].text) &&
        /^(?:\p{Ll}|[A-Z]{3,}\s+\p{Ll}|\(\p{Ll}{2,}\)\s+)/u.test(first.text) &&
        [0, 1, 2].every(offset => hints.includes(String.fromCharCode(nextPanel.charCodeAt(0) + offset)));
      const runningHead = nearFoot && followsCaptionRunningHead({
        next, previousPage, first, band, incoming, hints, anchor, previousLine, identity, rawCaption,
        expected, lastPrinted, nextPrinted, height
      });
      // A panel label stranded at the foot may introduce a capitalized
      // description. Require the subsequent range, uniform line rhythm,
      // and a full-width band entirely above the body on the next page.
      const panelBreak = !closed && lastPrinted === lastLabel && /\(\s*[A-Y]\)$/u.test(previousLine.text) &&
        [...incoming.matchAll(/\(\s*([A-Z])\s*[-–]\s*([A-Z])\)/gu)].some(([,from,to]) =>
          from === expected && to.charCodeAt(0) >= from.charCodeAt(0)+2);
      const scaleKey = /\bOriginal magnification, ×[\d,]+(?:, ×[\d,]+)*\./gu;
      const scaleBreak = closed && labels.length >= 3 && lastPrinted === lastLabel &&
        nextPrinted === expected && rawCaption.match(scaleKey) && incoming.match(scaleKey)?.length >= 2;
      const stranded = nearFoot && (panelBreak || scaleBreak) &&
        first.y > height*.85 && /^\p{Lu}\p{Ll}/u.test(first.text) && TERMINAL_CAPTION.test(incoming) &&
        fullWidth && band.length >= 4 && band.length <= MAX_LINES_PER_CAPTION &&
        previousPage.lines.some(l => l.y < previousHeight*.08 && /https:\/\/doi\.org\/10\.\d+\//u.test(l.text) &&
          next.lines.some(row => row.y < height*.08 && row.text === l.text)) &&
        band.every((index,i) => {
          const row = next.lines[index], gap = i && next.lines[band[i-1]].y-row.y;
          return Math.abs(row.xMin-anchor.xMin) < .25*anchor.height &&
            Math.abs(row.height-anchor.height) < .05*anchor.height &&
            (!i || gap > anchor.height && gap < 1.6*anchor.height);
        }) && !next.lines.some((row,i) => row.text && !row.furniture && !band.includes(i) &&
          row.y > next.lines[band.at(-1)].y - 2*anchor.height && row.y < height*.93);
      if (closed) {
        if (stranded) candidates.push(/Original magnification, ×[\d,]+(?:, ×[\d,]+)*\.$/u.test(incoming)
          ? band[0] : -2);
        return;
      }
      if (stranded || runningHead || keyed || aligned || (fullWidth && (/^\p{Ll}/u.test(first.text) || acronym) &&
          hints.includes(expected) && hints.filter(label => label > lastLabel).length >= 2)) {
        candidates.push(band[0]);
      }
    };
    for (let index = 0; index < next.lines.length; index += 1) {
      const line = next.lines[index];
      if (line.furniture || !line.text) continue;
      const header = parseCaptionHeader(line.text);
      if (header) owner = header.figureId;
      // A full-width caption may restart just below a running journal header.
      // Keep requiring a unique band containing the next panel and another new label.
      const atTop = previousLine.y < previousHeight * 0.12 && line.y > height * 0.75;
      const compatible = (!owner || owner === identity.figureId) && !header &&
        !isCaptionBoundary(line.text) && (line.y <= height * 0.25 || atTop) &&
        compatibleCaptionLine(line, previousLine, anchor);
      const connected = previous && previous.y - line.y <= previousLine.height * 2.2 &&
        line.y - previous.y <= previousLine.height * 0.8;
      if (!compatible || !connected) { finish(); band = []; }
      if (compatible) band.push(index);
      previous = compatible ? line : null;
    }
    finish();
    // A label alone cannot choose a region, and competing regions stay partial.
    if (closed && candidates.length > 1) return -2;
    return candidates.length === 1 ? candidates[0] : -1;
  }

  // A figure credit ending in a directory URL has no sentence period.
  // Require the complete versioned credit on a different figure and page,
  // plus an actual layout break. Never alter the printed URL or fetch it.
  function figureCreditKey(caption, last, anchor) {
    if (!caption.endsWith('/') || !(last.height > 0 && anchor.xMax-last.xMax > 5*last.height) ||
        !compatibleCaptionLine(last, anchor, anchor)) return false;
    const match = caption.match(/\. (This figure was created using [\w .-]{2,80} version \d+(?:\.\d+)+(?:-[\w-]+)?, available at https:\/\/[\w. /-]{6,160}\/)$/iu);
    if (!match) return false;
    const compact = text => text.replace(/\s/gu,'');
    const credit = compact(match[1]);
    if (!/https:\/\/(?:[\w-]+\.)+[a-z]{2,}\/([\w.-]+\/)+$/iu.test(credit)) return false;
    return credit;
  }

  function collectCaptionCandidate(pages, pageIndex, lineIndex, identity, options = {}) {
    const page = captionColumnFlow(pages[pageIndex], lineIndex, identity) || pages[pageIndex];
    const captionLineEvidence = [];
    const remember = (owner, index) => {
      const line = owner.lines[index];
      captionLineEvidence.push({ pageNumber: owner.pageNumber, lineIndex: line.captionSourceIndex ?? index,
        text: line.text, geometry: { y: line.y, xMin: line.xMin, xMax: line.xMax,
          height: line.height, orientation: line.orientation } });
    };
    remember(page, lineIndex);
    const diagnostics = [];
    const trace = (reason, owner = page, index = lineIndex, phase = 'caption') => {
      if (!options.collectCaptionDiagnostics) return;
      const line = owner.lines[index];
      diagnostics.push({ reason, phase, pageNumber: owner.pageNumber, lineIndex: line?.captionSourceIndex ?? index,
        text: String(line?.text || '').slice(0, 240),
        geometry: line ? { y: line.y, xMin: line.xMin, xMax: line.xMax,
          height: line.height, orientation: line.orientation } : null });
    };
    const reasons = new Set();
    const pieces = [identity.header];
    let consumedLines = 1;
    let endedByBoundary = false, boundedTitle = false;
    let endedAtPage = false;
    let explicitContinuation = false;
    let anonymousContinuation = false;
    let lastCaptionLine = page.lines[lineIndex];
    const isContinuation = (line, direction) => {
      const marker = parseCaptionContinuation(line);
      return marker?.figureId === identity.figureId && marker.direction === direction;
    };
    if (identity.header.length > MAX_CAPTION_CHARS) reasons.add('caption-truncated');
    let columnResume = -1, linkedContinuation = -1;
    let scanIndex = lineIndex + 1;
    for (;
      scanIndex < page.lines.length && consumedLines < MAX_LINES_PER_CAPTION &&
        !reasons.has('caption-truncated');
      scanIndex += 1) {
      if (lastCaptionLine.downloadFor === identity.figureId) {
        endedByBoundary = true;
        trace('figure-download', page, scanIndex);
        break;
      }
      if (scanIndex === page.captionRegionEnd) {
        const following = page.lines.slice(scanIndex).find(row => row.text && !row.furniture);
        if (following && lastCaptionLine.y - following.y > 3 * lastCaptionLine.height &&
            following.height > 1.12 * lastCaptionLine.height) {
          boundedTitle = endsWithinCaption(page, page.lines[lineIndex], lastCaptionLine, pieces);
        }
        trace('caption-column-region-end', page, scanIndex);
        endedByBoundary = true;
        break;
      }
      if (page.lines[scanIndex].furniture || plosFooterDoi(page, page.lines[scanIndex])) continue;
      const line = page.lines[scanIndex].text;
      // The left column explicitly ends with "(Continued)" and the top
      // of the right column repeats the matching figure number.
      if (line === '(Continued)' && page.view && columnResume < 0) {
        const marker = page.lines.findIndex((item,i) => i > scanIndex && item.text && !item.furniture);
        const first = page.lines.findIndex((item,i) => i > marker && item.text && !item.furniture);
        const head = page.lines[marker], body = page.lines[first], anchor = page.lines[lineIndex];
        const [x0,y0,x1,y1] = page.view;
        if (head && body && isContinuation(head.text,'incoming') &&
            anchor.xMax < (x0+x1)/2 && head.xMin > (x0+x1)/2 &&
            page.lines[scanIndex].y < y0+(y1-y0)*0.2 && head.y > y0+(y1-y0)*0.8 &&
            head.y > body.y && head.y-body.y < 2*body.height &&
            compatibleCaptionLine(body,lastCaptionLine,head) && /^\p{Ll}/u.test(body.text)) {
          columnResume = first;
          trace('same-figure-column-continuation', page, marker);
          scanIndex = first-1;
          continue;
        }
      }
      // A right-aligned "( Continued )" below the caption must be
      // paired with this figure's numbered marker on the adjacent page.
      if (/^\(\s*continued\s*\)$/iu.test(line) && page.view && page.lines[scanIndex].xMin >
          page.view[0] + .7 * (page.view[2] - page.view[0]) &&
          page.lines[scanIndex].y < page.view[1] + .15 * (page.view[3] - page.view[1])) {
        explicitContinuation = true;
        endedByBoundary = true;
        trace('outgoing-continuation', page, scanIndex);
        break;
      }
      if (isAnonymousOutgoingLegend(line)) {
        explicitContinuation = true;
        anonymousContinuation = true;
        endedByBoundary = true;
        trace('anonymous-outgoing-continuation', page, scanIndex);
        break;
      }
      if (parseCaptionContinuation(line)) {
        explicitContinuation = isContinuation(line, 'outgoing');
        trace(explicitContinuation ? 'outgoing-continuation' : 'other-continuation', page, scanIndex);
        endedByBoundary = true;
        break;
      }
      if (!line) {
        // PDF.js emits empty EOL items immediately before a line at the same
        // baseline. These are not actual blank paragraphs.
        if (page.lines[scanIndex].y != null) continue;
        if (pieces.length > 1) {
          trace('blank-line', page, scanIndex);
          endedByBoundary = true;
          break;
        }
        continue;
      }
      const relatedFigureReference = wrappedFigureReference(page.lines, scanIndex, identity) || /\brelated to\s*$/iu.test(pieces.at(-1) || '') &&
        /^fig(?:ure)?\.?\s+(?:S\s*)?\d+[.]?$/iu.test(line) &&
        (page.lines[scanIndex].y == null || compatibleCaptionLine(
          page.lines[scanIndex], lastCaptionLine, page.lines[lineIndex]));
      const nextLine = page.lines[scanIndex];
      if (parseCaptionHeader(line) && Math.abs(lastCaptionLine.y - nextLine.y) > 3 * lastCaptionLine.height &&
          !identity.hasDelimiter && page.captionMargin?.startsWith('header:') &&
          endsWithinCaption(page, page.lines[lineIndex], lastCaptionLine, pieces)) boundedTitle = true;
      if (parseCaptionHeader(line) && lastCaptionLine.y-page.lines[scanIndex].y>3*lastCaptionLine.height &&
          isolatedFigureTitle(page,page.lines[lineIndex],lastCaptionLine,pieces)) boundedTitle=true;
      if (!relatedFigureReference && (parseCaptionHeader(line) || isCaptionBoundary(line) &&
          !wrappedTableReference(page.lines[scanIndex], lastCaptionLine) &&
          !wrappedCaptionCitation(page.lines[scanIndex], lastCaptionLine) &&
          !isScientificSuperscript(page.lines[scanIndex], lastCaptionLine))) {
        if (printedLegendEnd(page, identity, page.lines[lineIndex], lastCaptionLine, nextLine, pieces)) {
          boundedTitle = true;
          trace('printed-legend-end', page, scanIndex);
        }
        trace(parseCaptionHeader(line) ? 'next-caption' : 'section-boundary', page, scanIndex);
        endedByBoundary = true;
        break;
      }
      const positioned = page.lines[scanIndex];
      const previousLine = lastCaptionLine;
      // Some proceedings use standalone, unpunctuated centred titles. A
      // large gap and a return to the left margin distinguish the next
      // body paragraph from another line of the caption.
      if (pieces.length === 1 && page.view && /\p{Script=Han}/u.test(identity.body) &&
          previousLine.height > 0 && previousLine.y-positioned.y > previousLine.height*2.35 &&
          Math.abs(previousLine.xMin+previousLine.xMax-page.view[0]-page.view[2]) < previousLine.height*2 &&
          previousLine.xMin-positioned.xMin > previousLine.height*3 &&
          /^(?:\d+(?:\.\d+)+\s|图\s*\d+)/u.test(line)) {
        boundedTitle = endedByBoundary = true;
        trace('centred-title',page,scanIndex);
        break;
      }
      if (previousLine.height>0 && previousLine.y-positioned.y>2.2*previousLine.height &&
          /^[A-Z]\.\s+\p{Lu}.*\(Figure\s+\d+\)$/u.test(line)) {
        boundedTitle = isolatedFigureTitle(page,page.lines[lineIndex],previousLine,pieces);
        endedByBoundary = true;
        trace('numbered-section',page,scanIndex);
        break;
      }
      // Object order can interleave a remote page header between caption
      // clauses. Skip it only when a later line demonstrably resumes the
      // same caption baseline/column/font flow. Never reorder body islands.
      const anchor = page.lines[lineIndex];
      if (positioned.y != null && anchor.y != null &&
          positioned.y > anchor.y + Math.max(anchor.height, positioned.height, 2) &&
          page.lines.slice(scanIndex + 1).some(next => next.text && !next.furniture &&
            compatibleCaptionLine(next, previousLine, anchor) && next.y <= previousLine.y &&
            previousLine.y - next.y <= Math.max(previousLine.height, next.height) * 2.2)) {
        trace('skip-interleaved-above-caption', page, scanIndex);
        continue;
      }
      const captionEnded = TERMINAL_CAPTION.test(pieces.at(-1) || '');
      const em = previousLine.height;
      const gap = previousLine.y - positioned.y;
      if (page.view && em > 0 && previousLine.orientation === 0) {
        const journal = positioned === page.captionMarginLine && page.captionMargin.startsWith('footer:');
        const copyright = gap > 3 * em && positioned.y < page.view[1] + .12 * (page.view[3] - page.view[1]) &&
          positioned.height < .9 * em && /^Copyright\s+©/iu.test(
            page.lines.slice(scanIndex + 1, scanIndex + 4).find(row => row.text)?.text || '');
        const chart = pieces.length <= 3 && (detachedChart(page, scanIndex, previousLine, anchor) ||
          positioned.orientation === 90 && previousLine.orientation === 0);
        const body = gap > 2.5 * em && positioned.height > em * 1.14 &&
          !/^\(?[A-Za-z]\)\s/u.test(line) || gap > 20 * em && positioned.height < em * .94;
        const pointer = /^\(See figure on next page\.\)$/iu.test(line) && positioned.y > anchor.y;
        if (journal || copyright || chart || pointer || body && !captionEnded) {
          boundedTitle = endsWithinCaption(page, anchor, previousLine, pieces);
          trace(journal || copyright ? 'publisher-footer' : chart ? 'detached-chart' :
            pointer ? 'artwork-pointer' : 'detached-body', page, scanIndex);
          endedByBoundary = true;
          break;
        }
      }
      // PDF object order can jump from the bottom caption back to an earlier
      // body island. This remains a boundary even if the caption is unfinished.
      const returnsAboveCaption = scanIndex !== columnResume && previousLine?.y != null && positioned.y != null &&
        positioned.orientation === previousLine.orientation &&
        positioned.y - previousLine.y > Math.max(previousLine.height || 0, positioned.height || 0, 2) * 0.8 &&
        !(page.captionRegionEnd && positioned.xMin > previousLine.xMax &&
          scanIndex < page.captionRegionEnd);
      const orientationBoundary = captionEnded &&
        positioned.orientation !== undefined && previousLine?.orientation !== undefined &&
        positioned.orientation !== previousLine.orientation;
      const followingBody = captionEnded && previousLine?.y !== null && positioned.y !== null &&
        previousLine?.height > 0 && (positioned.height >= previousLine.height * 1.08 &&
        previousLine.y - positioned.y >= Math.max(previousLine.height, positioned.height) * 1.7 ||
        pieces.join(' ').length < 500 && positioned.height >= previousLine.height * 0.98 &&
        previousLine.y - positioned.y >= previousLine.height * 2.5 &&
        !/^\(?[A-Za-z]\)\s/u.test(line));
      const detachedSmallText = captionEnded && previousLine?.y != null && positioned.y != null &&
        previousLine.height > 0 && positioned.height < previousLine.height * 0.85 &&
        previousLine.y - positioned.y > previousLine.height * 2.8;
      const pageHeaderAfterCaption = captionEnded && positioned.y !== null &&
        page.lines[lineIndex].y !== null && positioned.y > page.lines[lineIndex].y &&
        new RegExp(`^${page.pageNumber}\\s+\\p{L}`, 'u').test(line);
      const runningHeader = /^(?:articles?|research article)$/iu.test(line);
      if (returnsAboveCaption || followingBody || detachedSmallText || pageHeaderAfterCaption || orientationBoundary || runningHeader) {
        for (const [reason, stopped] of Object.entries({ 'returns-above-caption': returnsAboveCaption,
          'following-body': followingBody, 'page-header': pageHeaderAfterCaption,
          'detached-small-text': detachedSmallText,
          'orientation-change': orientationBoundary, 'running-header': runningHeader })) {
          if (stopped) trace(reason, page, scanIndex);
        }
        // A PLOS running header can occur after a bottom caption in object
        // order. Only cross that boundary for the exact article + figure DOI.
        const next = pages[pageIndex+1];
        if (returnsAboveCaption && /^PLOS\s+/iu.test(line) && next?.pageNumber === page.pageNumber+1) {
          linkedContinuation = plosCaptionContinuationStart(page,next,previousLine,anchor,identity,
            captionEnded ? captionPanelHints(pieces.join('\n')).panelHints : null);
        }
        endedAtPage = linkedContinuation >= 0;
        endedByBoundary = !endedAtPage;
        break;
      }
      pieces.push(line);
      remember(page, scanIndex);
      lastCaptionLine = positioned;
      consumedLines += 1;
      if (pieces.join(' ').length >= MAX_CAPTION_CHARS) {
        trace('character-budget', page, scanIndex);
        reasons.add('caption-truncated');
        break;
      }
    }
    if (!endedByBoundary && scanIndex >= page.lines.length) {
      endedAtPage = true;
      trace('page-end', page, scanIndex);
    }
    if (!endedByBoundary && scanIndex < page.lines.length &&
        consumedLines >= MAX_LINES_PER_CAPTION) {
      reasons.add('caption-truncated');
      trace('line-budget', page, scanIndex);
    }
    let rawCaption = pieces.join('\n');
    let caption = normalizedCaption(rawCaption);
    const pendingCredit = !explicitContinuation && linkedContinuation < 0 && (endedByBoundary || endedAtPage) &&
      figureCreditKey(caption, lastCaptionLine, page.lines[lineIndex]);
    if (pendingCredit) {
      boundedTitle = endedByBoundary = true;
      endedAtPage = false;
      trace('figure-credit-end', page, scanIndex);
    }
    const pageNumbers = [page.pageNumber];
    const captionSegments = [{ pageNumber: page.pageNumber, text: caption }];
    const rawCaptionSegments = [{ pageNumber: page.pageNumber, text: rawCaption }];
    if (!explicitContinuation && !reasons.has('caption-truncated') && !TERMINAL_CAPTION.test(caption)) {
      const next = pages[pageIndex + 1];
      const wider = endedAtPage && linkedContinuation < 0
        ? widerPlosLegend(page, next, page.lines[lineIndex], lastCaptionLine, identity, rawCaption) : [];
      const band = wider.length ? wider : arrowCaptionRegion(page, next, page.lines[lineIndex], lastCaptionLine, rawCaption);
      if (band.length) {
        const incoming = band.map(i => next.lines[i].text).join('\n');
        if (rawCaption.length + incoming.length + 1 <= MAX_CAPTION_CHARS &&
            consumedLines + band.length <= MAX_LINES_PER_CAPTION) {
          for (const index of band) remember(next, index);
          rawCaption += '\n' + incoming;
          caption = normalizedCaption(rawCaption);
          rawCaptionSegments.push({ pageNumber: next.pageNumber, text: incoming });
          captionSegments.push({ pageNumber: next.pageNumber, text: normalizedCaption(incoming) });
          pageNumbers.push(next.pageNumber);
          reasons.add('cross-page-caption');
          trace(wider.length ? 'wider-doi-column' : 'arrow-caption-column', next, band[0], 'continuation');
          endedByBoundary = true;
          endedAtPage = false;
        } else reasons.add('caption-truncated');
      }
    }
    if (linkedContinuation < 0 && endedAtPage && !explicitContinuation && TERMINAL_CAPTION.test(caption) &&
        caption.includes('Original magnification, ×') && pages[pageIndex+1]?.pageNumber === page.pageNumber+1) {
      linkedContinuation = unmarkedCaptionRegion(pages[pageIndex+1], page, lastCaptionLine,
        page.lines[lineIndex], rawCaption, identity, true);
      // A matching continuation with an uncertain end invalidates the
      // first page even when that page ends in a full sentence.
      if (linkedContinuation === -2) reasons.add('missing-caption-continuation');
    }
    let continuationPageIndex = pageIndex;
    while (!reasons.has('caption-truncated') &&
        (explicitContinuation || linkedContinuation >= 0 || endedAtPage && !TERMINAL_CAPTION.test(caption))) {
      const next = pages[continuationPageIndex + 1];
      if (!next || next.pageNumber !== pages[continuationPageIndex].pageNumber + 1) {
        trace('missing-adjacent-page', pages[continuationPageIndex], -1, 'continuation');
        reasons.add('missing-caption-continuation');
        break;
      }
      let marker = -1;
      next.lines.forEach((line, index) => {
        if (isContinuation(line.text, 'incoming') && (marker < 0 || line.y !== null &&
            (next.lines[marker].y === null || line.y > next.lines[marker].y))) marker = index;
      });
      let anonymousAnchor = linkedContinuation;
      let unmarkedRegion = anonymousAnchor >= 0;
      if (unmarkedRegion) trace('doi-matched-caption-region', next, anonymousAnchor, 'continuation');
      linkedContinuation = -1;
      if (marker < 0 && anonymousContinuation) {
        // Explicit outgoing legend + one observed next clause + matching
        // typography/column is required. This does not invent any panel.
        const labels = captionPanelHints(rawCaption).panelHints;
        const lastLabel = labels.at(-1);
        const expected = /^[A-Y]$/u.test(lastLabel || '')
          ? String.fromCharCode(lastLabel.charCodeAt(0) + 1) : '';
        const candidates = [];
        let observedCaptionOwner = '';
        for (let index = 0; expected && index < next.lines.length; index += 1) {
          const line = next.lines[index];
          if (line.furniture) continue;
          const header = parseCaptionHeader(line.text);
          if (header) observedCaptionOwner = header.figureId;
          if (observedCaptionOwner && observedCaptionOwner !== identity.figureId) continue;
          if (new RegExp(`^\\(${expected}\\)\\s+`, 'iu').test(line.text) &&
              compatibleCaptionLine(line, lastCaptionLine, page.lines[lineIndex])) {
            candidates.push({line, index});
          }
        }
        if (candidates.length === 1) {
          anonymousAnchor = candidates[0].index;
          trace('anonymous-incoming-clause', next, anonymousAnchor, 'continuation');
        }
      }
      if (marker < 0 && anonymousAnchor < 0 && (anonymousContinuation || !explicitContinuation && endedAtPage)) {
        anonymousAnchor = plosCaptionContinuationStart(pages[continuationPageIndex], next,
          lastCaptionLine, page.lines[lineIndex], identity);
        if (anonymousAnchor < 0) anonymousAnchor = unmarkedCaptionRegion(next, pages[continuationPageIndex],
          lastCaptionLine, page.lines[lineIndex], rawCaption, identity);
        unmarkedRegion = anonymousAnchor >= 0;
        if (anonymousAnchor >= 0) trace('unmarked-caption-region', next, anonymousAnchor, 'continuation');
      }
      const opening = next.lines.find(line => line.text && !line.furniture);
      const openingLine = opening?.text || '';
      if (marker < 0 && anonymousAnchor < 0 && opening && !explicitContinuation &&
          STATISTICAL_KEY.test(lastCaptionLine.text) && /0\.\d+$/u.test(lastCaptionLine.text) &&
          endsWithinCaption(page, page.lines[lineIndex], lastCaptionLine, pieces) &&
          nextFigureAfterKey(page, next, identity, opening)) {
        trace('statistical-key-before-next-figure', next, next.lines.indexOf(opening), 'continuation');
        boundedTitle = true;
        break;
      }
      if (marker < 0 && anonymousAnchor < 0 && opening && opening === next.captionMarginLine) {
        trace('publisher-margin', next, next.lines.indexOf(opening), 'continuation');
        // Only the first aligned line can resume a caption. Later rows
        // may belong to a table or a hanging reference list.
        const anchor = page.lines[lineIndex];
        const first = next.lines.reduce((top, row) =>
          row !== opening && row.text && !row.furniture && row.orientation === 0 &&
          Math.abs(row.xMin - anchor.xMin) <= 28 &&
          row.y > (top?.y ?? next.view[1] + .8 * (next.view[3] - next.view[1])) ? row : top, null);
        const possibleContinuation = first && !/^(?:\d+[.)]\s+\p{Lu}|Table\s+\d+)/iu.test(first.text) &&
          !parseCaptionHeader(first.text) && compatibleCaptionLine(first, lastCaptionLine, anchor);
        if (!explicitContinuation && !possibleContinuation && next.captionMargin === page.captionMargin &&
            endsWithinCaption(page, page.lines[lineIndex], lastCaptionLine, pieces)) {
          boundedTitle = true;
        } else reasons.add('missing-caption-continuation');
        break;
      }
      if (marker < 0 && anonymousAnchor < 0 && /^cite (?:this article )?as\s*:/iu.test(openingLine)) {
        trace('citation-header', next, next.lines.indexOf(opening), 'continuation');
        const margin = next.view && (next.view[3]-next.view[1])*.12;
        const first = next.lines.find(l=>l.text && !l.furniture && margin>0 &&
          l.y>next.view[3]-margin*1.6 && Math.abs(l.xMin-page.lines[lineIndex].xMin)<5);
        if (first && opening.y<next.view[1]+margin && !explicitContinuation &&
            (/^(?:\d+\.\s+\p{Lu}|Notes?:\s)/u.test(first.text) || first.height>lastCaptionLine.height*1.3) &&
            isolatedFigureTitle(page,page.lines[lineIndex],lastCaptionLine,pieces)) {
          boundedTitle = true;
          break;
        }
        // A publisher may paint its footer before the first body row.
        // Require an explicit next panel and the same caption typography.
        const last = captionPanelHints(rawCaption).panelHints.at(-1);
        const firstBody = next.lines.findIndex(l=>l.text && !l.furniture && next.view &&
          l.y>next.view[3]*.80 && compatibleCaptionLine(l,lastCaptionLine,page.lines[lineIndex]));
        const incoming = next.lines[firstBody]?.text;
        if (!/^[A-Y]$/u.test(last || '') || !/\b(?:the|and|of|in)$/u.test(caption) ||
            !/^\p{Ll}/u.test(incoming || '') || !TERMINAL_CAPTION.test(incoming) ||
            !incoming.includes('('+String.fromCharCode(last.charCodeAt(0)+1)+')')) break;
        anonymousAnchor = firstBody;
        unmarkedRegion = true;
      }
      if (marker < 0 && anonymousAnchor < 0 && (explicitContinuation || parseCaptionHeader(openingLine) ||
          parseCaptionContinuation(openingLine))) {
        trace('missing-incoming-marker', next, next.lines.indexOf(opening), 'continuation');
        reasons.add('missing-caption-continuation');
        break;
      }
      const previousCaptionLine = lastCaptionLine;
      if (marker < 0 && anonymousAnchor < 0 && opening?.y != null && previousCaptionLine?.y != null &&
          (opening.orientation !== previousCaptionLine.orientation ||
            opening.height > previousCaptionLine.height * 1.08 ||
            opening.height < previousCaptionLine.height * 0.85 ||
            Math.abs((opening.xMin || 0) - (page.lines[lineIndex].xMin || 0)) > 28)) {
        trace('opening-geometry-mismatch', next, next.lines.indexOf(opening), 'continuation');
        reasons.add('missing-caption-continuation');
        break;
      }
      const continuation = [];
      const markerY = marker >= 0 ? next.lines[marker].y : null;
      const captionX = page.lines[lineIndex].xMin ?? next.lines[marker]?.xMin;
      // Continuation captions can be extracted after the body even though
      // they appear at the top of the original page. Use their PDF baseline.
      const continuationLines = anonymousAnchor >= 0
        ? next.lines.slice(anonymousAnchor).filter(line => !line.furniture)
        : marker >= 0 && markerY !== null
        ? next.lines.filter(line => !line.furniture && line.text && line.y !== null && line.y < markerY &&
            (captionX == null || line.xMin == null ||
              line.xMin >= captionX - 12 && line.xMin <= captionX + 28))
          .sort((a, b) => b.y - a.y)
        : next.lines.slice(marker >= 0 ? marker + 1 : 0).filter(line => !line.furniture);
      const continuationLimit = marker >= 0 || anonymousAnchor >= 0 ? continuationLines.length
        : Math.min(6, continuationLines.length);
      explicitContinuation = false;
      anonymousContinuation = false;
      endedByBoundary = false;
      let continuationIndex = 0;
      for (; continuationIndex < continuationLimit; continuationIndex += 1) {
        const line = continuationLines[continuationIndex];
        if (!line.text && line.y != null) continue;
        if (isAnonymousOutgoingLegend(line.text)) {
          explicitContinuation = true;
          anonymousContinuation = true;
          endedByBoundary = true;
          trace('anonymous-outgoing-continuation', next, next.lines.indexOf(line), 'continuation');
          break;
        }
        if (parseCaptionContinuation(line.text)) {
          explicitContinuation = isContinuation(line.text, 'outgoing');
          trace(explicitContinuation ? 'outgoing-continuation' : 'other-continuation',
            next, next.lines.indexOf(line), 'continuation');
          endedByBoundary = true;
          break;
        }
        if (marker >= 0 && continuation.length && markerY !== null &&
            TERMINAL_CAPTION.test(lastCaptionLine.text) &&
            lastCaptionLine.y - line.y > lastCaptionLine.height * 2.5 &&
            line.height > lastCaptionLine.height * 1.12) {
          trace('detached-body', next, next.lines.indexOf(line), 'continuation');
          endedByBoundary = true;
          break;
        }
        if (anonymousAnchor >= 0 && continuation.length &&
            (unmarkedRegion && !compatibleCaptionLine(line, previousCaptionLine, page.lines[lineIndex]) &&
                !sameCaptionBaseline(lastCaptionLine, line) ||
              line.orientation !== lastCaptionLine.orientation ||
              line.y - lastCaptionLine.y > Math.max(line.height, lastCaptionLine.height, 2) * 0.8 ||
              lastCaptionLine.y - line.y > Math.max(line.height, lastCaptionLine.height, 2) * 2.2 ||
              line.height > previousCaptionLine.height * 1.08)) {
          trace('continuation-geometry-boundary', next, next.lines.indexOf(line), 'continuation');
          endedByBoundary = true;
          break;
        }
        if (!line.text || isCaptionBoundary(line.text) &&
            !isScientificSuperscript(line, lastCaptionLine) || parseCaptionHeader(line.text)) {
          trace(!line.text ? 'blank-line' : parseCaptionHeader(line.text) ? 'next-caption' : 'section-boundary',
            next, next.lines.indexOf(line), 'continuation');
          endedByBoundary = true;
          break;
        }
        if (consumedLines >= MAX_LINES_PER_CAPTION) {
          trace('line-budget', next, next.lines.indexOf(line), 'continuation');
          reasons.add('caption-truncated');
          break;
        }
        continuation.push(line.text);
        remember(next, next.lines.indexOf(line));
        lastCaptionLine = line;
        consumedLines += 1;
        if (caption.length + 1 + continuation.join(' ').length > MAX_CAPTION_CHARS) {
          trace('character-budget', next, next.lines.indexOf(line), 'continuation');
          reasons.add('caption-truncated');
          break;
        }
        if (line.downloadFor === identity.figureId) {
          endedByBoundary = true;
          trace('figure-download', next, next.lines.indexOf(line), 'continuation');
          break;
        }
        if (marker < 0 && anonymousAnchor < 0 && TERMINAL_CAPTION.test(line.text)) {
          trace('unmarked-terminal-line', next, next.lines.indexOf(line), 'continuation');
          endedByBoundary = true;
          break;
        }
      }
      if (!continuation.length) {
        trace('empty-continuation', next, -1, 'continuation');
        reasons.add('missing-caption-continuation');
        break;
      }
      const previousLength = caption.length;
      const rawContinuation = continuation.join('\n');
      rawCaption += '\n' + rawContinuation;
      caption = normalizedCaption([caption, rawContinuation].join(' '));
      const continuationText = caption.slice(previousLength + 1);
      if (continuationText) {
        captionSegments.push({ pageNumber: next.pageNumber, text: continuationText });
        rawCaptionSegments.push({ pageNumber: next.pageNumber, text: rawContinuation });
        pageNumbers.push(next.pageNumber);
        reasons.add('cross-page-caption');
      }
      endedAtPage = !endedByBoundary && continuationIndex >= continuationLines.length;
      if (!endedByBoundary && !endedAtPage) {
        reasons.add('caption-truncated');
        trace('continuation-line-limit', next, -1, 'continuation');
      }
      if (endedAtPage) trace('page-end', next, -1, 'continuation');
      continuationPageIndex += 1;
    }
    const body = captionQuality(identity, caption, reasons, boundedTitle);
    if (!body) return null;
    const panelInfo = captionPanelHints(rawCaption);
    // Unknown missing glyphs can be scientific signs or numeric separators.
    // Do not turn their canonical removal into an apparently complete caption.
    if (panelInfo.unresolvedControlGlyphs) reasons.add('unresolved-caption-control-glyph');
    if (!identity.hasDelimiter) reasons.add('header-without-delimiter');
    if (!endedByBoundary && !endedAtPage) reasons.add('caption-boundary-uncertain');
    return {
      ...identity, pendingCredit,
      ...(options.collectCaptionDiagnostics ? { captionDiagnostics: diagnostics } : {}),
      caption,
      captionSegments,
      captionLineEvidence,
      rawCaptionSegments,
      captionComplete: !['missing-caption-continuation', 'caption-truncated',
        'open-caption-boundary', 'caption-boundary-uncertain',
        'unresolved-caption-control-glyph'].some(reason => reasons.has(reason)),
      panelHints: panelInfo.panelHints,
      panelHintRepairs: panelInfo.panelHintRepairs,
      contextParagraphs: [],
      captionElement: null,
      element: null,
      imageElements: [],
      analysisImages: [],
      documentOrder: pageIndex * 1000 + lineIndex,
      sourceKind: 'pdf-page-caption',
      imageEvidence: 'full-page',
      pageNumber: page.pageNumber,
      pageNumbers,
      captionPageNumbers: [...pageNumbers],
      artworkPageNumbers: [page.pageNumber],
      artworkPageEvidence: 'caption-anchor-page',
      // A caption anchor cannot prove that artwork does not precede/follow it.
      artworkCoverage: 'partial',
      needsReview: reasons.size > 0,
      reviewReasons: [...reasons],
      boundaryConfidence: reasons.size ? 'review' : 'high'
    };
  }

  function candidateScore(candidate) {
    return Math.min(candidate.caption.length, MAX_CAPTION_CHARS) / 100 +
      candidate.panelHints.length * 20 - candidate.reviewReasons.length * 40 +
      (candidate.hasDelimiter ? 200 : 0);
  }

  function mergeDuplicateCandidate(previous, candidate) {
    const left = normalizedCaption(previous.caption).toLowerCase();
    const right = normalizedCaption(candidate.caption).toLowerCase();
    const compatible = left === right || left.includes(right) || right.includes(left);
    const winner = candidateScore(candidate) > candidateScore(previous) ? candidate : previous;
    // Divergent body references must never move a genuine caption/image to an
    // earlier page or add unrelated full pages to the model's image inputs.
    const pageNumbers = [...winner.pageNumbers];
    const reviewReasons = new Set(winner.reviewReasons);
    if (!compatible) reviewReasons.add('divergent-duplicate-caption');
    return {
      ...winner,
      pageNumber: winner.pageNumber,
      pageNumbers,
      captionPageNumbers: Array.isArray(winner.captionPageNumbers)
        ? [...winner.captionPageNumbers] : [...pageNumbers],
      artworkPageNumbers: Array.isArray(winner.artworkPageNumbers)
        ? [...winner.artworkPageNumbers] : [winner.pageNumber],
      artworkPageEvidence: winner.artworkPageEvidence || 'caption-anchor-page',
      artworkCoverage: winner.artworkCoverage === 'partial' ? 'partial' : 'complete',
      needsReview: winner.needsReview || !compatible,
      reviewReasons: [...reviewReasons],
      boundaryConfidence: winner.needsReview || !compatible ? 'review' : 'high',
      duplicateCaptionCount: (Number(previous.duplicateCaptionCount) || 1) + 1
    };
  }

  function wrappedFigureReference(lines, index, owner) {
    const previous = lines[index - 1], line = lines[index], next = lines[index + 1];
    if (!previous || !next || !/\bsee$/iu.test(previous.text) ||
        !/^Fig(?:ure)?\.?\s+\d+\.\s+\p{Lu}/u.test(line.text) ||
        !/^\p{Ll}/u.test(next.text) || !TERMINAL_CAPTION.test(next.text)) return false;
    const cited = parseCaptionHeader(line.text);
    if (!owner || !cited || owner.figureSeries !== cited.figureSeries ||
        owner.figureNumber <= cited.figureNumber) return false;
    const em = line.height, gap = previous.y - line.y;
    return em > 0 && gap >= em && gap < 1.8*em && Math.abs(line.y-next.y-gap) < .15*em &&
      Math.abs(previous.xMax-line.xMax) < em && [previous,line,next].every(row =>
        row.orientation === 0 && Math.abs(row.height-em)<.05*em && Math.abs(row.xMin-line.xMin)<.25*em);
  }

  function bodyReference(lines, index) {
    const line = lines[index], spacer = lines[index-1], next = lines[index+1];
    // PDF.js sometimes emits a zero-advance EOL at the exact start of
    // the reference. A separate blank baseline remains a real boundary.
    const previous = spacer?.text === '' && spacer.xMin === spacer.xMax &&
      spacer.y === line.y && spacer.xMin === line.xMin && spacer.height === line.height &&
      /^Fig(?:ure)?\.?\s+\d+\.\s+\p{Lu}/u.test(line.text) &&
      /\b(?:shown|depicted|illustrated) in$/iu.test(lines[index-2]?.text)
      ? lines[index-2] : spacer;
    if (!previous || !next || !/\b(?:in|see|from|of|to|and|as|with|by)\s*$/iu.test(previous.text)) return false;
    const em = line.height, gap = previous.y - line.y;
    if (/^fig(?:ure)?\.?\s*S?\d+\.$/iu.test(line.text) && /\b(?:depicted|shown|illustrated)\s+in$/iu.test(previous.text) &&
        em>0 && Math.abs(previous.xMin-line.xMin)<em && Math.abs(previous.height-em)<em*.1 &&
        gap>=em && gap<em*1.6) return true;
    return em > 0 && gap >= em && gap < 1.8*em && Math.abs(line.y-next.y-gap) < .15*em &&
      [previous,next].every(row => Math.abs(row.height-em)<.05*em &&
        Math.abs(row.xMin-line.xMin)<.25*em && (Math.abs(row.xMax-line.xMax)<em ||
          previous !== spacer && row === next && row.xMax < line.xMax &&
          row.xMax-row.xMin >= 4*em && TERMINAL_CAPTION.test(row.text)));
  }

  // An external supplement index lists titles, including movies, rather
  // than the figures themselves. Limit exclusion to the compact list.
  function supplementIndex(lines) {
    // A download list may wrap just before one item, leaving that item's
    // label at the start of a line. Require the linked list, a separate
    // following section and both neighbours in the same numbered series.
    const link = lines.findIndex(line => /^supplementary materials?:.*\bdownload\w*\b/iu.test(line.text));
    if (link >= 0) {
      const rows = lines.slice(link, link + 48).filter(line => line.text && !line.furniture);
      const end = rows.findIndex(line => /^(?:author contributions|funding|acknowledg(?:e)?ments):/iu.test(line.text));
      if (end > 1 && /https?:\s*\/\//iu.test(rows.slice(0,3).map(line => line.text).join(' '))) {
        const list = rows.slice(0, end);
        const embedded = list.filter((line, index) => {
          const match = line.text.match(/^figure\s+S(\d+):/iu);
          if (!match || !index) return false;
          if (index === 1 && match[1] === '1' && /;\s*Figure\s+S2:/iu.test(line.text) &&
              /https?:\/\/\S+/iu.test(list[0].text)) return true;
          if (!/;$/u.test(list[index-1].text)) return false;
          const prior = list.slice(0,index).map(row => row.text).join(' ').match(/;\s*Figure\s+S(\d+):[^;]+;$/iu);
          const next = list.slice(index).map(row => row.text).join(' ').match(/^[^;]+;\s*Figure\s+S(\d+):/iu);
          return prior && next && Number(prior[1]) + 1 === Number(match[1]) &&
            Number(next[1]) === Number(match[1]) + 1;
        });
        if (embedded.length) return new Set(embedded);
      }
    }
    const start = lines.findIndex(l=>/^supplementary materials?$/iu.test(l.text));
    if (start<0) return null;
    const rows = lines.slice(start+1,start+45).filter(l=>l.text && !l.furniture);
    if (!rows.slice(0,3).some(l=>/^(?:www\.|https?:\/\/)/iu.test(l.text))) return null;
    const end = rows.findIndex(l=>/^(?:movie|video)\s+S\d+\./iu.test(l.text));
    if (end<3) return null;
    const captions = rows.slice(0,end).filter(l=>/^fig(?:ure)?\.?\s+S\d+\./iu.test(l.text));
    return captions.length>=3 && end<=captions.length*2+2 ? new Set(captions) : null;
  }

  function extractNativePdfFigures(input, options = {}) {
    const sourceFingerprint = String(options.sourceFingerprint || (
      !Array.isArray(input) && (input?.documentHash || input?.documentFingerprint)
    ) || '').trim();
    const pages = (Array.isArray(input) ? input : Array.isArray(input?.pages) ? input.pages : [])
      .slice(0, MAX_PAGES)
      .map(page => ({
        pageNumber: positivePageNumber(page?.pageNumber),
        view: Array.isArray(page?.view) ? page.view : null,
        lines: nativePdfPageLines(page)
      }))
      .filter(page => page.pageNumber && page.lines.length)
      .sort((left, right) => left.pageNumber - right.pageNumber);
    for (const page of pages) {
      markFigureDownload(page);
      for (const line of page.lines) {
        if (line.furniture) continue;
        const imprint = captionMargin(page, line);
        if (imprint) {
          page.captionMargin = imprint;
          page.captionMarginLine = line;
          break;
        }
      }
    }
    const byId = new Map();
    pages.forEach((page, pageIndex) => {
      const external = supplementIndex(page.lines);
      let preceding;
      page.lines.forEach((line, lineIndex) => {
        if (line.furniture) return;
        if (parseCaptionContinuation(line.text)) return;
        const identity = parseCaptionHeader(line.text);
        if (!identity || external?.has(line) || bodyReference(page.lines,lineIndex)) return;
        // An artwork page can print the same number with a pointer to its
        // legend. Index the numbered legend where it actually appears.
        if (CAPTION_ON_NEXT_PAGE.test(identity.body)) return;
        if (wrappedFigureReference(page.lines, lineIndex, preceding) &&
            preceding.captionLineEvidence.some(row => row.pageNumber === page.pageNumber &&
              row.lineIndex === lineIndex)) return;
        const extracted = collectCaptionCandidate(pages, pageIndex, lineIndex, identity, options);
        const candidate = extracted ? { ...extracted, sourceFingerprint } : null;
        if (!candidate) return;
        preceding = candidate;
        const previous = byId.get(candidate.figureId);
        byId.set(candidate.figureId,
          previous ? mergeDuplicateCandidate(previous, candidate) : candidate);
      });
    });
    // Only the selected caption of another figure can corroborate a
    // credit. A body citation or an unrelated section is never a witness.
    const selected = [...byId.values()];
    const witnesses = selected.filter(f => f.pendingCredit && f.captionComplete &&
      !f.duplicateCaptionCount && f.hasDelimiter);
    for (const figure of selected) {
      if (figure.pendingCredit && !witnesses.some(other => other.figureId !== figure.figureId &&
          other.pageNumber !== figure.pageNumber && other.pendingCredit === figure.pendingCredit)) {
        figure.captionComplete = false;
        figure.needsReview = true;
        figure.boundaryConfidence = 'review';
        figure.reviewReasons.push('open-caption-boundary');
      }
    }
    for (const figure of selected) delete figure.pendingCredit;
    const limit = Math.max(0, Math.min(300, Number(options.limit) || 300));
    return [...byId.values()]
      .sort((left, right) => left.documentOrder - right.documentOrder)
      .slice(0, limit);
  }

  // Coverage alone is only a page suggestion. Retain the actual PDF rectangle
  // separately when a single, axis-aligned image is drawn on the entire page.
  function measureNativePdfArtwork(operatorList, view, ops) {
    const unknown = { imageCoverage: null };
    if (!Array.isArray(view) || view.length !== 4 || !view.every(Number.isFinite) ||
        view[2] <= view[0] || view[3] <= view[1] ||
        !Array.isArray(operatorList?.fnArray) || operatorList.fnArray.length > 250000) return unknown;
    const multiply = (a, b) => [
      a[0]*b[0]+a[2]*b[1], a[1]*b[0]+a[3]*b[1],
      a[0]*b[2]+a[2]*b[3], a[1]*b[2]+a[3]*b[3],
      a[0]*b[4]+a[2]*b[5]+a[4], a[1]*b[4]+a[3]*b[5]+a[5]
    ];
    const valid = m => Array.isArray(m) && m.length === 6 && m.every(Number.isFinite);
    let matrix = [1,0,0,1,0,0], area = 0, raster = null, unambiguous = true;
    const composite = new Set([ops.paintImageMaskXObject, ops.paintImageMaskXObjectRepeat,
      ops.paintImageMaskXObjectGroup, ops.paintImageXObjectRepeat, ops.paintInlineImageXObjectGroup]);
    const stack = [];
    for (let i = 0; i < operatorList.fnArray.length; i++) {
      const op = operatorList.fnArray[i], args = operatorList.argsArray?.[i] || [];
      if (composite.has(op)) unambiguous = false;
      if (op === ops.save || op === ops.paintFormXObjectBegin) {
        if (stack.length >= 1000) return unknown;
        stack.push([...matrix]);
        if (op === ops.paintFormXObjectBegin && valid(args[0])) matrix = multiply(matrix, args[0]);
      } else if (op === ops.restore || op === ops.paintFormXObjectEnd) {
        if (!stack.length) return unknown;
        matrix = stack.pop();
      } else if (op === ops.transform) {
        if (!valid(args)) return unknown;
        matrix = multiply(matrix, args);
      } else if (op === ops.paintImageXObject || op === ops.paintInlineImageXObject) {
        const xs = [matrix[4], matrix[0]+matrix[4], matrix[2]+matrix[4], matrix[0]+matrix[2]+matrix[4]];
        const ys = [matrix[5], matrix[1]+matrix[5], matrix[3]+matrix[5], matrix[1]+matrix[3]+matrix[5]];
        const width = Math.max(0, Math.min(view[2], Math.max(...xs)) - Math.max(view[0], Math.min(...xs)));
        const height = Math.max(0, Math.min(view[3], Math.max(...ys)) - Math.max(view[1], Math.min(...ys)));
        if (Number.isFinite(width * height)) area += width * height;
        if (raster || matrix[1] !== 0 || matrix[2] !== 0 || !valid(matrix)) unambiguous = false;
        raster = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
      }
    }
    return { imageCoverage: Math.min(1, area / ((view[2]-view[0])*(view[3]-view[1]))),
      ...(unambiguous && raster && !stack.length ? { raster, view: [...view] } : {}) };
  }

  // Never infer a panel boundary or a letter from this crop. It only identifies
  // a complete plate immediately above its unique, complete, same-page caption.
  function nativePdfArtworkCrop(figure, figures, hint, textContent) {
    const page = positivePageNumber(figure?.pageNumber);
    const samePage = pages => Array.isArray(pages) && pages.length === 1 && pages[0] === page;
    const first = figure?.captionLineEvidence?.[0], line = first?.geometry;
    if (!page || !hint?.documentHash || hint.documentHash !== figure.sourceFingerprint ||
        hint.pageNumber !== page || hint.rotate !== 0 || hint.userUnit !== 1 ||
        figure.sourceKind !== 'pdf-page-caption' || figure.sourceExternal ||
        figure.artworkPageEvidence !== 'caption-anchor-page' ||
        figure.captionComplete !== true || figure.needsReview || first?.pageNumber !== page ||
        !samePage(figure.captionPageNumbers) || !samePage(figure.artworkPageRecommendation) ||
        !samePage(figure.artworkPageNumbers) || line?.orientation !== 0 ||
        ![line.xMin,line.xMax,line.y,line.height].every(Number.isFinite) ||
        line.height <= 0 || line.xMin >= line.xMax ||
        ![hint.raster,hint.view].every(box => Array.isArray(box) && box.length === 4 && box.every(Number.isFinite))) return null;
    const [left,bottom,right,top] = hint.raster, [x0,y0,x1,y1] = hint.view;
    const w = x1-x0, h = y1-y0, width = right-left, height = top-bottom;
    for (const other of figures) {
      if (other === figure) continue;
      if (other.pageNumber === page) return null;
      if (!other.captionPageNumbers?.includes(page)) continue;
      // A previous legend may finish above this plate. Only ignore it when
      // its actual lines are all separated from the image by clear space.
      const lines = other.captionLineEvidence?.filter(item => item.pageNumber === page);
      if (!(other.pageNumber < page) || !other.captionComplete || !lines?.length ||
          !lines.every(item => item.geometry?.orientation === 0 &&
            Number.isFinite(item.geometry.y) && item.geometry.y > top+12)) return null;
    }
    // PDF coordinates start at the bottom of the CropBox. Captions record a
    // baseline, while renderPanelCrop uses normalized, top-left coordinates.
    const gap = bottom - line.y - line.height;
    if (w <= 0 || h <= 0 || left < x0+3 || top > y1-3 || right > x1-3 || bottom < y0+3 ||
        width < w*0.36 || height < h*0.1 || width*height < w*h*0.08 ||
        Math.abs(line.xMin-left) > w*0.15 || line.xMax < left-w*0.05 ||
        gap < 0 || gap > Math.min(20, 2.5*line.height)) return null;
    // A lone bitmap can be just the background of an illustration. Labels,
    // legend keys and vector panels may extend beyond it. Keep the full page
    // for review if there is a separate text layer in or beside this band.
    const items = textContent?.items;
    if (!Array.isArray(items) || !items.length || items.some((item,index) => {
      if (!item?.str?.trim()) return false;
      const box = textItemCoordinate(item,index).pdfRect;
      return !box || (box.right > left-w*0.1 && box.left < right+w*0.1 &&
        box.bottom < top+6 && box.top > bottom-2);
    })) return null;
    const rect = { x: (left-x0-3)/w, y: (y1-top-3)/h, width: (width+6)/w, height: (height+6)/h };
    return { page, pageSize: [w,h], rect, edit: 'raster-1/' + [page,...hint.view,...hint.raster].join('/') };
  }

  // Only accept exact figure bookmarks with a unique, separate image page.
  // Never extrapolate a missing destination from neighbouring figures.
  function nativePdfPlateBookmarks(outline, figures, pages) {
    const byId = new Map(), destinations = new Map();
    const pageMap = new Map(pages.map(page => [page.pageNumber,page]));
    const captionPages = new Set(figures.flatMap(f => f.captionPageNumbers || [f.pageNumber]));
    const pending = Array.isArray(outline) ? [...outline] : [];
    for (let i=0; i<pending.length && i<10000; i++) {
      const node = pending[i], page = node?.pageNumber;
      if (Array.isArray(node?.items)) pending.push(...node.items);
      const title = normalizedInlineText(node?.title || '');
      if (!/^(?:extended data |supplement(?:al|ary) )?fig(?:ure)?\.?\s*S?\s*\d{1,3}\.?$/iu.test(title)) continue;
      const identity = parseCaptionHeader(title);
      if (!identity) continue;
      const id = identity.figureId;
      byId.set(id, byId.has(id) ? null : page);
      destinations.set(page,(destinations.get(page)||0)+1);
    }
    const result = new Map();
    for (const f of figures) {
      const n = byId.get(f.figureId), page = pageMap.get(n);
      if (!page || destinations.get(n)!==1 || captionPages.has(n) || f.sourceExternal) continue;
      const text = nativePdfPageLines(page).filter(l=>!l.furniture).map(l=>l.text).join('').trim();
      if (!text || parseCaptionHeader(text)?.figureId===f.figureId && text.length<30) result.set(f.figureId,n);
    }
    return result;
  }

  function verifyNativePdfPlate(figure, page, hint) {
    if (!page || !hint || hint.pageNumber!==page || hint.imageCoverage < .75 ||
        (figure.sourceFingerprint && hint.documentHash !== figure.sourceFingerprint) ||
        !Number.isFinite(hint.imageCoverage) || !Array.isArray(hint.raster) || !Array.isArray(hint.view) ||
        (figure.captionPageNumbers || [figure.pageNumber]).includes(page) ||
        ['manifest','user-selection'].includes(figure.artworkPageEvidence)) return false;
    const [x,y,r,t] = hint.raster, [left,bottom,right,top] = hint.view;
    const covered = Math.max(0,Math.min(r,right)-Math.max(x,left))*Math.max(0,Math.min(t,top)-Math.max(y,bottom));
    if (!(right>left && top>bottom && r>x && t>y && covered >= .75*(right-left)*(top-bottom))) return false;
    figure.bookmarkedArtworkPage = page;
    figure.artworkPageNumbers = [page];
    figure.artworkPageEvidence = 'verified-page-regions';
    figure.artworkCoverage = 'complete';
    return true;
  }

  function recommendNativePdfFigurePages({ figure, figures = [], pages = [], visualHints = {} }) {
    if ((figure?.artworkPageEvidence === 'user-selection' || figure?.bookmarkedArtworkPage) && Array.isArray(figure.artworkPageNumbers))
      return [...figure.artworkPageNumbers];
    const anchor = positivePageNumber(figure?.pageNumber);
    if (!anchor) return [];
    const pageMap = new Map(pages.map(page => [positivePageNumber(page.pageNumber), page]));
    const captionPages = [...new Set([anchor, ...(figure.captionPageNumbers || [])])]
      .filter(page => positivePageNumber(page) && pageMap.has(page));
    const hasArtwork = page => Number(visualHints[page]?.imageCoverage) >= 0.15;
    const otherCaptionPages = new Set(figures.filter(item => item.figureId !== figure.figureId)
      .flatMap(item => [item.pageNumber, ...(item.captionPageNumbers || [])]));
    const result = captionPages.filter(hasArtwork);
    // A large composite figure can contain thousands of characters in axes
    // and labels. Only relax the text limit for a top-of-page legend, on
    // the immediately preceding page. This is a recommendation, not proof.
    const view = pageMap.get(anchor)?.view, y = figure.captionLineEvidence?.[0]?.geometry?.y;
    const atTop = view && y > view[1]+.85*(view[3]-view[1]);
    for (let pageNumber = anchor - 1; pageNumber >= Math.max(1, anchor - 3); pageNumber--) {
      const page = pageMap.get(pageNumber);
      if (!page || otherCaptionPages.has(pageNumber) || !hasArtwork(pageNumber)) break;
      const lines = nativePdfPageLines(page);
      const textLength = lines.reduce((sum, line) => sum + line.text.length, 0);
      if (textLength > 400) {
        if (atTop && !result.length && pageNumber===anchor-1 && visualHints[pageNumber].imageCoverage>=.25 &&
            lines.filter(l=>l.text.length>48).length<22) result.push(pageNumber);
        break;
      }
      result.push(pageNumber);
    }
    return result.length ? [...new Set(result)].sort((a,b) => a-b).slice(0,4) : [anchor];
  }

  function manifestImage(images, figure, index) {
    if (typeof images === 'function') return images(figure, index);
    if (images instanceof Map) return images.get(figure.figureId) ?? images.get(index);
    if (images && typeof images === 'object') {
      return images[figure.figureId] ?? images[index] ?? null;
    }
    return null;
  }

  function manifestIdentity(figure, index) {
    const parsed = parseCaptionHeader(
      `${String(figure?.figureLabel || '').trim()}. ${String(figure?.caption || '').trim()}`
    );
    if (parsed) return parsed;
    const figureId = String(figure?.figureId || '').trim();
    const extended = /^figure-ed(\d{1,3})$/iu.exec(figureId);
    const ordinary = /^figure-(s?)(\d{1,3})$/iu.exec(figureId);
    const number = Number(figure?.figureNumber) || Number(extended?.[1] || ordinary?.[2]);
    if (!Number.isInteger(number) || number < 1 || number > 999) return null;
    const isSupplemental = figure?.kind === 'supplemental' || figure?.isSupplemental === true ||
      Boolean(ordinary?.[1]);
    const figureSeries = extended ? 'extended-data' : isSupplemental ? 'supplemental' : 'main';
    const figureCode = extended ? `ED${number}` : `${isSupplemental ? 'S' : ''}${number}`;
    return {
      figureNumber: number,
      figureCode,
      figureSeries,
      isSupplemental: figureSeries !== 'main',
      figureId: extended ? `figure-ed${number}` : `figure-${figureCode.toLowerCase()}`,
      figureLabel: extended ? `Extended Data Figure ${number}` : `Figure ${figureCode}`,
      header: '', body: '', hasDelimiter: true, fallbackIndex: index
    };
  }

  function normalizePdfManifestInventory(manifest, images = null) {
    const values = Array.isArray(manifest?.figures) ? manifest.figures.slice(0, 300) : [];
    return values.flatMap((figure, index) => {
      if (!figure || typeof figure !== 'object') return [];
      const identity = manifestIdentity(figure, index);
      if (!identity) return [];
      const pageNumber = positivePageNumber(figure.pageNumber) ||
        positivePageNumber(Number(figure.pageIndex) + 1);
      const pageNumbers = [...new Set((Array.isArray(figure.captionPageNumbers)
        ? figure.captionPageNumbers
        : Array.isArray(figure.pageNumbers) ? figure.pageNumbers : [pageNumber])
        .map(positivePageNumber).filter(Boolean))]
        .sort((a, b) => a - b);
      const explicitArtworkPages = Array.isArray(figure.artworkPageNumbers);
      const artworkPageNumbers = [...new Set((explicitArtworkPages
        ? figure.artworkPageNumbers : [pageNumber])
        .map(positivePageNumber).filter(Boolean))];
      const suppliedImage = manifestImage(images, figure, index);
      const imageElements = Array.isArray(suppliedImage)
        ? suppliedImage.filter(Boolean)
        : suppliedImage?.element ? [suppliedImage.element]
          : suppliedImage && typeof suppliedImage === 'object' && suppliedImage.nodeType === 1
            ? [suppliedImage] : [];
      const caption = normalizedCaption(figure.caption);
      const needsReview = !caption || !pageNumbers.length || !artworkPageNumbers.length;
      return [{
        ...identity,
        caption,
        panelHints: Array.isArray(figure.panelHints)
          ? [...new Set(figure.panelHints.map(value => String(value).toUpperCase())
            .filter(value => /^[A-Z]$/u.test(value)))].slice(0, 26)
          : conservativePanelHints(caption),
        contextParagraphs: [],
        captionElement: null,
        element: null,
        imageElements,
        analysisImages: [],
        imageSource: typeof suppliedImage === 'string' ? suppliedImage
          : String(suppliedImage?.dataUrl || suppliedImage?.url || ''),
        imageAssetPath: String(figure.image?.workspacePath || figure.imageAssetPath || ''),
        imageSha256: String(figure.image?.sha256 || figure.imageSha256 || ''),
        documentOrder: index,
        sourceKind: 'pdf-figure-manifest',
        imageEvidence: 'whole-figure',
        pageNumber: pageNumbers[0] || 0,
        pageNumbers,
        captionPageNumbers: [...pageNumbers],
        artworkPageNumbers,
        artworkPageEvidence: explicitArtworkPages ? 'manifest' : 'caption-anchor-page',
        artworkCoverage: explicitArtworkPages && artworkPageNumbers.length > 0 &&
          figure.artworkCoverage === 'complete' ? 'complete' : 'partial',
        needsReview,
        reviewReasons: [!caption ? 'missing-caption' : '',
          !pageNumbers.length ? 'missing-page-number' : '',
          !artworkPageNumbers.length ? 'missing-artwork-pages' : ''].filter(Boolean),
        boundaryConfidence: needsReview ? 'review' : 'high',
        sourceFingerprint: String(manifest?.documentFingerprint || ''),
        sourceDocumentFingerprint: String(manifest?.documentFingerprint || '')
      }];
    });
  }

  async function createEffectivePdfFigureInventory(input = {}) {
    const figure = input.figure;
    const documentHash = String(input.documentHash || '');
    const sourceRevision = input.sourceRevision;
    if (!/^[a-f0-9]{64}$/u.test(documentHash) || figure?.sourceFingerprint !== documentHash ||
        !/^(?:figure-(?:s|ed)?\d{1,3})$/u.test(figure?.figureId || '') ||
        !(typeof sourceRevision === 'string' && sourceRevision.length > 0 && sourceRevision.length <= 128 ||
          Number.isSafeInteger(sourceRevision) && sourceRevision >= 0)) {
      throw new Error('PDF_EFFECTIVE_INVENTORY_BINDING_INVALID');
    }
    const expectedScope = figure.figureId.startsWith('figure-ed') ? 'extended-data'
      : figure.figureId.startsWith('figure-s') ? 'supplemental' : 'main';
    if (figure.figureSeries !== expectedScope) throw new Error('PDF_EFFECTIVE_INVENTORY_SCOPE_INVALID');
    const digest = async value => Array.from(new Uint8Array(await globalThis.crypto.subtle.digest(
      'SHA-256', new TextEncoder().encode(JSON.stringify(value))))).map(x => x.toString(16).padStart(2, '0')).join('');
    const evidence = Array.isArray(figure.captionLineEvidence) ? figure.captionLineEvidence : [];
    const labels = [...new Set(figure.panelHints || [])];
    if (labels.length > 30 || labels.some(label => !/^[A-Z](?:\d{0,2})?$/u.test(label))) {
      throw new Error('PDF_EFFECTIVE_INVENTORY_PANELS_INVALID');
    }
    const panels = labels.map(label => ({ panelId: `${figure.figureId}:panel:${label}`, label,
      discoveries: evidence.filter(line => captionPanelHints(line.text).panelHints.includes(label))
        .map(line => ({ method: 'caption', pageNumber: line.pageNumber,
          lineStart: line.lineIndex, lineEnd: line.lineIndex, geometry: { ...line.geometry },
          confidence: 'explicit', reviewRequired: false })) }));
    for (const panel of panels) {
      if (!panel.discoveries.length) panel.discoveries.push({ method: 'caption',
        pageNumber: figure.pageNumber, lineStart: null, lineEnd: null,
        confidence: 'unresolved-line', reviewRequired: true });
    }
    let coverage = null;
    let imageDigestKind = 'none';
    let visualAssets = [];
    if (input.visualInventory != null) {
      const context = input.visualContext;
      if (context?.documentHash !== documentHash || context.sourceRevision !== sourceRevision ||
          context.figureId !== figure.figureId ||
          JSON.stringify(context.captionKnownPanels) !== JSON.stringify(labels) ||
          typeof shared.validatePdfFigurePanelInventory !== 'function') {
        throw new Error('PDF_EFFECTIVE_INVENTORY_VISUAL_BINDING_INVALID');
      }
      // The caller must obtain context from current independently verified
      // owner/image/semantic evidence, never from the model's returned binding.
      coverage = shared.validatePdfFigurePanelInventory(input.visualInventory, context);
      imageDigestKind = coverage.version === shared.PDF_FIGURE_PANEL_INVENTORY_SET_VERSION
        ? 'visual-evidence-set' : 'full-figure-image';
      const normalizedContext = shared.normalizePdfFigurePanelInventoryContext(context);
      visualAssets = imageDigestKind === 'visual-evidence-set'
        ? coverage.provenance.imageManifest.map(({pageNumber, imageContentHash}) => ({pageNumber, imageContentHash}))
        : normalizedContext.artworkPageNumbers.length === 1
          ? [{ pageNumber: normalizedContext.artworkPageNumbers[0], imageContentHash: coverage.provenance.imageContentHash }]
          : [];
      if (!visualAssets.length) throw new Error('PDF_EFFECTIVE_INVENTORY_VISUAL_ASSETS_INCOMPLETE');
      for (const marker of coverage.markers.filter(row => row.clarity === 'clear')) {
        let panel = panels.find(row => row.label === marker.label);
        if (!panel) {
          panel = { panelId: `${figure.figureId}:panel:${marker.label}`, label: marker.label, discoveries: [] };
          panels.push(panel);
        }
        panel.discoveries.push({ method: 'visual', pageNumber: marker.pageNumber || context.artworkPageNumbers?.[0] || context.pageNumbers[0],
          lineStart: null, lineEnd: null, confidence: 'clear', reviewRequired: false });
      }
    }
    const result = { version: 'pdf-effective-figure-inventory-v1', documentHash, sourceRevision,
      scope: expectedScope, figureId: figure.figureId,
      provenance: { extractorVersion: 'native-caption-v5',
        captionDigest: await digest({ caption: figure.caption, evidence }),
        semanticContextDigest: coverage?.provenance.semanticContextDigest || '',
        imageContentHash: coverage?.provenance.imageContentHash || '',
        visualEvidenceSetDigest: coverage?.provenance.visualEvidenceSetDigest || '', imageDigestKind,
        visualAssets, visualAssetCoverage: coverage ? 'complete' : 'none' },
      panels, completeness: { captionBoundary: figure.captionComplete === true ? 'complete' : 'partial',
        inventoryCoverage: coverage?.coverageComplete === true ? 'complete' : 'partial',
        artworkCoverage: figure.artworkCoverage === 'complete' ? 'complete' : 'partial',
        analysisResult: 'not-evaluated' },
      reviewReasons: [...new Set([...(figure.reviewReasons || []),
        ...(coverage?.uncertainPanels.length ? ['uncertain-visual-markers'] : [])])] };
    result.inventoryRevision = await digest(result);
    const freeze = value => { if (value && typeof value === 'object') {
      Object.values(value).forEach(freeze); Object.freeze(value);
    } return value; };
    return freeze(result);
  }

  return {
    recoverSupplementalPlateCaptions,
    nativePdfLetteredSentences,
    nativePdfPairedReferences,
    nativePdfCaptionPanelHints: value => captionPanelHints(value).panelHints,
    createEffectivePdfFigureInventory,
    visiblePdfCaptionContent, orderPdfCaptionBlocks,
    linesFromPdfTextContent,
    nativePdfPageLines,
    parseNativePdfFigureCaptionHeader: parseCaptionHeader,
    extractNativePdfFigures,
    measureNativePdfArtwork,
    nativePdfArtworkCrop,
    nativePdfPlateBookmarks, verifyNativePdfPlate,
    recommendNativePdfFigurePages,
    normalizePdfManifestInventory
  };
});
