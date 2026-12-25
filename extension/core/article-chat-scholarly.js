(function attach(root, factory) {
  const common = typeof module === 'object' && module.exports;
  const api = factory(common ? require('./article-chat-web-sources.js') : (root.SciLLM ||= {}));
  if (common) module.exports = api;
  Object.assign(root.SciLLM ||= {}, api);
})(globalThis, function factory(shared) {
  'use strict';
  const CROSSREF = 'https://api.crossref.org/works';
  const EUROPE_PMC = 'https://www.ebi.ac.uk/europepmc/webservices/rest/search';
  const MAX_BYTES = 2 * 1024 * 1024;
  const list = x => Array.isArray(x) ? x : [];
  const plain = (x, max = 500) => typeof x === 'string'
    ? x.slice(0, max * 4).normalize('NFKC').replace(/<[^<>]{0,300}>/gu, ' ')
      .replace(/[\s\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]+/gu, ' ').trim().slice(0, max) : '';
  const key = x => plain(x).normalize('NFKD').toLowerCase().replace(/[^\p{N}\p{L}]/gu, '');
  const sensitive = x => /@|(?:https?|file|chrome-extension):|[\\<>]|\/(?:home|Users|tmp|private|var)\/|(?:password|token|key|secret|cookie|密钥|密码)\s*[:=]|Bearer\s+|sk-[\w-]{8,}|[A-Za-z0-9_-]{48,}/iu.test(x);
  const privateQuery = x => sensitive(x) || /(?:[^\s/:]+\.)(?:local|lan|internal|onion|localhost)\b|\blocalhost\b|\b(?:\d+\.){3}\d+\b|::|\bwww\.|[=&]|[\r\n]|(?:api[ _-]?key|token|password|secret|cookie|authorization|密钥|密码)\s+\S+/iu.test(x);
  function doi(value) {
    const s = plain(value, 501).toLowerCase().replace(/^(?:https?:\/\/(?:dx\.)?doi\.org\/|doi:\s*)/u, '');
    return s.length <= 500 && /^10\.\d{4,9}\/[-._;()/:a-z0-9]+$/u.test(s) &&
      !/(?:^|\/)\.{1,2}(?:$|\/)/u.test(s) && !sensitive(s) ? s : '';
  }
  const pmid = x => /^[1-9]\d{0,8}$/u.test(String(x)) ? String(x) : '';
  function orcid(value) {
    const id = plain(value).replace(/^https?:\/\/orcid\.org\//iu, '').toUpperCase();
    if (!/^\d{4}-\d{4}-\d{4}-\d{3}[\dX]$/u.test(id)) return '';
    const n = id.replaceAll('-', '');
    let check = 0;
    for (const digit of n.slice(0, 15)) check = (check + Number(digit)) * 2 % 11;
    return '0123456789X'[(12 - check) % 11] === n.at(-1) ? id : '';
  }
  const date = x => {
    if (!/^(?:1\d{3}|20\d\d)(?:-(?:0[1-9]|1[0-2])(?:-(?:0[1-9]|[12]\d|3[01]))?)?$/u.test(x)) return '';
    const s = String(x);
    return s.length < 10 || new Date(s).toISOString().startsWith(s) ? s : '';
  };
  function publicationDate(source) {
    const dates = ['published-online', 'published-print', 'published', 'issued'].map(field => {
      const parts = source[field]?.['date-parts']?.[0];
      return date(list(parts).map(x => String(x).padStart(2, '0')).join('-'));
    }).filter(Boolean);
    return dates.sort()[0] || '';
  }
  function author(a) {
    const given = plain(a?.given || a?.firstName, 100), family = plain(a?.family || a?.lastName, 100);
    const name = given && family ? given + ' ' + family : plain(a?.name || a?.fullName || family, 180);
    const affiliations = list(a?.affiliation || a?.authorAffiliationDetailsList?.authorAffiliation)
      .map(x => plain(x?.name || x?.affiliation, 350)).filter(x => x && !sensitive(x)).slice(0, 3);
    return {name, given, family, affiliations, orcid: orcid(a?.ORCID || (a?.authorId?.type === 'ORCID' && a.authorId.value))};
  }
  function normalize(row, origin, withdrawn) {
    if (!row || typeof row !== 'object') return null;
    const cross = origin === 'Crossref';
    const id = !cross && row.source === 'MED' ? pmid(row.pmid || row.id) : '';
    if (!cross && row.source === 'MED' && (!id || (row.id && pmid(row.id) !== id))) return null;
    const identifier = doi(cross ? row.DOI : row.doi);
    const title = plain(cross ? list(row.title)[0] : row.title);
    if (!(identifier || id)) return null;
    const publicationTypes = (cross ? [row.type] : list(row.pubTypeList?.pubType)).map(x => plain(x, 100)).filter(Boolean);
    if (/erratum|retract|corrigendum|correction|withdrawn/iu.test(publicationTypes.join(' ')) ||
        /^(?:author |publisher )?(?:correction|retraction|erratum|corrigendum)(?:\s+to|\s+of|\s*:)/iu.test(title) ||
        list(row['update-to']).some(x => /correct|retract|withdraw/iu.test(x?.type)) ||
        list(row.commentCorrectionList?.commentCorrection).some(x => /Retraction|ErratumFor|Erratum for/iu.test(x?.type))) {
      // Do not re-admit a retracted article via a less complete registry.
      if (identifier) withdrawn.add(identifier);
      if (id) withdrawn.add(id);
      return null;
    }
    if (!key(title) || sensitive(title)) return null;
    return {
      origin, doi: identifier, pmid: id, id, title,
      publicationDate: cross ? publicationDate(row) : date(row.firstPublicationDate) || date(row.pubYear),
      authors: list(cross ? row.author : row.authorList?.author).slice(0, 250).map(author).filter(a => a.name && !sensitive(a.name)),
      journal: plain(cross ? list(row['container-title'])[0] : row.journalInfo?.journal?.title, 240),
      publicationTypes, abstract: plain(cross ? row.abstract : row.abstractText, 6500),
      references: cross ? list(row.reference).slice(0, 3000) : []
    };
  }

  // Never send the chat body, local notes, source HTML, URL parameters, or the user's bibliography.
  // An exact identifier takes precedence over a title search, even on a failed lookup.
  function lookupTarget(request, question) {
    const meta = request.publicationMetadata || {}, research = request.authorResearch;
    const identifiers = [...new Set([...question.matchAll(/\b10\.\d{4,9}\/[-._;()/:a-z0-9]+/giu)]
      .map(m => doi(m[0].replace(/[.,;:]+$/u, '').replace(/\)$/, x => m[0].includes('(') ? x : ''))).filter(Boolean))];
    const numbers = [...new Set([...question.matchAll(/\bPMID\s*[:#]?\s*([1-9]\d{0,8})\b/giu)].map(m => m[1]))];
    if (!research && (identifiers.length > 1 || numbers.length > 1))
      return {identifiers:identifiers.slice(0,8), numbers:numbers.slice(0,8)};
    const explicit = identifiers[0], number = numbers[0];
    const target = {doi: doi(meta.doi || research?.doi), pmid: pmid(meta.pmid), title: '', research};
    const url = request.documentUrl || meta.sourceUrl || research?.url;
    let publicUrl = false;
    if (shared.isSafeWebSourceUrl(url)) {
      publicUrl = true;
      const {pathname, hostname} = new URL(url);
      if (hostname === 'pubmed.ncbi.nlm.nih.gov') target.pmid ||= pmid(pathname.split('/')[1]);
      if (['doi.org', 'dx.doi.org'].includes(hostname)) target.doi ||= doi(pathname.slice(1));
      if (hostname.endsWith('.nature.com') && /^\/articles\/s\d{5}-[\w-]+\/?$/u.test(pathname))
        target.doi ||= doi('10.1038/' + pathname.split('/')[2]);
    }
    const title = plain(meta.title || research?.title || (publicUrl && request.documentTitle), 400)
      .replace(/\s+\|\s+.*$/u, '').replace(/\s+[-–]\s+(?:ScienceDirect|PubMed|Nature).*$/iu, '');
    if (key(title) && !privateQuery(title) && !/\.pdf$/iu.test(title) && (publicUrl || !url)) target.title = title;
    if (!research && (explicit || number)) return {doi: explicit, pmid: number, title: '', explicit:true};
    if (!target.doi && !target.pmid && !target.title) Object.assign(target, {doi: explicit, pmid: number});
    return target;
  }
  function keywords(value) {
    if (typeof value !== 'string' || value.length > 200 || privateQuery(value.normalize('NFKC')) || value.includes('/')) return '';
    const terms = plain(value).replace(/\b(?:site|before|after):\S+/giu, ' ').match(/[\p{L}\p{N}][\p{L}\p{N}-]*/gu) || [];
    return terms.filter(x => !/^(?:and|or|not|the|of|to|in|by|for|a|an|with|on|from|this|into|is|as|doi|pmid)$/iu.test(x))
      .slice(0, 12).join(' ').slice(0, 110);
  }
  function plannedTerms(value, question) {
    if (typeof value !== 'string' || value.length > 200 || privateQuery(value.normalize('NFKC'))) return '';
    // The planner can append the complete user instruction to the topic.
    const planned = plain(value, 200);
    if (!question || !planned.includes(question)) return keywords(planned);
    const topic = keywords(planned.replace(question, ''));
    if (topic) return topic;
    const search = question.replace(/^(?:请|帮我|请帮我|please\s+)?(?:联网|深度)?(?:搜索|检索|查找|查阅|search(?:\s+(?:pubmed|online|the web|for))?|look up)\s*/iu, '');
    return search === question ? '' : keywords(search);
  }
  async function limitedJson(response) {
    if (Number(response.headers?.get?.('content-length')) > MAX_BYTES) {
      await response.body?.cancel?.();
      return null;
    }
    const reader = response.body?.getReader?.();
    if (!reader) {
      const text = await response.text();
      return text.length <= MAX_BYTES ? JSON.parse(text) : null;
    }
    const decoder = new TextDecoder();
    let size = 0, text = '';
    try {
      for (;;) {
        const {done, value} = await reader.read();
        if (done) return JSON.parse(text + decoder.decode());
        if ((size += value.byteLength) > MAX_BYTES) { await reader.cancel(); return null; }
        text += decoder.decode(value, {stream: true});
      }
    } finally { reader.releaseLock(); }
  }
  // The unauthenticated Crossref pool limits concurrency to one and has
  // separate budgets for exact-DOI lookups and list queries.
  let crossrefTail = Promise.resolve(), nextLookup = 0, nextQuery = 0;
  function publicRecords({fetchImpl, signal, timeoutMs, onStatus}) {
    const deadline = Date.now() + Math.min(30000, Math.max(1, Number(timeoutMs) || 22000));
    const attempted = new Set(), unavailable = new Set(), withdrawn = new Set();
    const allowed = row => row && !withdrawn.has(row.doi) && !withdrawn.has(row.pmid);
    async function get(base, params) {
      signal?.throwIfAborted();
      const url = params ? base + '?' + new URLSearchParams(params) : base;
      const host = new URL(url).hostname;
      if (Date.now() >= deadline || attempted.size >= 8 || attempted.has(url) || unavailable.has(host) || url.length > 2048) return null;
      attempted.add(url);
      const controller = new AbortController();
      const cancel = () => controller.abort(signal.reason);
      const requestMs = base === EUROPE_PMC && params.query.includes(' OR ') ? 10500 : 8000;
      const timer = setTimeout(() => controller.abort(), Math.min(requestMs, deadline - Date.now()));
      signal?.addEventListener('abort', cancel, {once:true});
      const run = async () => {
        if (host === 'api.crossref.org') {
          const delay = (params ? nextQuery : nextLookup) - Date.now();
          if (delay > 0) await new Promise(resolve => setTimeout(resolve, delay));
          controller.signal.throwIfAborted();
          if (params) nextQuery = Date.now() + 1000;
          else nextLookup = Date.now() + 200;
        }
        const response = await fetchImpl(url, {
          method: 'GET', redirect: 'error', credentials: 'omit', cache: 'no-store',
          referrerPolicy: 'no-referrer', headers:{Accept:'application/json'}, signal:controller.signal
        });
        if (!response.ok || response.redirected) {
          if ([401,403,429,502,503,504].includes(response.status)) unavailable.add(host);
          await response.body?.cancel?.();
          return null;
        }
        return limitedJson(response);
      };
      try {
        const stopped = new Promise(resolve => controller.signal.addEventListener('abort', () => resolve(null), {once:true}));
        const cross = host === 'api.crossref.org';
        const pending = cross ? crossrefTail.then(() => controller.signal.aborted ? null : Promise.race([run(), stopped])) : run();
        if (cross) crossrefTail = pending.then(() => {}, () => {});
        const result = Promise.race([pending, stopped]);
        const data = await result;
        signal?.throwIfAborted();
        if (controller.signal.aborted) unavailable.add(host);
        return data;
      } catch (error) {
        signal?.throwIfAborted();
        if (error?.code && typeof error.code === 'string' && !['NETWORK_ERROR','REQUEST_TIMEOUT'].includes(error.code)) throw error;
        if (controller.signal.aborted) unavailable.add(host);
        return null;
      } finally {
        clearTimeout(timer);
        signal?.removeEventListener('abort', cancel);
      }
    }
    async function crossref(identifier) {
      const data = await get(CROSSREF + '/' + encodeURIComponent(identifier));
      const record = normalize(data?.message, 'Crossref', withdrawn);
      return allowed(record) && record.doi === identifier ? record : null;
    }
    async function works(query, limit = 8) {
      const data = await get(CROSSREF, {...query, rows:String(limit), select:'DOI,title,author,published,container-title,type,abstract,update-to'});
      return list(data?.message?.items).slice(0, limit).map(x => normalize(x, 'Crossref', withdrawn)).filter(allowed);
    }
    async function registeredReferences(identifiers) {
      // Repeated DOI filters form a union in the public Crossref works API.
      // Check every returned DOI again rather than trusting response order.
      const records = await works({filter:identifiers.map(id => 'doi:' + id).join(',')}, identifiers.length);
      return records.filter(row => identifiers.includes(row.doi));
    }
    async function europe(query) {
      const data = await get(EUROPE_PMC, {query, format:'json', resultType:'core', pageSize:'30'});
      return list(data?.resultList?.result).slice(0, 30).map(x => normalize(x, 'Europe PMC', withdrawn)).filter(allowed);
    }
    return {crossref, works, europe, allowed, onStatus, registeredReferences,
      europeUnavailable:() => unavailable.has('www.ebi.ac.uk')};
  }

  function nameMatch(a, b) {
    if (key(a.name) === key(b.name)) return true;
    const tokens = person => person.name.normalize('NFKD').toLowerCase().replace(/\p{M}/gu, '')
      .match(/\p{L}+/gu) || [];
    const left = tokens(a), right = tokens(b);
    if (left.length < 2 || right.length < 2) return false;
    const first = (x, y) => x === y || (x[0] === y[0] && (x.length === 1 || y.length === 1));
    return (left.at(-1) === right.at(-1) && first(left[0], right[0])) ||
      (left[0] === right.at(-1) && first(left[1], right[0])) ||
      (right[0] === left.at(-1) && first(left[0], right[1]));
  }
  function mergeRecord(record, other) {
    if (!record || !other) return record || other;
    if (record.doi !== other.doi || key(record.title) !== key(other.title) ||
        (record.pmid && other.pmid && record.pmid !== other.pmid)) return record;
    const authors = (record.authors.length ? record.authors : other.authors).map(a => {
      const match = other.authors.filter(b => key(b.name) === key(a.name));
      if (match.length !== 1) return a;
      const b = match[0];
      const conflict = a.orcid && b.orcid && a.orcid !== b.orcid;
      return {...a, orcid: conflict ? '' : a.orcid || b.orcid,
        affiliations:conflict || a.affiliations.length ? a.affiliations : b.affiliations};
    });
    const dates = [record.publicationDate, other.publicationDate].filter(Boolean).sort();
    return {...record, authors, pmid:record.pmid || other.pmid, id:record.id || other.id,
      origin:record.origin === other.origin ? record.origin : 'Crossref + Europe PMC', abstract:record.abstract || other.abstract,
      publicationDate:dates.find(x => x.startsWith(dates[0]) && x.length > dates[0].length) || dates[0] || ''};
  }
  const fullName = a => a.family && /\p{L}{2}/u.test(a.given);
  const exactName = (a, b) => fullName(a) && fullName(b) && key(a.name) === key(b.name);
  function relation(current, targets, paper, cited) {
    const matches = [];
    for (const a of targets) {
      for (const b of paper.authors) {
        if (!nameMatch(a, b) || (a.orcid && b.orcid && a.orcid !== b.orcid)) continue;
        const id = a.orcid && a.orcid === b.orcid ? a.orcid : '';
        const coauthor = !id && exactName(a,b) && current.authors.find(c =>
          key(c.name) !== key(a.name) && paper.authors.some(d => exactName(c,d) &&
            (!c.orcid || !d.orcid || c.orcid === d.orcid)));
        matches.push({current:a.name, candidate:b.name, ...(id ? {orcid:id} : coauthor ? {coauthor:coauthor.name} : {})});
        break;
      }
    }
    const confidence = x => x.orcid ? 2 : x.coauthor ? 1 : 0;
    matches.sort((x, y) => confidence(y) - confidence(x));
    const identity = matches.some(x => x.orcid) ? 'orcid' : matches.some(x => x.coauthor) ? 'corroborated' :
      matches.length ? 'name-only' : 'unverified';
    return {role:'prior-candidate', identity, matchedAuthors:matches.slice(0, 6), directCitation:cited ? true : null,
      ...(cited ? {citationEvidence:'Crossref reference DOI in ' + current.doi} : {})};
  }
  const words = s => new Set(keywords(s).toLowerCase().split(' ').filter(x => x.length > 3));
  function overlap(tokens, value) {
    const set = words(value);
    return [...tokens].filter(x => set.has(x)).length;
  }
  function rankedReferences(current, targets, tokens) {
    const names = targets.map(a => key(a.family)).filter(Boolean);
    const scores = new Map();
    for (const row of current.references) {
      const identifier = doi(row?.DOI);
      if (!identifier || identifier === current.doi || /\/(?:dryad|zenodo|figshare)\./u.test(identifier)) continue;
      const ref = plain(row.unstructured), byline = key(row.author || ref.split(',')[0]);
      const otherNames = key(ref.slice(0,120));
      const score = (names.some(name => byline.endsWith(name)) ? 5 : 0) +
        Math.min(3,names.filter(name => name.length >= 4 && otherNames.includes(name)).length) +
        overlap(tokens, plain(row['article-title']) || ref.slice(0, 190));
      scores.set(identifier, Math.max(scores.get(identifier) || 0, score));
    }
    return [...scores.keys()].sort((a,b) => scores.get(b) - scores.get(a));
  }
  const candidateStrength = {orcid:4, corroborated:3, 'name-only':1, unverified:0};
  function candidates(records, current, targets, references, tokens) {
    const rows = [], dateA = current.publicationDate;
    for (const paper of records) {
      if (paper.publicationTypes.some(t=>/^(?:dataset|component|database)$/iu.test(t)) ||
          (paper.doi && paper.doi === current.doi) || (paper.pmid && paper.pmid === current.pmid) ||
          key(paper.title) === key(current.title)) continue;
      const precision = Math.min(dateA.length, paper.publicationDate.length);
      if (!precision || paper.publicationDate.slice(0, precision) >= dateA.slice(0, precision)) continue;
      const evidence = relation(current, targets, paper, references.includes(paper.doi));
      if (!evidence.matchedAuthors.length) continue;
      const score = candidateStrength[evidence.identity] * 10 + (evidence.directCitation ? 5 : 0) +
        Math.min(3, evidence.matchedAuthors.filter(a => a.orcid).length) +
        Math.min(4, overlap(tokens, paper.title));
      rows.push({...paper, relation:evidence, score});
    }
    return rows.sort((a,b) => b.score - a.score || b.publicationDate.localeCompare(a.publicationDate));
  }
  function dedup(rows) {
    const dois = new Set(), ids = new Set();
    return rows.filter(x => {
      if ((x.doi && dois.has(x.doi)) || (x.pmid && ids.has(x.pmid))) return false;
      dois.add(x.doi);
      ids.add(x.pmid);
      return true;
    });
  }
  function sourceFor(record) {
    const {references, score, ...bibliographicRecord} = record;
    const url = record.pmid ? 'https://pubmed.ncbi.nlm.nih.gov/' + record.pmid + '/' : 'https://doi.org/' + record.doi;
    const description = {origin:record.origin, title:record.title, doi:record.doi, pmid:record.pmid,
      publicationDate:record.publicationDate, journal:record.journal, relation:record.relation,
      authors:record.authors.slice(0, 10).map(a => ({name:a.name, ...(a.orcid && {orcid:a.orcid})})),
      authorCount:record.authors.length, publicationTypes:record.publicationTypes,
      abstract:record.abstract || null};
    const [source] = shared.normalizeDeepSeekSearchResults({results:[{
      url, title:record.title, date:record.publicationDate, site_name:record.origin,
      snippet:record.abstract, summary:record.abstract
    }]});
    return {...source, retrievedText:true, bibliographicRecord, content:'SCHOLARLY_RECORD ' + JSON.stringify(description)};
  }
  async function resolveIdentifiers({identifiers, numbers}, api) {
    const terms = [...identifiers.map(x => 'DOI:"' + x + '"'), ...numbers.map(x => '(SRC:MED AND EXT_ID:' + x + ')')];
    const hits = await api.europe(terms.join(' OR '));
    const matches = [];
    for (const id of identifiers) {
      if (!api.allowed({doi:id})) continue;
      const row = hits.find(x => x.doi === id) || await api.crossref(id);
      if (row) matches.push(row);
    }
    for (const id of numbers) {
      const row = hits.find(x => x.pmid === id);
      if (row) matches.push(row);
    }
    return matches;
  }
  async function resolveCurrent(target, api) {
    let record;
    if (target.pmid) {
      const rows = await api.europe('SRC:MED AND EXT_ID:' + target.pmid);
      record = rows.find(row => row.pmid === target.pmid);
      if (record && target.doi && record.doi !== target.doi) return null;
    }
    if (!target.doi && !target.pmid && target.title) {
      const exact = rows => dedup(rows.filter(x => key(x.title) === key(target.title)));
      let hits = exact(await api.works({'query.title':target.title}));
      if (!hits.length) hits = exact(await api.europe('TITLE:"' + target.title.replace(/"/gu, ' ') + '"'));
      if (hits.length !== 1) return null;
      record = hits[0];
    }
    const id = target.doi || record?.doi;
    if (!id) return record;
    const registered = await api.crossref(id);
    if (!record && (!registered || !target.research)) {
      record = (await api.europe('DOI:"' + id + '"')).find(x => x.doi === id);
    }
    if (record && registered && key(record.title) !== key(registered.title)) return null;
    if (target.pmid && record && record.pmid !== target.pmid) return null;
    const resolved = mergeRecord(registered, record);
    return api.allowed(resolved) ? resolved : null;
  }
  async function priorWorks(current, research, api) {
    const requested = list(research.authors).map(author).filter(a => a.name);
    const targets = current.authors.filter(a => !requested.length || requested.some(b => nameMatch(a,b)));
    if (!targets.length || !current.publicationDate) return [];
    const tokens = words(current.title);
    const refs = rankedReferences(current, targets, tokens);
    const found = [];
    const ranked = () => candidates(dedup(found.filter(api.allowed)), current, targets, refs, tokens);
    function enough() {
      const rows = ranked();
      if (rows.length < 3) return false;
      const strong = rows.filter(x => candidateStrength[x.relation.identity] > 1);
      if (!requested.length) return strong.length >= 3;
      // Three results for one name cannot stand in for the other requested authors.
      return targets.every(a => strong.some(r => r.relation.matchedAuthors.some(b =>
        b.current === a.name && (b.orcid || b.coauthor))));
    }
    api.onStatus('正在核对参考文献 DOI、作者标识和前作发表时间。');
    const ids = [...new Set([current.pmid ? '' : current.doi, ...refs].filter(Boolean))].slice(0, 36);
    for (let i=0; i<ids.length && !enough(); i+=18) {
      const batch = ids.slice(i, i + 18);
      const rows = await api.europe(batch.map(id => 'DOI:"' + id + '"').join(' OR '));
      if (api.europeUnavailable()) {
        const missing = refs.filter(id => !found.some(x => x.doi === id)).slice(0,18);
        if (missing.length > 3) {
          api.onStatus('Europe PMC 暂不可用，正在按已登记的参考文献 DOI 批量核对 Crossref。');
          found.push(...await api.registeredReferences(missing));
        }
        break;
      }
      for (const row of rows) {
        if (!batch.includes(row.doi)) continue;
        if (row.doi === current.doi) {
          const merged = mergeRecord(current, row);
          Object.assign(current, merged);
          targets.splice(0, targets.length, ...current.authors.filter(a => !requested.length || requested.some(b => nameMatch(a,b))));
        } else found.push(row);
      }
    }
    // A reference alone is not a standalone publication record. Resolve the
    // best unindexed references at the registry before admitting them.
    if (!api.allowed(current)) return [];
    const missing = refs.filter(id => api.allowed({doi:id}) && !found.some(x => x.doi === id)).slice(0, 3);
    for (const id of missing) {
      if (enough()) break;
      const record = await api.crossref(id);
      if (record) found.push(record);
    }
    if (!enough()) {
      api.onStatus('正在补查该文作者的较早发表记录，区分同名和直接引用。');
      const matched = new Set(ranked().flatMap(r => r.relation.matchedAuthors.filter(a=>a.orcid || a.coauthor).map(a=>a.current)));
      const focus = requested.length ? targets.filter(a => !matched.has(a.name)).slice(0,3) : [...new Set([targets[0], targets.at(-1)])];
      const topic = [...tokens].slice(0,5).join(' ');
      for (const a of focus) {
        if (enough() || !a || sensitive(a.name)) break;
        const filter = (a.orcid ? 'orcid:' + a.orcid + ',' : '') + 'until-pub-date:' + current.publicationDate;
        found.push(...await api.works({...(a.orcid ? {} : {'query.author':a.name}),
          ...(topic && {'query.title':topic}), filter}));
      }
    }
    return ranked().slice(0, 7);
  }
  async function searchArticleChatScholarly(request = {}, options = {}) {
    const signal = options.signal || request.signal;
    signal?.throwIfAborted();
    if (typeof options.fetchImpl !== 'function' || request.webSearch?.enabled === false ||
        request.webSearch?.mode === 'off' || request.strictLocal || request.publicationMetadataStatus === 'excluded-by-section-scope') return [];
    const onStatus = options.onStatus || (() => {});
    const api = publicRecords({...options, signal, onStatus});
    const question = plain(request.webSearchQuestion, 6000);
    const excluded = request.publicationMetadataStatus === 'excluded-by-context-budget';
    const target = lookupTarget(excluded ? {} : request, question);
    const planned = excluded ? request.webSearch?.decision?.queries : request.webSearchQueries;
    const queries = [...new Set(list(planned).map(q => plannedTerms(q, question)).filter(Boolean))].slice(0, 2);
    if (!target.doi && !target.pmid && !target.title && !target.identifiers && !queries.length) return [];
    onStatus('正在按公开标识或检索词查询 Crossref 和 Europe PMC 题录。');
    const current = target.identifiers ? null : await resolveCurrent(target, api);
    const results = [];
    const addResult = x => results.push({...x, relation:{role:'result', directCitation:null, identity:'unverified', matchedAuthors:[]}});
    if (target.identifiers) (await resolveIdentifiers(target, api)).forEach(addResult);
    if (target.explicit && current) addResult(current);
    else if (current) {
      const prior = target.research ? await priorWorks(current, target.research, api) : [];
      const cited = prior.filter(x => x.relation.directCitation).map(x => x.doi);
      results.push({...current, relation:{role:'current', directCitation:null, identity:'unverified',
        matchedAuthors:[], matchedReferenceDois:cited}}, ...prior);
    }
    if (!target.research || (!current && !target.doi && !target.pmid)) {
      for (const query of queries) {
        const [records, biomedical] = await Promise.all([api.works({'query.title':query}),api.europe(query)]);
        dedup([...biomedical, ...records]).forEach(addResult);
        if (results.length >= 8) break;
      }
    }
    signal?.throwIfAborted();
    const sources = dedup(results.filter(api.allowed)).slice(0, 8).map(sourceFor);
    onStatus(sources.length ? '取得 ' + sources.length + ' 条公开题录，作者身份与引用关系分开核对。'
      : '未取得匹配的公开题录，不能据此判定没有相关论文。');
    return sources;
  }
  return {searchArticleChatScholarly};
});
