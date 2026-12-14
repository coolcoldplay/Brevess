
;/* native/core/translation-source.js */
// Translation-only DOM projection. Never rewrite the source or annotation anchors.
(function attach(root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.BrevessTranslationSource = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function factory() {
  'use strict';
  const OMIT = 'script,style,template,noscript,input,textarea,select,button,iframe,object,embed,' +
    'annotation,annotation-xml,[data-sci-plugin-ui],[data-sci-translation],.bv-offline-translation,.es-inline-ifqb,[data-pdf-page-furniture],' +
    '.immersive-translate-target-wrapper,[data-immersive-translate-translation-element-mark="1"]';

  const blockChild = 'p,h1,h2,h3,h4,h5,h6,div,section,article,aside,header,footer,nav,main,' +
    'ul,ol,dl,table,figure,fieldset,details,blockquote,pre';
  const structuredParent = 'ol,ul,dl,table,thead,tbody,tfoot,tr,colgroup,figure,fieldset,details,picture';
  const layoutTracks = /^(?:(?:inline-)?(?:flex|grid|table)|table-(?:row|row-group|header-group|footer-group)|contents)$/;
  const bibliography = '[role="doc-bibliography"],#references,#References,.references,.ref-list,[id^="ref-list"],.c-article-references';
  const referenceTools = '.c-article-references__links,:is(' + bibliography +
    ') :is(.reflinks,.ref-links,.reference__links,.ref-list__links,.ref-actions)';
  const referenceService = /^(?:article|view article|CAS|PubMed(?: Central)?|PMC|Google Scholar|Crossref(?: Full Text)?|DOI|Web of Science|Scopus|Full Text)$/i;
  function isReferenceLookupRow(element) {
    if (element.closest(referenceTools)) return true;
    if (!element.closest(bibliography)) return false;
    if (element.matches('a[href]')) return referenceService.test(element.textContent.trim());
    if (!element.firstElementChild) return false;
    const links = Array.from(element.querySelectorAll('a[href]'));
    if (!links.length || !links.every(link => referenceService.test(link.textContent.trim()))) return false;
    const words = text => text.replace(/[\s|·•,;()[\]]+/gu, '').toLowerCase();
    return words(element.textContent) === words(links.map(link => link.textContent).join(''));
  }
  function translationSlot(source) {
    const view = source.ownerDocument?.defaultView;
    const style = node => view?.getComputedStyle?.(node);
    // Keep the publisher's flex/grid items, native markers and semantic children in place.
    // A flex heading or button often already has a text span next to a decorative icon.
    let lane = source;
    while (lane) {
      const css = style(lane);
      const clipped = Number.parseInt(css?.webkitLineClamp, 10) > 0 ||
        (css?.textOverflow === 'ellipsis' && css.whiteSpace === 'nowrap' && css.overflowX !== 'visible');
      if (clipped) break;
      if (!layoutTracks.test(css?.display)) {
        let before = null;
        // For "intro <ol>…</ol>", keep the translation next to the intro.
        for (let child = lane.lastChild; child; child = child.previousSibling) {
          if (child.nodeType === 1 && child.matches(blockChild)) before = child;
          else if (child.nodeType === 3 ? child.nodeValue.trim() : child.nodeType === 1 && !child.matches(OMIT)) {
            return { parent: lane, before };
          }
        }
        // Some publisher snippet anchors contain only block children; follow the visible snippet.
        return { parent: lane, before: null };
      }
      const prose = Array.from(lane.childNodes).filter(child =>
        (child.nodeType === 3 || (child.nodeType === 1 &&
          !child.matches(OMIT + ',' + blockChild + ',[aria-hidden="true"],[hidden],svg,math'))) &&
        /\p{L}/u.test(child.textContent));
      lane = prose.length === 1 && prose[0].nodeType === 1 ? prose[0] : null;
    }
    // An anonymous flex item or clipped label has no independent text container.
    // Put its translation in normal flow after the group without creating another track.
    let group = source;
    while (group.parentElement && !group.parentElement.matches('html,body') &&
      (group.parentElement.matches(structuredParent) || layoutTracks.test(style(group.parentElement)?.display))) {
      group = group.parentElement;
    }
    if (group.parentElement?.matches('body') && layoutTracks.test(style(group.parentElement)?.display)) {
      // A toolbar can itself be a direct child of a page-wide grid. Use an existing
      // content region so a translation cannot shift the article into the sidebar track.
      const region = Array.from(group.parentElement.children).find(child => child !== group &&
        child.matches('main,article,section,[role="main"]') && !layoutTracks.test(style(child)?.display));
      if (region) return {parent: region, atStart: true};
      return {parent: source, before: null};
    }
    return group.parentElement && !group.matches('html,body')
      ? { parent: group.parentElement, after: group } : { parent: source, before: null };
  }

  const scriptCharacters = {
    sup: ['0123456789+-−=()in', '⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻⁻⁼⁽⁾ⁱⁿ'],
    sub: ['0123456789+-−=()', '₀₁₂₃₄₅₆₇₈₉₊₋₋₌₍₎']
  };
  function scriptNotation(value, script) {
    const [plain, raised] = scriptCharacters[script];
    if ([...value].some(char => raised.includes(char)) && [...value].every(char => raised.includes(char) || /[\s,;–—-]/u.test(char))) return value;
    const chars = [...value].map(char => plain.includes(char) ? raised[plain.indexOf(char)] : char);
    if ([...value].every(char => plain.includes(char) || /[\s,.;:–—]/u.test(char)) && chars.join('') !== value) return chars.join('');
    return (script === 'sup' ? '^' : '_') + '(' + value + ')';
  }
  function includeUnicodeScripts(text, context = []) {
    const explicit = context.slice();
    for (const match of text.matchAll(/[⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻⁼⁽⁾ⁱⁿ]+(?:[,–—-][⁰¹²³⁴⁵⁶⁷⁸⁹]+)*|[₀₁₂₃₄₅₆₇₈₉₊₋₌₍₎]+/gu)) {
      const start = match.index, end = start + match[0].length;
      if (explicit.some(span => span.sourceStart < end && span.sourceEnd > start)) continue;
      context.push({sourceStart:start, sourceEnd:end, text:match[0], displayText:match[0],
        script:scriptCharacters.sub[1].includes(match[0][0]) ? 'sub' : 'sup'});
    }
    return context.sort((a,b) => a.sourceStart-b.sourceStart);
  }
  function sourceNotation(text, context, start = 0, end = text.length) {
    let output = '', cursor = start;
    for (const span of context || []) {
      if (!span.script || span.sourceStart < start || span.sourceEnd > end) continue;
      output += text.slice(cursor,span.sourceStart) + span.displayText; cursor = span.sourceEnd;
    }
    return output + text.slice(cursor,end);
  }
  // Colors are presentation data from this view. Never put them into a provider
  // prompt, checkpoint identity or the source offsets used by annotations.
  function addColor(runs, start, end, color) {
    if (end <= start || !color || color === 'transparent' || /^rgba\([^)]*,\s*0(?:\.0*)?\)$/iu.test(color)) return;
    const last = runs.at(-1);
    if (last && last.end === start && last.color === color) last.end = end;
    else runs.push({start, end, color});
  }
  function sourceAppearance(text, runs, base) {
    if (!runs.length) return;
    const weights = new Map();
    for (const run of runs) weights.set(run.color, (weights.get(run.color) || 0) + run.end - run.start);
    if (!weights.has(base)) base = [...weights].sort((a,b) => b[1] - a[1])[0][0];
    return {text, base, runs:runs.filter(run => run.color !== base)};
  }
  function sliceAppearance(appearance, start, end) {
    if (!appearance) return;
    return {text:appearance.text.slice(start,end), base:appearance.base,
      runs:appearance.runs.filter(run => run.start < end && start < run.end)
        .map(run => ({start:Math.max(start,run.start)-start, end:Math.min(end,run.end)-start, color:run.color}))};
  }
  function referenceLabels(text) {
    const references = [];
    const id = '(?:S?\\d+[A-Z]?|[A-Z])(?![A-Z0-9])';
    const head = new RegExp('(?:\\b(fig(?:ure)?s?|tables?|panels?)\\.?\\s*|(分图|面板|插图|图|表)\\s*)('+id+')','giu');
    const continuation = new RegExp('(?:\\s*(?:[,，、–—−-]|和|及|至|到|与|\\band\\b|\\bto\\b)\\s*)+('+id+')','iyu');
    for (let match; (match=head.exec(text));) {
      const type = /^(?:表|tab)/iu.test(match[1] || match[2]) ? 'table' : /^(?:面板|分图|pan)/iu.test(match[1] || match[2]) ? 'panel' : 'figure';
      let label = match[3], end = head.lastIndex, base = '', prefix = match.index;
      function record() {
        const value = label.toUpperCase();
        const key = type + '/' + (/^[A-Z]$/u.test(value) ? base + value : value);
        references.push({key, prefix, start:end-label.length, end});
        base = value.match(/^S?\d+/u)?.[0] || base;
      }
      record();
      continuation.lastIndex = end;
      for (let next; (next=continuation.exec(text));) {
        prefix = null; label = next[1]; end = continuation.lastIndex; record();
      }
      head.lastIndex = end;
    }
    return references;
  }
  function translatedColors(target, appearance, context) {
    const {text, runs} = appearance;
    const colors = new Array(target.length);
    if (!runs.length) return colors;
    const original = new Array(text.length);
    for (const {start,end,color} of runs) original.fill(color,start,end);
    if (text === target) return original;
    // Source displays generated from a PDF use its real text with scripts encoded.
    if (context?.length && sourceNotation(text,context) === target) {
      let offset = 0, to = 0;
      for (const script of context.filter(s=>s.script)) {
        while (offset < script.sourceStart) colors[to++] = original[offset++];
        offset = script.sourceEnd; to += script.displayText.length;
      }
      while (offset < text.length) colors[to++] = original[offset++];
      return colors;
    }
    // A whole styled sentence can be carried through even if the wording changes.
    const solid = sentenceRanges(text,citationPeriods({text,scientificContext:context})).filter(({start,end}) =>
      original[start] && runs.some(run => run.start <= start && run.end >= end));
    if (solid.length) {
      for (const pair of alignSentences(text,target,citationPeriods({text,scientificContext:context}))) {
        const span = solid.find(span => span.start <= pair.sourceStart && span.end >= pair.sourceEnd);
        if (span) colors.fill(original[span.start],pair.start,pair.end);
      }
    }
    // Terms that survive translation keep their individual glyph colors. The
    // occurrence queues also account for uncolored occurrences of the same term.
    function byOccurrence(from, to, apply) {
      const groups = new Map();
      for (const part of from) {
        if (!groups.has(part.key)) groups.set(part.key,[]);
        groups.get(part.key).push(part);
      }
      const used = new Map();
      for (const part of to) {
        const index = used.get(part.key) || 0, other = groups.get(part.key)?.[index];
        if (other) { used.set(part.key,index+1); apply(other,part); }
      }
    }
    const terms = s => Array.from(s.matchAll(/[A-Za-z\p{Script=Greek}][A-Za-z0-9\p{Script=Greek}‐-]*|\[\d+(?:\s*[,–—-]\s*\d+)*\]/gu),
      m => ({key:m[0].toLowerCase(),start:m.index,end:m.index+m[0].length}));
    byOccurrence(terms(text),terms(target),(from,to) => {
      for (let i=0;i<to.end-to.start;i++) colors[to.start+i] = original[from.start+i];
    });
    byOccurrence(referenceLabels(text),referenceLabels(target),(from,to) => {
      if (from.prefix != null && to.prefix != null) colors.fill(original[from.prefix],to.prefix,to.start);
      // Align the identifier from its right edge for abbreviated panel ranges.
      for (let i=0;i<Math.min(from.end-from.start,to.end-to.start);i++) colors[to.end-1-i] = original[from.end-1-i];
    });
    return colors;
  }
  // Restore notation and colors with inert text nodes. Never render provider HTML.
  function paintScientific(element, text, context, appearance) {
    if (element.style) element.style.color = appearance?.base || '';
    const scripts = (context || []).filter(span => span.script && span.displayText);
    if (!scripts.length && !appearance?.runs.length) { element.textContent = text; return; }
    const doc = element.ownerDocument, fragment = doc.createDocumentFragment();
    const colors = appearance?.runs.length ? translatedColors(text,appearance,scripts) : [];
    function append(target, value, start, palette = colors) {
      for (let i=0;i<value.length;) {
        const color = palette[i+start]; let end = i+1;
        while (end<value.length && palette[end+start] === color) end++;
        if (color) {
          const mark = doc.createElement('span'); mark.style.color = color;
          mark.textContent = value.slice(i,end); target.append(mark);
        } else target.append(value.slice(i,end));
        i = end;
      }
    }
    const byNotation = new Map();
    for (const script of scripts) {
      if (!byNotation.has(script.displayText)) byNotation.set(script.displayText,[]);
      byNotation.get(script.displayText).push(script);
    }
    const escape = value => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const pattern = scripts.length ? new RegExp([...byNotation.keys()].sort((a,b) => b.length-a.length).map(escape).join('|'),'gu') : null;
    const used = new Map(); let offset = 0;
    for (const match of pattern ? text.matchAll(pattern) : []) {
      const before = text.slice(offset,match.index), count = used.get(match[0]) || 0;
      const queue = byNotation.get(match[0]), span = queue[Math.min(count,queue.length-1)], tag = doc.createElement(span.script);
      used.set(match[0],count+1);
      const [plain,raised] = scriptCharacters[span.script];
      const label = [...span.text].map(char => raised.includes(char) ? plain[raised.indexOf(char)] : char).join('');
      const tint = new Array(label.length);
      for (const run of appearance?.runs || []) {
        if (run.start < span.sourceEnd && span.sourceStart < run.end)
          tint.fill(run.color,Math.max(0,run.start-span.sourceStart),Math.min(label.length,run.end-span.sourceStart));
      }
      if (tint[0] && tint.every(color => color === tint[0]) && !tint.includes(undefined)) {
        tag.style.color = tint[0]; tag.textContent = label;
      } else append(tag,label,0,tint);
      const ending = span.script === 'sup' && /^[\d\s,;–—-]+$/u.test(label)
        && before.match(/\S[。！？.!?,，;；:：][”’"')）\]]*\s*$/u);
      if (ending) {
        const cluster = doc.createElement('span');
        cluster.className = 'sci-translation-citation-end';
        append(fragment,before.slice(0,ending.index),offset);
        append(cluster,ending[0],offset+ending.index); cluster.append(tag); fragment.append(cluster);
      } else { append(fragment,before,offset); fragment.append(tag); }
      offset=match.index+match[0].length;
    }
    append(fragment,text.slice(offset),offset);
    element.replaceChildren(fragment);
  }

  function extractSource(target, { allowHiddenRoot = false, textOnly = false, translatedParagraph = false, excludeDescendants = '', allowButtonRoot = false } = {}) {
    const range = target?.startContainer && target?.endContainer ? target : null;
    const root = range ? range.commonAncestorContainer : target;
    if (!root || range?.collapsed) return { text: '', segments: [] };
    const view = (root.ownerDocument || (root.nodeType === 9 ? root : null))?.defaultView;
    const styles = new Map();
    function styleFor(node) {
      if (!styles.has(node)) {
        let style;
        try { style = view?.getComputedStyle?.(node) || node.style || {}; }
        catch { style = node.style || {}; }
        styles.set(node, style);
      }
      return styles.get(node);
    }
    function omitted(node, skipVisibility = false) {
      if (node.nodeType !== 1) return false;
      const readerTranslation = translatedParagraph && node === root && node.matches?.('.sci-bilingual-translation[data-sci-translation]');
      if (!readerTranslation && !(allowButtonRoot && node === root && node.tagName === 'BUTTON') && node.matches?.(OMIT)) return true;
      const role = String(node.getAttribute?.('role') || '').toLowerCase();
      // An open citation preview is still auxiliary content, not paragraph text.
      if (role === 'tooltip' || role === 'dialog' || node.hasAttribute?.('popover')) return true;
      if (skipVisibility) return false;
      if (node.hidden || node.hasAttribute?.('hidden') || node.getAttribute?.('aria-hidden') === 'true') return true;
      const style = styleFor(node);
      return style.display === 'none' || style.visibility === 'hidden' || style.visibility === 'collapse' ||
        style.contentVisibility === 'hidden' || String(style.opacity) === '0';
    }
    // A Range can start inside an auxiliary/hidden node. Its ancestor must not
    // become an escape from the same paragraph-source rules.
    let inlineAncestor = false;
    for (let parent = root.parentElement; parent; parent = parent.parentElement) {
      if (omitted(parent)) return { text: '', segments: [] };
      if (/^(SUP|SUB|MATH)$/i.test(parent.tagName || '')) inlineAncestor = true;
    }
    const pieces = [], stack = [{ node: root, inlineContext: inlineAncestor }];
    const blockDisplays = new Set(['block', 'flow-root', 'list-item', 'flex', 'grid',
      'table', 'table-row', 'table-cell', 'table-caption']);
    function blockBoundary(node, boundary) {
      // This space is a layout boundary, never a range inside a Text node.
      pieces.push({ node, startOffset: null, endOffset: null, value: ' ',
        kind: 'block-boundary', boundary });
    }
    while (stack.length) {
      const frame = stack.pop(), node = frame.node;
      if (frame.boundary) {
        blockBoundary(node, 'after');
        continue;
      }
      if (node.nodeType === 3) {
        if (range && !range.intersectsNode(node)) continue;
        const value = node.nodeValue || '';
        const startOffset = range?.startContainer === node ? range.startOffset : 0;
        const endOffset = range?.endContainer === node ? range.endOffset : value.length;
        if (endOffset > startOffset) pieces.push({ node, startOffset, endOffset, value: value.slice(startOffset, endOffset), kind: 'text' });
        continue;
      }
      if (node.nodeType !== 1 && node.nodeType !== 9 && node.nodeType !== 11) continue;
      // A selection may have the entire article (or PDF viewer) as its common
      // ancestor. Prune unrelated branches before any computed-style lookup.
      if (range && node !== root && node.nodeType === 1 && !range.intersectsNode(node)) continue;
      if (excludeDescendants && node !== root && node.matches?.(excludeDescendants)) continue;
      if (omitted(node, !range && node === root && allowHiddenRoot)) continue;
      if (node.tagName === 'BR') {
        if (!range || range.intersectsNode(node)) pieces.push({ node, startOffset: 0, endOffset: 0, value: ' ', kind: 'break' });
        continue;
      }
      // Keep scientific inline expressions together even if their renderer uses
      // block descendants. Absolutely positioned PDF spans are not block breaks.
      const inlineContext = frame.inlineContext || /^(SUP|SUB|MATH)$/i.test(node.tagName || '');
      const style = node.nodeType === 1 && node !== root && !inlineContext ? styleFor(node) : {};
      const isBlock = node !== root && !inlineContext &&
        style.position !== 'absolute' && style.position !== 'fixed' &&
        (blockDisplays.has(style.display) || /^block\s/u.test(style.display || ''));
      if (isBlock) {
        blockBoundary(node, 'before');
        stack.push({ node, boundary: true });
      }
      const children = node.childNodes || [];
      for (let i = children.length - 1; i >= 0; i--) stack.push({ node: children[i], inlineContext });
    }
    let text = '', pendingSpace = null;
    const segments = [];
    function append(value, origin) {
      const textStart = text.length;
      text += value;
      segments.push({ node: origin.node, startOffset: origin.startOffset, endOffset: origin.endOffset,
        textStart, textEnd: text.length, kind: origin.kind,
        ...(origin.kind === 'block-boundary' ? { boundary: origin.boundary } : {}) });
    }
    for (const piece of pieces) {
      for (const match of piece.value.matchAll(/\s+|\S+/gu)) {
        const value = match[0];
        const origin = piece.kind === 'block-boundary'
          ? { node: piece.node, startOffset: null, endOffset: null, kind: piece.kind, boundary: piece.boundary }
          : { node: piece.node, startOffset: piece.startOffset + match.index,
            endOffset: piece.kind === 'break' ? 0 : piece.startOffset + match.index + value.length, kind: piece.kind };
        if (/^\s/u.test(value)) {
          if (!pendingSpace) pendingSpace = { ...origin,
            kind: ['break', 'block-boundary'].includes(piece.kind) ? piece.kind : 'space' };
        } else {
          if (pendingSpace && text) append(' ', pendingSpace);
          pendingSpace = null;
          append(value, origin);
        }
      }
    }
    if (textOnly) return { text, segments };
    // Keep the original projection and Text-node offsets. The companion is
    // descriptive MathML notation, never a replacement source or anchor.
    const scientificContext = [];
    {
      const groups = new Map();
      for (const segment of segments) {
        let scientific = null;
        for (let node = segment.node?.parentElement; node; node = node.parentElement) {
          const name = (node.localName || node.tagName || '').toLowerCase();
          const align = name === 'span' || name === 'a' ? styleFor(node).verticalAlign : '';
          if (name === 'math') { scientific = node; break; }
          if (!scientific && (name === 'sup' || name === 'sub' || node.dataset?.brevessScript ||
              align === 'super' || align === 'sub')) scientific = node;
          if (node === root) break;
        }
        if (!scientific) continue;
        const group = groups.get(scientific) || { sourceStart: segment.textStart, sourceEnd: segment.textEnd };
        group.sourceEnd = segment.textEnd; groups.set(scientific, group);
      }
      let remaining = 50000;
      function describe(node, depth = 0) {
        if (--remaining < 0 || depth > 200) throw Error('MATH_REPRESENTATION_LIMIT');
        if (node.nodeType === 3) return node.nodeValue || '';
        if (omitted(node)) return '';
        const tag = String(node.localName || node.tagName || '').toLowerCase();
        const children = [...(node.childNodes || [])];
        const parts = children.map(child => describe(child, depth + 1));
        const content = parts.join('');
        const attrs = ['mathvariant','linethickness','notation','accent','accentunder','stretchy','fence','separator',
          'columnspan','rowspan','open','close','separators'].flatMap(name => {
            const value = node.getAttribute?.(name); return value == null ? [] : [`${name}=${value}`];
          });
        if (!attrs.length && ['math','mrow','semantics','mi','mn','mo','mtext','ms'].includes(tag)) return content;
        if (tag === 'mspace' || tag === 'br') return ' ';
        const operands = children.flatMap((child, index) => child.nodeType === 1 && !omitted(child) ? [parts[index]] : []);
        return `${tag}${attrs.length ? '[' + attrs.join(', ') + ']' : ''}(${operands.length ? operands.join('; ') : content})`;
      }
      for (const [node, span] of groups) {
        const raw = text.slice(span.sourceStart, span.sourceEnd);
        // A collapsed leading space can originate inside MathML but belong to
        // surrounding prose. Bind only the mathematical source itself.
        const leading = raw.length - raw.trimStart().length, trailing = raw.length - raw.trimEnd().length;
        span.sourceStart += leading; span.sourceEnd -= trailing;
        const value = text.slice(span.sourceStart, span.sourceEnd);
        if (!value) continue;
        const name = String(node.localName || node.tagName || '').toLowerCase();
        if (name !== 'math') {
          const script = name === 'sub' || node.dataset?.brevessScript === 'sub' || styleFor(node).verticalAlign === 'sub' ? 'sub' : 'sup';
          const previous = scientificContext.at(-1);
          const gap = previous && text.slice(previous.sourceEnd, span.sourceStart);
          if (previous?.script === script && /^[\s,;–—-]*$/u.test(gap) &&
              (!gap || /[,;–—-]/u.test(gap) || /[,;–—-]$/u.test(previous.text) || /^[,;–—-]/u.test(value))) {
            previous.sourceEnd = span.sourceEnd;
            previous.text = text.slice(previous.sourceStart, span.sourceEnd);
            previous.displayText = scriptNotation(previous.text, script);
          } else scientificContext.push({ ...span, text: value, script, displayText: scriptNotation(value, script) });
          continue;
        }
        let displayText;
        try { displayText = describe(node).replace(/\s+/gu, ' ').trim(); }
        catch { displayText = '[MathML representation unavailable]'; }
        if (value && displayText && displayText !== value) scientificContext.push({ ...span, text: value, displayText });
      }
    }
    includeUnicodeScripts(text, scientificContext);
    const colors = [];
    for (const segment of segments) {
      const {node,textStart,textEnd,startOffset,endOffset} = segment;
      if (node.nodeType !== 3 || !node.parentElement) continue;
      const pdfPaint = globalThis.SciLLM?.pdfTextNodeColors?.(node);
      if (pdfPaint) {
        for (const run of pdfPaint) {
          const start = Math.max(startOffset,run.start), end = Math.min(endOffset,run.end);
          if (end > start) addColor(colors,textStart+Math.min(textEnd-textStart,start-startOffset),
            textStart+Math.min(textEnd-textStart,end-startOffset),run.color);
        }
      } else addColor(colors,textStart,textEnd,styleFor(node.parentElement).color);
    }
    const parent = root.nodeType === 1 ? root : root.parentElement;
    const appearance = sourceAppearance(text,colors,parent && styleFor(parent).color);
    return { text, segments, ...(appearance ? {appearance} : {}), ...(scientificContext.length ? {scientificContext:scientificContext.map(
      ({sourceStart,sourceEnd,text,displayText,script}) => ({sourceStart,sourceEnd,text,displayText,...(script ? {script} : {})})
    )} : {}) };
  }
  function paragraphAtPoint(doc, x, y, excluded) {
    const hit = doc.elementFromPoint(x, y);
    if (!hit || hit.closest(excluded)) return null;
    const pdfPage = hit.closest('.pdf-native-page,.pdf-native-text-layer');
    if (pdfPage) {
      const span = doc.elementsFromPoint(x, y).find(node =>
        node.matches?.('.pdf-native-text-layer span') && !node.querySelector('span') && node.textContent.trim());
      if (!span) return null;
      const key = globalThis.SciLLM?.pdfTranslationParagraphKey?.(span);
      return key ? {key, read:() => globalThis.SciLLM.readPdfTranslationParagraph(span)} : null;
    }
    const caret = doc.caretRangeFromPoint?.(x,y);
    const node = caret?.startContainer;
    if (node?.nodeType !== 3 || !node.length || node.parentElement.closest(excluded)) return null;
    // Chromium can return the nearest word for a gutter or a blank margin.
    // Require an actual adjacent glyph under the pointer.
    const glyph = doc.createRange();
    const at = caret.startOffset;
    glyph.setStart(node, Math.max(0, at-1)); glyph.setEnd(node, Math.min(node.length,at+1));
    if (![...glyph.getClientRects()].some(r => x >= r.left-1 && x <= r.right+1 && y >= r.top-1 && y <= r.bottom+1)) return null;
    let block = node.parentElement.closest('p,li,dt,dd,blockquote,figcaption,caption,td,th,pre,h1,h2,h3,h4,h5,h6,[role="paragraph"]');
    if (!block) {
      for (let el = node.parentElement; el && el !== doc.body; el = el.parentElement) {
        if (['block','list-item','flex','grid','flow-root'].includes(doc.defaultView.getComputedStyle(el).display)) { block = el; break; }
      }
      if (!block && node.parentElement === doc.body) block = node;
    }
    if (!block || block.matches?.('article,main,body,html') || block.closest?.(excluded)) return null;
    return {key:block, read() {
      if (!block.isConnected) return null;
      const source = extractSource(block), original = block.textContent;
      return source.text ? {...source, key:block, element:block,
        isCurrent:() => block.isConnected && block.textContent === original} : null;
    }};
  }
  function readSourceText(element, options) { return extractSource(element, {...options, textOnly: true}).text; }
  function readRangeText(range) { return extractSource(range, {textOnly: true}).text; }

  function indexHoverSentences(source) {
    const spans = sentenceRanges(source.text,citationPeriods(source));
    const byNode = new Map();
    for (const part of source.segments) {
      if (part.node.nodeType !== 3) continue;
      if (!byNode.has(part.node)) byNode.set(part.node,[]);
      byNode.get(part.node).push(part);
    }
    function read(span) {
      const {start,end} = span;
      const segments = source.segments.filter(p => p.textStart < end && p.textEnd > start).map(p => ({
        ...p, textStart:Math.max(0,p.textStart-start), textEnd:Math.min(end,p.textEnd)-start,
        startOffset:p.startOffset == null ? null : p.startOffset+Math.max(0,start-p.textStart),
        endOffset:p.endOffset == null ? null : p.endOffset-Math.max(0,p.textEnd-end)
      }));
      const scientificContext = (source.scientificContext || []).filter(p => p.sourceStart >= start && p.sourceEnd <= end)
        .map(p => ({...p,sourceStart:p.sourceStart-start,sourceEnd:p.sourceEnd-start}));
      return {...source, key:span, text:source.text.slice(start,end), segments, scientificContext,
        appearance:sliceAppearance(source.appearance,start,end)};
    }
    return (doc,x,y) => {
      const caret = doc.caretRangeFromPoint?.(x,y);
      const glyph = doc.createRange();
      const hit = (node,offset) => {
        const part = byNode.get(node)?.find(p=>offset >= p.startOffset && offset < p.endOffset);
        if (!part) return null;
        glyph.setStart(node,offset); glyph.setEnd(node,offset+1);
        if (![...glyph.getClientRects()].some(r=>x>=r.left && x<=r.right && y>=r.top && y<=r.bottom)) return null;
        const i = Math.min(part.textEnd-1, part.textStart+offset-part.startOffset);
        const span = spans.find(s=>i>=s.start && i<s.end);
        return span ? {key:span,read:()=>read(span)} : null;
      };
      if (caret) {
        const found = hit(caret.startContainer,caret.startOffset) || hit(caret.startContainer,caret.startOffset-1);
        if (found) return found;
      }
      // PDF.js can paint transparent space over the citation or a transformed glyph.
      for (const el of doc.elementsFromPoint(x,y)) {
        if (!el.matches?.('.pdf-native-text-layer span')) continue;
        const node = el.firstChild;
        if (!byNode.has(node)) continue;
        for (let i=0; i<node.length; i++) {
          const found = hit(node,i);
          if (found) return found;
        }
      }
      return null;
    };
  }

  // Offsets always index the original UTF-16 string, including scientific notation.
  function citationPeriods({text, segments, scientificContext}) {
    const periods = new Map();
    const runs = [...(scientificContext || []).filter(span => span.script === 'sup').map(span => [span.sourceStart, span.sourceEnd])];
    for (const {node, textStart, textEnd} of segments || []) {
      if (node.parentElement?.closest?.('sup,[role="doc-biblioref"],a[href*="#ref" i]')) runs.push([textStart, textEnd]);
    }
    let from = -1, to = -1;
    function remember() {
      if (from < 0) return;
      let p = from - 1;
      while (p >= 0 && /\s/u.test(text[p])) p--;
      if (/[.!?。！？]/u.test(text[p] || '') && /\d/u.test(text.slice(from, to).normalize('NFKC'))) periods.set(p, to);
    }
    for (const [start, end] of runs.sort((a,b) => a[0]-b[0] || b[1]-a[1])) {
      if (!/^[\d\s,;，；–—\-\[\]]+$/u.test(text.slice(start, end).normalize('NFKC'))) continue;
      if (from < 0 || (start > to && !/^[\s,;，；–—-]*$/u.test(text.slice(to, start)))) {
        remember(); from = start; to = end;
      } else to = Math.max(to, end);
    }
    remember();
    return periods;
  }
  function sentenceRanges(text, sourceCitations, base = 0) {
    const spans = [];
    // The question mark in a URL and the periods in a DOI belong to the
    // identifier. Its trailing punctuation still belongs to the sentence.
    const links = text.matchAll(/(?:\bhttps?:\/\/|\bwww\.|\b10\.\d{4,9}\/)[a-z\d.!~*'()_%:/?#[\]@+&=,$;-]+/giu);
    let link = links.next().value;
    let start = 0;
    const add = end => {
      while (start < end && /\s/u.test(text[start])) start++;
      let trimmed = end;
      while (trimmed > start && /\s/u.test(text[trimmed - 1])) trimmed--;
      if (start < trimmed) spans.push({start, end: trimmed});
      start = end;
    };
    for (let i = 0; i < text.length; i++) {
      if (link && i === link.index) {
        const identifier = link[0].replace(/[.!?,;:'")\]]+$/u, '');
        i += identifier.length - 1;
        link = links.next().value;
        continue;
      }
      if (text[i] === '\n' && /^\s*(?:\n|[-•]\s|\(?\d{1,3}[.)、]\s)/u.test(text.slice(i + 1, i + 24))) {
        add(i); start = i + 1; continue;
      }
      if (!'.!?。！？'.includes(text[i])) continue;
      if (text[i] === '.' && !sourceCitations?.has(base + i)) {
        const before = text.slice(Math.max(start, i - 24), i);
        const after = text.slice(i + 1, i + 32);
        // PU.1, NFATc1.2, v1.2.3 and p.Gly12Asp are single tokens in either language.
        // A plain-text citation such as "reported.12,13 Next" can look similar.
        const token = /[a-z\d_-]+$/iu.exec(before)?.[0] || '';
        const numberedReference = /^\d+(?:[,–-]\d+)*(?:\s+[A-Z]|$)/u.test(after) &&
          /^[a-z]{2,}$/u.test(token);
        const numberedItem = i - start < 10 && /^\s*\(?\d{1,3}$/u.test(text.slice(start, i)) && /^\s+\S/u.test(after);
        // A dotted initialism may finish a sentence or modify a proper name.
        const initialism = /(?:\b[A-Z]\.)+[A-Z]$/u.test(before);
        const newSentence = /^\s+(?:The|This|That|These|Those|We|They|It|Our|However|In|Next|Results)\b/u.test(after);
        const initial = /\b[A-Z]$/u.test(before) && /^\s+[A-Za-z]/u.test(after) &&
          !(initialism && newSentence) &&
          !/\b(?:group|cohort|panel|trial|type|class|vitamin|method|case)\s+[A-Z]$/iu.test(before);
        const leadingDecimal = /^\d/u.test(after) && (!before || /[\s(\[=<>≤≥±+−–:-]$/u.test(before));
        if (numberedItem || leadingDecimal || (token && /^[a-z\d]/iu.test(after) && !numberedReference) ||
            /\b(?:figs?|eqs?|refs?|nos?|vol|pp|dr|prof|mr|mrs|ms|vs|cf|e\.g|i\.e|approx|suppl)\s*$/iu.test(before) ||
            (/\b(?:s\.d|s\.e\.m|a\.m|p\.m|u\.s|u\.k)$/iu.test(before) && /^\s*[,;(a-z0-9]/u.test(after)) ||
            (/\bet\s+al$/iu.test(before) && /^\s*[,;(a-z0-9]/u.test(after)) ||
            initial) continue;
      }
      let end = Math.max(i + 1, (sourceCitations?.get?.(base + i) || 0) - base);
      while (end < text.length && /[.!?。！？)）\]”’」』"']/u.test(text[end])) end++;
      // Publishers sometimes put a linked reference immediately after the period.
      const citation = /^(?:(?:\s*\[\s*\d+[\d\s,;–—-]*\])+|[\d⁰¹²³⁴⁵⁶⁷⁸⁹]+(?:[,–-][\d⁰¹²³⁴⁵⁶⁷⁸⁹]+)*(?=\s|$))/u.exec(text.slice(end, end + 96));
      if (citation) end += citation[0].length;
      add(end);
      i = end - 1;
    }
    add(text.length);
    return spans;
  }

  function sentenceAnchors(text) {
    const greek = {alpha:'α', beta:'β', gamma:'γ', delta:'δ', kappa:'κ'};
    const canonical = text.normalize('NFKC').replace(/[‐‑‒–−]/gu, '-')
      .replace(/\b(alpha|beta|gamma|delta|kappa)(?=\b|[-\d])/giu, name => greek[name.toLowerCase()])
      .replace(/(?:\bextended data fig(?:ure)?s?\.?\s*|扩展数据图\s*)(\d+[a-z]?)/giu, ' edfig$1 ')
      .replace(/(?:\bfig(?:ure)?s?\.?\s*|图\s*)(S?\d+[a-z]?)/giu, ' fig$1 ')
      .replace(/(?:\btable\s*|表\s*)(S?\d+[a-z]?)/giu, ' table$1 ')
      .replace(/\b(?:group|cohort)\s+([a-z\d])\b|(?<![a-z\d])([a-z\d])\s*组|组\s*([a-z\d])(?![a-z\d])/giu, (_,a,b,c) => ' group-' + (a||b||c) + ' ')
      .replace(/\bpanel\s+([a-z])\b|(?<![a-z\d])([a-z])\s*面板|面板\s*([a-z])(?![a-z])/giu, (_,a,b,c) => ' panel-' + (a||b||c) + ' ')
      .replace(/(^|[\s(\[=<>≤≥±+−:-])\.(?=\d)/gu, (_, prefix) => prefix + '0.')
      .replace(/(\d)\s+%/gu, '$1%');
    const words = canonical.match(/[\p{Script=Latin}\p{Script=Greek}][\p{Script=Latin}\p{Script=Greek}\d]*(?:[-.][\p{Script=Latin}\p{Script=Greek}\d]+)*|\d+(?:\.\d+)*%?/gu) || [];
    return new Set(words.map(word => word.toLowerCase()).filter(word => word.length > 1 || /\d|\p{Script=Greek}/u.test(word)));
  }

  function alignmentRows(text, spans) {
    return spans.map(({start, end}, index) => {
      const part = text.slice(start, end);
      return {start, end, index, size: Math.max(1, part.replace(/\s/gu, '').length), anchors: sentenceAnchors(part)};
    });
  }

  function anchorOwners(rows) {
    const owners = new Map();
    for (const row of rows) for (const key of row.anchors) {
      if (!owners.has(key)) owners.set(key, []);
      owners.get(key).push(row);
    }
    return owners;
  }

  function anchorWeight(key) {
    if (/^(?:group|panel)-|^(?:fig|table|edfig)s?\d|%$|\d\.\d|[a-z].*\d|\p{Script=Greek}/u.test(key)) return 2.5;
    return /^\d$/u.test(key) ? 0.45 : 1;
  }

  // Only mutually unique evidence may reverse the expected reading order. Repeated
  // terms such as GBM that occur throughout an abstract are not evidence for a swap.
  function uniquePartners(en, enKeys, zhKeys) {
    const votes = new Map();
    for (const [key, left] of enKeys) {
      const right = zhKeys.get(key);
      if (left.length !== 1 || right?.length !== 1) continue;
      const i = left[0].index, j = right[0].index;
      if (!votes.has(i)) votes.set(i, new Map());
      const row = votes.get(i);
      row.set(j, (row.get(j) || 0) + anchorWeight(key));
    }
    const sources = new Map(), targets = new Map();
    for (const [i, row] of votes) for (const [j, weight] of row) {
      if (weight < 1) continue;
      if (!targets.has(j)) targets.set(j, []);
      targets.get(j).push(i);
      if (!sources.has(i)) sources.set(i, []);
      sources.get(i).push(j);
    }
    const pairs = new Map();
    for (const {index:i} of en) {
      const ids = sources.get(i), j = ids?.[0];
      if (ids?.length === 1 && targets.get(j)?.length === 1 && votes.get(i).get(j) >= 2) pairs.set(i, j);
    }
    return pairs;
  }

  function alignSentenceRows(sourceRows, targetRows, enKeys, zhKeys, pairs) {
    const a = sourceRows.slice(), b = targetRows;
    const result = b.map(() => new Set());
    const locked = a.filter(row => pairs.has(row.index));
    // A missing sentence with an unmatched quantitative identifier between two consecutive
    // confirmed translations should not be borrowed by either one.
    const omitted = new Set();
    for (let n = 1; n < locked.length; n++) {
      const left = locked[n - 1], right = locked[n];
      if (pairs.get(right.index) !== pairs.get(left.index) + 1) continue;
      for (let i = left.index + 1; i < right.index; i++) {
        const keys = [...sourceRows[i].anchors].filter(key => anchorWeight(key) >= 2);
        if (keys.length && keys.every(key => !zhKeys.has(key))) omitted.add(i);
      }
    }
    const ordered = locked.slice().sort((x,y) => pairs.get(x.index) - pairs.get(y.index));
    locked.forEach((row,i) => { a[row.index] = ordered[i]; });
    const active = a.filter(row => !omitted.has(row.index));
    const n = active.length, m = b.length;
    if (n === 1 || m === 1) return b.map(() => new Set(active));
    // Bound latency on bibliographies or exports flattened into a single paragraph.
    if (Math.max(n,m) > 600) {
      const byTarget = new Map(locked.map(row => [pairs.get(row.index), row]));
      return b.map((row,j) => new Set([byTarget.get(row.index) || (n === m ? active[j] : null)].filter(Boolean)));
    }
    const maxSourceSpan = Math.min(8, Math.max(4, Math.ceil(n / m) + 1));
    const maxTargetSpan = Math.min(8, Math.max(4, Math.ceil(m / n) + 1));
    const alignmentSteps = [[1,1]];
    for (let u = 2; u <= maxSourceSpan; u++) alignmentSteps.push([u,1]);
    for (let v = 2; v <= maxTargetSpan; v++) alignmentSteps.push([1,v]);
    const sharedWeight = key => {
      const af = enKeys.get(key)?.length, bf = zhKeys.get(key)?.length;
      return af && bf ? anchorWeight(key) / Math.max(af,bf) : 0;
    };
    function groups(rows, maximum) {
      return rows.map((_, start) => {
        const list = [], keys = new Set();
        let size = 0;
        for (const row of rows.slice(start, start + maximum)) {
          size += row.size;
          for (const key of row.anchors) if (sharedWeight(key)) keys.add(key);
          list.push({size, keys: new Set(keys)});
        }
        return list;
      });
    }
    const ratio = b.reduce((sum,row) => sum+row.size,0) / active.reduce((sum,row) => sum+row.size,0);
    const ag = groups(active,maxSourceSpan), bg = groups(b,maxTargetSpan);
    const band = n * m <= 12000 ? m : 18;
    const bounds = Array.from({length:n+1}, (_,i) => ({
      lo: Math.max(0, Math.floor(i*m/n) - band), hi: Math.min(m, Math.ceil(i*m/n) + band)
    }));
    let cells = 0;
    for (const row of bounds) { row.start = cells; cells += row.hi - row.lo + 1; }
    const cell = (i,j) => {
      const row = bounds[i];
      return row && j >= row.lo && j <= row.hi ? row.start + j - row.lo : -1;
    };
    const forward = new Float64Array(cells).fill(Infinity), backward = new Float64Array(cells).fill(Infinity);
    const costs = new Float64Array(cells * alignmentSteps.length).fill(Infinity);
    forward[0] = 0; backward[cell(n,m)] = 0;
    for (let i = 0; i < n; i++) for (let j = bounds[i].lo; j <= Math.min(m-1,bounds[i].hi); j++) {
      const at = cell(i,j);
      if (!Number.isFinite(forward[at])) continue;
      alignmentSteps.forEach(([u,v],k) => {
        const dest = cell(i+u,j+v);
        if (dest < 0) return;
        const l = ag[i][u-1], r = bg[j][v-1];
        let missed = 0;
        for (const key of l.keys) if (!r.keys.has(key)) missed += sharedWeight(key);
        for (const key of r.keys) if (!l.keys.has(key)) missed += sharedWeight(key);
        const cost = Math.abs(Math.log(r.size / (l.size*ratio))) + 0.95*(u+v-2) + Math.min(8,missed);
        costs[at*alignmentSteps.length+k] = cost;
        forward[dest] = Math.min(forward[dest], forward[at]+cost);
      });
    }
    const best = forward[cell(n,m)];
    if (!Number.isFinite(best)) {
      // Extremely different counts: return only matches supported by independent anchors.
      const byTarget = new Map(locked.map(row => [pairs.get(row.index),row]));
      return b.map(row => new Set([byTarget.get(row.index)].filter(Boolean)));
    }
    for (let i = n-1; i >= 0; i--) for (let j = Math.min(m-1,bounds[i].hi); j >= bounds[i].lo; j--) {
      const at = cell(i,j);
      alignmentSteps.forEach(([u,v],k) => {
        const cost = costs[at*alignmentSteps.length+k];
        if (!Number.isFinite(cost)) return;
        const tail = cost + backward[cell(i+u,j+v)];
        backward[at] = Math.min(backward[at], tail);
        // When two placements are nearly tied, include the adjacent candidates.
        if (forward[at] + tail > best + 0.30) return;
        for (let y=j; y<j+v; y++) for (let x=i; x<i+u; x++) result[y].add(active[x]);
      });
    }
    return result;
  }

  // A translator may use a semicolon where the author used a full stop. Only
  // introduce clause boundaries when they bring the two sentence counts closer.
  function comparableClauses(text, spans, otherCount) {
    if (spans.length >= otherCount) return spans;
    const clauses = [];
    for (const span of spans) {
      let start = span.start, depth = 0;
      for (let i = start; i < span.end; i++) {
        const ch = text[i];
        if ('([（【［“「'.includes(ch)) depth++;
        else if (')]）】］”」'.includes(ch)) depth = Math.max(0, depth - 1);
        else if (!depth && (ch === ';' || ch === '；') && i-start >= 4 && span.end-i > 4) {
          clauses.push({start,end:i+1});
          start = i+1;
          while (start < span.end && /\s/u.test(text[start])) start++;
        }
      }
      clauses.push({start,end:span.end});
    }
    return Math.abs(clauses.length-otherCount) < otherCount-spans.length ? clauses : spans;
  }

  function alignSentences(source, target, sourceCitations, sourceOffset = 0, targetCitations, targetOffset = 0) {
    let enSpans = sentenceRanges(source,sourceCitations,sourceOffset);
    const notesInSource = /translator['’]s note|editor['’]s note|译者注|译注|编者注/iu.test(source);
    let zhSpans = sentenceRanges(target, targetCitations, targetOffset).filter(span => notesInSource ||
      !/^\s*[【\[(（]?\s*(?:译者注(?:释)?|译注|编者注|translator['’]s note)\s*[:：】\])）]/iu.test(target.slice(span.start,span.end)));
    enSpans = comparableClauses(source,enSpans,zhSpans.length);
    zhSpans = comparableClauses(target,zhSpans,enSpans.length);
    const en = alignmentRows(source,enSpans), zh = alignmentRows(target,zhSpans);
    if (!en.length || !zh.length) return [];
    const enKeys = anchorOwners(en), zhKeys = anchorOwners(zh);
    const pairs = uniquePartners(en,enKeys,zhKeys);
    const matches = alignSentenceRows(en,zh,enKeys,zhKeys,pairs);
    return zh.flatMap((row,i) => {
      const candidates = [...matches[i]].sort((x,y) => x.index-y.index);
      if (!candidates.length) return [];
      const runs = [];
      let lastIndex = -2;
      for (const match of candidates) {
        if (match.index === lastIndex+1) runs[runs.length-1].end = match.end;
        else runs.push({start:match.start,end:match.end});
        lastIndex = match.index;
      }
      return [{start:row.start,end:row.end,sourceStart:runs[0].start,sourceEnd:runs[runs.length-1].end,
        ...(runs.length > 1 ? {sourceSpans:runs} : {})}];
    });
  }

  // Keep the broader alignments for selection and annotation. A hover cue
  // points to one complete original sentence, even when the translation splits it.
  function hoverSentenceMatches(source, target, matches, citations) {
    const originals = sentenceRanges(source, citations);
    const hoverMatch = (translated, original) => ({
      start: translated.start, end: translated.end, sourceStart: original.start, sourceEnd: original.end
    });
    return matches.flatMap(match => {
      const spans = match.sourceSpans || [{start: match.sourceStart, end: match.sourceEnd}];
      const candidates = originals.filter(row =>
        spans.some(span => span.start < row.end && row.start < span.end));
      if (candidates.length === 1) return [hoverMatch(match, candidates[0])];
      if (!candidates.length) return [];

      // A translator can join two original sentences with a comma. Resolve
      // their clauses using the same terminology, numbers and order as the aligner.
      const clauses = [];
      let start = match.start, depth = 0;
      for (let i = start; i < match.end; i++) {
        const ch = target[i];
        if ('（([【「'.includes(ch)) depth++;
        else if ('）)]】」'.includes(ch)) depth = Math.max(0, depth - 1);
        const comma = ch === ',' && !(/\d/u.test(target[i-1] || '') && /\d/u.test(target[i+1] || ''));
        if (!depth && ('，；;'.includes(ch) || comma) && i + 1 < match.end) {
          clauses.push({start, end: i + 1});
          start = i + 1;
        }
      }
      clauses.push({start, end: match.end});
      const en = alignmentRows(source, candidates), zh = alignmentRows(target, clauses);
      const enKeys = anchorOwners(en), zhKeys = anchorOwners(zh);
      const partners = uniquePartners(en, enKeys, zhKeys);
      const aligned = alignSentenceRows(en, zh, enKeys, zhKeys, partners);
      return clauses.flatMap((clause, index) => {
        const owners = aligned[index];
        if (owners.size === 1) return [hoverMatch(clause, owners.values().next().value)];
        const known = en.find(row => partners.get(row.index) === index);
        return known ? [hoverMatch(clause, known)] : [];
      });
    });
  }

  // A single Range across inline elements could paint a hidden tooltip or a note.
  // Coalesce only adjacent offsets within the same original text node.
  function sourceRanges(document, segments, start, end) {
    const ranges = [];
    let previous;
    for (const part of segments) {
      if (part.textStart >= end) break;
      if (part.textEnd <= start || part.node.nodeType !== 3) continue;
      const left = part.startOffset + Math.max(0, start - part.textStart);
      const right = part.endOffset - Math.max(0, part.textEnd - end);
      if (previous?.endContainer === part.node && previous.endOffset === left) previous.setEnd(part.node, right);
      else {
        previous = document.createRange();
        previous.setStart(part.node, left); previous.setEnd(part.node, right);
        ranges.push(previous);
      }
    }
    return ranges;
  }
  return { extractSource, translationSlot, referenceTools, isReferenceLookupRow, paragraphAtPoint, indexHoverSentences, paintScientific, sourceNotation, sourceAppearance, addColor,
    includeUnicodeScripts, scriptNotation, readSourceText, readRangeText, citationPeriods, sentenceRanges, alignSentences,
    hoverSentenceMatches, sourceRanges };
});


;/* native/literature-radar/enrichment.js */
(function(root){
  'use strict';
  root.BrevessRadarUI={create({store,adapter,service,refresh,notice}){
    const R=root.BrevessRadar,$=id=>document.getElementById(id),client=R.createRadarRuntimeClient();
    const node=(tag,cls,text)=>{const e=document.createElement(tag);if(cls)e.className=cls;if(text!==undefined)e.textContent=text;return e;};
    let selected=null,revision=null,viewKey='',activeRun=null,queryEpoch=0,queryJob=null,scoring=null,altTarget=null;
    const targets=new WeakMap();
    const opened=new Set(),hiddenTranslations=new Set(),translationJobs=new Map();
    const status=(id,text)=>{$(id).textContent=text;};
    const errorText=e=>e?.message||'操作未完成，请稍后重试。';
    const op=()=>`radar-ai-${crypto.randomUUID()}`;
    const currentSpec=()=>R.radarScoringRange({description:$('score-description').value,startDay:$('score-start').value,endDay:$('score-end').value});
    const currentRun=()=>revision?.aiRuns?.find(r=>r.key===activeRun);
    function scoreFor(paper){const r=currentRun()?.results?.[paper.id];return r?.sourceFingerprint===R.radarSourceFingerprint(paper)?r:null;}
    function updateCount(){
      if(!revision)return;let candidates=[];try{candidates=R.radarScoringCandidates(revision.articles,currentSpec());}catch{}
      const available=candidates.filter(p=>p.abstractStatus==='ready').length,unknown=revision.articles.filter(p=>!p.createdDay).length;
      status('score-count',`所选范围 ${candidates.length} 篇 · 可评分 ${available} 篇 · 摘要待补齐或无摘要 ${candidates.length-available} 篇${unknown?` · ${unknown} 篇入库日期未知，未纳入`:''}。仅对本版本已扫描文献评分。`);
      $('score-papers').disabled=!!scoring||!available;
    }
    async function rememberView(){if(!selected||!revision)return;const id=selected.id,version=revision.number,spec={description:$('score-description').value,startDay:$('score-start').value,endDay:$('score-end').value,key:activeRun,sort:$('paper-sort').value==='relevance'?'relevance':'time'};await store.transact(s=>{const v=store.find(s,id).revisions.find(v=>v.number===version);if(v)v.scoreView=spec;});}
    function prepare(radar,version,state){
      selected=radar;revision=version;const key=`${radar.id}:${version.number}`;
      if(key!==viewKey){
        if(scoring)stopScoring();for(const job of translationJobs.values())job.provider?.destroy();translationJobs.clear();
        viewKey=key;const view=version.scoreView||{},days=version.articles.map(p=>p.createdDay).filter(Boolean).sort();
        $('score-description').value=view.description||'';$('score-start').value=view.startDay||days[0]||R.radarDay(Date.now()-29*R.DAY);
        $('score-end').value=view.endDay||days.at(-1)||R.radarDay(Date.now());activeRun=view.key||null;$('paper-sort').value=view.sort||'time';
        status('score-status','');
      }
      const menu=$('score-history');menu.replaceChildren(new Option('选择已保存的评分任务',''));
      for(const run of [...(version.aiRuns||[])].reverse()){const completed=Object.values(run.results||{}).filter(r=>r.status==='ready').length;menu.append(new Option(`${run.description.slice(0,34)} · ${run.startDay}—${run.endDay} · ${completed} 篇`,run.key));}
      menu.value=activeRun||'';
      const run=currentRun();status('score-model',run?`当前结果来自已保存任务 · 模型：${run.route?.model||run.route?.name||'语义查找配置'} · 分数表示相关性，不是概率。`:'尚未选择评分任务；分数不会自动生成。');
      const supports=p=>(p.sourceRecords||[{...p,source:p.source||selected.source}]).some(r=>r.source==='pubmed');
      const count=version.articles.filter(p=>supports(p)&&!['ready','missing'].includes(p.abstractStatus)).length;
      $('backfill-abstracts').hidden=!version.articles.some(supports);
      $('backfill-abstracts').disabled=!!(state.active?.expiresAt>Date.now())||!count;status('backfill-abstracts',count?`补齐摘要（${count}）`:'摘要已补齐');
      updateCount();
    }
    // Use the same offsets as radarAbstractText, including section prefixes
    // and blank lines. Matching is local and runs only for expanded abstracts.
    function pairAbstract(block,source,translation){
      const api=root.BrevessTranslationSource;
      if(!api || block.dataset.aligned) return;
      const matches=api.alignSentences(source,translation);
      const pairs=api.hoverSentenceMatches(source,translation,matches);
      const groups=new Map(), originals=new Map();
      for(const pair of pairs) originals.set(pair.sourceStart,pair);
      function wrap(paragraphs,ranges){
        let offset=0, index=0;
        for(const p of paragraphs){
          const walker=document.createTreeWalker(p,NodeFilter.SHOW_TEXT);
          const nodes=[];
          while(walker.nextNode()) nodes.push(walker.currentNode);
          for(const text of nodes){
            const end=offset+text.length, fragment=document.createDocumentFragment();
            let cursor=offset;
            while(index<ranges.length && ranges[index].start<end){
              const {start,end:stop,id}=ranges[index];
              if(stop>cursor){
                if(start>cursor) fragment.append(text.data.slice(cursor-offset,start-offset));
                const span=node('span','radar-sentence',text.data.slice(Math.max(start,cursor)-offset,stop-offset));
                span.dataset.pair=id;
                if(!groups.has(id)) groups.set(id,[]);
                groups.get(id).push(span);
                fragment.append(span);
                cursor=Math.min(stop,end);
              }
              if(stop>end) break;
              index++;
            }
            if(cursor<end) fragment.append(text.data.slice(cursor-offset));
            text.replaceWith(fragment);
            offset=end;
          }
          offset+=2;
        }
      }
      wrap(block.querySelectorAll('.abstract-original p'),[...originals.values()].map(p=>({
        start:p.sourceStart,end:p.sourceEnd,id:p.sourceStart
      })).sort((a,b)=>a.start-b.start));
      wrap(block.querySelectorAll('.translation-zh p'),pairs.map(p=>({start:p.start,end:p.end,id:p.sourceStart})));
      let active;
      function highlight(id){
        if(active===id)return;
        for(const span of groups.get(active)||[])span.classList.remove('is-paired');
        active=id;
        for(const span of groups.get(active)||[])span.classList.add('is-paired');
      }
      block.addEventListener('pointerover',event=>{
        if(event.pointerType!=='touch')highlight(Number(event.target.dataset.pair));
      });
      block.addEventListener('pointerleave',()=>highlight());
      block.dataset.aligned='true';
    }
    function bilingual(original,paper,part){
      const key=`${viewKey}:${paper.id}:${part}`,source=part==='title'?paper.title:R.radarAbstractText(paper);
      const block=node('div','bilingual-block');block.dataset.translationPart=part;block.dataset.pmid=paper.id;block.tabIndex=0;
      const hint='按 Alt / Option 显示或隐藏中文对照';
      block.setAttribute('aria-label',root.SciLLM?.translateInterfaceText?.(hint)||hint);
      block.setAttribute('translate','no');
      block.append(original);
      const saved=paper.translations?.[part];
      let toggle;
      if(saved?.sourceText===source && typeof saved?.translatedText==='string' && saved.translatedText.trim()){
        const zh=node('div','translation-zh');
        zh.lang='zh-CN';
        zh.append(node('p','',saved.translatedText));
        block.append(zh);
        toggle=()=>{
          const visible=!hiddenTranslations.has(key);
          block.classList.toggle('has-translation',visible);
          zh.hidden=!visible;
          if(part==='abstract' && visible && block.closest('details')?.open)pairAbstract(block,source,saved.translatedText);
        };
        toggle();
      }
      targets.set(block,{key,source,paper:{...paper,source:paper.source||selected.source},part,id:selected.id,revision:revision.number,toggle});
      return block;
    }
    function decorate(article,paper){
      article.dataset.pmid=paper.id;const title=article.querySelector('h3'),afterTitle=title.nextSibling;
      article.insertBefore(bilingual(title,paper,'title'),afterTitle);
      const abstract=node('details','paper-abstract'),key=`${viewKey}:${paper.id}`;abstract.open=opened.has(key);
      const labels={ready:'摘要',missing:'来源未提供摘要',error:'摘要获取失败 · 可补齐重试'};
      abstract.append(node('summary','',labels[paper.abstractStatus]||'摘要待补齐'));
      if(paper.abstractStatus==='ready'){
        const original=node('div','abstract-original');for(const s of paper.abstractSections||[]){const p=node('p');if(s.label)p.append(node('strong','',s.label+': '));p.append(document.createTextNode(s.text));original.append(p);}
        const block=bilingual(original,paper,'abstract');
        abstract.append(block);
        const update=targets.get(block).toggle;
        if(update){
          if(abstract.open)update();
          abstract.addEventListener('toggle',()=>{if(abstract.open)update();});
        }
        if(paper.abstractCopyright)abstract.append(node('small','copyright',paper.abstractCopyright));
      }else abstract.append(node('p','hint',paper.abstractStatus==='missing'?'来源记录没有摘要，未生成替代内容。':'点击“补齐摘要”获取 PubMed 原文；此操作不调用 AI。'));
      abstract.addEventListener('toggle',()=>{if(abstract.open)opened.add(key);else opened.delete(key);});article.insertBefore(abstract,article.querySelector('.paper-footer'));
      const result=scoreFor(paper),score=node('div','relevance-result');
      if(result?.status==='ready'){const color=R.radarScoreColor(result.score);score.style.backgroundColor=color.css;score.append(node('strong','',`相关性 ${result.score}/100`),node('span','',result.reason));}
      else if(currentRun()){const messages={'missing-abstract':'未评分 · 来源无摘要','abstract-unavailable':'未评分 · 摘要待补齐',error:`评分失败 · ${result?.errorCode||''}`,cancelled:'已停止 · 可继续评分',pending:'评分中…'};score.textContent=messages[result?.status]||'未评分 · 不在此任务范围或内容已更新';}
      if(score.textContent)article.insertBefore(score,abstract);
    }
    function compare(a,b){
      if($('paper-sort').value==='relevance'){const x=scoreFor(a),y=scoreFor(b),av=x?.status==='ready'?x.score:-1,bv=y?.status==='ready'?y.score:-1;if(av!==bv)return bv-av;}
      return R.radarPaperTime(b)-R.radarPaperTime(a)||b.id.localeCompare(a.id,'en',{numeric:true});
    }
    async function translate(target){
      if(!target.source || translationJobs.has(target.key))return;
      if(target.toggle){
        if(hiddenTranslations.has(target.key))hiddenTranslations.delete(target.key);else hiddenTranslations.add(target.key);
        target.toggle();
        return;
      }
      const job={};
      translationJobs.set(target.key,job);
      let provider;
      try {
      const binding=await R.radarTranslationBinding(target.id,target.revision,target.paper,target.part);
      if(translationJobs.get(target.key)!==job)return;
      const wrap=request=>client.request({type:'RADAR_TRANSLATION',request});
      const bridge={getRoute:(taskId,documentBinding)=>wrap({type:'TRANSLATION_TASK_ROUTE_GET',taskId,documentBinding}),translate:wrap,
        getReceipt:request=>wrap({...request,type:'TRANSLATION_RECEIPT_GET'}),cancel:(operationId,documentBinding,taskId)=>wrap({type:'LLM_CONTROL_OPERATION',operationId,documentBinding,taskId,command:'cancel'})};
      const T=root.BrevessLocalTranslator;if(!T){notice('翻译组件尚未载入。');return;}
      provider=T.createTaskProvider({taskId:'full_text_translation',localProvider:T.createProvider(),bridge,captureIdentity:()=>binding,isCurrent:()=>viewKey===`${target.id}:${target.revision}`});
      job.provider=provider;notice('正在检查当前原文翻译配置…');
        const available=await provider.availability(),signature=provider.getState().engineSignature;
        const paper=(await store.get(target.id)).revisions.find(v=>v.number===target.revision)?.articles.find(p=>p.id===target.paper.id),saved=paper?.translations?.[target.part];
        if(saved?.sourceText===target.source&&saved.engineSignature===signature){
          hiddenTranslations.delete(target.key);
          notice('已切换缓存的中文对照。');await refresh(true);return;
        }
        if(available==='unavailable')throw new Error('当前配置为浏览器本地翻译，但本浏览器暂不可用；可在模型设置中选择原文翻译服务。');
        await provider.initialize();notice('正在翻译所指向的'+(target.part==='title'?'标题':'摘要')+'…');
        const translatedText=await provider.translate(target.source,{sourceKey:`radar:${target.part}`});
        if(typeof translatedText!=='string'||!translatedText.trim())throw Error('翻译未返回内容，请重试。');
        await store.transact(state=>{const p=store.find(state,target.id).revisions.find(v=>v.number===target.revision)?.articles.find(p=>p.id===target.paper.id);
          if(!p||(target.part==='title'?p.title:R.radarAbstractText(p))!==target.source)throw R.radarError('RADAR_AI_STALE');
          p.translations||={};p.translations[target.part]={sourceText:target.source,translatedText,engineSignature:signature,at:Date.now()};});
        hiddenTranslations.delete(target.key);notice('中文对照已保存。');await refresh(true);
      }catch(e){if(translationJobs.get(target.key)===job)notice(errorText(e));}
      finally{provider?.destroy();if(translationJobs.get(target.key)===job)translationJobs.delete(target.key);}
    }
    const typing=e=>e.target?.closest?.('input,textarea,select,[contenteditable="true"]');
    // A hover in the embedded radar does not transfer keyboard focus out
    // of the workbench. Handle the same shortcut in either focused document.
    function shortcutTarget(e){
      if(e.ctrlKey || e.metaKey || e.shiftKey || e.isComposing || e.getModifierState?.('AltGraph') || typing(e))return null;
      if(e.currentTarget!==document && !window.frameElement?.matches(':hover'))return null;
      const block=document.querySelector('.bilingual-block:hover') ||
        (e.currentTarget===document && document.activeElement?.closest('.bilingual-block'));
      return targets.get(block);
    }
    function down(e){
      if(e.key!=='Alt'){altTarget=null;return;}
      if(!e.repeat)altTarget=shortcutTarget(e);
      if(altTarget)e.preventDefault();
    }
    function up(e){
      if(e.key!=='Alt')return;
      const target=altTarget;altTarget=null;
      if(target && shortcutTarget(e)===target){e.preventDefault();void translate(target);}
    }
    const host=window.frameElement?.id==='literature-radar-frame'?window.parent.document:null;
    function bindShortcuts(){
      for(const doc of [document,host]){
        doc?.addEventListener('keydown',down);
        doc?.addEventListener('keyup',up);
      }
    }
    bindShortcuts();
    window.addEventListener('pageshow',bindShortcuts);
    window.addEventListener('pagehide',()=>{
      host?.removeEventListener('keydown',down);host?.removeEventListener('keyup',up);
      altTarget=null;
    });
    window.addEventListener('blur',()=>{altTarget=null;});
    function editorOpened(query){queryEpoch++;cancelQuery();$('query-need').value=query||'';$('query-candidate').value='';$('query-candidate-area').hidden=true;status('query-ai-status','');}
    function cancelQuery(){if(queryJob){void client.request({type:'RADAR_AI_CANCEL',operationId:queryJob}).catch(()=>{});queryJob=null;}$('generate-query').disabled=false;}
    $('source').addEventListener('change',()=>{queryEpoch++;cancelQuery();$('query-candidate-area').hidden=true;});
    $('editor').addEventListener('close',()=>{queryEpoch++;cancelQuery();});
    $('cancel-query-ai').addEventListener('click',()=>{queryEpoch++;cancelQuery();status('query-ai-status','已停止生成；已完成的候选与人工编辑保留，尚未保存。');});
    $('generate-query').addEventListener('click',async()=>{
      const input=$('query-need').value.trim();if(!input){status('query-ai-status','请填写研究需求或已有检索式。');return;}
      const epoch=++queryEpoch,operationId=op();queryJob=operationId;$('generate-query').disabled=true;status('query-ai-status','正在使用全局默认模型生成候选检索式…');
      try{const route=await client.request({type:'RADAR_AI_ROUTE',kind:'query'});if(epoch!==queryEpoch)return;
        const controller=window.R21RadarQueries,rows=controller?controller.values():[{source:$('source').value,query:$('query').value}],generation=controller?.epoch;let completed=0;const failures=[];
        for(const row of rows){if(epoch!==queryEpoch)return;const requestId=op();queryJob=requestId;status('query-ai-status','正在为 '+R.RADAR_SOURCES[row.source].name+' 生成检索式…');
          try{const result=await client.request({type:'RADAR_AI_QUERY',input,source:row.source,operationId:requestId,expectedEngineSignature:route.engineSignature});if(epoch!==queryEpoch)return;
            if(controller){if(!controller.candidate(row.source,result.query,row.query,generation)){failures.push(R.RADAR_SOURCES[row.source].name+'：输入已变化，保留人工内容');continue;}}
            else {$('query-candidate').value=result.query;$('query-candidate-area').hidden=false;}completed++;
          }catch(error){if(epoch!==queryEpoch)return;failures.push(R.RADAR_SOURCES[row.source].name+'：'+errorText(error));}
        }
        status('query-ai-status','已生成 '+completed+' / '+rows.length+' 个来源检索式；可逐项编辑后保存。'+failures.join('；'));status('query-validation','尚未保存或扫描。');
      }catch(e){if(epoch===queryEpoch)status('query-ai-status',errorText(e));}finally{if(epoch===queryEpoch){queryJob=null;$('generate-query').disabled=false;}}
    });
    $('validate-query').addEventListener('click',async()=>{const query=$('query-candidate').value,epoch=queryEpoch;
      try{R.validateRadarQuery(query);status('query-validation','正在读取 PubMed 解析反馈…');const result=await adapter.previewQuery(query);
        if(epoch!==queryEpoch||query!==$('query-candidate').value)return;
        status('query-validation',`${result.errors.length?'PubMed 错误：'+result.errors.join('；'):`PubMed 命中 ${result.count} 篇。`}${result.warnings.length?' 提示：'+result.warnings.join('；'):''}\n解析：${result.queryTranslation}\n可解析不代表符合研究意图，请人工检查候选。`);
      }catch(e){if(epoch===queryEpoch)status('query-validation',errorText(e));}});
    $('apply-query').addEventListener('click',()=>{try{$('query').value=$('source').value==='pubmed'?R.validateRadarQuery($('query-candidate').value):$('query-candidate').value.trim();$('query').dispatchEvent(new Event('input'));status('query-ai-status','候选已应用到检索框，尚未保存或扫描。');}catch(e){status('query-validation',errorText(e));}});
    $('backfill-abstracts').addEventListener('click',async()=>{
      if(!selected||!revision)return;const id=selected.id,version=revision.number;$('backfill-abstracts').disabled=true;
      try{const result=await service.backfillAbstracts(id,version,{onProgress:p=>notice(`摘要补齐 ${p.completed}/${p.total}，失败 ${p.errors} 篇。`)});notice(`摘要补齐完成：处理 ${result.completed} 篇，失败 ${result.errors} 篇。未改变新增计数。`);}catch(e){notice(errorText(e));}finally{await refresh(true);}
    });
    for(const id of ['score-description','score-start','score-end'])$(id).addEventListener('input',()=>{activeRun=null;updateCount();void refresh(true);});
    $('paper-sort').addEventListener('change',()=>{
      if(window.BrevessJournalMetrics?.isOrder($('paper-sort').value))void refresh(true);
      else void rememberView().then(()=>refresh(true));
    });
    $('score-history').addEventListener('change',()=>{activeRun=$('score-history').value||null;const run=currentRun();if(run){$('score-description').value=run.description;$('score-start').value=run.startDay;$('score-end').value=run.endDay;}void rememberView().then(()=>refresh(true));});
    function scoringControls(busy){for(const id of ['score-description','score-start','score-end','score-history'])$(id).disabled=busy;$('stop-scoring').disabled=!busy;updateCount();}
    function stopScoring(){if(!scoring)return;scoring.stopped=true;if(scoring.operationId)void client.request({type:'RADAR_AI_CANCEL',operationId:scoring.operationId}).catch(()=>{});status('score-status','已请求停止；正在收尾，已完成结果保留。');}
    $('relevance-panel').addEventListener('toggle',async()=>{
      if(!$('relevance-panel').open)return;
      try{const result=await client.request({type:'RADAR_AI_ROUTE',kind:'relevance'});
        status('live-score-route','评分模型 · '+(result.route?.model||result.route?.name||'已就绪'));
      }catch(error){status('live-score-route',error.code==='NO_USABLE_PROFILE'?'需要支持语义判定的模型（TypeSafe JEV）':errorText(error));}
    });
    $('stop-scoring').addEventListener('click',stopScoring);
    $('score-papers').addEventListener('click',async()=>{
      if(scoring||!selected||!revision)return;let spec;try{spec=currentSpec();}catch(e){status('score-status',errorText(e));return;}
      const job={id:selected.id,revision:revision.number,stopped:false,operationId:null};scoring=job;scoringControls(true);
      const candidates=R.radarScoringCandidates(revision.articles,spec);let completed=0,failed=0,cached=0;
      try{const route=await client.request({type:'RADAR_AI_ROUTE',kind:'relevance'});activeRun=await R.radarScoringRunKey(spec,route.engineSignature);await rememberView();status('score-status',`模型：${route.route?.model||route.route?.name||'语义查找配置'} · 逐篇评分中…`);
        for(const paper of candidates){if(job.stopped||viewKey!==`${job.id}:${job.revision}`)break;job.operationId=op();
          try{const receipt=await client.request({type:'RADAR_AI_SCORE',id:job.id,revision:job.revision,pmid:paper.id,description:spec.description,startDay:spec.startDay,endDay:spec.endDay,operationId:job.operationId,expectedEngineSignature:route.engineSignature});
            activeRun=receipt.runKey;if(receipt.result.status==='ready')completed++;if(receipt.cached)cached++;
          }catch(e){if(job.stopped)break;failed++;if(['AUTH_INVALID','QUOTA_EXHAUSTED','RADAR_AI_ROUTE_CHANGED','CAPABILITY_MISMATCH','LLM_NOT_READY','RADAR_AI_UNAVAILABLE'].includes(e.code))throw e;}
          finally{job.operationId=null;}
          if(viewKey===`${job.id}:${job.revision}`){await rememberView();await refresh(true);status('score-status',`已评分 ${completed} 篇 · 复用 ${cached} 篇 · 失败 ${failed} 篇。`);}
        }
        if(viewKey===`${job.id}:${job.revision}`)status('score-status',`${job.stopped?'已停止，可继续':'本轮完成'}：评分 ${completed} 篇，复用 ${cached} 篇，失败 ${failed} 篇。无摘要不计分；分值表示相关性，不是准确率。`);
      }catch(e){if(viewKey===`${job.id}:${job.revision}`)status('score-status',errorText(e));}
      finally{if(scoring===job){scoring=null;scoringControls(false);}await refresh(true);}
    });
    window.addEventListener('pagehide',()=>{cancelQuery();stopScoring();for(const job of translationJobs.values())job.provider?.destroy();translationJobs.clear();});
    return {prepare,decorate,compare,scoreFor,editorOpened,isRelevanceSort:()=>$('paper-sort').value==='relevance'};
  }};
})(globalThis);


;/* native/core/literature-radar-trend.js */
(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;Object.assign(root.BrevessRadar ||= {},api);})(globalThis,()=>{
  'use strict';
  const DAY=86400000,valid=value=>typeof value==='number'&&Number.isFinite(value)&&value>0&&value<=8640000000000000;
  function radarTrend(revision={}) {
    const papers=new Map();
    for(const paper of revision.articles||[]) {
      if(!paper?.id)continue;
      const previous=papers.get(paper.id);
      if(!previous||valid(paper.firstSeenAt)&&(!valid(previous.firstSeenAt)||paper.firstSeenAt<previous.firstSeenAt))papers.set(paper.id,paper);
    }
    const dated=[...papers.values()].filter(p=>valid(p.firstSeenAt)),undated=papers.size-dated.length;
    const timestamps=dated.map(p=>p.firstSeenAt);
    if(valid(revision.baselineAt))timestamps.push(revision.baselineAt);
    if(valid(revision.lastSuccessAt))timestamps.push(revision.lastSuccessAt);
    if(!timestamps.length)return {points:[],total:0,newTotal:0,undated,bucketDays:1};
    const first=Math.floor(timestamps.reduce((a,b)=>Math.min(a,b),Infinity)/DAY),last=Math.floor(timestamps.reduce((a,b)=>Math.max(a,b),0)/DAY);
    const bucketDays=Math.max(1,Math.ceil((last-first+1)/180)),points=Array.from({length:Math.ceil((last-first+1)/bucketDays)},(_,i)=>({
      startDay:new Date((first+i*bucketDays)*DAY).toISOString().slice(0,10),endDay:new Date(Math.min(last,first+(i+1)*bucketDays-1)*DAY).toISOString().slice(0,10),newCount:0,discovered:0,cumulative:0
    }));
    for(const paper of dated){const point=points[Math.floor((Math.floor(paper.firstSeenAt/DAY)-first)/bucketDays)];point.discovered++;if(!paper.isBaseline)point.newCount++;}
    let cumulative=0;for(const point of points){cumulative+=point.discovered;point.cumulative=cumulative;}
    return {points,total:cumulative,newTotal:points.reduce((n,p)=>n+p.newCount,0),undated,bucketDays};
  }
  return {radarTrend};
});


;/* native/literature-radar/trend.js */
(function(root){
  'use strict';
  const NS='http://www.w3.org/2000/svg',R=root.BrevessRadar,T=value=>root.SciLLM?.translateInterfaceText?.(value)||value;
  R.renderRadarTrend=function(container,revision,mode='cumulative'){
    const doc=container.ownerDocument,data=R.radarTrend(revision),key=mode==='new'?'newCount':'cumulative',label=T(mode==='new'?'新增文献':'累计文献');
    const text=(tag,value,className)=>{const node=doc.createElement(tag);node.textContent=value;if(className)node.className=className;return node;};
    container.replaceChildren();container.dataset.mode=mode;container.dataset.total=data.total;container.dataset.newTotal=data.newTotal;
    const compact=data.total===0||data.points.length<=1;container.closest('.radar-trend')?.classList.toggle('trend-compact',compact);
    if(compact){container.append(text('p',T(data.undated?'旧记录缺少首次发现时间，暂无法绘制趋势。':data.total===0?'尚无文献，暂不绘制趋势。':'单个日期暂不绘制趋势。'),'hint'));return;}
    const summary=text('p',`${label} · ${mode==='new'?data.newTotal:data.total} ${T('篇')}`,'trend-summary');container.append(summary);
    if(!data.points.length){container.append(text('p',T(data.undated?'旧记录缺少首次发现时间，暂无法绘制趋势。':'首次检查成功后显示文献趋势。'),'hint'));return;}
    const svg=doc.createElementNS(NS,'svg');svg.setAttribute('viewBox','0 0 760 260');svg.setAttribute('role','img');svg.setAttribute('tabindex','0');svg.setAttribute('aria-label',T('文献发现趋势；左右方向键查看各时间段'));
    const node=(tag,attrs,value)=>{const child=doc.createElementNS(NS,tag);for(const [name,v]of Object.entries(attrs))child.setAttribute(name,String(v));if(value!==undefined)child.textContent=value;svg.append(child);return child;};
    node('title',{},label);const high=Math.max(1,...data.points.map(p=>p[key])),step=Math.max(1,Math.ceil(high/4)),top=step*4;
    const left=55,right=740,bottom=214,y=value=>bottom-value/top*180,x=i=>data.points.length===1?(left+right)/2:left+i/(data.points.length-1)*(right-left);
    for(let i=0;i<=4;i++){const value=i*step;node('line',{x1:left,y1:y(value),x2:right,y2:y(value),class:'trend-grid'});node('text',{x:left-12,y:y(value)+4,'text-anchor':'end',class:'trend-axis'},value);}
    node('text',{x:left,y:16,class:'trend-axis'},T('文献数量（篇）'));
    for(const i of [...new Set([0,Math.floor((data.points.length-1)/2),data.points.length-1])])node('text',{x:x(i),y:237,'text-anchor':i===0&&data.points.length>1?'start':i===data.points.length-1&&data.points.length>1?'end':'middle',class:'trend-axis'},data.points[i].startDay);
    node('text',{x:right,y:257,'text-anchor':'end',class:'trend-axis'},T('首次发现日期（UTC）'));
    const points=data.points.map((p,i)=>`${x(i)},${y(p[key])}`).join(' ');
    if(data.points.length>1)node('polygon',{points:`${left},${bottom} ${points} ${right},${bottom}`,class:'trend-area'});
    node('polyline',{points,class:'trend-line'});
    const cursor=node('line',{y1:28,y2:bottom,class:'trend-cursor'}),dot=node('circle',{r:4,class:'trend-point'});
    const detail=text('output','','trend-detail');detail.setAttribute('aria-live','polite');
    let selected=data.points.length-1;
    const select=index=>{selected=Math.max(0,Math.min(data.points.length-1,index));const point=data.points[selected];cursor.setAttribute('x1',x(selected));cursor.setAttribute('x2',x(selected));dot.setAttribute('cx',x(selected));dot.setAttribute('cy',y(point[key]));detail.textContent=`${point.startDay}${point.endDay!==point.startDay?' — '+point.endDay:''} · ${label} ${point[key]} ${T('篇')}`;};
    svg.addEventListener('pointermove',event=>{const rect=svg.getBoundingClientRect();select(Math.round(((event.clientX-rect.left)*760/rect.width-left)/(right-left)*(data.points.length-1)));});
    svg.addEventListener('keydown',event=>{if(['ArrowLeft','ArrowRight','Home','End'].includes(event.key)){event.preventDefault();select(event.key==='Home'?0:event.key==='End'?data.points.length-1:selected+(event.key==='ArrowRight'?1:-1));}});
    select(selected);container.append(svg,detail,text('p',T('累计包含首次基线；新增仅计后续首次发现，重复扫描不重复计数。')+(data.bucketDays>1?` ${T('每个点汇总天数：')}${data.bucketDays}`:'')+(data.undated?` ${T('缺少发现时间，未纳入：')}${data.undated}`:''),'hint'));
  };
})(globalThis);


;/* native/literature-radar/source-queries.js */
(function(){'use strict';const R=globalThis.BrevessRadar;
 R.createRadarSourceQueries=function({document:doc,source,query}){
  const box=doc.createElement('section');box.className='radar-source-queries';const heading=doc.createElement('strong');heading.textContent='选择文献来源';const choices=doc.createElement('div');choices.className='radar-source-choices';const fields=doc.createElement('div');box.append(heading,choices,fields);source.before(box);
  let selected=new Set(['pubmed']),drafts=new Map(),epoch=0;
  source.hidden=true;query.hidden=true;query.required=false;doc.querySelector('label[for=source]').hidden=true;doc.querySelector('label[for=query]').hidden=true;doc.getElementById('source-hint').hidden=true;doc.getElementById('preview-query').parentElement.hidden=true;
  const values=()=>[...selected].map(id=>({source:id,query:drafts.get(id)||''}));
  function sync(){const first=values()[0];if(first){source.value=first.source;query.value=first.query;}query.dispatchEvent(new Event('input'));}
  function render(){choices.replaceChildren();fields.replaceChildren();for(const [id,def]of Object.entries(R.RADAR_SOURCES)){
    const label=doc.createElement('label'),check=doc.createElement('input');check.type='checkbox';check.value=id;check.checked=selected.has(id);check.dataset.radarSource=id;label.append(check,def.name);choices.append(label);
    check.onchange=()=>{if(check.checked)selected.add(id);else selected.delete(id);epoch++;render();source.dispatchEvent(new Event('change'));};
   }
   for(const id of selected){const def=R.RADAR_SOURCES[id],row=doc.createElement('label');row.className='radar-source-query';row.append(def.name+' · 独立检索式');const input=doc.createElement('textarea');input.rows=3;input.maxLength=4000;input.required=true;input.spellcheck=false;input.dataset.sourceQuery=id;input.setAttribute('aria-label',def.name+' 检索式');input.placeholder=def.example;input.value=drafts.get(id)||'';input.oninput=()=>{drafts.set(id,input.value);sync();};row.append(input);
    const hint=doc.createElement('small');hint.textContent=['biorxiv','medrxiv'].includes(id)?'通过 Europe PMC 预印本索引；使用 TITLE_ABS 与布尔检索。':def.credential?'需在“来源连接”配置 API 授权。':id==='crossref'||id==='asta'?'使用普通关键词。':'使用该来源的检索语法。';hint.textContent+=' 日期口径：'+def.date;row.append(hint);const link=doc.createElement('a');link.textContent='来源语法与能力 ↗';link.href=def.help;link.target='_blank';link.rel='noopener noreferrer';row.append(link);fields.append(row);
   }sync();
  }
  render();return {values,get epoch(){return epoch;},reset(radar){epoch++;const rows=radar?R.radarSourceQueries(radar):[{source:'pubmed',query:''}];selected=new Set(rows.map(r=>r.source));drafts=new Map(rows.map(r=>[r.source,r.query]));render();},candidate(id,value,previous,generation){if(epoch!==generation||!selected.has(id)||drafts.get(id)!==previous&&!(drafts.get(id)===undefined&&previous===''))return false;drafts.set(id,value);const input=fields.querySelector('[data-source-query="'+id+'"]');if(input)input.value=value;sync();return true;}};
 };
})();


;/* native/core/citation-counts.js */
/* Article-level counts, kept separate from journal metrics and the user's papers. */
(function(root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.BrevessCitations = api;
})(globalThis, function() {
  'use strict';
  const endpoint = 'https://www.ebi.ac.uk/europepmc/webservices/rest/searchPOST';
  const day = 86400000, limit = 50;
  const valid = n => Number.isSafeInteger(n) && n >= 0;
  const doi = value => {
    const id = String(value || '').trim().replace(/^(?:doi:\s*|https?:\/\/(?:dx\.)?doi\.org\/)/i,'').toLowerCase();
    return id.length <= 200 && /^10\.\d{4,9}\/[a-z0-9._;()+:/-]+$/.test(id) && !id.includes('://') ? id : '';
  };
  function identifiers(paper) {
    const keys = new Set();
    const addPmid = id => { if (/^[1-9]\d{0,8}$/.test(id)) keys.add('pmid:' + id); };
    const addPmc = id => { if (/^PMC[1-9]\d{0,9}$/i.test(id)) keys.add('pmc:' + String(id).toUpperCase()); };
    const addDoi = id => { if (doi(id)) keys.add('doi:' + doi(id)); };
    addPmid(paper.pmid);
    if (paper.source === 'pubmed' || paper.source === 'MED') addPmid(paper.id);
    addPmid(/^epmc:MED:(\d+)$/.exec(paper.id)?.[1]);
    addPmc(paper.pmcid);
    addDoi(paper.doi);
    if (paper.url) {
      try {
        const {hostname,pathname,protocol} = new URL(paper.url);
        if (!/^https?:$/.test(protocol)) return keys;
        if (hostname === 'pubmed.ncbi.nlm.nih.gov') addPmid(/^\/(\d+)\/?$/.exec(pathname)?.[1]);
        if (hostname === 'pmc.ncbi.nlm.nih.gov') addPmc(/^\/articles\/(PMC\d+)\/?$/i.exec(pathname)?.[1]);
        if (hostname === 'europepmc.org') {
          addPmid(/^\/article\/med\/(\d+)\/?$/i.exec(pathname)?.[1]);
          addPmc(/^\/article\/pmc\/(PMC\d+)\/?$/i.exec(pathname)?.[1]);
        }
        if (/^(?:dx\.)?doi\.org$/.test(hostname)) addDoi(decodeURIComponent(pathname.slice(1)));
      } catch {}
    }
    return keys;
  }
  function keyFor(paper) {
    if (!paper || paper.conflicts?.length || ['web','research-session'].includes(paper.contentType)) return '';
    const keys = identifiers(paper);
    for (const record of paper.sourceRecords || []) {
      for (const key of identifiers(record.fields || record)) keys.add(key);
    }
    const kinds = new Map();
    for (const key of keys) {
      const kind = key.split(':')[0];
      if (kinds.has(kind)) return ''; // Never guess across conflicting records.
      kinds.set(kind, key);
    }
    return kinds.get('pmid') || kinds.get('pmc') || kinds.get('doi') || '';
  }
  function clause(key) {
    if (typeof key !== 'string') return '';
    const id = key.slice(key.indexOf(':') + 1);
    if (/^pmid:[1-9]\d{0,8}$/.test(key)) return '(SRC:MED AND EXT_ID:' + id + ')';
    if (/^pmc:PMC[1-9]\d{0,9}$/.test(key)) return 'PMCID:' + id;
    if (key.startsWith('doi:') && id && doi(id) === id) return 'DOI:"' + id + '"';
    return '';
  }
  async function download(keys, request = fetch) {
    const parts = keys.map(clause);
    if (!keys.length || keys.length > limit || parts.some(v => !v)) throw Error('CITATION_IDENTIFIER');
    const response = await request(endpoint, {
      method:'POST', credentials:'omit', referrerPolicy:'no-referrer', cache:'no-store', redirect:'error',
      signal:AbortSignal.timeout(15000),
      body:new URLSearchParams({ query:parts.join(' OR '), format:'json', resultType:'lite', pageSize:'200' })
    });
    if (!response.ok || !response.body) {
      const error = Error('CITATION_HTTP');
      error.transient = [408,500,502,503,504].includes(response.status);
      throw error;
    }
    const data = JSON.parse(await globalThis.BrevessJournalIndex.readText(response.body, 3000000));
    const rows = data?.resultList?.result;
    if (!Array.isArray(rows) || rows.length > 200 || data.hitCount !== rows.length ||
        data.error || data.errCode != null) throw Error('CITATION_RESPONSE');
    const found = new Map();
    for (const row of rows) {
      for (const key of identifiers(row)) {
        if (!keys.includes(key)) continue;
        // A DOI can refer to multiple records. Don't add or choose counts.
        found.set(key, found.has(key) || !valid(row.citedByCount) ? null : row.citedByCount);
      }
    }
    return found;
  }
  // Cache individual records, never the returned titles or abstracts.
  async function cache(keys, values) {
    const db = await new Promise((resolve,reject) => {
      const req = indexedDB.open('brevess-citations-v1', 1);
      req.onupgradeneeded = () => req.result.createObjectStore('counts').createIndex('at','at');
      req.onerror = () => reject(req.error);
      req.onsuccess = () => resolve(req.result);
    });
    try {
      return await new Promise((resolve,reject) => {
        const tx = db.transaction('counts',values ? 'readwrite' : 'readonly');
        const store = tx.objectStore('counts');
        const requests = keys.map((key,i) => values ? store.put(values[i],key) : store.get(key));
        if (values) {
          const cursor = store.index('at').openCursor(IDBKeyRange.upperBound(Date.now() - 30 * day));
          cursor.onsuccess = () => { if (cursor.result) { cursor.result.delete(); cursor.result.continue(); } };
        }
        tx.oncomplete = () => resolve(requests.map(req => req.result));
        tx.onabort = () => reject(tx.error);
      });
    } finally { db.close(); }
  }
  function createService({store = cache, load = download, now = Date.now,
      changes = globalThis.chrome?.storage?.onChanged,
      pause = () => new Promise(resolve=>setTimeout(resolve,750))} = {}) {
    const pending = new Map();
    let retryAt = 0, tail = Promise.resolve(), policy = 0;
    changes?.addListener((diff,area) => {
      if (area === 'local' && (diff.brevessOutboundPolicyV1 || diff.brevessJournalMetricsEnabled ||
          diff.brevessCitationsSearch || diff.brevessCitationsLibrary)) {
        policy++;
        retryAt = 0;
      }
    });
    return async function query(keys, update, allowed) {
      const sentUnder = policy;
      if (!Array.isArray(keys) || keys.length > limit || keys.some(key => !clause(key))) return {denied:true};
      const cached = await store(keys).catch(() => []);
      const fresh = row => row && row.at <= now() && now() - row.at < day;
      const wanted = [...new Set(keys.filter((key,i) => allowed[i] && !fresh(cached[i])))];
      const todo = wanted.filter(key => !pending.has(key));
      if (update && todo.length && now() >= retryAt) {
        const batch = tail.then(async () => {
          if (now() < retryAt || policy !== sentUnder) return;
          try {
            // Retry one transient transport failure. No retries for quota
            // errors, malformed responses, or a change in outbound permissions.
            let reply;
            try { reply = await load(todo); }
            catch (error) {
              if (!error?.transient && !['TypeError','TimeoutError'].includes(error?.name)) throw error;
              await pause();
              if (policy !== sentUnder) return;
              reply = await load(todo);
            }
            const at = now();
            const rows = todo.map(key => ({ count:reply.get(key) ?? null, at }));
            await store(todo,rows).catch(() => {});
            return new Map(todo.map((key,i) => [key,rows[i]]));
          } catch { if (policy === sentUnder) retryAt = now() + 900000; }
        }).finally(() => todo.forEach(key => pending.delete(key)));
        tail = batch;
        todo.forEach(key => pending.set(key,batch));
      }
      const rows = await Promise.all(keys.map(async (key,i) => {
        const hit = update && allowed[i] ? (await pending.get(key))?.get(key) : null;
        const row = hit || cached[i];
        return { count:row?.count ?? null, at:row?.at, stale:!!row && !fresh(row),
          offline:!allowed[i], failed:allowed[i] && !fresh(row) && now() < retryAt };
      }));
      return { rows, due:!update && wanted.length > 0 && now() >= retryAt };
    };
  }
  return { identifiers, keyFor, clause, valid, limit, endpoint, day, download, createService };
});


;/* native/core/citation-counts-ui.js */
/* The same article lookup drives badges, the optional column and whole-list sorting. */
(() => {
  'use strict';
  const api = globalThis.BrevessCitations;
  if (!api || !globalThis.chrome?.runtime?.sendMessage) return;
  const search = location.pathname === '/popup.html';
  const key = search ? 'brevessCitationsSearch' : 'brevessCitationsLibrary';
  const master = 'brevessJournalMetricsEnabled';
  const text = (zh,en) => globalThis.SciLLM?.getInterfaceLanguage?.() === 'en' ? en : zh;
  const inputs = new WeakMap(), pending = new Set();
  let epoch = 0, enabled = true;
  function itemFor(paper) {
    if (!paper || paper.conflicts?.length || ['research-session','web'].includes(paper.contentType)) return {};
    const records = [paper,...(paper.sourceRecords || [])];
    const native = api.valid(paper.citationCount) ?
      {count:paper.citationCount,provider:paper.citationSource || text('检索页面','Search page')} :
      records.map(r => r.citation).filter(r => api.valid(r?.count) && r.at <= Date.now())
        .sort((a,b) => b.at-a.at)[0];
    if (native && (!native.at || Date.now()-native.at < api.day)) return {native};
    const id = api.keyFor(paper);
    if (!id) return {native};
    const origins = new Set();
    for (const r of records.concat(records.flatMap(r => r.sourceDocuments || []))) {
      for (const value of [r.origin,r.url,r.sourceUrl,r.canonicalUrl,r.publisherUrl]) {
        if (!value) continue;
        try {
          const u = new URL(value);
          if (u.protocol === 'file:') origins.add('file://');
          if (/^https?:$/.test(u.protocol)) origins.add(u.origin);
        } catch {}
      }
      if (r.source === 'pubmed') origins.add('https://pubmed.ncbi.nlm.nih.gov');
    }
    return {native, request:{key:id,origins:[...origins].sort()}};
  }
  function resolve(info, row) {
    const local = info.native;
    if (api.valid(row?.count) && (!local || row.at >= local.at)) return {...row,provider:'Europe PMC'};
    if (local) return {...local,stale:!!local.at && Date.now()-local.at >= api.day};
    return row || {};
  }
  async function lookup(items, paint, active = () => true) {
    const result = new Array(items.length), groups = new Map();
    function write(i,row) {
      result[i] = resolve(items[i],row);
      paint?.(i,result[i]);
    }
    items.forEach(({request},i) => {
      if (!request) return write(i);
      const hash = JSON.stringify(request);
      if (!groups.has(hash)) groups.set(hash,{request,indices:[]});
      groups.get(hash).indices.push(i);
    });
    const list = [...groups.values()];
    for (let i=0; i<list.length; i+=api.limit) {
      const page = list.slice(i,i+api.limit);
      for (const mode of ['read','update']) {
        if (!active()) return result;
        const data = await chrome.runtime.sendMessage({type:'BREVESS_CITATIONS',mode,items:page.map(g=>g.request)});
        if (!active()) return result;
        if (data?.disabled) return result;
        if (data?.rows?.length !== page.length) throw Error('CITATIONS_UNAVAILABLE');
        page.forEach(({indices},n) => {
          const row = data.rows[n];
          for (const index of indices) {
            if (data.due && !row.at && !row.offline && !items[index].native) continue;
            write(index,row);
          }
        });
        if (!data.due) break;
      }
    }
    return result;
  }
  function paint(el,row) {
    if (!el.isConnected) return;
    const count = api.valid(row?.count) ? String(row.count) : '—';
    const label = text('被引 ','Cited by ') + count;
    el.textContent = el.dataset.column ? count : label;
    el.classList.toggle('is-missing',count === '—');
    const note = row?.provider || (row?.offline ? text('无缓存，联网补查已关闭或受限。可查看「指标筛选」。','No cache. Online lookup is off or restricted. See Metric filters.') :
      row?.failed ? text('查询暂时失败，稍后重试','Lookup failed. Try again later.') :
      row?.at ? text('Europe PMC 未返回唯一的被引次数','No unique count in Europe PMC') :
      text('缺少可靠的论文标识或引用数据','No reliable article identifier or citation count'));
    el.title = [label,note,row?.at ? new Date(row.at).toLocaleString() : '',
      row?.stale ? text('上次记录','Last known count') : ''].filter(Boolean).join(' · ');
    el.setAttribute('aria-label',el.title);
  }
  async function flush() {
    const version = epoch, elements = [...pending].filter(el=>el.isConnected);
    pending.clear();
    if (!enabled || !elements.length) return;
    const active = () => epoch === version && elements.some(el=>el.isConnected);
    try { await lookup(elements.map(el=>inputs.get(el)),(i,row)=>paint(elements[i],row),active); }
    catch {
      if (active()) for (const el of elements) if (el.textContent.includes('…')) paint(el,{failed:true});
    }
  }
  function queue(el) {
    el.hidden = !enabled;
    if (!enabled) return;
    if (!pending.size) queueMicrotask(flush);
    pending.add(el);
  }
  function refresh() {
    epoch++;
    document.querySelectorAll('.bv-citation-count').forEach(queue);
  }
  function attach(host,paper,column = false) {
    if (!host || !paper || ['web','research-session'].includes(paper.contentType)) return;
    const el = document.createElement('span');
    el.className = 'bv-citation-count';
    if (column) el.dataset.column = 'citationCount';
    el.dataset.i18nIgnore = '';
    el.setAttribute('translate','no');
    el.textContent = column ? '…' : text('被引 …','Cited by …');
    inputs.set(el,itemFor(paper));
    host.append(el);
    queue(el);
  }
  function bindToggle(input,preference = key) {
    const checked = v => preference === 'brevessCitationsSearch' ? v !== false : v === true;
    let changed = false;
    chrome.storage.local.get(preference).then(s => { if (!changed) input.checked = checked(s[preference]); }).catch(()=>{});
    input.onchange = async () => {
      try { await chrome.storage.local.set({[preference]:input.checked}); }
      catch { input.checked = !input.checked; }
    };
    chrome.storage.onChanged.addListener((changes,area) => {
      if (area === 'local' && changes[preference]) {
        changed = true;
        input.checked = checked(changes[preference].newValue);
      }
    });
  }
  for (const id of ['brevessCitationsSearch','brevessCitationsLibrary']) {
    const el = document.getElementById(id);
    if (el) bindToggle(el,id);
  }
  chrome.storage.local.get(master).then(s => {
    if (!epoch && s[master] === false) { enabled = false; refresh(); }
  }).catch(()=>{});
  chrome.storage.onChanged.addListener((changes,area) => {
    if (area !== 'local') return;
    if (changes[master]) enabled = changes[master].newValue !== false;
    if (changes[master] || changes[key] || changes.brevessOutboundPolicyV1) refresh();
  });
  window.addEventListener('online',refresh);
  document.addEventListener('visibilitychange',()=>{ if (!document.hidden) refresh(); });
  setInterval(()=>{ if (!document.hidden) refresh(); },3600000);
  Object.assign(api,{attach,bindToggle,key,measure:(papers,active) => lookup(papers.map(itemFor),null,active)});
})();


;/* native/core/journal-metrics-ui.js */
/* Shared by the search outline, library and radar. No metrics are written to a paper. */
(() => {
  'use strict';
  if (!globalThis.chrome?.runtime?.sendMessage) return;
  const enabledKey = 'brevessJournalMetricsEnabled';
  const input = new WeakMap();
  const message = (mode, items = [], flags = {}) => chrome.runtime.sendMessage({ type:'BREVESS_JOURNAL_METRICS', mode, items, ...flags });
  const text = (zh, en) => globalThis.SciLLM?.getInterfaceLanguage?.() === 'en' ? en : zh;
  const source = 'ShowJCR · NLM';
  const date = at => new Date(at).toLocaleDateString(globalThis.SciLLM?.getInterfaceLanguage?.() === 'en' ? 'en' : 'zh-CN');
  const part = (name, value) => {
    const el = document.createElement('span');
    el.className = 'bv-journal-' + name;
    el.textContent = value;
    return el;
  };
  const status = result => {
    if (result?.disabled) return text('已关闭期刊指标', 'Journal metrics are off');
    if (result?.offline) return text('外发策略已禁止联网更新', 'Updates blocked by your privacy settings');
    if (!result || result.failed || result.denied) return text('更新失败，可在阅读与高亮设置中重试', 'Update failed. Retry in Reading & highlights.');
    if (result.volatile) return text('缓存写入失败，本次数据仅临时可用', 'Could not save the cache. Data is temporary.');
    if (result.year && !result.aliases) return text('期刊简称表暂不可用', 'Journal abbreviations are unavailable');
    return '';
  };
  const columns = {
    journalName:'刊名全称',journalAbbr:'NLM 刊名缩写',printIssn:'印刷 ISSN',electronicIssn:'电子 ISSN',
    wosIndex:'WoS 索引',jcrYear:'JCR 年度',jcrRanks:'JCR 学科与排名',
    doajStatus:'DOAJ 收录',doajPublisher:'出版商',doajCountry:'出版商国家或地区',
    doajApc:'文章处理费（APC）',doajLicense:'开放许可',doajWeeks:'投稿至发表（周）'
  };
  globalThis.SciLLM?.registerInterfaceTranslations?.({
    '引用数':'Citations','JCR 分区':'JCR quartile','影响因子':'Impact factor',
    '刊名全称':'Full journal title','NLM 刊名缩写':'NLM abbreviation','印刷 ISSN':'Print ISSN','电子 ISSN':'Electronic ISSN',
    'WoS 索引':'WoS index','JCR 年度':'JCR year','JCR 学科与排名':'JCR categories and ranks',
    'DOAJ 收录':'Listed in DOAJ','出版商':'Publisher','出版商国家或地区':'Publisher country or region',
    '文章处理费（APC）':'Article processing charge (APC)','开放许可':'Open license','投稿至发表（周）':'Submission to publication (weeks)',
    '引用数与期刊指标':'Citations and journal metrics','期刊名称与刊号':'Journal names and identifiers',
    '开放获取期刊 · DOAJ':'Open access journals · DOAJ',
    '按需下载公开目录，仅覆盖匹配的 DOAJ 期刊。费用请以期刊官网为准。':'Downloads the public directory on demand. Covers matched DOAJ journals. Check fees with the publisher.'
  });
  const serial = id => id ? id.slice(0,4) + '-' + id.slice(4) : '';
  function paintColumn(el,key,row,profile,result) {
    const oa = key.startsWith('doaj'), info = profile?.doaj, jcr = result?.year && row;
    const nlm = profile?.fromNlm && ['journalName','journalAbbr','printIssn','electronicIssn'].includes(key);
    const label = oa ? 'DOAJ' : nlm || key === 'journalAbbr' ? 'NLM' : 'ShowJCR';
    const values = {
      journalName:profile?.name, journalAbbr:profile?.abbreviation,
      printIssn:serial(profile?.print), electronicIssn:serial(profile?.electronic),
      wosIndex:profile?.collection, jcrYear:jcr && result.year,
      jcrRanks:row?.categories.map(c=>[c.label,c.quartile,c.rank].filter(Boolean).join(' · ')).join('\n'),
      doajStatus:info && text('已收录','Listed'),doajPublisher:info?.publisher,doajCountry:info?.country,
      doajApc:info?.apc === false ? text('不收 APC','No APC') : info?.apc === true ? text('收取 APC','APC charged') : info?.apc,
      doajLicense:info?.license,doajWeeks:info?.weeks
    };
    const value = values[key], updated = oa ? result?.doajAt : nlm ? result?.nlmAt : result?.updatedAt;
    const extra = {
      doajApc:text('按期刊申报的币种和金额列出，实际费用以出版商为准，可能另有其他收费。','Journal-reported APC. Verify current fees and any additional charges with the publisher.'),
      doajWeeks:text('期刊申报的投稿至发表平均周数。','Journal-reported average weeks from submission to publication.')
    };
    const empty = oa ? text('DOAJ 暂无匹配数据，不能据此判断开放获取或收费情况。','No matching DOAJ data. OA and fees are unknown.') :
      text('暂无可靠数据','No reliable data');
    const loading = !value && result?.due && !updated;
    el.classList.add('bv-journal-field');
    el.textContent = value || (loading ? '…' : '—');
    el.title = [label,updated ? text('获取于 ','Retrieved ') + date(updated) : '',
      oa && info?.updated ? text('目录条目更新于 ','Record updated ') + info.updated : '',
      value || (loading ? text('更新中','Updating') : empty),
      extra[key],oa && result?.doajFailed ? text('DOAJ 更新失败','DOAJ update failed') : '',
      result?.offline ? status(result) : ''].filter(Boolean).join('\n');
  }
  function paint(el, row, result, profile) {
    const expanded = el.querySelector('details')?.open;
    el.replaceChildren();
    el.removeAttribute('title');
    el.removeAttribute('aria-label');
    delete el.dataset.quartile;
    if (result?.disabled) return;
    const info = status(result);
    const detail = el.classList.contains('bv-journal-detail');
    const column = el.dataset.column;
    if (Object.hasOwn(columns,column)) return paintColumn(el,column,row,profile,result);
    const label = result?.year ? 'JCR ' + result.year : '';
    const lines = row?.categories.map(c => [c.label, c.quartile || '—', c.rank].filter(Boolean).join(' · ')) || [];
    const note = row ? [row.name, label + '  ·  IF ' + (row.impact || '—') +
      (row.best ? text('  ·  最高分区 ', '  ·  Best quartile ') + row.best : ''), ...lines,
      source + text('  ·  更新于 ', '  ·  Updated ') + date(result.updatedAt), info].filter(Boolean).join('\n')
      : [label, info || text('未能唯一匹配该期刊', 'No unique journal match')].filter(Boolean).join(' · ');
    if (result?.due && !result.year) {
      el.append(part('impact', column ? '…' : 'IF …'));
      el.title = text('正在下载期刊表…', 'Downloading journal tables…');
      return;
    }
    if (column !== 'impactFactor' && row?.best) {
      el.dataset.quartile = row.best;
      el.append(part('quarter', row.best));
    } else if (column === 'jcrQuartile') {
      el.append(part('quarter', '—'));
    }
    if (column !== 'jcrQuartile') {
      el.append(part('impact', (column ? '' : 'IF ') + (row?.impact || '—')));
      if (!row?.impact) el.lastElementChild.classList.add('is-missing');
    }
    if (!column && (detail || result?.failed || result?.offline)) {
      if (label) el.append(part('year', label));
    }
    if (detail && lines.length) {
      const more = document.createElement('details');
      more.open = Boolean(expanded);
      const summary = document.createElement('summary');
      summary.textContent = text('学科分区', 'Categories');
      more.append(summary);
      for (const line of lines) more.append(part('category', line));
      more.append(part('category', source + ' · ' + date(result.updatedAt)));
      el.append(more);
    }
    el.title = note;
    if (!detail) {
      el.setAttribute('role', 'img');
      el.setAttribute('aria-label', note);
    }
  }

  // Batch one render, deduplicate identical venues, and only paint the actual
  // elements that requested the data. A late response cannot jump to a new row.
  let queued = false, epoch = 0;
  const pending = new Set();
  async function flush() {
    queued = false;
    const batch = new Map();
    for (const el of pending) {
      const item = input.get(el);
      if (!el.isConnected || !item) continue;
      const key = JSON.stringify(item);
      if (!batch.has(key)) batch.set(key, { item, elements:[] });
      batch.get(key).elements.push(el);
    }
    pending.clear();
    const version = epoch, entries = [...batch.values()];
    for (let i = 0; i < entries.length; i += 500) {
      const page = entries.slice(i, i + 500);
      const keys = page.flatMap(entry=>entry.elements.map(el=>el.dataset.column || ''));
      const flags = {profiles:keys.some(key=>Object.hasOwn(columns,key)),doaj:keys.some(key=>key.startsWith('doaj'))};
      for (const mode of ['read', 'update']) {
        if (version !== epoch) return;
        const result = await message(mode, page.map(x => x.item),flags).catch(() => null);
        if (version !== epoch) return;
        page.forEach(({ elements }, n) => {
          for (const el of elements) if (el.isConnected) paint(el, result?.rows?.[n], result, result?.profiles?.[n]);
        });
        if (!result?.due) break;
      }
    }
  }
  function queue(el) {
    pending.add(el);
    if (!queued) { queued = true; queueMicrotask(flush); }
  }
  function refresh() {
    epoch++;
    document.querySelectorAll('.bv-journal-metrics').forEach(queue);
  }
  function itemFor(paper) {
    if (!paper || paper.preprint || paper.contentType === 'research-session' || paper.contentType === 'web') return;
    const journal = String(paper.journal || '').trim().slice(0, 500);
    if (/^(?:arxiv|biorxiv|medrxiv|research square|ssrn|europe pmc|preprints?)(?:\b|$)/i.test(journal)) return;
    const sources = (Array.isArray(paper.sourceRecords) ? paper.sourceRecords : [])
      .filter(r => r && String(r.journal ?? r.fields?.journal ?? '').trim() === journal);
    if (sources.length && sources.every(r => r.preprint)) return;
    const issns = [...new Set([paper, ...sources].flatMap(r => [r.issn, r.eissn, ...(Array.isArray(r.issns) ? r.issns : [])])
      .filter(id => typeof id === 'string' && /^\d{4}-?\d{3}[\dx]$/i.test(id)))].slice(0, 8);
    if (journal || issns.length) return { journal, issns };
  }
  function attach(host, paper, detail = false, column = '') {
    const item = host && itemFor(paper);
    if (!item) {
      if (host && column) host.textContent = '—';
      return;
    }
    const el = part('metrics', '');
    if (column) el.dataset.column = column;
    if (detail) el.classList.add('bv-journal-detail');
    el.dataset.i18nIgnore = '';
    el.setAttribute('translate', 'no');
    input.set(el, item);
    host.append(el);
    queue(el);
  }
  // A whole catalogue can span many pages. Resolve each distinct venue once,
  // including those not yet rendered. Never mix editions in a single ordering.
  async function measure(rows, paperOf = row => row) {
    const requests = new Map();
    const keys = rows.map(row => {
      const item = itemFor(paperOf(row));
      if (!item) return null;
      const key = JSON.stringify(item);
      requests.set(key, item);
      return key;
    });
    const entries = [...requests], found = new Map();
    let updatedAt;
    for (let i = 0; i < entries.length; i += 500) {
      const page = entries.slice(i, i + 500), items = page.map(([,item]) => item);
      let result = await message('read', items);
      if (!result?.year && result?.due) result = await message('update', items);
      if (!result?.year || result.rows?.length !== page.length ||
          (updatedAt && result.updatedAt !== updatedAt)) throw Error('JOURNAL_DATA_UNAVAILABLE');
      updatedAt = result.updatedAt;
      page.forEach(([key], n) => found.set(key, result.rows[n]));
    }
    return keys.map(key => found.get(key) || null);
  }
  globalThis.BrevessJournalMetrics = { attach, measure, columns };
  const toggle = document.getElementById('journalMetricsEnabled');
  const button = document.getElementById('updateJournalMetrics');
  const feedback = document.getElementById('journalMetricsStatus');
  async function showSettings(force = false) {
    if (!toggle) return;
    button.disabled = true;
    if (force) feedback.textContent = text('正在更新期刊数据…', 'Updating journal data…');
    const result = await message(force ? 'force' : 'read').catch(() => null);
    if (result) toggle.checked = !result.disabled;
    feedback.className = 'status show ' + (status(result) && !result?.disabled ? 'error' : 'info');
    button.disabled = !toggle.checked || Boolean(result?.offline);
    const label = result?.year ? 'JCR ' + result.year + ' · ' + result.count.toLocaleString() +
      text(' 种期刊 · 更新于 ', ' journals · Updated ') + date(result.updatedAt) : '';
    feedback.textContent = [label, status(result)].filter(Boolean).join(' · ') ||
      text('首次显示期刊时自动下载，也可以现在更新。', 'Downloads on first use. You can also update now.');
  }
  if (toggle) {
    globalThis.SciLLM?.registerInterfaceTranslations?.({
      '期刊指标':'Journal metrics', '显示影响因子、JCR 分区和引用数':'Show impact factors, JCR quartiles and citation counts',
      '在检索大纲联网补查引用数':'Look up citations in search outlines',
      '在文献总库和文献雷达联网补查引用数':'Look up citations in the library and radar',
      '按需向 Europe PMC 提交 PMID、PMCID 或 DOI，缓存 24 小时。按引用数排序或筛选时会查询全部候选文章。关闭后仅使用已有数据。':'Lookups send only PMID, PMCID or DOI to Europe PMC and are cached for 24 hours. Filtering or sorting checks all candidates. When off, only existing data is used.',
      '总库选择 DOAJ 信息列时按需下载公开目录，每周检查更新。':'Selecting DOAJ columns in the library downloads the public directory, checked weekly.',
      '立即更新期刊数据':'Update journal data',
      '在检索大纲、文献总库和文献雷达中显示最新年度指标。多学科期刊显示最高分区，悬停查看各学科排名。':'Show the latest annual metrics in search outlines, the library and radar. Hover over the best quartile to see all category ranks.',
      '按需从 ShowJCR 和 NLM 下载公开期刊表，使用时通常每 24 小时检查一次更新。刊名在本机匹配，关闭后停止显示和自动更新。':'Public tables from ShowJCR and NLM are typically checked every 24 hours while in use. Matching stays local. Turning this off hides metrics and stops automatic updates.'
    });
    toggle.onchange = async () => {
      try { await chrome.storage.local.set({ [enabledKey]:toggle.checked }); }
      catch { toggle.checked = !toggle.checked; feedback.textContent = text('设置保存失败', 'Could not save settings'); }
    };
    button.onclick = () => showSettings(true);
    void showSettings();
  }
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local' || !(changes[enabledKey] || changes.brevessJournalMetricsUpdatedAt || changes.brevessOutboundPolicyV1)) return;
    refresh();
    void showSettings();
  });
  if (!toggle) {
    window.addEventListener('online', refresh);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });
    setInterval(() => { if (!document.hidden) refresh(); }, 3600000);
  }
})();


;/* native/core/journal-metrics-filter.js */
/* View-only journal filters. Keep sorting local and preserve source order on ties. */
(function(root, factory) {
  const api = factory(root.BrevessJournalMetrics);
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root.BrevessJournalMetrics) Object.assign(root.BrevessJournalMetrics, api);
})(globalThis, function(metrics) {
  'use strict';
  const orders = [
    ['if-desc','影响因子从高到低','Impact factor, high to low'],
    ['if-asc','影响因子从低到高','Impact factor, low to high'],
    ['q-asc','分区 Q1 → Q4','Quartile Q1 → Q4'],
    ['q-desc','分区 Q4 → Q1','Quartile Q4 → Q1'],
    ['cites-desc','引用数从高到低','Citations, high to low'],
    ['cites-asc','引用数从低到高','Citations, low to high']
  ];
  const isOrder = value => orders.some(([key]) => value === key);
  const text = (zh, en) => globalThis.SciLLM?.getInterfaceLanguage?.() === 'en' ? en : zh;
  function refine(items, values, {sort, quartiles = [], min = null, max = null, missing = false,
      minCites = null, maxCites = null, noCites = false}) {
    const sortByIF = sort?.startsWith('if-'), direction = sort?.endsWith('-desc') ? -1 : 1;
    const ranked = [];
    items.forEach((item, i) => {
      const row = values[i], best = row?.best || '', impact = row?.impact || '';
      const cites = Number.isSafeInteger(row?.citationCount) && row.citationCount >= 0 ? row.citationCount : null;
      if (noCites ? cites !== null :
          (minCites !== null && (cites === null || cites < minCites)) ||
          (maxCites !== null && (cites === null || cites > maxCites))) return;
      if (quartiles.length && !quartiles.includes(best || 'none')) return;
      if (missing && impact) return;
      const less = impact === '<0.1';
      // A censored value lies between a reported 0.0 and 0.1. Only include
      // it in a range that covers the entire interval. Never infer a precise JIF.
      const num = !impact ? null : less ? null : Number(impact);
      if (!missing && (min !== null || max !== null)) {
        if (!impact || (less ? (min > 0 || (max !== null && max < 0.1)) :
            ((min !== null && num < min) || (max !== null && num > max)))) return;
      }
      const rank = sort?.startsWith('cites-') ? cites : sortByIF ? (less ? Number.MIN_VALUE : num) : (best ? Number(best[1]) : null);
      ranked.push({item,rank});
    });
    if (isOrder(sort)) ranked.sort((a,b) => a.rank === b.rank ? 0 :
      a.rank === null ? 1 : b.rank === null ? -1 : direction * (a.rank - b.rank));
    return ranked.map(r => r.item);
  }
  const make = (tag, name, label = '') => {
    const el = document.createElement(tag);
    el.className = 'bv-journal-' + name;
    el.textContent = label;
    return el;
  };
  function button(name, label) {
    const el = make('button', name, label);
    el.type = 'button';
    el.dataset.actionIcon = 'none';
    return el;
  }
  // The host retains its own sort select, search, scopes and pagination.
  function createFilters({sort, anchor, change}) {
    const options = orders.map(([key,zh,en]) => new Option(text(zh,en),key));
    sort.append(...options);
    const open = button('filter-button','');
    const panel = make('div','filters'), notice = make('div','filter-status');
    panel.id = sort.id + '-filters';
    panel.hidden = true;
    panel.setAttribute('role','group');
    panel.setAttribute('aria-label', text('指标筛选','Metric filters'));
    open.setAttribute('aria-controls',panel.id);
    open.setAttribute('aria-expanded','false');
    notice.setAttribute('role','status');
    sort.after(open);
    anchor.after(panel,notice);
    const group = make('div','filter-group');
    const quartiles = ['Q1','Q2','Q3','Q4','none'].map(value => {
      const el = button('chip',value === 'none' ? text('无分区','Unranked') : value);
      el.value = value;
      el.setAttribute('aria-pressed','false');
      group.append(el);
      return el;
    });
    group.setAttribute('role','group');
    group.setAttribute('aria-label',text('最高 JCR 分区，可多选','Best JCR quartile, multiple selections allowed'));
    const range = make('div','range');
    const cites = text('引用数','Citations');
    function bound(zh,en,isCount = false) {
      const el = make('input',isCount ? 'count-bound' : 'bound');
      el.type = 'number'; el.min = '0'; el.step = isCount ? '1' : 'any'; el.inputMode = isCount ? 'numeric' : 'decimal';
      el.placeholder = text(zh,en); el.setAttribute('aria-label',(isCount ? cites : 'IF') + ' ' + el.placeholder);
      return el;
    }
    const low = bound('最低','Min'), high = bound('最高','Max');
    const absent = button('chip',text('无 IF','No IF'));
    const clear = button('reset',text('重置','Reset'));
    range.append(make('span','if-label','IF'),low,make('span','dash','–'),high,absent);
    const countRange = make('div','count-range');
    const from = bound('最低','Min',true), to = bound('最高','Max',true);
    const unknown = button('chip',text('无数据','Unknown'));
    unknown.title = text('缺少引用数，不包含被引 0 次的论文','Missing counts only. Excludes zero citations.');
    unknown.setAttribute('aria-label',unknown.title);
    countRange.append(make('span','if-label',cites),from,make('span','dash','–'),to,unknown);
    const online = make('label','online'), toggle = document.createElement('input');
    toggle.type = 'checkbox';
    const service = globalThis.BrevessCitations;
    const isSearch = sort.id === 'journal-outline-sort';
    online.append(toggle,make('span','online-text',isSearch ? text('联网补查引用数','Look up citations') :
      text('总库和雷达联网补查引用数','Look up citations for the library and radar')),make('span','online-note',
      text('仅发论文编号至 Europe PMC','Only article IDs go to Europe PMC')));
    service?.bindToggle(toggle);
    panel.append(group,range,countRange,clear,online);
    const pressed = el => el.getAttribute('aria-pressed') === 'true';
    let enabled = true, generation = 0, state, timer;
    function expand(value) {
      panel.hidden = !value;
      open.setAttribute('aria-expanded',String(value));
    }
    function summary() {
      const labels = quartiles.filter(pressed).map(el => el.textContent);
      const parts = [labels.length > 2 ? text('分区 ','Quartiles ') + labels.length : labels.join('/')];
      if (state.missing) parts.push(absent.textContent);
      else if (state.min !== null && state.max !== null) parts.push('IF ' + state.min + '–' + state.max);
      else if (state.min !== null) parts.push('IF ≥ ' + state.min);
      else if (state.max !== null) parts.push('IF ≤ ' + state.max);
      if (state.noCites) parts.push(text('缺引用数','No count'));
      else if (state.minCites !== null && state.maxCites !== null) parts.push(cites + ' ' + state.minCites + '–' + state.maxCites);
      else if (state.minCites !== null) parts.push(cites + ' ≥ ' + state.minCites);
      else if (state.maxCites !== null) parts.push(cites + ' ≤ ' + state.maxCites);
      const title = parts.filter(Boolean).join(' · ');
      open.textContent = title || text('指标筛选','Metric filters');
      open.title = text('按 JCR 最高分区、影响因子和单篇引用数筛选，含边界值','Filter by best JCR quartile, impact factor and article citation count. Includes both endpoints.');
      open.classList.toggle('is-active', Boolean(title));
    }
    function active() {
      return enabled && (isOrder(sort.value) || state.quartiles.length || state.missing || state.min !== null || state.max !== null ||
        state.noCites || state.minCites !== null || state.maxCites !== null);
    }
    function commit(notify = true) {
      clearTimeout(timer);
      const missing = pressed(absent);
      low.disabled = high.disabled = missing;
      const min = missing || !low.value ? null : low.valueAsNumber;
      const max = missing || !high.value ? null : high.valueAsNumber;
      const invalid = !missing && (!low.validity.valid || !high.validity.valid || (min !== null && max !== null && min > max));
      for (const el of [low,high]) el.setAttribute('aria-invalid',String(invalid));
      const noCites = pressed(unknown);
      from.disabled = to.disabled = noCites;
      const minCites = noCites || !from.value ? null : from.valueAsNumber;
      const maxCites = noCites || !to.value ? null : to.valueAsNumber;
      const badCites = !noCites && ([from,to].some(el => !el.validity.valid || (el.value && !Number.isSafeInteger(el.valueAsNumber))) ||
        (minCites !== null && maxCites !== null && minCites > maxCites));
      for (const el of [from,to]) el.setAttribute('aria-invalid',String(badCites));
      notice.classList.toggle('is-error',invalid || badCites);
      notice.textContent = invalid ? text('请输入非负数，最低 IF 不能高于最高 IF。','Use nonnegative values with minimum ≤ maximum.') :
        badCites ? text('引用数须为非负整数，最低值不能高于最高值。','Use whole citation counts with 0 ≤ minimum ≤ maximum.') : '';
      if (invalid || badCites) return;
      const next = {min,max,missing,minCites,maxCites,noCites,quartiles:quartiles.filter(pressed).map(el => el.value)};
      const changed = JSON.stringify(state) !== JSON.stringify(next);
      state = next;
      summary();
      if (notify && changed) change();
    }
    function reset(notify = true) {
      for (const chip of [...quartiles,absent,unknown]) chip.setAttribute('aria-pressed','false');
      low.value = high.value = from.value = to.value = '';
      if (isOrder(sort.value)) sort.selectedIndex = 0;
      commit(false);
      if (notify) change();
    }
    open.onclick = () => expand(panel.hidden);
    clear.onclick = () => reset();
    for (const el of [...quartiles,absent,unknown]) el.onclick = () => {
      el.setAttribute('aria-pressed',String(!pressed(el)));
      commit();
    };
    for (const el of [low,high,from,to]) {
      el.oninput = () => { clearTimeout(timer); timer = setTimeout(commit,200); };
      el.onchange = () => commit();
    }
    panel.onkeydown = event => {
      if (event.key === 'Escape') { expand(false); open.focus(); event.stopPropagation(); }
      if (event.key === 'Enter' && event.target.tagName === 'INPUT') { event.preventDefault(); commit(); }
    };
    reset(false);
    function enable(value) {
      if (enabled === value) return;
      const revert = active();
      enabled = value;
      open.hidden = !value;
      for (const option of options) option.disabled = option.hidden = !value;
      if (!enabled) { reset(false); expand(false); }
      if (revert || sort.id === 'journal-outline-sort') change();
    }
    let toggleVersion = 0;
    const key = 'brevessJournalMetricsEnabled';
    chrome.storage.local.get(key).then(settings => {
      if (!toggleVersion) enable(settings[key] !== false);
    }).catch(() => {});
    chrome.storage.onChanged.addListener((changes,area) => {
      if (area !== 'local') return;
      if (changes[key]) { toggleVersion++; enable(changes[key].newValue !== false); }
      else if (active() && (changes.brevessJournalMetricsUpdatedAt || changes.brevessOutboundPolicyV1 || changes[service?.key])) change();
    });
    async function apply(items, paperOf, strict = false) {
      const stamp = ++generation, filters = {...state,sort:sort.value};
      const valid = () => !panel.querySelector('[aria-invalid=true]');
      if (valid()) { notice.classList.remove('is-error'); notice.textContent = ''; }
      if (!items.length || !active()) return items;
      try {
        const useCounts = filters.sort.startsWith('cites-') || filters.noCites || filters.minCites !== null || filters.maxCites !== null;
        const useJournals = filters.quartiles.length || filters.missing || filters.min !== null || filters.max !== null ||
          (isOrder(filters.sort) && !filters.sort.startsWith('cites-'));
        const papers = paperOf ? items.map(paperOf) : items;
        if (useCounts && valid()) notice.textContent = text('正在读取引用数…','Loading citation counts…');
        const [journals,counts] = await Promise.all([
          useJournals ? metrics.measure(papers) : [],
          useCounts ? service.measure(papers,()=>strict || stamp === generation) : []
        ]);
        if (useCounts && stamp === generation && valid()) {
          notice.textContent = counts.some(row => row?.failed) ? text('引用数更新失败，已保留缓存。','Using cached citation counts after an update failure.') :
            counts.some(row => row?.offline && !row.at && row.count == null) ? text('部分论文暂无数据，可在指标筛选中查看联网设置。','Some counts are unavailable. See Metric filters for online lookup.') : '';
        }
        return refine(items,items.map((_,i)=>({...journals[i],citationCount:counts[i]?.count})),filters);
      } catch {
        const error = text('指标暂不可用，已保留原列表。请稍后重试。','Metrics unavailable. Showing the original list. Retry later.');
        if (stamp === generation) { notice.classList.add('is-error'); notice.textContent = error; }
        if (strict) throw Error(error);
        return items;
      }
    }
    return {apply,reset,active,get enabled(){return enabled;},get ordered(){return enabled && isOrder(sort.value);}};
  }

  let outline;
  function outlineResults(container, rows) {
    if (!outline && !rows.length) return;
    if (!outline) {
      const host = make('div','outline'), bar = make('div','outline-tools'), count = make('span','result-count');
      const sort = make('select','sort');
      sort.id = 'journal-outline-sort';
      sort.setAttribute('aria-label',text('大纲排序','Sort outline'));
      sort.append(new Option(text('网页原顺序','Page order'),'page'));
      count.setAttribute('role','status');
      bar.append(sort,count);
      host.append(bar);
      container.before(host);
      const controls = createFilters({sort,anchor:bar,change:display});
      sort.onchange = display;
      let generation = 0, source = [], tabId;
      async function display() {
        const ticket = ++generation;
        host.hidden = !source.length || !controls.enabled;
        if (!source.length) return;
        const hits = await controls.apply(source);
        if (ticket !== generation) return;
        const visible = new Set(hits), order = new Map(hits.map((row,i) => [row,i]));
        // Reuse the original jump targets and checkbox bindings. Non-result
        // slots and nested outlines stay in their own parent.
        const groups = new Map();
        for (const row of source) {
          if (!row.element.isConnected) continue;
          row.element.hidden = !visible.has(row);
          const parent = row.element.parentNode;
          if (!groups.has(parent)) groups.set(parent,[]);
          groups.get(parent).push(row);
        }
        for (const [parent,group] of groups) {
          const sorted = group.slice().sort((a,b) => (order.get(a) ?? Infinity) - (order.get(b) ?? Infinity));
          const slots = new Set(group.map(row=>row.element));
          const current = [...parent.children].filter(el=>slots.has(el));
          if (current.every((el,i) => el === sorted[i].element)) continue;
          const markers = current.map(el => {
            const marker = document.createComment('journal');
            el.replaceWith(marker);
            return marker;
          });
          markers.forEach((marker,i) => marker.replaceWith(sorted[i].element));
        }
        count.textContent = hits.length !== source.length ? hits.length + ' / ' + source.length : '';
        count.title = text('本页匹配条目 / 已提取条目','Matches on this page / extracted results');
      }
      outline = list => {
        if (list.length && tabId !== list[0].tabId) { tabId = list[0].tabId; controls.reset(false); }
        source = list;
        void display();
      };
    }
    outline(rows);
  }
  return { createFilters, outlineResults, refine, isOrder };
});



;/* native/workbench/pane-controls.js */
(() => {
  'use strict';
  const sync = (side, collapsed) => {
    const control = document.querySelector('[data-pane-side="' + side + '"]');
    if (!control) return;
    const label = (collapsed ? '展开' : '收起') + (side === 'left' ? '左侧栏' : '右侧栏');
    control.title = window.SciLLM?.translateInterfaceText?.(label) || label;
    control.setAttribute('aria-label', control.title);
    control.setAttribute('aria-expanded', String(!collapsed));
  };
  window.BrevessPanes = {sync};
  for (const control of document.querySelectorAll('button[data-pane-side]')) {
    const {paneSide: side, paneMemory: memory} = control.dataset;
    control.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="2.5" y="3.5" width="19" height="17" rx="2"/><path d="M9 4v16"/><path class="pane-strip" fill="currentColor" stroke="none" d="M4 5h4v14H4z"/></svg>';
    // The workbench shell owns its project preferences. Iframes keep local view state.
    if (!memory) continue;
    const key = 'brevess.panes.' + memory + '.' + side;
    const update = collapsed => {
      document.body.classList.toggle(side + '-collapsed', collapsed);
      sync(side, collapsed);
    };
    let saved = null;
    try { saved = sessionStorage.getItem(key); } catch {}
    update(saved === null ? (memory === 'radar' && innerWidth < 980) : saved === '1');
    control.addEventListener('click', () => {
      const collapsed = control.getAttribute('aria-expanded') === 'true';
      update(collapsed);
      try { sessionStorage.setItem(key, collapsed ? '1' : '0'); } catch {}
    });
  }
})();


;/* native-workbench-store.js */
/* Keep website examples entirely in memory, using production model validation. */
(() => {
 const s=window.SciLLM, demo=window.__websiteDemo, d=window.BV_DEMO_DATA;
 if(s?.createMemoryResearchWorkbenchBackend){const create=s.createResearchWorkbenchStore;const backend=s.createMemoryResearchWorkbenchBackend();s.createResearchWorkbenchStore=options=>create({...options,backend});}
 if(window.BrevessLibraryAttachments){BrevessLibraryAttachments.createLibraryAttachmentStore=()=>({load:async()=>null,verify:async()=>({available:false}),close:async()=>{},save:async()=>{throw Error('请在已安装的插件中导入自己的文件。');}});}
 if(window.BrevessLibraryCatalog){const C=BrevessLibraryCatalog;let catalog=C.createEmptyLibraryCatalog();C.createLibraryCatalogStore=()=>({read:async()=>structuredClone(catalog),execute:async req=>{const update=C.applyLibraryCatalogCommand(catalog,req);catalog=update.catalog;return update.result;},close:async()=>{},restoreBackup:async()=>{throw Error('官网体验不导入私人备份；请在已安装插件中使用。');}});}
 if(window.BrevessWorkbenchLibraryImport){let entries=[];BrevessWorkbenchLibraryImport.createLibraryImportStore=()=>({readAll:async()=>structuredClone(entries),replace:async x=>{entries=structuredClone(x);return entries;},clear:async()=>{entries=[];}});}
 if(window.BrevessRadar?.createMemoryRadarBackend){
   const create=BrevessRadar.createRadarStore, at=Date.parse('2021-07-16T08:00:00Z');
   const initial={schema:1,active:null,radars:[{id:'radar-alphafold-example',name:BV_I18N.text('蛋白质结构预测',parent.document.documentElement.lang),query:'AlphaFold AND protein structure',source:'pubmed',intervalHours:0,baselineDays:30,enabled:false,editVersion:1,createdAt:at,updatedAt:at,revisions:[{number:1,query:'AlphaFold AND protein structure',baselineDays:30,createdAt:at,windowStart:'2021-06-17',baselineAt:at,lastSuccessAt:at,lastAttemptAt:at,nextRetryAt:null,lastNewCount:1,warnings:[],error:null,queryTranslation:'AlphaFold AND protein structure',articles:[{id:'34265844',title:d.title,authors:['John Jumper','Richard Evans','Alexander Pritzel'],journal:'Nature',doi:'10.1038/s41586-021-03819-2',url:d.source,publicationDate:'2021-07-15',createdDay:'2021-07-15',firstSeenAt:at,isBaseline:false,read:false,abstract:d.paragraphs[0].text,abstractStatus:'ready'}]}]}]};
   const backend=BrevessRadar.createMemoryRadarBackend(initial);BrevessRadar.createRadarStore=options=>create({...options,backend});
 }
})();


;/* native/literature-radar/app.js */
(() => {
  'use strict';

  globalThis.SciLLM?.registerInterfaceTranslations?.({
    '基线起始日期':'Baseline start date','按发表日期纳入，留空包括全部年份。':'Include papers by publication date. Leave blank for all years.',
    '年度文献分布':'Publications by year','检索年度分布':'Search by publication year','取消检索':'Cancel search','选择年份可设置基线起点。':'Select a year to set the baseline start.',
    '正在检索年度分布…':'Searching publication years…','请先填写所选来源的检索式。':'Enter a query for each selected source.',
    '无匹配文献':'No matching publications','篇':'papers','全部年份':'All years','首次基线':'Initial baseline',
    '补充历史基线':'Add historical baseline','追加历史基线':'Add historical baseline','历史基线已补充。':'Historical baseline added.',
    '从（含当日）':'From (inclusive)','至（含当日）':'To (inclusive)',
    '只追加所选日期内的基线文献，不计为新增。已有文献、已读状态和当前增量检查进度保持不变。':'Append baseline papers within these dates. Existing papers, read states and incremental progress are preserved.',
    '完整检索成功后才保存；超过5,000篇、超时或分页失败均不保存本次结果。可缩小日期范围分次补充。':'Save only after a complete search. More than 5,000 results, timeouts or incomplete pages leave existing data unchanged. Narrow the dates to backfill in batches.',
    '正在检索历史基线…':'Searching historical baseline…','检索完成 · 本窗口无匹配文献':'Search complete · no matches in this window',
    '当前窗口无匹配。可补充更早的历史基线，或编辑检索式与回溯范围。':'No matches in the current window. Add an earlier historical baseline, or edit the query and lookback period.',
    '初始窗口无匹配 · 已补充历史基线':'No matches in the initial window · historical baseline added',
    '首次窗口内无匹配文献。':'No papers matched the initial window.','单个日期暂不绘制趋势。':'A trend needs more than one date.',
    '尚无文献，暂不绘制趋势。':'No papers yet; no trend to plot.','最近检查':'Last check','运行条件':'Runtime conditions',
    '补充后本版本将超过 5,000 篇分享上限，本次未保存。请缩小历史日期范围。':'This version would exceed the 5,000-paper export limit. No changes were saved. Narrow the historical date range.',
    '检索式发送给所选来源；任务和结果保存在本机。首次结果为基线，后续首次发现的匹配记录计为新增。每次向前重叠 7 天去重检查；超出 5,000 篇或分页不完整时保留原进度。':'Queries are sent to the selected source; tasks and results stay on this device. Initial results are baseline papers; later discoveries count as new. Checks overlap by 7 days and deduplicate. More than 5,000 results or incomplete pages leave progress unchanged.',
    '确认检索并追加':'Search and append','历史基线范围':'Historical baseline range',
    '该日期范围无匹配，原有文献保留。':'No matches in these dates; existing papers were preserved.',
    '通过 Europe PMC 预印本索引检索。':'Searches the Europe PMC preprint index.'
  },[
    [/^最近历史补充：(\d{4}-\d{2}-\d{2}) — (\d{4}-\d{2}-\d{2}) · 匹配 (\d+) 篇，追加 (\d+) 篇。$/u,m=>'Last historical backfill: '+m[1]+' — '+m[2]+' · '+m[3]+' matched, '+m[4]+' added.'],
    [/^本窗口：(\d{4}-\d{2}-\d{2}) — (\d{4}-\d{2}-\d{2}) · (.+)$/u,m=>'Current window: '+m[1]+' — '+m[2]+' · '+m[3]],
    [/^实际检索式：(.+)$/u,m=>'Effective query: '+m[1]]
  ]);
  const R = globalThis.BrevessRadar, $ = id => document.getElementById(id), T=value=>globalThis.SciLLM?.translateInterfaceText?.(value)||value;
  const store = R.createRadarStore(), adapters=R.createRadarAdapters({fetch:async (url,options)=>{
    const permission=await chrome.runtime.sendMessage({type:'BREVESS_OUTBOUND_PERMISSION',sources:[String(url)]});
    if (!permission?.allowed) throw Object.assign(new Error('隐私设置已禁止向此数据库检索。'),{code:'OUTBOUND_DENIED'});
    return fetch(url,options);
  }}), adapter=adapters.pubmed, service = R.createRadarService({ store, adapters });
  for(const [id,source] of Object.entries(R.RADAR_SOURCES))$('source').append(new Option(source.name+(source.preprint?' · '+T('预印本'):source.credential?' · API Key':''),id));
  let enrichment;
  let state, selected = null, revisionNumber = null, filter = 'new', limit = 40, editing = null, lastRender = '', background = false;
  let batch=null,trendMode='cumulative';
  const sourceQueries=window.R21RadarQueries=R.createRadarSourceQueries({document,source:$('source'),query:$('query')});
  if(window.self!==window.top){document.body.classList.add('radar-embedded');document.querySelector('.trackers .section-label').append($('new-radar'));}
  const text = (id, value) => { $(id).textContent = value; };
  const dateTime = at => at ? new Date(at).toLocaleString(globalThis.SciLLM?.getInterfaceLanguage?.() || 'zh-CN', { hour12: false }) : '尚未检查';
  const element = (tag, className, value) => {
    const node = document.createElement(tag); if (className) node.className = className;
    if (value !== undefined) node.textContent = value; return node;
  };
  const notice = message => text('notice', message);
  function paperLinks(paper, source) {
    const links = element('div', 'links');
    const records = [{...paper,source}, ...(paper.sourceRecords || [])];
    const seen = new Set();
    function append(href, label, kind) {
      if (!href || seen.has(href)) return;
      seen.add(href);
      const link = element('a', kind, label+' ↗');
      link.href = href;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      if (kind) link.setAttribute('translate','no');
      links.append(link);
    }
    const pmid = records.map(R.radarPmid).find(Boolean);
    if (pmid) append(R.radarPaperUrl('pubmed',{id:pmid}), 'PMID '+pmid, 'paper-pmid');
    const item = records.find(r => R.radarDoi(r.doi));
    if (item) {
      const doi = String(item.doi).trim().replace(/^https?:\/\/(?:dx\.)?doi\.org\/|^doi:\s*/iu,'');
      append('https://doi.org/'+doi.split('/').map(encodeURIComponent).join('/'), 'DOI '+doi, 'paper-doi');
    }
    for (const record of records) {
      if (record.source === 'crossref' && item && R.radarDoi(record.doi) === R.radarDoi(item.doi)) continue;
      append(R.radarPaperUrl(record.source,record), R.RADAR_SOURCES[record.source].name+(record.version?' v'+record.version:''));
    }
    for (const related of records.flatMap(r=>r.relatedPublications || [])) {
      append(R.radarPaperUrl(related.source,related),related.relation==='Preprint of'?'关联正式版':related.relation);
    }
    return links;
  }
  const current = () => state?.radars.find(r => r.id === selected);
  let feedGeneration = 0;
  const journals = window.BrevessJournalMetrics?.createFilters({
    sort:$('paper-sort'), anchor:document.querySelector('.enrichment-controls'),
    change(){ limit = 40; if (state) void safe(() => refresh(true)); }
  });
  $('paper-sort').addEventListener('change', () => { limit = 40; });
  async function refresh(force = false) {
    state = await store.read();
    if (!state.radars.some(r => r.id === selected)) selected = state.radars[0]?.id || null;
    const fingerprint = JSON.stringify([state, selected, revisionNumber, filter, limit, $('unread-only').checked, state.active?.expiresAt > Date.now()]);
    if (!force && fingerprint === lastRender) return;
    lastRender = fingerprint; await render();
  }
  async function render() {
    const ticket = ++feedGeneration;
    $('check-all').disabled=!!batch||!!(state.active?.expiresAt>Date.now())||!state.radars.length;
    $('cancel-check-all').hidden=!batch;
    text('radar-count', String(state.radars.length).padStart(2, '0'));
    const list = $('radar-list'); list.replaceChildren();
    for (const radar of state.radars) {
      const unread = R.radarUnreadCount(radar);
      const button = element('button', 'tracker'); button.type = 'button'; button.setAttribute('aria-pressed', String(radar.id === selected));
      const radarName = element('strong', '', radar.name); radarName.setAttribute('translate', 'no');
      button.append(radarName, element('small', unread ? 'tracker-new' : '', `${unread ? unread+' 篇未读新增 · ' : ''}${!radar.enabled ? '已暂停' : radar.intervalHours ? '每 ' + radar.intervalHours + ' 小时' : '仅手动'}`));
      if(unread){const badge=element('span','tracker-count',String(unread));badge.setAttribute('translate','no');badge.setAttribute('aria-label',T('未读新增')+' '+unread);badge.title=T('未读新增')+' '+unread;button.append(badge);}
      button.addEventListener('click', () => { selected = radar.id; revisionNumber = null; limit = 40; void safe(() => refresh(true)); }); list.append(button);
    }
    const radar = current(); $('empty').hidden = !!radar; $('radar-detail').hidden = !radar;
    $('tracking-info').hidden = !radar; $('no-tracking').hidden = !!radar;
    if (!radar) return;
    const latest = R.radarRevision(radar), revision = radar.revisions.find(v => v.number === revisionNumber) || latest;
    revisionNumber = revision.number;
    R.renderRadarTrend($('radar-trend-chart'),revision,trendMode);
    enrichment?.prepare(radar, revision, state);
    const active = state.active?.expiresAt > Date.now(), mine = active && state.active.id === radar.id;
    const sourceRows=R.radarSourceQueries(revision.sourceQueries?revision:{source:radar.source,query:revision.query});text('source-label',sourceRows.map(row=>R.RADAR_SOURCES[row.source].name).join(' · '));$('pubmed-method').hidden=!sourceRows.some(r=>r.source==='pubmed');text('source-method',sourceRows.map(r=>R.RADAR_SOURCES[r.source].name+'：'+sourceHint(r.source)).join('\n'));
    const statuses=$('source-status');statuses.replaceChildren();statuses.hidden=!revision.sourceQueries;for(const row of sourceRows){const st=revision.sourceStates?.[row.source];statuses.append(element('li','',R.RADAR_SOURCES[row.source].name+' · '+(mine&&state.active.source===row.source?'正在检查':st?.error?'失败：'+st.error.message:st?.lastSuccessAt?'已完成 · '+dateTime(st.lastSuccessAt):'尚未检查')));}
    text('radar-name', radar.name); text('query-preview', revision.sourceQueries?revision.sourceQueries.map(row=>R.RADAR_SOURCES[row.source].name+': '+row.query).join('\n'):revision.query);
    $('radar-name').setAttribute('translate', 'no'); $('query-preview').setAttribute('translate', 'no');
    const history=Array.isArray(revision.baselineHistory)?revision.baselineHistory:[],lastHistory=history.at(-1);
    text('scan-state', mine ? '正在检查来源…' : latest.error ? (latest.error.code==='RADAR_PARTIAL_FAILURE'?'部分来源失败 · 已成功的结果保留':'最近检查失败 · 原进度已保留') : !latest.baselineAt ? '待建立首次基线' : !latest.articles.length ? T('检索完成 · 本窗口无匹配文献') : '已建立基线 · 持续追踪新增');
    const pubmedQuery=sourceRows.find(row=>row.source==='pubmed')?.query;
    const historyLink=$('pubmed-history-link');historyLink.hidden=!pubmedQuery;
    if(pubmedQuery){
      const href='https://pubmed.ncbi.nlm.nih.gov/?term='+encodeURIComponent(pubmedQuery);
      if(historyLink.href!==href){const next=historyLink.cloneNode(true);next.href=href;historyLink.replaceWith(next);}
    }
    $('history-baseline').hidden=!!revision.sourceQueries||!['biorxiv','medrxiv','europepmc'].includes(radar.source)||revision!==latest;
    $('history-baseline').disabled=!!active||!!batch||!latest.baselineAt||latest.windowStart==='0001-01-01';
    $('baseline-history').hidden=!lastHistory;
    text('baseline-history',lastHistory?T(`最近历史补充：${lastHistory.startDay} — ${lastHistory.endDay} · 匹配 ${lastHistory.matched} 篇，追加 ${lastHistory.added} 篇。`):'');
    text('toggle-radar', radar.enabled ? '暂停自动检查' : '启用自动检查');
    $('check-radar').disabled = !!active||!!batch; text('check-radar', mine ? '检查中…' : '立即检查');
    text('last-success', dateTime(latest.lastSuccessAt)); text('last-attempt', dateTime(latest.lastAttemptAt));
    const sameAttempt=latest.lastSuccessAt===latest.lastAttemptAt&&!latest.error;
    $('last-attempt').parentElement.hidden=sameAttempt;
    $('last-success').previousElementSibling.textContent=T(sameAttempt?'最近检查':'最近成功检查');
    text('interval', !radar.enabled ? '已暂停（可手动检查）' : radar.intervalHours ? `每 ${radar.intervalHours} 小时` : '仅手动');
    text('scan-window', revision.lastWindow ? T(`${radar.source==='asta'?'上次检索发表日期：':'上次成功覆盖：'}${revision.lastWindow.startDay==='0001-01-01'?T('全部年份'):revision.lastWindow.startDay} — ${revision.lastWindow.endDay}（含去重重叠窗口）`) : Object.hasOwn(revision,'baselineStartDay') ? T('首次基线')+' · '+(revision.baselineStartDay||T('全部年份')) : `首次回溯 ${revision.baselineDays} 天；检查成功后开始累计新增。`);
    $('scan-error').hidden = !latest.error;
    text('scan-error', latest.error ? `${latest.error.message} 最近成功时间：${dateTime(latest.lastSuccessAt)}。可手动重试。` : '');
    const translated=revision.queryTranslation&&revision.queryTranslation.trim()!==revision.query.trim();
    $('query-translation').hidden=!translated;text('query-translation',translated?T('实际检索式：'+revision.queryTranslation):'');
    const warnings=[...new Set(revision.warnings)];$('query-warnings').hidden=!warnings.length;
    text('query-warnings',warnings.length?'来源提示：'+warnings.join('；'):'');
    const selector = $('revision'); selector.replaceChildren();
    for (const v of [...radar.revisions].reverse()) { const option = element('option', '', `版本 ${v.number}${v === latest ? ' · 当前' : ' · 历史'}`); option.value = v.number; selector.append(option); }
    selector.value = revision.number;
    text('count-new', revision.articles.filter(p => !p.isBaseline).length); text('count-baseline', revision.articles.filter(p => p.isBaseline).length); text('count-all', revision.articles.length);
    for (const button of document.querySelectorAll('[data-filter]')) button.setAttribute('aria-pressed', String(button.dataset.filter === filter));
    const candidates = revision.articles.filter(p => (filter === 'all' || (filter === 'baseline') === p.isBaseline) && (!$('unread-only').checked || !p.read))
      .sort(enrichment.compare);
    const articles = journals?.active() ? await journals.apply(candidates,
      paper => ({...paper,source:paper.source||radar.source,preprint:R.isRadarPreprint(paper,paper.source||radar.source)})) : candidates;
    if (ticket !== feedGeneration) return;
    const order = journals?.ordered ? $('paper-sort').selectedOptions[0].textContent :
      enrichment.isRelevanceSort() ? '相关性从高到低 · 并列按时间' : '时间由新到旧';
    text('feed-description', `${articles.length} 篇 · ${order}${revision !== latest ? ' · 历史检索版本' : ''}`);
    const feed = $('paper-list'); feed.replaceChildren(); let previousDay;
    if (!articles.length) feed.append(element('p', 'feed-empty', !revision.baselineAt ? '首次检查后，基线文献将出现在这里。' : !revision.articles.length ? T('当前窗口无匹配。可补充更早的历史基线，或编辑检索式与回溯范围。') : candidates.length ? T('当前筛选下没有文献。') : filter === 'new' ? '尚无新增文献。首次结果可在“基线”中查看。' : '当前筛选下没有文献。'));
    for (const paper of articles.slice(0, limit)) {
      const day = paper.createdDay || R.radarDay(paper.firstSeenAt);
      if (!journals?.ordered && !enrichment.isRelevanceSort() && day !== previousDay) { feed.append(element('div', 'date-divider', `${day} / ${paper.createdDay ? R.RADAR_SOURCES[(paper.source||radar.source)].date : T('首次发现')}`)); previousDay = day; }
      const article = element('article', 'paper');
      const source = paper.source || radar.source;
      const label = element('div', 'paper-label');
      label.append(element('span', 'badge' + (!paper.isBaseline && !paper.read ? ' badge-new' : ''), paper.isBaseline ? '基线' : paper.read ? '新增 · 已读' : '新增 · 未读'));
      if (paper.publicationDate) {
        const date = element('span', 'paper-date', paper.publicationDate);
        date.title = '来源提供的发表日期';
        date.setAttribute('translate','no');
        label.append(date);
      }
      const metrics = element('span','paper-metrics');
      if (!R.isRadarPreprint(paper,source)) window.BrevessJournalMetrics?.attach(metrics, paper);
      window.BrevessCitations?.attach(metrics, {...paper,source});
      label.append(metrics);
      if (source !== 'pubmed') label.append(element('span','',R.RADAR_SOURCES[source].name));
      const title = element('h3'), link = element('a', '', paper.title || '未提供标题');
      if (paper.title) title.setAttribute('translate', 'no');
      link.href = R.radarPaperUrl((paper.source||radar.source),paper); link.target = '_blank'; link.rel = 'noopener noreferrer'; title.append(link);
      if(R.isRadarPreprint(paper,paper.source||radar.source))label.append(element('span','badge preprint','预印本 · 请核对评审状态'));
      const heading = element('div', 'paper-heading'), publication = element('div', 'paper-publication');
      publication.setAttribute('translate', 'no');
      if (paper.journal) publication.append(element('strong', '', paper.journal));
      heading.append(label, publication); article.append(heading, title);
      if (paper.authors?.length) article.append(element('p', '', paper.authors.slice(0, 5).join(', ') + (paper.authors.length > 5 ? ' et al.' : '')));
      const footer = element('div', 'paper-footer'), links = paperLinks(paper,source);
      if(paper.sourceRecords?.length>1)label.append(element('span','badge','已合并 '+paper.sourceRecords.length+' 条来源记录（DOI/PMID）'));
      const actions = element('div','paper-actions');
      const dismiss = element('button','paper-dismiss',T('已读删除'));
      dismiss.type = 'button';
      dismiss.title = T('从当前雷达版本移除，不影响已加入的课题待读或文献总库');
      dismiss.addEventListener('click', () => safe(async () => {
        dismiss.disabled = true;
        try {
          await store.dismissPaper(radar.id,revision.number,paper.id);
          await refresh(true);
          notice(T('已从当前雷达版本删除。'));
        } finally { dismiss.disabled = false; }
      }));
      const add=element('button','paper-queue',T('加入课题待读'));add.type='button';
      actions.append(add,dismiss);
      add.addEventListener('click',()=>safe(async()=>{
        const queue=window.parent!==window && window.parent.BrevessProjectReadingQueue;
        add.disabled=true;
        try{
          if(!queue){
            const tab=await chrome.tabs.create({url:'about:blank',active:false});
            const key='brevess:radar-queue:'+tab.id;
            try{
              await chrome.storage.session.set({[key]:{radar:radar.id,revision:revision.number,paper:paper.id,score:enrichment.scoreFor(paper)?.score??null}});
              await chrome.tabs.update(tab.id,{url:chrome.runtime.getURL('workbench/index.html#library'),active:true});
            }catch(error){
              await chrome.storage.session.remove(key);
              await chrome.tabs.remove(tab.id).catch(()=>{});
              throw error;
            }
            return;
          }
          const saved=await queue.add(radar.id,revision.number,paper.id,enrichment.scoreFor(paper)?.score);
          if(!saved)return;
          notice('已加入「'+saved.name+'」的课题待读');
          let view=actions.querySelector('[data-open-queued-paper]');
          if(!view){view=element('button','','在文献总库查看');view.type='button';view.dataset.openQueuedPaper='';actions.prepend(view);}
          view.onclick=()=>safe(()=>queue.show(saved));
        } finally{add.disabled=false;}
      }));
      footer.append(links, actions); article.append(footer); enrichment.decorate(article, paper); feed.append(article);
    }
    $('load-more').hidden = articles.length <= limit;
  }
  async function safe(fn) { try { return await fn(); } catch (error) { notice(error.message || '操作失败，请重试。'); } }
  let initialBaseline='', yearSearch=null;
  function resetYears(){
    yearSearch?.abort();yearSearch=null;
    $('preview-years').textContent=T('检索年度分布');
    $('years-results').replaceChildren();text('years-status','');
  }
  function renderYearChart(target,counts) {
    if(!Array.isArray(counts)||counts.some(([y,n])=>!Number.isInteger(y)||y<1||y>9999||!Number.isSafeInteger(n)||n<0))throw Error(T('来源返回的数据不完整'));
    const years=new Map(counts.filter(([,n])=>n>0).sort((a,b)=>a[0]-b[0]));
    if(!years.size){target.append(element('p','hint',T('无匹配文献')));return;}
    const first=years.keys().next().value,last=[...years.keys()].at(-1),max=Math.max(...years.values());
    const plot=element('div','year-plot'),detail=element('output','year-readout',T('选择年份可设置基线起点。'));
    for(let year=first;year<=last;year++){
      const count=years.get(year)||0,bar=element('button','year-bar');
      bar.type='button';bar.dataset.year=year;
      const date=String(year).padStart(4,'0')+'-01-01',label=year+' · '+count.toLocaleString()+' '+T('篇');
      bar.title=label;bar.setAttribute('aria-label',label);
      const fill=element('span','year-fill');fill.style.height=(count/max*100)+'%';bar.append(fill);
      const inspect=()=>{detail.textContent=label;};bar.onfocus=inspect;bar.onpointerenter=inspect;
      bar.disabled=date>$('baseline').max;
      bar.onclick=()=>{$('baseline').value=date;$('baseline').dispatchEvent(new Event('input'));inspect();};
      plot.append(bar);
    }
    const axis=element('div','year-axis');axis.append(element('span','',String(first)),element('span','',String(last)));
    target.append(plot,axis,detail);
  }
  $('preview-years').addEventListener('click',async()=>{
    if(yearSearch){resetYears();return;}
    resetYears();let rows;
    try{rows=R.validateRadarSourceQueries(sourceQueries.values());}catch{ text('years-status',T('请先填写所选来源的检索式。'));return; }
    const controller=new AbortController();yearSearch=controller;
    $('preview-years').textContent=T('取消检索');text('years-status',T('正在检索年度分布…'));
    const jobs=rows.map(async({source,query})=>{
      const group=element('section','year-source');group.append(element('strong','',R.RADAR_SOURCES[source].name));$('years-results').append(group);
      try{
        const counts=await adapters[source].publicationYears(query,{signal:controller.signal});
        if(yearSearch===controller)renderYearChart(group,counts);
      }catch(e){if(yearSearch===controller)group.append(element('p','hint',e.message));}
    });
    await Promise.all(jobs);
    if(yearSearch===controller){yearSearch=null;text('preview-years',T('检索年度分布'));text('years-status','');}
  });
  $('query').addEventListener('input',resetYears);
  $('editor').addEventListener('close',resetYears);
  function edit(radar) {
    editing = radar ? structuredClone(radar) : null;
    text('editor-title', radar ? '编辑文献追踪任务' : '新建文献追踪任务');
    $('name').value = radar?.name || ''; $('query').value = radar?.query || '';
    $('source').value=radar?.source||'pubmed';$('source').disabled=false;sourceQueries.reset(radar);enrichment.editorOpened(radar?.query || '');updateSource();
    $('frequency').value = radar?.intervalHours ?? 24;
    const latest=radar&&R.radarRevision(radar);
    const legacyDate=latest&&!Object.hasOwn(latest,'baselineStartDay')&&(latest.windowStart||R.radarScanWindow(R.radarBaseline(latest),latest.createdAt||radar.createdAt||Date.now()).startDay);
    initialBaseline=radar?.baselineStartDay??legacyDate??'';
    $('baseline').max=R.radarDay(Date.now());$('baseline').value=initialBaseline; $('enabled').checked = radar?.enabled ?? true;
    text('edit-note', radar ? '修改检索式或回溯范围后，会建立新的基线版本；旧文献记录保留在历史版本中。' : '');
    $('edit-note').hidden = !radar;
    text('form-error', ''); preview(); $('editor').showModal(); $('name').focus();
  }
  function sourceHint(id){const def=R.RADAR_SOURCES[id];return T(id==='asta'?'Asta 官方文献检索：输入关键词，按发表日期追踪。不是网页 Deep search；可能含预印本，晚到索引可能漏检。API Key 可在来源连接中配置。':['biorxiv','medrxiv'].includes(id)?'通过 Europe PMC 预印本索引检索。':id==='crossref'?'输入关键词；不使用 PubMed 字段标签或布尔语法。':def.credential?'需要 API Key；可用范围由服务商和机构授权决定。':'使用该来源原生检索语法。')+' '+T('日期口径：')+def.date;}
  function updateSource(){const id=$('source').value,def=R.RADAR_SOURCES[id];$('query').placeholder=def.example;text('source-hint',sourceHint(id));$('validate-query').hidden=id!=='pubmed';preview();}
  function previewPubmed(){
    const query=$('query').value.trim(),isPubmed=$('source').value==='pubmed';
    $('pubmed-check').hidden=!isPubmed;if(!isPubmed)return;
    // Keep the publisher's actual precedence. Only split a top-level operation.
    let depth=0,quoted=false;
    $('boolean-preview').textContent=query.replace(/"|\(|\)|\b(?:AND|OR|NOT)\b/gi,token=>{
      if(token==='"')quoted=!quoted;
      else if(!quoted){if(token==='(')depth++;else if(token===')')depth--;else if(depth===0)return '\n'+token+' ';}
      return token;
    });
    const raw=$('seed-pmids').value.trim(),ids=raw?raw.split(/[\s,，、;；]+/):[];
    const valid=ids.length>0&&ids.length<=20&&ids.every(value=>/^[1-9]\d{0,8}$/.test(value));
    const link=$('seed-preview');link.hidden=!query||!valid;link.removeAttribute('href');
    if(query&&valid)link.href='https://pubmed.ncbi.nlm.nih.gov/?term='+encodeURIComponent('('+query+') AND ('+ids.map(id=>id+'[PMID]').join(' OR ')+')');
    $('seed-error').textContent=raw&&!valid?'请输入最多 20 个数字 PMID。':'';
  }
  $('seed-pmids').addEventListener('input',previewPubmed);
  function preview(){previewPubmed();const id=$('source').value,q=encodeURIComponent($('query').value),urls={asta:'https://asta.allen.ai/',pubmed:'https://pubmed.ncbi.nlm.nih.gov/?term='+q,europepmc:'https://europepmc.org/search?query='+q,biorxiv:'https://europepmc.org/search?query='+encodeURIComponent('('+ $('query').value+') AND SRC:PPR AND PUBLISHER:bioRxiv'),medrxiv:'https://europepmc.org/search?query='+encodeURIComponent('('+ $('query').value+') AND SRC:PPR AND PUBLISHER:medRxiv'),arxiv:'https://arxiv.org/search/?query='+q+'&searchtype=all',crossref:'https://search.crossref.org/?q='+q,wos:'https://www.webofscience.com/wos/woscc/advanced-search',scopus:'https://www.scopus.com/search/form.uri?display=advanced'};$('preview-query').href=urls[id];text('preview-query',id==='asta'?'打开 Asta 网页 ↗':'打开来源检索 ↗');}
  $('source').addEventListener('change',updateSource);
  async function connectionState(){const id=$('connection-source').value,connection=await R.loadRadarConnection(id);if(id!==$('connection-source').value)return;text('connection-state',connection.apiKey?'本机已配置；填写新值可替换。':id==='asta'?'尚未配置 Asta Key；将尝试匿名访问，访问范围和限流由来源决定。':'尚未配置');$('connection-help').href=R.RADAR_SOURCES[id].help;$('institution-token').hidden=id!=='scopus';$('connection-key').value='';$('connection-token').value='';text('connection-message','');}
  $('connections').addEventListener('click',()=>safe(async()=>{await connectionState();$('connections-dialog').showModal();}));
  $('close-connections').addEventListener('click',()=>$('connections-dialog').close());
  $('connections-dialog').addEventListener('close',()=>{$('connection-key').value='';$('connection-token').value='';});
  $('connection-source').addEventListener('change',()=>safe(connectionState));
  $('connection-form').addEventListener('submit',async event=>{event.preventDefault();const id=$('connection-source').value;try{await R.saveRadarConnection(id,{apiKey:$('connection-key').value,instToken:$('connection-token').value});await connectionState();text('connection-message','连接已保存；请立即检查雷达以验证来源授权。');}catch(error){text('connection-message',error.message);}});
  $('remove-connection').addEventListener('click',()=>safe(async()=>{await R.removeRadarConnection($('connection-source').value);await connectionState();}));
  $('new-radar').addEventListener('click', () => edit(null)); $('edit-radar').addEventListener('click', () => edit(current()));
  for (const id of ['close-editor', 'cancel-editor']) $(id).addEventListener('click', () => $('editor').close());
  $('query').addEventListener('input', preview);
  $('radar-form').addEventListener('submit', async event => {
    event.preventDefault();
    try {
      const radar = await store.save({ id: editing?.id, name: $('name').value, ...(editing&&!editing.sourceQueries&&sourceQueries.values().length===1&&sourceQueries.values()[0].source===editing.source?{}:{sourceQueries:sourceQueries.values()}), query:sourceQueries.values()[0]?.query||'', source:editing?.source||sourceQueries.values()[0]?.source||'pubmed', intervalHours: Number($('frequency').value), ...(editing&&!Object.hasOwn(editing,'baselineStartDay')&&$('baseline').value===initialBaseline?R.radarBaseline(editing):{baselineStartDay:$('baseline').value}), enabled: $('enabled').checked }, editing?.editVersion);
      selected = radar.id; revisionNumber = null; filter = 'new'; limit = 40; $('editor').close(); notice('追踪任务已保存。'); await refresh(true); void tick();
    } catch (error) { text('form-error', error.message); }
  });
  $('check-radar').addEventListener('click', () => safe(async () => {
    const id = selected; notice('正在从所选来源检索，请稍候…');
    const pending = service.check(id); setTimeout(() => safe(() => refresh()), 50);
    try {
      const result = await pending;
      if (selected === id) { revisionNumber = null; filter = result.baseline ? 'baseline' : 'new'; limit = 40; }
      notice('');
    } finally { await refresh(true); }
  }));

  let historyTarget=null,historyPending=false;
  const historyStartFor=source=>source==='biorxiv'?'2013-01-01':source==='medrxiv'?'2019-01-01':'1900-01-01';
  $('history-baseline').addEventListener('click',()=>safe(async()=>{
    const radar=current(),revision=R.radarRevision(radar);
    if(!revision.baselineAt||revision.windowStart==='0001-01-01')return;
    const initialStart=revision.windowStart||R.radarScanWindow(R.radarBaseline(revision),revision.baselineAt).startDay;
    historyTarget={id:radar.id,version:revision.number};
    text('history-query',R.RADAR_SOURCES[radar.source].name+' · '+revision.query);
    text('history-date-basis',T('日期口径：')+R.RADAR_SOURCES[radar.source].date);
    $('history-start').value=historyStartFor(radar.source);
    $('history-end').value=new Date(Date.parse(initialStart)-R.DAY).toISOString().slice(0,10);
    $('history-end').max=$('history-end').value;text('history-error','');$('history-dialog').showModal();$('history-start').focus();
  }));
  for(const id of ['close-history','cancel-history'])$(id).addEventListener('click',()=>{if(!historyPending)$('history-dialog').close();});
  $('history-dialog').addEventListener('cancel',event=>{if(historyPending)event.preventDefault();});
  $('history-form').addEventListener('submit',async event=>{
    event.preventDefault();if(historyPending||!historyTarget)return;
    historyPending=true;for(const id of ['confirm-history','close-history','cancel-history','history-start','history-end'])$(id).disabled=true;
    text('history-error',T('正在检索历史基线…'));
    try {
      const result=await service.backfillBaseline(historyTarget.id,historyTarget.version,{startDay:$('history-start').value,endDay:$('history-end').value});
      if(selected===historyTarget.id){filter='baseline';revisionNumber=null;limit=40;}
      notice('');$('history-dialog').close();
      text('history-error','');
    } catch(error){text('history-error',T(error.message||'操作失败，请重试。'));}
    finally{historyPending=false;for(const id of ['confirm-history','close-history','cancel-history','history-start','history-end'])$(id).disabled=false;await refresh(true);}
  });
  $('check-all').addEventListener('click',()=>safe(async()=>{
    if(batch)return;batch=new AbortController();text('batch-status',T('批量检查进度')+' 0/'+state.radars.length);$('batch-results').hidden=true;await refresh(true);
    try{
      const result=await service.checkAll({signal:batch.signal,onProgress:async p=>{
        text('batch-status',T(`批量检查进度 ${p.completed}/${p.total}${p.current?' · '+p.current.name:''}`));await refresh(true);
      }});
      const failed=result.results.filter(r=>r.error||r.partial),success=result.results.length-failed.length,newCount=result.results.reduce((n,r)=>n+(r.newCount||0),0);
      text('batch-status',T(`${result.cancelled?'批量检查已停止':'批量检查完成'} · 成功 ${success}/${result.total} · 失败 ${failed.length} · 新增 ${newCount}`));
      const failures=$('batch-failures');failures.replaceChildren();
      for(const item of failed)failures.append(element('li','',item.name+'：'+(item.error?.message||item.sources.filter(s=>!s.success).map(s=>R.RADAR_SOURCES[s.source].name+'：'+s.error.message).join('；'))));
      $('batch-results').hidden=!failed.length;
    }finally{batch=null;await refresh(true);}
  }));
  $('cancel-check-all').addEventListener('click',()=>{batch?.abort();});
  $('toggle-radar').addEventListener('click', () => safe(async () => {
    const radar = current(); await store.save({ ...radar, enabled: !radar.enabled }, radar.editVersion); await refresh(true); void tick();
  }));
  for (const button of document.querySelectorAll('[data-filter]')) button.addEventListener('click', () => { filter = button.dataset.filter; limit = 40; void safe(() => refresh(true)); });
  $('revision').addEventListener('change', () => { revisionNumber = Number($('revision').value); limit = 40; void safe(() => refresh(true)); });
  for(const button of document.querySelectorAll('[data-trend-mode]'))button.addEventListener('click',()=>{
    trendMode=button.dataset.trendMode;for(const item of document.querySelectorAll('[data-trend-mode]'))item.setAttribute('aria-pressed',String(item===button));
    const radar=current();if(radar)R.renderRadarTrend($('radar-trend-chart'),radar.revisions.find(v=>v.number===revisionNumber)||R.radarRevision(radar),trendMode);
  });
  $('unread-only').addEventListener('change', () => { limit = 40; void safe(() => refresh(true)); });
  $('load-more').addEventListener('click', () => { limit += 40; void safe(() => refresh(true)); });
  async function tick() {
    await safe(async () => {
      background = false;
      try { background = !!(await globalThis.chrome?.alarms?.get('brevess-literature-radar-tick-v1')); } catch {}
      text('schedule-mode', background ? '后台周期检查已接入。浏览器关闭时暂停，重新激活后补查到期任务。' : '当前为页面内周期检查：工作台或雷达页面需保持打开。后台周期检查尚未接入。');
      if (!background) await service.checkDue();
      await refresh();
    });
  }
  document.addEventListener('visibilitychange', () => { if (!document.hidden) void tick(); });
  window.addEventListener('focus', () => { void tick(); });
  enrichment = window.BrevessRadarUI.create({store, adapter, service, refresh, notice});
  void globalThis.SciLLM?.bootstrapInterfaceLanguage?.();
  globalThis.SciLLM?.onInterfaceLanguageChange?.(() => { if (state) void safe(render); });
  void safe(async () => { await refresh(true); await tick(); });
  setInterval(() => safe(() => refresh()), 2000);
  setInterval(tick, 60000);
})();


;/* native/core/input-tools.js */
(function (root) {
  'use strict';
  if (root.BrevessInputTools) return;
  const editingSelector = 'input,textarea,select,[contenteditable]:not([contenteditable="false"]),[role="textbox"],[role="combobox"]';
  function isEditingEvent(event) {
    if (event?.isComposing || event?.keyCode === 229) return true;
    const nodes = [...(event?.composedPath?.() || []), event?.target];
    let active = root.document?.activeElement;
    while (active) { nodes.push(active); active = active.shadowRoot?.activeElement; }
    return nodes.some(node => node?.isContentEditable || node?.closest?.(editingSelector));
  }
  root.BrevessInputTools = { isEditingEvent };
  const doc = root.document;
  if (!doc) return;
  const jobs = new WeakMap();
  let field = null, status = null, sequence = null, provider = null;
  function editable(node) {
    if (!node || node.disabled || node.readOnly) return null;
    if (node.tagName === 'TEXTAREA' || (node.tagName === 'INPUT' && ['text','search','url','tel',''].includes(node.type))) return node;
    if (node.isContentEditable) {
      while (node.parentElement?.isContentEditable) node = node.parentElement;
      return node;
    }
    return null;
  }
  const read = node => 'value' in node ? node.value : node.textContent;
  function paint(message = '') {
    if (!status && message) {
      status = doc.createElement('output'); status.dataset.sciPluginUi = 'true';
      status.setAttribute('role','status'); status.setAttribute('aria-live','polite');
      status.style.cssText='position:fixed;bottom:16px;right:16px;z-index:2147483647;padding:8px 12px;background:white;color:#222;border:1px solid #ccc;border-radius:6px;font:13px sans-serif;pointer-events:none';
      doc.documentElement.append(status);
    }
    if(status){status.textContent=message;status.hidden=!message;}
  }
  function focus(event) {
    const next = editable(event.composedPath?.()[0] || event.target);
    if (field !== next) { if (field) jobs.get(field)?.abort(); paint(); sequence = null; }
    field = next;
  }
  function caretOffset(node) {
    if ('selectionStart' in node) return node.selectionStart === node.selectionEnd ? node.selectionStart : null;
    const selection = doc.getSelection();
    if (!selection?.isCollapsed || !selection.rangeCount || !node.contains(selection.anchorNode)) return null;
    const range = selection.getRangeAt(0).cloneRange(); range.selectNodeContents(node);
    range.setEnd(selection.anchorNode, selection.anchorOffset); return range.toString().length;
  }
  function write(node, value) {
    if (node.isContentEditable) {
      const selection = doc.getSelection(), range = doc.createRange();
      range.selectNodeContents(node);
      selection.removeAllRanges(); selection.addRange(range);
      if (doc.execCommand('insertText', false, value)) return;
      range.deleteContents();
      const text = doc.createTextNode(value);
      range.insertNode(text); range.setStartAfter(text); range.collapse(true);
      selection.removeAllRanges(); selection.addRange(range);
    } else {
      const proto = node.tagName === 'TEXTAREA' ? root.HTMLTextAreaElement.prototype : root.HTMLInputElement.prototype;
      Object.getOwnPropertyDescriptor(proto, 'value').set.call(node, value);
      node.setSelectionRange?.(value.length, value.length);
    }
    node.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
  }
  async function translate(node, snapshot, source) {
    const controller = new AbortController(); jobs.get(node)?.abort(); jobs.set(node, controller);
    paint('正在翻译…');
    try {
      if (!root.BrevessLocalTranslator) throw Error('翻译引擎未就绪');
      provider ||= root.BrevessLocalTranslator.createProvider({ sourceLanguage: 'zh', targetLanguage: 'en' });
      await provider.initialize({ signal: controller.signal });
      const result = await provider.translate(source, { signal: controller.signal, foreground: true });
      if (!controller.signal.aborted && field === node && node.isConnected && read(node) === snapshot && jobs.get(node) === controller) {
        jobs.delete(node); write(node, typeof result === 'string' ? result : result.translatedText);
      }
      if (field === node) paint();
    } catch (error) {
      if (field === node && !controller.signal.aborted) { paint('翻译失败：' + String(error?.message || error) + '；可再按三次空格重试'); }
    } finally { if (jobs.get(node) === controller) jobs.delete(node); }
  }
  doc.addEventListener('focusin', focus, true);
  doc.addEventListener('input', event => { const node = editable(event.composedPath?.()[0] || event.target); if (node) jobs.get(node)?.abort(); }, true);
  doc.addEventListener('focusout', event => {
    const current = editable(event.composedPath?.()[0] || event.target);
    if (current && current === field && !current.contains(event.relatedTarget)) {
      jobs.get(current)?.abort(); sequence = null; field = null; paint();
    }
  }, true);
  doc.addEventListener('compositionstart', () => { sequence = null; }, true);
  doc.addEventListener('keydown', event => {
    const node = editable(event.composedPath?.()[0] || event.target);
    if (!node || event.defaultPrevented || event.isComposing || event.keyCode === 229 || event.repeat ||
        event.ctrlKey || event.altKey || event.metaKey || event.shiftKey || event.key !== ' ') { sequence = null; return; }
    const now = Date.now(), current = read(node), caret = caretOffset(node);
    if (caret == null || !/\p{Script=Han}/u.test(current) || current.length > 12002) { sequence = null; return; }
    field = node;
    // Save the original before the browser inserts the first space. On macOS
    // the second may become a period, and contenteditable often inserts NBSP.
    const suffix = current.slice(caret);
    const added = sequence ? current.slice(sequence.prefix.length, caret) : '';
    if (!sequence || sequence.node !== node || now - sequence.time > 900 ||
        !current.startsWith(sequence.prefix) || suffix !== sequence.suffix ||
        !/^(?:[ \u00a0\u3000]{1,2}|[.。][ \u00a0\u3000]?)$/.test(added)) {
      sequence = {node, time: now, count: 1, prefix: current.slice(0,caret), suffix,
        source: node.isContentEditable ? node.innerText : current};
      return;
    }
    sequence.time = now;
    if (++sequence.count < 3) return;
    const source = sequence.source; sequence = null;
    event.preventDefault();
    void translate(node, current, source);
  }, true);
  root.addEventListener('pagehide', () => { if (field) jobs.get(field)?.abort(); provider?.destroy(); status?.remove(); status=null; }, { once: true });
})(globalThis);


;/* native-radar.js */
/* The real radar renders a public, dated example; no scheduled network scans. */
(() => {
 const demo=window.__websiteDemo;demo.surface='radar';
 const notify=message=>{const n=document.getElementById('notice');n.textContent=message;};
 const needsInstall=new Set(['connections','toggle-radar','check-radar','check-all','confirm-history','score-papers','backfill-abstracts','validate-query']);
 document.addEventListener('click',e=>{
   const b=e.target.closest('button');
   if(needsInstall.has(b?.id)){e.preventDefault();e.stopImmediatePropagation();notify('官网展示 AlphaFold 公开示例；实时检索、定时追踪和模型评分请在插件中使用。');return;}
   if(b?.id==='generate-query'){e.preventDefault();e.stopImmediatePropagation();document.getElementById('query-candidate-area').hidden=false;document.getElementById('query-candidate').value='AlphaFold[Title/Abstract] AND protein structure[Title/Abstract]';document.getElementById('query-ai-status').textContent='预置检索式示例，请按研究问题修改。';return;}
   const link=e.target.closest('a');if((link?.closest('h3')&&link.href.includes('34265844'))||link?.href===BV_DEMO_DATA.source){e.preventDefault();parent.parent.postMessage({source:'brevess-native-demo',type:'jump',id:'abstract'},location.origin);}
 },true);
 document.getElementById('radar-form').addEventListener('submit',e=>{e.preventDefault();e.stopImmediatePropagation();notify('已预览检索式。实际保存与追踪请在插件中完成。');document.getElementById('editor').close();},true);
 addEventListener('message',e=>{if(e.source===parent&&e.origin===location.origin&&e.data?.source==='brevess-website'&&e.data.type==='language')SciLLM.setInterfaceLanguage(e.data.language,document);});
})();

