(function attach(root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.SciLLM = Object.assign(root.SciLLM || {}, api);
})(typeof globalThis !== 'undefined' ? globalThis : this, function factory() {
  'use strict';
  const TYPE = 'pdf-article-doi-evidence';
  const LIMITS = Object.freeze({ maxItems: 4096, maxPageText: 64000,
    maxRaw: 1024, maxEvidence: 16, maxMetadataKeys: 64 });
  const XMP_KEYS = new Set(['dc:identifier', 'prism:doi', 'pdfx:doi']);
  const REASONS = new Set(['', 'missing', 'conflict', 'invalid', 'bounds', 'inconsistent']);
  const UNSAFE = /[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069\ud800-\udfff]/u;
  const fail = reason => { throw new Error(reason); };
  function descriptors(value, maximum = LIMITS.maxMetadataKeys) {
    if (!value || typeof value !== 'object' || Array.isArray(value) ||
        ![Object.prototype, null].includes(Object.getPrototypeOf(value))) fail('invalid');
    const data = Object.getOwnPropertyDescriptors(value);
    if (Reflect.ownKeys(data).length > maximum) fail('bounds');
    return data;
  }
  function own(data, key) {
    if (!Object.hasOwn(data, key)) return undefined;
    if (!Object.hasOwn(data[key], 'value')) fail('invalid');
    return data[key].value;
  }
  function array(value, maximum) {
    if (!Array.isArray(value) || value.length > maximum) fail('bounds');
    const data = Object.getOwnPropertyDescriptors(value);
    return Array.from({ length: value.length }, (_, index) => {
      if (!Object.hasOwn(data, index) || !Object.hasOwn(data[index], 'value')) fail('invalid');
      return data[index].value;
    });
  }
  function rawString(value, maximum = LIMITS.maxRaw) {
    if (typeof value !== 'string') fail('invalid');
    if (value.length > maximum) fail('bounds');
    if (UNSAFE.test(value)) fail('invalid');
    return value;
  }
  function bindingFrom(data) {
    const documentHash = own(data, 'documentHash');
    const documentGeneration = own(data, 'documentGeneration');
    if (typeof documentHash !== 'string' || !/^[a-f0-9]{64}$/u.test(documentHash) ||
        !Number.isSafeInteger(documentGeneration) || documentGeneration < 1) fail('inconsistent');
    return { documentHash, documentGeneration };
  }
  // Accept complete explicit identifiers. Never truncate, remove URL query data,
  // strip scientific punctuation, or search arbitrary metadata for a DOI.
  function doiValue(raw, identifier = false) {
    const input = rawString(raw).trim();
    if (!input) return '';
    if (identifier && !/^(?:10\.|doi\s*:|https?:\/\/(?:dx\.)?doi\.org\/)/iu.test(input)) return '';
    let doi = input.replace(/^doi\s*:\s*/iu, '');
    if (/^https?:\/\//iu.test(doi)) {
      let url;
      try { url = new URL(doi); } catch (_) { fail('invalid'); }
      if (!/^(?:dx\.)?doi\.org$/iu.test(url.hostname) || url.username || url.password ||
          url.port || url.search || url.hash) fail('invalid');
      try { doi = decodeURIComponent(url.pathname.slice(1)); } catch (_) { fail('invalid'); }
    }
    if (doi.length > 512) fail('bounds');
    if (!/^10\.\d{4,9}\/[-._;()/:a-z0-9]+$/iu.test(doi)) fail('invalid');
    return doi.toLowerCase();
  }
  function firstPageDoi(raw) {
    const value = rawString(raw).trim();
    if (/^doi(?:\s*:\s*|\s+)/iu.test(value)) {
      return doiValue(value.replace(/^doi(?:\s*:\s*|\s+)/iu, ''));
    }
    return /^https?:\/\/(?:dx\.)?doi\.org\//iu.test(value) ? doiValue(value) : '';
  }
  // Use surrounding lines as gates, never as new DOI syntax. Retain the
  // literal labelled span or URL and locate all supporting items. Existing
  // readers can revalidate the saved evidence without a format change.
  // A short running title is useful only when every abbreviation matches the
  // full journal on this page and its initials also match the DOI suffix.
  function sameJournal(short, full, raw) {
    if (short === full) return !short.includes('.');
    if (!/^[A-Za-z]+(?: [A-Za-z]+)+$/u.test(full)) return false;
    const words = full.split(' ').filter(word => !/^(?:of|and|the)$/iu.test(word));
    const names = short.split(' ');
    if (words.length < 3 || names.length !== words.length || !short.includes('.')) return false;
    const code = words.map(word => word[0]).join('').toLowerCase();
    return raw.split('/')[1].split('.')[0] === code &&
      names.every((name, i) => name.endsWith('.') && name.length > 1
        ? words[i].startsWith(name.slice(0, -1)) : name === words[i]);
  }

  function imprintRaw(parts, source) {
    if (source === 'first-page-header') {
      const [running, page, journal, citation] = parts;
      const title = /^([A-Za-z. ]{2,64}) (\d{4}), Vol\. (\d{1,4})(?:, Issue (\d{1,3}))?$/u.exec(running);
      const issue = /^(\d{4}); (\d{1,4})\((\d{1,3})\): (\d{1,6})-(\d{1,6})\. (doi: 10\.\d{4,9}\/[a-z]{2,16}\.\d{4,12})$/u.exec(citation);
      return title && issue && sameJournal(title[1], journal, issue[6]) && title[2] === issue[1] &&
        title[3] === issue[2] && (!title[4] || title[4] === issue[3]) &&
        page === issue[4] && Number(page) > 0 && Number(page) < Number(issue[5]) ? issue[6] : '';
    }
    if (parts.length === 2) {
      // The journal and article number must both be repeated in the URL.
      if (!/^1 of [1-9]\d{0,3}$/u.test(parts[1])) return '';
      const match = /^[\p{L}'’]{1,48}(?:- ?[\p{L}'’]{1,48})? et al\. ([A-Za-z]{2,20}) \d{4};\d{1,4}:(?:RP|e)(\d{5,10})\. (DOI: https:\/\/doi\.org\/10\.\d{4,9}\/\1\.\2)$/u.exec(parts[0]);
      return match ? match[3] : '';
    }
    if (parts.length === 3) {
      const joined = /^(Reference information: .+:e\d{5,10}\.) *(https:\/\/doi\.org\/\S+)$/u.exec(parts[1]);
      if (!joined) return '';
      parts = [parts[0], joined[1], joined[2], parts[2]];
    }
    const published = /^(?:Submitted: [A-Za-z]{3,9} \d{1,2}, \d{4}; Accepted: [A-Za-z]{3,9} \d{1,2}, \d{4}; )?Published: ?([A-Za-z]{3,9}) (?:[1-9]|[12]\d|3[01]), (\d{4})\.?$/u.exec(parts[0]);
    const wrapped = parts.length === 6;
    const citation = /^Reference information: ?([A-Za-z]+(?: [A-Za-z]+){1,4})\. (\d{4});\d{1,4}\(\d{1,3}\):e(\d{5,10})\.$/u.exec(
      wrapped ? parts[1] + ' ' + parts[2] : parts[1]);
    if (!published || !citation || published[2] !== citation[2] ||
        !/^(January|February|March|April|May|June|July|August|September|October|November|December)$/u.test(published[1])) return '';
    // Sentence punctuation is outside this URL only when the preceding
    // journal and e-locator independently account for its complete suffix.
    const words = citation[1].split(' ');
    const code = wrapped ? words.join('.') + '.' : words.map(word => word[0]).join('');
    if (wrapped && (!/^https:\/\/doi\.org\/10\.\d{4,9}\/[a-z]+\.$/iu.test(parts[3]) ||
        !/^[a-z]+\.\d+\.$/iu.test(parts[4]))) return '';
    const link = /^(https:\/\/doi\.org\/10\.\d{4,9}\/([a-z.]+)(\d+))\.$/iu.exec(
      wrapped ? parts[3] + parts[4] : parts[2]);
    return link && link[2].toLowerCase() === code.toLowerCase() && link[3] === citation[3] ? link[1] : '';
  }
  // Some PDFs split a link into touching text runs with one leading
  // extraction space per run. Never strip whitespace inside a single run.
  function footerRuns(line) {
    const i = line.items.length - 6;
    if (i < 1 || !line.items[i - 1].str.endsWith('DOI: https://')) return line.raw;
    const runs = line.items.slice(i);
    const pattern = [/^ doi\.$/u, /^ org\/$/u, /^ 10\.$/u, /^ \d{4,9}\/$/u, /^ [a-zA-Z]{2,20}\.$/u, /^ \d{5,10}$/u];
    if (!runs.every((run, n) => {
      const prev = line.items[i + n - 1];
      return pattern[n].test(run.str) && Math.abs(run.y - line.y) < 0.1 &&
        Math.abs(run.x - (prev.x + prev.width)) < 0.1;
    })) return line.raw;
    const tail = runs.map(run => run.str).join('');
    return line.raw.endsWith(tail) ? line.raw.slice(0, -tail.length) + tail.replaceAll(' ', '') : line.raw;
  }

  // The sidebar can corroborate a literal footer DOI but cannot establish
  // identity on its own or extend the saved footer bounds into the body.
  function collectSuggestedCitation(lines, view, prove) {
    const block = lines.slice(-3);
    const start = block.findIndex(line => line.items[0].str.trim() === 'How to cite this article');
    if (start < 0 || start === block.length - 1) return;
    const group = block.slice(start);
    const last = group.at(-1);
    const left = line => line.items[0].x;
    if (left(last) >= (view[0] + view[2]) / 2 ||
        group.some((line, i) => Math.abs(left(line) - left(last)) > 2 ||
          (i && (group[i - 1].y <= line.y || group[i - 1].y - line.y > 16)))) return;
    const tail = /^([A-Za-z]{2,20}) \d{1,4}:e(\d{5,10}) (DOI 10\.\d{4,9}\/([a-z]{2,20})\.\2)$/u.exec(last.items.at(-1).str.trim());
    if (!tail || tail[1].toLowerCase() !== tail[4] || !last.raw.trim().endsWith('. ' + tail[0])) return;
    const citation = group.map(line => line.raw).join(' ').trim();
    if (/\bdoi\b|10\.\d{4,9}\//iu.test(citation.slice(0, -tail[0].length))) return;
    // In-band labels are compared separately by collectFirstPage. A different
    // header must conflict with this proof, not suppress its discovery.
    const height = view[3] - view[1];
    const labels = lines.filter(line => line.y > view[1] + height * 0.18 &&
      line.y < view[1] + height * 0.3 && /^(?:doi\b|https?:\/\/(?:dx\.)?doi\.org\/)/iu.test(line.raw.trim()));
    const [sidebar] = labels;
    if (labels.length === 1 && sidebar.raw.trim() === tail[3] && sidebar.y > group[0].y &&
        view[0] <= left(sidebar) && sidebar.right < left(last)) {
      prove(group, 'first-page-footer', tail[3]);
    }
  }

  function collectRunningCitation(lines, view, prove) {
    const left = line => line.items[0].x;
    // A parenthesized self-citation repeats the journal, year, volume and
    // e-locator in the page-one running footer, opposite the article URL.
    for (let i = 0; i + 2 < lines.length; i++) {
      const citation = lines[i], link = lines[i + 1], page = lines[i + 2];
      const match = /^\(([A-Za-z. ]{2,64}) (\d{4});(\d{1,4}):e(\d{5,10})\) (doi: 10\.\d{4,9}\/\4)$/u.exec(citation.raw.trim());
      if (!match || link.y !== page.y || citation.y <= link.y ||
          Math.abs(left(citation) - left(link)) > 2 || citation.right >= left(page) ||
          link.right >= left(page) || left(page) <= (view[0] + view[2]) / 2) continue;
      const [, journal, year, volume, number, raw] = match;
      const url = /^https:\/\/[a-z0-9.-]+\/(\d{4})\/\d{1,3}\/e(\d{5,10})$/u.exec(link.raw.trim());
      if (url && url[1] === year && url[2] === number &&
          page.raw.trim() === journal + ' ' + year + ' | vol. ' + volume + ' | e' + number + ' | p. 1') {
        prove([citation, link, page], 'first-page-footer', raw);
      }
    }
  }

  function collectImprints(lines, view, referenceY, append) {
    if (lines.length < 2) return;
    const middle = (view[0] + view[2]) / 2;
    const left = line => line.items[0].x;
    const prove = (group, source, verifiedRaw) => {
      if (group.some(line => line.raw.length > LIMITS.maxRaw)) return;
      const raw = verifiedRaw || imprintRaw(group.map(line => (group.length === 2 ? footerRuns(line) : line.raw).trim()), source);
      if (!raw) return;
      const value = firstPageDoi(raw);
      const items = group.flatMap(line => line.items);
      const bounds = [Math.min(...items.map(item => item.x)), Math.min(...items.map(item => item.y)),
        Math.max(...group.map(line => line.right)), Math.max(...items.map(item => item.y + item.height))];
      if (band(bounds, view) !== source) return;
      append({ source, raw, value, pageNumber: 1, bounds, pageView: view.slice(),
        itemIndices: items.map(item => item.index).sort((a, b) => a - b) });
      return true;
    };
    if (referenceY === null) {
      collectSuggestedCitation(lines, view, prove);
      collectRunningCitation(lines, view, prove);
    }
    const [running, number] = lines;
    if (running.y === number.y && running.right < middle && left(number) > middle) {
      const [journal, citation, next] = lines.slice(2).filter(line => left(line) > middle ||
        (left(line) >= view[0] + (view[2] - view[0]) * 0.4 && left(line) > running.right &&
          Math.abs(number.right - line.right) <= 2));
      if (citation && (referenceY === null || citation.y > referenceY) && number.y > journal.y &&
          journal.y > citation.y && (!next || citation.y - next.y > 16) &&
          Math.abs(number.right - journal.right) <= 2 &&
          Math.abs(number.right - citation.right) <= 2) {
        prove([running, number, journal, citation], 'first-page-header');
      }
    }
    const last = lines.at(-1);
    if (left(last) < middle) return;
    const prior = lines.at(-2);
    // Allow the verified final publication line after an author affiliation.
    // Keep the normal reference cutoff for all other lines on this page.
    const affiliation = referenceY !== null &&
      lines.some(line => line.y < referenceY && /^Abstract\b/iu.test(line.raw.trim())) &&
      lines.filter(line => /^(?:references?|bibliography|literature\s+cited)\b/iu.test(line.raw.trim()))
        .every(line => /^Reference Cent(?:er|re) (?:for|on|of) \p{Lu}/u.test(line.raw.trim()));
    if ((referenceY === null || affiliation) && prior.y === last.y && left(prior) < middle) {
      if (prove([prior, last], 'first-page-footer') && affiliation) return true;
    }
    // Do not reopen the reference section. Only inspect a complete publishing
    // block that starts above the cutoff and ends at the first page number.
    if (referenceY === null || last.raw.trim() !== '1') return;
    const column = lines.filter(line => left(line) < view[0] + (view[2] - view[0]) * 0.2);
    const index = column.findIndex(line => line.y === referenceY && /^Reference information:/u.test(line.raw.trim()));
    if (index < 1 || ![1, 2, 4].includes(column.length - index)) return;
    const block = column.slice(index - 1);
    const edge = block.length === 2 ? middle + (view[2] - view[0]) * 0.05 : middle;
    if (block.some((line, i) => line.right >= edge || Math.abs(left(line) - left(block[0])) > 2 ||
        (i && (block[i - 1].y <= line.y || block[i - 1].y - line.y > 24)))) return;
    const right = Math.max(...block.map(line => line.right));
    if (lines.some(line => line.y <= referenceY && !block.includes(line) &&
        (left(line) <= right + 4 || /(?:references?\b|bibliography|literature cited|doi\b|10\.\d{4})/iu.test(line.raw)))) return;
    prove([...block, last], 'first-page-footer');
  }
  function pageView(value) {
    const view = array(value, 4);
    if (view.length !== 4 || !view.every(Number.isFinite) ||
        view[2] <= view[0] || view[3] <= view[1] ||
        view[2] - view[0] > 20000 || view[3] - view[1] > 20000) fail('invalid');
    return view;
  }
  function band(bounds, view) {
    const [x0, y0, x1, y1] = bounds;
    const height = view[3] - view[1];
    if (x0 < view[0] || x1 > view[2] || y0 < view[1] || y1 > view[3] ||
        x1 <= x0 || y1 <= y0) return '';
    if (y0 >= view[3] - height * 0.25) return 'first-page-header';
    if (y1 <= view[1] + height * 0.18) return 'first-page-footer';
    return '';
  }
  function result(binding, evidence, forcedReason = '') {
    const values = new Set(evidence.map(item => item.value));
    const reason = forcedReason || (values.size > 1 ? 'conflict' : values.size ? '' : 'missing');
    return { schemaVersion: 1, type: TYPE, status: reason ? 'unknown' : 'known',
      value: reason ? '' : evidence[0].value, reason, evidence,
      documentHash: binding.documentHash, documentGeneration: binding.documentGeneration };
  }
  function collectMetadata(metadata, append) {
    if (metadata === undefined || metadata === null) return;
    const data = descriptors(metadata);
    const info = own(data, 'info');
    const readInfo = (value, prefix) => {
      if (value === undefined || value === null) return;
      const fields = descriptors(value);
      for (const key of Object.keys(fields)) {
        if (key.toLowerCase() !== 'doi') continue;
        append(own(fields, key), prefix + key, false);
      }
      if (prefix === 'info:') readInfo(own(fields, 'Custom'), 'info:Custom.');
    };
    readInfo(info, 'info:');
    const xmp = own(data, 'xmp');
    if (xmp === undefined || xmp === null) return;
    const fields = descriptors(xmp);
    for (const key of Object.keys(fields)) {
      const name = key.toLowerCase();
      if (!XMP_KEYS.has(name)) continue;
      const raw = own(fields, key);
      const candidates = Array.isArray(raw) ? array(raw, 8) : [raw];
      candidates.forEach(value => append(value, 'xmp:' + name, name === 'dc:identifier'));
    }
  }
  function collectFirstPage(value, append) {
    if (value === undefined || value === null) return;
    const data = descriptors(value);
    if (own(data, 'pageNumber') !== 1) fail('inconsistent');
    const view = pageView(own(data, 'view'));
    const items = array(own(data, 'items'), LIMITS.maxItems);
    const textItems = [];
    let textLength = 0;
    items.forEach((item, index) => {
      const fields = descriptors(item);
      const raw = own(fields, 'str');
      if (raw === undefined) return; // Marked-content delimiters are not text.
      const str = rawString(raw, 4096);
      textLength += str.length;
      if (textLength > LIMITS.maxPageText) fail('bounds');
      if (!str.trim()) return;
      const transform = array(own(fields, 'transform'), 6);
      const width = own(fields, 'width');
      if (transform.length !== 6 || !transform.every(Number.isFinite) ||
          !Number.isFinite(width) || width < 0 || width > view[2] - view[0]) fail('invalid');
      // Rotated text cannot establish a header/footer through this simple path.
      if (Math.abs(transform[1]) > 0.001 || Math.abs(transform[2]) > 0.001) return;
      const height = Math.abs(transform[3]);
      if (!height || height > (view[3] - view[1]) * 0.1) return;
      textItems.push({ str, index, x: transform[4], y: transform[5], width, height });
    });
    textItems.sort((a, b) => b.y - a.y || a.x - b.x);
    const rows = [];
    for (const item of textItems) {
      const last = rows[rows.length - 1];
      if (last && Math.abs(last.y - item.y) <= Math.max(2, item.height * 0.3)) last.items.push(item);
      else rows.push({ y: item.y, items: [item] });
    }
    let referenceY = null;
    const lines = [];
    for (const row of rows) {
      row.items.sort((a, b) => a.x - b.x);
      // A reference number owns the whole baseline, including a DOI separated
      // from its citation text by a large horizontal gap.
      if (/^(?:\[\d{1,4}\]|\d{1,4}[.)])(?:\s|$)/u.test(row.items[0].str.trim())) continue;
      let line = null;
      for (const item of row.items) {
        const gap = line ? item.x - line.right : Infinity;
        let completedDoi = false;
        let identifierContinuation = false;
        let ambiguousContinuation = false;
        // A complete DOI sidebar may share a baseline with article authors.
        // Continue contiguous identifier fragments, but do not join a complete
        // labelled identifier across visible whitespace into another column.
        if (line && gap > item.height * 0.2) {
          try { completedDoi = Boolean(firstPageDoi(line.raw)); } catch (_) {}
        }
        if (completedDoi && gap <= item.height &&
            /^[a-z0-9._;()/:+-]+$/iu.test(item.str.trim())) {
          // DOI syntax also accepts prefixes ending in punctuation. A nearby
          // punctuation-bound fragment must continue the identifier. A word
          // without a proven boundary could instead be an author: keep it in
          // the line as explicit ambiguity, never finalize the shorter DOI.
          identifierContinuation = /[-._;(/:]$/u.test(line.raw.trim()) ||
            /^[-._;(/:]/u.test(item.str.trim());
          ambiguousContinuation = !identifierContinuation;
          completedDoi = false;
        }
        if (!line || completedDoi || gap > Math.max(24, item.height * 2.5)) {
          line = { raw: '', items: [], right: item.x, y: row.y };
          lines.push(line);
        }
        const separator = ambiguousContinuation ? ' ' :
          line.raw && !identifierContinuation && gap > item.height * 0.2 ? ' ' : '';
        line.raw += separator + item.str;
        line.items.push(item);
        line.right = Math.max(line.right, item.x + item.width);
      }
    }
    for (const line of lines) {
      if (/^(?:references?|bibliography|literature\s+cited)\b/iu.test(line.raw.trim())) {
        referenceY = referenceY === null ? line.y : Math.max(referenceY, line.y);
      }
    }
    // An affiliation suppresses standalone identifiers below it. Once the
    // complete footer independently proves an identifier, compare the other
    // in-band labels as well, so a disagreement cannot be hidden by the cut.
    const verifiedAfterAffiliation = collectImprints(lines, view, referenceY, append);
    for (const line of lines) {
      if (!verifiedAfterAffiliation && referenceY !== null && line.y <= referenceY) continue;
      const bounds = [Math.min(...line.items.map(item => item.x)),
        Math.min(...line.items.map(item => item.y)), line.right,
        Math.max(...line.items.map(item => item.y + item.height))];
      const source = band(bounds, view);
      if (!source || !/^(?:doi(?:\s*:|\s)|https?:\/\/(?:dx\.)?doi\.org\/)/iu.test(line.raw.trim())) continue;
      const doi = firstPageDoi(line.raw);
      if (!doi) continue;
      append({ source, raw: rawString(line.raw), value: doi, pageNumber: 1,
        itemIndices: line.items.map(item => item.index).sort((a, b) => a - b), bounds, pageView: view.slice() });
    }
  }
  function extractPdfArticleDoiEvidence(input = {}) {
    let binding = { documentHash: '', documentGeneration: 0 };
    const evidence = [];
    let reason = '';
    const appendEvidence = item => {
      if (evidence.length >= LIMITS.maxEvidence) fail('bounds');
      evidence.push(item);
    };
    try {
      const data = descriptors(input);
      binding = bindingFrom(data);
      try {
        collectMetadata(own(data, 'metadata'), (raw, source, identifier) => {
          const value = doiValue(raw, identifier);
          if (value) appendEvidence({ source, raw, value });
        });
      } catch (error) { reason = REASONS.has(error.message) ? error.message : 'invalid'; }
      try { collectFirstPage(own(data, 'firstPage'), appendEvidence); }
      catch (error) {
        const pageReason = REASONS.has(error.message) ? error.message : 'invalid';
        if (!reason || pageReason === 'bounds' || pageReason === 'inconsistent') reason = pageReason;
      }
      return result(binding, evidence, reason);
    } catch (error) {
      return result(binding, evidence, REASONS.has(error.message) ? error.message : 'invalid');
    }
  }
  function normalizePdfArticleDoiEvidence(value, expectedBinding) {
    try {
      const data = descriptors(value, 8);
      const binding = bindingFrom(data);
      const expected = bindingFrom(descriptors(expectedBinding));
      if (binding.documentHash !== expected.documentHash ||
          binding.documentGeneration !== expected.documentGeneration ||
          Reflect.ownKeys(data).length !== 8 || own(data, 'schemaVersion') !== 1 ||
          own(data, 'type') !== TYPE) return null;
      const reason = own(data, 'reason');
      if (!REASONS.has(reason) || reason === 'inconsistent') return null;
      const evidence = array(own(data, 'evidence'), LIMITS.maxEvidence).map(entry => {
        const fields = descriptors(entry, 7);
        const source = own(fields, 'source');
        const raw = rawString(own(fields, 'raw'));
        let doi;
        const out = { source, raw, value: '' };
        if (typeof source !== 'string') fail('invalid');
        if (/^info:(?:Custom\.)?doi$/iu.test(source) ||
            (source.startsWith('xmp:') && XMP_KEYS.has(source.slice(4)))) {
          if (Reflect.ownKeys(fields).length !== 3) fail('invalid');
          doi = doiValue(raw, source === 'xmp:dc:identifier');
        } else if (['first-page-header', 'first-page-footer'].includes(source)) {
          if (Reflect.ownKeys(fields).length !== 7 || own(fields, 'pageNumber') !== 1) fail('invalid');
          const view = pageView(own(fields, 'pageView'));
          const bounds = array(own(fields, 'bounds'), 4);
          const indices = array(own(fields, 'itemIndices'), LIMITS.maxItems);
          if (bounds.length !== 4 || !bounds.every(Number.isFinite) || band(bounds, view) !== source ||
              !indices.length || !indices.every((index, offset) => Number.isSafeInteger(index) &&
                index >= 0 && index < LIMITS.maxItems && (!offset || index > indices[offset - 1]))) fail('invalid');
          doi = firstPageDoi(raw);
          Object.assign(out, { pageNumber: 1, itemIndices: indices, bounds, pageView: view });
        } else fail('invalid');
        if (!doi || own(fields, 'value') !== doi) fail('invalid');
        out.value = doi;
        return out;
      });
      // Preserve failed extraction states; remaining valid proofs do not erase
      // malformed/oversized candidates that were excluded from saved raw text.
      const derived = result(binding, evidence, ['invalid', 'bounds'].includes(reason) ? reason : '');
      return own(data, 'status') === derived.status && own(data, 'value') === derived.value &&
        reason === derived.reason ? derived : null;
    } catch (_) { return null; }
  }
  return { PDF_ARTICLE_DOI_EVIDENCE_LIMITS: LIMITS,
    extractPdfArticleDoiEvidence, normalizePdfArticleDoiEvidence };
});
