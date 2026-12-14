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
