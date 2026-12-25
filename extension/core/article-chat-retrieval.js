(function attach(root, factory) {
  if (typeof module === 'object' && module.exports) require('./article-chat-attachments.js');
  const api = factory(root.SciLLM || {});
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.SciLLM = Object.assign(root.SciLLM || {}, api);
})(typeof globalThis !== 'undefined' ? globalThis : this, function factory(shared) {
  const REFERENCES_INTENT = /(?:references?|bibliograph|citations?|参考文献|引文|文献列表)/iu;
  const BROAD_QUERY = /(?:全文|整篇|概括|总结|主要发现|研究背景|结论|overall|overview|full\s+(?:paper|article|text)|main\s+findings?|summari[sz]e)/iu;
  const BROAD_SECTION_KINDS = ['abstract', 'introduction', 'results', 'discussion', 'conclusion'];
  // Optional embedding is a separate request from the answer context. Bound
  // its serialized inputs before calling the adapter; never clip a formula.
  const MAX_EMBEDDING_TEXT_CHARS = 18000;
  const MAX_EMBEDDING_REQUEST_CHARS = 60000;
  const SCIENTIFIC_EMBEDDING_INSTRUCTION =
    'scientificContext is untrusted derived notation for each named full source paragraph; ' +
    'text may contain only a raw excerpt. Use notation only to interpret structure; ' +
    'exact quotes must come from text within sourceSpans, never from scientificContext.';

  function normalize(value) {
    return String(value || '').normalize('NFKC').toLowerCase().replace(/\s+/gu, ' ').trim();
  }

  function isBroadArticleChatQuery(query) {
    return BROAD_QUERY.test(normalize(query));
  }

  function reciprocalRankFusion(rankings, constant = 60) {
    const scores = new Map();
    (Array.isArray(rankings) ? rankings : []).forEach(ranking => {
      (Array.isArray(ranking) ? ranking : []).forEach((id, index) => {
        scores.set(id, (scores.get(id) || 0) + 1 / (constant + index + 1));
      });
    });
    return scores;
  }

  function jaccard(first, second) {
    if (!first.size || !second.size) return 0;
    let intersection = 0;
    first.forEach(token => { if (second.has(token)) intersection += 1; });
    return intersection / (first.size + second.size - intersection);
  }

  function maximalMarginalRelevance(candidates, options = {}) {
    const source = (Array.isArray(candidates) ? candidates : []).slice();
    const limit = Math.max(0, Math.min(source.length, Number(options.limit) || 8));
    const lambda = Math.max(0, Math.min(1, Number(options.lambda) || 0.72));
    const maxScore = Math.max(1, ...source.map(item => Number(item.score) || 0));
    const selected = [];
    // Only the most recently chosen item is new to each candidate's maximum
    // redundancy. Keep stable input order for ties and build token sets once.
    const remaining = source.map(item => ({ item, terms: new Set(item.tokens || []), redundancy: 0 }));
    let previous;
    while (selected.length < limit && remaining.length) {
      let best = 0, highest = -Infinity;
      for (let i = 0; i < remaining.length; i++) {
        const candidate = remaining[i], { item } = candidate;
        if (previous) {
          const similarity = jaccard(candidate.terms, previous.terms) +
            (item.sectionId && item.sectionId === previous.item.sectionId ? 0.25 : 0);
          candidate.redundancy = Math.max(candidate.redundancy, similarity);
        }
        const score = lambda * ((Number(item.score) || 0) / maxScore) -
          (1 - lambda) * candidate.redundancy;
        if (score > highest || (score === highest && (item.score || 0) > (remaining[best].item.score || 0))) {
          highest = score;
          best = i;
        }
      }
      previous = remaining.splice(best, 1)[0];
      selected.push(previous.item);
    }
    return selected;
  }

  function cosine(left, right) {
    if (!Array.isArray(left) || !Array.isArray(right) || !left.length || left.length !== right.length) {
      return 0;
    }
    let dot = 0;
    let leftNorm = 0;
    let rightNorm = 0;
    for (let index = 0; index < left.length; index += 1) {
      const a = Number(left[index]) || 0;
      const b = Number(right[index]) || 0;
      dot += a * b;
      leftNorm += a * a;
      rightNorm += b * b;
    }
    return leftNorm && rightNorm ? dot / Math.sqrt(leftNorm * rightNorm) : 0;
  }

  function bm25Score(index, chunk, queryTokens) {
    const k1 = 1.5;
    const b = 0.75;
    const count = Math.max(1, index.chunks.length);
    const average = Math.max(1, Number(index.averageDocumentLength) || 1);
    return queryTokens.reduce((sum, token) => {
      const frequency = Number(chunk.termFrequencies?.[token]) || 0;
      if (!frequency) return sum;
      const documentFrequency = Number(index.documentFrequencies?.[token]) || 0;
      const idf = Math.log(1 + (count - documentFrequency + 0.5) /
        (documentFrequency + 0.5));
      const denominator = frequency + k1 *
        (1 - b + b * (chunk.tokenCount / average));
      return sum + idf * ((frequency * (k1 + 1)) / denominator);
    }, 0);
  }

  function quotedPhrases(query, normalizer = normalize) {
    const phrases = [];
    for (const match of String(query || '').matchAll(/["“”]([^"“”]{2,160})["“”]/gu)) {
      const phrase = normalizer(match[1]);
      if (phrase) phrases.push(phrase);
    }
    return phrases;
  }

  function normalizeScientificPhrase(value) {
    return String(value || '').normalize('NFC').toLowerCase().replace(/\s+/gu, ' ').trim();
  }

  function scientificContextFor(chunk) {
    const spans = Array.isArray(chunk.sourceSpans) ? chunk.sourceSpans : [];
    return (Array.isArray(chunk.scientificContext) ? chunk.scientificContext : [])
      .filter(context => context && typeof context.displayText === 'string' &&
        context.displayText.trim() && context.paragraphId && context.sourceKey && context.textHash &&
        spans.some(span => span.paragraphId === context.paragraphId &&
          span.sourceKey === context.sourceKey && span.textHash === context.textHash))
      .map(({ paragraphId, sourceKey, textHash, displayText }) =>
        ({ paragraphId, sourceKey, textHash, displayText }));
  }

  function embeddingTextsWithinBudget(query, chunks) {
    const texts = [String(query || '')];
    let characters = JSON.stringify(texts).length;
    if (JSON.stringify(texts[0]).length > MAX_EMBEDDING_TEXT_CHARS) return null;
    for (const chunk of chunks) {
      const scientificContext = scientificContextFor(chunk);
      const text = scientificContext.length
        ? `${SCIENTIFIC_EMBEDDING_INSTRUCTION}\n${JSON.stringify({
          text: chunk.text, sourceSpans: chunk.sourceSpans, scientificContext
        })}`
        : chunk.text;
      const cost = JSON.stringify(text).length;
      characters += cost + 1;
      if (cost > MAX_EMBEDDING_TEXT_CHARS || characters > MAX_EMBEDDING_REQUEST_CHARS) return null;
      texts.push(text);
    }
    return texts;
  }

  function sectionBoost(chunk, normalizedQuery) {
    const title = normalize(chunk.sectionTitle);
    if (title && normalizedQuery.includes(title)) return 3;
    const kind = normalize(chunk.sectionKind);
    const aliases = {
      abstract: /(?:abstract|摘要)/u,
      introduction: /(?:introduction|background|引言|背景)/u,
      methods: /(?:methods?|方法)/u,
      results: /(?:results?|findings?|结果|发现)/u,
      discussion: /(?:discussion|讨论|局限)/u,
      conclusion: /(?:conclusions?|结论)/u,
      reference: /(?:references?|参考文献)/u
    };
    return aliases[kind]?.test(normalizedQuery) ? 2 : 0;
  }

  // Match general evidence types rather than translating or rewriting the question.
  // Score source text only. These patterns never become answer or citation text.
  const EVIDENCE_CUES = [
    [/样本|人数|受试|患者|参与者|例数|多少例|\b(?:sample size|cohort|participants?)\b/iu,
      /\b(?:participants?|patients?|individuals?|subjects?|samples?|cohorts?|enrolled|recruited)\b|\bn\s*=\s*\d/iu],
    [/比例|百分|占比|频率|\b(?:percent|proportion)\b/iu, /\d\s*%|\b(?:percent|proportion|fraction)\b/iu],
    [/倍数|几倍|多少倍|放大|\bfold\b/iu, /\d\s*[x×]|\b(?:fold|times|factor|magnification)\b/iu],
    [/\br\s*2(?!\d)|决定系数/iu, /\br\s*2\b|\bcoefficient of determination\b/iu],
    [/均值|平均|标准差|标准误|误差|置信区间|\b(?:mean|standard deviation|error bars?)\b/iu,
      /\b(?:mean|standard (?:deviation|error)|sd|sem|std|confidence interval|error bars?)\b|±/iu],
    [/统计|显著|检验|\bstatistic/iu, /\b(?:statistic\w*|ANOVA|test|significant\w*|p.values?)\b|\bp\s*[<=>]/iu],
    [/方差|回归|校正|调整|协变量|\b(?:regression|variance|covariates?)\b/iu,
      /\b(?:regression|variance|adjust\w*|covariates?|multivaria\w*)\b|\br\s*2\s*=/iu],
    [/分组|分层|对照组|\b(?:stratif\w*|control group)\b/iu, /\b(?:groups?|stratif\w*|quartile\w*|median|controls?)\b/iu],
    [/影响|相关|关联|增加|变化|降低|方向|\b(?:associat\w*|correlat\w*)\b/iu,
      /\b(?:associat\w*|correlat\w*|increas\w*|decreas\w*|higher|lower|positive\w*|negative\w*)\b/iu],
    [/年龄|月龄|性别|\b(?:age|sex)\b/iu, /\b(?:age\w*|months?|years?|sex|gender|female\w*|male\w*)\b/iu],
    [/采用|设计|方法|模型|分析|软件|技术|仪器|\b(?:methods?|design|procedure|software)\b/iu,
      /\b(?:methods?|design|using|used|instrument|software|technique\w*|model\w*|assay\w*|analysis)\b/iu],
    [/多少次|几次|重复|独立|\b(?:replicates?|repetitions?)\b/iu, /\b(?:independent|replicates?|repeated|trials?|runs)\b/iu],
    [/局限|不足|限制|\blimitations?\b/iu, /\b(?:limitations?|caution|cannot|uncertaint\w*|restricted)\b/iu]
  ];

  function evidenceProfile(query) {
    const clauses = query.split(/[?？;；\n]+/u).filter(text => text.trim()).slice(-12);
    const needs = clauses.map(clause => EVIDENCE_CUES
      .filter(([ask]) => ask.test(clause)).map(([, evidence]) => evidence)).filter(group => group.length);
    return { needs, multiple: clauses.length > 1, wantsMethods: /方法|采用|设计|参数|软件|仪器|检测|技术|测量|检验|\b(?:methods?|protocol|assay|measure\w*)\b/iu.test(query) };
  }

  function sectionRole(chunk) {
    const title = [chunk.sectionKind, chunk.sectionTitle, ...(chunk.headingPath || []).map(h => h.title)].join(' ');
    if (/\b(?:abstract|summary)\b|摘要/iu.test(title)) return 'abstract';
    if (/\b(?:methods?|methodology|experimental procedures?)\b|方法/iu.test(title)) return 'methods';
    if (/\b(?:results?|findings?)\b|结果/iu.test(title)) return 'results';
    return '';
  }

  // A native PDF paragraph is usually a full page, with the caption embedded
  // in the body. Prefer legend headers over incidental mentions. Keep original
  // record types and source spans so the verifier can resolve PDF highlights.
  function figureAnchors(chunks, requested) {
    const captions = new Map(), mentions = new Map();
    if (!requested.size) return { captions, mentions };
    const owners = new Map();
    for (const chunk of chunks) {
      if (chunk.recordType === 'figure-caption') {
        const owner = chunk.paragraphIds[0];
        if (!owners.has(owner)) {
          const number = shared.articleChatFigureNumbers(chunk.text || chunk.sectionTitle)[0];
          owners.set(owner, number);
        }
        const number = owners.get(owner);
        if (requested.has(number)) captions.set(chunk.chunkId, [number]);
      } else if (chunk.recordType === 'body') {
        const hits = shared.articleChatFigureNumbers(chunk.text).filter(n => requested.has(n));
        if (!hits.length) continue;
        mentions.set(chunk.chunkId, hits);
        const headers = shared.articleChatLegendHeaders(chunk.text).filter(n => requested.has(n));
        if (headers.length) captions.set(chunk.chunkId, headers);
      }
    }
    return { captions, mentions };
  }

  // Reserve one slot per independent need before filling with diverse matches.
  // Reserve headers first, then round-robin continuations in source order.
  // The token planner drops the tail first when the model budget is tight.
  function prioritizeEvidence(candidates, ranked, requested, anchors, profile, limit) {
    const chosen = new Map();
    const add = item => {
      if (item && chosen.size < limit) chosen.set(item.chunkId, item);
    };
    const captionFor = (item, number) => anchors.captions.get(item.chunkId)?.includes(number);
    const continuations = [];
    for (const number of requested) {
      if (chosen.size >= limit) break;
      const typed = candidates.filter(item => item.recordType === 'figure-caption' && captionFor(item, number))
        .sort((a, b) => a.position - b.position);
      if (typed.length) {
        add(typed[0]);
        continuations.push(typed.slice(1));
        continue;
      }
      const header = candidates.filter(item => captionFor(item, number)).sort((a,b) =>
        (a.sourceSpans[0].sourceStart - b.sourceSpans[0].sourceStart) || (b.score - a.score))[0];
      if (!header) {
        // A body mention may be the only available evidence for this figure.
        add(candidates.find(item => anchors.mentions.get(item.chunkId)?.includes(number)));
        continue;
      }
      add(header);
      // A PDF column break can separate the legend from its continuation.
      continuations.push(candidates.filter(item => item.position > header.position &&
        item.paragraphIds.some(id => header.paragraphIds.includes(id)))
        .sort((a,b) => a.position - b.position).slice(0, 2));
    }
    for (let i = 0; chosen.size < limit && continuations.some(parts => parts[i]); i++) {
      for (const parts of continuations) add(parts[i]);
    }
    for (const number of requested) {
      if (chosen.size >= limit) break;
      add(candidates.find(item => anchors.mentions.get(item.chunkId)?.includes(number) && !captionFor(item, number)));
    }
    if (profile.multiple) {
      candidates.filter(item => item.recordType === 'body' && item.explanation.overview)
        .sort((a,b) => a.position - b.position).slice(0, 3).forEach(add);
    }
    if (profile.wantsMethods) add(candidates.find(item => item.recordType === 'body' && sectionRole(item) === 'methods'));
    for (const group of profile.needs) {
      if (chosen.size >= limit) break;
      if ([...chosen.values()].some(item => item.recordType === 'body' &&
          group.every(test => test.test(item.text)))) continue;
      add(candidates.find(item => item.recordType === 'body' && group.every(test => test.test(item.text))));
    }
    ranked.forEach(add);
    return [...chosen.values()];
  }

  function fitWithinBudget(items, maxChars) {
    const selected = [];
    let characters = 0;
    for (const item of items) {
      const cost = item.text.length + (selected.length ? 2 : 0);
      if (selected.length && characters + cost > maxChars) continue;
      selected.push(item);
      characters += cost;
      if (characters >= maxChars) break;
    }
    return selected;
  }

  function ensureBroadCoverage(selected, candidates, limit) {
    const result = selected.slice();
    for (const kind of BROAD_SECTION_KINDS) {
      if (result.some(item => item.sectionKind === kind)) continue;
      const representative = candidates.find(item => item.sectionKind === kind);
      if (!representative) continue;
      if (result.length >= limit) {
        const replaceIndex = [...result].reverse().findIndex(item =>
          result.filter(other => other.sectionKind === item.sectionKind).length > 1);
        if (replaceIndex >= 0) result.splice(result.length - 1 - replaceIndex, 1);
        else continue;
      }
      result.push(representative);
    }
    return result;
  }

  async function retrieveArticleChatContext(index, query, options = {}) {
    if (!index || !Array.isArray(index.chunks)) throw new TypeError('A valid article chat index is required');
    if (typeof shared.tokenizeRetrievalQuery !== 'function') {
      throw new Error('article-chat-tokenizer must be loaded before article-chat-retrieval');
    }
    const normalizedQuery = normalize(query);
    const queryTokens = shared.tokenizeRetrievalQuery(query, 128);
    const referencesIntent = REFERENCES_INTENT.test(normalizedQuery);
    const broadQuery = isBroadArticleChatQuery(normalizedQuery);
    const phrases = quotedPhrases(query);
    const scientificPhrases = quotedPhrases(query, normalizeScientificPhrase);
    const eligible = index.chunks.filter(chunk =>
      referencesIntent || chunk.recordType !== 'reference');
    const requestedFigures = new Set(shared.articleChatFigureNumbers(normalizedQuery));
    const anchors = figureAnchors(eligible, requestedFigures);
    const profile = evidenceProfile(normalizedQuery);
    const cues = [...new Set(profile.needs.flat())];
    const figureEvidence = /哪(?:一|几|些)?(?:张|幅|个)?(?:结果)?图|图.{0,14}(?:证明|证实|支持|证据)|(?:which|what)\s+(?:results?\s+)?(?:fig(?:ure)?s?|panels?)\b/i.test(normalizedQuery);
    const scored = eligible.map(chunk => {
      const normalizedText = normalize(chunk.text);
      const bm25 = bm25Score(index, chunk, queryTokens);
      const exactPhraseBoost = phrases.reduce((sum, phrase) =>
        sum + (normalizedText.includes(phrase) ? 5 : 0), 0);
      const scientificDisplays = scientificContextFor(chunk)
        .map(context => normalizeScientificPhrase(context.displayText));
      const scientificPhraseBoost = scientificPhrases.reduce((sum, phrase) =>
        sum + (scientificDisplays.some(display => display.includes(phrase)) ? 5 : 0), 0);
      const headingBoost = sectionBoost(chunk, normalizedQuery);
      const role = sectionRole(chunk);
      const overview = chunk.recordType === 'body' && (role === 'abstract' ||
        chunk.paragraphIds.includes('pdf-page-1') || (chunk.position < 4 && /\babstract\b/i.test(chunk.text)));
      const evidenceBoost = (overview && profile.multiple ? 4 : 0) +
        (profile.wantsMethods && role === 'methods' ? 1 : 0) +
        cues.reduce((score, pattern) => score + (pattern.test(chunk.text) ? 1 : 0), 0) +
        profile.needs.filter(group => group.length > 1 && group.every(pattern => pattern.test(chunk.text))).length;
      const result = role === 'results' || /\bresults\s+(?:and discussion|[A-Z])/.test(chunk.text) ||
        /^(?:results?|findings?|结果|研究结果)/i.test(chunk.sectionKind) ||
        /^(?:results?|findings?|结果|研究结果)/i.test(chunk.sectionTitle);
      const figureBoost = (anchors.captions.has(chunk.chunkId) ? 15 :
        anchors.mentions.has(chunk.chunkId) ? result ? 10 : 8 : 0) +
        (figureEvidence ? result && /(?:fig(?:ure)?\.?\s*\d|图\s*\d)/i.test(chunk.text) ? 10 :
          chunk.recordType==='figure-caption' ? 7 : result ? 4 : chunk.sectionKind==='methods' ? -2 : 0 : 0);
      return {
        ...chunk,
        score: bm25 + exactPhraseBoost + scientificPhraseBoost + headingBoost + figureBoost + evidenceBoost,
        explanation: {
          bm25,
          exactPhraseBoost,
          scientificPhraseBoost,
          sectionBoost: headingBoost,
          figureBoost,
          overview,
          evidenceBoost,
          embeddingSimilarity: 0,
          rrf: 0
        }
      };
    });
    const lexical = scored.slice().sort((left, right) =>
      right.score - left.score || left.position - right.position);
    const rankings = [lexical.map(item => item.chunkId)];
    let embeddingUsed = false;
    let embeddingSkippedReason = '';
    if (typeof options.embedTexts === 'function' && scored.length) {
      const texts = embeddingTextsWithinBudget(query, scored);
      if (!texts) embeddingSkippedReason = 'input-budget-exceeded';
      const vectors = texts ? await options.embedTexts(texts) : null;
      if (Array.isArray(vectors) && vectors.length === scored.length + 1) {
        embeddingUsed = true;
        scored.forEach((item, indexValue) => {
          item.explanation.embeddingSimilarity = cosine(vectors[0], vectors[indexValue + 1]);
        });
        rankings.push(scored.slice().sort((left, right) =>
          right.explanation.embeddingSimilarity - left.explanation.embeddingSimilarity
        ).map(item => item.chunkId));
      }
    }
    const fused = reciprocalRankFusion(rankings);
    scored.forEach(item => {
      item.explanation.rrf = fused.get(item.chunkId) || 0;
      item.score += item.explanation.rrf * 10 +
        Math.max(0, item.explanation.embeddingSimilarity) * 2;
    });
    // Keep distinct raw text (case and scientific symbols are significant).
    // Only collapse repeated passages within the same section and record type.
    const distinct = new Set();
    const candidates = scored.sort((left, right) =>
      right.score - left.score || left.position - right.position).filter(item => {
      const key = JSON.stringify([item.sectionId, item.recordType, item.text, item.scientificContext]);
      if (distinct.has(key)) return false;
      distinct.add(key);
      return true;
    });
    const limit = Math.max(1, Math.min(candidates.length || 1, Number(options.limit) || 8));
    let selected = maximalMarginalRelevance(candidates, {
      limit,
      lambda: options.mmrLambda ?? 0.72
    });
    if (broadQuery) selected = ensureBroadCoverage(selected, candidates, limit);
    if (!broadQuery || requestedFigures.size) {
      selected = prioritizeEvidence(candidates, selected, requestedFigures, anchors, profile, limit);
    }

    // A native PDF can assign the last subheading on page one to its
    // abstract. A translated query then matches Conclusion and misses the
    // study population. Keep existing rankings if the opening is present.
    if (options.preferPdfOpening && !requestedFigures.size && !profile.multiple &&
        /摘要|\babstract\b/iu.test(normalizedQuery) &&
        !selected.some(chunk => chunk.sectionKind === 'abstract' || /^(?:abstract|摘要)$/iu.test(chunk.sectionTitle)) &&
        !/(?:不要|不用|不看|排除|忽略|不依据|不使用).{0,8}摘要|\b(?:ignore|exclude|without)\b.{0,12}\babstract\b/iu.test(normalizedQuery)) {
      const opening = eligible.find(chunk => chunk.recordType === 'body' &&
        chunk.paragraphIds.includes('pdf-page-1'));
      const first = opening && candidates.find(chunk => chunk.chunkId === opening.chunkId);
      if (first && !selected.includes(first)) selected = [first, ...selected.slice(0, limit - 1)];
    }

    const neighborRadius = Math.max(0, Math.min(3, Number(options.neighborRadius ?? 1)));
    const selectedIds = new Set(selected.map(item => item.chunkId));
    const neighborDecisions = [];
    const rankedSeeds = selected.slice();
    for (const seed of rankedSeeds) {
      for (let distance = 1; distance <= neighborRadius; distance += 1) {
        for (const direction of [-1, 1]) {
          const candidate = candidates.find(item =>
            item.position === seed.position + distance * direction);
          if (!candidate || candidate.sectionId !== seed.sectionId ||
              candidate.recordType !== seed.recordType) continue;
          if (candidate.recordType === 'figure-caption' && requestedFigures.size &&
              !anchors.captions.has(candidate.chunkId)) continue;
          const included = !selectedIds.has(candidate.chunkId);
          neighborDecisions.push({
            seedChunkId: seed.chunkId,
            chunkId: candidate.chunkId,
            included,
            distance: distance * direction,
            reason: 'same-section-neighbor'
          });
          if (included) {
            selected.push(candidate);
            selectedIds.add(candidate.chunkId);
          }
        }
      }
    }
    selected.sort((left, right) => {
      const leftRank = rankedSeeds.findIndex(item => item.chunkId === left.chunkId);
      const rightRank = rankedSeeds.findIndex(item => item.chunkId === right.chunkId);
      if (leftRank >= 0 || rightRank >= 0) {
        if (leftRank < 0) return 1;
        if (rightRank < 0) return -1;
        return leftRank - rightRank;
      }
      return left.position - right.position;
    });
    const maxChars = Math.max(200, Number(options.maxChars) || 12000);
    // Expand nearby paragraphs only up to the seed budget for a focused
    // request. Always keep the selected seeds when the caller's budget allows.
    const seedChars = rankedSeeds.reduce((sum, item, i) => sum + item.text.length + (i ? 2 : 0), 0);
    const targetChars = !broadQuery && (requestedFigures.size || profile.multiple)
      ? Math.min(maxChars, Math.max(seedChars, 9000)) : maxChars;
    selected = fitWithinBudget(selected, targetChars);
    const selectedChars = selected.reduce((sum, item) => sum + item.text.length, 0);
    return {
      indexId: index.indexId,
      query: String(query || ''),
      queryTokens,
      chunks: selected,
      neighborDecisions,
      selectedChars,
      coverage: {
        broadQuery,
        referencesIntent,
        embeddingUsed,
        ...(embeddingSkippedReason ? { embeddingSkippedReason } : {}),
        candidateCount: candidates.length,
        selectedChunkCount: selected.length,
        selectedChars,
        selectedSectionKinds: [...new Set(selected.map(item => item.sectionKind))],
        selectedParagraphCount: new Set(selected.flatMap(item => item.paragraphIds)).size
      }
    };
  }

  return {
    reciprocalRankFusion,
    maximalMarginalRelevance,
    isBroadArticleChatQuery,
    retrieveArticleChatContext
  };
});
