(function attach(root, factory) {
  const shared = root.SciLLM ||= {};
  if (typeof module === 'object' && module.exports) {
    Object.assign(shared, require('./researcher-identity.js'), require('./reading-tools.js'), require('./literature-url.js'));
  }
  const api = factory(shared);
  if (typeof module === 'object' && module.exports) module.exports = api;
  Object.assign(shared, api);
})(typeof globalThis !== 'undefined' ? globalThis : this, function noteTemplateDetection(shared) {
  'use strict';

  // Selection is a read-only projection of one document. Never concatenate a URL
  // query, a bibliography, saved notes or another edition's paragraphs into it.
  const list = value => Array.isArray(value) ? value : [];
  const clean = (value, max = 500) => typeof value !== 'string' ? '' : value.slice(0, max)
    .normalize('NFKC').replace(/[\u00ad\u200b-\u200d\ufeff]/gu, '')
    .replace(/([a-z])[-‐]\s*\n\s*([a-z])/giu, '$1$2')
    .replace(/(\p{Script=Han})\s+(?=\p{Script=Han})/gu, '$1')
    .replace(/(?:(\p{Script=Han})\1\1){2,}/gu, run => run.replace(/(\p{Script=Han})\1\1/gu, '$1'))
    .replace(/[‐‑‒–—−_]/gu, '-').replace(/\s+/gu, ' ').trim();
  const reference = /^(?:(?:\d+\.?|[ivx]+\.)\s*)?(?:references?|bibliography|works cited|literature cited|acknowledg(?:e)?ments?|funding|related (?:articles|content)|参考文献|引用文献|致谢|相关阅读)(?:\s|$|[:：])/iu;
  const abstractHeading = /^(?:(?:structured )?abstract\b|summary\b|摘要|概要|内容提要)/iu;
  const methodsHeading = /^(?:materials? and methods?|methods?|methodology|study design|patients and methods|实验方法|材料与方法|对象与方法|研究方法|方法)$/imu;
  const resultsHeading = /^(?:results?(?: and discussion)?|findings|研究结果|结果|结果与讨论)$/imu;
  const keywordHeading = /^(?:key ?words?|index terms|关键词|关键字|關鍵詞|關鍵字)(?:\s|[:：]|$)/iu;
  // A cover may report its length as "92 pages, 430 references". Only
  // section boundaries should discard the abstract or the arXiv stamp.
  const pdfEnd = /\b(?:references|bibliography)\b|参考文献|參考文獻/iu;

  function pdfKeywords(text) {
    const marker = /(?:\b(?:key ?words?(?: and phrases)?|index terms)\s*[:.-]|关键词|关键字|關鍵詞|關鍵字)\s*[:.-]?\s*/iu.exec(text) ||
      /\b(?:Keywords|KEYWORDS|Key Words|Index Terms)\s+(?=[^.!?]{2,70}[,;])/u.exec(text);
    if (!marker) return '';
    const start = marker.index + marker[0].length;
    return text.slice(start, start + 320)
      .split(/\b(?:abstract|introduction|received|copyright|citation|background|doi|contents)\b|\bI\.\s*I\s?NTRODUCTION|\.\s+[∗*†]|摘要|引言|绪论|收稿日期|中图分类号|基金项目|。|\s1\s*[.、]?\s*[\p{L}]/iu)[0]
      .split(/(?<=\p{Script=Han})\s+(?=[A-Z][a-z]+(?:[- ]+[A-Za-z]+){3})/u)[0];
  }

  function sourceUrl(raw) {
    try {
      let url = new URL(String(raw || '').slice(0, 8192));
      if (/^(?:chrome|moz)-extension:$/.test(url.protocol) && /\/pdf-reader\.html$/.test(url.pathname)) {
        url = new URL(url.searchParams.get('source'));
      }
      if (!['http:', 'https:', 'file:'].includes(url.protocol)) return null;
      return url;
    } catch (_) { return null; }
  }

  function urlSignals(snapshot, doi) {
    const url = sourceUrl(snapshot.url) || sourceUrl(snapshot.localWorkspace?.canonicalUrl);
    const host = url?.hostname.toLowerCase() || '';
    let path = url?.pathname || '';
    try { path = decodeURIComponent(path); } catch (_) { /* keep the encoded path */ }
    const pdf = snapshot.publisherFamily === 'pdf-workspace' || snapshot.readingContentType === 'pdf' ||
      /\.pdf$/iu.test(path) || /\/pdf\//iu.test(path);
    const filename = pdf || (url?.protocol !== 'file:' && /^\/(?:articles?|papers?|publications?)\//iu.test(path))
      ? clean(path.split('/').filter(Boolean).pop()).replace(/\.(?:pdf|html?)$/iu, '').replace(/[-+]/gu, ' ') : '';
    // Never infer document type from the names of local folders.
    if (url?.protocol === 'file:') path = '';
    if (!doi && /^(?:dx\.)?doi\.org$/iu.test(host)) doi = path.slice(1);
    if (!doi && /(?:^|\.)frontiersin\.org$/iu.test(host)) {
      doi = path.match(/\/articles\/(10\.3389\/[a-z]+\.[\d.]+)(?:\/|$)/iu)?.[1] || '';
    }
    const article = shared.classifyLiteratureUrl?.(url?.href)?.recognized === true ||
      /\/(?:article\/(?:abstract|doi|detail)|doi\/(?:abs\/)?10\.\d{4,9}|article\/10\.\d{4,9})\//iu.test(path);
    const protocol = /^(?:protocols-io|bio-protocol)$/u.test(snapshot.publisherFamily) ||
      (article && /(?:^|\.)(?:protocols\.io|bio-protocol\.org)$/iu.test(host)) ||
      (host === 'link.springer.com' && /^\/protocol\/10\./iu.test(path)) ||
      (/(?:^|\.)cell\.com$/iu.test(host) && /^\/star-protocols\/(?:fulltext|abstract|pdf)\//iu.test(path)) ||
      (/(?:^|\.)nature\.com$/iu.test(host) && /^\/articles\/(?:s41596-|nprot\.)/iu.test(path)) ||
      (/(?:^|\.)jove\.com$/iu.test(host) && /^\/(?:[a-z]{2}\/)?(?:v|t|video)\/\d+/iu.test(path)) ||
      /^10\.(?:1038\/(?:s41596-|nprot\.)|1016\/j\.xpro\.|17504\/protocols\.io\.|21769\/BioProtoc\.)/iu.test(doi);
    const trial = /(?:^|\.)clinicaltrials\.gov$/iu.test(host) && /^\/(?:study|ct2\/show)\/NCT\d{8}(?:\/|$)/iu.test(path);
    const guideline = /(?:^|\.)nice\.org\.uk$/iu.test(host) && /^\/guidance\/(?:ng|cg|ph|qs|ta)\d+/iu.test(path);
    const systematic = /(?:^|\.)cochranelibrary\.com$/iu.test(host) && /\/cdsr\/doi\/10\.1002\/14651858\.cd\d+/iu.test(path);
    const web = /^(?:news|newsroom|press|blog|blogs|docs|guides|help|support|tutorials)\./iu.test(host) ||
      /\/(?:news-room|news|newsroom|press-releases?|submission-guidelines|author-guidelines|for-authors|fact-sheets?|health-topics|events?|stories|q-and-a|explainer|howto)(?:\/|$)/iu.test(path) ||
      /(?:^|\.)(?:wikipedia\.org|wikihow\.com|stackoverflow\.com|youtube\.com|bilibili\.com|zhihu\.com|mp\.weixin\.qq\.com|medium\.com|readthedocs\.io|developer\.mozilla\.org)$/iu.test(host) ||
      (/(?:^|\.)nature\.com$/iu.test(host) && /^\/articles\/d41586-/iu.test(path)) ||
      /(?:^|\.)github\.com$/iu.test(host) || /^\/(?:news|blog|blogs|docs|press-releases?|tutorials?|help|wiki)(?:\/|$)/iu.test(path);
    return { article, pdf, filename, protocol, trial, guideline, systematic, web, doi };
  }

  // Column-aware extraction can put the editorial sidebar before the article.
  // Locate the article label without changing the body or any reader offsets.
  function pdfTitleColumn(page) {
    const header = page.slice(0, 3200)
      .split(/\b(?:abstract|introduction|references|bibliography|prior studies|previous studies)\b|摘要|引言|参考文献/iu)[0];
    if (/^(?:open access )?edited by\b/iu.test(header)) {
      const start = header.search(/\b(?:TYPE [a-z &-]{2,40}|original research|review|mini[- ]?review|systematic review|case report|perspective|brief research report|opinion|methods|clinical trial) published:? \d{1,2} [a-z]{3,12} \d{4} doi\s*:?\s*10\.3389\//iu);
      if (start > 0) return header.slice(start);
    }
    if (/\bopen access citation:/iu.test(header.slice(0, 180))) {
      const doi = /\b10\.1371\/\s*journal\.\w+\.\d+/iu.exec(header);
      const start = header.search(/\b(?:PRIMER|RESEARCH ARTICLE|STUDY PROTOCOL|METHODS AND RESOURCES|CONSENSUS VIEW|UNSOLVED MYSTERY|ESSAY|RESEARCH RESOURCE|GUIDELINES AND GUIDANCE|META-RESEARCH ARTICLE)\b/u);
      if (doi && start > doi.index) return header.slice(start);
    }
    return header;
  }

  // On first open, the native reader may have only a download name and one
  // paragraph per page. Keep the title area separate from affiliations and
  // quoted work, and prefer an explicit abstract to the page's running header.
  function pdfFrontMatter(rows) {
    const front = [];
    for (const row of rows.slice(0, 2)) {
      if (reference.test(clean(row?.sectionTitle || row?.sectionKind, 150))) break;
      if (!/^(?:figure|table|caption|footnote|supplement|reference)/iu.test(row?.sectionKind || '')) front.push(row);
    }
    const pages = front.map(p => clean(typeof p === 'string' ? p : p?.text || p?.displayText, 4000)
      // Faux-bold PDF text can contain a second copy of each glyph.
      .replace(/(?:(\p{Script=Han})\1){4,}/gu, run => run.replace(/(\p{Script=Han})\1/gu, '$1'))
      .replace(/\b([B-HJ-Z]) ([A-Z]{3,})\b/gu, '$1$2')
      .replace(/\bA BSTRACT\b/gu, 'ABSTRACT')
      .replace(/([a-z]) (fi|fl|ff|ffi|ffl) ([a-z])/gu, '$1$2$3')
      .replace(/\b([a-z]{3,})- (tion|tions|ment|ments|istics|ation|ations|tive|sion|ing|ence|ance|ality|ology|tional|tial|ral|cal|ics)\b/giu, '$1$2'));
    const top = pdfTitleColumn(pages[0] || '').slice(0, 560)
      .replace(/\bR E S E A R C H A R T I C L E\b/iu, 'Research Article')
      .replace(/\bR E V I E W\b/iu, 'Review');
    const type = top.match(/\btype (.{2,40}?) published\b.{0,55}\bdoi\s*:?\s*10\.3389\//iu)?.[1] ||
      top.match(/^(?:plos [\w ]{2,25} )?(methods and resources|consensus view|unsolved mystery|essay|research resource|guidelines and guidance|primer|meta-research article)\b/iu)?.[1] ||
      top.match(/^(perspective|mini[- ]?review|brief research report|opinion|methods|systematic review|clinical trial)\s+published:?\s+\d/iu)?.[1];
    const label = type || top.match(/\b(?:original research|research article|review article|case report|systematic review|study protocol|review(?= \d{2,6} | published))\b/iu)?.[0] || '';
    // A flattened Chinese PDF can concatenate authors, correspondence
    // and institutions with the title. Keep those in the body only.
    const titleArea = /\p{Script=Han}/u.test(top) ? top
      .split(/(?:\s[*,∗]\s|\s\d{1,2}\s*[,，]\s*\d|[，,]\s*(?:[，,]\s*){2}|(?:大学|学院|研究院|研究所)(?=[\p{Script=Han}\s,，])|电子邮箱|通讯作者|关键词|中国.{0,8}学会|[\w.-]+@)/u)[0] : top;
    const heading = titleArea.slice(label && titleArea.includes(label) ? titleArea.indexOf(label) : 0)
      .replace(/^.{1,45} published:? .{5,32} doi\s*:? ?10\.\d{4,9}\/\S+ /iu, '')
      .replace(/\bopen access\b/giu, '')
      .split(/\b(?:University|Department|School of|Institute of|Abstract|Correspondence|Affiliations|Edited by|Received:|Technical Report|arXiv:)\b|摘要/iu)[0]
      .slice(0, 220);
    const marker = /(?:\b(?:abstract|a b s t r a c t)\b|摘要)\s*[:.-]?\s*/iu;
    const text = pages.join(' ').replace(/\b\d+\s+pages\s*[,;]\s*\d+\s+references\b/giu, '').split(pdfEnd)[0];
    const match = marker.exec(text);
    const abstract = match && match.index < 3800
      ? text.slice(match.index + match[0].length, match.index + 3400)
        .split(/\b(?:key ?words?|index terms|introduction|references)\b|关键词|关键字|關鍵詞|引言|参考文献/iu)[0] : '';
    const keywords = pdfKeywords(text);
    const lead = text.slice(0, 3800);
    // Some journal PDFs print a bilingual masthead followed by a citation
    // line. Do not use an author's affiliation or an inline citation as a venue.
    const masthead = pages[0]?.match(/^([^,;\n]{4,112}?),?\s+(?:19|20)\d\d\s*[,;:]\s*(?:vol\.?\s*)?\d{1,4}(?:\s*\(|\s*[:,])/iu)?.[1] || '';
    const journal = /大学|学院|university|department|institute|laboratory|hospital|\bet al\b/iu.test(masthead) ? '' : masthead;
    return { label, heading, abstract, lead, keywords, journal, firstPages: text.slice(0, 6200) };
  }

  function documentSignals(snapshot, navigation) {
    const meta = snapshot.noteMetadata || snapshot.metadata || {};
    const doi = clean(meta.doi || snapshot.localWorkspace?.doi || snapshot.doi, 180)
      .replace(/^https?:\/\/(?:dx\.)?doi\.org\//iu, '');
    const url = urlSignals(snapshot, doi);
    const titles = [meta.title, snapshot.displayTitle, snapshot.articleTitle, snapshot.article?.title, snapshot.title]
      .map(value => clean(value)).filter(Boolean);
    // Keep a filename as a fallback only. Download names may describe the
    // surrounding project, while the PDF itself supplies a real title.
    const pdfTitle = titles.find(t => /\.pdf$/iu.test(t) && !/[\\/]/u.test(t));
    if (pdfTitle && !/[\p{L}]{4} /u.test(url.filename)) url.filename = pdfTitle.replace(/\.pdf$/iu, '').replace(/[-+]/gu, ' ');
    const titleRows = new Set(titles.filter(t => !/\.pdf$/iu.test(t) && !/^(?:file|https?):\/\//iu.test(t) &&
      !(url.pdf && /^(?:article|document|untitled|full ?text|(?:doc-)?[a-f0-9]{8,}|[0-9.]+|[a-z]+\.\d+ \d+\.\.\d+)$/iu.test(t))));
    const rows = list(snapshot.paragraphs);
    const pdf = url.pdf ? pdfFrontMatter(rows) : null;
    const genericTitle = /^paper title \(|^microsoft word -|^[a-z]{3,10}[-.]\d+(?: \d+\.\.\d+)?$|(?:^|[- ])(?:manuscript|untitled|camera[- ]ready|author version|accepted manuscript)(?:[- ]|$)/iu;
    if (pdf?.heading && [...titleRows].every(t => genericTitle.test(t))) {
      // The outline sometimes retains the complete title while the page
      // mixes the first line with editorial credits. Verify the shared prefix.
      const outline = clean(list(snapshot.nodes)[0]?.title, 280);
      const prefix = s => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
      const firstLine = prefix(pdf.heading.replace(/^(?:research article|original research) /iu, ''));
      const words = prefix(outline);
      titleRows.add(words.length >= 18 && firstLine.startsWith(words.slice(0, 18)) ? outline : pdf.heading);
    }
    const type = [meta.articleType, snapshot.articleType, meta.publicationType, meta.section, pdf?.label]
      .map(value => clean(value, 120)).filter(Boolean).join('\n');
    const journal = clean(meta.journal, 160) || pdf?.journal || '';
    const headings = new Set(), summary = [], lead = [];
    const keywords = (Array.isArray(meta.keywords) ? meta.keywords.slice(0, 24) : [meta.keywords])
      .map(term => clean(term, 140)).filter(Boolean);
    if (pdf?.keywords) keywords.push(pdf.keywords);
    let bodyChars = 0, abstractChars = 0, inReferences = false;
    function addHeading(value) {
      const heading = clean(value, 150).replace(/^(?:\d+(?:\.\d+)*\.?|[ivxl]+\.)\s+/iu, '').replace(/:$/u, '');
      if (heading && !reference.test(heading) && headings.size < 64) headings.add(heading);
      return heading;
    }
    function paragraph(item, heading = '', kind = '') {
      const raw = typeof item === 'string' ? item : item?.text || item?.displayText || item?.expectedNormalizedQuote;
      let text = clean(raw, abstractHeading.test(heading) || abstractHeading.test(kind) ? 3400 : 1600);
      if (!text || reference.test(heading) || reference.test(kind) ||
          /^(?:fig(?:ure)?\.?|table)\s*\d|^[图表]\s*\d/iu.test(text) ||
          /^(?:figure|table|caption|footnote|supplement|reference)/iu.test(kind)) return;
      if (reference.test(text)) { inReferences = true; return; }
      if (inReferences || /^(?:\[\d{1,4}\]|\d{1,3}\.\s+[A-Z][a-z]+,)/u.test(text)) return;
      if (keywordHeading.test(heading) || keywordHeading.test(text)) {
        if (keywords.length < 30) keywords.push(text.slice(0, 500));
        return;
      }
      if (url.pdf) {
        // Some PDF engines collapse a whole page into one paragraph.
        const end = text.search(/\b(?:references|bibliography)\s*[:.]?\s*(?:\[?1[.\]]|[A-Z][a-z]+,)|参考文献\s*\[?1/iu);
        if (end >= 0) { text = text.slice(0,end); inReferences = true; }
      }
      if (abstractHeading.test(heading) || abstractHeading.test(kind) || abstractHeading.test(text)) {
        if (abstractChars < 3400) { summary.push(text); abstractChars += text.length; }
      } else if (bodyChars < 4800) { lead.push(text); bodyChars += text.length; }
    }
    paragraph(snapshot.abstract, 'Abstract');
    const anthology = sourceUrl(snapshot.url)?.hostname === 'aclanthology.org';
    // Some publishers serialize the entire tab bar as article paragraphs.
    // Require a cluster of tabs followed by prose. A real References
    // heading still ends the evidence window.
    const visible = rows.slice(0, 80);
    if (!url.pdf && (journal || meta.title || url.article)) {
      const tabs = visible.map(item => clean(typeof item === 'string' ? item : item?.text, 120));
      const start = tabs.findIndex(t => /^(?:摘要|abstract)$/iu.test(t));
      if (start >= 0 && start < 36) {
        let end = start + 1;
        while (end < start + 16 && /^(?:图\/?表|图表下载|访问统计|PDF预览|参考文献|相似文献|引证文献|资源附件|附件|文章评论|全文|figures?|tables?|metrics|references|citations|supplementary material|related articles)$/iu.test(tabs[end])) end++;
        const labels = tabs.slice(start + 1, end);
        if (labels.length >= 3 && labels.some(t => reference.test(t)) && tabs[end]?.length >= 80 &&
            !/^(?:\[\d+\]|\d+[.、])/u.test(tabs[end])) {
          paragraph(visible[end], 'Abstract');
          visible.splice(0, end + 1);
        }
      }
    }
    for (const item of visible) {
      if (reference.test(clean(item?.sectionTitle || item?.sectionKind, 150))) break;
      const heading = addHeading(item?.sectionTitle || item?.displaySectionTitle);
      // ACL Anthology appends the author list and citation under Abstract.
      if (anthology && abstractChars >= 80 && abstractHeading.test(heading)) continue;
      paragraph(item, heading, clean(item?.sectionKind, 50));
    }
    // Native PDF headings and original text may arrive on separate channels.
    const samePdf = navigation && snapshot.documentHash && navigation.documentHash === snapshot.documentHash &&
      (!snapshot.documentId || snapshot.documentId === navigation.documentId) &&
      (!snapshot.documentGeneration || snapshot.documentGeneration === navigation.documentGeneration);
    let remaining = 96;
    function visit(nodes, withText = false, depth = 0) {
      if (depth > 10) return;
      for (const node of list(nodes)) {
        if (--remaining < 0) break;
        const heading = addHeading(typeof node === 'string' ? node : node?.title || node?.heading || node?.label);
        if (reference.test(heading) || reference.test(node?.sectionKind || '')) continue;
        if (withText && (!rows.length || abstractHeading.test(heading))) {
          for (const target of list(node?.paragraphTargets).slice(0, 8)) paragraph(target, heading);
        }
        visit(node?.children, withText, depth + 1);
      }
    }
    if (samePdf) {
      visit(navigation.sections, true);
      visit(navigation.outlineSections);
    }
    visit(snapshot.nodes);
    visit(snapshot.sections);
    const title = [...titleRows].join('\n');
    const extracted = summary.join(' ');
    // A page assigned to the Abstract section may still include the title,
    // affiliations and footnotes. Prefer the bounded span inside the page.
    const publisherAbstract = clean(meta.abstract, 3000);
    const citationOnly = /\{\{[^}]+\}\}|^(?:endnote|bibtex|replication package|author information|download citation|引用本文)/iu.test(extracted);
    const abstract = (pdf?.abstract?.length >= 80 ? pdf.abstract :
      ((citationOnly || /^(?:摘要|abstract|summary):?$/iu.test(extracted)) && publisherAbstract) ||
      extracted || pdf?.abstract || publisherAbstract).slice(0, 3400);
    const body = (pdf?.lead || lead.join(' ')).slice(0, 4800);
    const sections = [...headings].join('\n');
    const chinesePaper = /(?:中文摘要|摘要[:：]|摘要\s)/u.test(body) &&
      /(?:关键词|中图分类号|基金项目|收稿日期|引用本文)/u.test(body);
    const structured = [Boolean(abstract), methodsHeading.test(sections), resultsHeading.test(sections)].filter(Boolean).length >= 2;
    const scholarly = url.article || chinesePaper || /^10\.\d{4,9}\//u.test(url.doi) || Boolean(journal) ||
      /\b(?:journal article|research article|clinical trial|case reports?|systematic review|meta-analysis|practice guideline)\b/iu.test(type) ||
      structured;
    return { url, title, type, journal, abstract, body, headings: sections, scholarly,
      keywords: [...new Set(keywords)].join('\n').slice(0, 1600), conference: clean(meta.conference, 250),
      pdfLabel: pdf?.label || '', firstPages: pdf?.firstPages || '', web: snapshot.readingContentType === 'web' };
  }

  // Specific terms that identify a field. A body-only match needs an independent
  // supporting cue. A broad word such as "model", "patient" or "data" never votes alone.
  const domains = [
    ['biomedical',
      /\b(?:autoimmunity|mouse models?|laboratory mice|genetically (?:modified|diverse) mice|myeloid cells?|glioblastoma|glioma|mitochondrial|mitochondria|autophagy|apoptosis|endoderm|cell death|cellular senescence|phospholipids?|nuclear membrane|methylation|protein condensates?|condensate formation|ferroptosis|tumou?r cells?|metastasis|carcinogenesis|antitumou?r immunity|t[- ]cells?|cytokines?|knockout|knockdown|xenografts?|tumou?r microenvironment|cell signall?ing|signall?ing pathway|organoids?|protein expression|immune cells?|macrophages?|western blot|flow cytometry)\b|基因敲除|肿瘤微环境|信号通路|类器官|免疫细胞|巨噬细胞|流式细胞术|胶质瘤|凋亡|自噬|细胞衰老|线粒体|铁死亡|肿瘤细胞|蛋白表达|细胞因子/iu,
      /\b(?:expression|proteins?|receptors?|signall?ing|phosphorylation|lysosomes?|mice|murine|in vitro|in vivo|cells?|immunofluorescence)\b|小鼠|细胞|体内|体外|免疫荧光/iu
    ],
    ['neuroscience',
      /\b(?:neuropatholog(?:y|ical|ic)|neurofibrillary|dendritic spines?|neural plasticity|synaptic transmission|brain networks?|neurovascular|neuromodulation|antidepressant|neuroplasticity|central nervous system|astrocytes?|glial cells?|cortical networks?|functional connectivity|neurotoxicity|spinal cord injury|cerebral cortex|neuroimaging|brain regions?|neural circuits?|neural activity|synaptic plasticity|dopaminergic|serotonergic|brain stimulation|electroencephalography|neural dynamics|neurons?|neuronal|synap(?:se|ses|tic)|microglia[l]?|hippocamp(?:us|al)|cortical circuits?|neuroscience|neurodegeneration|axonal|fmri|eeg)\b|神经元|突触|小胶质细胞|海马体|脑区|神经环路|神经退行|神经科学|脑网络|脑电|脑成像|脑脊液|脑皮层|脑活动|神经递质|星形胶质细胞/iu,
      /\b(?:synaptic|neuronal|cortical|spinal|hippocampus|dendrites?|eeg|brain|spikes?|cortex|glia|neurons?|behavio[u]?r|calcium imaging)\b|大脑|皮层|放电|行为学/iu
    ],
    ['biology',
      /\b(?:heritability|proteogenomics|epigenomics|single[- ]cell (?:characteri[sz]ation|atlas)|gene[- ]regulatory networks?|metagenomics|molecular evolution|isoforms?|dna replication|chromatin|polyadenylation|gene expression atlas|genomes?|genomics?|phylogen(?:y|etic)|genetic diversity|gene regulation|transcriptom(?:e|ics?)|speciation|(?:single[- ]cell )?(?:rna|dna)[- ]seq(?:uencing)?|proteomics|metabolomics)\b|基因组|转录组|蛋白质组|代谢组|系统发育|遗传多样性|物种形成|基因调控|单细胞图谱|染色质|分子进化/iu,
      /\b(?:transcripts?|expression|genetic|dna|rna|genes?|species|sequenc(?:e|ing)|evolution|mutations?)\b|基因|物种|测序|进化/iu
    ],
    ['public_health',
      /\b(?:health disparities|health patterns|health inequities|social determinants of health|population[- ]based|burden of (?:disease|heat|mortality)|health inequalities|population survey|national survey|health behavio[u]?rs?|sleep quality|community health|environmental exposure|mortality attributable|mental health and well[- ]?being|nutrition|epidemiology|population-based|disease burden|public health|population health|health disparities|air pollution exposure)\b|流行病学|人群暴露|公共卫生|健康不平等|卫生服务|健康行为|疾病负担|人群调查|人群队列|居民健康/iu,
      /\b(?:survey|questionnaire|health|students|participants|dietary|prevalence|incidence|exposure|mortality|population|confounding)\b|患病率|发病率|暴露|死亡率|混杂/iu
    ],
    ['computer_science',
      /对话系统|回复生成|语音合成|跨语言|跨语种|情感分析|文本分类器|序列标注|观点抽取|语义匹配|推荐算法|协同过滤|跨模态|语音翻译|表示学习|语音识别|情感识别|文本生成|关系抽取|实体识别|实体对齐|问答系统|文本聚类|机器阅读理解|实体链接|指代消解|事件抽取|文本摘要|信息抽取|目标跟踪|文本匹配|多模态|双编码器|神经机器翻译|图神经网络|知识图谱|\b(?:generative adversarial (?:nets|networks?)|data classification|language modell?ing|machine comprehension|collaborative filtering|search algorithms?|knowledge graphs?|sequence labell?ing|graph reasoning|word segmentation|contrastive learning|chain of thought|multimodal clustering|machine[- ]generated text|diffusion framework|text generation|multimodal fusion|image restoration|large language models?|llms?|generative artificial intelligence|feature extraction|pre[- ]training|neural architectures?|neural machine translation|natural language processing|supervised learning|text classification|self[- ]supervised|multimodal learning|data augmentation|vision[- ]language models?|diffusion models?|object detection|image recognition|deep learning|machine learning|language models?|chain[- ]of[- ]thought|neural networks?|vision transformers?|transformer (?:models?|architecture)|self-attention|computer vision|reinforcement learning|image segmentation|graph algorithms?)\b|机器学习|深度学习|神经网络|大语言模型|图像分割|自注意力|文本分类|自然语言处理|机器翻译|语言模型|自监督|目标检测|模式识别|多标签分类|预训练模型|多模态学习/iu,
      /\b(?:transformers?|predictive|network|learning|deep|accuracy|datasets?|benchmarks?|ablation|training|inference|model family|parameters|capabilities|reasoning|encoder|tokens?|model architecture)\b|训练集|测试集|消融|基准|准确率/iu
    ],
    ['software',
      /\b(?:cloud infrastructure|cloud computing|software visuali[sz]ation|software systems?|repository search|data engineering|software development|software maintenance|source code|open[- ]source (?:software|projects?|packages?|libraries)|software packages?|software librar(?:y|ies)|code generation|static analysis|code review techniques|software defects?|bug reports?|software repositories|software engineering|distributed systems?|operating systems?|database systems?|compilers?|software testing|microservices?)\b|软件工程|管理信息系统|信息系统设计|检索引擎|软件系统|索引结构|数据库系统|分布式系统|操作系统|编译器|微服务|软件测试|源码分析|开源软件|软件架构|缺陷检测|程序分析|静态分析|漏洞检测|并发控制|内存管理|云计算|虚拟化技术|软件开发|测试用例/iu,
      /\b(?:developers?|package|python|programming|library|users?|latency|throughput|runtime|deployment|repositories|code)\b|吞吐量|时延|代码|运行时/iu
    ],
    ['mathematics',
      /\b(?:banach spaces?|hilbert spaces?|navier[- ]stokes equations?|weak solutions?|manifolds?|algebraic varieties|lie groups?|combinatorics|diophantine|topological spaces?|differential geometry|algebraic topology|number theory|conjecture|theorems?|riemannian|homotopy|algebraic geometry|partial differential equations?)\b|图论|图的.{0,15}指标|群论|数论|定理|猜想|代数几何|微分方程|同伦|数学分析|拓扑空间|微分几何|泛函分析|函数空间|方程的解|组合数学/iu,
      /\b(?:existence|regularity|bounded|convergence|prove|proof|lemma|corollary|proposition|bounds?)\b|证明|引理|推论|命题/iu
    ],
    ['statistics',
      /\b(?:weighted distributions?|probability distributions?|applied statistics|distributional theory|likelihood estimator|estimator properties|regression analysis|standard errors?|error models?|coefficient of determination|r[- ]squared|covariance matrix|maximum likelihood|covariance estimation|causal inference|factor models?|mahalanobis distance|estimation and inference|confidence regions?|efficient estimation|statistical learning|bootstrap inference|regression models?|bayesian estimation|asymptotics|bayesian inference|asymptotic normality|statistical inference|confidence sets|causal estimators?|nonparametric estimation)\b|多重共[线線]性|方差分析|回归诊断|贝叶斯推断|渐近正态|统计推断|非参数估计|统计学习|统计估计|因果推断|协方差矩阵|最大似然|贝叶斯估计|参数估计/iu,
      /\b(?:distributions?|estimators?|samples?|hypothesis testing|standard errors?|estimator|variance|posterior|simulations?|bias)\b|估计量|方差|后验|模拟/iu
    ],
    ['astronomy',
      /\b(?:astrophysical|blazars?|redshifts?|galaxy clusters?|cosmological|galactic|interstellar|planetary systems?|pulsars?|milky way|stellar|star formation|gravitational waves?|dark matter|cosmic microwave|solar wind|quasars?|gamma[- ]ray bursts?|star clusters?|astronomical|exoplanets?|planetary|venus|mars|galax(?:y|ies)|jwst|supernovae?|cosmolog(?:y|ical)|astronomy|astrophysics|black holes?)\b|系外行星|星系|天文|宇宙学|黑洞|银河系|恒星|暗物质|脉冲星|星团|引力波|行星系统|类星体/iu,
      /\b(?:mass|galaxy|observations?|stars?|radio|orbital|redshift|telescope|stellar|transit|spectra)\b|红移|望远镜|光谱/iu
    ],
    ['physics',
      /\b(?:qubits?|quantum error|semiclassical|interacting electrons?|many-body theory|magnetic susceptibility|electron gas|fermi surface|superconductors?|superconducting|antiferromagnets?|ferromagnetism|neutrino[- ]mass|neutrinos?|josephson|spin[- ]1\/2|fermions?|bosons?|spin chains?|magnetic fields?|entanglement|hamiltonian|polariton|relativistic|quarks?|photogalvanic|electrodynamics|plasmas?(?! (?:levels?|glucose|concentrations?|fibrinogen|samples?|proteins?|membrane|serum|biomarkers?|cells?|lipids?|exchange|cholesterol|insulin))|bose[- ]einstein|quantum|photons?|superconductivity|optical resonators?|particle physics|condensed matter)\b|太赫[兹茲玆]|光学|光學|电子束|磁共振谱|量子|光子|超导|粒子物理|超导体|凝聚态|费米子|自旋|哈密顿|量子纠缠|电动力学|等离子体/iu,
      /\b(?:momentum|symmetry|lattice|magnetic|optical|energy|field|phase|spin|laser|particles?)\b|能量|自旋|相位|激光/iu
    ],
    ['chemistry',
      /\b(?:electrocatalysts?|catalysts?|catalysis|photocataly(?:sis|tic)|catalytic|supramolecular|olefin|metathesis|adsorption|oxidation reaction|chemical bonds?|chemical reaction|mechanochemical|calcination|metal[- ]organic frameworks?|molecular synthesis|polymeri[sz]ation|electrochemical|organometallic|organic synthesis|catalysis|catalysts?|cycloaddition|reaction kinetics|chemical synthesis|electrocatalysis)\b|有机合成|催化剂|催化反应|制备及表征|电化学|合成与表征|色谱法|化学成分|液相色谱|色谱质谱|化学合成|反应动力学|光催化|化学键|化学反应|有机化学|聚合反应|金属有机框架|分子合成/iu,
      /\b(?:synthesis|catalyst|molecule|chemical|adsorbent|solvent|reaction|yield|selectivity|molecules?|ligands?)\b|反应|产率|选择性|分子/iu
    ],
    ['materials',
      /\b(?:wear properties|materials? design|topological materials?|semiconductors?|two-dimensional materials?|nanostructures?|metallic glasses|crystalline|thin films?|nanomaterials?|ceramics?|graphene|grain boundaries|dielectric materials?|electronic structure|microstructure|alloys?|perovskites?|nanocomposites?|metamaterials?|crystal structure|materials science)\b|微观结构|合金|钙钛矿|复合材料|材料科学|纳米材料|半导体|薄膜材料|表面涂层|耐磨性|力学性能|微观组织|晶体结构|二维材料|石墨烯|材料性能|金属玻璃/iu,
      /\b(?:nanoparticles|surface|structural|phase|material|properties|diffraction|mechanical properties|lattice|strength|synthesis)\b|衍射|晶格|强度|力学性能/iu
    ],
    ['earth',
      /\b(?:droughts?|climate projections?|monsoons?|groundwater recharge|urban heat islands?|climate|cloud fraction|atmosphere[- ]land|emission rates?|atmospheric emissions?|aerosols?|meteorological|air quality|atmospheric chemistry|carbon cycle|geological|glaciers?|sea level|oceanic|global warming|geoscience|groundwater|hydrological|climate change|ocean circulation|earthquakes?|paleoclimate|atmospheric circulation|hydrology|geophysics)\b|气候变化|海洋环流|地震|古气候|水文学|土壤水分|土壤水文|地球物理|地理学|极端降雨|气象预报|降雨|气温变化|时空分异|空间分异|时空格局|地表温度|土地利用|空间格局|空间演化|城镇化|城市空间|地貌|遥感影像|径流|流域|大气|气候|海洋|气溶胶|地质|降水|气象|水文|冰川|地下水/iu,
      /\b(?:emissions?|weather|radiative|wind|hydrology|ocean|clouds?|atmosphere|temperature|precipitation|seismic|observations?|global)\b|温度|降水|地震波|观测/iu
    ],
    ['ecology',
      /\b(?:phenolog(?:y|ical)|biogeography|habitat loss|food webs?|rainforests?|biodiversity loss|ecological resilience|extinctions?|habitat|species diversity|community ecology|agroecosystems?|ecological networks?|ecological niche|pollinators?|wildlife|species distributions?|ecosystem services?|forest ecology|biodiversity|ecosystems?|species richness|ecological communities|crop yield|habitat loss)\b|生物多样性|生态系统|物种丰富度|作物产量|生境丧失|种群动态|生态学|物种多样性|植物群落|生物群落|栖息地|生态保护|湿地|土壤有机碳|植被动态|森林生态|植被变化|生态环境|生态安全|生态服务|生态修复|植被覆盖|生态风险/iu,
      /\b(?:conservation|populations?|extinction|biodiversity|species|plots?|habitat|field survey|sampling sites?)\b|物种|样地|栖息地|采样点/iu
    ],
    ['engineering',
      /\b(?:turbulent flows?|fluid mechanics|computational fluid dynamics|turbulent boundary layers?|aerodynamic|aircraft|robotics|structural health monitoring|structural dynamics|turbulence|thermal performance|heat transfer|hydraulic|load bearing|concrete structures?|vehicle dynamics|structural analysis|mechanical systems?|wind tunnel|finite element|structural engineering|mechanical design|fatigue life|fluid dynamics|vibration control)\b|有限元|船舶|管道|隧道|起重|吊装|工装|建筑工程|钢结构|机械设计|结构工程|疲劳寿命|流体力学|空气动力|结构力学|流体机械|机械系统|混凝土结构|结构设计|建筑结构|隧道工程|桥梁|岩土工程|数值模拟与实验|故障诊断|机器人|传热/iu,
      /\b(?:experimental|loads?|force|model|heat|building|load|stress|flow|simulation|performance)\b|载荷|应力|流动|仿真/iu
    ],
    ['electrical',
      /\b(?:phase measurement|phased[- ]arrays?|oscillators?|power amplifiers?|analog[- ]to[- ]digital|waveguides?|power converters?|dc[- ]dc converter|magnetic tunnel junctions?|neuromorphic hardware|in-memory computing|mram|transistors?|memristors?|wireless networks?|millimeter[- ]wave|digital circuits?|modulation schemes?|electronic circuits?|microelectronics|signal detection|5g networks?|6g networks?|radio frequency|digital signal|integrated circuits?|wireless communication|signal processing|antenna arrays?|power electronics|mimo|cmos)\b|集成电路|无线通信|信号处理|天线阵列|电力电子|晶体管|忆阻器|微电子|天线|无线网络|电路设计|电磁场|调制解调/iu,
      /\b(?:transmission|device|power|voltage|current|noise|bandwidth|signal|channel|frequency|gain)\b|带宽|信号|信道|频率/iu
    ],
    ['energy',
      /\b(?:wind turbines?|wind farms?|offshore wind|solar power|power generation|electricity demand|hydrogen (?:storage|supply|energy)|electroly[sz]ers?|battery thermal|battery energy storage|bess|hydrogen production|green hydrogen|energy transition|energy systems?|wind power|energy efficiency|battery storage|fuel cells?|lithium batteries|electricity markets?|decarboni[sz]ation|renewable energy|lithium-ion batter(?:y|ies)|photovoltaic|solar cells?|energy storage|power grids?)\b|可再生能源|锂离子电池|光伏|太阳能电池|储能|氢能|能源系统|能量存储|太阳能|风力发电|电网|燃料电池/iu,
      /\b(?:consumption|solar|emissions|demand|generation|efficiency|capacity|cycling|power|electricity)\b|效率|容量|循环|功率/iu
    ],
    ['psychology',
      /\b(?:motor memory|egocentric bias|cognitive biases|attributional complexity|intrinsic motivation|social anxiety|personality traits?|behavioral intention|behavioural intention|self[- ]determination|cognitive performance|emotional responses?|self[- ]efficacy|cognitive bias|attention bias|goal content|selective attention|perceptual learning|working memory|cognitive control|emotion regulation|social cognition|psychological|decision making)\b|眼动(?:记录|轨迹|追踪|实验)|认知负荷|工作记忆|认知控制|情绪调节|社会认知|心理学|情绪反应|认知能力|心理健康|心理韧性|心理弹性|自尊|主观幸福感|学习动机|中介效应|中介作用|教养方式|抑郁情绪|抑郁心理|心理压力|情绪体验|认知偏差|自我效能|社会心理/iu,
      /\b(?:motivation|behavio[u]?r|perceived|feelings|experiments?|participants|stimuli|reaction time|questionnaire|behavioral)\b|被试|刺激|反应时|问卷/iu
    ],
    ['economics',
      /\b(?:government spending|monetary policy|fiscal policy|aggregate demand|treasury debt|economic sanctions|labou?r mobility|economic development|econometric|macroeconomic|microeconomic|economic policy|economic effects?|wage inequality|economic impact|merger analysis|mergers?|price elasticity|financial markets?|market power|unemployment|economic mobility|tax incentives?|household income|labor demand|difference[- ]in[- ]differences|instrumental variables?|monetary policy|labor market|firm productivity|economic growth|asset pricing)\b|金融普惠|普惠金融|经济地理|城乡收入|居民消费|数字经济|金融发展|经济韧性|区域经济|全要素生产率|高质量发展|对外贸易|产业升级|双重差分|工具变量法|货币政策|劳动力市场|企业生产率|经济增长|资产定价|产业结构|劳动力|经济发展|经济政策|实证经济|货币供给|金融市场|收入不平等/iu,
      /\b(?:market|earnings|trade|economic|consumers?|price|policy|panel data|regression|wages|firms?)\b|政策|面板数据|回归|工资|企业/iu
    ],
    ['sociology',
      /\b(?:intergenerational|social mobility|social capital|urban governance|social class|segregation|social exclusion|social movements?|social networks?|rural communities|social relations|stratification|ethnograph(?:y|ic)|social stratification|participant observation|social inequality|sociological)\b|性别差异|社会性别|年龄歧视|人口迁移|人口流动|社会融合|绅士化|社会参与|社会支持|代际关系|民族志|社会分层|参与式观察|社会不平等|社会学|社会资本|代际传递|社会网络|社会关系|城乡发展|社会流动|阶层|社区治理/iu,
      /\b(?:communities|society|social|families|inequality|interviews?|participants|fieldwork|households?)\b|访谈|田野|家庭/iu
    ],
    ['politics',
      /\b(?:voting|vote|voters?|electoral|(?:youth|voter) turnout|ballots?|campaign finance|politici[sz]ation|political|politics|protests?|activists?|party systems?|public opinion|elections?|partisanship|public administration|democrac(?:y|ies)|government policy|state violence|policy support|carbon pricing|political institutions|conservatism|electoral systems?|public policy|political participation|voter turnout|international relations)\b|乡村治理|基层治理|政府治理|行政管理|公共管理|国家治理|选举制度|公共政策|政治参与|投票率|国际关系|政治|政党|民主治理|国际政治|政治制度|选民|公众舆论/iu,
      /\b(?:state|governments?|support|citizens?|opinion|elections?|voters?|government|institutions?|governance)\b|选举|选民|政府|治理/iu
    ],
    ['education',
      /\b(?:educational research|classrooms?|schoolchildren|(?:elementary|secondary|school) students?|student achievement|reading (?:comprehension|gains?|skills?)|teaching practices?|(?:project|problem)[- ]based (?:medical )?learning|educational interventions?|peer-led (?:instruction|teaching|learning)|student engagement|cooperative learning|academic performance|educational outcomes?|curriculum design|learning gains?|university students|college students|academic engagement|learning analytics|elementary education|student success|school achievement|curricul(?:um|a)|educational technology|pedagogy|teacher training|higher education|students? learning|undergraduate education|classroom learning|learning environments?|learning outcomes?|classroom instruction|academic achievement|teaching strategies|educational intervention)\b|学习成效|课堂教学|学业成绩|教学策略|教学法|教学效果|教学应用|教育技术|教育干预|教育改革|教学模式|教学方法|课程建设|教学实践|教学改革|课程思政|教育教学|教学质量|学习分析|高等教育|课堂|教学设计|学校教育|课程改革|教师培训|学生成绩/iu,
      /\b(?:teaching|education|instruction|learners?|educational|schools?|students?|teachers?|lessons?|curriculum)\b|学校|学生|教师|课程/iu
    ],
    ['management',
      /\b(?:organizational culture|business strategy|team performance|entrepreneurship|corporate social responsibility|directorate|corporate|esg ratings?|workplace|leadership styles?|human resource management|innovation management|supply chains?|management practices?|team collaboration|organizational behavio[u]?r|corporate governance|strategic management|supply chain management)\b|员工|组织承诺|组织认同|组织支持|组织氛围|组织创新|工作绩效|工作满意度|领导风格|人力资本管理|企业经济管理|电子商务企业|组织行为|战略管理|供应链管理|公司治理|组织绩效|创新管理|人力资源|企业管理|组织管理|团队绩效/iu,
      /\b(?:teams?|leadership|organizations?|management|performance|firm|companies|employees?|managers?)\b|企业|员工|管理者/iu
    ],
    ['law',
      /\b(?:regulatory frameworks?|legal (?:research|theory|framework|analysis|reasoning)|court decisions?|human rights law|legislation|law reform|international law|law and technology|ai regulation|case law|constitutional law|supreme court|judicial review|statutory interpretation|legal doctrine)\b|判例法|法律责任|法律适用|法律规制|法律保护|司法实践|刑事|刑法|诉讼|民法典|侵权责任|著作权|立法完善|合法性审查|宪法学|最高法院|司法审查|法律解释|法规|立法|法治|司法制度|民法|行政法|法律制度|法学/iu,
      /\b(?:regulatory|law|rights|jurisdiction|legislation|statute|court|judgment|precedent|legal)\b|法条|判决|先例|法律/iu
    ],
    ['history',
      /\b(?:early modern|(?:1[0-9]|20)(?:th|st)[- ]century|archaeometr(?:y|ic)|roman empire|paleolithic|radiocarbon|prehistoric|medieval|ancient history|palaeolithic|historical archives?|bronze age|ancient dna|neolithic|dynasty|historiography|archaeolog(?:y|ical)|archival sources?|historical records?|radiocarbon dating)\b|考古|档案史料|历史文献|放射性碳测年|史料|历史学|遗址|史前|古代史|新石器|历史研究/iu,
      /\b(?:century|sources|historical|archaeology|history|archives?|excavation|chronology|artifacts?)\b|档案|发掘|年代|文物/iu
    ],
    ['literature',
      /\b(?:ecocriticism|literary|puppetry|drama|protagonists?|novelists?|fictional characters?|contemporary fiction|poetry|narrator|fictional narratives?|novels? by|[a-z]+[’\x27]s novel|literary criticism|narratology|close reading|poetics|novels of)\b|古诗文|古典文学|文学创作|散文|古诗词|文学翻译|文学批评|叙事学|文本细读|诗学|小说研究|文学研究|文学作品|小说|诗歌|文本叙事|叙事策略|戏剧文学/iu,
      /\b(?:narratives?|authors?|fiction|literature|poetic|prose|narrative|poetry|poems?|novels?|texts?)\b|叙事|诗歌|小说|文本/iu
    ],
    ['philosophy',
      /\b(?:philosophy|philosophers?|philosophical|virtue ethics|moral philosophy|moral responsibility|free will|normative ethics|utilitarianism|epistemology|metaphysics|philosophy of|moral realism|phenomenology)\b|认识论|形而上学|哲学|道德实在论|现象学|哲学家|道德哲学|伦理学|形而上|存在论|本体论/iu,
      /\b(?:moral|arguments?|normative|metaphysical|argument|concept|ethics|reasoning)\b|论证|概念|伦理/iu
    ],
    ['humanities',
      /\b(?:popular music|song lyrics|religious communication|visual narratives?|postcolonial|colonialism|digital humanities|cultural heritage|museum studies|iconography|cultural identity|cultural memory|visual arts?|popular culture|cultural studies|aesthetics|architectural history|spatial alienation|art history|visual culture|cultural criticism|aesthetic theory)\b|艺术鉴赏|艺术审美|艺术风格|民族文化|艺术史|视觉文化|文化批评|美学理论|文化研究|文化遗产|跨文化|视觉艺术|数字人文|美学/iu,
      /\b(?:humanities|society|history|historical|space|identity|art|images?|cultural|aesthetics)\b|艺术|图像|文化|美学/iu
    ],
    ['linguistics',
      /篇章功能|语用学|语义演化|翻译理论|译文分析|双重否定|汉语句法|语法结构|汉英小句|语义角色|句法结构|汉语方言|\b(?:lexicali[sz]ation|language anxiety|second language|language acquisition|lexical semantics|nouns?|demonstratives?|morphemes?|decipherment|undeciphered|writing systems?|ancient scripts?|transcreation|translation studies|linguistic variation|linguistic analysis|language acquisition|phonetics|linguistics|morphosyntax|discourse markers?|syntax|grammatical|linguistic diversity|phonological|semantic change|corpus linguistics|phonology|discourse analysis|syntactic variation|bilingual acquisition)\b|语料库语言学|音系学|话语分析|句法变异|双语习得|语料库|语言学|计量语言|语音学|句法|语义演变|词汇|汉语|方言|人名用字/iu,
      /\b(?:words?|dialects?|speech|characters?|speakers?|language|linguistic|corpus|utterances?)\b|说话人|语言|语料|话语/iu
    ],
    ['design',
      /\b(?:interaction design|computer[- ]human interaction|human[- ]machine interaction|co-design|user satisfaction|user control|interface design|user experiences?|human[- ]ai interaction|human[- ]cent(?:er|re)ed|user research|game design|newsgames?|user interfaces?|user study|design thinking|usability|human[- ]computer interaction|user experience design|usability testing|participatory design|interaction design)\b|人机交互|用户体验设计|可用性测试|参与式设计|交互设计|用户体验|交互界面|用户研究|可用性评估|人机协作|设计思维/iu,
      /\b(?:interaction|participants|human|tasks?|design|users?|prototypes?|interfaces?|evaluation)\b|用户|原型|界面|评估/iu
    ]
  ];

  // Match the publication's own venue, never a journal name in the bibliography.
  // Multidisciplinary journals are deliberately absent.
  const venues = {
    biomedical: /^(?:cell|the embo journal|nature cell biology|journal of cell biology|molecular cell|cancer research|nature medicine|cancer cell|nature immunology|blood|journal of immunology)$/iu,
    biology: /\b(?:genetics|genomics|molecular biology|plant biology|cell biology and genetics|genome research|evolutionary biology|plant science|microbiology|bioinformatics|heredity)\b|遗传学|基因组学/iu,
    neuroscience: /\b(?:neuroscience|neurobiology|neuroimaging|neuron|brain research|neurosciences|brain and cognition|brain connectivity|neurophysiology|neurology)\b|神经科学|神经解剖学/iu,
    public_health: /\b(?:epidemiology|public health|population health)\b|公共卫生|流行病学/iu,
    physics: /\b(?:physical review|particle physics|physics letters|nature physics|applied physics|optics letters|optics express|photonics|optical society|communication[s]? physics)\b|物理学报|中国激光|光学学报|光子学报/iu,
    astronomy: /\b(?:astronomy|astrophysi(?:cs|cal)|astronomical)\b|天文学/iu,
    mathematics: /\b(?:mathematics|mathematical society|mathematica|mathematical analysis|mathematical sciences|number theory|journal of algebra)\b|数学学报|数学进展|数学研究|应用数学/iu,
    statistics: /\b(?:statistics|statistical association|biometrika|biostatistics)\b|统计学/iu,
    chemistry: /\b(?:chemistry|chemical society|chemical science|chemie|chemical communications|chemical research|chemical reviews|chemical letters|catalysis)\b|化学学报|化学通报|色谱|药物分析|中草药|有机化学|化学研究/iu,
    materials: /\b(?:materials science|computational materials|advanced materials|nature materials|acta materialia|materials research|materials letters|polymer science|metallurgy|ceramics international)\b|材料科学/iu,
    earth: /\b(?:geoscience|atmospheric chemistry|oceanography|geophysics|geophysical|hydrology|climate change|earth science|geomorphology|geology|remote sensing|geography|earth and planetary|climatology|atmospheric sciences)\b|地球科学|大气科学|地理学|地理研究|地质学|测绘学/iu,
    ecology: /\b(?:ecology|ecological|conservation biology|environmental biology|biodiversity)\b|生态学|林业科学|生物多样性|环境科学学报/iu,
    engineering: /^(?:communications engineering|nature engineering)|\b(?:mechanical|civil|aerospace|structural) engineering|fluid mechanics|mechanical systems\b|工程力学/iu,
    electrical: /\b(?:electronics|electrical engineering|electron devices|solid-state circuits|signal processing|circuits and systems)\b|电子学报/iu,
    energy: /\b(?:nature energy|renewable energy|energy systems|applied energy|energy storage|sustainable energy|solar energy|wind energy|energy policy|energy reports)\b|能源工程/iu,
    computer_science: /\b(?:machine intelligence|artificial intelligence|machine learning|computer vision|pattern analysis|neural information processing|artificial intelligence research|computer science|natural language processing|neural computation|neural networks)\b|计算机学报|计算机研究与发展|中文信息学报|模式识别与人工智能|计算机应用/iu,
    software: /\b(?:software engineering|open source software|software systems|systems and software)\b|软件学报|软件工程学报/iu,
    economics: /\b(?:economic review|economics|econometrica|economic studies|economic journal|economic association|econometrics)\b|经济研究|经济学报|金融研究/iu,
    education: /\b(?:education|educational research|educational psychology|learning sciences|teaching and learning)\b|教育学/iu,
    management: /\b(?:management journal|management science|business research|business ethics|accounting review|organizational behavior)\b|管理学/iu,
    psychology: /\b(?:psychological science|social psychology|experimental psychology|cognitive psychology)\b|心理学报/iu,
    sociology: /\b(?:sociology|sociological|anthropology|anthropologist)\b|社会学研究/iu,
    politics: /\b(?:political science|political studies|politics|international relations)\b|政治学/iu,
    law: /\b(?:law review|law journal|legal studies|comparative law|journal of law)\b|^law\b|法学/iu,
    philosophy: /\b(?:philosophy|philosophers|philosophical (?:review|studies|quarterly))\b|哲学研究/iu,
    literature: /\b(?:literary studies|literary criticism|comparative literature|modern fiction|english literature)\b|文学评论/iu,
    history: /\b(?:historical review|history|archaeology)\b|历史研究/iu,
    humanities: /\b(?:open library of humanities|digital humanities|cultural studies|media studies|arts and humanities)\b|国学研究|文化研究|艺术学研究/iu,
    linguistics: /\b(?:general linguistics|linguistics|language sciences|phonetics)\b|^language$|语言学/iu,
    design: /\b(?:human[- ]computer interaction|computer[- ]human interaction|design studies|interaction design)\b|设计学/iu
  };

  // Only use a first-page preprint stamp with an identifier and a subject
  // code. Plain mentions of arXiv in the bibliography are not subject tags.
  // Use publisher-specific journal codes only for the article's own DOI.
  // Ignore citations, related papers and arbitrary path/query matches.
  const journalCodes = {
    '10.3389': {
      fpsyg:'psychology', feduc:'education', fsoc:'sociology', fpos:'politics',
      fpubh:'public_health', fneur:'neuroscience', fnins:'neuroscience', fnagi:'neuroscience',
      fnhum:'neuroscience', fncel:'neuroscience', fnsyn:'neuroscience', fnbeh:'neuroscience',
      fimmu:'biomedical', fonc:'biomedical', fcell:'biomedical', fphar:'biomedical',
      fpls:'biology', fgene:'biology', fmicb:'biology', fevo:'ecology', fenvs:'ecology',
      feart:'earth', fclim:'earth', fchem:'chemistry', fmats:'materials', fenrg:'energy',
      fphy:'physics', fspas:'astronomy', fdata:'computer_science', frobt:'engineering'
    },
    '10.12677': {
      ap:'psychology', ae:'education', ve:'education', aam:'mathematics', pm:'mathematics',
      ojls:'law', ml:'linguistics', cnc:'humanities', ag:'earth'
    }
  };
  function journalField(source) {
    const header = source.url.pdf ? source.firstPages.slice(0, 520)
      .split(/\b(?:abstract|introduction|cited by|references?|related articles)\b|引言|参考文献|摘要/iu)[0] : '';
    const doi = source.url.doi || header.match(/\b(?:doi\s*:\s*|doi\s+|doi\.org\/)(10\.\d{4,9}\/\S+)/iu)?.[1] || '';
    const code = doi.toLowerCase().match(/^(10\.\d+)\/([a-z]{2,8})\.\d/u);
    return code && journalCodes[code[1]]?.[code[2]];
  }

  function preprintField(source) {
    if (!source.url.pdf) return '';
    const tag = source.firstPages.match(/\barXiv:\s*\d{4}\.\d{4,5}\s*(?:v\d+\s*)?\[([a-z.-]{2,20})\]/iu)?.[1]?.toLowerCase();
    if (!tag) return '';
    if (/^astro-ph\b/u.test(tag)) return 'astronomy';
    if (/^(?:quant-ph|cond-mat|hep-|physics\.|gr-qc|nucl-)/u.test(tag)) return 'physics';
    if (/^(?:stat|math|econ)\./u.test(tag)) return {stat:'statistics', math:'mathematics', econ:'economics'}[tag.split('.')[0]];
    if (/^cs\.(?:ne|ds|ir|al|lg|ai|cl|cv|ma|mm|na|si|ro|cc|it|gt)$/u.test(tag)) return 'computer_science';
    if (/^cs\.(?:db|os|dc|pl|se)$/u.test(tag)) return 'software';
    if (/^eess\.(?:sp|as|iv)$/u.test(tag)) return 'electrical';
    return ({'cs.hc':'design', 'q-bio.pe':'ecology', 'q-bio.nc':'neuroscience', 'q-bio.gn':'biology'})[tag] || '';
  }

  // Author keywords and controlled subjects use shorter, more general terms
  // than a title. Do not match these against the entire paper or references.
  const subjects = {
    biomedical: /\b(?:cell biology|molecular mechanisms?|cell signall?ing|cancer biology|immunology|cell death|tumour biology|cellular mechanisms?)\b|分子机制|细胞生物学|信号转导|肿瘤免疫/iu,
    biology: /\b(?:evolutionary genetics|genetic variation|molecular evolution|evolutionary biology|heredity|parasitism|genes|gene families|evolutionary history|plant biology|developmental biology|genetic markers?)\b|遗传学|分子生物学|生物进化|植物学/iu,
    neuroscience: /\b(?:neurosciences?|neuronal networks?|neural coding|neuron types?|neural representation|cortical processing|synaptic density|synaptic transmission|brain activity|grey matter|gray matter|brain imaging|neurons?)\b|神经编码|神经活动|大脑皮层|脑功能|神经影像/iu,
    public_health: /\b(?:public health|epidemiology|social determinants|mental health services|health policy|health services|population health|health disparities|help[- ]seeking)\b|公共卫生|社区卫生|人群健康|流行病学/iu,
    computer_science: /\b(?:artificial intelligence|computer science|language technologies|machine intelligence|language generation|information extraction|information retrieval|question generation|speech recognition|dialogue systems?|sentiment analysis|topic model(?:s|ling|ing)?|neural text generation|embedding[s]?|text mining|relation extraction|named entity recognition|computational models?|language processing|foundation models?|multi[- ]agent systems?|automatic summarization|graph learning|pattern recognition|adversarial training|optimization algorithms?)\b|推荐系统|信息检索|生成模型|查询改写|语音处理|注意力机制|文本生成|实体抽取|语言模型|情感计算|模式识别|表示学习|图学习|对比学习|深度神经网络|计算机视觉/iu,
    software: /\b(?:database management|data management|data integration|cloud services?|software architecture|computer systems?|software repositories|software engineering|program analysis|distributed computing|code search|entity resolution|deduplication)\b|数据管理|软件分析|大数据平台|数据平台|数据库|程序设计|软件工程|代码搜索|程序语言|软件开发/iu,
    statistics: /\b(?:statistical methodology|statistical methods?|statistics|probability theory|estimation theory|statistical models?|estimators?|sampling distributions?|statistical inference|difference.in.differences)\b|概率论|数理统计|统计方法|统计模型|参数检验|统计分布/iu,
    mathematics: /\b(?:pure mathematics|applied mathematics|algebraic geometry|combinatorics|number theory|functional analysis|algebraic topology|operator theory|mathematical analysis|differential geometry)\b|应用数学|几何学|数学模型的解|矩阵理论|有限群/iu,
    astronomy: /\b(?:stellar physics|galactic astronomy|stars?|supernovae?|solar physics|solar flares?|galaxies|early universe|astrophysics|solar system|cosmology|interstellar medium|solar corona|planetary science|planetary systems?|extragalactic astronomy)\b|太阳物理|太阳活动|天体物理|恒星演化|星际介质/iu,
    physics: /\b(?:optics|optical physics|particle physics|quantum mechanics|quantum physics|high[- ]energy physics|statistical mechanics|theoretical physics|photonics|condensed matter|plasma physics|particle collisions?)\b|光学|光子学|光谱学|吸收器|粒子物理|高能物理|激光物理/iu,
    chemistry: /\b(?:physical chemistry|chemical physics|chemical biology|supramolecular chemistry|catalysis|organic synthesis|analytical chemistry|inorganic chemistry|organic chemistry|electrochemistry|chemical reactions?|synthetic chemistry|chemical synthesis|catalytic activity)\b|无机化学|物理化学|化学分析|合成化学|分析化学|化学反应/iu,
    materials: /\b(?:materials science|materials design|metallic materials?|materials engineering|composite materials?|polymers?|nanomaterials?|crystal structure|mechanical properties|surface properties|pigments?|corrosion)\b|材料学|涂层|复合材料|结构材料|材料制备|陶瓷材料|纳米材料/iu,
    earth: /\b(?:climate science|natural hazards?|climate sciences|earth sciences?|earth and environmental sciences|geography|spatial analysis|spatial distribution|geology|geophysics|climatology|landslides?|hydrology|meteorology|remote sensing|geochemistry|geomorphology|climate adaptation)\b|空间分布|时空演化|区域差异|空间网络|地理空间|空间结构|空间格局|城市韧性|地理探测器|土地覆盖|自然地理|水土保持|山地灾害/iu,
    ecology: /\b(?:evolutionary ecology|ecological modelling|ecological networks?|conservation|ecology|biodiversity|community structure|ecosystem services?|ecological interactions?|population dynamics|pollinators?|environmental sciences)\b|生态系统|生物多样性|植物生态学|种群生态|植被|生物保护|群落结构/iu,
    engineering: /\b(?:civil engineering|structural engineering|mechanical engineering|building technology|thermal engineering|heat exchangers?|microfluidics|manufacturing|thermomechanics|mechanical design|hydrodynamics|industrial engineering|fluid dynamics|biomedical engineering|thermal management)\b|土木工程|机械工程|建筑工程|工业装备|工程设计|桥梁工程|水利工程|施工技术|建筑信息模型/iu,
    electrical: /\b(?:electrical engineering|electronic devices?|electronic engineering|electronic circuits?|power distribution|control systems?|automatic control|signal processing|power systems?|electronic properties|telecommunications?|wireless communications?|power electronics|power grids?)\b|电子技术|电力系统|配电网|自动控制|电路|信号处理|通信系统/iu,
    energy: /\b(?:energy systems?|energy policy|batteries|energy generation|energy economics|low[- ]carbon energy|hydrogen energy|energy conversion|energy technology|power markets?|solar energy|energy management|energy storage|renewables?)\b|能源政策|低碳转型|风能|新能源|电力市场|能源利用|电能储存/iu,
    psychology: /\b(?:cognitive psychology|social psychology|psychology|behaviou?ral sciences?|perception|memory|cognition|emotion|personality|attention|executive function|empathy|subjective well-being)\b|心理测量|心理特征|认知心理|社会心理|情绪|心理适应|注意偏向/iu,
    economics: /\b(?:economics|labou?r markets?|earnings|wages?|employment|workers?|tax policy|economic growth|macroeconomics|financial markets?|trade policy|income distribution|industrial economics)\b|就业市场|收入分配|人力资本|经济效应|产业经济|市场经济|对外投资|消费支出/iu,
    sociology: /\b(?:sociology|social inequality|social mobility|socioeconomic status|social status|demography|social class|social stratification|migration|discrimination|family structure|social networks?|gender studies|racial inequality)\b|人口老龄化|人口结构|社会差异|社会性别|社会空间|人口流动|人口分布|城市社会|城乡关系|乡村发展|社会结构|人口学|社会变迁/iu,
    politics: /\b(?:political science|politics|international relations|political economy|public administration|public policy|governance|public opinion|political behaviour)\b|公共管理|政治学|社会治理|国家政策|政治行为/iu,
    education: /\b(?:education|educational psychology|teaching|learning sciences?|teaching methods?|student learning|schooling|learning outcomes?|pedagogy|curriculum|science education)\b|教育学|教育改革|教学改革|课程教学|教学实践|教育技术|教学管理|高等教育/iu,
    management: /\b(?:business and management|business strategy|innovation management|management science|organizational behaviour|human resource management|leadership|corporate governance)\b|工商管理|绩效考核|组织管理|经营管理|企业战略|公司治理|企业绩效/iu,
    law: /\b(?:law|legal studies|legislation|legal theory|jurisprudence|intellectual property|international law|criminal justice)\b|司法|法学|法律|行政诉讼|民事责任|司法解释/iu,
    history: /\b(?:history|archaeology|historiography|historical studies|ancient civilisations?|archaeological science|ancient history|palaeontology|social history)\b|历史学|史学史|史料|考古学|文明史|历史人物/iu,
    literature: /\b(?:literature|literary studies|literary criticism|literary theory|literary analysis|poetry|fiction|novels|narratology|theatre|poetics|drama)\b|文学史|文学研究|文学理论|诗词研究|小说|文学评论|叙事研究/iu,
    philosophy: /\b(?:philosophy|philosophy of science|ethics|political philosophy|philosophical traditions|metaphysics|philosophy of mind|epistemology)\b|哲学|伦理学|本体论|方法论与认识论/iu,
    humanities: /\b(?:humanities|cultural studies|cultural history|visual culture|performance studies|art history|media studies|digital humanities|cultural heritage|film studies|game studies)\b|文化研究|艺术研究|文化记忆|文化遗产|知识体系|思想文化/iu,
    linguistics: /\b(?:linguistics|morphology|linguistic theory|sociolinguistics|language and linguistics|pragmatics|phonology|syntax|phonetics|psycholinguistics|comparative linguistics|translation studies)\b|语言学|语用|语法|音韵|方言|翻译策略|翻译理论|翻译研究|语篇分析/iu,
    design: /\b(?:urban design|human.computer interaction|human factors|interaction design|architectural design|industrial design|user experience|landscape architecture|participatory design|usability)\b|建筑设计|设计实践|城市设计|历史街区|保护设计|空间设计|景观设计|产品设计/iu
  };

  // Extra evidence for a field when the study topic competes with its
  // instrument or venue. Each predicate contributes at most one bonus.
  const fieldFocus = {
    biomedical: ({front, text}) =>
      // Identify an intervention and biological readout together. A disease
      // or molecule mentioned on its own need not be a mechanistic study.
      (/\b(?:promotes?|regulates?|attenuates?|mediates?|suppresses|inhibits?|ameliorates?|modulates?|drives?|enhances?|induces?|impairs?|controls?|prevents?|rescues?|deficiency|inhibition of|knockout)\b|改善|抑制|调控|促进|靶向|介导|作用机制|作用及机制|缓解|减轻|敲除|保护作用/iu.test(front) &&
        /\b(?:cells?|cellular|phosphorylation|in vitro|in vivo|deficient|organelle|murine|mice|fibrosis|signall?ing|mtorc?1?|pi3k|kinase|knockdown|knockout|deletion|mutant|silencing|protein levels?|receptor|western blot)\b|通路|受体|细胞|小鼠|大鼠|动物模型|模型组|蛋白表达|磷酸化|缺血再灌注|免疫组化/iu.test(front + '\n' + text.slice(0, 2350)) &&
        !/\b(?:genome|genomics?|plant|arabidopsis|brain|cortex|neurons?|sleep|antidepressant|glia|microglia|synaptic|neuroinflammation|neural activity|clinical trial|cohort|patients?|software|chemical (?:synthesis|acylation))\b|患者|临床|植物|栽培|神经元|作物|基因组|基因家族/iu.test(front)),
    biology: ({front, text}) =>
      /\b(?:ribosomes?|ribosomal rna|rrna|rna splicing|genome evolution|genome assembly|arabidopsis|plant development|plant growth|germination|chloroplasts?|pollen tubes?|genome sequencing|population genetics)\b|遗传图谱|高通量测序|群体遗传|基因组组装|转录组测序|作物育种|植物生长/iu.test(front) ||
      /\b(?:lineages?|phylogenetic|parasitic|speciation|evolutionary origins?)\b/iu.test(front) &&
      /\b(?:genes?|genomes?|evolution|phylogenetic|phylogeny|phyl(?:a|um))\b/iu.test(text) &&
      !/\b(?:diversity|biodiversity|conservation|communities|ecosystems?)\b/iu.test(front),
    statistics: ({front}) =>
      /\b(?:inverse[- ]variance weighting|instrumental variable estimators?|bayesian inference|regression estimators?|simulation[- ]based inference|statistical testing|robust estimation)\b|置信区间估计|统计量的渐近|回归估计/iu.test(front) ||
      /数理统计|概率分布|统计推断|极大似然|多重共线性|\b(?:confidence bands|semiparametric inference|statistical inference)\b/iu.test(front),
    politics: ({front, source}) =>
      /\b(?:ethnopolitical|political exclusion|electoral systems?|ethnic conflict|policy making|policymaking|political participation|citizen participation|public governance|policy process)\b|政策制定|政策执行|政策工具|公共决策|政策文本|政策评估|政策评价|政策效应|政策分析|政府治理|乡村治理|舆情演化|舆情治理|国际关系|政府间关系/iu.test(front + '\n' + source.keywords),
    physics: ({front, venue}) =>
      /\b(?:active matter|active fluid|quantum many[- ]body|quantum dynamics|qaoa|quantum circuit|spin wave|quantum phase transition)\b/iu.test(front) ||
      (venue && /相位同步|混沌|同步行为|吸引子|非线性动力学|量子态|相变|光场|动力学行为/u.test(front)) ||
      /\b(?:magnetization dynamics|magnetic[- ]configurations?|quantum fluctuations?|electronic band structure|quantum phase transitions?|relativistic dynamics)\b/iu.test(front) ||
      /\b(?:qubits?|quantum states?|quantum error correction|quantum decoherence)\b|量子比特/iu.test(front),
    chemistry: ({front, text}) =>
      /\b(?:chemical (?:synthesis|modification|acylation|ligation|functionalization)|enantioselective|stereoselective|photoredox|organocatalysis|asymmetric synthesis|total synthesis|cross[- ]coupling|synthetic route)\b/iu.test(front) ||
      /化学成分|成分分析与鉴定|衍生物.{0,16}活性|炮制工艺|提取工艺|化合物的分离|色谱法测定|液相色谱|催化合成|有机合成|色谱指纹图谱|分离鉴定|化学结构鉴定/u.test(front) ||
      /\b(?:catalysts?|catalysis|electrocatalysts?)\b|催化剂/iu.test(front) &&
        /\b(?:catalytic|catalysis|catalysts?|electrocatalytic|catalyst activity)\b|催化/iu.test(text),
    management: ({front}) =>
      /价值共创|项目管理|工程风险|风险管理|风险防范|企业管理|品牌管理|战略管理|组织认同|企业社会责任|供应链韧性|组织创新|经营绩效/u.test(front) ||
      /信贷风险管理|企业治理|组织韧性|企业战略|组织承诺|领导力|供应链管理|企业数字化转型|人力资源管理|商业模式创新/u.test(front) ||
      /(?:员工|企业|组织).{0,16}(?:绩效|承诺|行为|管理|满意度|创新)/u.test(front),
    psychology: ({front}) =>
      /\b(?:human learning|mental representations?|psychoeducational|emotion regulation|emotional well[- ]being|psychological distress|individual differences in|cooperative behavior|internalizing problems|externalizing problems|social cognition|visual perception|selective attention|decision[- ]making biases|cognitive flexibility)\b|心理健康|焦虑情绪|情绪调节|认知负荷|工作记忆|自我效能感|心理弹性/iu.test(front) ||
      /(?:学生|青少年|大学生).{0,18}(?:抑郁|焦虑|心理韧性|学业压力)|\b(?:attributional complexity|empathy|emotional processing|cognitive control|executive function|cognitive bias)\b/iu.test(front),
    design: ({front, source}) =>
      (!/\b(?:field trips?|learning outcomes?|academic performance|classrooms?|pedagogy)\b/iu.test(front) &&
        /\b(?:immersive|interactions?|user experience|interface)\b/iu.test(front) &&
        /\b(?:wearable|smart glasses|augmented reality|virtual reality|head[- ]mounted)\b/iu.test(front + '\n' + source.keywords)) ||
      /\b(?:haptic feedback|user research|interface design|interaction techniques|wearable interfaces?|human[- ](?:agent|robot|computer) interaction|mixed reality|immersive (?:experiences?|environments?)|augmented reality displays?|virtual reality interfaces?|user experience design)\b|交互体验|交互界面|界面设计|可用性测试|用户研究|体验设计/iu.test(front + '\n' + source.keywords) ||
      /(?:建筑|校园|景观|社区|园区|空间|街区).{0,20}(?:规划设计|改造设计|设计实践|更新设计)|历史文化街区|城市更新设计|\b(?:urban regeneration|landscape design|interaction designers?)\b/iu.test(front),
    sociology: ({front, venue}) =>
      (venue && /\b(?:marriage|intergenerational|spouses?|family formation|social class|racial|gender gap)\b/iu.test(front)) ||
      /乡村集体|乡村社会|农民工|社区参与|人口老龄化|老年人口|社会空间|社会分化|劳动力迁移|乡村转型|乡村发展|移民融入|人口流动|社会建构|\b(?:social stratification|socioeconomic status|racial discrimination|perceived discrimination|ethnic minorities)\b/iu.test(front),
    economics: ({front, source}) =>
      /贸易壁垒|经济增长|贸易摩擦|出口贸易|进口贸易|市场化程度|关税|财政政策|货币政策|通货膨胀|产业结构升级|区域经济|产业集聚|经济韧性/u.test(front) ||
      /\b(?:economic preferences?|economic decisions?|economic behavio[u]?r|economic choices?|present bias|intertemporal choice|wealth inequality|income inequality|economic mobility|monetary policy)\b|经济决策|宏观经济|全要素生产率|经济发展水平/iu.test(front + '\n' + source.keywords) ||
      /\b(?:wage growth|wage inequality|job mobility|earnings mobility|jobs? and (?:upward )?mobility|labou?r supply|trade liberalization|market competition)\b/iu.test(front),
    ecology: ({front}) =>
      /植被覆盖|植被恢复|植物群落|物种丰富度|树干径流|种群动态|生态系统服务|植物多样性|生境质量|土壤微生物|森林群落|生物入侵/u.test(front),
    earth: ({front}) =>
      /热暴露|热岛效应|生态空间规划|土地利用变化|时空格局|城乡空间|气候风险|地表温度|空间异质性|降水特征|水文模拟|土壤侵蚀/u.test(front) ||
      /\b(?:landslides?|flash floods?|spatiotemporal (?:evolution|distribution|patterns?).{0,55}\b(?:land|settlements?|cities|rainfall|precipitation)|land use change|climate projections?)\b|地质调查|地质灾害|遥感估算|遥感监测|时空特征|时空演变|时空演化|空间集聚|空间分布特征|地理探测器|极端降水|遥感反演/iu.test(front),
    engineering: ({front}) =>
      /黏性土|粘性土|软土地基|基坑|围护结构|地基沉降|隧道施工|盾构|桥梁结构|混凝土|抗震性能|钢结构|承载力试验|岩土工程|有限元分析|疲劳寿命|热传导系数/u.test(front) ||
      /\b(?:engineering structures?|structural design|distributed load|thermal management|microfluidics|chip cooling|structural dynamics|aerodynamic design|bioinspired robots?|robot locomotion|microscale robots?|microscopic robots?|microrobots?|soft robotics|robotic manipulators?|uniaxial compression|compressive strength|rock mechanics|shear strength|fracture toughness|geotechnical engineering|fluid dynamics|numerical wind tunnel)\b|三维激光扫描|工程测量|建筑结构设计/iu.test(front),
    electrical: ({front, opening}) =>
      /\b(?:anti[- ]windup|model predictive control|constrained mpc|robust control|feedback controllers?|adaptive controllers?|sliding mode control|control of nonlinear systems|event[- ]triggered control|fault[- ]tolerant control|beamforming)\b|自适应控制|滑模控制|模型预测控制|控制器设计|信号调制|电路设计|多天线/iu.test(front + '\n' + opening) ||
      /\b(?:distribution system restoration|distribution feeder|power flow control|voltage regulation|grid protection)\b|电力系统稳定|配电网故障/iu.test(front + '\n' + opening) ||
      /\b(?:neuromorphic|in-memory|magnetic tunnel junction|mram|memristor|electronic synapse)\b/iu.test(front + '\n' + opening),
    energy: ({front}) =>
      /电解池|电解水制氢|电池组|燃料电池系统|光伏发电|风力发电|风电场|储能电站|氢能|碳中和路径/u.test(front) ||
      /\b(?:bess|renewable energy transition|grid[- ]friendly|energy dispatch|battery energy|renewable generation|electricity market|behind.the.meter)\b|电力调度|能源转型|可再生能源|建筑能耗|碳减排|节能改造|清洁能源|储能系统|\b(?:battery[- ]electric|electric vehicle charging|solar power generation|renewable power|wind power generation|hydrogen production|power generation mix)\b/iu.test(front),
    neuroscience: ({front, source}) =>
      /\b(?:neocortex|cerebral cortex|motor cortex|nervous system|brain activity|synaptic (?:function|plasticity)|neural (?:representation of|processing|responses? to)|neuroinflammation|dopamine neurons?|cortical neurons?|hippocampal neurons?|brain circuits?|cerebral ischemia)\b|神经炎症|脑缺血|神经环路|大脑皮层|海马神经元/iu.test(front) ||
      /\b(?:synaptic density|synaptic transmission|cortical activity|grey matter|gray matter|neural encoding|neural decoding|neural efficiency|neural activity)\b/iu.test(front + '\n' + source.keywords),
    history: ({front, venue}) =>
      venue && /\b(?:1[0-9]{3}|20[0-9]{2})s?[-–](?:1[0-9]{3}|20[0-9]{2})s?\b/u.test(front),
    computer_science: ({front, source, text}) =>
      /\b(?:active learning (?:for|of) (?!catal|chem|material|molecul)|deep reinforcement learning|machine reading comprehension|large language model evaluation|neural network training|generative models?|graph embeddings?|neural machine translation)\b|语法纠错|文本纠错|语义匹配|机器阅读理解|智能问答|语音识别系统|神经机器翻译|自动评分|文本生成模型/iu.test(front) ||
      /\b(?:neural representations?|masked language modeling|retrieval[- ]augmented generation|graph[- ]structured|prompt tuning|language model training|instruction tuning|object detection|machine translation systems?|zero[- ]shot recognition|image segmentation networks?|fine[- ]tuning language models?)\b|序列到序列|实体识别|关系抽取|事件抽取|语义.{0,6}模型|信息抽取|自动文摘|依存句法分析模型|图神经网络模型|视频问答|视觉问答|图像分割|目标检测|生成式模型|迁移学习|强化学习|泛化.{0,6}学习|检索增强生成/iu.test(front) ||
      (/分类|自动标注|解析|预测模型|学习方法|分词|消歧|问答系统|生成算法/u.test(front) &&
        /F1值|F1分数|基准模型|训练集|深度学习|预训练|神经网络|注意力网络|支持向量机|准确率.{0,16}提高/u.test(text)) ||
      (/(?:算法|学习|神经网络|机器学习|数据挖掘|注意力网络|训练|推荐系统)/u.test(source.keywords) && /(?:预测模型|诊断模型|识别模型|提取模型|分类模型|融合模型)/u.test(front)) ||
      /\b(?:named entity recognition|(?:dynamic )?topic models?|text generation|sentiment (?:analysis|classification)|stochastic optimization|foundation model|few.shot|information extraction|(?:search|learning) algorithms?|generative adversarial)\b|(?:注意力|对抗训练|特征选择|对比学习|多任务学习|生成模型|特征融合|模型微调|查询改写|序列推荐|特征提取|社交机器人|聊天机器人|推特机器人|机器人检测|预训练模型|语音合成|口语理解|问句生成|基于.{0,12}注意力)|\b(?:AMR|graph|speech|image)-to-text\b/iu.test(front) ||
      (/\b(?:NLP|computational linguistics|natural language processing)\b|计算语言学/iu.test(source.conference) &&
        /\b(?:training|trainable|benchmark|datasets?|state.of.the.art|we propose|neural|baseline|prompting|fine.tuning)\b|深度学习|实验结果|准确率|神经网络|预训练|生成模型/iu.test(source.abstract)) ||
      /(?:编码器|深度学习|预训练|神经网络|跨模态|端到端|鲁棒|注意力机制|跨语言|跨语种|阅读理解|多语言|语义任务).{0,25}(?:分词|抽取|识别|分类|情感分析|语音翻译|对齐)/u.test(front),
    software: ({front, supported}) =>
      /\b(?:query (?:processing|optimization|execution)|software maintenance|software architecture|database systems?|semantic platforms?|software testing|test case generation)\b|编译优化|编译器优化|代码大小优化|代码压缩|程序分析|测试用例生成|代码优化|软件缺陷|软件验证|软件系统|软件可靠性/iu.test(front) ||
      /\b(?:repository search|source code|code completion|software repositories|application programming interface|entity resolution|program repair|code retrieval|data deduplication|database queries|query optimi[sz]ation)\b|数据平台|信息管理系统|程序修复|代码生成|系统架构|软件仓库|软件测试/iu.test(front) ||
      /(?:检索引擎|编译器|数据库系统|软件系统).{0,15}(?:实现|设计|优化|架构)/u.test(front) ||
      /\b(?:unit test(?:s| generation)?|software testing|open[- ]source (?:project|package|library)|bug detection)\b|单元测试|缺陷检测/iu.test(front) && supported,
    linguistics: ({front}) =>
      /\b(?:prosody|intonation|morphosyntax|lexical semantics|phonetic variation|phonological variation|sound change|phonetics|grammaticalization|language acquisition|dialect variation|syntactic variation)\b|韵律特征|语音演变|音系|句法结构|语义演变|话语分析|语法化|方言调查|语用功能/iu.test(front) ||
      /(?:汉英|英汉|汉语).{0,12}(?:小句|语序|句法|语法|指代)|语用识别|翻译理论|译文分析|翻译策略|目的论|翻译研究|\b(?:linguistic gender|phonological|morphosyntactic|grammatical gender)\b/iu.test(front),
    astronomy: ({front, venue}) =>
      venue && /\b(?:astrophysical|blazars?|galaxies|galactic|planetary|solar flare|supernova|cosmological)\b/iu.test(front),
    education: ({text, front}) =>
      /学位教育|资格考试|课程体系|教育评价|教学反思|教学质量|教学模式|教学方法|教学评价|教学效果|教改|师范生|师资队伍|人才培养|职业教育|高校课程|高考|试题.{0,5}难度|教学能力|教学活动|教学应用|课堂实践|学科核心素养|课程思政|课程建设|教育教学|课堂互动/u.test(front) ||
      /教学(?:改革|策略|实践|效果|现状|设计|研究)|课程改革|教学法|课堂教学|\b(?:preprimary education|academic performance|academic attainment|classroom instruction|school achievement|student performance|low-achieving students?)\b/iu.test(front) ||
      (/\bstudents?\b/iu.test(front) && /\b(?:courses?|classrooms?|curriculum|instructional|teaching|educational|academic performance)\b/iu.test(text)) ||
      /\b(?:we (?:design|present|evaluate)|this (?:paper|study) (?:presents|describes|evaluates))\b.{0,60}\b(?:curriculum|teaching|pedagogical|lesson plan)\b/iu.test(text),
    literature: ({front, source, specific}) =>
      /\b(?:ecofiction|poetic voice|literary imagination|literary form|gothic fiction|literary representation|victorian (?:novels?|literature)|speculative fiction)\b|诗歌意象|文本阐释/iu.test(front + '\n' + source.keywords) ||
      (/\b(?:poetry|fiction|drama|novelists?|poetics)\b|诗歌|戏剧|小说/iu.test(front) && specific.test(source.abstract || source.body.slice(0, 600)) &&
        !/\b(?:effect of|effects of|exposure to)\b/iu.test(front)),
    public_health: ({front, supported}) =>
      /\b(?:attributable (?:deaths|mortality)|burden of [\w -]{0,32}mortality|excess mortality)\b|归因死亡|超额死亡/iu.test(front) && supported,
    humanities: ({front, venue}) =>
      (venue && /\b(?:liberal arts|cultural studies|humanities|humanistic inquiry|visual culture)\b/iu.test(front)) ||
      /传统文化|文化互鉴|民族文化|文化认同|文化传播|非物质文化遗产|文化传承/u.test(front) ||
      /知识体系.{0,6}(?:建构|构建)|学科体系建设|思想体系|文化表征/u.test(front)
  };

  // PDFs lack most of the subject metadata available on a publisher page.
  // Reconstruct a weak subject only from the title, printed index terms or
  // masthead, and corroborate broad terms in a second part of the document.
  function pdfSubject(source, title) {
    const lead = source.abstract || source.body;
    const tags = source.keywords;
    const heading = title + '\n' + tags;
    const venue = source.journal;
    if (/\b(?:single[- ]cell|multi[- ]omics|genome[- ]wide|transcriptomic)\b|单细胞|基因组|转录组/iu.test(heading) &&
        /\b(?:sequencing|transcriptom\w+|rna[- ]?seq|cell types?|cell populations?|gene expression)\b|测序|表达谱|细胞亚群/iu.test(lead)) return 'biology';
    if (/\b(?:human brain|neuroanatomy|auditory cortex|cortical processing|brain regions?|functional neuroimaging|cerebellum|cognitive neuroscience)\b|神经影像|大脑皮质|皮层活动/iu.test(heading) &&
        /\b(?:brain|cortex|neur\w+|fmri|eeg|meg|cortical)\b|大脑|脑区|神经/iu.test(lead)) return 'neuroscience';
    if (/\b(?:health disparities|socioeconomic (?:disparities|inequalities)|healthcare access|spatial accessibility|mental health status|health status of|disease prevalence|self[- ]management|health services? use|disease burden|vaccine coverage|health behaviors?)\b|疾病负担|卫生服务|健康现状|人群患病率|营养状况|健康素养|卫生资源配置/iu.test(heading) &&
        /\b(?:mortality|incidence|cancer|disease|chronic|health|nursing|medical|healthcare|diabetes|population|survey|pandemic|residents|cohort)\b|健康|医疗|卫生|调查|人群|患病|流行病学/iu.test(lead)) return 'public_health';
    if (/\b(?:cell cultures?|cell lines?|tumou?r spheroids?|tumou?r invasion|protein secretion|cell invasion|cell proliferation)\b|细胞培养|肿瘤球|细胞株|细胞系|细胞迁移|细胞增殖|细胞侵袭|蛋白分泌|细胞活力/iu.test(heading) &&
        /\b(?:cells?|expression|proteins?|in vitro|assays?)\b|细胞|侵袭|增殖|表达|培养|实验组/iu.test(lead)) return 'biomedical';
    if (/\b(?:firm performance|business performance|cash flow management|corporate social responsibility|supply chain management|entrepreneurial orientation|managerial performance|customer satisfaction)\b|企业绩效|财务管理|人力资源|品牌营销|企业竞争力|客户满意度/iu.test(heading)) return 'management';
    if (/\b(?:pricing|price fluctuations?|market prices?|supply and demand|economic impact|inflation|price volatility)\b|定价|供需|居民消费|产业政策|国际贸易/iu.test(title) &&
        /\b(?:markets?|prices?|consumers?|economic|firms?|income|demand|trade)\b|市场|价格|经济|贸易|企业/iu.test(lead)) return 'economics';
    if (/\b(?:stm32\w*|fpga|microcontrollers?|cmos|pid control|logic gates?|power converters?|mosfet|magnonic|digital circuits?|integrated circuits?)\b|单片机|控制系统设计|调速控制|电机控制|嵌入式控制|直流电机|控制电路|电路设计|总线通信|信号处理/iu.test(heading) ||
        /动力系统与控制|自动化学报|电子技术|电气工程|电机工程|控制与决策|电路与系统|电力系统/iu.test(venue)) return 'electrical';
    if (/(?:管理|信息|应用|监测|服务|数据|存储|检索|决策支持)(?:系统|平台)|software (?:platform|architecture|design)|web application/iu.test(title) &&
        /\b(?:java|spring|python|mysql|sql|database|vue|web|android|api|javascript)\b|软件开发|软件架构|前后端|数据库|客户端|服务器|应用程序/iu.test(heading + '\n' + lead.slice(0, 800))) return 'software';
    if (/计算机科学|人工智能|计算机工程|计算机应用/u.test(venue) && /算法|特征提取|机器学习|模型训练|分类模型|深度学习/u.test(heading)) return 'computer_science';
    return '';
  }

  function fieldSignal(source, modes) {
    const front = source.title.replace(/ +\| +[^\n]+$/gmu, '') || source.url.filename;
    const topic = front.split(/[:|]|\b(?:using|via|leveraging|based on)\b/iu)[0].slice(0, 52);
    const opening = source.abstract.slice(0, 240);
    const text = [source.abstract, source.headings, source.body].join('\n');
    const keywords = source.keywords;
    const nlpVenue = /\b(?:computational linguistics|natural language processing|empirical methods in natural language)\b|计算语言学/iu.test(source.conference);
    const journal = source.journal;
    const preprint = preprintField(source);
    const journalMode = journalField(source);
    const scores = [];
    for (const [mode, specific, supporting] of domains) {
      const descriptor = subjects[mode];
      // In a teaching study the course name is the subject being
      // taught, even when the journal also specializes in that field.
      const named = specific.test(mode === 'education' ? front : front.replace(/《[^》]{1,36}》(?=课程|教学|教材)/gu, ''));
      const topicTerm = descriptor.test(front);
      const supported = supporting.test(text);
      const venue = venues[mode].test(journal) || mode === preprint || mode === journalMode || (mode === 'computer_science' && nlpVenue);
      const focus = fieldFocus[mode]?.({front, venue, text, source, specific, supported, opening});
      const abstract = specific.test(source.abstract);
      const tagged = Boolean(keywords && (specific.test(keywords) || descriptor.test(keywords)));
      const corroborated = topicTerm && (supported || abstract || descriptor.test(opening) || tagged || venue);
      if (!focus && !named && !venue && !corroborated && !(tagged && (abstract || supported || source.scholarly || source.url.pdf)) &&
          !(supported && (abstract || specific.test(text)))) continue;
      // A classifier used in an education or climate study is often a tool.
      // Prefer the named application over a generic model or learning term.
      const tool = mode === 'computer_science' &&
        /(?:\b(?:using|via|based on|applying|leveraging|through|with)|:) (?:[\w-]+ ){0,3}(?:machine learning|llms?|large language models?|deep learning|neural networks?)\b|基于.{0,12}(?:机器学习|深度学习|神经网络)/iu.test(front);
      // Break cross-field ties with the topic in the first part of the
      // title. Repeating one keyword does not increase the score.
      const primary = named && specific.test(topic);
      // A publisher subject is one independent vote. A repeated keyword
      // cannot beat a title, and a keyword by itself cannot turn a tutorial
      // into an article.
      const descriptorWeight = (tagged ? (named || topicTerm ? 3 : 1) : 0) +
        (corroborated && !named ? 3 : 0);
      // Mechanistic verbs recur across the life sciences. They can resolve
      // a weak match, but cannot displace a named, well-supported specialty.
      const focusWeight = mode === 'biomedical' ? 5 : 14;
      const score = descriptorWeight + (focus ? focusWeight : 0) + (named ? 5 : 0) + (venue ? 3 : 0) + (venue && named ? 2 : 0) + (abstract ? 2 : 0) +
        (mode === journalMode ? 3 : 0) +
        Number(specific.test(opening)) + (primary ? 3 : 0) +
        Number(supported) + Number(modes.includes(mode)) - (tool ? 3 : 0);
      // A cleanly separated abstract may give a method and its field equal
      // scores. Only use a broad title cue if the abstract confirms the field.
      const titleSupport = source.url.pdf && abstract && supporting.test(source.title);
      scores.push({mode, score, primary, venue, focus, titleSupport});
    }
    scores.sort((a, b) => b.score - a.score);
    if (source.url.pdf && (!scores.length || scores[0].score <= 5)) {
      const subject = pdfSubject(source, front);
      if (subject) return subject;
    }
    if (scores.length > 1 && scores[0].score === scores[1].score) {
      const tied = scores.filter(row => row.score === scores[0].score);
      for (const candidates of [tied.filter(row => modes.includes(row.mode)),
        tied.filter(row => row.focus), tied.filter(row => row.primary), tied.filter(row => row.venue),
        tied.filter(row => row.titleSupport)]) {
        if (candidates.length === 1) return candidates[0].mode;
      }
      return '';
    }
    return scores[0]?.mode || '';
  }

  const medical = /\b(?:patients?|clinical|medical|medicine|surgery|pathology|pharmacology|psychiatry|neurology|neuroscience|healthcare|nursing|syndrome|tumou?rs?|glioblastoma|immunotherap(?:y|ies)|infection|infections|covid-19|vaccines?|therapeutic|cardiovascular|liver|depression|therap(?:y|ies)|disease|hospital|oncology|cancer|diagnosis|treatments?|mortality|mice|biomedical|health|pathogenesis|dementia|diabetes|inflammation|neurodegenerati(?:on|ve))\b|临床|医学|疾病|患者|治疗|诊疗|癌|肿瘤|药物|中医|中药|中草药|药理|诊治|提取物|预后|炎症|神经退行|患病率|死亡率/iu;
  const systematic = /\b(?:(?:systematic|scoping|umbrella|rapid(?: realist)?|integrative|living mapping) (?:literature )?reviews?|meta[- ]?analys(?:is|es)|network meta[- ]?analysis|evidence synthesis|systematic (?:literature mapping|mapping (?:study|review))|meta[- ]synthesis)\b|系统(?:性)?(?:文献)?(?:综述|评价|回顾)|范围(?:综述|审查)|荟萃分析|[Mm]eta\s*[- ]?分析|网状荟萃|循证综述/iu;
  const review = /^(?:review(?: article)?|mini[- ]?review|reviews?|survey article|综述)$/imu;
  const narrative = /\b(?:(?:a |an |narrative |literature |critical |comprehensive |state[- ]of[- ]the[- ]art |mini[- ]?)review (?:of|on)|(?:literature|critical|narrative|comprehensive|mini[- ]?|state-of-the-art) reviews?\b|review of (?:the|current)|a (?:brief )?review\s*(?:$|[|:]))|(?:文献|研究|进展|叙述性|述评)?综述|研究进展|(?:进展|回顾|现状)与展望|文献计量(?:学)?分析|\b(?:an overview (?:of|on)|a review and (?:research agenda|future directions))\b|:\s*an overview\s*\.?$/imu;
  const clinical = /\b(?:randomi[sz]ed (?:controlled |clinical |multicent(?:er|re) |phase [i0-9]+ ){0,3}trials?|clinical trials?|phase (?:[i1-4]{1,4})(?:[ab])? (?:clinical )?(?:trial|study)|cohort study|case[- ]control study|(?:retrospective|prospective) (?:observational |multicent(?:er|re) )?(?:study|cohort|analysis)|diagnostic accuracy study|cross-sectional study)\b|临床(?:研究|试验|试验结果)|随机(?:双盲)?(?:对照|分组)试验|队列研究|病例[- ]?对照研究|(?:前瞻|回顾)性(?:队列|临床|观察性)?研究|横断面研究/iu;
  const guideline = /\b(?:(?:clinical (?:practice )?|practice |treatment |diagnostic |screening |management |international |evidence[- ]based )guidelines?|guidelines? (?:for|on) (?:the )?(?:management|treatment|diagnosis|prevention|care)|expert consensus|consensus (?:for|on|statement|recommendations?|guidelines?|document)|consensus development conference)\b|(?:临床|实践|诊断|诊疗|治疗|管理|防治|预防|用药|循证|临床应用)指南|专家共识|共识声明/iu;
  const caseReport = /\bcase (?:reports?|series|presentation)\b|病例(?:报告|报道|系列|分享)|个案(?:报告|护理)|(?:报告|报道)[一1]例|(?:^|[^\d])[一1]例(?:报告|报道|.{1,32}并文献复习)/iu;
  const protocol = /\b(?:(?:study|trial|research|laboratory|experimental|step-by-step|review|meta-analysis) protocol|protocol (?:for|to|of) (?:(?:a|an|the|two|three|pilot|feasibility|conducting|updating|multiple|rapid|living|updated) ){0,4}(?:systematic|scoping|meta|randomi[sz]ed|clinical|prospective|multicent|trial|cohort)|a (?:detailed |simple |novel |rapid )?protocol (?:for|to)|protocols? paper)\b|研究方案|试验方案|实验方案|实验操作规程|实验流程|操作规程|操作指南/iu;
  const trialPlan = /\b(?:we will (?:enrol|recruit|randomi[sz]e|allocate)|participants will be (?:randomi[sz]ed|allocated)|this (?:trial|study) protocol)\b|拟纳入|计划招募|将随机分配/iu;
  const primaryLabel = /^(?:(?:original )?research article|original research|research paper|original investigation|original article|论著|研究论文|原创研究)$/imu;
  const clinicalContext = /\b(?:patients?|hospital|clinicians?|participants?|treatment group|survival|mortality|diagnos(?:is|tic)|disease|cancer|trial registration|placebo|outcomes?|therapy|therapies)\b|患者|病例|病人|医院|随访|患病|预后|生存|安慰剂|治疗/iu;

  // A clinical paper may describe allocation or recruitment only in the
  // abstract. Avoid classifying background references or animal groups as trials.
  function clinicalEvidence(title, lead) {
    const design = /\brandomi[sz]ed(?:,? (?:single[- ]cent(?:er|re)|parallel[- ]group|double[- ]blind|multicent(?:er|re)|placebo[- ]controlled|superiority|non[- ]inferiority|cross[- ]?over|control(?:led)?|open[- ]label|interventional|clinical)){0,4}(?: (?:study|trial|design)|,? cross[- ]?over)\b/iu;
    const recruited = /\b(?:patients?|participants?|volunteers?|subjects?|women|adults?|children|infants?|newborns?|survivors?|hospitals?)\b|入组|患者|受试者|病人/iu;
    if (design.test(title) || (recruited.test(title) && /\bphase (?:[1-4]|I{1,3}|IV)[ab]? (?:[a-z0-9-]+ ){0,2}(?:study|trial)\b/iu.test(lead))) return true;
    if (/\b(?:patients?|hospital|disease|clinical|treatment|placebo)\b/iu.test(lead) && design.test(lead.slice(0, 500)) && !/\b(?:previous|earlier|prior) (?:\w+ ){0,2}trials?\b/iu.test(lead)) return true;
    if (recruited.test(lead) &&
        (/\b(?:trial randomi[sz]ed \d+|were (?:randomly (?:assigned|allocated|divided|placed)|randomi[sz]ed)|randomi[sz]ed (?:1:1|into|to)|(?:methods?|design|this|conducted as|we conducted)[: ]+(?:an? )?randomi[sz]ed (?:control(?:led)? )?(?:clinical )?(?:trial|study))\b/iu.test(lead) ||
         /(?:随机分为|随机分配|随机入组|随机数字表法)/u.test(lead))) return true;
    if (/(?:患者|病例|受试者)/u.test(title + lead) &&
        /(?:纳入|选取|收集|选择|回顾性分析|共计)\s*.{0,40}\d{2,5}\s*(?:例|名)|(?:对照组|观察组|干预组).{0,25}(?:治疗|疗效|患者|各\d+例)|敏感度.{0,24}特异度/u.test(lead)) return true;
    const patientTitle = /\b(?:(?:in|out)?patients?|hospitali[sz]ed|emergency department|surgical outcomes?|clinical outcomes?|clinical efficacy|diagnostic accuracy)\b|患者|病人|临床疗效/iu.test(title);
    const sample = /\b(?:\d[\d,]* (?:\w+ ){0,3}(?:patients?|participants?|cases)|patients (?:were|who|undergoing)|(?:retrospective(?:ly)?|prospective(?:ly)?|observational (?:cohort|study|cross-sectional)|cross-sectional (?:descriptive )?study|follow[- ]up|medical records?|survival rate|hazard ratios?|odds ratios?|logistic regression|confidence interval|multivaria(?:te|ble)|enrolled|hospitali[sz]ed|included in (?:this|the) study|were compared to))\b|纳入\s*\d+|随访|回顾性分析|入组\s*\d+/iu.test(lead);
    return sample && (patientTitle || (/\b(?:observational study|case[- ]control|cohort|retrospective analysis)\b/iu.test(title) && medical.test(lead)));
  }

  function isClinicalStudy({title, type, front, lead, medReader, heading}) {
    if (clinical.test(type)) return true;
    if (/\b(?:interaction design|design agenda|design guidelines|user interface design)\b|交互设计|人机交互/iu.test(title) &&
        !clinical.test(title) && !/\b(?:clinical trial|randomi[sz]ed|treatment group)\b/iu.test(lead)) return false;
    if (/\b(?:mice|rats?|murine|rodents?|in vitro|xenografts?|cell lines?)\b|小鼠|大鼠|细胞系/iu.test(title)) return false;
    if (/\b(?:voters?|political|activists?|working memory|classrooms?|schoolchildren|curriculum|teaching|academic achievement|reading comprehension|educational interventions?)\b|课堂|教学|学业成绩/iu.test(title) &&
        !medical.test(title + '\n' + lead)) return false;
    if (/\b(?:patients?|clinical outcome measures?|medical records?|hospitali[sz]ed)\b|患者|病历/iu.test(lead) &&
        (/\b(?:magnetic resonance imaging|computed tomography|treatment|therapy|surgery|therapeutic|echocardiography|radiotherapy|chemotherapy)\b|治疗|临床特征|手术|磁共振成像/iu.test(title) &&
          /\b(?:pilot study|single[- ]cent(?:er|re)|multicent(?:er|re)|follow[- ]up|underwent|retrospective|enrolled|were treated)\b|纳入|回顾性|随访|入组/iu.test(front + '\n' + lead) ||
        /\b(?:longitudinal|prospective|retrospective) (?:cohort )?study\b/iu.test(lead) &&
          /\b(?:clinical (?:outcome measures?|scores?)|disease severity)\b/iu.test(lead))) return true;
    if (/患者|病例|患儿/u.test(title) &&
        /回顾性|前瞻性|病例对照|临床资料|医患|住院|门诊|出院|预后|死亡风险|临床特征|并发症|术后|疗效|治疗效果|因素分析|影响因素|临床表现|接受治疗/u.test(title + '\n' + lead)) return true;
    if (/\b(?:clinical (?:characteristics|features|course|presentation|manifestations|predictors)|predictors of mortality|risk factors for death|comorbidities associated with|prognostic factors?|in[- ]hospital mortality)\b/iu.test(title) &&
        /\b(?:patients?|hospitali[sz]ed|admitted|disease|infection|adults? with|individuals? with|children with|covid[- ]19)\b/iu.test(title + '\n' + lead)) return true;
    if (/\b(?:\d{2,5} patients with|patients (?:were|who) (?:divided|categorized|classified|included|enrolled|admitted|stratified|underwent)|medical records of)\b/iu.test(lead) &&
        /\b(?:diabet\w+|syndrome|disease|cancer|infarction|clinical|surgery|postoperative|tumou?r|failure|prognosis|prognostic|survival|coronary|therapy)\b/iu.test(title) &&
        !/\b(?:population[- ]based|prevalence|health behaviors?|population health)\b/iu.test(title)) return true;
    return clinicalEvidence(title, lead) ||
        (clinical.test(title) && (clinicalContext.test(front + '\n' + lead) || medReader ||
          /\b(?:randomi[sz]ed|clinical|phase [1-4i])\b|临床|病例对照|队列研究|随机对照试验/iu.test(title))) ||
        (/\b(?:diagnostic (?:performance|accuracy|value)|external validation|development and validation of|prognostic model|clinical utility of|risk prediction model)\b|诊断效能|预后模型/iu.test(title) &&
          /\b(?:patients?|detection system|mortality|diagnosis|screening|cancer|disease|survival)\b|患者|诊断|生存|肿瘤/iu.test(front + '\n' + lead)) ||
        /\b(?:we (?:randomly assigned|randomi[sz]ed) (?:a total of )?\d+ (?:patients|participants|adults)|patients were (?:randomly assigned|randomi[sz]ed)|(?:in this|we conducted a|we performed a) (?:multicent(?:er|re) )?(?:randomi[sz]ed (?:controlled )?|prospective cohort |retrospective cohort |case-control )(?:clinical )?(?:trial|study))\b|将.{1,16}(?:患者|受试者)随机分为|患者随机分配|本研究为(?:一项)?(?:随机对照试验|前瞻性队列研究|回顾性队列研究)/iu.test(lead) ||
        (heading(/^(?:patients and methods|participants and methods|primary outcomes?|primary endpoints?|患者与方法|主要终点)$/imu) &&
          clinicalContext.test(lead) && /\b(?:randomi[sz]|placebo|follow-up|hazard ratio|eligibility|patients)\b|安慰剂|随访|患者/iu.test(lead));
  }

  // The dataset should be the contribution, not merely the evaluation
  // material. An explicit publisher data descriptor is handled before this.
  function isDataPublication(title, lead, cs, conference) {
    const usesExisting = /\b(?:using|trained on|applied to|evaluated on|based on|on (?:a|the))\b.{0,42}\b(?:dataset|benchmark|corpus)\b|(?:利用|基于|使用).{0,14}数据集(?:的|进行)/iu.test(title);
    if (usesExisting) return false;
    const named = /(?:树库|语料库|资源库|评测集|标注集|问答数据|分类资源|标注资源|语料资源)\s*[”」』"]?\s*(?:的)?(?:自动|半自动)?构建|(?:知识图谱|多模态|标注|评测|对话|问答|文本分类)数据集(?:的构建|建设|\s|$)|(?:构建|发布).{0,16}(?:语料库|数据集)|评测基准集|数据集构建|基准数据集/u.test(title) ||
      /\b(?:[a-z][\w-]+:\s*(?:a|an) (?:[\w-]+ ){0,5}(?:dataset|corpus)|(?:benchmark|(?:image|text|annotated|multilingual|parallel) dataset) (?:for|of)|a (?:new |large[- ]scale |annotated |multilingual )*(?:dataset|corpus) (?:for|of)|benchmark(?:ing)? (?:suite|dataset)|data descriptor)\b/iu.test(title);
    if (cs && /\b(?:building|creating|constructing|introducing|releasing|a suite of|a collection of) [^.:\n]{0,94}\b(?:benchmarks?|datasets?|corpora)\b/iu.test(title)) return true;
    if (named || (cs && /\b(?:evaluation benchmark|benchmark:\s*(?:a |an )?(?:comprehensive )?evaluation|benchmark datasets?)\b/iu.test(title))) return true;
    if (!cs && !conference && !/\b(?:question answering|machine comprehension|language models?)\b/iu.test(title)) return false;
    if (/\b(?:screen|sequencing|single[- ]cell|genomic) data ?set\b/iu.test(lead)) return false;
    if (/(?:模型|算法|识别|抽取|预测|神经网络|注意力|深度学习|生成方法|优化方法)/u.test(title) &&
        !/(?:语料库|评测集|数据集|评测基准)/u.test(title)) return false;
    if (/(?:模型|算法|识别|预测|生成方法|优化方法)/u.test(title) &&
        /(?:本文|我们).{0,14}(?:提出|设计|改进)|(?:模型|方法).{0,25}(?:提升|提高|优于|超过)/u.test(lead)) return false;
    return /\b(?:we (?:introduce|present|release|construct|build|create|publish)|this (?:paper|work) (?:introduces|presents|releases))\b[^.]{0,95}\b(?:benchmark (?:of|for|with)|(?:data ?set|corpus) (?:consist|contain|compris|with|of|for|\())/iu.test(lead) ||
      /\bwe (?:release|introduce|present) (?:a |an |the )?(?:[\w-]+ ){0,4}(?:dataset|benchmark|corpus)\b/iu.test(lead) ||
      /(?:本文|我们|本研究).{0,32}(?:构建|发布|标注|建立|提出).{0,32}(?:数据集|语料库|评测集|基准库)|(?:数据集|语料库)作为首个/u.test(lead);
  }

  function documentKind(source, modes) {
    const { url, type, journal, abstract, body, headings, scholarly } = source;
    const title = source.title.replace(/[ \t]+\|[ \t]+[^\n]{1,90}$/gmu, '');
    const front = [type, title, source.pdfLabel].join('\n');
    const lead = abstract || body.slice(0, url.pdf && /^original research$/imu.test(type) ? 3800 : 2700);
    const heading = re => re.test(headings);
    const med = medical.test([front, journal, lead].join('\n'));
    const medReader = modes.some(id => ['clinical', 'biomedical', 'public_health'].includes(id));
    const nonmedicalReview = /\b(?:computer science|software|graph algorithms?|machine learning|economics|education|academic engagement|public opinion|literary theory|engineering|plant species|ecology|school students|climate change|software engineering|natural language processing)\b|软件工程|计算机|图算法|经济学|教育学|文学理论|语言学|生态学|地质学|机器学习/iu.test(title);
    const preferMedicalReview = medical.test(title) ||
      ((med || medReader) && !nonmedicalReview && !/遗传图谱|作物育种|植物育种|数量性状/u.test(title));
    const original = primaryLabel.test(type);
    const reviewOnly = /\b(?:book review|peer review|product review|code review|judicial review|retrospective (?:chart )?review|review of (?:medical|clinical|patient) records)\b|病历回顾|审稿意见|书评/iu.test(title);
    const nonpaper = /^(?:news(?: article)?|press release|blog post|editorial news|news and views|新闻|新闻报道)$/imu.test(type) ||
      (source.web && !scholarly && /^(?:news|press release|how to|tutorial)\b|新闻报道|论文解读|文献速递|指南解读|一文读懂|公开讲座|讲座通知|学术讲座|培训通知/imu.test(title));
    const displayWeb = !url.pdf && !scholarly && source.web && !original && !review.test(type) &&
      !/^(?:study protocol|protocol|methods article|lab protocol|guideline|指南|综述|病例报告)$/imu.test(type) &&
      !abstract && !/\b(?:abstract|introduction|methods and results)\b|摘要/iu.test(headings);
    // A document's own type and specific record routes outweigh incidental
    // mentions of other designs, e.g. a protocol for a review of clinical trials.
    // Reporting standards can appear in protocol journals. Prefer an
    // explicit article type over the usual document type for the domain.
    if (!nonpaper && !displayWeb && !systematic.test(front) &&
        (/^(?:consensus view|consensus statement|reporting guideline|guidelines and guidance|expert consensus|position statement)$/imu.test(type) ||
         /^(?:reporting (?:guidelines?|standards?) for |minimum information for reporting |(?:the )?[\w-]+ (?:guidelines?|statement) (?:for|on) )|(?:报告规范|报告指南|专家共识)(?:\s*\(|$)/imu.test(title) ||
         (/\b(?:reporting|explanation and elaboration|consensus)\b/iu.test(title) &&
           /\b(?:guidelines?|reporting standards?|checklist)\b/iu.test(title) &&
           !/\b(?:adherence|compliance|quality|evaluation|impact|uptake)\b/iu.test(title)))) return 'guideline_consensus';
    if (url.protocol) return 'methods_resource';
    if (url.trial) return 'clinical_study';
    if (url.guideline) return 'guideline_consensus';
    if (displayWeb || nonpaper || (url.web && !url.pdf && !original && !review.test(type) && !caseReport.test(type))) return 'general_web';
    if (/^(?:data descriptor|data paper|dataset|数据论文|数据集论文)$/imu.test(type) ||
        (url.pdf && /^\s*(?:scientific data\s+)?data descriptor\b/iu.test(source.firstPages))) return 'cs_dataset';
    if (/\b(?:this is a protocol for|this protocol (?:describes|outlines|presents)) (?:a |an |the )?(?:cochrane|systematic|scoping|randomi[sz]ed|clinical)\b/iu.test(lead)) return 'methods_resource';
    if (/^(?:protocol|study protocol|methods|methods (?:and|&) resources|research resource|methods article|methodology article|laboratory protocol|lab protocol|resource article|technical report: protocol|方案)$/imu.test(type) ||
        /^study protocol$/iu.test(source.pdfLabel) || protocol.test(title) || (url.pdf && /^resource\b.{0,260}\b(?:graphical abstract|highlights)\b/iu.test(body)) ||
        /^(?:protocol|study protocol)\s*[:|]|(?:^|:\s*| - )(?:a )?protocol\s*$/imu.test(title) ||
        /^(?:nature protocols|star protocols|bio-protocol|journal of visualized experiments)$/iu.test(journal)) return 'methods_resource';
    if (caseReport.test(front) && !systematic.test(front)) return 'case_report';
    if (/^(?:guidelines?|guidelines and guidance|clinical practice guidelines?|consensus recommendations|practice guideline|consensus statement|专家共识|指南)$/imu.test(type) ||
        (guideline.test(title) && !systematic.test(front) && !/\b(?:adherence to|compliance with|quality of|evaluation of|implementation of|appraisal of)\b|指南(?:依从性|评价|实施现状)/iu.test(title)) ||
        (med && !systematic.test(front) && (/\b(?:(?:procedural|practical) guidelines?|guidelines? \([\w.-]+ 20\d\d|guidelines? (?:\((?:[\w.-]+ ){0,2}[\w.-]+\) update|(?:19|20)\d\d)|appropriateness criteria|expert recommendations for|recommendations (?:of|from) (?:the )?(?:advisory|national|international|american|european)|recommendations for patient (?:care|follow-up)|position statement|standards? of (?:care|treatment) (?:for|in|with)|consensus approach to develop|recommendations (?:for|regarding|on) (?:the )?(?:management|diagnosis|treatment|prevention))\b/iu.test(title) ||
          /\b(?:these guidelines (?:provide|recommend|address)|this (?:guideline|consensus document|position paper) (?:provides|summari[sz]es|presents)|evidence-based recommendations are made)\b/iu.test(lead))) ||
        (heading(/^(?:recommendations?|推荐意见|核心推荐)$/imu) && /\b(?:guideline panel|strength of recommendation|we recommend)\b|推荐强度|专家组建议/iu.test(lead + '\n' + headings))) return 'guideline_consensus';
    // An age in one patient's presentation is informative, but ages
    // in trial eligibility criteria and papers about cohorts are common.
    const individual = !clinical.test(title) && /\b\d{1,3}[- ](?:year|month|day)s?[- ]old (?:[\w-]+ ){0,3}(?:male|female|man|woman|girl|boy|infant|patient|child)\b/iu.test(lead) &&
      /\b(?:present(?:ed|ing) with|referred to|admitted|diagnosed|underwent|we (?:present|report|describe))\b/iu.test(lead);
    if (!systematic.test(front) && (individual ||
        (/\bwe (?:report|describe|present) (?:one|two|three|four|five|\d{1,2}) cases? of\b/iu.test(lead) &&
          (med || /\b(?:clinical|hospital|blood group|patients?|diagnosed|cases? of (?:a |an )?(?:rare|unusual))\b/iu.test(lead))) ||
        (/\bthis case (?:describes|illustrates|highlights)\b/iu.test(lead) && (med || /\b(?:catheter|surgical|complication|surgery|symptoms?)\b/iu.test(front))) || /[一1]例.{1,24}(?:罕见病|诊疗经过|诊治体会)/u.test(title) ||
        (/\b(?:(?:a|two|three) (?:rare |unusual |unique |challenging |fatal )?cases? (?:of|with)|a rare case\b)/iu.test(title) &&
          (med || /\b(?:patient|presented|diagnosed|admitted|year[- ]old|symptoms?|diagnosis|underwent)\b/iu.test(lead))) ||
        /\b(?:(?:the authors|we) (?:present|describe|report) (?:an? )?case report|this (?:report|article) describes (?:the |a )?case|case presentation(?=:| we )|we (?:present|report|describe) (?:here )?(?:an?|the|this) (?:\w+ ){0,2}case of)\b/iu.test(lead) ||
        /\b(?:we here (?:present|report|describe) (?:a|the) (?:rare |unusual |first )?case of|this case report (?:describes|presents))\b|(?:本文|现|我们)报(?:道|告)?[一1]例|[一1]例.{1,24}(?:患者|罕见病|诊疗经过|诊治体会)/iu.test(lead) ||
        (heading(/^(?:case (?:presentation|description|report)|patient information|病例介绍|病例资料|病例报告|病历摘要)$/imu) &&
        /\b(?:patient|age[ds]?|year[- ]old|presented with|admitted)\b|患者|入院|主诉/iu.test(lead)))) return 'case_report';
    if (/文献计量|文献可视化分析|知识图谱.{0,8}研究热点|科学计量学|\bbibliometric (?:study|analysis|review)\b/iu.test(title)) return 'research_review';
    const reviewMethods = /\b(?:we (?:systematically )?searched|databases? (?:were|was) searched|literature search|we screened|pooled (?:estimates?|effects?|odds ratios?|hazard ratios?)|risk of bias|prisma|prospero)\b|检索.{0,50}(?:数据库|文献|万方|知网|PubMed)|检索(?:了|策略)|偏倚风险|合并效应/iu;
    const reviewResults = /\b(?:included studies|study selection|studies (?:met|were included|were eligible)|random[- ]effects model|eligible (?:studies|trials)|we included \d+ (?:studies|trials))\b|纳入(?:文献|研究|及排除标准|与排除标准|\s*\d+\s*(?:篇|项))|文献筛选|筛选\s*\d+\s*(?:篇|项)|最终纳入.{0,10}研究/iu;
    const synthesis = lead + '\n' + headings;
    const systematicTemplate = preferMedicalReview || (!nonmedicalReview && (modes.includes('general') || modes.includes('custom')))
      ? 'systematic_review' : 'research_review';
    if (systematic.test(front) || url.systematic || /\bsystematic (?:global )?(?:stocktake|mapping) of (?:the )?(?:literature|evidence)\b/iu.test(title) ||
        /\b(?:(?:this |our |a |the )?(?:systematic|scoping) (?:literature )?review (?:was (?:performed|conducted|undertaken)|has been (?:performed|conducted)|seeks|aims|synthesi[sz]es|investigates)|(?:conduct|carry out|perform) a (?:systematic review|meta-analysis))\b/iu.test(lead) ||
        /\b(?:in this |we (?:conducted|performed|undertook) (?:a |an )?)(?:(?:systematic|scoping|umbrella|rapid) (?:literature )?review|(?:network )?meta[- ]?analysis)\b|本(?:系统评价|荟萃分析|系统综述)/iu.test(lead) ||
        (reviewMethods.test(synthesis) && reviewResults.test(synthesis))) {
      return systematicTemplate;
    }
    const survey = /(?:\ba (?:comprehensive |systematic |critical )?survey (?:on|of)\b(?! \d)|:\s*a (?:comprehensive |framework and |taxonomy and )?survey\s*$)/imu.test(title) &&
      !/\b(?:questionnaires?|survey respondents|surveyed|participants?|households?|patients?|students?|teachers?|doctors?|physicians?|clinicians?|residents?|parents?|adults?|sample of)\b/iu.test(title + '\n' + lead);
    if (/^(?:unsolved mystery|primer)$/imu.test(type) || /(?:综述表明|本文综述|本文就.{1,45}进行综述|本文旨在综述|对.{1,32}进行了综述)/u.test(lead) ||
        /(?:研究与应用进展|研究及应用进展|诊疗进展|治疗进展|最新进展|的研究概况)(?:$|[（( ])/mu.test(title)) {
      return preferMedicalReview ? 'narrative_review' : 'research_review';
    }
    if (url.pdf && /^(?:perspective|essay|opinion|primer)$/imu.test(type)) {
      if (/\b(?:thought experiment|philosophy of|philosophical argument|theory of consciousness)\b/iu.test(title)) return 'field_philosophy';
      if (/\b(?:practical guide|step.by.step guide|guide to (?:planning|performing|designing|conducting|analy[sz]ing|using|measuring))\b/iu.test(title)) return 'methods_resource';
      if (/^perspective$/imu.test(type) && /\b(?:neuroanatomy|neurobiology|neuroscience|clinical|neurodegenerative|biomedical|therapeutic|pathogenesis)\b/iu.test(title + '\n' + source.keywords)) return 'narrative_review';
    }
    if (/^(?:perspective|essay|opinion)$/imu.test(type) &&
        /\b(?:key findings|current (?:evidence|knowledge|understanding)|we (?:summari[sz]e|highlight|review|discuss)|discussed in detail|recent advances)\b/iu.test(lead)) {
      return preferMedicalReview || /neuroscience|medicine|clinical|immunology/iu.test(journal) ? 'narrative_review' : 'research_review';
    }
    const researchOverview = /(?:本文|文章|本研究).{0,35}(?:梳理|介绍|系统阐述|回顾).{0,220}(?:研究进展|研究方向|研究现状|未来展望|发展趋势|展望未来)/u.test(lead) ||
      /\b(?:this (?:survey|overview) (?:presents|provides|covers|reviews|examines|summari[sz]es)|we (?:provide|present) (?:a|an) (?:comprehensive |systematic |critical )(?:overview|survey) of)\b/iu.test(lead);
    if (!reviewOnly && (researchOverview || /系统梳理.{0,10}文献.{0,60}(?:演变|研究进展|学术史|为主线)/u.test(lead) ||
        (med && /^(?:recent |research )?progress (?:on|in) |^an update on (?:the )?(?:status|treatment|diagnosis|management)\b/imu.test(title)) ||
        review.test(type) || review.test(source.pdfLabel) || survey || narrative.test(title) || /^(?:review|review article|mini-review)\s*:/imu.test(title) ||
        (!original && (/\b(?:this (?:article|paper) (?:critically |briefly |comprehensively )?reviews|(?:this|our) (?:mini[- ]?|narrative |critical )?review|we (?:review|synthesi[sz]e) (?:the|current|recent|evidence)|this (?:review|survey) (?:summari[sz]es|examines|discusses))\b|本文(?:对.{1,32}进行综述|综述|回顾了|系统梳理)|本综述/iu.test(lead) ||
            /^(?:nature reviews |annual review of |trends in )/iu.test(journal))))) {
      return preferMedicalReview ? 'narrative_review' : 'research_review';
    }
    const protocolSections = [
      /^(?:before you begin|materials and equipment|materials and reagents|equipment setup|实验材料|材料与试剂)$/imu,
      /^(?:step-by-step method details|procedure|reagent setup|experimental procedures|实验步骤|操作步骤)$/imu,
      /^(?:timing|troubleshooting|expected outcomes|anticipated results|关键步骤|常见问题|预期结果)$/imu
    ].filter(heading).length;
    if (protocolSections >= 2 || (trialPlan.test(lead) && !heading(resultsHeading) &&
        /\b(?:trial registration|ethics and dissemination|study protocol)\b|试验注册|研究方案/iu.test(lead + '\n' + headings))) return 'methods_resource';
    if (/\b(?:help.seeking|health literacy|public attitudes?|health disparities|community prevalence|vaccine hesitancy)\b|卫生服务利用|就医行为|健康素养/iu.test(title) &&
        /\b(?:survey|cross-sectional|community|population|questionnaire)\b|调查|问卷|社区人群/iu.test(front + '\n' + lead) &&
        !/\b(?:trial|patients?|treatment outcome)\b|临床试验|患者/iu.test(title)) return 'field_public_health';
    // The PDF reader often receives interleaved columns rather than
    // structured Methods / Results. Require both a human sample and
    // a patient-level assessment, intervention or diagnostic comparison.
    if (url.pdf && !/\b(?:animal model|in vitro|mice|rats?|protocol|population[- ]based)\b|小鼠|大鼠|细胞系|动物模型/iu.test(title)) {
      const humanSample = /\b(?:patients?|participants were|healthy controls?|neonates?|diagnosed with|medical records?|individuals with)\b|患者|患儿|临床资料|受试者|健康对照|确诊|病例组|病理诊断/iu.test(lead);
      const outcome = /\b(?:clinical data|feasibility study|diagnostic (?:accuracy|model|performance)|intervention|treatment (?:response|outcome)|patient outcomes?|survival analysis|patient groups?|compared with healthy controls?|sensitivity and specificity|receiver operating characteristic)\b|鉴别诊断|诊断价值|诊断效能|病理诊断|良恶性鉴别|预测模型|治疗效果|疗效观察|预后分析|受试者工作特征|敏感度.{0,16}特异度/iu.test(title + '\n' + lead);
      if (!/\b(?:functional connectivity|cortical activity|neural circuits?|brain networks?)\b/iu.test(title) &&
          /\bpatients?\b/iu.test(lead) && /\bhealthy controls?\b/iu.test(lead) &&
          /\b(?:diagnostic|biomarkers?|enrolled|case[- ]control|diagnosis)\b/iu.test(lead) &&
          /\b(?:disease|sclerosis|disorder|syndrome|cancer|infection|patients?)\b/iu.test(title)) return 'clinical_study';
      if (humanSample && outcome &&
          /\b(?:patients?|diagnostic|telemedicine|diabetes|clinical|disease|cancer|syndrome|sclerosis|diagnosis|intervention|heart failure|surgery)\b|鉴别|诊断|患者|患儿|病人|肿瘤|癌|心脏病|糖尿病|治疗|术后/iu.test(title)) return 'clinical_study';
    }
    // Epidemiological associations and interviews about access to care
    // remain population studies even when participants have a diagnosis.
    const patientCare = /\b(?:clinical (?:trial|outcomes?)|randomi[sz]ed|therapy|treatment|surgery|diagnostic|prognosis|drug efficacy|adverse events?)\b|疗效|临床试验|术后|手术|诊断价值/iu;
    if (!patientCare.test(title) && !/心理|情绪|抑郁|焦虑/u.test(title) && !clinical.test(type) && (
        (/\b(?:lifestyle|health behavio[u]?rs?|healthcare access|health services?|health inequality|health inequalities|healthcare utilization|population[- ]based prevalence|social determinants of health)\b|生活方式|健康行为|健康不平等|医疗服务利用|疾病负担/iu.test(title) &&
          /\b(?:participants?|cohort|population|cross[- ]sectional|incidence|survey|mortality|risk factors?|epidemiolog\w+)\b|人群|患病率|调查|队列/iu.test(front + '\n' + lead)) ||
        (/\b(?:patients?['’]?s? experiences?|self[- ]management|barriers? to care|caregivers?['’]? experiences?)\b/iu.test(title) &&
          /\b(?:interviews?|thematic analysis|qualitative|focus groups?)\b/iu.test(lead)) ||
        (/\b(?:associated with|associations? between)\b/iu.test(title) && /\b(?:cohort|year follow[- ]up|population[- ]based)\b/iu.test(title) &&
          /\b(?:blood pressure|lung function|blood glucose|body mass index|mortality|plasma|dietary)\b/iu.test(title)))) return 'field_public_health';
    if (!clinical.test(type) && !patientCare.test(title) &&
        ((/人群|居民|中老年|老年人|成年人|儿童青少年|农村老年/u.test(title) &&
          /关联性|相关性|患病|危险因素|流行特征|影响因素|风险因素|健康水平|养老|健康状况|死亡率/u.test(title) &&
          !/患者|患儿|临床|病人/u.test(title)) ||
         (/\b(?:food labell?ing|nutrition polic\w+|sugar[- ]sweetened beverages?|tobacco control|dietary intake|population health|health inequalities|health disparities)\b/iu.test(title) &&
           /\b(?:polic\w+|health|population|households?|cohort|survey)\b/iu.test(lead)))) return 'field_public_health';
    if (/\b(?:risk of|incidence of|association between)\b/iu.test(title) &&
        /\b(?:population[- ]based|mendelian randomi[sz]ation|general population|population studies|prospective cohorts?)\b/iu.test(lead) &&
        !/\b(?:patients?|treatment|therapy|randomi[sz]ed trial)\b/iu.test(title)) return 'field_public_health';
    if (isClinicalStudy({title, type, front, lead, medReader, heading})) return 'clinical_study';

    if (/\b(?:we (?:report|present|introduce)|this (?:paper|article) (?:presents|introduces|describes)) [\w-]{2,35}\s*, (?:a|an) [^.]{0,100}\b(?:method|platform|technique|toolkit|workflow|resource|open.source (?:code|software))\b/iu.test(lead) ||
        /\bwe (?:develop(?:ed)?|introduce|present) (?:a |an )?(?:[\w-]+ ){0,4}(?:tool|method|resource|software|platform) (?:named|called|termed)\b/iu.test(lead)) return 'methods_resource';
    if (/\b(?:structure prediction of (?:protein|biomolecular)|prediction of protein structures?)\b|蛋白质结构预测/iu.test(title) &&
        /\b(?:models?|neural networks?|deep learning|accuracy)\b|模型|神经网络|准确率/iu.test(title + '\n' + lead)) return 'methods_resource';
    const molecularData = /\b(?:rna[- ]seq(?:uencing)?|transcriptom(?:e|ic|ics)|genomics?|proteomics?|single[- ]cell|sequencing data)\b|基因组|转录组|单细胞测序/iu.test(title);
    const cs = modes.includes('computer_science') || /\b(?:algorithms?|computational|graphs?|shortest paths?|approximation|hardness|machine learning|computer vision|neural|tokens?|training set|benchmarks?)\b|算法|复杂度|机器学习|数据集|评测/iu.test(front + '\n' + lead);
    if (/\b(?:software|toolkit|pipeline|web server|software package)\b/iu.test(title) &&
        /\b(?:genomic|genome[- ]wide|single[- ]cell|polygenic|transcriptom\w+|protein|metabolomic|bioinformatics)\b/iu.test(front + '\n' + lead) &&
        /\b(?:developed|introduce|present|implemented|open.source|available|package)\b/iu.test(lead)) return 'methods_resource';
    // A paper introducing a named analysis tool differs from a paper
    // applying it. Require a presentation verb and an independent tool cue.
    const toolClaim = /\b(?:we (?:introduce|present|developed|develop|propose|describe)|this (?:study|paper) (?:introduces|presents)) [a-z][\w.-]{1,36}\b/iu.test(lead);
    const toolCue = /\b(?:software|toolkits?|tools?|package|pipeline|workflow|open.source|web server|framework|computational (?:approach|method)|algorithm|implementation)\b/iu.test(lead);
    const methodVenue = /^(?:nature methods|methods in ecology and evolution|methodsx|bioinformatics|bmc bioinformatics|cell reports methods|nature biotechnology)$/iu.test(journal);
    if (/\b(?:benchmarking|benchmark comparison|comparative evaluation of)\b/iu.test(title) &&
        /\b(?:benchmark|datasets?|data sets?|methods?|algorithms?|tools?)\b/iu.test(lead) && (methodVenue || molecularData || cs)) return 'cs_dataset';
    if (/\b(?:joint modeling|integrative model|integration of|deep learning)\b/iu.test(title) &&
        /\b(?:radiomics|multi[- ]omics|imaging biomarkers?)\b/iu.test(title) &&
        /\b(?:model performance|classification|prediction|algorithm|machine learning|classifier)\b/iu.test(lead)) return 'methods_resource';
    if ((methodVenue && toolClaim && (toolCue || molecularData || /[:：]/u.test(title))) ||
        (toolClaim && toolCue && /\b(?:genomes?|microscop\w+|genomics?|biological images|multi[- ]omics)\b/iu.test(title)) ||
        (/\b(?:[a-z][\w-]+ [0-9]\.[0-9]|[a-z][\w-]+: (?:an?|the) (?:new )?(?:software|tool|toolkit|pipeline|framework))\b/iu.test(title) && toolClaim && toolCue)) return 'methods_resource';
    if (molecularData && /\b(?:neurons?|brain atlas|cortical circuits?|synaptic)\b/iu.test(title) &&
        /\b(?:neuroscience|neurobiology|neuron|brain)\b/iu.test(journal)) return 'field_neuroscience';
    if (molecularData && /\b(?:sequencing|profiling|transcriptom(?:e|ics)|genomic analysis)\b|测序|转录组分析/iu.test(title) &&
        !/\b(?:method|toolkit|workflow|pipeline|algorithm|protocol)\b|方法|流程|算法/iu.test(title)) return 'field_biology';
    if (isDataPublication(title, lead, cs, source.conference)) return 'cs_dataset';
    if (/\bdata structures?\b/iu.test(title) && /\b(?:space complexity|worst.case|time complexity|succinct|asymptotic|compressed|bit[s]? per|query time|logarithmic|amorti[sz]ed)\b/iu.test(lead)) return 'cs_theory';
    if (/\b(?:proofs?|bounds?|asymptotic|logarithmic|optimal)\b/iu.test(title) &&
        /\b(?:data structures?|query complexity|amorti[sz]ed time|polynomial time)\b/iu.test(lead)) return 'cs_theory';
    if (/\b(?:qaoa|quantum circuits?|quantum computing)\b/iu.test(title) && /\b(?:quantum|hamiltonian|qubits?)\b/iu.test(lead)) return 'field_physics';
    if (cs && !/(?:图灵机|神经网络|深度学习).{0,20}(?:模型|训练|识别)|\bneural turing machine/iu.test(lead) &&
        /\b(?:turing machine|polynomial time|approximation algorithms?|approximation ratio|input sparsity time|hardness of approximation|polynomial[- ]time algorithm|query complexity|time complexity|oracle complexity|fixed[- ]point computation|np[- ]hard)\b|近似算法|多项式时间算法|计算复杂度/iu.test(title + '\n' + lead) &&
        !heading(/clinical|simulation results|benchmark|实证分析/iu)) return 'cs_theory';
    if (cs && !/\b(?:mathematics|mathematical)\b/iu.test(journal) && (/\b(?:(?:tight|optimal) (?:lower |upper )?bounds?|hardness of|approximation guarantees?|a proof of)\b|复杂度下界|近似界证明/iu.test(title) ||
        (heading(/^(?:proof (?:of|sketch)|证明|主要定理)/imu) && !heading(/benchmark|experiment|evaluation|实验|评测/iu)))) return 'cs_theory';
    if (/\b(?:method for (?:stochastic|convex|combinatorial|distributed) optimi[sz]ation|algorithms? for (?:scheduling|routing|parking|graph|sorting|clustering))\b/iu.test(title) &&
        /\b(?:algorithm|gradient|algorithmic|computational|complexity|baseline|heuristic|optimization)\b/iu.test(lead)) return 'field_computer_science';
    if (/\b(?:a (?:new |novel |rapid )?(?:method|technique|workflow|pipeline|resource|toolkit) for|methods? (?:article|paper)|resource for (?:the )?(?:analysis|study) of|batch (?:effect (?:detection and )?)?correction (?:of|in|for))\b|方法的建立与验证|方法学研究|技术流程/iu.test(title) ||
        /\bwe (?:developed|present|introduce) (?:a |an )?(?:novel |new |open-source )?(?:workflow|pipeline|toolkit|resource) (?:for|to|that)\b|我们开发了(?:一种|一套).{1,30}(?:方法|工具|流程)/iu.test(lead)) return 'methods_resource';
    if (/\bwe (?:developed|present|introduce) (?:a |an )?(?:novel |new )?method (?:for|to|that)\b/iu.test(lead) &&
        /\b(?:method|accuracy|benchmark|validation|performance|protocol|sensitivity|specificity)\b/iu.test(title)) return 'methods_resource';
    if (/\b(?:expansion microscopy|imaging method|sequencing method|single-cell analysis framework|protein structure prediction method)\b|显微成像技术|测序方法/iu.test(title) &&
        /\b(?:method|protocol|technique|resolution|workflow|imaging|approach)\b|技术|方法/iu.test(lead)) return 'methods_resource';
    if (url.filename && !original) {
      if (protocol.test(url.filename) || /^protocol(?: |$)/iu.test(url.filename)) return 'methods_resource';
      if (guideline.test(url.filename)) return 'guideline_consensus';
      if (systematic.test(url.filename)) return systematicTemplate;
      if (caseReport.test(url.filename)) return 'case_report';
      if (clinical.test(url.filename)) return 'clinical_study';
      if (narrative.test(url.filename)) return preferMedicalReview ? 'narrative_review' : 'research_review';
    }
    return '';
  }

  const manualStudy = {
    clinical_trial: 'clinical_study', diagnostic_prognostic: 'clinical_study',
    systematic_review_meta: 'systematic_review', narrative_review: 'narrative_review',
    methods_resource: 'methods_resource', basic_mechanistic: 'basic_research',
    observational: 'field_public_health', omics_high_throughput: 'field_biology',
    preclinical_translational: 'basic_research'
  };

  function detectLiteratureNoteTemplate({snapshot = {}, navigation = null, identity, templates = shared.DEFAULT_LITERATURE_NOTE_TEMPLATES} = {}) {
    const available = new Set(templates.map(item => item.id));
    const profile = shared.normalizeReaderPrompt(identity);
    const modes = shared.researcherModes(profile);
    const assigned = shared.researcherAssignment(profile).templateId;
    if (available.has(assigned)) return assigned;
    const study = snapshot.studyProfile;
    const override = study?.manuallyOverridden && manualStudy[study.primaryType];
    if (available.has(override)) return override;
    const source = documentSignals(snapshot, navigation);
    const kind = documentKind(source, modes);
    if (available.has('brain_tumor_immunity') && (!kind || ['basic_research','field_neuroscience','field_biology'].includes(kind))) {
      const lead=[source.title,source.abstract,source.body?.slice(0,1600)].join(' ');
      if (/\b(?:gliomas?|glioblastomas?|gbm|brain (?:tumou?rs?|cancer|metastases))\b|胶质(?:母细胞)?瘤|脑肿瘤/iu.test(lead) &&
          /\b(?:immun\w+|lymph\w+|t[ -]cells?|dendritic cells?|antigen\w*|microglia|macrophages?)\b|免疫|淋巴|抗原|巨噬细胞/iu.test(lead)) return 'brain_tumor_immunity';
    }
    if (available.has(kind)) return kind;
    if ((kind === 'systematic_review' || kind === 'narrative_review') && available.has('research_review')) return 'research_review';
    if (kind !== 'general_web') {
      const field = fieldSignal(source, modes);
      if (field) {
        const templateId = shared.readerIdentity(field).templateId;
        if (available.has(templateId)) return templateId;
      }
      if (available.has('basic_research') && /\b(?:mice|murine|rats?|rodents?)\b|小鼠|大鼠/iu.test(source.title) &&
          /\b(?:inflammation|treatment|cytokines?|suppressed|pathology|signall?ing)\b|炎症|病理|表达/iu.test(source.abstract || source.body.slice(0, 2700))) return 'basic_research';
    }
    return shared.suggestedResearcherTemplate(profile, '', [], templates);
  }

  return {detectLiteratureNoteTemplate};
});
