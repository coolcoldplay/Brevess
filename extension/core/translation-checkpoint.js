(function attach(root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.BrevessTranslationCheckpoint = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function factory() {
  'use strict';
  const VERSION = 1;
  const LOCAL_SIGNATURE = 'browser-translator:en:zh:validated-prefix-v2';
  function navigationIdentity(value) {
    try { const url = new URL(value); url.hash = ''; return url.href; }
    catch { return String(value || '').replace(/#.*/, ''); }
  }
  function stableBinding(value) {
    const url = navigationIdentity(value?.pageUrl || value?.navigationIdentity || value?.url);
    const pdf = /^brevess-pdf:sha256:([a-f0-9]{64})$/iu.exec(url);
    if (!/^https?:\/\//u.test(url) && !(pdf && pdf[1] === String(value?.documentHash || '').replace(/^sha256:/iu,''))) return null;
    return { url, ...(typeof value?.documentHash === 'string' && value.documentHash
      ? { documentHash: value.documentHash } : {}) };
  }
  // Visual reading order can differ from PDF paint order. Keep the saved
  // position of each unchanged paragraph, including identical page labels.
  // Reserve separate keys for genuinely new text. Nothing is written here.
  const pdfPositions = new WeakMap();
  function bindPdfPosition(element, index) {
    if (Number.isSafeInteger(index) && index >= 0) pdfPositions.set(element, index);
  }

  function pdfReadingLayout(rows, legacy, lookup) {
    const byIndex = new Map(), fallback = new Set(), composed = new Map();
    const parts = rows.map(r => r.parts || []);
    for (const [i, group] of parts.entries()) for (const part of group) {
      if (!byIndex.has(part.index)) byIndex.set(part.index, new Set());
      byIndex.get(part.index).add(i);
    }
    const saved = new Map();
    function history(index) {
      if (!saved.has(index)) saved.set(index, lookup(index, legacy[index]));
      return saved.get(index);
    }
    const unchanged = (row, group) => group.length === 1 && row.text === legacy[group[0].index]?.text;
    for (const [i, row] of rows.entries()) {
      const group = parts[i];
      if (!group.length || unchanged(row, group)) continue;
      const entries = group.map(part => history(part.index));
      if (!entries.some(Boolean)) continue;
      // Never split a reader's Chinese sentence at an inferred English offset.
      // Interleaved source fragments, incomplete translations and mixed engines
      // retain their original anchors. New translations see the complete text.
      const first = entries[0];
      if (group.every((part, j) => {
        const old = legacy[part.index], entry = entries[j];
        return old && first && entry && !entry.partial && entry.engineSignature === first.engineSignature &&
          entry.localEngine === first.localEngine && entry.termRevision === first.termRevision &&
          byIndex.get(part.index)?.size === 1 && part.sourceStart === 0 && part.sourceEnd === old.text.length &&
          group.findIndex(p => p.index === part.index) === j;
      })) {
        const translatedText = entries.map(e => e.translatedText.trim()).reduce((a,b) =>
          a + (/[a-z0-9]$/i.test(a) && /^[a-z0-9]/i.test(b) ? ' ' : '') + b);
        composed.set(i, { ...first, components:entries, translatedText, manuallyEdited:entries.some(e => e.manuallyEdited),
          sourceText:row.text, sourceEnd:row.text.length, scientificContext:row.scientificContext });
      } else fallback.add(i);
    }
    // A heading and body may have shared a single historical translation.
    // Revert just that connected set, keeping the rest of the page reflowed.
    for (const i of fallback) for (const part of parts[i]) {
      for (const other of byIndex.get(part.index)) fallback.add(other);
    }
    const shown = new Set();
    return rows.flatMap((row, i) => {
      const group = parts[i];
      if (!fallback.has(i)) {
        const position = !group.length ? i : unchanged(row, group) ? group[0].index : legacy.length + i;
        return [{ ...row, position, composed:composed.get(i) }];
      }
      return group.flatMap(({index}) => {
        if (shown.has(index)) return [];
        shown.add(index);
        return [{ ...legacy[index], position:index, legacy:true }];
      });
    });
  }
  function sourceKey(element) {
    const path = [];
    for (let node = element; node?.nodeType === 1; node = node.parentElement) {
      const tag = String(node.tagName || '').toLowerCase();
      if (!tag) return null;
      // Plugin output never changes paragraph positions in this anchor.
      const siblings = [...(node.parentElement?.children || node.parentElement?.childNodes || [])]
        .filter(item => item.nodeType === 1 && item.tagName === node.tagName &&
          !item.matches?.('[data-sci-plugin-ui],[data-sci-translation]'));
      path.unshift(`${tag}:${pdfPositions.get(node) ?? Math.max(0, siblings.indexOf(node))}`);
      if (path.length > 64) return null;
    }
    return path.length ? `dom:${path.join('/')}` : null;
  }
  function normalizeScientificContext(sourceText, value) {
    if (value == null || value === '') return [];
    if (!Array.isArray(value) || value.length > 2000 || JSON.stringify(value).length > 200000) throw error('TRANSLATION_INVALID_REQUEST');
    let end = 0;
    return value.flatMap(item => {
      if (!item || Object.keys(item).some(key => !['sourceStart','sourceEnd','text','displayText','script'].includes(key)) ||
          !Number.isSafeInteger(item.sourceStart) || item.sourceStart < end || !Number.isSafeInteger(item.sourceEnd) ||
          item.sourceEnd <= item.sourceStart || item.sourceEnd > sourceText.length ||
          typeof item.text !== 'string' || item.text !== sourceText.slice(item.sourceStart, item.sourceEnd) ||
          typeof item.displayText !== 'string' || (item.script !== undefined && !['sup','sub'].includes(item.script))) throw error('TRANSLATION_INVALID_REQUEST');
      end = item.sourceEnd;
      const displayText = item.displayText.trim();
      return !displayText || (!item.script && displayText === item.text) ? [] : [{sourceStart:item.sourceStart, sourceEnd:item.sourceEnd, text:item.text, displayText, ...(item.script ? {script:item.script} : {})}];
    });
  }
  function terminalCitation(source, span) {
    return span?.script === 'sup' && /\d/u.test(span.text.normalize('NFKC')) && /^[\d\s,;，；–—\-\[\]]+$/u.test(span.text.normalize('NFKC')) &&
      /[.!?。！？]["'”’)]?\s*$/u.test(source.slice(Math.max(0, span.sourceStart - 16), span.sourceStart));
  }
  function sliceScientificContext(sourceText, value, start, end) {
    return normalizeScientificContext(sourceText, value).flatMap(item => {
      if (item.sourceEnd <= start || item.sourceStart >= end) return [];
      if (item.sourceStart < start || item.sourceEnd > end) throw error('TRANSLATION_INVALID_REQUEST');
      return [{...item, sourceStart:item.sourceStart-start, sourceEnd:item.sourceEnd-start}];
    });
  }
  function normalizeEntry(value) {
    if (!value || typeof value.sourceKey !== 'string' || !value.sourceKey ||
        typeof value.sourceText !== 'string' || !value.sourceText || value.sourceText.length > 200000 ||
        typeof value.translatedText !== 'string' || !value.translatedText.trim() || value.translatedText.length > 200000 ||
        value.sourceStart !== 0 || !Number.isInteger(value.sourceEnd) || value.sourceEnd <= 0 || value.sourceEnd > value.sourceText.length ||
        typeof value.engineSignature !== 'string' || !value.engineSignature ||
        value.sourceLanguage !== 'en' || value.targetLanguage !== 'zh' || value.confirmed !== true) return null;
    let scientificContext;
    try { scientificContext = normalizeScientificContext(value.sourceText, value.scientificContext);
      sliceScientificContext(value.sourceText, scientificContext, 0, value.sourceEnd); }
    catch { return null; }
    const partial = value.sourceEnd < value.sourceText.length;
    // Manual edits remain valid confirmed output but never become native-model prefixes.
    return { sourceKey: value.sourceKey, sourceText: value.sourceText, translatedText: value.translatedText,
      sourceStart: 0, sourceEnd: value.sourceEnd, partial, sourceLanguage: 'en', targetLanguage: 'zh',
      engineSignature: value.engineSignature, confirmed: true, manuallyEdited: value.manuallyEdited === true,
      ...(value.localEngine === 'browser' ? {localEngine: 'browser'} : {}),
      ...(value.localEngine === 'browser' && /^terms2-\d{1,9}-[a-f0-9]{1,8}$/u.test(value.termRevision || '') ? {termRevision: value.termRevision} : {}),
      ...(scientificContext.length ? { scientificContext } : {}) };
  }
  function error(code) { return Object.assign(new Error(code), { code }); }
  async function sha256(value, cryptoApi = globalThis.crypto) {
    if (!cryptoApi?.subtle?.digest) throw error('TRANSLATION_CHECKPOINT_DIGEST_UNAVAILABLE');
    const bytes = await cryptoApi.subtle.digest('SHA-256', new TextEncoder().encode(value));
    return [...new Uint8Array(bytes)].map(byte => byte.toString(16).padStart(2, '0')).join('');
  }
  // Instantiate once in the background. Serialization must span every tab, not
  // just one content script. No schema migration or deletion of older data.
  function createStore({ storage, crypto: cryptoApi = globalThis.crypto } = {}) {
    let tail = Promise.resolve();
    function serialize(run) {
      const next = tail.then(run, run); tail = next.catch(() => {}); return next;
    }
    async function keyFor(binding, engineSignature) {
      const documentBinding = stableBinding(binding);
      if (!documentBinding || typeof engineSignature !== 'string' || !engineSignature) throw error('TRANSLATION_CHECKPOINT_IDENTITY_REQUIRED');
      return { documentBinding, key: 'brevess.translation.checkpoint.v1.' + await sha256(JSON.stringify([documentBinding, engineSignature]), cryptoApi) };
    }
    function read(binding, engineSignature) { return serialize(async () => {
      const { key, documentBinding } = await keyFor(binding, engineSignature);
      const saved = (await storage.get(key))?.[key];
      if (!saved) return { version: VERSION, documentBinding, engineSignature, revision: 0, translations: [] };
      if (saved.version !== VERSION || JSON.stringify(stableBinding(saved.documentBinding)) !== JSON.stringify(documentBinding) || saved.engineSignature !== engineSignature) {
        throw error('TRANSLATION_CHECKPOINT_IDENTITY_MISMATCH');
      }
      return { version: VERSION, documentBinding, engineSignature, revision: Number(saved.revision) || 0,
        translations: (Array.isArray(saved.translations) ? saved.translations : []).map(normalizeEntry).filter(Boolean) };
    }); }
    function write(binding, engineSignature, incoming, { expectedRevision } = {}) { return serialize(async () => {
      const { key, documentBinding } = await keyFor(binding, engineSignature);
      const saved = (await storage.get(key))?.[key];
      if (saved && (saved.version !== VERSION || JSON.stringify(stableBinding(saved.documentBinding)) !== JSON.stringify(documentBinding) || saved.engineSignature !== engineSignature)) {
        throw error('TRANSLATION_CHECKPOINT_IDENTITY_MISMATCH');
      }
      if (expectedRevision !== undefined && expectedRevision !== (Number(saved?.revision) || 0)) throw error('TRANSLATION_CHECKPOINT_REVISION_STALE');
      const identity = entry => JSON.stringify([entry.sourceKey, entry.sourceText,
        ...(entry.scientificContext ? [entry.scientificContext] : [])]);
      const entries = new Map((saved?.translations || []).map(normalizeEntry).filter(Boolean).map(entry => [identity(entry), entry]));
      for (const value of incoming || []) {
        const entry = normalizeEntry(value);
        if (!entry || entry.engineSignature !== engineSignature) continue;
        const old = entries.get(identity(entry));
        // Automatic writes cannot replace manual output or regress a prefix.
        if (old?.sourceText === entry.sourceText && ((old.manuallyEdited && !(entry.manuallyEdited && expectedRevision !== undefined)) ||
            (!entry.manuallyEdited && ((old.localEngine && !entry.localEngine) ||
              (old.localEngine === entry.localEngine && old.sourceEnd > entry.sourceEnd))))) continue;
        entries.set(identity(entry), entry);
      }
      const translations = [...entries.values()];
      if (translations.length > 2000 || JSON.stringify(translations).length > 2000000) throw error('TRANSLATION_CHECKPOINT_LIMIT');
      const result = { version: VERSION, documentBinding, engineSignature,
        revision: (Number(saved?.revision) || 0) + 1, translations };
      await storage.set({ [key]: result }); return result;
    }); }
    return { read, write };
  }
  return { VERSION, LOCAL_SIGNATURE, stableBinding, sourceKey, bindPdfPosition, pdfReadingLayout, normalizeEntry, createStore, terminalCitation, normalizeScientificContext, sliceScientificContext };
});
