(function attach(root, factory) {
  const api = factory(root.SciLLM || {});
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.SciLLM = Object.assign(root.SciLLM || {}, api);
})(typeof globalThis !== 'undefined' ? globalThis : this, function factory(shared) {
  const splitCaptionHeadings = new WeakMap();
  const FIGURE_PANEL_DIRECTORY_VERSION = '20-inline-legend';
  const FIGURE_SELECTOR = [
    'figure',
    '[role="figure"]',
    '.figure',
    '.fig',
    '.figure-wrap',
    '.figure-container',
    '.article-figure',
    '.fig-inline-img-set',
    '.ivytablediv[id^="F"]'
  ].join(',');
  const CAPTION_SELECTOR = [
    'figcaption',
    '.caption',
    '.captions',
    '.figure__caption',
    '.figure-caption',
    '.fig-caption',
    '.c-article-section__figure-description',
    '[data-test="figure-caption"]',
    '[data-test="figure-description"]',
    '[class*="figure"][class*="caption"]'
  ].join(',');
  const STANDALONE_CAPTION_SELECTOR = [
    CAPTION_SELECTOR,
    'summary',
    '[data-figure-caption]',
    '[aria-label*="Extended Data Figure" i]',
    '[aria-label*="Supplementary Figure" i]'
  ].join(',');
  const ACCORDION_FIGURE_SELECTOR = [
    'details',
    '[class*="accordion-item"]',
    '[class*="accordion__item"]',
    '[data-accordion-item]',
    '[role="group"]'
  ].join(',');
  const NATURE_ARTICLE_SECTION_SELECTOR = '.c-article-section';
  const NATURE_SECTION_TITLE_SELECTOR = [
    '.c-article-section__title',
    '[data-test="section-title"]',
    'h2',
    'h3',
    'h4'
  ].join(',');
  const NATURE_SECTION_CONTENT_SELECTOR = [
    '.c-article-section__content',
    '[data-test="section-content"]'
  ].join(',');
  const NATURE_SUPPLEMENTARY_ITEM_SELECTOR =
    '.c-article-supplementary__item,[data-test="supplementary-item"]';
  const NATURE_SUPPLEMENTARY_TITLE_SELECTOR = [
    '.c-article-supplementary__title [data-test="supp-info-link"]',
    '.c-article-supplementary__title',
    '[data-test="supp-info-link"]'
  ].join(',');
  const NATURE_SUPPLEMENTARY_DESCRIPTION_SELECTOR =
    '.c-article-supplementary__description,[data-test="supp-info-description"]';
  const LABEL_SELECTOR = '.fig-label,.figure-label,[class*="fig-label"]';
  const STRUCTURAL_CAPTION_SELECTOR = [
    'figcaption',
    '.caption',
    '.captions',
    '.figure__caption',
    '.figure-caption',
    '.fig-caption',
    '[data-test="figure-caption"]',
    '[class*="figure"][class*="caption"]'
  ].join(',');
  const PANEL_LABEL_SELECTOR = [
    '[data-panel]',
    '[data-panel-label]',
    '.panel-label',
    '.subfigure-label',
    '[class*="panel"][class*="label"]'
  ].join(',');
  const STRUCTURED_PANEL_CAPTION_SELECTOR = [
    '[data-test="bottom-caption"]',
    '.c-article-section__figure-description',
    '.c-article-supplementary__description'
  ].join(',');
  const EXCLUDED_ANCESTOR_SELECTOR = [
    '[data-sci-plugin-ui]',
    '[data-sci-translation]',
    'aside',
    'nav',
    'footer',
    '.references',
    '.bibliography',
    '.recommended',
    '.related',
    '.app-nls-widget',
    '[data-test="nls-component"]',
    '[aria-hidden="true"]'
  ].join(',');
  const EXCLUDED_LABEL = /\b(?:supporting information|graphical abstract|scheme|table)\b|\u8865\u5145(?:\u56fe|\u6750\u6599)|\u56fe\u6587\u6458\u8981/i;
  const SOURCE_UI_SELECTOR = '[data-sci-plugin-ui],[data-sci-translation]';

  const captionDisclosureAttempts = new WeakSet();
  const captionDisclosurePending = new WeakMap();

  // Some publishers (e.g. eLife ToggleableCaption) replace the full paragraph
  // with a preview. Hidden DOM needs no action: sourceText already reads it.
  // Reveal only a native disclosure inside a caption, before source admission.
  function prepareArticleFigureCaptions(documentLike, { timeoutMs = 350 } = {}) {
    if (!documentLike?.querySelectorAll) return Promise.resolve({ expanded: 0 });
    if (captionDisclosurePending.has(documentLike)) return captionDisclosurePending.get(documentLike);
    const tasks = [];
    const controls = Array.from(documentLike.querySelectorAll('button,[role="button"],a[aria-controls],a[href^="#"]'));
    for (const control of controls) {
      const caption = control.closest?.(CAPTION_SELECTOR + ',[data-figure-caption]');
      if (!caption || control.isConnected === false || control.disabled ||
          control.getAttribute?.('type') === 'submit' ||
          control.closest?.('nav,aside,footer,form,[data-sci-plugin-ui],[data-sci-translation]') ||
          control.getAttribute?.('aria-expanded') === 'true' || captionDisclosureAttempts.has(control)) continue;
      const label = String(control.textContent || '').replace(/[«»‹›…]/g, '').replace(/\s+/g, ' ').trim();
      if (!/^(?:(?:see|read|show|view)\s+more|(?:show|view|expand)\s+(?:(?:the|full|complete)\s+)?(?:caption|legend)|(?:展开|显示)(?:完整|全部)?(?:图注|图例)|(?:展开|显示|查看)更多)$/i.test(label)) continue;
      const targetId = String(control.getAttribute?.('aria-controls') || '').trim();
      const href = control.getAttribute?.('href');
      if (href && href !== '#' && (!href.startsWith('#') || targetId && href !== '#' + targetId)) continue;
      const id = targetId || (href?.startsWith('#') ? href.slice(1) : '');
      if (id) {
        const target = documentLike.getElementById?.(id);
        if (!target || !caption.contains?.(target)) continue;
        // A hidden body can already provide its scientific source text. A
        // visible preview with aria-controls still needs to be expanded.
        const hidden = target.hidden || target.getAttribute?.('aria-hidden') === 'true' ||
          documentLike.defaultView?.getComputedStyle?.(target)?.display === 'none';
        if (hidden && sourceText(target).trim()) continue;
      }
      if (typeof control.click !== 'function') continue;
      captionDisclosureAttempts.add(control);
      tasks.push(new Promise(resolve => {
        const before = sourceText(caption);
        let observer, timer, finished = false;
        const finish = () => {
          if (finished) return;
          finished = true; observer?.disconnect(); clearTimeout(timer);
          resolve(sourceText(caption) !== before);
        };
        const changed = () => { if (sourceText(caption) !== before) finish(); };
        const Observer = documentLike.defaultView?.MutationObserver;
        if (Observer) {
          observer = new Observer(changed);
          observer.observe(caption, { childList: true, subtree: true, characterData: true });
        }
        try { control.click(); } catch (_) { finish(); return; }
        changed();
        if (!finished) {
          if (!Observer) finish();
          else timer = setTimeout(finish, Math.max(0, Math.min(350, timeoutMs)));
        }
      }));
    }
    const pending = Promise.all(tasks).then(results => ({ expanded: results.filter(Boolean).length }))
      .finally(() => captionDisclosurePending.delete(documentLike));
    captionDisclosurePending.set(documentLike, pending);
    return pending;
  }

  let figureUiCache = null;
  function isSourceUi(element) {
    if (!element) return false;
    if (figureUiCache?.has(element)) return figureUiCache.get(element);
    const isUi = Boolean(element.matches?.(SOURCE_UI_SELECTOR) || element.closest?.(SOURCE_UI_SELECTOR));
    figureUiCache?.set(element, isUi);
    return isUi;
  }

  // Keep inline source notation and real block boundaries; exclude display UI.
  // This module can load without article-extractor, so filtering is self-contained.
  let figureTextCache = null;
  function sourceText(element) {
    if (!element) return '';
    if (figureTextCache?.has(element)) return figureTextCache.get(element);
    if (isSourceUi(element)) return '';
    const visit = node => {
      if (node.nodeType === 3) return String(node.nodeValue || '');
      if (node.nodeType && node.nodeType !== 1) return '';
      if (node.matches?.(SOURCE_UI_SELECTOR)) return '';
      if (node.matches?.('button,[role="button"]') && node.closest?.(CAPTION_SELECTOR)) return '';
      const children = Array.from(node.childNodes || []);
      if (!children.length) return String(node.textContent || '');
      let inCaption;
      return children.map(child => {
        const part = visit(child);
        // Adjacent publisher blocks do not imply inline adjacency. Cell/Elsevier
        // places an unpunctuated title in <p> and its first (A) clause in <div>.
        // Preserve that boundary before parsing; never split inline sup/sub/math
        // notation or infer a Panel label that is absent from the source.
        const tag = child.tagName || '';
        if (!/^(?:BR|P|DIV|LI|DT|DD|FIGCAPTION|H[1-6])$/i.test(tag)) return part;
        inCaption ??= Boolean(node.matches?.(CAPTION_SELECTOR) || node.closest?.(CAPTION_SELECTOR));
        if (!inCaption) return part;
        if (/^BR$/i.test(tag)) return '\n';
        return part ? '\n' + part + '\n' : part;
      }).reduce((text, part, index) => {
        // A Figure label and a separate compact reference can be adjacent DOM
        // nodes (Figure 2 | 2N). Preserve that boundary without changing normal
        // scientific inline notation, numbers, or source quotation spacing.
        const separated = /\bfig(?:ure)?\.?\s*(?:S\s*)?\d{1,3}$/i.test(text) &&
          /^\d{1,3}[A-Z]\b/.test(part);
        const printedLabel = children[index - 1]?.matches?.('.caption-number,.ltx_tag_figure,.figure__label,.fig-label,.figlabel,.label') &&
          /^\S/u.test(part) && !/\s$/u.test(text);
        return text + (separated || printedLabel ? ' ' : '') + part;
      }, '');
    };
    const value = visit(element);
    figureTextCache?.set(element, value);
    return value;
  }

  function normalizeText(value) {
    return String(value || '').normalize('NFKC').replace(/\s+/g, ' ').trim();
  }

  function normalizePanelCaption(value) {
    // A paragraph boundary separates a title's "related to Figure 1" from
    // the next legend marker. Flattening it turns that marker into a citation.
    return String(value || '').normalize('NFKC').replace(/Open in a new tab(?=\s|$|[A-Z(])/g,' ').replace(/\r\n?/g, '\n')
      .replace(/[^\S\n]+/g, ' ').replace(/ *\n(?: *\n)* */g, '\n').trim();
  }

  function parseFigureLabel(value) {
    // Publisher controls and the real caption can be adjacent DOM nodes whose
    // textContent is concatenated, for example `full-size imageFigure 1`.
    // Restore that lost boundary before applying the conservative label parser.
    // Cell also inserts the product name `Figure360 author presentation` into
    // some captions. It is branding, not Figure 360, and must be removed before
    // scanning the same caption for the real Figure 1/2/3 label.
    const text = normalizeText(value)
      .replace(
        /\bFigure360(?=\s+(?:author\s+)?presentation\b)/gi,
        'Figure viewer'
      )
      .replace(
        /([a-z0-9)])(?=fig(?:ure)?s?\.?\s*(?:S\s*)?\d{1,3}(?!\d))/gi,
        '$1 '
      );
    if (!text) return null;
    const firstLabel = /(?:\bfig(?:ure)?s?\.?\s*|图\s*)(?:[A-Z]\s*)?\d{1,3}/iu.exec(text);
    const appendix = /(?:\bfig(?:ure)?s?\.?\s*|图\s*)([A-RT-Z])([1-9]\d{0,2})(?!\d)/iu.exec(text);
    if (appendix && appendix.index === firstLabel?.index && !EXCLUDED_LABEL.test(text.slice(0, appendix.index))) {
      const figureNumber = Number(appendix[2]), appendixLetter = appendix[1].toUpperCase();
      const figureCode = appendixLetter + figureNumber;
      return {figureNumber, appendixLetter, figureCode, figureSeries:'appendix', isSupplemental:true,
        figureId:'figure-' + figureCode.toLowerCase(), figureLabel:'Figure ' + figureCode};
    }
    const extendedMatch = /\bextended\s+data\s+fig(?:ure)?s?\.?\s*(\d{1,3})(?!\d)/iu.exec(text);
    if (extendedMatch && (!firstLabel || extendedMatch.index <= firstLabel.index)) {
      const labelPrefix = text.slice(0, extendedMatch.index).trim();
      if (EXCLUDED_LABEL.test(labelPrefix)) return null;
      const figureNumber = Number(extendedMatch[1]);
      if (!Number.isInteger(figureNumber) || figureNumber < 1 || figureNumber > 999) {
        return null;
      }
      return {
        figureNumber,
        figureCode: `ED${figureNumber}`,
        figureSeries: 'extended-data',
        isSupplemental: true,
        figureId: `figure-ed${figureNumber}`,
        figureLabel: `Extended Data Figure ${figureNumber}`
      };
    }
    const match = text.match(/(?:\bfig(?:ure)?s?\.?\s*|\u56fe\s*)(S\s*)?(\d{1,3})(?!\d)/i);
    if (!match) return null;
    const labelPrefix = text.slice(0, match.index).trim();
    if (EXCLUDED_LABEL.test(labelPrefix)) return null;
    // eLife numbers supplements within a parent Figure, not as global S1/S2.
    // Only extend the first label; a later citation cannot rename this Figure.
    const scoped = /^fig(?:ure)?\.?\s*([1-9]\d{0,2})\s*[-\u2010-\u2015\u2212]\s*figure\s+supplement\s+([1-9]\d{0,2})(?!\d)/i.exec(text.slice(match.index));
    if (scoped) {
      const figureNumber = Number(scoped[1]), supplementNumber = Number(scoped[2]);
      return { figureNumber, supplementNumber, figureCode: `${figureNumber}-S${supplementNumber}`,
        figureSeries: 'supplemental', isSupplemental: true,
        figureId: `figure-${figureNumber}-s${supplementNumber}`,
        figureLabel: `Figure ${figureNumber}\u2014figure supplement ${supplementNumber}` };
    }
    const isSupplemental = Boolean(match[1]) || /\bsupplement(?:ary|al)?\b|\u8865\u5145/i.test(labelPrefix);
    const figureNumber = Number(match[2]);
    if (!Number.isInteger(figureNumber) || figureNumber < 1 || figureNumber > 999) return null;
    const figureCode = (isSupplemental ? 'S' : '') + figureNumber;
    return {
      figureNumber,
      figureCode,
      figureSeries: isSupplemental ? 'supplemental' : 'main',
      isSupplemental,
      figureId: 'figure-' + figureCode.toLowerCase(),
      figureLabel: 'Figure ' + figureCode
    };
  }

  function normalizeFigureReference(value) {
    if (value && typeof value === 'object') {
      const figureNumber = Number(value.figureNumber);
      if (!Number.isInteger(figureNumber)) return null;
      const appendixLetter = value.figureSeries === 'appendix' && /^[A-RT-Z]$/.test(value.appendixLetter) ? value.appendixLetter : '';
      const figureSeries = appendixLetter ? 'appendix' : value.figureSeries === 'extended-data'
        ? 'extended-data'
        : Boolean(value.isSupplemental) ? 'supplemental' : 'main';
      return {
        figureNumber,
        figureSeries, ...(appendixLetter ? {appendixLetter} : {}),
        ...(Number.isInteger(value.supplementNumber) && value.supplementNumber > 0
          ? { supplementNumber: value.supplementNumber } : {}),
        isSupplemental: figureSeries !== 'main'
      };
    }
    const figureNumber = Number(value);
    return Number.isInteger(figureNumber)
      ? { figureNumber, figureSeries: 'main', isSupplemental: false }
      : null;
  }

  function isCaptionVariableParenthesis(text, index) {
    const before = text.slice(0, index);
    const anatomical = /\b(axons?|paranodes?|dendrites?|mitochondri(?:a|on)|nucle(?:us|i)|cytoplasm|myelin)\s*$/i.exec(before);
    const symbol = /^\(\s*([A-Z])\s*[;)]/.exec(text.slice(index));
    if (anatomical && symbol && symbol[1] === anatomical[1][0].toUpperCase()) return true;
    const marker = /^\([^)]{1,80}\)/.exec(text.slice(index));
    if (!marker) return false;
    // A new legend heading may use either case. Inline quantity definitions,
    // such as "mean distance (d) per disease", do not introduce a Panel.
    if (/(?:^|[.!?;:|\n])\s*$/.test(before)) return false;
    const after = text.slice(index + marker[0].length);
    // Anatomical labels define structures visible inside a micrograph, not
    // lettered Panels. Keep actual heading "(P) ..." and references intact.
    return /\b(?:distance|roughness|sample\s+size|number\s+of\s+(?:mice|animals|cells|samples|replicates)|degrees\s+of\s+freedom|[pr][ -]?value|(?:correlation\s+)?coefficient|statistic)\s*$/i.test(before) ||
      /^\s*(?:is|denotes|represents)\s+(?:the\s+)?(?:number|sample\s+size|probability|coefficient|statistic|distance)\b/i.test(after);
  }

  function captionParenthesisDepths(text) {
    const depths = new Uint16Array(text.length + 1);
    let depth = 0;
    for (let index = 0; index < text.length; index += 1) {
      depths[index] = depth;
      if (text[index] === '(' || text[index] === '（') depth += 1;
      else if (text[index] === ')' || text[index] === '）') depth = Math.max(0, depth - 1);
    }
    depths[text.length] = depth;
    return depths;
  }

  function isLocalPanelParenthesis(text, index, hasCaptionIdentity = false) {
    // Parenthesized grammatical suffixes in protein(s)/mitogen(s) are not
    // headings. Nor is the parenthesis following an explicit Figure citation.
    if (/[\p{L}\p{N}]/u.test(text[index - 1] || '')) return false;
    if (isCaptionVariableParenthesis(text, index)) return false;
    // A metal followed by its Roman oxidation state is not a panel label.
    if (/^\([IVX]\)/u.test(text.slice(index)) &&
        /\b(?:copper|iron|silver|gold|cobalt|nickel|chromium|manganese|platinum|palladium|vanadium|ruthenium|titanium|Cu|Fe|Ag|Au|Co|Ni|Cr|Mn|Pt|Pd|Ru|Ti)\s*$/iu
          .test(text.slice(Math.max(0, index - 20), index))) return false;
    if (hasCaptionIdentity && /^(?:(?:extended\s+data|supplement(?:ary|al)?)\s+)?fig(?:ure)?\.?\s*(?:S\s*)?\d{1,3}(?:\s*[-\u2010-\u2015\u2212]\s*figure\s+supplement\s+\d{1,3})?[.:|]?\s*$/i.test(text.slice(0,index))) return true;
    // Only a source paragraph's explicit uppercase marker in an identified
    // caption can supersede the Figure-citation guard. Inline references and
    // lower-case suffixes still use the conservative path below.
    if (hasCaptionIdentity && /\n *$/.test(text.slice(0, index)) &&
        /^\([A-Z](?=[\s,;&)\-\u2010-\u2015\u2212])/.test(text.slice(index))) return true;
    return !/\b(?:extended\s+data\s+)?fig(?:ure)?s?\.?\s*(?:S\s*)?\d{1,3}(?:\s*[-\u2010-\u2015\u2212]\s*figure\s+supplement\s+\d{1,3})?[A-Za-z]?\s*$/i
      .test(text.slice(Math.max(0, index - 100), index));
  }

  function sameFigureIdentity(left, right) {
    return Boolean(left && right && left.figureNumber === right.figureNumber &&
      left.figureSeries === right.figureSeries && left.appendixLetter === right.appendixLetter &&
      (left.supplementNumber || 0) === (right.supplementNumber || 0));
  }

  function namedPanelReferenceIsLocal(text, match, target) {
    if (!target) return true;
    const figurePattern = '\\b(?:(?:extended\\s+data|supplement(?:ary|al)?)\\s+)?fig(?:ure)?s?\\.?\\s*(?:S\\s*)?\\d{1,3}(?:\\s*[-\u2010-\u2015\u2212]\\s*figure\\s+supplement\\s+\\d{1,3})?(?![\\dA-Za-z])';
    const prefix = text.slice(0, match.index);
    const references = [...prefix.matchAll(new RegExp(figurePattern, 'gi'))];
    const preceding = references.at(-1);
    // An explicit owner in this clause also owns “Figure 2, panels Q and R”.
    // Periods inside “Fig.” are part of the reference, not clause boundaries.
    if (preceding && !/[.!?;|\n]/.test(prefix.slice(preceding.index + preceding[0].length)) &&
        !sameFigureIdentity(parseFigureLabel(preceding[0]), target)) return false;
    const following = new RegExp('^\\s*(?:(?:of|in|from)\\s+|\\(\\s*)(' + figurePattern + ')', 'i')
      .exec(text.slice(match.index + match[0].length));
    return !following || sameFigureIdentity(parseFigureLabel(following[1]), target);
  }

  function extractPanelHints(caption, figureReference = null, knownLocalPanels = []) {
    const panels = new Set();
    // Exclude the statistical abbreviation before reading single-letter
    // sentence starts. Keep the offsets used by the depth checks stable.
    const text = normalizePanelCaption(caption).replace(/\bN\.\s*S(?=[.,;:])/giu, m => ' '.repeat(m.length));
    const depths = captionParenthesisDepths(text);
    const target = (figureReference == null ? null : normalizeFigureReference(figureReference)) || parseLeadingFigureLabel(text);
    const addRange = (firstLabel, lastLabel = firstLabel) => {
      const start = firstLabel.charCodeAt(0);
      const end = lastLabel.charCodeAt(0);
      if (end < start || end - start > 25) return;
      for (let code = start; code <= end; code += 1) panels.add(String.fromCharCode(code));
    };
    for (const match of text.matchAll(/\(([^)]{1,80})\)/g)) {
      if (depths[match.index]) continue;
      if (!isLocalPanelParenthesis(text, match.index, Boolean(target && target.figureNumber >= 1 && target.figureNumber <= 999))) continue;
      const rawContent = match[1].trim();
      if (/^[ivx]+$/.test(rawContent)) continue;
      const content = rawContent.toUpperCase();
      if (!/^[A-Z](?:\s*[-\u2010-\u2015\u2212]\s*[A-Z])?(?:(?:\s*(?:,|;|&)\s*(?:(?:and|or)\s+)?|\s+(?:and|or)\s+)[A-Z](?:\s*[-\u2010-\u2015\u2212]\s*[A-Z])?)*$/i.test(content)) continue;
      for (const range of content.matchAll(/\b([A-Z])\s*[-\u2010-\u2015\u2212]\s*([A-Z])\b/g)) {
        addRange(range[1], range[2]);
      }
      for (const label of content.matchAll(/\b([A-Z])\b/g)) {
        addRange(label[1]);
      }
    }
    // Inline references can qualify a condition or an explanation with a
    // semicolon: "(control; A–C)" and "(Q; filled circles ...)". They add
    // directory identities, but do not become caption section boundaries.
    const qualifiedGroup = '[A-Z](?:\\s*[-\\u2010-\\u2015\\u2212]\\s*[A-Z])?(?:\\s*[,;&]\\s*[A-Z](?:\\s*[-\\u2010-\\u2015\\u2212]\\s*[A-Z])?)*';
    const qualified = new RegExp(`\\(\\s*(?:[^;()]{2,40};\\s*)?(${qualifiedGroup})\\s*(?=;|\\))`, 'gi');
    for (const match of text.matchAll(qualified)) {
      if (!match[0].includes(';') && text[match.index + match[0].length] !== ';') continue;
      if (depths[match.index] || !isLocalPanelParenthesis(text,match.index,Boolean(target))) continue;
      expandCaptionPanelGroup(match[1]).forEach(label => addRange(label));
    }
    for (const match of text.matchAll(/(?<![\p{L}\p{N}\p{M}_])(?:panels?|subpanels?)\s+([A-Z](?:\s*[-\u2010-\u2015\u2212]\s*[A-Z])?(?:(?:\s*[,;&]\s*|\s+(?:and|or|to)\s+)[A-Z](?:\s*[-\u2010-\u2015\u2212]\s*[A-Z])?)*)(?![\p{L}\p{N}\p{M}_])/giu)) {
      if (!namedPanelReferenceIsLocal(text, match, target)) continue;
      const group = match[1].toUpperCase();
      for (const range of group.matchAll(/\b([A-Z])\s*[-\u2010-\u2015\u2212]\s*([A-Z])\b/g)) {
        addRange(range[1], range[2]);
      }
      for (const label of group.matchAll(/\b([A-Z])\b/g)) addRange(label[1]);
    }
    for (const match of text.matchAll(/(?<![\p{L}\p{N}\p{M}_])((?:extended\s+data\s+)?fig(?:ure)?s?\.?\s*(?:S\s*)?\d{1,3})\s*([A-Z])(?![\p{L}\p{N}\p{M}_])/giu)) {
      // A publisher may join a Figure label and an unpunctuated title, e.g.
      // “Extended Data Fig. 5 T cell clones”. The cell type belongs to the title.
      if (/\d\s+[BT]$/i.test(match[0]) && /^[-\s]+(?:cells?|lymphocytes?)\b/i.test(text.slice(match.index + match[0].length))) continue;
      if (sameFigureIdentity(parseFigureLabel(match[1]), target)) addRange(match[2].toUpperCase());
    }
    // Nature and several other publishers commonly write legend markers as
    // lowercase `a, ... b–d, ... e,f, ...`. Inline markup can make textContent
    // concatenate the marker and prose without a space, so whitespace after a
    // sentence boundary cannot be required here. Exclude glossary entries such
    // as `n.c., necrotic core` and `T, T cells`, which otherwise look like
    // single-letter Panel markers after a period or semicolon.
    for (const match of text.matchAll(
      /(?:^|[.|][)）\]]*\s*)\(?([A-Z](?:\s*[-\u2010-\u2015\u2212]\s*[A-Z])?(?:(?:\s*(?:,|;|&)\s*(?:(?:and|or)\s+)?|\s+(?:and|or|to)\s+)[A-Z](?:\s*[-\u2010-\u2015\u2212]\s*[A-Z])?)*)\)?\s*(?!\.\s*[A-Z]\.)(?!,\s*\1\b)(?=[:,.])/gi
    )) {
      if (depths[match.index + match[0].indexOf(match[1])]) continue;
      const group = match[1].toUpperCase();
      // Author initials such as "Gerdt, J. P." are not legend headings.
      // Lowercase expansions in a run of glossary entries are not headings.
      if (/^[A-Z]$/.test(group) && /^[:,]\s*[a-z][^.;]*;\s*[A-Z][A-Z0-9-]{0,7}[:,]\s*[a-z][^.;]*;\s*[A-Z][A-Z0-9-]{0,7}[:,]/u.test(text.slice(match.index + match[0].length))) continue;
      if (/^[A-Z]$/.test(group) && /\b[A-Z]\.\s*$/.test(text.slice(0, match.index + match[0].indexOf(match[1]))) &&
          text[match.index + match[0].length] === '.') continue;
      if (/^\.[A-Z]$/i.test(match[0]) && text[match.index + match[0].length] === '.') {
        continue;
      }
      for (const range of group.matchAll(/\b([A-Z])\s*[-\u2010-\u2015\u2212]\s*([A-Z])\b/g)) {
        addRange(range[1], range[2]);
      }
      for (const label of group.matchAll(/\b([A-Z])\b/g)) addRange(label[1]);
    }
    const plainLegendGroups = [];
    // Native Nature legends also use `a) Results` and bare `a Schematic`.
    // Require a clause boundary and multiple consecutive lowercase labels;
    // inline references and statistical variables cannot create a directory.
    for (const match of text.matchAll(
      /(?:^|[.!?;|]\s*)([a-z](?:\s*[-\u2010-\u2015\u2212]\s*[a-z])?)\)?\s+(?=[A-Z0-9(])/g
    )) {
      // Nature: "n (number of cells) = ..." is sample size, even when
      // adjacent A/B labels came from structured headings. Keep real n, n)
      // and grouped headings. Do not let markup turn a variable into a panel.
      if (match[1] === 'n' && /^\(\s*(?:number\b|independent\b|biological\b|technical\b|replicates?\b|[^()]{1,100}\)\s*[=:])/i.test(
        text.slice(match.index + match[0].length))) continue;
      plainLegendGroups.push(match[1].toUpperCase());
    }
    for (const match of text.matchAll(
      /(?:^|[.!?;|]\s*)\(?([A-P](?:\s*[-\u2010-\u2015\u2212]\s*[A-P])?)\)?\s+(?=[A-Z0-9(])/g
    )) {
      plainLegendGroups.push(match[1].toUpperCase());
    }
    const plainLabels = new Set();
    plainLegendGroups.forEach(group => {
      const range = group.match(/^([A-P])\s*[-\u2010-\u2015\u2212]\s*([A-P])$/);
      if (range) {
        for (let code = range[1].charCodeAt(0); code <= range[2].charCodeAt(0); code += 1) {
          plainLabels.add(String.fromCharCode(code));
        }
      } else {
        plainLabels.add(group);
      }
    });
    const orderedPlainLabels = [...new Set([...plainLabels, ...knownLocalPanels
      .filter(label => typeof label === 'string' && /^[A-Z]$/.test(label))])].sort();
    const hasConsecutivePlainLabels = orderedPlainLabels.some((label, index) =>
      index > 0 && label.charCodeAt(0) - orderedPlainLabels[index - 1].charCodeAt(0) === 1
    );
    if (orderedPlainLabels.length >= 2 && hasConsecutivePlainLabels) {
      orderedPlainLabels.forEach(label => addRange(label));
    }
    // Recover explicit inline labels only when corroborated by the same
    // legend. Never fill gaps by extending a range without printed labels.
    if (target && panels.has('A')) {
      const inline = new Set();
      for (const m of text.matchAll(/(?:\(|;)\s*([A-Z]):\s*(?=representative\b|quantification\b|n\s*=|images?\b|plots?\b)/gu)) {
        inline.add(m[1]);
      }
      for (const m of text.matchAll(/\b(?:images?|quantification|panels?|plots?|traces?) in ([A-Z])(?=[,;) ]|$)/gu)) {
        inline.add(m[1]);
      }
      if (inline.size >= 2 && [...inline].some(label => panels.has(label))) {
        for (const label of inline) panels.add(label);
      }
      // Paired parentheticals such as "(condition 1, b) or (condition 2, c)".
      for (const m of text.matchAll(/\([^();]{2,64},\s*([a-z])\)\s+(?:and|or|vs\.?)\s+(?:[\w-]+\s+){0,3}\([^();]{2,64},\s*([a-z])\)/gu)) {
        const first = m[1].toUpperCase(), last = m[2].toUpperCase();
        if (last.charCodeAt(0) === first.charCodeAt(0) + 1 &&
            panels.has(String.fromCharCode(first.charCodeAt(0) - 1)) &&
            panels.has(String.fromCharCode(last.charCodeAt(0) + 1))) {
          panels.add(first);
          panels.add(last);
        }
      }
    }
    // A subscript can touch a letter marker in typeset legends, e.g.
    // "ZnCl₂(A) ... (B), ... (C), ... ZnCl₂(D)". Recover only explicitly
    // printed members of an ordered run corroborated by ordinary markers.
    if (target && panels.size >= 2 && /\d\([A-Z]\)/.test(text)) {
      const markers = [...text.matchAll(/\(([A-Z])\)/g)].filter(m => !depths[m.index]);
      if (markers.length >= 3 && markers.every(([_, label], index) =>
        label.charCodeAt(0) === 65 + index) && markers.filter(m => panels.has(m[1])).length >= 2) {
        for (const match of markers) {
          const before = text.slice(Math.max(0, match.index - 40), match.index);
          if (/\b[A-Z][A-Za-z0-9]{1,14}\d$/.test(before) &&
              !/\b(?:fig(?:ure)?s?|eq(?:uation)?s?|table|panel|scheme)\.?\s*S?\d+$/i.test(before)) {
            panels.add(match[1]);
          }
        }
      }
    }
    return [...panels].sort((left, right) =>
      left.localeCompare(right, undefined, { numeric: true }));
  }

  function parseLeadingFigureLabel(value) {
    const text = normalizeText(value).slice(0, 240).replace(
      /^(?:(?:open\s+in\s+(?:a\s+)?(?:separate\s+window|new\s+tab)|download\s*:\s*|download\s+(?:high[- ]res|full[- ]size)\s+image)\s*)+/i,
      ''
    );
    // A definition starts with a whole-Figure label. Prose references, branding,
    // plural references, and compact Panel citations cannot create directory
    // entries. References keep their separate permissive public parser.
    if (/^(?:(?:supplement(?:ary|al)?|extended\s+data)\s+)?fig(?:ure)?s(?:[.\s]|$)/i.test(text) ||
        !/^(?:(?:supplement(?:ary|al)?|extended\s+data)\s+)?(?:fig(?:ure)?\.?\s*|图\s*)(?:[A-Z]\s*)?\d{1,3}(?!\d|[A-Za-z])/i.test(text)) {
      return null;
    }
    return parseFigureLabel(text);
  }

  function escapePattern(value) {
    return String(value || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  function cleanFigureTitle(value) {
    return normalizeText(value)
      .replace(/^(?:[:：.\-–—]\s*)+/, '')
      .replace(/\s*(?:[:：.\-–—])+$/, '')
      .trim()
      .slice(0, 320);
  }

  function figureTitleBoundary(value) {
    const source = String(value || '');
    // Adjacent publisher DOM nodes can lose both separators: `3Show full
    // captionFigure viewer`. Only derived titles use these control boundaries;
    // the full caption remains available as the original Panel evidence.
    const matches = [
      source.search(/(?:show|hide)\s+full\s+caption(?=\b|figure\s+viewer\b|figure360\b)/i),
      source.search(/(?:显示|隐藏)完整图注/),
      source.search(/\s*[\(（][A-Z](?:\s*[-–—,、]\s*[A-Z])?[\)）]\s*/),
      source.search(/(?:figure\s+viewer|figure360)\b/i)
    ].filter(index => index >= 0);
    return matches.length ? Math.min(...matches) : source.length;
  }

  function extractFigureTitle(value, figureLabel = '', { heading = false } = {}) {
    const caption = normalizeText(value);
    const parsed = parseFigureLabel(figureLabel) || parseLeadingFigureLabel(caption);
    if (!caption || !parsed) return { title: '', translatedTitle: '' };
    const figureCode = `${parsed.appendixLetter || (parsed.isSupplemental ? 'S\\s*' : '')}${parsed.figureNumber}`;
    const chineseMarker = parsed.figureSeries === 'extended-data' || parsed.supplementNumber ? null : new RegExp(
      `(?:^|\\s)图\\s*${figureCode}(?!\\s*[A-Z])\\s*`,
      'i'
    );
    const chineseMatch = chineseMarker?.exec(caption);
    let translatedTitle = '';
    if (chineseMatch) {
      const remainder = caption.slice(chineseMatch.index + chineseMatch[0].length);
      translatedTitle = cleanFigureTitle(
        remainder.slice(0, figureTitleBoundary(remainder))
      );
      if (!/[\u3400-\u9fff]/u.test(translatedTitle)) translatedTitle = '';
    }

    const labelPattern = parsed.supplementNumber
      ? new RegExp(`(?:^|\\s)fig(?:ure)?\\.?\\s*${parsed.figureNumber}\\s*[-\u2010-\u2015\u2212]\\s*figure\\s+supplement\\s+${parsed.supplementNumber}(?![A-Z0-9])\\s*`, 'i')
      : parsed.figureSeries === 'extended-data'
      ? new RegExp(
        `(?:^|\\s)extended\\s+data\\s+fig(?:ure)?\\.?\\s*${parsed.figureNumber}` +
        '(?![A-Z0-9])\\s*',
        'i'
      )
      : new RegExp(
        `(?:^|\\s)(?:fig(?:ure)?\\.?\\s*)${escapePattern(
          parsed.figureCode || String(parsed.figureNumber)
        ).replace(/^S/, 'S\\s*')}(?![A-Z0-9])\\s*`,
        'i'
      );
    const labelMatch = labelPattern.exec(caption);
    let title = '';
    if (labelMatch) {
      const remainder = caption.slice(labelMatch.index + labelMatch[0].length);
      // A publisher heading already supplies the title boundary. Keep its
      // punctuation, abbreviations and parenthesized scientific names intact.
      if (heading) return {
        title: remainder.replace(/^(?:[:：.\-–—]\s*)+/, '').trim().slice(0, 1200),
        translatedTitle: ''
      };
      const chineseIndex = chineseMarker?.exec(remainder)?.index ?? -1;
      const boundary = figureTitleBoundary(remainder);
      title = cleanFigureTitle(remainder.slice(
        0,
        chineseIndex >= 0 ? Math.min(boundary, chineseIndex) : boundary
      ));
    }
    return { title, translatedTitle };
  }

  // PDF text layers can omit the space between the title and "(A)".
  // Only a sentence terminator followed by a panel label ends the title.
  function beforeJoinedFigureLegend(text) {
    const end = /[.!?。！？](?=[(（][a-z](?:\s*[-–—,、]\s*[a-z])*[)）])/iu.exec(text);
    return end ? text.slice(0, end.index + 1) : text;
  }

  function extractFigureCaptionTitle(caption, parsed, captionElement, headingTitle) {
    const stripLabel = value => {
      const text = String(value || '').trim();
      const id = parseLeadingFigureLabel(text);
      if (!id) return text;
      if (id.figureId !== parsed.figureId) return '';
      if (/^图/u.test(text)) return text.replace(/^图\s*[A-Z]?\s*\d+[.。:：|\s–—-]*/iu, '');
      return extractFigureTitle(text, parsed.figureLabel, { heading: true }).title.replace(/^[|：:\s]+/u, '');
    };
    const leadingPanel = /^(?:[(（][a-z](?:\s*[-–—,、]\s*[a-z])*[)）]|[a-z](?:\s*[-–—,]\s*[a-z])*[,)](?=\s))/iu;
    if (headingTitle && !leadingPanel.test(headingTitle)) return { figureTitle: headingTitle.replace(/^[|：:\s]+/u, ''), figureTitleSource: 'heading' };
    // A publisher can put the number next to (outside) the owned figcaption.
    if (!captionElement && parseLeadingFigureLabel(caption)?.figureId !== parsed.figureId) return {};
    const prose = stripLabel(caption).trim();
    if (!prose) return {};
    // An explicit title can itself contain scientific panel letters or multiple sentences.
    // Require it to belong to the beginning of this figure's own caption.
    const tagged = '.figure__title__text,.figure_title,.fig-title,.fig-title-content,.caption-title,.figcaption-title,.caption__title,.ltx_caption_title,.captionTitle,[data-test="figure-title"],h3,h4';
    for (const node of captionElement?.querySelectorAll?.(tagged) || []) {
      const raw = normalizeText(sourceText(node));
      const label = parseLeadingFigureLabel(raw);
      const title = label ? stripLabel(raw) : raw;
      if (title && prose.startsWith(title) && !leadingPanel.test(title)) {
        return {figureTitle: title, figureTitleSource: 'heading'};
      }
    }
    for (const node of captionElement?.querySelectorAll?.('strong,b') || []) {
      const raw = normalizeText(sourceText(node));
      const label = parseLeadingFigureLabel(raw);
      const title = label ? stripLabel(raw) : raw;
      if (!title || title.length < 4 || !prose.startsWith(title) || leadingPanel.test(title)) continue;
      const tail = prose.slice(title.length).trimStart();
      if (!tail || /^[.!?。！？]$/u.test(title.slice(-1)) || /^(?:\([a-z](?:[-–—,][a-z])?\)|[a-z][,.)]\s|[.。](?:\s|$))/iu.test(tail)) {
        return {figureTitle: title, figureTitleSource: 'heading'};
      }
    }
    // For a caption without a marked title, keep the lead before the first panel
    // or the first sentence, whichever ends earlier. Keep the complete caption elsewhere.
    const legendStart = /(?:^|\s)(?:[(（][A-Za-z](?:\s*[-–—,、]\s*[A-Za-z])*[)）](?=\s*[\p{Lu}\d\p{Script=Han}]|\s+[a-z])|[a-z](?:\s*[-–—,]\s*[a-z])*[,)](?=\s+[\p{Lu}\d]))/u.exec(prose);
    if (leadingPanel.test(prose)) return {figureTitle: '', figureTitleSource: 'panel-legend'};
    const control = prose.search(/(?:show|hide)\s+full\s+caption|figure\s+viewer|(?:显示|隐藏)完整图注/iu);
    const leadText = prose.slice(0, Math.min(legendStart?.index ?? prose.length, control < 0 ? prose.length : control));
    const stops = /[。！？]|[.!?](?=\s|$)/gu;
    let end = leadText.length;
    for (const match of leadText.matchAll(stops)) {
      const prefix = prose.slice(0, match.index + 1);
      if (/(?:\b(?:figs?|eqs?|refs?|dr|vs|al|no|e\.g|i\.e)|\b[A-Z])\.$/u.test(prefix) ||
          /\b(?:Fig|Figs|Eq|Eqs|Ref|Refs|Dr|No)\.$/u.test(prefix)) continue;
      end = match.index + 1;
      break;
    }
    const lead = beforeJoinedFigureLegend(leadText.slice(0, end).trim());
    return lead ? { figureTitle: lead.length <= 320 ? lead : lead.slice(0, 319).trimEnd() + '…',
      figureTitleSource: 'caption-excerpt' } : {};
  }

  // The panel and the source page independently derive this same allowlist.
  // Never send a user label, a panel legend, an analysis or the full caption.
  function figureNavigationTitleTarget(figure, ...reviews) {
    const id = figure?.figureId;
    if (typeof id !== 'string' || !/^[a-z0-9._:-]{1,128}$/iu.test(id) ||
        figure.sourceExternal || figure.sourceMismatch || figure.webMedia || figure.userCaption ||
        (figure.figureTitleSource && !['heading', 'caption-excerpt'].includes(figure.figureTitleSource))) return null;
    const occupied = field => typeof field === 'string' ? Boolean(field.trim())
      : Boolean(field?.humanReviewed || field?.editedAt > 0 || String(field?.value || '').trim());
    for (const item of [figure, ...reviews]) {
      if (!item) continue;
      if (item.standard || item.deep || item.modelStandard || item.modelDeep || item.deepLoading ||
          item.pendingStandard || item.pendingDeep || item.pendingResults?.standard || item.pendingResults?.deep ||
          item.manualEdits?.standard || item.manualEdits?.deep || Object.keys(item.panelAnalyses || {}).length ||
          Object.values(item.panelAnalysisLoading || {}).some(Boolean) ||
          Object.keys(item.panelFollowups || {}).length || occupied(item.displayName) || occupied(item.figureTitleZh)) return null;
      const fields = item.overview;
      if (Array.isArray(fields) ? fields.some(occupied)
        : Object.entries(fields || {}).some(([key, value]) => key !== 'note' && occupied(value))) return null;
    }
    const raw = figure.figureTitle || (figure.caption && figure.figureLabel
      ? extractFigureCaptionTitle(figure.caption, figure)?.figureTitle : '');
    // Older inventories can contain a caption excerpt with the same lost space.
    const title = figure.figureTitleSource === 'caption-excerpt' && typeof raw === 'string'
      ? beforeJoinedFigureLegend(raw) : raw;
    if (typeof title !== 'string' || title.length > 1800 || !/[a-z]{2}/iu.test(title) ||
        /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Cyrillic}]/u.test(title)) return null;
    return { sourceKind: figure.sourceKind === 'pdf-page-caption' ? 'pdf' : 'html',
      sectionId: 'brevess:figure-title:' + id, sourceTitle: title.trim(), parentTitle: '',
      depth: Number.MAX_SAFE_INTEGER, prioritySection: '', figureId: id };
  }

  function figureNavigationTitleTargets(figures, draft, states, restored) {
    const previous = new Map((Array.isArray(restored?.figures) ? restored.figures : []).map(item => [item?.figureId, item]));
    return (Array.isArray(figures) ? figures : []).map(figure => figureNavigationTitleTarget(
      figure, draft?.figures?.[figure?.figureId], states?.get(figure?.figureId), previous.get(figure?.figureId)
    )).filter(Boolean);
  }

  function collectFigureIdentities(element) {
    const identities = new Map();
    if (isSourceUi(element)) return identities;
    const add = value => {
      const parsed = parseLeadingFigureLabel(value);
      if (parsed) identities.set(parsed.figureId, parsed);
    };
    for (const label of Array.from(
      element?.querySelectorAll?.(LABEL_SELECTOR) || []
    )) add(sourceText(label));
    for (const caption of Array.from(
      element?.querySelectorAll?.(STRUCTURAL_CAPTION_SELECTOR) || []
    )) add(sourceText(caption));
    for (const heading of Array.from(
      element?.querySelectorAll?.('h3,h4,h5,h6') || []
    )) add(sourceText(heading));
    add(element?.getAttribute?.('aria-label'));
    const hasElementChildren = Array.from(element?.childNodes || []).some(child => child.nodeType === 1);
    if (!identities.size && (!element?.tagName || element.tagName.toUpperCase() === 'FIGURE' || !hasElementChildren)) {
      add(sourceText(element));
    }
    return identities;
  }

  function ownedCaptionSource(element) {
    const resolve = shared.articleCaptionSource || globalThis.SciLLM?.articleCaptionSource;
    if (typeof resolve !== 'function') return null;
    for (const node of [element, ...Array.from(element?.querySelectorAll?.(
      'figcaption,.c-article-supplementary__title,:scope > p') || [])]) {
      const source = resolve(node);
      if (source?.element === element && source.panelScope) return source;
    }
    return null;
  }

  function structuredLegendMarkerGroup(marker, container, allowLocalParenthesis = false, allowFirstAttached = false) {
    if (isSourceUi(marker)) return '';
    // Legacy record adapters supply label records rather than DOM nodes. Their
    // explicit structured labels retain the existing contract.
    if (!marker?.parentNode || !container?.childNodes) return sourceText(marker);
    let scope = marker.parentElement;
    while (scope && scope !== container &&
        !/^(?:P|LI|DT|DD|FIGCAPTION)$/i.test(scope.tagName || '')) {
      scope = scope.parentElement;
    }
    scope ||= container;
    let before = '', after = '', found = false;
    const append = text => { if (found) after += text; else before += text; };
    const visit = node => {
      if (node === marker) { found = true; return; }
      if (node.nodeType === 3) { append(String(node.nodeValue || '')); return; }
      if (node.nodeType !== 1 || isSourceUi(node)) return;
      if (node.tagName === 'BR') { append('\n'); return; }
      for (const child of Array.from(node.childNodes || [])) visit(child);
    };
    visit(scope);
    if (!found) return '';
    let prefix = normalizeText(before.slice(before.lastIndexOf('\n') + 1));
    let markerText = sourceText(marker);
    // Some source captions include the preceding sentence stop in the bold
    // node itself ("<b>. j</b>, ..."). It remains a heading boundary.
    const leadingStop = /^\s*([.!?;:|])\s+/.exec(markerText);
    if (leadingStop) {
      prefix += leadingStop[1];
      markerText = markerText.slice(leadingStop[0].length);
    }
    // A bold inline back-reference ("recapitulating b-d were observed") is not
    // a legend heading. Otherwise that lone reference hides all plain A-F
    // headings because structured labels intentionally take precedence.
    const firstAttached = allowFirstAttached && /^figure-\d+-desc$/.test(container.id || '') &&
      container.querySelector?.('b,strong') === marker && /^\s*A\s*$/.test(markerText) &&
      /^\s+[A-Z0-9(]/.test(after);
    const atHeading = /(?:^|[.!?;:|])\s*\(?$/.test(prefix) || firstAttached;
    // Bare parenthesized, bold labels also identify local panels. They matter
    // when a publisher's heading omits a label that its own description names.
    // A cross-Figure citation, such as "Fig. 4 (<b>q</b>)", is not local.
    const sentence = prefix.replace(/\b(fig(?:ure)?s?)\./gi, '$1')
      .split(/[.!?]/).at(-1);
    const crossFigureContext = /\bfig(?:ure)?s?\s*S?\d/i.test(sentence);
    const variableContext = isCaptionVariableParenthesis(prefix + markerText + after, prefix.length - 1);
    const localParenthesis = allowLocalParenthesis && /\($/.test(prefix) &&
      !crossFigureContext && !variableContext;
    if (!atHeading && !localParenthesis) return '';
    // Publishers can split one heading over several bold nodes, e.g.
    // <b>f</b>–<b>j</b>, or <b>n</b>,<b>o</b>,. Read the complete leading
    // label group before its prose delimiter. Later nodes still fail the
    // heading-prefix check, so inline references cannot supply new labels.
    const heading = normalizeText(markerText + after);
    if (/^[PNR]\s+(?:values?|counts?|sample\s+size)\b/i.test(heading)) return '';
    const group = /^([a-z](?:\s*[-\u2010-\u2015\u2212]\s*[a-z])?(?:(?:\s*(?:,|;|&)\s*|\s+(?:and|or|to)\s+)[a-z](?:\s*[-\u2010-\u2015\u2212]\s*[a-z])?)*)(?=\s+(?!(?:and|or|to)\b)[A-Za-z0-9(])/.exec(heading) ||
      /^([A-Z](?:\s*[-\u2010-\u2015\u2212]\s*[A-Z])?(?:(?:\s*(?:,|;|&)\s*|\s+(?:and|or|to)\s+)[A-Z](?:\s*[-\u2010-\u2015\u2212]\s*[A-Z])?)*)(?=\s+(?!(?:and|or|to)\b)[A-Za-z0-9(])/.exec(heading) ||
      /^([A-Z](?:\s*[-\u2010-\u2015\u2212]\s*[A-Z])?(?:(?:\s*(?:,|;|&)\s*|\s+(?:and|or|to)\s+)[A-Z](?:\s*[-\u2010-\u2015\u2212]\s*[A-Z])?)*)(?=\s*(?:[,:.]|\)(?:\s|[,:.]|$)))/i.exec(heading);
    if (!atHeading && !/^\s*\)/.test(heading.slice(group?.[0].length || 0))) return '';
    return group?.[1] || '';
  }

  function extractStructuredPanelHints(element) {
    const panels = new Set();
    const markers = [];
    const addGroup = value => {
      const group = normalizeText(value).toUpperCase();
      if (!/^[A-Z](?:\s*[-\u2010-\u2015\u2212]\s*[A-Z])?(?:(?:\s*(?:,|;|&)\s*|\s+(?:AND|OR|TO)\s+)[A-Z](?:\s*[-\u2010-\u2015\u2212]\s*[A-Z])?)*$/.test(group)) return;
      for (const range of group.matchAll(/\b([A-Z])\s*[-\u2010-\u2015\u2212]\s*([A-Z])\b/g)) {
        const start = range[1].charCodeAt(0);
        const end = range[2].charCodeAt(0);
        if (end < start || end - start > 25) continue;
        for (let code = start; code <= end; code += 1) {
          panels.add(String.fromCharCode(code));
        }
      }
      for (const label of group.matchAll(/\b([A-Z])\b/g)) panels.add(label[1]);
    };
    const owned = ownedCaptionSource(element);
    const containers = owned ? [owned.panelScope] : Array.from(
      element?.querySelectorAll?.(STRUCTURED_PANEL_CAPTION_SELECTOR) || []);
    for (const container of containers) {
      for (const marker of Array.from(container?.querySelectorAll?.('b,strong') || [])) {
        markers.push({ marker, container });
        const group = structuredLegendMarkerGroup(marker, container, false, Boolean(owned));
        if (group) addGroup(group);
      }
    }
    // Inline local references can supplement real structured headings, but
    // cannot by themselves hide a complete set of plain-text headings.
    if (panels.size) for (const { marker, container } of markers) {
      const group = structuredLegendMarkerGroup(marker, container, true);
      if (group) addGroup(group);
    }
    return [...panels].sort((left, right) =>
      left.localeCompare(right, undefined, { numeric: true }));
  }

  function extractElementPanelHints(element, caption, figureReference = null) {
    const target = normalizeFigureReference(figureReference) || parseLeadingFigureLabel(caption);
    const structuredPanels = extractStructuredPanelHints(element);
    const panels = new Set(structuredPanels);
    if (!structuredPanels.length || ownedCaptionSource(element)) {
      extractPanelHints(caption, target, structuredPanels).forEach(panel => panels.add(panel));
    }
    const add = value => {
      const text = normalizeText(value).toUpperCase();
      const direct = text.match(/^(?:PANEL\s*)?([A-Z])$/i);
      if (direct) panels.add(direct[1]);
    };
    for (const node of Array.from(element?.querySelectorAll?.(PANEL_LABEL_SELECTOR) || [])) {
      if (isSourceUi(node)) continue;
      add(node?.getAttribute?.('data-panel'));
      add(node?.getAttribute?.('data-panel-label'));
      add(node?.getAttribute?.('aria-label'));
      add(sourceText(node));
    }
    for (const image of Array.from(element?.querySelectorAll?.('img,picture img') || [])) {
      if (isSourceUi(image)) continue;
      const alt = normalizeText(image?.getAttribute?.('alt'));
      for (const match of alt.matchAll(/(?<![\p{L}\p{N}\p{M}_])((?:extended\s+data\s+)?fig(?:ure)?\.?\s*(?:S\s*)?\d{1,3})\s*([A-Z])(?![\p{L}\p{N}\p{M}_])/giu)) {
        if (sameFigureIdentity(parseFigureLabel(match[1]), target)) panels.add(match[2].toUpperCase());
      }
    }
    return [...panels].sort((left, right) => left.localeCompare(right, undefined, { numeric: true }));
  }

  function expandCaptionPanelGroup(value) {
    const normalized = normalizeText(value)
      .toUpperCase()
      .replace(/\b(?:PANELS?|SUBPANELS?)\b/g, ' ')
      .replace(/\b(?:AND|OR|TO)\b/g, ',')
      .replace(/[&;/]/g, ',');
    const panels = new Set();
    normalized.split(/\s*,\s*/).filter(Boolean).forEach(part => {
      const range = part.match(/^([A-Z])\s*[-\u2010-\u2015\u2212]\s*([A-Z])$/);
      if (range) {
        const start = range[1].charCodeAt(0);
        const end = range[2].charCodeAt(0);
        if (end >= start && end - start <= 25) {
          for (let code = start; code <= end; code += 1) {
            panels.add(String.fromCharCode(code));
          }
        }
        return;
      }
      const single = part.match(/^([A-Z])$/);
      if (single) panels.add(single[1]);
    });
    return [...panels].sort((left, right) =>
      left.localeCompare(right, undefined, { numeric: true }));
  }

  function splitFigureCaptionByPanelGroups(value) {
    const caption = normalizePanelCaption(value);
    if (!caption) return [];
    const depths = captionParenthesisDepths(caption);
    const hasCaptionIdentity = Boolean(parseLeadingFigureLabel(caption));
    const markers = [];
    const addMarker = (index, length, group) => {
      const panels = expandCaptionPanelGroup(group);
      if (!panels.length) return;
      markers.push({
        index: Math.max(0, Number(index) || 0),
        length: Math.max(0, Number(length) || 0),
        panels
      });
    };
    const groupPattern =
      '[A-Z](?:\\s*[-\\u2010-\\u2015\\u2212]\\s*[A-Z])?' +
      '(?:(?:\\s*(?:,|&|;)\\s*|\\s+(?:and|or|to)\\s+)' +
      '[A-Z](?:\\s*[-\\u2010-\\u2015\\u2212]\\s*[A-Z])?)*';
    const parenthesized = new RegExp(`\\((${groupPattern})\\)\\s*`, 'gi');
    for (const match of caption.matchAll(parenthesized)) {
      if (depths[match.index]) continue;
      if (!isLocalPanelParenthesis(caption, match.index, hasCaptionIdentity) || /^[ivx]+$/.test(match[1])) continue;
      addMarker(match.index, match[0].length, match[1]);
    }
    const inline = new RegExp(
      `(^|[.;][)）\\]]*\\s*)(${groupPattern})(\\s*[,;:]\\s*)`,
      'gi'
    );
    for (const match of caption.matchAll(inline)) {
      const prefixLength = match[1]?.length || 0;
      if (depths[(match.index || 0) + prefixLength]) continue;
      if (/^[A-Z]$/.test(match[2]) && /\b[A-Z]\.\s*$/.test(caption.slice(0, (match.index || 0) + prefixLength))) continue;
      addMarker(
        (match.index || 0) + prefixLength,
        match[2].length + match[3].length,
        match[2]
      );
    }
    // Bare lowercase headings may group labels before the prose, as in
    // `a, b Coordinate locations` followed by `c schematic`. Keep the whole
    // group so the shorter comma-delimited candidate cannot absorb Panel C.
    const plainGroupPattern = groupPattern.replaceAll('[A-Z]', '[a-z]');
    const plain = new RegExp(
      `(^|[.!?;|]\\s*)(${plainGroupPattern})(\\)?\\s+)(?!(?:and|or|to)\\b)(?=[A-Za-z0-9(])`,
      'g'
    );
    const plainMarkers = [...caption.matchAll(plain)].filter(match => {
      const start = (match.index || 0) + match[1].length;
      if (!isLocalPanelParenthesis(caption, start, hasCaptionIdentity)) return false;
      // A lowercase statistical p-value clause is prose, not a Panel heading.
      return !(/^p$/.test(match[2]) && /^\s+values?\b/i.test(caption.slice(start + match[2].length)));
    });
    const plainLabels = [...new Set(plainMarkers.flatMap(match => expandCaptionPanelGroup(match[2])))].sort();
    if (plainLabels.length >= 2 && plainLabels.some((label, index) =>
      index > 0 && label.charCodeAt(0) - plainLabels[index - 1].charCodeAt(0) === 1)) {
      for (const match of plainMarkers) addMarker((match.index || 0) + match[1].length,
        match[2].length + match[3].length, match[2]);
    }
    markers.sort((left, right) =>
      left.index - right.index || right.length - left.length);
    const filtered = [];
    markers.forEach(marker => {
      const previous = filtered.at(-1);
      if (previous && marker.index < previous.index + previous.length) return;
      filtered.push(marker);
    });
    if (!filtered.length) {
      return [{ kind: 'overview', panels: [], text: caption }];
    }
    const blocks = [];
    const overview = caption.slice(0, filtered[0].index).trim();
    if (overview) blocks.push({
      kind: 'overview',
      panels: [],
      text: overview
    });
    filtered.forEach((marker, index) => {
      const end = filtered[index + 1]?.index ?? caption.length;
      const text = caption.slice(marker.index, end).trim();
      if (!text) return;
      blocks.push({
        kind: 'panels',
        panels: marker.panels,
        text
      });
    });
    return blocks.length
      ? blocks
      : [{ kind: 'overview', panels: [], text: caption }];
  }

  function figureInventoryNeedsRefresh(figures) {
    if (!Array.isArray(figures) || !figures.length) return true;
    const documents = new Set(figures.map(f => f?.element?.ownerDocument).filter(Boolean));
    const discoverTiffs = shared.discoverNativeTiffFigures || globalThis.SciLLM?.discoverNativeTiffFigures;
    const tiffsByOwner = new Map();
    if (typeof discoverTiffs === 'function') {
      const ids = new Set(figures.map(f => f.figureId));
      for (const doc of documents) {
        for (const source of discoverTiffs(doc)) {
          if (!ids.has(source.figureId)) return true;
          tiffsByOwner.set(source.element, source);
        }
      }
    }
    const resolveSharedCaption = shared.articleCaptionSource ||
      (typeof globalThis === 'undefined' ? null : globalThis.SciLLM?.articleCaptionSource);
    return figures.some(figure => {
      if (figure?.element &&
          figure.panelDirectoryVersion !== FIGURE_PANEL_DIRECTORY_VERSION) return true;
      if (figure?.element?.isConnected === false ||
          figure?.captionElement?.isConnected === false ||
          isSourceUi(figure?.element) || isSourceUi(figure?.captionElement)) return true;
      if (figure?.nativeTiffSource) {
        const live = tiffsByOwner.get(figure.element);
        return !live || live.figureId !== figure.figureId || live.caption !== figure.caption ||
          live.sourceUrl !== figure.nativeTiffSource.sourceUrl;
      }
      if (figure.imageElements?.some(image => image.isConnected === false) ||
          (Array.isArray(figure.imageElements) && !figure.imageElements.length &&
           collectImages(figure.element, figure, figure.caption).length)) return true;
      const heading = splitCaptionHeadings.get(figure);
      if (heading) {
        return heading.isConnected === false || (figure.element.contains &&
          (!figure.element.contains(heading) || !figure.element.contains(figure.captionElement))) ||
          normalizeText(sourceText(heading) + ' ' + sourceText(figure.captionElement)) !== figure.caption;
      }
      const nativeCaption = typeof resolveSharedCaption === 'function'
        ? resolveSharedCaption(figure?.captionElement) : null;
      const liveSource = (!figure.captionWithBlockBreaks && nativeCaption?.text) || sourceText(figure?.captionElement) ||
        figure?.element?.getAttribute?.('aria-label') ||
        sourceText(figure?.element);
      const liveCaption = normalizeText(liveSource);
      if (liveCaption && liveCaption !== normalizeText(figure?.caption)) return true;
      if (figure.captionWithBlockBreaks && normalizePanelCaption(liveSource) !== figure.captionWithBlockBreaks) return true;
      const liveDisplay = String(nativeCaption?.displayText || '').replace(/\s+/gu, ' ').trim();
      const expectedDisplay = normalizeText(nativeCaption?.text) === liveCaption &&
        liveDisplay !== liveCaption ? liveDisplay : '';
      if (expectedDisplay !== String(figure?.captionScientificContext?.displayText || '')) return true;
      return Boolean(nativeCaption?.panelScope && nativeCaption.element === figure?.element &&
        JSON.stringify(figure.panelHints || []) !==
          JSON.stringify(extractElementPanelHints(figure.element, figure.captionWithBlockBreaks || liveCaption, figure)));
    });
  }

  function resolveCaptionSource(element, expectedIdentity = null) {
    const expectedFigureId = expectedIdentity?.figureId || '';
    const candidates = [];
    const add = candidate => {
      if (candidate && !isSourceUi(candidate) && !candidates.includes(candidate)) candidates.push(candidate);
    };
    add(element?.querySelector?.(CAPTION_SELECTOR));
    for (const candidate of Array.from(
      element?.querySelectorAll?.(CAPTION_SELECTOR) || []
    )) add(candidate);
    add(element);
    let best = null;
    for (const candidate of candidates) {
      const captionWithBlockBreaks = normalizePanelCaption(
        sourceText(candidate) || candidate?.getAttribute?.('aria-label')
      );
      const caption = normalizeText(captionWithBlockBreaks);
      if (!caption) continue;
      const leadingIdentity = parseLeadingFigureLabel(caption);
      if (expectedFigureId && leadingIdentity &&
          leadingIdentity.figureId !== expectedFigureId) continue;
      // A nested legend can start at (A) while its numbered figcaption also
      // owns the title. Keep that complete source, but allow separate legends.
      const enclosing = !leadingIdentity && expectedFigureId && candidate.closest?.('figcaption');
      if (enclosing && enclosing !== candidate && candidates.includes(enclosing) &&
          parseLeadingFigureLabel(sourceText(enclosing))?.figureId === expectedFigureId) continue;
      const panelCount = extractPanelHints(captionWithBlockBreaks, leadingIdentity || expectedIdentity).length;
      const hasFigureLabel = Boolean(leadingIdentity);
      const score = panelCount * 100000 + (hasFigureLabel ? 10000 : 0) +
        Math.min(caption.length, 8000) - (candidate === element ? 250 : 0);
      if (!best || score > best.score) best = { element: candidate, caption, captionWithBlockBreaks, score };
    }
    return best || { element, caption: '', score: 0 };
  }

  function lazyFigureImageSource(image) {
    for (const name of ['data-src', 'data-original', 'data-lazy-src', 'data-supp-info-image']) {
      const value = image?.getAttribute?.(name);
      if (!value) continue;
      try {
        const base = image.ownerDocument?.baseURI || image.ownerDocument?.location?.href;
        const url = new URL(!base && value.startsWith('//') ? 'https:' + value : value, base);
        if (/^https?:$/.test(url.protocol)) return url.href;
      } catch (_) { /* A later attribute may contain the asset. */ }
    }
    return '';
  }

  function imageSource(image) {
    const displayed = normalizeText(image?.currentSrc || image?.src || image?.getAttribute?.('src') || '');
    if (!displayed || /^data:image\//i.test(displayed) ||
        /(?:^|[/_.-])(?:blank|spacer|placeholder|transparent|loading)(?:[./_?#-]|$)/i.test(displayed)) {
      return lazyFigureImageSource(image) || displayed;
    }
    return displayed;
  }

  function imageDimension(image, name) {
    const natural = Number(image?.['natural' + name[0].toUpperCase() + name.slice(1)]);
    const rendered = Number(image?.[name]);
    const attribute = Number(image?.getAttribute?.(name));
    return [natural, rendered, attribute].find(value => Number.isFinite(value) && value > 0) || 0;
  }

  function isUsefulFigureImage(image, ownedImages) {
    const source = imageSource(image);
    if (!source || /^data:image\/svg/i.test(source) && shared.isLibraryHtmlVectorImage?.(image) !== true) return false;
    if (/\b(?:icon|logo|avatar|spinner|placeholder|tracking)\b/i.test(source)) return false;
    const signals = [image?.getAttribute?.('alt'), image?.getAttribute?.('class'),
      image?.getAttribute?.('role')].filter(Boolean).join(' ');
    if (/\b(?:icon|logo|avatar|spinner|tracking)\b/i.test(signals) || signals === 'presentation' &&
        /^data:/i.test(source)) return false;
    // The publisher adapter can identify the exact figure image before the
    // browser knows its intrinsic dimensions.
    if (!image?.naturalWidth && ownedImages?.includes(image)) return true;
    const displayed = image?.currentSrc || image?.src || image?.getAttribute?.('src');
    // Until the pixels decode, HTMLImageElement.width/height can describe the
    // browser's single-line alt-text box. Only trust declared dimensions in
    // that state. Fetched images are checked again with their decoded size.
    const pendingLazy = Boolean((!image?.naturalWidth && image?.tagName === 'IMG' &&
      (/^https?:/i.test(source) || image?.getAttribute?.('loading') === 'lazy')) ||
      (displayed && source !== displayed && source === lazyFigureImageSource(image)));
    const width = pendingLazy ? Number(image.getAttribute?.('width')) : imageDimension(image, 'width');
    const height = pendingLazy ? Number(image.getAttribute?.('height')) : imageDimension(image, 'height');
    if (width && height && (width < 96 || height < 72 || width * height < 10000)) return false;
    return true;
  }

  function hasOwnedFigureViewerLink(image, candidate, figureReference, caption, allowPendingImage = false) {
    // Publishers can show a small landscape or portrait thumbnail next to a
    // numbered caption. Require its matching viewer before accepting it.
    if (!figureReference || figureReference.figureSeries !== 'main' ||
        !candidate?.contains?.(image) || image?.closest?.(FIGURE_SELECTOR) !== candidate) return false;
    const width = imageDimension(image, 'width');
    const height = imageDimension(image, 'height');
    if (!(allowPendingImage && !image.naturalWidth && Array.from(figureReference.imageElements || []).includes(image)) &&
        (Math.min(width, height) < 24 || Math.max(width, height) < 48)) return false;
    const signals = ['src', 'alt', 'title', 'class', 'aria-label']
      .map(name => image?.getAttribute?.(name) || '').join(' ');
    if (/\b(?:icon|logo|avatar|spinner|placeholder|tracking)\b/i.test(signals) ||
        /^data:image\/svg/i.test(imageSource(image))) return false;
    const captionIdentity = parseLeadingFigureLabel(caption);
    if (!sameFigureIdentity(captionIdentity, figureReference)) return false;
    const anchor = image?.closest?.('a[href]');
    if (!anchor || !candidate.contains(anchor)) return false;
    for (const label of [image?.getAttribute?.('alt'), image?.getAttribute?.('title'), image?.getAttribute?.('aria-label'),
      anchor.textContent, anchor?.getAttribute?.('title'), anchor?.getAttribute?.('aria-label')]) {
      const identity = parseFigureLabel(label);
      if (identity && !sameFigureIdentity(identity, figureReference)) return false;
    }
    try {
      const ownerDocument = image.ownerDocument;
      const page = new URL(ownerDocument?.location?.href || ownerDocument?.URL || ownerDocument?.baseURI || '');
      const viewer = new URL(anchor.getAttribute('href'), page.href);
      if (!/^https?:$/.test(page.protocol) || viewer.origin !== page.origin ||
          viewer.username || viewer.password || viewer.search) return false;
      const match = viewer.pathname.match(/^(.*)\/figures?\/(\d{1,3})\/?$/i);
      return Boolean(match && match[1] === page.pathname.replace(/\/$/, '') &&
        Number(match[2]) === figureReference.figureNumber);
    } catch (_) { return false; }
  }

  function collectImages(candidate, figureReference = null, caption = '', ownedImages) {
    const seen = new Set();
    const images = [];
    for (const image of Array.from(ownedImages ?? candidate?.querySelectorAll?.(
      'img,picture img,[data-supp-info-image]'
    ) ?? [])) {
      if (isSourceUi(image)) continue;
      if (candidate.matches?.('#artText .figure') && image.closest?.('.figcaption,.inline-formula,.inline-graphic,p.caption_target,p.caption_object')) continue;
      if (image.matches?.('[role="math"],img.inline-graphic,img.math,img.tex') ||
          image.closest?.('.inline-eqn,.inline-formula,.texImage,[role="math"]')) continue;
      if (candidate.tagName === 'FIGURE' && image.closest?.('figure') !== candidate) continue;
      const imageIdentity = parseFigureLabel(image?.getAttribute?.('alt'));
      if (imageIdentity && figureReference && !sameFigureIdentity(imageIdentity, figureReference)) continue;
      const source = imageSource(image);
      if ((!isUsefulFigureImage(image, ownedImages) && !hasOwnedFigureViewerLink(image, candidate, figureReference, caption)) ||
          !source || seen.has(source)) continue;
      seen.add(source);
      images.push(image);
    }
    // MinerU and some publisher readers expose one high-resolution image per
    // Panel. Keep the entire Figure group instead of silently dropping Panel I+
    // from large composite Figures.
    return images.slice(0, 40);
  }

  // Some typeset HTML papers render a numbered Figure as an SVG object or
  // a native table. Keep the live element for navigation without passing it
  // to raster-image loaders that require an HTMLImageElement.
  function collectFigureMedia(owner) {
    if (owner.tagName !== 'FIGURE') return [];
    return Array.from(owner.querySelectorAll('object[type="image/svg+xml"][data],table')).filter(el =>
      el.closest('figure') === owner && !el.closest('figcaption') && !isSourceUi(el) &&
      !el.parentElement?.closest('table,object')
    ).slice(0, 40);
  }

  function paragraphReferencesFigure(value, figureReference) {
    let text = String(value || '');
    const target = normalizeFigureReference(figureReference);
    if (!target) return false;
    let scopedMatch = false;
    text = text.replace(/\bfig(?:ure)?\.?\s*[1-9]\d{0,2}\s*[-\u2010-\u2015\u2212]\s*figure\s+supplement\s+[1-9]\d{0,2}(?!\d)/gi, label => {
      if (sameFigureIdentity(parseFigureLabel(label), target)) scopedMatch = true;
      return ' ';
    });
    if (scopedMatch) return true;
    if (target.supplementNumber) return false;
    if (target.appendixLetter) {
      const matches = text.matchAll(/(?:\bfig(?:ure)?s?\.?\s*|图\s*)([A-RT-Z])([1-9]\d{0,2})(?!\d)/giu);
      return Array.from(matches).some(match => match[1].toUpperCase() === target.appendixLetter && Number(match[2]) === target.figureNumber);
    }
    if (target.figureSeries === 'extended-data') {
      const extendedPattern = /\bextended\s+data\s+fig(?:ure)?s?\.?\s*/gi;
      let extendedMatch;
      while ((extendedMatch = extendedPattern.exec(text))) {
        const remainder = text.slice(extendedPattern.lastIndex);
        const sequenceMatch = remainder.match(
          /^\s*\d{1,3}[A-Za-z]?(?:(?:\s*,\s*(?:(?:and|or)\s+)?|\s+(?:and|or|to)\s+|\s*&\s*|\s*[-\u2013\u2014]\s*)(?:\d{1,3}[A-Za-z]?|[A-Za-z]))*/i
        );
        if (!sequenceMatch) continue;
        const numbers = Array.from(
          sequenceMatch[0].matchAll(/\b(\d{1,3})[A-Za-z]?\b/g),
          match => Number(match[1])
        );
        if (numbers.includes(target.figureNumber)) return true;
      }
      return false;
    }
    const prefixPattern = /(?:\bfig(?:ure)?s?\.?|\u56fe)\s*/gi;
    let prefixMatch;
    while ((prefixMatch = prefixPattern.exec(text))) {
      const prefixContext = text.slice(Math.max(0, prefixMatch.index - 24), prefixMatch.index);
      if (/extended\s+data\s*$/i.test(prefixContext)) continue;
      const spelledSupplemental = /supplement(?:ary|al)?\s*$/i.test(prefixContext);
      const remainder = text.slice(prefixPattern.lastIndex);
      const sequenceMatch = remainder.match(
        /^\s*S?\s*\d{1,3}[A-Za-z]?(?:(?:\s*,\s*(?:(?:and|or)\s+)?|\s+(?:and|or|to)\s+|\s*&\s*|\s*[-\u2013\u2014]\s*|\s*[\u3001\u548c]\s*)(?:S?\s*\d{1,3}[A-Za-z]?|[A-Za-z]))*/i
      );
      if (!sequenceMatch) continue;
      const referencedFigures = Array.from(sequenceMatch[0].matchAll(/\b(S)?\s*(\d{1,3})[A-Za-z]?\b/gi), match => ({
        isSupplemental: Boolean(match[1]) || spelledSupplemental,
        figureNumber: Number(match[2])
      }));
      if (referencedFigures.some(reference =>
        reference.figureNumber === target.figureNumber &&
        reference.isSupplemental === target.isSupplemental
      )) return true;
    }
    return false;
  }

  function relatedParagraphs(paragraphs, figureReference) {
    // Preserve the selected source here. The Figure prompt budget owns the
    // 4000-character windows / 16000-character total and reports omissions;
    // clipping before that stage makes incomplete evidence appear complete.
    return paragraphs.filter(item => paragraphReferencesFigure(item.text, figureReference)).map(item => {
      const text = normalizeText(item.text);
      const displayText = typeof item.displayText === 'string' ? item.displayText.replace(/\s+/gu, ' ').trim() : '';
      return {
        paragraphId: String(item.paragraphId || '').slice(0, 120),
        sectionTitle: normalizeText(item.sectionTitle).slice(0, 240),
        text,
        ...(displayText && displayText !== text ? {displayText} : {})
      };
    });
  }

  function rebindFigureContextLocators(boundParagraphs, liveParagraphs) {
    if (!Array.isArray(boundParagraphs) || !Array.isArray(liveParagraphs) ||
        boundParagraphs.length !== liveParagraphs.length || boundParagraphs.length > 256) return null;
    const valid = row => row && typeof row === 'object' &&
      Object.keys(row).every(key => ['paragraphId', 'sectionTitle', 'text', 'displayText'].includes(key)) &&
      typeof row.paragraphId === 'string' && row.paragraphId.length > 0 && row.paragraphId.length <= 120 &&
      typeof row.sectionTitle === 'string' && typeof row.text === 'string' && row.text.length > 0 &&
      (row.displayText == null || typeof row.displayText === 'string');
    if (![...boundParagraphs, ...liveParagraphs].every(valid)) return null;
    const identity = row => JSON.stringify([row.sectionTitle, row.text,
      row.displayText && row.displayText !== row.text ? row.displayText : '']);
    for (const rows of [boundParagraphs, liveParagraphs]) {
      if (new Set(rows.map(row => row.paragraphId)).size !== rows.length ||
          new Set(rows.map(identity)).size !== rows.length) return null;
    }
    if (boundParagraphs.some((row, index) => identity(row) !== identity(liveParagraphs[index]))) return null;
    // Keep request evidence IDs intact. The caller must revalidate the live
    // locator against the complete exact source text before navigating to it.
    return {
      paragraphs: boundParagraphs.map(row => ({ ...row })),
      locators: boundParagraphs.map((row, index) => ({
        paragraphId: row.paragraphId, liveParagraphId: liveParagraphs[index].paragraphId
      }))
    };
  }

  function extractArticleFiguresFromRecords(documentLike, records, options = {}) {
    const previous = figureTextCache, previousUi = figureUiCache;
    figureTextCache = new WeakMap(); figureUiCache = new WeakMap();
    const read = () => collectFigures(documentLike, records, options);
    try { return shared.withArticleSourceReadCache ? shared.withArticleSourceReadCache(read) : read(); }
    finally { figureTextCache = previous; figureUiCache = previousUi; }
  }

  function collectFigures(documentLike, records, options) {
    // Only body paragraphs with a figure reference can supply context. Build this
    // list once per article, then use the precise series/number matcher for each figure.
    const citationParagraphs = (Array.isArray(records) ? records : []).filter(item =>
      item && (!Object.hasOwn(item, 'recordType') || item.recordType === 'body') &&
      /\bfig|图/iu.test(item.text || ''));
    const byId = new Map();
    const candidates = [];
    const candidateElements = new Set();
    const captionSources = shared.collectArticleCaptionSources ||
      (typeof globalThis === 'undefined' ? null : globalThis.SciLLM?.collectArticleCaptionSources);
    const nativeSources = typeof captionSources === 'function' ? captionSources(documentLike) : [];
    const nativeOwners = new Map(nativeSources.map(source => [source.element, source]));
    const appendCandidate = (
      element,
      captionElement = null,
      expectedIdentity = null,
      captionOverride = '',
      captionHeading = null
    ) => {
      if (!element || isSourceUi(element) || isSourceUi(captionElement) || candidateElements.has(element)) return;
      if (nativeSources.some(source => source.element !== element && source.element.contains?.(element))) return;
      candidateElements.add(element);
      candidates.push({ element, captionElement, expectedIdentity, captionOverride, captionHeading });
    };
    for (const source of globalThis.SciLLM?.publisherPageAdaptation?.figures(documentLike) || [])
      appendCandidate(source.element, source.caption, parseLeadingFigureLabel(source.text), source.text);
    nativeSources.filter(source => !source.citationOnly).forEach(source => appendCandidate(source.element, source.titleElement,
      parseLeadingFigureLabel(source.text), source.text));
    const separateLegends = new Map();
    const host = documentLike?.location?.hostname;
    for (const element of Array.from(documentLike?.querySelectorAll?.(FIGURE_SELECTOR) || [])) {
      let heading, legend;
      // PMC nests independently numbered supplements inside their main figure.
      if (host === 'pmc.ncbi.nlm.nih.gov' && element.matches?.('figure.fig[id]') && element.querySelector('figure.fig')) {
        heading = element.querySelector(':scope > h4.obj_head');
        legend = element.querySelector(':scope > figcaption');
      } else if (element.matches?.('.ivytablediv[id^="F"]')) {
        heading = element.querySelector(':scope > b, :scope > strong');
        legend = element.querySelector(':scope > p');
      } else if (host === 'lens.elifesciences.org' && element.matches?.('.resource-view .content-node.figure[data-id]')) {
        heading = element.querySelector(':scope > .content > .label');
        legend = element.querySelector(':scope > .content > .content-node.caption');
      }
      if (heading && legend && !legend.querySelector('figure') && sourceText(legend).trim()) {
        const identity = parseLeadingFigureLabel(sourceText(heading));
        if (identity) {
          separateLegends.set(element, {heading, legend});
          appendCandidate(element, legend, identity, normalizeText(sourceText(heading) + ' ' + sourceText(legend)), heading);
          continue;
        }
      }
      appendCandidate(element);
    }
    for (const captionElement of Array.from(
      documentLike?.querySelectorAll?.(STANDALONE_CAPTION_SELECTOR) || []
    )) {
      if (isSourceUi(captionElement)) continue;
      const caption = normalizeText(
        sourceText(captionElement) || captionElement?.getAttribute?.('aria-label')
      );
      if (!parseLeadingFigureLabel(caption)) continue;
      const existingFigure = captionElement?.closest?.(FIGURE_SELECTOR);
      if (existingFigure && candidateElements.has(existingFigure)) continue;
      const parent = captionElement?.parentElement;
      const hasOtherDefinitions = Array.from(parent?.querySelectorAll?.(STANDALONE_CAPTION_SELECTOR) || [])
        .some(other => other !== captionElement && parseLeadingFigureLabel(sourceText(other)));
      const owner = existingFigure ||
        captionElement?.closest?.(ACCORDION_FIGURE_SELECTOR) ||
        (!hasOtherDefinitions && parent) || captionElement;
      appendCandidate(owner, captionElement);
    }
    for (const section of Array.from(
      documentLike?.querySelectorAll?.(NATURE_ARTICLE_SECTION_SELECTOR) || []
    )) {
      const nestedItems = Array.from(
        section?.querySelectorAll?.(NATURE_SUPPLEMENTARY_ITEM_SELECTOR) || []
      );
      const scopes = nestedItems.length ? nestedItems : [section];
      for (const scope of scopes) {
        const nested = scope !== section;
        const titleElement = scope?.querySelector?.(
          nested ? NATURE_SUPPLEMENTARY_TITLE_SELECTOR : NATURE_SECTION_TITLE_SELECTOR
        );
        const identity = parseLeadingFigureLabel(sourceText(titleElement));
        if (identity?.figureSeries !== 'extended-data') continue;
        const contentElement = scope?.querySelector?.(
          nested ? NATURE_SUPPLEMENTARY_DESCRIPTION_SELECTOR : NATURE_SECTION_CONTENT_SELECTOR
        );
        const caption = normalizeText([
          sourceText(titleElement),
          sourceText(contentElement)
        ].filter(Boolean).join(' '));
        if (!caption) continue;
        appendCandidate(
          scope,
          contentElement || titleElement || scope,
          identity,
          caption,
          contentElement && titleElement !== contentElement ? titleElement : null
        );
      }
    }
    for (const [documentOrder, candidate] of candidates.entries()) {
      const {
        element,
        captionElement: standaloneCaption,
        expectedIdentity: candidateIdentity,
        captionOverride
      } = candidate;
      if (element?.closest?.(EXCLUDED_ANCESTOR_SELECTOR)) continue;
      // Supported split native owners must pass the shared source resolver.
      // An invalid owner cannot re-enter through its nested generic figure.
      const hostname = String(documentLike?.location?.hostname || '');
      const springerOwner = /^link\.springer\.com$/i.test(hostname) ? element.closest?.('figure') : null;
      const splitSpringerOwner = springerOwner?.querySelector?.(
        '.c-article-section__figure-description,[aria-describedby^="figure-"][aria-describedby$="-desc"]')
        ? springerOwner : null;
      const splitOwner = /(^|\.)frontiersin\.org$/i.test(hostname)
        ? element.closest?.('.ArticleFigure')
        : /(^|\.)journals\.plos\.org$/i.test(hostname)
        ? element.closest?.('#artText .figure')
        : /(^|\.)jci\.org$/i.test(hostname) ? element.closest?.('.figure')
        : /(^|\.)elifesciences\.org$/i.test(hostname) ? element.closest?.('.asset-viewer-inline')
        : splitSpringerOwner;
      if (splitOwner && !nativeOwners.has(splitOwner)) continue;
      const standaloneIdentity = standaloneCaption && parseLeadingFigureLabel(
        sourceText(standaloneCaption) || standaloneCaption?.getAttribute?.('aria-label')
      );
      const identities = candidateIdentity
        ? new Map([[candidateIdentity.figureId, candidateIdentity]])
        : standaloneIdentity
        ? new Map([[standaloneIdentity.figureId, standaloneIdentity]])
        : collectFigureIdentities(element);
      if (identities.size > 1) continue;
      const expectedIdentity = identities.values().next().value || null;
      if (!expectedIdentity) continue;
      let captionSource = captionOverride
        ? { element: standaloneCaption || element, caption: captionOverride }
        : resolveCaptionSource(element, expectedIdentity);
      if (standaloneCaption && !captionSource.caption) {
        captionSource = {
          element: standaloneCaption,
          caption: normalizeText(
            sourceText(standaloneCaption) || standaloneCaption?.getAttribute?.('aria-label')
          )
        };
      }
      const captionElement = captionSource.element || element;
      const caption = captionSource.caption;
      const scientificSource = nativeOwners.get(element) ||
        (shared.articleCaptionSource || globalThis.SciLLM?.articleCaptionSource)?.(captionElement);
      const displayText = String(scientificSource?.displayText || '').replace(/\s+/gu, ' ').trim();
      const captionScientificContext = normalizeText(scientificSource?.text) === caption &&
        displayText && displayText !== caption ? { text: caption, displayText } : null;
      const labelText = normalizeText(
        sourceText(captionElement?.querySelector?.(LABEL_SELECTOR))
      );
      const parsed = expectedIdentity || parseLeadingFigureLabel(labelText) || parseLeadingFigureLabel(caption) ||
        parseLeadingFigureLabel(sourceText(element));
      if (!parsed) continue;
      const separateLegend = separateLegends.get(element);
      const titleElement = separateLegend?.heading || scientificSource?.titleElement;
      const isolatedHeading = titleElement && scientificSource?.parts?.length > 1 &&
        scientificSource.parts[0] === titleElement &&
        parseLeadingFigureLabel(sourceText(titleElement))?.figureId === parsed.figureId;
      const figureTitle = separateLegend || isolatedHeading
        ? extractFigureTitle(sourceText(titleElement), parsed.figureLabel, { heading: true }).title : '';
      const imageElements = collectImages(element, parsed, caption, scientificSource?.ownedImages);
      const mediaElements = imageElements.length ? [] : collectFigureMedia(element);
      const item = {
        ...parsed,
        caption,
        ...(captionSource.captionWithBlockBreaks ? { captionWithBlockBreaks: captionSource.captionWithBlockBreaks } : {}),
        ...extractFigureCaptionTitle(caption, parsed, captionElement, figureTitle),
        ...(captionScientificContext ? { captionScientificContext } : {}),
        captionElement: captionElement || element,
        imageElements,
        ...(mediaElements.length ? { mediaElements } : {}),
        panelHints: extractElementPanelHints(separateLegend?.legend || element, captionSource.captionWithBlockBreaks || caption, parsed),
        panelDirectoryVersion: FIGURE_PANEL_DIRECTORY_VERSION,
        contextParagraphs: relatedParagraphs(citationParagraphs, parsed),
        documentOrder,
        element
      };
      if (candidate.captionHeading) splitCaptionHeadings.set(item, candidate.captionHeading);
      const score = caption.length + (imageElements.length + mediaElements.length) * 500;
      const previous = byId.get(item.figureId);
      if (!previous || score > previous.score) byId.set(item.figureId, { score, item });
    }
    const nativeTiffs=(shared.discoverNativeTiffFigures || globalThis.SciLLM?.discoverNativeTiffFigures)?.(documentLike) || [];
    for(const source of nativeTiffs) {
      const parsed=parseLeadingFigureLabel(source.figureLabel);
      if (!parsed || parsed.figureId !== source.figureId) continue;
      const nativeTiffSource={sourceUrl:source.sourceUrl,materialId:source.materialId,
        doi:source.doi,documentUrl:source.documentUrl};
      const previous=byId.get(source.figureId);
      if (previous) {
        // A typed caption may already own this same supplement. Bind its
        // native asset only to that exact owner and material, never by ID alone.
        const item=previous.item, captionOwner=nativeOwners.get(source.element);
        const materialMarker=String(source.materialId || '').replace('10.1371/journal.','');
        if (item.element !== source.element || item.figureId !== parsed.figureId ||
            item.caption !== source.caption || !captionOwner ||
            captionOwner.text !== source.caption || captionOwner.panelScope !== source.captionElement ||
            captionOwner.sourceIdentity !== materialMarker ||
            (source.publisher === 'frontiers' ? source.element?.id !== 'SF'+parsed.figureNumber
              : source.element?.querySelector?.('a.link-target[id]')?.id !== materialMarker)) continue;
        Object.assign(item,{captionElement:source.captionElement,
          sourceKind:'publisher-tiff-supplement',isSupplemental:true,nativeTiffSource});
        continue;
      }
      const item={...parsed,caption:source.caption,element:source.element,captionElement:source.captionElement,
        ...extractFigureCaptionTitle(source.caption, parsed, source.captionElement, ''),
        imageElements:[],sourceKind:'publisher-tiff-supplement',isSupplemental:true,
        nativeTiffSource,
        panelHints:extractPanelHints(source.caption,parsed),panelDirectoryVersion:FIGURE_PANEL_DIRECTORY_VERSION,
        contextParagraphs:relatedParagraphs(citationParagraphs,parsed),documentOrder:candidates.length+byId.size};
      byId.set(source.figureId,{score:source.caption.length,item});
    }
    if (documentLike.location?.hostname === 'journals.plos.org') {
      const doi = String(documentLike.querySelector('meta[name="citation_doi"]')?.content || '').trim().toLowerCase();
      for (const element of documentLike.querySelectorAll('#artText .supplementary-material')) {
        const heading = element.querySelector(':scope > h3.siTitle');
        const link = heading?.querySelector(':scope > a[href]');
        const match = /^S([1-9]\d*)\s+Fig\.?(?:\s|$)/iu.exec(sourceText(link));
        const captionElement = element.querySelector(':scope > p.preSiDOI');
        if (!match || !captionElement || !/^10\.1371\/journal\.[a-z]+\.\d+$/u.test(doi)) continue;
        let url;
        try { url = new URL(link.getAttribute('href'), documentLike.baseURI); } catch (_) { continue; }
        const material = url.searchParams.get('id') || '';
        if (url.origin !== documentLike.location.origin || !/\/article\/file$/u.test(url.pathname) ||
            url.searchParams.get('type') !== 'supplementary' || !material.startsWith(doi + '.') ||
            !/^s\d+$/u.test(material.slice(doi.length + 1))) continue;
        const parsed = parseLeadingFigureLabel('Figure S' + match[1]);
        if (!parsed || byId.has(parsed.figureId)) continue;
        const title = normalizeText(sourceText(heading)).replace(/^S\d+\s+Fig\.?\s*/iu, '');
        const caption = normalizeText(sourceText(heading) + ' ' + sourceText(captionElement));
        const item = { ...parsed, figureTitle: title, caption, captionElement, element,
          ...(/^\(EPS\)$/iu.test(normalizeText(sourceText(element.querySelector(':scope > p.postSiDOI')))) &&
            Number(material.slice(doi.length + 2)) === Number(match[1]) ? {plosEpsSource:url.href} : {}),
          sourceKind: 'publisher-supplement-caption', isSupplemental: true, imageElements: [],
          panelHints: extractPanelHints(caption, parsed), panelDirectoryVersion: FIGURE_PANEL_DIRECTORY_VERSION,
          contextParagraphs: relatedParagraphs(citationParagraphs, parsed), documentOrder: candidates.length + byId.size };
        splitCaptionHeadings.set(item, heading);
        byId.set(parsed.figureId, { score: caption.length, item });
      }
    }
    return [...byId.values()]
      .map(entry => entry.item)
      .sort((left, right) => {
        const relative = left.element?.compareDocumentPosition?.(right.element);
        if (relative && !(relative & 1)) return (relative & 4) ? -1 : 1;
        return left.documentOrder - right.documentOrder;
      });
  }

  function extractArticleFigures(documentLike, paragraphs) {
    if (arguments.length >= 2) {
      return extractArticleFiguresFromRecords(documentLike, paragraphs);
    }
    // Figure extraction is also loaded on its own by the popup. Resolve the
    // article extractor only when this legacy convenience call needs it.
    const dynamicShared = typeof globalThis === 'undefined' ? null : globalThis.SciLLM;
    const extractTypedRecords = shared.extractArticle || dynamicShared?.extractArticle;
    const records = typeof extractTypedRecords === 'function'
      ? extractTypedRecords(documentLike, { includeTyped: true })
      : [];
    return extractArticleFiguresFromRecords(documentLike, records);
  }

  return {
    FIGURE_PANEL_DIRECTORY_VERSION,
    FIGURE_SELECTOR,
    CAPTION_SELECTOR,
    prepareArticleFigureCaptions,
    STANDALONE_CAPTION_SELECTOR,
    parseFigureLabel,
    extractFigureTitle,
    extractFigureCaptionTitle,
    figureNavigationTitleTarget,
    figureNavigationTitleTargets,
    extractPanelHints,
    expandCaptionPanelGroup,
    splitFigureCaptionByPanelGroups,
    extractStructuredPanelHints,
    extractElementPanelHints,
    figureInventoryNeedsRefresh,
    isUsefulFigureImage,
    hasOwnedFigureViewerLink,
    paragraphReferencesFigure,
    rebindFigureContextLocators,
    extractArticleFiguresFromRecords,
    extractArticleFigures
  };
});
