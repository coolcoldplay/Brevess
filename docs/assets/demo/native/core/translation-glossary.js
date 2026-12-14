/* Local terminology index for reading and translation. A model request may receive the terms matched by its own headings. */
(() => {
  'use strict';
  if (globalThis.BrevessTranslationGlossary) return;
  const key = 'sciGlobalAbbreviationMemoryV1';
  const storageCaches = new WeakMap();
  const word = /[\p{Script=Latin}\p{Script=Greek}\p{Script=Cyrillic}\p{M}\p{N}_]/u;
  const joinsWord = (text, i) =>
    i >= 0 &&
    i < text.length &&
    (word.test(text[i]) ||
      (i > 0 &&
        i + 1 < text.length &&
        /[-.‐‑]/u.test(text[i]) &&
        word.test(text[i - 1]) &&
        word.test(text[i + 1])));
  const clean = (value) => (typeof value === 'string' ? value.trim() : '');
  const empty = { find: () => [], signatures: new Map(), identity: '' };

  // The background route and the model prompt use only the global dictionary.
  // Keep the article overlay in the reader's isolated world, never in that route.
  const dictionaries = new WeakMap(), localIndexes = new WeakMap();
  const fold = text => text.replace(/[‐‑‒–−]/gu, '-').replace(/[\u00a0\u202f]/gu, ' ');
  const canonical = text => fold(clean(text)).toLowerCase().replace(/\s+/gu, ' ');
  const articleKey = (abbr, en) => abbr ? abbr.replace(/[^a-zA-Z0-9\u0370-\u03ff]/gu, '').toLowerCase() : 'term:' + en.toLowerCase();
  const shortWord = /^(?:a|an|am|as|at|and|are|be|by|but|can|do|for|from|had|has|he|if|in|is|it|may|no|not|of|on|or|so|the|to|us|was|we|with|all|any|how|more|most|via)$/iu;
  const suffix = /^-(?:positive|negative|mediated|dependent|independent|induced|related|associated|specific|expressing|deficient|binding|like|driven|regulated|treated|sensitive|resistant|based|linked|derived|enriched|containing|producing|targeted|activated|free|type|inhibitor|signaling)\b/iu;
  const plural = (text, end) => text[end] === 's' && (!joinsWord(text, end + 1) ||
    (text[end+1] === '-' && suffix.test(text.slice(end+1, end+29))));
  const pluralStem = name => /[a-z]{3,}[^su]s$/u.test(name) ? name.slice(0,-1) : name;
  // Version the reader's local cache without copying any paper terms into
  // route messages. Authorization and source checks use the original binding.
  function articleRevision(article) {
    const data = JSON.stringify([article?.excludedKeys || [], (article?.entries || []).map(row =>
      [row.abbreviation, row.fullName, row.meaningZh, row.sourceType, row.meaningSource, row.hiddenFromReading])]);
    let hash = 2166136261;
    for (let i = 0; i < data.length; i++) hash = Math.imul(hash ^ data.charCodeAt(i), 16777619);
    return 'terms2-' + data.length + '-' + (hash >>> 0).toString(16);
  }
  function localIndex(index, article) {
    if (index !== empty && !dictionaries.has(index)) return index;
    const cached = localIndexes.get(index);
    if (cached && cached.article === article) return cached.index;
    const globalRows = dictionaries.get(index) || [];
    const excluded = new Set(article?.excludedKeys || []);
    const names = new Map(), symbols = new Map();
    const add = (map, name, term, priority) => {
      if (!name || name.length > 512) return;
      const old = map.get(name);
      if (!old || old.priority < priority) map.set(name, {priority, terms: [term]});
      else if (old.priority === priority && !old.terms.some(t => t.name === term.name && t.zh === term.zh)) old.terms.push(term);
    };
    function collect(row, local) {
      if (!row || row.hiddenFromReading) return;
      const abbr = fold(clean(row.abbreviation)), en = clean(row.fullName), name = canonical(en);
      if (excluded.has(articleKey(abbr, en))) return;
      let zh = clean(row.meaningZh);
      if (local && row.meaningSource === 'global') {
        // The panel snapshot can predate a settings edit. A deleted/hidden
        // dictionary row must not be resurrected by that stale copy.
        const current = names.get(name)?.terms;
        zh = current?.length === 1 ? current[0].zh : '';
      }
      // A global row in the table can just mean that its spelling occurred.
      // Only a paper definition or an edit constitutes stronger evidence.
      const edited = local && (row.sourceType === 'manual' || (row.meaningSource && row.meaningSource !== 'global'));
      const defined = local && /^automatic/u.test(row.sourceType || '');
      const priority = edited ? 3 : defined ? 2 : local ? 1 : 0;
      if (!zh && !defined && !edited) return;
      if (zh || edited) add(names, name, { name, zh }, priority);
      if (abbr) add(symbols, abbr, {name, zh}, priority);
    }
    for (const row of globalRows) collect(row, false);
    for (const row of article?.entries || []) collect(row, true);
    const rows = [];
    for (const [name, {terms}] of names) {
      const zh = terms[0].zh;
      if (zh && terms.every(t => t.zh === zh)) rows.push([name, zh, false]);
    }
    for (const [abbr, {terms, priority}] of symbols) {
      const candidates = terms.map(({name, zh}) => {
        const matching = (names.get(name) || names.get(pluralStem(name)) || names.get(name + 's'))?.terms;
        // A paper may define an acronym whose long form is in the dictionary
        // as an independent term. Never borrow a different expansion's meaning.
        return { name, zh: zh || (priority === 2 && matching?.length === 1 ? matching[0].zh : '') };
      });
      const zh = candidates[0].zh;
      if (!zh && candidates.length === 1 && !/[A-Z].*[A-Z]/u.test(abbr)) continue;
      rows.push([abbr, zh && candidates.every(t => t.zh === zh) ? zh : '', true, priority, candidates]);
    }
    rows.sort(([a,,x], [b,,y]) => a < b ? -1 : a > b ? 1 : Number(y) - Number(x));
    const result = rows.length ? buildIndex(rows, true) : empty;
    localIndexes.set(index, { article, index: result });
    return result;
  }

  function symbolMeaning(row, source, start, end, text) {
    const [abbr, zh, , priority, candidates] = row;
    // A dictionary entry for CAN must not consume "can", nor should prose
    // in an all-caps heading turn prepositions into biomedical concepts.
    if (/^[a-z]+$/u.test(abbr) && (shortWord.test(abbr) || priority < 2)) return '';
    if (/^[A-Z][a-z]+$/u.test(abbr) && priority < 2) return '';
    if (abbr.length === 1 && priority < 3) return '';
    if (shortWord.test(abbr)) {
      const left = source.slice(Math.max(0,start-100),start).split(/[.!?;\n]/u).at(-1);
      const right = source.slice(end,end+100).split(/[.!?;\n]/u)[0];
      if (!/[a-z]/u.test(left+right) && (left+right).trim() && priority < 2) return '';
    }
    if (/\d\s*$/u.test(source.slice(Math.max(0,start-5), start)) &&
        /^(?:M|mM|nM|μM|µM|mL|mg|g|kg|ng|mm|nm|min|h|s|ms|Hz|Pa|kDa|bp|kb)$/u.test(abbr)) return '';
    if (abbr === 'CAT' && /^\s+scans?\b/iu.test(source.slice(end,end+12))) {
      const scan = candidates.filter(t => /tomography/iu.test(t.name));
      return scan.length === 1 && scan[0].zh || text;
    }
    if (abbr === 'NO' && /^\s+(?:significant|difference|effect|evidence|change|further|association|more)\b/iu.test(source.slice(end,end+28))) return '';
    if (abbr === 'MAP' && /^[- ]kinases?\b/iu.test(source.slice(end,end+16))) {
      const kinase = candidates.filter(t => /mitogen/iu.test(t.name));
      return kinase.length === 1 && kinase[0].zh || text;
    }
    if (zh) return zh;
    // Resolve homonyms only on positive evidence. Competing or absent
    // expansions keep the original symbol instead of an arbitrary sense.
    const lower = source.toLowerCase();
    const hits = candidates.filter(({name}) => {
      if (!name) return false;
      let at = lower.indexOf(name);
      while (at >= 0) {
        if (!joinsWord(lower, at-1) && !joinsWord(lower, at+name.length)) return true;
        at = lower.indexOf(name, at + 1);
      }
      return false;
    });
    if (hits.length === 1 && hits[0].zh) return hits[0].zh;
    // These are disambiguation cues, not translations. Only select a
    // uniquely matching full name already present in the reader's library.
    const after = lower.slice(end,end+36);
    const cues = {
      ER: [[/^[- ](?:stress|lumen|membrane|resident)\b/u,'endoplasmic reticulum'],
           [/^[- ](?:positive|negative|status)\b/u,'estrogen receptor']],
      MS: [[/^[- ](?:spectra|spectrometry|analysis of peptides)\b/u,'mass spectrometry'],
           [/^[- ](?:patients|relapses)\b/u,'multiple sclerosis']]
    }[abbr];
    const cue = cues?.find(([pattern]) => pattern.test(after));
    const selected = cue && candidates.filter(t => t.name === cue[1]);
    return selected?.length === 1 && selected[0].zh || text;
  }

  function compile(value, reverse = false) {
    const entries = Array.isArray(value) ? value : value?.entries;
    if (!Array.isArray(entries) || !entries.length) return empty;
    const aliases = new Map();
    function add(term, target, exact) {
      if (!term || !target || term === target || term.length > 512) return;
      const spelling = exact ? term : term.toLowerCase();
      const id = (exact ? 'a:' : 'w:') + spelling;
      if (!aliases.has(id)) aliases.set(id, [spelling, target, exact]);
      else if (aliases.get(id)[1] !== target) aliases.get(id)[1] = null;
    }
    for (const entry of entries) {
      if (!entry || entry.hiddenFromReading) continue;
      const zh = clean(entry.meaningZh),
        en = clean(entry.fullName),
        abbr = clean(entry.abbreviation);
      if (!zh) continue;
      if (reverse) add(zh, en || abbr, true);
      else {
        add(abbr, zh, true);
        add(en, zh, false);
      }
    }
    const rows = [...aliases.values()]
      .filter((row) => row[1])
      .sort(([a, , x], [b, , y]) => (a < b ? -1 : a > b ? 1 : Number(x) - Number(y)));
    if (!rows.length) return empty;
    const index = buildIndex(rows);
    if (!reverse) dictionaries.set(index, entries);
    return index;
  }
  function buildIndex(rows, local = false) {
    const trie = new Map();
    for (const row of rows) {
      let node = trie;
      for (const c of row[0].toLowerCase()) {
        if (!node.has(c)) node.set(c, new Map());
        node = node.get(c);
      }
      node.set('', [...(node.get('') || []), row]);
    }
    function find(source, excluded = []) {
      const input = local ? fold(source) : source;
      if (local && /[:@/]/u.test(input)) {
        const protectedRanges = Array.from(input.matchAll(/(?:https?:\/\/|www\.|\b10\.\d{4,9}\/|\b[\w.+-]+@)[^\s<>()]+/giu),
          m => ({sourceStart:m.index, sourceEnd:m.index+m[0].length}));
        if (protectedRanges.length) excluded = [...excluded, ...protectedRanges].sort((a,b) => a.sourceStart-b.sourceStart);
      }
      const spans = [];
      let skip = 0, lastSymbol = false;
      for (let i = 0; i < input.length; ) {
        while (skip < excluded.length && excluded[skip].sourceEnd <= i) skip++;
        if (excluded[skip]?.sourceStart <= i) {
          i = excluded[skip].sourceEnd;
          continue;
        }
        if (i && joinsWord(input, i - 1) && word.test(input[i]) &&
            !(local && input[i-1] === '-' && /\b(?:anti|non|pro|pre|post)-$/iu.test(input.slice(Math.max(0,i-6),i)))) {
          i++;
          continue;
        }
        let node = trie, best = null, isSymbol = false;
        const limit = excluded[skip]?.sourceStart ?? Infinity;
        for (let end = i; end < input.length && end < limit; ) {
          const c = String.fromCodePoint(input.codePointAt(end));
          end += c.length;
          node = node.get(c.toLowerCase());
          if (!node) break;
          if (!node.has('')) continue;
          const literal = input.slice(i, end);
          const row = node.get('').find(([term, , exact]) => !exact || term === literal);
          if (!row) continue;
          let right = end;
          if (local && end < limit && row[0].length >= 2 && plural(input, end) &&
              (row[2] ? /[A-Z].*[A-Z]/u.test(row[0]) : /[a-z]{3,}[^s]$/u.test(row[0]))) right++;
          if (right < input.length && word.test(c) && joinsWord(input, right) &&
              !(local && input[right] === '-' && suffix.test(input.slice(right, right+28)))) continue;
          const text = source.slice(i, right);
          const target = local && row[2] ? symbolMeaning(row, input, i, right, text) : row[1];
          if (target) {
            best = { sourceStart: i, sourceEnd: right, text, displayText: text, target };
            isSymbol = row[2];
          }
        }
        if (!best) { i++; continue; }
        const previous = spans.at(-1);
        if (previous && /^\s*[（(]\s*$/u.test(source.slice(previous.sourceEnd, i)) &&
            /^\s*[）)]/u.test(source.slice(best.sourceEnd))) {
          // A definition in the current sentence can differ from the article
          // default. Keep its literal symbol, in either definition order.
          if (local && lastSymbol !== isSymbol) {
            const symbol = isSymbol ? best : previous;
            symbol.target = symbol.text;
          } else if (previous.target === best.target) best.target = best.text;
        }
        lastSymbol = isSymbol;
        if (local && isSymbol && best.target !== best.text) {
          // Redundant forms such as “mean MAP” or “PCR reaction” should
          // not duplicate the corresponding word in the translated term.
          const prefix = /\bmean\s+$/iu.exec(input.slice(Math.max(0,i-10),i));
          if (prefix && best.target.startsWith('平均') && i-prefix[0].length >= (previous?.sourceEnd || 0) &&
              (!skip || excluded[skip-1].sourceEnd <= i-prefix[0].length)) best.sourceStart -= prefix[0].length;
          const tail = /^\s+(reaction|virus|protein|cells?)\b/iu.exec(input.slice(best.sourceEnd,best.sourceEnd+16));
          if (tail && best.sourceEnd + tail[0].length <= limit &&
              best.target.endsWith(({reaction:'反应',virus:'病毒',protein:'蛋白',cells:'细胞',cell:'细胞'})[tail[1].toLowerCase()])) {
            best.sourceEnd += tail[0].length;
          }
          best.text = best.displayText = source.slice(best.sourceStart, best.sourceEnd);
        }
        spans.push(best);
        i = best.sourceEnd;
      }
      return spans;
    }
    return { find, identity: JSON.stringify(rows), signatures: new Map() };
  }
  // Match entire section headings only. A word such as "Abstract" in a scientific
  // finding remains available to the regular terminology-aware translator.
  const headings = new Map();
  for (const [zh, labels] of [
    ['正文', ['main','main text','main body','main article text']], ['摘要', ['abstract', 'summary', 'article summary']], ['图文摘要', ['graphical abstract']],
    ['在线方法', ['online methods']], ['统计与可重复性', ['statistics and reproducibility']],
    ['数据分析', ['data analysis']], ['统计方法', ['statistical methods']], ['样本量', ['sample size']],
    ['随机化', ['randomization','randomisation']], ['盲法', ['blinding']], ['实验设计', ['experimental design']],
    ['纳入与排除标准', ['inclusion and exclusion criteria']], ['纳入标准', ['inclusion criteria']], ['排除标准', ['exclusion criteria']],
    ['研究对象', ['study population','study participants']], ['数据收集', ['data collection']], ['数据处理', ['data processing']],
    ['细胞培养', ['cell culture']], ['动物', ['animals']], ['小鼠', ['mice']], ['小鼠与饲养条件', ['mice and housing conditions']],
    ['免疫荧光', ['immunofluorescence']], ['免疫组织化学', ['immunohistochemistry']], ['流式细胞术', ['flow cytometry']],
    ['源数据', ['source data']], ['作者与所属机构', ['authors and affiliations']], ['通讯作者', ['corresponding author','corresponding authors']],
    ['通讯', ['correspondence']], ['出版商声明', ['publisher’s note','publisher note']], ['权利与许可', ['rights and permissions']],
    ['关于本文', ['about this article']], ['引用本文', ['cite this article']], ['报告摘要', ['reporting summary']],
    ['要点', ['highlights', 'key points']], ['关键词', ['keywords', 'key words']],
    ['引言', ['introduction']], ['背景', ['background']], ['研究目的', ['objective', 'objectives', 'aims']],
    ['方法', ['methods', 'methodology']], ['实验方法', ['experimental procedures', 'experimental methods']],
    ['材料与方法', ['materials and methods', 'methods and materials']],
    ['STAR 方法', ['star methods']], ['方法详述', ['method details']], ['研究设计', ['study design']],
    ['结果', ['results', 'findings']], ['讨论', ['discussion']], ['结果与讨论', ['results and discussion']],
    ['结论', ['conclusion', 'conclusions']], ['研究局限性', ['limitations', 'limitations of the study', 'study limitations']],
    ['统计分析', ['statistical analysis', 'statistical analyses']], ['定量与统计分析', ['quantification and statistical analysis']],
    ['资源可用性', ['resource availability']], ['数据可用性', ['data availability', 'data availability statement']],
    ['数据与材料可用性', ['availability of data and materials', 'data and materials availability']],
    ['代码可用性', ['code availability', 'code availability statement']], ['数据与代码可用性', ['data and code availability', 'availability of data and code']],
    ['补充信息', ['supplementary information', 'supplemental information', 'supporting information']], ['补充材料', ['supplementary material', 'supplementary materials', 'supplemental material', 'supplemental materials']],
    ['扩展数据', ['extended data']], ['图注', ['figure legends', 'figure captions']], ['参考文献', ['references', 'bibliography']],
    ['致谢', ['acknowledgments', 'acknowledgements', 'acknowledgment', 'acknowledgement']],
    ['作者贡献', ['author contributions', 'authors’ contributions', 'author contribution statement']],
    ['作者信息', ['author information']], ['资助', ['funding', 'funding information', 'funding statement']],
    ['利益冲突声明', ['competing interests', 'conflict of interest', 'conflicts of interest', 'declaration of interests', 'declaration of competing interest']],
    ['伦理声明', ['ethics declarations', 'ethics statement']], ['伦理批准', ['ethics approval']],
    ['关键资源表', ['key resources table']], ['实验模型与研究对象详情', ['experimental model and subject details']],
    ['缩略词', ['abbreviations']], ['附录', ['appendix']], ['同行评审', ['peer review']], ['更多信息', ['additional information']]
  ]) for (const label of labels) headings.set(label, zh);
  function academicHeading(source) {
    const text = String(source || '').normalize('NFKC').trim();
    const match = /^(?:(\d+(?:\.\d+)*|[IVXLCDM]+)([.)]?)\s+)?(.+?)[:.。]?$/iu.exec(text);
    if (!match) return '';
    const key = match[3].toLowerCase().replace(/\s*[★⋆]\s*/gu, ' ').replace(/\s*&\s*/gu, ' and ')
      .replace(/['’]/gu,'’').replace(/\s+/gu,' ').trim();
    const zh = headings.get(key);
    return zh ? (match[1] ? match[1] + match[2] + ' ' : '') + zh : '';
  }

  function protectHeadingTerms(source, index) {
    const spans = index.find(source);
    if (!spans.length) return null;
    let prefix = 'BRVTERM';
    while (source.toUpperCase().includes(prefix)) prefix += 'X';
    let text = '', end = 0;
    const terms = spans.map((span, i) => {
      const key = prefix + i + 'Q';
      text += source.slice(end, span.sourceStart) + key;
      end = span.sourceEnd;
      return {key, source:span.text, translation:span.target};
    });
    return {text:text + source.slice(end), terms, restore(output) {
      if (typeof output !== 'string') throw Error('译文缺少大纲标题');
      const seen = new Set();
      const restored = output.replace(new RegExp(prefix + '(\\d+)Q','gi'), (marker, n) => {
        const term = terms[Number(n)];
        if (!term || seen.has(term.key) || marker.toUpperCase() !== term.key) throw Error('大纲译文中的术语标记无效');
        seen.add(term.key);
        return term.translation;
      });
      if (seen.size !== terms.length) throw Error('大纲译文遗漏了本地术语');
      return restored;
    }};
  }

  async function signature(index, source = 'en', target = 'zh', impl = globalThis.crypto) {
    const base = `browser-translator:${source}:${target}:validated-prefix-v2`;
    if (!index.identity) return base;
    if (!index.signatures.has(base)) {
      const hash = impl.subtle.digest(
        'SHA-256',
        new TextEncoder().encode(base + '\nterms-v1\n' + index.identity)
      );
      index.signatures.set(
        base,
        hash.then(
          (bytes) =>
            'sha256:' + Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, '0')).join('')
        )
      );
    }
    return index.signatures.get(base);
  }
  function read(reverse = false, storage = globalThis.chrome?.storage?.local, refresh = false) {
    const runtime = globalThis.chrome?.runtime;
    const page = runtime?.sendMessage && /^(https?|file):$/.test(globalThis.location?.protocol || '');
    const owner = page ? runtime : storage;
    if (!owner || (!page && !storage?.get)) return empty;
    let cache = storageCaches.get(owner);
    if (!cache) {
      cache = new Map();
      storageCaches.set(owner, cache);
      const invalidate = (changes, area) => {
        if (area === 'local' && Object.hasOwn(changes, key)) cache.clear();
      };
      if (page) globalThis.SciLLM?.onPublicPreferencesChanged?.(invalidate);
      else globalThis.chrome?.storage?.onChanged?.addListener(invalidate);
    }
    if (refresh) cache.delete(reverse);
    if (!cache.has(reverse)) {
      const remoteSignature = page && !globalThis.crypto?.subtle;
      const value = page
        ? runtime.sendMessage({ type: 'ABBREVIATION_MEMORY_GET',
            ...(remoteSignature ? { glossaryDirection: reverse ? 'zh-en' : 'en-zh' } : {})
          }).then((response) => {
            if (!response?.success) throw Error('Terminology library unavailable');
            const index = compile(response.data.memory, reverse);
            if (remoteSignature && index.identity && /^sha256:[a-f0-9]{64}$/.test(response.data.signature || '')) {
              const base = reverse ? 'browser-translator:zh:en:validated-prefix-v2' : 'browser-translator:en:zh:validated-prefix-v2';
              index.signatures.set(base, Promise.resolve(response.data.signature));
            }
            return index;
          })
        : Promise.resolve(storage.get(key)).then((data) => compile(data?.[key], reverse));
      const pending = value
        .catch(() => {
          if (cache.get(reverse) === pending) cache.delete(reverse);
          return empty;
        });
      cache.set(reverse, pending);
    }
    return cache.get(reverse);
  }
  async function apply(source, spans, translate) {
    if (!spans.length) return translate(source);
    if (spans.length === 1 && source.trim() === spans[0].text) return spans[0].target;
    // Short opaque tokens cost less to translate. Never let a source
    // identifier collide, and leave formula/catalogue protection unchanged.
    const compact = spans.some(span => span.target !== span.text && /\p{Script=Han}/u.test(span.target)) &&
      !/Z\s*\d+\s*Q/iu.test(source);
    let prefix = compact ? 'Z' : 'BRVTERM';
    if (!compact) while (source.toUpperCase().includes(prefix)) prefix += 'X';
    const gaps = [],
      markers = [];
    let cursor = 0,
      masked = '';
    for (const [i, span] of spans.entries()) {
      const gap = source.slice(cursor, span.sourceStart),
        marker = prefix + i + 'Q';
      gaps.push(gap);
      markers.push(marker);
      masked += gap + marker;
      cursor = span.sourceEnd;
    }
    gaps.push(source.slice(cursor));
    masked += gaps.at(-1);
    if (compact && gaps.every(gap => !/\p{L}/u.test(gap))) {
      return joinTerms(gaps.flatMap((gap,i) => i < spans.length ? [gap, spans[i].target] : [gap])).trim();
    }
    const result = await translate(masked);
    const pattern = compact ? /Z[ \t]*(\d+)[ \t]*Q/gi : new RegExp(prefix + '(\\d+)Q', 'gi'),
      seen = new Set();
    let invalid = false;
    const parts = [];
    let end = 0;
    for (const match of result.matchAll(pattern)) {
      const n = Number(match[1]);
      if (!spans[n] || seen.has(n) || match[0].replace(/[ \t]/gu,'').toUpperCase() !== markers[n]) {
        invalid = true;
        break;
      }
      seen.add(n);
      parts.push(result.slice(end, match.index), spans[n].target);
      end = match.index + match[0].length;
    }
    parts.push(result.slice(end));
    if (!invalid && seen.size === spans.length && (compact || !parts.some((part) => part.toUpperCase().includes(prefix))))
      return joinTerms(parts);
    // Some native language packs translate identifiers. Never display markers or invent a term.
    parts.length = 0;
    for (const [i, gap] of gaps.entries()) {
      if (/\p{L}/u.test(gap))
        parts.push(gap.match(/^\s*/u)[0] + (await translate(gap.trim())) + gap.match(/\s*$/u)[0]);
      else parts.push(gap);
      if (i < spans.length) parts.push(spans[i].target);
    }
    return joinTerms(parts);
  }
  // Native engines can insert ASCII spaces around a placeholder in Chinese prose.
  function joinTerms(parts) {
    for (let i = 1; i < parts.length; i++) {
      if (
        /[\p{Script=Han}，。；：、（）][ \t]*$/u.test(parts[i - 1]) &&
        /^[ \t]*[\p{Script=Han}，。；：、（）]/u.test(parts[i])
      ) {
        parts[i - 1] = parts[i - 1].replace(/[ \t]+$/u, '');
        parts[i] = parts[i].replace(/^[ \t]+/u, '');
      }
    }
    return parts.join('');
  }
  const api = { compile, localIndex, articleRevision, read, signature, apply, academicHeading, protectHeadingTerms };
  if (typeof module === 'object' && module.exports) module.exports = api;
  globalThis.BrevessTranslationGlossary = api;
})();
