(function attach(root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  Object.assign(root.SciLLM ||= {}, api);
})(globalThis, function libraryReadingSources() {
  'use strict';

  const list = value => Array.isArray(value) ? value : [];
  const values = value => value && typeof value === 'object' ? Object.values(value) : [];
  const own = (value, key) => value != null && Object.hasOwn(value, key);
  const privateKey = /^(?:api[_-]?key|token|access[_-]?token|refresh[_-]?token|password|secret|authorization|cookie|credentials?|prompt|systemPrompt|userPrompt|reasoning|thinking|chainOfThought|url|sourceUrl|dataUrl|base64|contentHash)$/i;

  // Only final, visible fields reach this function. Do not feed HTML archives,
  // request envelopes, diagnostic messages, arbitrary JSON, or image bytes to it.
  function visible(value) {
    if (typeof value !== 'string' || !value) return '';
    return value
      .replace(/<(think(?:ing)?|reasoning|analysis|chain_of_thought|script|style|template)\b[^>]*>[\s\S]*?(?:<\/\1\s*>|$)/gi, ' ')
      .replace(/<!--[\s\S]*?(?:-->|$)|<\/?[a-z][^<>\n]*>/gi, ' ')
      .replace(/!?\[([^\[\]\n]*)\]\([^()\n]*\)/g, '$1')
      .replace(/(?:https?|file|chrome-extension|moz-extension|blob|ftp):\/\/[^\s<>"'，。；）]+|(?:mailto:|www\.)[^\s<>]+/gi, ' ')
      .replace(/data:[^\s,]{0,180},[^\s<>"']+/gi, ' ')
      .replace(/-----BEGIN [\w ]*PRIVATE KEY-----[\s\S]*?(?:-----END [\w ]*PRIVATE KEY-----|$)/gi, ' ')
      .replace(/["']?\b(?:api[_ -]?key|access[_ -]?token|refresh[_ -]?token|token|password|secret|authorization|cookie|(?:system[_ -]?|user[_ -]?)?prompt|chain[_ -]?of[_ -]?thought|reasoning|thinking)["']?\s*[:=]\s*(?:"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|[^\n,;}]+)/gi, ' ')
      .replace(/(?:\/(?:Users|home)\/|[a-z]:\\Users\\)[^\s<>"']+|\b[\w.+-]{1,128}@[\w.-]+\.[a-z]{2,}\b/gi, ' ')
      .replace(/\b(?:bearer\s+[a-z0-9._~+\/=-]+|sk-[a-z0-9_-]{8,}|gh[pousr]_[a-z0-9_]{12,}|eyJ[\w-]+\.[\w-]+\.[\w-]+)\b/gi, ' ')
      .replace(/[A-Za-z0-9+/]{120,}={0,2}/g, word => /[a-z0-9+/]/.test(word) ? ' ' : word)
      .replace(/[\u0000-\u001f\s]+/gu, ' ').trim();
  }

  function indexAssets(workspace, assets) {
    const byPath = new Map();
    for (const asset of list(assets)) {
      if (!belongs(workspace, asset) || !asset.relativePath ||
          (asset.content && !belongs(workspace, asset.content))) continue;
      const previous = byPath.get(asset.relativePath);
      if (!previous || Number(asset.revision || 0) >= Number(previous.revision || 0)) {
        byPath.set(asset.relativePath, removed(asset) ? { revision: asset.revision } : asset);
      }
    }
    return byPath;
  }

  function belongs(workspace, row) {
    return row && (!row.workspaceId || !workspace.workspaceId || row.workspaceId === workspace.workspaceId) &&
      (row.workspaceGeneration == null || workspace.workspaceGeneration == null ||
        Number(row.workspaceGeneration) === Number(workspace.workspaceGeneration));
  }

  const removed = row => !row || row.deleted || row.deletedAt || row.hidden || row.redacted;

  function collectLibraryReadingSources({ workspace = {}, assets = [], turns = [], documents = [], notes = [] } = {}) {
    if (removed(workspace) || workspace.deletionPending) return [];
    const byPath = indexAssets(workspace, assets);
    // Presence wins over a legacy value even for a saved clear or null tombstone.
    const get = (path, fallback) => byPath.has(path) ? byPath.get(path).content : fallback;
    const savedArchive = get('legacy/archive.json');
    const archive = savedArchive?.workspace && !belongs(workspace, savedArchive.workspace) ? null : savedArchive;
    const legacy = archive?.workspace || {};
    const structure = get('article/structure.json', legacy.navigation);
    const pdf = get('pdf/document.json');
    const generic = get('reading/web-page.json');
    const sources = [], seen = new Map(), translations = new Map(), originals = new Map();

    function add(scopes, raw, label) {
      const text = visible(raw);
      if (!text) return;
      for (const scope of Array.isArray(scopes) ? scopes : [scopes]) {
        if (!seen.has(scope)) seen.set(scope, new Set());
        const found = seen.get(scope);
        if (found.has(text)) continue;
        found.add(text);
        sources.push({ scope, text, label });
      }
    }

    // Schema atoms are plain strings, editable {value, humanReviewed} cells,
    // or named {text} entries. Arrays here are field lists, not subtrees.
    function cells(scopes, input, label) {
      for (const cell of Array.isArray(input) ? input : [input]) {
        const value = typeof cell === 'object' && cell ? cell.value ?? cell.text : cell;
        add(scopes, typeof value === 'number' && Number.isFinite(value) ? String(value) : value, label);
      }
    }

    function fields(scopes, row, keys, label) {
      if (!row || typeof row !== 'object') return;
      for (const key of keys) if (own(row, key)) cells(scopes, row[key], label);
    }

    function outline(root) {
      const pending = list(root?.nodes || root).slice().reverse();
      const visited = new Set();
      while (pending.length) {
        const node = pending.pop();
        if (!node || visited.has(node)) continue;
        visited.add(node);
        fields('navigation', node, ['title', 'displayTitle', 'translatedTitle', 'heading', 'summary', 'keyPoints'], '大纲');
        for (const p of list(node.paragraphs)) paragraphSummary(p);
        const children = list(node.children || node.items);
        for (let i = children.length - 1; i >= 0; i--) pending.push(children[i]);
      }
    }

    function paragraphSummary(p) {
      fields('navigation', p, ['summary', 'summaryZh', 'keyPoints', 'mainIdea', 'conclusion', 'title'], '段落摘要');
    }

    function paragraph(p) {
      if (typeof p === 'string') return add('fulltext', p, '正文');
      if (!p) return;
      if (p.paragraphId && typeof p.text === 'string') originals.set(p.paragraphId, p.text);
      const headings = [p.sectionTitle, p.displaySectionTitle, ...list(p.sectionPath),
        ...list(p.headingPath).map(item => item?.title || item)];
      cells('navigation', headings, '章节标题');
      const heading = [p.sectionKind, ...headings].filter(v => typeof v === 'string').join(' ');
      const scopes = ['fulltext'];
      if (/\b(?:abstract|summary)\b|摘要|概要/iu.test(heading)) scopes.push('abstract');
      if (/\b(?:methods?|methodology|experimental\s+procedures?)\b|方法|实验步骤/iu.test(heading)) scopes.push('method');
      if (/^(?:figure|table)-caption$/.test(p.recordType)) scopes.push('caption', 'figures');
      fields(scopes, p, ['text', 'displayText', 'translatedText'], '正文');
      paragraphSummary(p);
    }

    function navigation() {
      const analysis = get('analysis/full-analysis.json', legacy);
      const paragraphs = get('article/paragraphs.json', { paragraphs: analysis?.preparedStudy?.paragraphs ??
        analysis?.llm?.paragraphs ?? structure?.paragraphs ?? legacy.paragraphs });
      outline(structure);
      outline(pdf?.outline);
      outline(analysis?.reviewOutline);
      for (const pair of list(analysis?.sectionOutlines)) outline(Array.isArray(pair) ? pair[1] : pair);
      for (const p of list(analysis?.paragraphSummaries)) paragraphSummary(p);
      const ui = get('ui/state.json', legacy.uiState || { sidePanel: legacy.sidePanelUiState });
      for (const pair of list(ui?.sidePanel?.outlineTitleTranslations || ui?.outlineTitleTranslations)) {
        if (Array.isArray(pair)) cells('navigation', [pair[2], pair[3]], '大纲译文');
      }
      for (const p of list(paragraphs?.paragraphs)) paragraph(p);
      for (const p of list(paragraphs?.captionRecords)) add(['caption', 'figures'], p?.text, '图表注释');
      for (const p of list(pdf?.paragraphs)) paragraph(p);
      if (!seen.has('fulltext')) add('fulltext', pdf?.markdown, 'PDF 全文');
      for (const page of list(pdf?.pages)) fields('fulltext', page, ['text', 'markdown'], 'PDF 正文');
      const snapshot = generic?.pageSnapshot ?? generic?.snapshot;
      for (const block of list(snapshot?.blocks)) paragraph(block);
      outline(snapshot?.outline);
      for (const source of [structure, pdf, get('article/bibliography.json'), get('pdf/bibliography.json')]) {
        fields(['abstract', 'navigation'], source, ['abstract', 'abstractSections'], '摘要');
      }
      for (const row of values(get('translations/body.json', legacy.bodyTranslations)?.translations)) {
        fields(['navigation', 'fulltext'], row, ['sourceText', 'translatedText'], '双语阅读');
        if (row?.sourceText && row.translatedText) translations.set(row.sourceText, row.translatedText);
      }
      const glossary = get('annotations/abbreviations.json', legacy.abbreviations);
      for (const rows of [glossary?.entries, glossary?.manualEntries, glossary?.translations]) {
        for (const item of values(rows)) fields('navigation', item,
          ['abbreviation', 'fullName', 'meaningZh', 'definitionZh', 'definition', 'translation', 'translatedText'], '缩写');
      }
      const raw = analysis?.llm?.rawAnalysis || analysis?.rawAnalysis;
      for (const annotation of list(raw?.annotations)) mark(annotation);
      const ledger = own(analysis, 'ledger') ? analysis.ledger : raw?.ledger;
      for (const rows of [ledger?.relationSummaries, ledger?.reviewWarnings, ledger?.auditItems]) {
        for (const item of list(rows)) fields(['navigation', 'highlights'], item,
          ['labelZh', 'reasonZh', 'messageZh', 'searchTerms'], '证据分析');
      }
    }

    function mark(item) {
      if (removed(item) || !belongs(workspace, item)) return;
      const scope = ['highlights', 'annotations'];
      add(scope, translations.get(item.fullQuote || item.quote || item.sourceText), '摘句译文');
      fields(scope, item, ['fullQuote', 'quote', 'originalText', 'sourceText', 'translatedText', 'translation',
        'translatedQuote', 'quoteZh', 'categoryName', 'sectionTitle', 'reasonZh', 'reason_zh'], '摘句与高亮');
      add(scope, item?.categorySnapshot?.name, '高亮类别');
      fields(['remarks', 'notes', 'highlights'], item, ['note', 'remark', 'comment'], '正文备注');
      for (const category of [item, ...list(item?.categories)]) {
        fields(scope, category, ['reasonZh', 'name', 'translation', 'translatedText'], '摘句分析');
        for (const span of list(category?.supportSpans)) fields(scope, span, ['quote', 'translation'], '支持原文');
        for (const slot of list(category?.slots)) fields(scope, slot, ['name', 'value'], '摘句要点');
      }
    }

    function annotations() {
      const highlights = get('annotations/highlights.json', legacy);
      const docId = structure?.documentId || archive?.documentId;
      const matched = list(documents).filter(doc => belongs(workspace, doc) &&
        (!doc.paperWorkspaceId || !workspace.workspaceId || doc.paperWorkspaceId === workspace.workspaceId) &&
        (!docId || !doc.documentId || doc.documentId === docId));
      const manual = matched.length ? matched.flatMap(doc => list(doc.annotations))
        : list(highlights?.annotations ?? (!byPath.has('annotations/highlights.json') && archive?.documentRecord?.annotations));
      for (const item of [...manual, ...list(generic?.annotations)]) mark(item);
      const distribution = highlights?.highlightDistribution;
      const authoritative = matched.length || own(highlights, 'annotations') || own(archive?.documentRecord, 'annotations');
      const live = new Map(manual.filter(item => !removed(item) && (item.annotationId || item.id))
        .map(item => [item.annotationId || item.id, item]));
      const occurrence = item => {
        if (removed(item)) return;
        if (authoritative && item.source === 'manual') {
          const current = live.get(item.annotationId || item.id);
          if (current?.quote && current.quote === (item.fullQuote || item.quote)) {
            fields(['highlights', 'annotations'], item, ['translatedText', 'translation', 'translatedQuote', 'quoteZh'], '摘句译文');
          }
          return;
        }
        // Old automatic excerpts saved a 240-character prefix. A range is
        // useful only when its saved prefix still matches the same paragraph.
        if (!item.fullQuote && item.quote?.length === 240 && ['llm', 'regex'].includes(item.source)) {
          const original = originals.get(item.paragraphId), start = item.sourceStart, end = item.sourceEnd;
          if (original && Number.isInteger(start) && Number.isInteger(end) &&
              start >= 0 && end - start > 240 && end <= original.length) {
            const quote = original.slice(start, end);
            if (quote.startsWith(item.quote)) return mark({ ...item, fullQuote: quote });
          }
        }
        mark(item);
      };
      for (const row of list(distribution?.rows)) {
        for (const cell of values(row?.cells)) {
          const groups = own(cell, 'items') ? [cell] : values(cell?.sources);
          for (const group of groups) for (const item of list(group?.items)) occurrence(item);
        }
      }
      for (const item of list(distribution?.unresolved)) occurrence(item);
      const paragraphNotes = get('annotations/paragraph-notes.json', { notes: legacy.paragraphNotes });
      for (const item of list(paragraphNotes?.notes)) {
        if (removed(item)) continue;
        fields(['notes', 'remarks', 'navigation'], item, ['note', 'text', 'value'], '段落笔记');
      }
    }

    function literature(entry) {
      if (removed(entry) || !belongs(workspace, entry)) return;
      if (typeof entry === 'string') return add('notes', entry, '文献笔记');
      // Keys in these two maps are user-defined template and field IDs.
      for (const [id, template] of Object.entries(entry.valuesByTemplate || {})) {
        if (privateKey.test(id) || !template || typeof template !== 'object') continue;
        for (const [key, value] of Object.entries(template)) {
          if (!privateKey.test(key)) cells('notes', value, '文献笔记');
        }
      }
      fields('notes', entry, ['note', 'text', 'markdown'], '文献笔记');
      for (const field of list(entry.fields)) {
        if (!privateKey.test(field?.id || field?.key)) fields('notes', field, ['label', 'value', 'text'], '笔记字段');
      }
    }

    function conversation(row, panel = false) {
      if (removed(row) || !belongs(workspace, row)) return;
      const turn = row.content && typeof row.content === 'object' && !Array.isArray(row.content) ? row.content : row;
      if (removed(turn) || !belongs(workspace, turn)) return;
      for (const part of [row, turn]) {
        if ((part.role && !['user', 'assistant', 'reader'].includes(part.role)) ||
            /reason|think|analysis|tool|system|prompt/i.test(part.type || part.kind || '')) return;
      }
      const scope = panel ? ['chat', 'figures'] : 'chat';
      const label = panel ? 'Panel 追问' : '问答';
      fields(scope, turn, ['question', 'selectedPassage', 'readerCorrection'], label);
      add(scope, turn.readingQuote?.text, '问答引用');
      fields(scope, turn.selectionEvidence, ['quote', 'selectedText', 'text'], '选区原文');
      for (const file of list(turn.attachments)) {
        add(scope, file?.name, '问答附件');
        if (file?.kind !== 'image') fields(scope, file, ['text'], '问答附件');
        fields(scope, file, ['caption', 'altText'], '问答附件');
      }
      if (turn.errorCode === 'WEB_SEARCH_GROUNDING_MISSING') return;
      fields(scope, turn, ['answer', 'summary'], label);
      if (typeof turn.content === 'string') add(scope, turn.content, label);
      for (const block of list(turn.answerBlocks)) {
        if (block?.hidden || /reason|think|analysis|tool|system|prompt/i.test(block?.type || block?.kind || '')) continue;
        fields(scope, block, ['markdown', 'text'], label);
      }
      const dialogue = turn.agentDialogue;
      for (const interaction of [...list(dialogue?.previous), dialogue?.interaction]) {
        for (const question of list(interaction?.questions)) {
          // The validated Agent clarification card is shown directly to the reader.
          fields(scope, question, ['heading', 'prompt'], '问答澄清');
          for (const option of list(question?.options)) fields(scope, option, ['label', 'description'], '问答选项');
        }
        for (const reply of list(interaction?.responses)) add(scope, reply?.text, '问答补充');
      }
    }

    function chat() {
      const current = new Map();
      function accept(row) {
        if (!belongs(workspace, row)) return;
        current.set(row.turnId || row, row);
      }
      for (const row of list(get('chat/index.json', legacy.chat)?.turns)) accept(row);
      for (const row of list(generic?.turns)) accept(row);
      for (const row of list(turns)) accept(row);
      for (const row of current.values()) conversation(row);
    }

    const panelKeys = ['panel', 'panelId', 'displayName', 'purpose', 'evidenceType', 'directObservation',
      'experimentalMethods', 'statisticalMethods', 'methods', 'comparison', 'phenotypeName', 'design',
      'localInference', 'contribution', 'observation', 'conclusion', 'method', 'result', 'interpretation', 'limitation'];
    const overviewKeys = ['figureQuestion', 'displayName', 'coreConclusion', 'claimBoundary', 'authorAssembly',
      'remainingQuestion', 'qualitativeQuantitativeLink', 'negativeResultValue', 'paperArgumentRole',
      'deepAuthorStrategy', 'alternativeExplanations', 'missingLinksIfPanelRemoved', 'summary', 'question', 'conclusion'];
    const evidenceKeys = ['displayName', 'title', 'groupGoal', 'groupConclusion', 'upstreamContext', 'established',
      'handoff', 'evidenceLevel', 'transitionToNext', 'fromGroup', 'toGroup', 'nextGoal', 'relationType', 'bridge',
      'method', 'observation', 'conclusion', 'limitation', 'contribution', 'purpose', 'design', 'comparison'];

    function panelData(item) {
      fields('figures', item, panelKeys, 'Panel 解读');
      fields(['figures', 'notes'], item, ['note', 'notes'], 'Panel 笔记');
      for (const custom of list(item?.extraction?.custom)) fields('figures', custom, ['label', 'value'], '自定义提取');
    }

    function figureAnalysis(result) {
      if (!result) return;
      if (typeof result === 'string') return add('figures', result, '图解');
      fields('figures', result, overviewKeys, '图解');
      fields(['figures', 'notes'], result, ['note', 'notes'], '图解笔记');
      for (const custom of list(result.extraction?.custom)) fields('figures', custom, ['label', 'value'], '自定义提取');
      for (const p of values(result.panels)) panelData(p);
      for (const group of [result.evidenceBlocks, result.panelGroups, result.argumentChain, result.logicBridges]) {
        for (const step of values(group)) fields('figures', step, evidenceKeys, '图解证据');
      }
    }

    function figure(f) {
      if (removed(f) || !belongs(workspace, f)) return;
      fields('figures', f, ['figureLabel', 'label', 'figureTitle', 'sourceTitle', 'title'], '图表');
      const captions = ['caption', 'figures'];
      fields(captions, f, ['caption', 'captionText', 'legend', 'translatedCaption'], '图注');
      if (!byPath.has('pdf/figure-caption/' + f.figureId + '.json')) cells(captions, f.userCaption, '用户图注');
      for (const block of list(f.captionBlocks)) {
        if (typeof block === 'string') add(captions, block, '图注');
        else fields(captions, block, ['text', 'caption', 'translatedText'], '图注');
      }
      for (const p of list(f.panelHints)) fields('figures', p, ['panel', 'panelId', 'label', 'text', 'caption'], 'Panel 图注');
      figureAnalysis(f);
      figureAnalysis(f.overview);
      figureAnalysis(f.analysis);
      // Prefer the projected manual edits. The sidebar can also show partial
      // analyses. Their private checkpoint and retry envelopes stay out.
      figureAnalysis((own(f, 'standard') ? f.standard : f.modelStandard) || f.pendingStandard);
      figureAnalysis((own(f, 'deep') ? f.deep : f.modelDeep) || f.pendingDeep);
      for (const p of values(f.panelAnalyses)) panelData(p);
      for (const followup of values(f.panelFollowups)) conversation(followup, true);
      for (const history of values(f.panelFollowupHistories)) {
        for (const row of list(history)) conversation(row, true);
      }
    }

    function reasoningMap(map) {
      if (!belongs(workspace, map)) return;
      const meta = map.meta || map;
      fields('figures', meta, ['title', 'researchBackground', 'backgroundItems', 'scientificQuestions',
        'scientificQuestion', 'centralScientificQuestion', 'innovationPoints', 'limitationPoints', 'researchLogic',
        'overallThesis', 'finalConclusions', 'mechanismChain', 'claimBoundary', 'summary'], '研究逻辑');
      const logic = meta.researchLogic;
      for (const point of [...list(logic?.atomicEvidence), ...list(logic?.questionTrace?.bridge),
        logic?.questionTrace?.coreQuestion, ...list(logic?.progression)]) {
        fields('figures', point, ['statement', 'text', 'authorWording', 'hypothesis', 'test', 'result',
          'warrantedConclusion', 'remainingGap'], '研究问题与证据');
      }
      for (const group of [map.steps, map.links, map.nodes, map.edges, meta.mechanismEdges,
        map.dominoChain, map.supplementalSupport]) {
        for (const step of values(group)) {
          if (removed(step)) continue;
          fields('figures', step, ['figureLabel', 'questionItems', 'proofItems', 'label', 'boundary', 'transition',
            'evidenceBoundary', 'question', 'role', 'claim', 'condition', 'interpretation', 'explanation', ...evidenceKeys], '机制与跨图证据');
          fields(['figures', 'notes'], step, ['notes', 'note'], '机制图笔记');
          for (const group of [step.evidenceGroups, step.supplementalEvidence, step.panelEvidence]) {
            for (const proof of values(group)) fields('figures', proof, ['label', 'value', 'text', ...evidenceKeys], '跨图证据');
          }
        }
      }
    }

    function figures() {
      const inventory = get('figures/inventory.json', { ...legacy.figureWorkspace,
        figures: legacy.figureWorkspace?.figures ?? legacy.figures });
      const draft = get('figures/workspace-draft.json', inventory?.draft ??
        (byPath.has('figures/inventory.json') ? null : legacy.figureWorkspaceDraft));
      const manifest = get('pdf/figures/manifest.json', pdf?.pdfFigureManifest);
      for (const f of list(manifest?.figures)) figure(f);
      for (const f of values(inventory?.figures ?? inventory?.items)) figure(f);
      for (const f of values(inventory?.historicalFigures)) figure(f);
      if (belongs(workspace, draft) && (!draft.binding || belongs(workspace, draft.binding))) {
        for (const f of values(draft.figures)) figure(f);
        reasoningMap(draft.meta);
        reasoningMap(draft.mechanismChain);
      }
      const cross = inventory?.crossFigureLogic ?? (!byPath.has('figures/inventory.json') && legacy.crossFigureLogic);
      reasoningMap(cross?.result || cross);
      for (const map of list(get('logic-maps/index.json', legacy.logicMaps)?.maps)) add('figures', map?.title, '逻辑图');
      function supplemental(material) {
        if (removed(material) || !belongs(workspace, material)) return;
        fields('figures', material, ['title', 'label', 'description'], '补充材料');
        if (material.caption || material.captionText || material.captionBlocks) figure(material);
        for (const f of values(material?.figures || material?.items)) figure(f);
      }
      for (const material of list(inventory?.supplemental?.materials)) supplemental(material);
      for (const f of values(inventory?.supplemental?.figures)) figure(f);
      const documentHash = structure?.documentHash || pdf?.originalDocumentHash || archive?.documentHash;
      for (const [path, asset] of byPath) {
        if (/^figures\/supplemental\/[^/]+\.json$/.test(path)) {
          supplemental(asset.content);
          for (const material of list(asset.content?.materials)) supplemental(material);
        }
        if (/^pdf\/figure-caption\/[^/]+\.json$/.test(path)) {
          const caption = asset.content;
          if (documentHash && caption?.version === 'pdf-figure-user-caption-v1' && caption.confirmed === true &&
              !caption.cleared && caption.documentHash === documentHash && path === 'pdf/figure-caption/' + caption.figureId + '.json') {
            add(['figures', 'caption'], caption.text, '用户图注');
          }
        }
        if (/^logic-maps\/[^/]+\.json$/.test(path)) reasoningMap(asset.content);
      }
      for (const record of list(get('annotations/figure-images.json', legacy.figureAnnotations)?.records)) {
        for (const object of list(record?.objects)) {
          if (object?.type === 'text') add('figures', object.text, '图中标注');
        }
      }
    }

    navigation();
    annotations();
    chat();
    figures();
    literature(generic?.notes);
    literature(get('annotations/literature-note.json', legacy.literatureNote));
    for (const note of list(notes)) literature(note);
    return sources;
  }

  return { collectLibraryReadingSources };
});
