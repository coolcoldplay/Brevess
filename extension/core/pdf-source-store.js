(function attach(root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.SciLLM = Object.assign(root.SciLLM || {}, api);
})(typeof globalThis !== 'undefined' ? globalThis : this, function factory() {
  function localPdfSourceHash(url) {
    try {
      const value = new URL(url);
      return value.protocol === 'file:' && !value.host
        ? /^\/brevess-local-pdf\/([a-f0-9]{64})\//u.exec(value.pathname)?.[1] || '' : '';
    } catch (_) { return ''; }
  }
  function requestResult(request) {
    return new Promise((resolve, reject) => {
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error || new Error('PDF_SOURCE_STORE_FAILED'));
    });
  }
  async function openStore() {
    const request = indexedDB.open('brevess-original-pdf-sources-v1', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('sources', { keyPath: 'hash' });
    return requestResult(request);
  }
  async function saveOriginalPdfSource(hash, blob, name) {
    if (!/^[a-f0-9]{64}$/u.test(hash) || !(blob instanceof Blob) || blob.size > 300 * 1024 * 1024) {
      throw new Error('PDF_SOURCE_INVALID');
    }
    const db = await openStore();
    try {
      await new Promise((resolve, reject) => {
        const transaction = db.transaction('sources', 'readwrite');
        transaction.oncomplete = resolve;
        transaction.onabort = transaction.onerror = () => reject(transaction.error || new Error('PDF_SOURCE_SAVE_FAILED'));
        transaction.objectStore('sources').put({ hash, blob, name: String(name || 'article.pdf').slice(0, 240), savedAt: Date.now() });
      });
    } finally { db.close(); }
  }
  async function loadOriginalPdfSource(hash) {
    if (!/^[a-f0-9]{64}$/u.test(hash)) return null;
    const db = await openStore();
    try { return await requestResult(db.transaction('sources', 'readonly').objectStore('sources').get(hash)) || null; }
    finally { db.close(); }
  }
  async function deleteOriginalPdfSource(hash) {
    if (!/^[a-f0-9]{64}$/u.test(hash)) return;
    const db = await openStore();
    try {
      await new Promise((resolve, reject) => {
        const transaction = db.transaction('sources', 'readwrite');
        transaction.oncomplete = resolve;
        transaction.onabort = transaction.onerror = () => reject(transaction.error || new Error('PDF_SOURCE_DELETE_FAILED'));
        transaction.objectStore('sources').delete(hash);
      });
    } finally { db.close(); }
    await globalThis.SciLLM?.PdfPanelEvidence?.remove(hash);
  }
  // MV3 scripting serializes return values as JSON. Move the current tab's PDF
  // in bounded chunks so a large, signed-in paper never becomes one IPC message.
  async function captureBrowserPdfSource(chromeApi, tab, documentId, maximumBytes, cacheOnly = false) {
    const source = globalThis.SciLLM.normalizePdfSourceUrl(tab.url || tab.pendingUrl);
    if (!/^https?:/i.test(source)) return null;
    const token = crypto.randomUUID();
    let target = documentId ? {tabId:tab.id, documentIds:[documentId]} : {tabId:tab.id, frameIds:[0]};
    const execute = async (func, args) => (await chromeApi.scripting.executeScript({target, func, args}))[0];
    if (globalThis.SciLLM.outboundPrivacy && (await globalThis.SciLLM.outboundPrivacy.current()).strictLocal) cacheOnly = true;
    const ready = await execute(async (expected, token, limit, cacheOnly) => {
      if (location.href.split('#')[0] !== expected || !/^application\/(?:x-)?pdf\b/i.test(document.contentType)) return 0;
      // The already-open document supplies the publisher session and HTTP cache.
      const response = await fetch(location.href, {credentials:'include', signal:AbortSignal.timeout(30000),
        ...(cacheOnly ? {cache:'only-if-cached', mode:'same-origin'} : {cache:'force-cache'})});
      if (!response.ok || Number(response.headers.get('content-length')) > limit) return 0;
      const body = response.body.getReader(), parts = [];
      let size = 0;
      for (;;) {
        const {value, done} = await body.read();
        if (done) break;
        size += value.length;
        if (size > limit) { await body.cancel(); return 0; }
        parts.push(value);
      }
      const pdf = new Blob(parts, {type:'application/pdf'});
      if (await pdf.slice(0,5).text() !== '%PDF-') return 0;
      const transfers = globalThis.__brevessPdfTransfers ||= new Map();
      const expiry = setTimeout(() => transfers.delete(token), 120000);
      transfers.set(token, {pdf, expiry});
      return size;
    }, [source, token, maximumBytes, cacheOnly]);
    if (!ready?.result || ready.frameId !== 0) return null;
    if (ready.documentId) target = {tabId:tab.id, documentIds:[ready.documentId]};
    try {
      const chunkSize = 4 * 1024 * 1024;
      const parts = new Array(Math.ceil(ready.result / chunkSize));
      let next = 0;
      async function readChunk(index) {
        const offset = index * chunkSize;
        const chunk = await execute(async (token, offset, length) => {
          const transfer = globalThis.__brevessPdfTransfers?.get(token);
          if (!transfer) return '';
          const blob = transfer.pdf.slice(offset, offset + length);
          return new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(reader.result.split(',')[1]);
            reader.onerror = () => reject(reader.error);
            reader.readAsDataURL(blob);
          });
        }, [token, offset, chunkSize]);
        if (!chunk?.result) throw Error('PDF_HANDOFF_INTERRUPTED');
        const bytes = Uint8Array.fromBase64 ? Uint8Array.fromBase64(chunk.result) :
          Uint8Array.from(atob(chunk.result), character => character.charCodeAt(0));
        if (bytes.length !== Math.min(chunkSize, ready.result - offset)) throw Error('PDF_HANDOFF_INCOMPLETE');
        parts[index] = bytes;
      }
      // Two transfers can overlap decoding and browser IPC while bounding peak memory.
      async function readNext() {
        while (next < parts.length) await readChunk(next++);
      }
      await Promise.all(Array.from({length: Math.min(2, parts.length)}, readNext));
      return new Blob(parts, {type:'application/pdf'});
    } finally {
      await execute(token => {
        const transfers = globalThis.__brevessPdfTransfers;
        clearTimeout(transfers?.get(token)?.expiry);
        transfers?.delete(token);
      }, [token]).catch(() => {});
    }
  }
  return { localPdfSourceHash, saveOriginalPdfSource, loadOriginalPdfSource, deleteOriginalPdfSource, captureBrowserPdfSource };
});
