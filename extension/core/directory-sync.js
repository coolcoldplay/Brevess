(function attach(root, factory) {
  const api = factory(root.SciLLM || {});
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.SciLLM = Object.assign(root.SciLLM || {}, api);
})(typeof globalThis !== 'undefined' ? globalThis : this, function factory(shared) {
  const USER_DATA_DATABASE_NAME = shared.USER_DATA_DATABASE_NAME || 'sci-logic-highlighter-user-data';
  const USER_DATA_DATABASE_VERSION = shared.USER_DATA_DATABASE_VERSION || 4;
  const DOCUMENT_STORE_NAME = 'documents';
  const META_STORE_NAME = 'meta';
  const DIRECTORY_HANDLE_STORE_NAME = 'directoryHandles';
  const SYNC_QUEUE_STORE_NAME = 'syncQueue';
  const ROOT_DIRECTORY_NAME = 'Brevess';
  // Keep reading the pre-1.0 directory so an upgrade never strands existing workspaces.
  const LEGACY_ROOT_DIRECTORY_NAME = 'SCI-Highlighter';
  const WORKSPACE_INDEX_PATH = 'workspace-index.json';
  const WORKSPACE_ROOT_PATH = 'workspaces';
  const NATIVE_DIRECTORY_BINDING_PATH = 'native-directory-binding.json';
  const NATIVE_DIRECTORY_BINDING_KIND = 'brevess-native-directory-binding';
  const PORTABLE_CONFIG_PATH = shared.PORTABLE_CONFIG_PATH ||
    'settings/portable-config.enc.json';
  const HANDLE_KEY = 'selected-directory';
  const META_KEY = 'meta';
  const MAX_ERROR_LENGTH = 240;
  const MAX_CONFLICTS = 50;
  let privacy = shared;
  if (typeof privacy.isExportSensitiveKey !== 'function' && typeof require === 'function') {
    try { privacy = require('./privacy-sanitizer.js'); } catch (_) {}
  }
  if (typeof privacy.isExportSensitiveKey !== 'function') {
    const error = new Error('PRIVACY_SANITIZER_UNAVAILABLE');
    error.code = 'PRIVACY_SANITIZER_UNAVAILABLE';
    throw error;
  }
  const FORBIDDEN_EXPORT_KEYS = new Set([
    'analysiscache', 'directoryhandle', 'directoryhandles', 'syncqueue',
    'cachestore', 'handlestore'
  ]);

  function forbiddenExportKey(value) {
    const key = String(value || '').toLowerCase().replace(/[^a-z0-9]/g, '');
    return privacy.isExportSensitiveKey(value) ||
      FORBIDDEN_EXPORT_KEYS.has(key) ||
      key.endsWith('cache') || key.endsWith('caches') ||
      key.endsWith('handle') || key.endsWith('handles') ||
      key.includes('syncqueue');
  }

  function fail(code) {
    const error = new Error(code);
    error.code = code;
    throw error;
  }

  function isPlainObject(value) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
    const prototype = Object.getPrototypeOf(value);
    return prototype === Object.prototype || prototype === null;
  }

  function cloneJsonLike(value) {
    if (Array.isArray(value)) return value.map(cloneJsonLike);
    if (!isPlainObject(value)) return value;
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [key, cloneJsonLike(item)])
    );
  }

  function sanitizeValue(value) {
    if (Array.isArray(value)) return value.map(sanitizeValue);
    if (!isPlainObject(value)) return value;
    return Object.fromEntries(
      Object.entries(value)
        .filter(([key]) => !forbiddenExportKey(key))
        .map(([key, item]) => [key, sanitizeValue(item)])
    );
  }

  function stableValue(value) {
    if (Array.isArray(value)) return value.map(stableValue);
    if (!isPlainObject(value)) return value;
    return Object.fromEntries(
      Object.keys(value).sort().map(key => [key, stableValue(value[key])])
    );
  }

  function stableStringify(value) {
    return JSON.stringify(stableValue(value));
  }

  function contentHash(content) {
    let hash = 2166136261;
    const text = String(content || '');
    for (let index = 0; index < text.length; index += 1) {
      hash ^= text.charCodeAt(index);
      hash = Math.imul(hash, 16777619);
    }
    return (hash >>> 0).toString(16).padStart(8, '0');
  }

  function normalizeRelativePath(value, { internal = false } = {}) {
    const raw = String(value || '').normalize('NFKC').trim().replace(/\\/g, '/');
    if (!raw || raw.length > 500 || raw.startsWith('/') ||
        /^[a-z][a-z0-9+.-]*:/i.test(raw) || /[\u0000-\u001f]/u.test(raw)) {
      fail('INVALID_RELATIVE_PATH');
    }
    const parts = raw.split('/').filter(Boolean);
    if (!parts.length || parts.some(part =>
      part === '.' || part === '..' || part.length > 180 || /[:*?"<>|]/u.test(part)
    )) fail('INVALID_RELATIVE_PATH');
    const normalized = parts.join('/');
    if (!internal && (
      normalized === 'index.json' || normalized.startsWith('backups/') ||
      normalized.startsWith('conflicts/')
    )) fail('INVALID_RELATIVE_PATH');
    return normalized;
  }

  function assertOrdinaryQueuePath(relativePath) {
    if (relativePath === PORTABLE_CONFIG_PATH) {
      fail('PORTABLE_CONFIG_REQUIRES_CAS');
    }
    return relativePath;
  }

  function validateRevision(value) {
    const revision = Number(value);
    if (!Number.isSafeInteger(revision) || revision < 0) fail('INVALID_REVISION');
    return revision;
  }

  function validateJsonAsset(value) {
    if (!isPlainObject(value) || value.schemaVersion !== 1) fail('INVALID_SCHEMA_VERSION');
    validateRevision(value.revision);
    return value;
  }

  function parseValidJson(content) {
    if (typeof content !== 'string' || !content.trim()) return null;
    try {
      return validateJsonAsset(JSON.parse(content));
    } catch (_) {
      return null;
    }
  }

  function defaultMeta() {
    return {
      pendingSequence: 0,
      conflictCount: 0,
      conflicts: [],
      lastConflict: null,
      lastError: '',
      lastErrorCode: '',
      lastErrorName: '',
      lastErrorPath: '',
      requiresReauthorization: false,
      requiresReselection: false,
      lastSyncAt: ''
    };
  }

  function createMemoryDirectoryHandleStore(initialHandle = null) {
    let handle = initialHandle;
    return {
      async load() { return handle; },
      async save(nextHandle) { handle = nextHandle || null; return handle; }
    };
  }

  function createMemorySyncQueue() {
    const pending = new Map();
    let meta = defaultMeta();
    let mutationTail = Promise.resolve();
    const serialize = operation => {
      const result = mutationTail.then(operation, operation);
      mutationTail = result.catch(() => undefined);
      return result;
    };
    return {
      async put(input) {
        return serialize(async () => {
          meta.pendingSequence += 1;
          const item = {
            ...cloneJsonLike(input),
            relativePath: String(input.relativePath),
            queueRevision: meta.pendingSequence
          };
          pending.set(item.relativePath, item);
          return cloneJsonLike(item);
        });
      },
      async get(relativePath) {
        await mutationTail;
        const item = pending.get(String(relativePath));
        return item ? cloneJsonLike(item) : null;
      },
      async getAll() {
        await mutationTail;
        return [...pending.values()].map(cloneJsonLike)
          .sort((first, second) => first.queueRevision - second.queueRevision);
      },
      async remove(relativePath, expectedQueueRevision) {
        return serialize(async () => {
          const current = pending.get(String(relativePath));
          if (!current || current.queueRevision !== expectedQueueRevision) return false;
          pending.delete(String(relativePath));
          return true;
        });
      },
      async getMeta() {
        await mutationTail;
        return cloneJsonLike(meta);
      },
      async setMeta(patch) {
        return serialize(async () => {
          meta = { ...meta, ...cloneJsonLike(patch) };
          return cloneJsonLike(meta);
        });
      }
    };
  }

  function requestToPromise(request) {
    return new Promise((resolve, reject) => {
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  }

  function transactionDone(transaction) {
    return new Promise((resolve, reject) => {
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error || new Error('IndexedDB transaction failed'));
      transaction.onabort = () => reject(transaction.error || new Error('IndexedDB transaction aborted'));
    });
  }

  function createDatabaseOpener(indexedDbRef) {
    return function openDatabase() {
      if (typeof shared.openUserDataDatabase !== 'function') {
        return Promise.reject(new Error('USER_DATA_DATABASE_UNAVAILABLE'));
      }
      return shared.openUserDataDatabase(indexedDbRef);
    };
  }

  // A stored handle identifies a directory, never a lasting permission.
  // Background checks pass no request callback and therefore cannot prompt.
  async function directoryHandlePermission(handle, request) {
    if (!handle) return 'unconfigured';
    const query = () => handle.queryPermission({ mode: 'readwrite' });
    try {
      const state = await query();
      if (state !== 'prompt' || !request || typeof handle.requestPermission !== 'function') return state;
      try { return await request(); }
      catch (_) {
        // Another window can have granted access while a prompt was pending.
        const current = await query();
        return current === 'prompt' ? 'unknown' : current;
      }
    } catch (_) { return 'unknown'; }
  }

  function createIndexedDbDirectoryHandleStore(indexedDbRef) {
    const openDatabase = createDatabaseOpener(indexedDbRef);
    async function load() {
      const database = await openDatabase();
      const transaction = database.transaction(DIRECTORY_HANDLE_STORE_NAME, 'readonly');
      const record = await requestToPromise(
        transaction.objectStore(DIRECTORY_HANDLE_STORE_NAME).get(HANDLE_KEY)
      );
      await transactionDone(transaction);
      return record?.handle || null;
    }
    async function save(handle) {
      const database = await openDatabase();
      const transaction = database.transaction(DIRECTORY_HANDLE_STORE_NAME, 'readwrite');
      transaction.objectStore(DIRECTORY_HANDLE_STORE_NAME).put({ key: HANDLE_KEY, handle });
      await transactionDone(transaction);
      return handle;
    }
    return { load, save };
  }

  function createIndexedDbSyncQueue(indexedDbRef) {
    const openDatabase = createDatabaseOpener(indexedDbRef);
    let mutationTail = Promise.resolve();
    const serialize = operation => {
      const result = mutationTail.then(operation, operation);
      mutationTail = result.catch(() => undefined);
      return result;
    };
    async function readRecord(key) {
      await mutationTail;
      const database = await openDatabase();
      const transaction = database.transaction(SYNC_QUEUE_STORE_NAME, 'readonly');
      const record = await requestToPromise(transaction.objectStore(SYNC_QUEUE_STORE_NAME).get(key));
      await transactionDone(transaction);
      return record || null;
    }
    async function put(input) {
      return serialize(async () => {
        const archive = queuedArticleArchive(input);
        const database = await openDatabase();
        const transaction = database.transaction(archive
          ? [DOCUMENT_STORE_NAME, SYNC_QUEUE_STORE_NAME] : SYNC_QUEUE_STORE_NAME, 'readwrite');
        const done = transactionDone(transaction);
        try {
          const store = transaction.objectStore(SYNC_QUEUE_STORE_NAME);
          if (archive) {
            const current = await requestToPromise(transaction.objectStore(DOCUMENT_STORE_NAME)
              .get(archive.documentId));
            if (!archiveMatchesDocument(archive, current)) {
              await done;
              fail('ARTICLE_ARCHIVE_DOCUMENT_CONFLICT');
            }
          }
          const meta = (await requestToPromise(store.get(META_KEY))) || { key: META_KEY, ...defaultMeta() };
          meta.pendingSequence += 1;
          const item = {
            ...cloneJsonLike(input),
            key: `pending:${input.relativePath}`,
            kind: 'pending',
            relativePath: String(input.relativePath),
            queueRevision: meta.pendingSequence
          };
          store.put(item);
          store.put(meta);
          await done;
          return cloneJsonLike(item);
        } catch (error) {
          try { transaction.abort(); } catch (_) {}
          await done.catch(() => undefined);
          throw error;
        }
      });
    }
    async function withCurrentArchive(item, operation) {
      const archive = queuedArticleArchive(item);
      if (!archive) return operation(false);
      return documentArchiveHelpers().withDocumentArchiveLock(indexedDbRef, archive.documentId, async () => {
        const database = await openDatabase();
        const transaction = database.transaction([DOCUMENT_STORE_NAME, SYNC_QUEUE_STORE_NAME], 'readonly');
        const done = transactionDone(transaction);
        try {
          const [current, queued] = await Promise.all([
            requestToPromise(transaction.objectStore(DOCUMENT_STORE_NAME).get(archive.documentId)),
            requestToPromise(transaction.objectStore(SYNC_QUEUE_STORE_NAME).get(`pending:${item.relativePath}`))
          ]);
          await done;
          if (!queued || queued.queueRevision !== item.queueRevision) return;
          return operation(!archiveMatchesDocument(archive, current));
        } catch (error) {
          await done.catch(() => undefined);
          throw error;
        }
      });
    }
    async function get(relativePath) {
      return cloneJsonLike(await readRecord(`pending:${relativePath}`));
    }
    async function getAll() {
      await mutationTail;
      const database = await openDatabase();
      const transaction = database.transaction(SYNC_QUEUE_STORE_NAME, 'readonly');
      const records = await requestToPromise(transaction.objectStore(SYNC_QUEUE_STORE_NAME).getAll());
      await transactionDone(transaction);
      return records.filter(item => item.kind === 'pending').map(cloneJsonLike)
        .sort((first, second) => first.queueRevision - second.queueRevision);
    }
    async function remove(relativePath, expectedQueueRevision) {
      return serialize(async () => {
        const database = await openDatabase();
        const transaction = database.transaction(SYNC_QUEUE_STORE_NAME, 'readwrite');
        const store = transaction.objectStore(SYNC_QUEUE_STORE_NAME);
        const key = `pending:${relativePath}`;
        const current = await requestToPromise(store.get(key));
        if (!current || current.queueRevision !== expectedQueueRevision) {
          await transactionDone(transaction);
          return false;
        }
        store.delete(key);
        await transactionDone(transaction);
        return true;
      });
    }
    async function getMeta() {
      const record = await readRecord(META_KEY);
      return { ...defaultMeta(), ...(record || {}) };
    }
    async function setMeta(patch) {
      return serialize(async () => {
        const database = await openDatabase();
        const transaction = database.transaction(SYNC_QUEUE_STORE_NAME, 'readwrite');
        const store = transaction.objectStore(SYNC_QUEUE_STORE_NAME);
        const current = (await requestToPromise(store.get(META_KEY))) || {
          key: META_KEY, ...defaultMeta()
        };
        const next = { ...current, ...cloneJsonLike(patch), key: META_KEY };
        store.put(next);
        await transactionDone(transaction);
        return cloneJsonLike(next);
      });
    }
    return { put, get, getAll, remove, getMeta, setMeta, withCurrentArchive };
  }

  function documentArchiveHelpers() {
    if (typeof shared.withDocumentArchiveLock === 'function') return shared;
    if (typeof require === 'function') return require('./document-store.js');
    fail('DOCUMENT_ARCHIVE_COORDINATION_UNAVAILABLE');
  }

  function queuedArticleArchive(item) {
    if (item.type !== 'json') return null;
    const value = JSON.parse(item.content);
    if (value?.kind !== 'sci-logic-highlighter-article') return null;
    // Validate durable rows too, including queues saved by earlier versions.
    return shared.validateArticleArchive(value);
  }

  function archiveMatchesDocument(archive, current) {
    if (current === undefined || current === null) return true;
    const normalize = documentArchiveHelpers().normalizeDocumentRecord;
    return stableStringify(normalize(current).annotations) ===
      stableStringify(normalize(archive.documentRecord).annotations);
  }

  function saveDirectoryHandle(indexedDbRef, handle) {
    return createIndexedDbDirectoryHandleStore(indexedDbRef).save(handle);
  }

  function loadDirectoryHandle(indexedDbRef) {
    return createIndexedDbDirectoryHandleStore(indexedDbRef).load();
  }

  function backupRelativePath(relativePath) {
    const path = normalizeRelativePath(relativePath, { internal: true });
    const slash = path.lastIndexOf('/');
    const directory = slash >= 0 ? `${path.slice(0, slash + 1)}` : '';
    const filename = slash >= 0 ? path.slice(slash + 1) : path;
    const dot = filename.lastIndexOf('.');
    const stem = dot > 0 ? filename.slice(0, dot) : filename;
    const extension = dot > 0 ? filename.slice(dot) : '.txt';
    return `backups/${directory}${stem}.previous${extension}`;
  }

  function conflictRelativePath(relativePath, revision, sourceId) {
    const path = normalizeRelativePath(relativePath, { internal: true });
    const slash = path.lastIndexOf('/');
    const directory = slash >= 0 ? `${path.slice(0, slash + 1)}` : '';
    const filename = slash >= 0 ? path.slice(slash + 1) : path;
    const dot = filename.lastIndexOf('.');
    const stem = dot > 0 ? filename.slice(0, dot) : filename;
    const extension = dot > 0 ? filename.slice(dot) : '.txt';
    const safeSource = String(sourceId || 'unknown').replace(/[^a-z0-9_-]/gi, '_').slice(0, 40);
    return `conflicts/${directory}${stem}.r${revision}.${safeSource}${extension}`;
  }

  async function getRootDirectory(handle, create) {
    try {
      return await handle.getDirectoryHandle(ROOT_DIRECTORY_NAME, { create: false });
    } catch (error) {
      if (error?.name !== 'NotFoundError') throw error;
    }
    try {
      return await handle.getDirectoryHandle(LEGACY_ROOT_DIRECTORY_NAME, { create: false });
    } catch (error) {
      if (error?.name !== 'NotFoundError') throw error;
    }
    return handle.getDirectoryHandle(ROOT_DIRECTORY_NAME, { create });
  }

  async function getFileHandle(root, relativePath, create) {
    const parts = normalizeRelativePath(relativePath, { internal: true }).split('/');
    const filename = parts.pop();
    let directory = root;
    for (const part of parts) {
      directory = await directory.getDirectoryHandle(part, { create });
    }
    return directory.getFileHandle(filename, { create });
  }

  async function getDirectoryAtPath(root, relativePath) {
    const parts = normalizeRelativePath(relativePath, { internal: true }).split('/');
    let directory = root;
    for (const part of parts) {
      directory = await directory.getDirectoryHandle(part, { create: false });
    }
    return directory;
  }

  const offlineSnapshotFile = path => /^workspaces\/[^/]+\/article\/offline-snapshot\.html$/u.test(path);
  const diskSnapshotMarker = /^(<!doctype html>)<!--BREVESS-WORKSPACE-V1:([^>]{1,32768})-->/iu;

  function readableSnapshotFile(json) {
    const envelope = JSON.parse(json);
    if (envelope.kind !== 'sci-logic-highlighter-workspace-asset' ||
        envelope.relativePath !== 'article/offline-snapshot.html' ||
        typeof envelope.data !== 'string' || !/^<!doctype html>/iu.test(envelope.data)) return json;
    const { data, ...header } = envelope;
    const receipt = encodeURIComponent(JSON.stringify({ header, htmlHash: contentHash(data) })).replace(/-/gu, '%2D');
    return data.replace(/^<!doctype html>/iu, tag => tag + '<!--BREVESS-WORKSPACE-V1:' + receipt + '-->');
  }

  function snapshotEnvelopeFromDisk(text) {
    if (!/^<!doctype html>/iu.test(text)) return text; // Older releases wrote the JSON envelope directly.
    const found = diskSnapshotMarker.exec(text);
    if (!found) fail('WORKSPACE_ASSET_IDENTITY_CONFLICT');
    let receipt;
    try { receipt = JSON.parse(decodeURIComponent(found[2])); } catch (_) { fail('WORKSPACE_ASSET_IDENTITY_CONFLICT'); }
    const data = found[1] + text.slice(found[0].length);
    if (receipt?.header?.kind !== 'sci-logic-highlighter-workspace-asset' ||
        receipt.header.relativePath !== 'article/offline-snapshot.html' || receipt.htmlHash !== contentHash(data)) {
      fail('WORKSPACE_ASSET_IDENTITY_CONFLICT');
    }
    return JSON.stringify(stableValue({ ...receipt.header, data }), null, 2) + '\n';
  }

  async function readText(root, relativePath, raw = false) {
    try {
      const handle = await getFileHandle(root, relativePath, false);
      const text = await (await handle.getFile()).text();
      return !raw && offlineSnapshotFile(relativePath) ? snapshotEnvelopeFromDisk(text) : text;
    } catch (error) {
      if (error?.name === 'NotFoundError') return null;
      throw error;
    }
  }

  async function writeText(root, relativePath, content) {
    const retryableNames = new Set([
      'AbortError', 'InvalidStateError', 'NoModificationAllowedError',
      'OperationError', 'UnknownError', 'NotFoundError', 'NotReadableError'
    ]);
    const stored = offlineSnapshotFile(relativePath) ? readableSnapshotFile(content) : String(content);
    let lastError = null;
    for (let attempt = 0; attempt < 5; attempt += 1) {
      let writable = null;
      try {
        const handle = await getFileHandle(root, relativePath, true);
        writable = await handle.createWritable();
        await writable.write(stored);
        await writable.close();
        return;
      } catch (error) {
        lastError = error;
        await writable?.abort?.().catch?.(() => undefined);
        if (!retryableNames.has(String(error?.name || '')) || attempt >= 4) {
          throw error;
        }
        await new Promise(resolve => setTimeout(resolve, 80 * (attempt + 1)));
      }
    }
    throw lastError || new Error('DIRECTORY_WRITE_FAILED');
  }

  function binaryBytes(value) {
    if (value instanceof Uint8Array) return value;
    if (value instanceof ArrayBuffer) return new Uint8Array(value);
    if (ArrayBuffer.isView(value)) {
      return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
    }
    fail('INVALID_BINARY_ASSET');
  }

  async function readBinary(root, relativePath) {
    try {
      const handle = await getFileHandle(root, relativePath, false);
      const file = await handle.getFile();
      return new Uint8Array(await file.arrayBuffer());
    } catch (error) {
      if (error?.name === 'NotFoundError') return null;
      throw error;
    }
  }

  async function writeBinary(root, relativePath, value) {
    const bytes = binaryBytes(value);
    if (!bytes.length || bytes.byteLength > 96 * 1024 * 1024) {
      fail('INVALID_BINARY_ASSET');
    }
    const retryableNames = new Set([
      'AbortError', 'InvalidStateError', 'NoModificationAllowedError',
      'OperationError', 'UnknownError', 'NotFoundError', 'NotReadableError'
    ]);
    let lastError = null;
    for (let attempt = 0; attempt < 5; attempt += 1) {
      let writable = null;
      try {
        const handle = await getFileHandle(root, relativePath, true);
        writable = await handle.createWritable();
        await writable.write(bytes);
        await writable.close();
        return;
      } catch (error) {
        lastError = error;
        await writable?.abort?.().catch?.(() => undefined);
        if (!retryableNames.has(String(error?.name || '')) || attempt >= 4) throw error;
        await new Promise(resolve => setTimeout(resolve, 80 * (attempt + 1)));
      }
    }
    throw lastError || new Error('DIRECTORY_BINARY_WRITE_FAILED');
  }

  function workspaceManifest(input, assets) {
    if (typeof shared.validateWorkspaceManifest !== 'function' ||
        typeof shared.createWorkspaceManifest !== 'function') {
      fail('WORKSPACE_SCHEMA_UNAVAILABLE');
    }
    if (input?.kind === shared.WORKSPACE_MANIFEST_KIND) {
      return shared.validateWorkspaceManifest(input);
    }
    return shared.createWorkspaceManifest(input, assets || []);
  }

  function workspaceDirectory(input) {
    const manifest = workspaceManifest(input);
    return {
      manifest,
      rootPath: `${WORKSPACE_ROOT_PATH}/${manifest.directoryName}`,
      manifestPath: `${WORKSPACE_ROOT_PATH}/${manifest.directoryName}/manifest.json`
    };
  }

  function workspaceAssetPath(input, relativePath) {
    const location = workspaceDirectory(input);
    const assetPath = shared.normalizeWorkspaceRelativePath(relativePath);
    if (assetPath === 'manifest.json') fail('INVALID_WORKSPACE_ASSET_PATH');
    return { ...location, assetPath, fullPath: `${location.rootPath}/${assetPath}` };
  }

  function workspaceIndexWithManifest(indexInput, manifestInput, revision) {
    const manifest = shared.validateWorkspaceManifest(manifestInput);
    const current = indexInput && Array.isArray(indexInput.workspaces)
      ? shared.validateWorkspaceIndex(indexInput)
      : shared.createWorkspaceIndex([]);
    const entry = shared.createWorkspaceIndex([manifest]).workspaces[0];
    const workspaces = current.workspaces.filter(item => item.workspaceId !== manifest.workspaceId);
    workspaces.push(entry);
    workspaces.sort((first, second) => first.workspaceId.localeCompare(second.workspaceId));
    return shared.validateWorkspaceIndex({
      schemaVersion: 1,
      kind: shared.WORKSPACE_INDEX_KIND,
      revision: Math.max(Number(current.revision || 0) + 1, Number(revision || 0)),
      updatedAt: manifest.updatedAt || new Date().toISOString(),
      workspaces
    });
  }

  function compareWorkspaceIndexEntries(left, right) {
    const fields = ['workspaceGeneration', 'revision'];
    for (const field of fields) {
      const difference = (Number(left?.[field]) || 0) - (Number(right?.[field]) || 0);
      if (difference) return difference;
    }
    const updatedDifference = String(left?.updatedAt || '')
      .localeCompare(String(right?.updatedAt || ''));
    if (updatedDifference) return updatedDifference;
    return String(left?.contentHash || '').localeCompare(String(right?.contentHash || ''));
  }

  function mergeWorkspaceIndexes(existingInput, incomingInput) {
    const existing = shared.validateWorkspaceIndex(existingInput);
    const incoming = shared.validateWorkspaceIndex(incomingInput);
    const entries = new Map();
    for (const entry of [...existing.workspaces, ...incoming.workspaces]) {
      const current = entries.get(entry.workspaceId);
      if (!current || compareWorkspaceIndexEntries(entry, current) >= 0) {
        entries.set(entry.workspaceId, entry);
      }
    }
    return shared.validateWorkspaceIndex({
      schemaVersion: 1,
      kind: shared.WORKSPACE_INDEX_KIND,
      revision: Math.max(existing.revision, incoming.revision) + 1,
      updatedAt: new Date().toISOString(),
      workspaces: [...entries.values()]
    });
  }

  function validIndex(value) {
    if (!isPlainObject(value) || value.schemaVersion !== 1 || !Array.isArray(value.assets)) {
      fail('INVALID_INDEX');
    }
    const assets = [];
    let invalidAssets = 0;
    value.assets.forEach(asset => {
      try {
        if (!isPlainObject(asset)) fail('INVALID_INDEX_ASSET');
        const path = normalizeRelativePath(asset.path);
        const allowed = path === 'categories.json' ||
          /^annotations\/[^/]+\.json$/u.test(path) ||
          /^articles\/[a-f0-9]{8}\.json$/u.test(path) ||
          path === WORKSPACE_INDEX_PATH ||
          /^workspaces\/[^/]+\/.+/u.test(path) ||
          path === 'corpus/feedback.jsonl';
        if (!allowed) fail('INVALID_INDEX_ASSET');
        assets.push({
          path,
          revision: validateRevision(asset.revision),
          type: asset.type === 'binary' ? 'binary' :
            (asset.type === 'text' ? 'text' : 'json'),
          sourceId: String(asset.sourceId || ''),
          contentHash: String(asset.contentHash || '')
        });
      } catch (_) {
        invalidAssets += 1;
      }
    });
    const revision = value.revision === undefined ? 0 : validateRevision(value.revision);
    return { schemaVersion: 1, revision, assets, invalidAssets };
  }

  function createDirectorySync({
    handleStore = createMemoryDirectoryHandleStore(),
    queueStore = createMemorySyncQueue(),
    workspaceAssetStore,
    sourceId = 'extension',
    assetImporter = async () => ({ imported: false, reason: 'unsupported' }),
    bundleExporter = async () => ({ schemaVersion: 1 }),
    cryptoRef = globalThis.crypto,
    now = Date.now
  } = {}) {
    let activeFlush = null;
    let rerunRequested = false;
    let rerunImporter = null;
    let workspaceMutationTail = Promise.resolve();
    const directJsonMutationTails = new Map();

    function serializeWorkspaceMutation(operation) {
      const result = workspaceMutationTail.then(operation, operation);
      workspaceMutationTail = result.catch(() => undefined);
      return result;
    }

    function serializeDirectJsonMutation(relativePath, operation) {
      const previous = directJsonMutationTails.get(relativePath) || Promise.resolve();
      const result = previous.then(operation, operation);
      const settled = result.catch(() => undefined);
      directJsonMutationTails.set(relativePath, settled);
      settled.then(() => {
        if (directJsonMutationTails.get(relativePath) === settled) {
          directJsonMutationTails.delete(relativePath);
        }
      });
      return result;
    }

    function directoryError(code, details = {}) {
      const error = new Error(code);
      error.code = code;
      Object.assign(error, details);
      return error;
    }

    function nativeDirectoryOperation(operation) {
      return serializeWorkspaceMutation(async () => {
        try { return await operation(); } catch (error) {
          if (String(error?.code || '').startsWith('WORKSPACE_DIRECTORY_')) throw error;
          if (error?.name === 'NotAllowedError' || error?.name === 'SecurityError') {
            fail('WORKSPACE_DIRECTORY_PERMISSION_REQUIRED');
          }
          fail('WORKSPACE_DIRECTORY_IO_ERROR');
        }
      });
    }

    async function nativeDirectoryRoot() {
      const handle = await handleStore.load();
      if (!handle) fail('WORKSPACE_DIRECTORY_UNCONFIGURED');
      if (await permissionState(handle) !== 'granted') {
        fail('WORKSPACE_DIRECTORY_PERMISSION_REQUIRED');
      }
      let root;
      try { root = await getRootDirectory(handle, false); } catch (error) {
        if (error?.name === 'NotFoundError') fail('WORKSPACE_DIRECTORY_ROOT_MISSING');
        throw error;
      }
      const rootName = String(root?.name || '');
      if (![ROOT_DIRECTORY_NAME, LEGACY_ROOT_DIRECTORY_NAME].includes(rootName)) {
        fail('WORKSPACE_DIRECTORY_ROOT_MISSING');
      }
      return { handle, root, rootName };
    }

    async function assertNativeDirectoryRootCurrent(context) {
      const handle = await handleStore.load();
      const sameEntry = async (left, right) => Boolean(left && right &&
        (left === right || (typeof left.isSameEntry === 'function' && await left.isSameEntry(right))));
      if (!await sameEntry(context.handle, handle)) fail('WORKSPACE_DIRECTORY_ROOT_CHANGED');
      if (await permissionState(handle) !== 'granted') fail('WORKSPACE_DIRECTORY_PERMISSION_REQUIRED');
      let root;
      try { root = await getRootDirectory(handle, false); } catch (error) {
        if (error?.name === 'NotFoundError') fail('WORKSPACE_DIRECTORY_ROOT_CHANGED');
        throw error;
      }
      if (!await sameEntry(context.root, root)) fail('WORKSPACE_DIRECTORY_ROOT_CHANGED');
    }

    async function readNativeDirectoryProof(root, allowMissing = false) {
      const content = await readText(root, NATIVE_DIRECTORY_BINDING_PATH);
      if (content === null) {
        if (allowMissing) return null;
        fail('WORKSPACE_DIRECTORY_BINDING_MISSING');
      }
      let value;
      try { value = content.length <= 4096 ? JSON.parse(content) : null; } catch (_) {}
      if (!isPlainObject(value) ||
          Object.keys(value).sort().join(',') !== 'challenge,expiresAt,kind,rootId,schemaVersion' ||
          value.schemaVersion !== 1 || value.kind !== NATIVE_DIRECTORY_BINDING_KIND ||
          typeof value.rootId !== 'string' || typeof value.challenge !== 'string' ||
          !/^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/u.test(value.rootId) ||
          !/^[a-f0-9]{64}$/u.test(value.challenge) ||
          !Number.isSafeInteger(value.expiresAt) || value.expiresAt <= 0) {
        fail('WORKSPACE_DIRECTORY_BINDING_INVALID');
      }
      // Expiry limits native binding attempts, not subsequent read-only root identity checks.
      return value;
    }

    function readNativeDirectoryBinding() {
      return nativeDirectoryOperation(async () => {
        const context = await nativeDirectoryRoot();
        const proof = await readNativeDirectoryProof(context.root);
        await assertNativeDirectoryRootCurrent(context);
        return { rootId: proof.rootId, rootName: context.rootName };
      });
    }

    function prepareNativeDirectoryBinding() {
      return nativeDirectoryOperation(() => serializeDirectJsonMutation(NATIVE_DIRECTORY_BINDING_PATH, async () => {
        const context = await nativeDirectoryRoot();
        const previous = await readNativeDirectoryProof(context.root, true);
        if (typeof cryptoRef?.getRandomValues !== 'function') fail('WORKSPACE_DIRECTORY_CRYPTO_UNAVAILABLE');
        const bytes = new Uint8Array(48);
        try { cryptoRef.getRandomValues(bytes); } catch (_) { fail('WORKSPACE_DIRECTORY_CRYPTO_UNAVAILABLE'); }
        const hex = values => [...values].map(value => value.toString(16).padStart(2, '0')).join('');
        bytes[6] = (bytes[6] & 0x0f) | 0x40;
        bytes[8] = (bytes[8] & 0x3f) | 0x80;
        const idHex = hex(bytes.slice(0, 16));
        const rootId = previous?.rootId ||
          `${idHex.slice(0, 8)}-${idHex.slice(8, 12)}-${idHex.slice(12, 16)}-${idHex.slice(16, 20)}-${idHex.slice(20)}`;
        const expiresAt = now() + 5 * 60 * 1000;
        if (!Number.isSafeInteger(expiresAt) || expiresAt <= 0) fail('WORKSPACE_DIRECTORY_BINDING_INVALID');
        const proof = { schemaVersion: 1, kind: NATIVE_DIRECTORY_BINDING_KIND,
          rootId, challenge: hex(bytes.slice(16)), expiresAt };
        await assertNativeDirectoryRootCurrent(context);
        await writeText(context.root, NATIVE_DIRECTORY_BINDING_PATH, `${JSON.stringify(proof, null, 2)}\n`);
        await assertNativeDirectoryRootCurrent(context);
        return { rootId, rootName: context.rootName, challenge: proof.challenge, expiresAt };
      }));
    }

    function validateNativeWorkspaceDirectoryName(value) {
      try {
        if (typeof value !== 'string' || value.includes('/') || value.includes('\\') ||
            /[. ]$/u.test(value) || shared.normalizeWorkspaceRelativePath(value) !== value) {
          fail('WORKSPACE_DIRECTORY_PATH_INVALID');
        }
      } catch (_) { fail('WORKSPACE_DIRECTORY_PATH_INVALID'); }
    }

    function nativeWorkspaceIdentityMatches(actual, expected) {
      return ['workspaceId', 'workspaceGeneration', 'canonicalUrl', 'directoryName', 'contentHash']
        .every(key => actual[key] === expected[key]);
    }

    async function assertNativeWorkspaceSynced(expected, diskEntry) {
      const prefix = `${WORKSPACE_ROOT_PATH}/${expected.directoryName}/`;
      const pending = await queueStore.getAll();
      for (const item of pending) {
        const path = normalizeRelativePath(item.relativePath, { internal: true });
        if (path.startsWith(prefix)) fail('WORKSPACE_DIRECTORY_NOT_SYNCED');
        if (path !== WORKSPACE_INDEX_PATH) continue;
        let queuedEntry;
        try {
          const index = shared.validateWorkspaceIndex(JSON.parse(item.content));
          queuedEntry = index.workspaces.find(entry => entry.workspaceId === expected.workspaceId);
        } catch (_) { fail('WORKSPACE_DIRECTORY_NOT_SYNCED'); }
        // A shared index update for another paper must not block this paper.
        if (stableStringify(queuedEntry) !== stableStringify(diskEntry)) {
          fail('WORKSPACE_DIRECTORY_NOT_SYNCED');
        }
      }
    }

    function getWorkspaceDirectoryOpenTarget(workspace) {
      return nativeDirectoryOperation(async () => {
        const context = await nativeDirectoryRoot();
        const proof = await readNativeDirectoryProof(context.root);
        validateNativeWorkspaceDirectoryName(workspace?.directoryName);
        let expected;
        try { expected = workspaceManifest(workspace); } catch (_) { fail('WORKSPACE_DIRECTORY_IDENTITY_MISMATCH'); }
        if (!Number.isSafeInteger(workspace?.workspaceGeneration) || workspace.workspaceGeneration < 0 ||
            ['workspaceId', 'workspaceGeneration', 'canonicalUrl', 'directoryName'].some(key => workspace[key] !== expected[key])) {
          fail('WORKSPACE_DIRECTORY_IDENTITY_MISMATCH');
        }
        let index;
        try { index = await loadWorkspaceIndexForRead(context.root); } catch (error) {
          if (error?.code === 'INVALID_WORKSPACE_INDEX') fail('WORKSPACE_DIRECTORY_MANIFEST_INVALID');
          throw error;
        }
        const entry = index.workspaces.find(item => item.workspaceId === expected.workspaceId);
        if (!entry) fail('WORKSPACE_DIRECTORY_NOT_SYNCED');
        validateNativeWorkspaceDirectoryName(entry.directoryName);
        await assertNativeWorkspaceSynced(expected, entry);
        if (!nativeWorkspaceIdentityMatches(entry, expected)) fail('WORKSPACE_DIRECTORY_IDENTITY_MISMATCH');
        let content;
        try {
          await getDirectoryAtPath(context.root, `${WORKSPACE_ROOT_PATH}/${expected.directoryName}`);
          content = await readText(context.root, entry.manifestPath);
        } catch (error) {
          if (error?.name === 'NotFoundError') fail('WORKSPACE_DIRECTORY_NOT_SYNCED');
          throw error;
        }
        if (content === null) fail('WORKSPACE_DIRECTORY_NOT_SYNCED');
        let manifest;
        let rawManifest;
        try {
          rawManifest = JSON.parse(content);
          manifest = shared.validateWorkspaceManifest(rawManifest);
        } catch (_) {
          fail('WORKSPACE_DIRECTORY_MANIFEST_INVALID');
        }
        validateNativeWorkspaceDirectoryName(manifest.directoryName);
        if (!nativeWorkspaceIdentityMatches(rawManifest, manifest) ||
            !nativeWorkspaceIdentityMatches(manifest, expected) ||
            stableStringify(shared.createWorkspaceIndex([manifest]).workspaces[0]) !== stableStringify(entry)) {
          fail('WORKSPACE_DIRECTORY_IDENTITY_MISMATCH');
        }
        await assertNativeDirectoryRootCurrent(context);
        await assertNativeWorkspaceSynced(expected, entry);
        return { rootId: proof.rootId, rootName: context.rootName,
          workspaceId: manifest.workspaceId, workspaceGeneration: manifest.workspaceGeneration,
          canonicalUrl: manifest.canonicalUrl, directoryName: manifest.directoryName };
      });
    }

    async function discardQueuedPortableConfig() {
      while (true) {
        const queued = await queueStore.get(PORTABLE_CONFIG_PATH);
        if (!queued) return false;
        if (await queueStore.remove(PORTABLE_CONFIG_PATH, queued.queueRevision)) {
          return true;
        }
      }
    }

    function validatePortableCasEnvelope(input) {
      if (typeof shared.validatePortableEnvelope !== 'function') {
        fail('PORTABLE_CONFIG_SCHEMA_UNAVAILABLE');
      }
      try {
        return shared.validatePortableEnvelope(cloneJsonLike(input));
      } catch (error) {
        if (error?.code === 'PORTABLE_CONFIG_ENVELOPE_FIELDS_INVALID') {
          fail('PORTABLE_CONFIG_ENVELOPE_UNSAFE');
        }
        throw error;
      }
    }

    async function compareAndSwapJson(relativePath, input, options = {}) {
      const normalizedPath = normalizeRelativePath(relativePath);
      if (normalizedPath !== PORTABLE_CONFIG_PATH) {
        fail('DIRECTORY_CAS_PATH_UNSUPPORTED');
      }
      const mode = options.mode === 'create' ? 'create' :
        (options.mode === 'update' ? 'update' : '');
      if (!mode) fail('DIRECTORY_CAS_MODE_INVALID');
      const incoming = validatePortableCasEnvelope(input);
      const expected = mode === 'update'
        ? validatePortableCasEnvelope(options.expected) : null;
      if (mode === 'update' && (
        incoming.backupId !== expected.backupId ||
        incoming.revision !== expected.revision + 1
      )) fail('DIRECTORY_CAS_UPDATE_INVALID');

      return serializeDirectJsonMutation(normalizedPath, async () => {
        await discardQueuedPortableConfig();
        const handle = await handleStore.load();
        const permission = await permissionState(handle);
        if (!handle || permission !== 'granted') {
          throw directoryError('DIRECTORY_PERMISSION_REQUIRED', { permission });
        }
        let root = null;
        try {
          root = await getRootDirectory(handle, mode === 'create');
        } catch (error) {
          if (error?.name !== 'NotFoundError') throw error;
        }
        let content = null;
        if (root) content = await readText(root, normalizedPath);

        if (mode === 'create') {
          if (content !== null) {
            throw directoryError('DIRECTORY_CAS_CONFLICT', {
              mode, expectedRevision: null, actualRevision: null
            });
          }
          if (!root) root = await getRootDirectory(handle, true);
        } else {
          if (content === null) {
            throw directoryError('DIRECTORY_CAS_CONFLICT', {
              mode, expectedRevision: expected.revision, actualRevision: null
            });
          }
          let current;
          try {
            current = validatePortableCasEnvelope(JSON.parse(content));
          } catch (_) {
            throw directoryError('DIRECTORY_CAS_CURRENT_INVALID', {
              mode, expectedRevision: expected.revision
            });
          }
          if (stableStringify(current) !== stableStringify(expected)) {
            throw directoryError('DIRECTORY_CAS_CONFLICT', {
              mode,
              expectedRevision: expected.revision,
              actualRevision: current.revision
            });
          }
          await writeText(root, backupRelativePath(normalizedPath),
            `${JSON.stringify(stableValue(current), null, 2)}\n`);
        }

        await writeText(root, normalizedPath,
          `${JSON.stringify(stableValue(incoming), null, 2)}\n`);
        return {
          committed: true,
          permission: 'granted',
          mode,
          revision: incoming.revision,
          previousRevision: expected ? expected.revision : null
        };
      });
    }

    const permissionState = directoryHandlePermission;

    async function saveDirectoryHandleMethod(handle) {
      if (!handle || typeof handle.getDirectoryHandle !== 'function') fail('INVALID_DIRECTORY_HANDLE');
      await handleStore.save(handle);
      return { name: String(handle.name || ''), permission: await permissionState(handle) };
    }

    async function getDirectoryHandleMethod() {
      return handleStore.load();
    }

    async function requestDirectoryPermission() {
      const handle = await handleStore.load();
      if (!handle) return { permission: 'unconfigured', granted: false };
      const permission = await directoryHandlePermission(handle,
        () => handle.requestPermission({ mode: 'readwrite' }));
      return { permission, granted: permission === 'granted' };
    }

    async function enqueueJson(relativePath, input) {
      const path = assertOrdinaryQueuePath(normalizeRelativePath(relativePath));
      const sanitized = sanitizeValue(cloneJsonLike(input));
      validateJsonAsset(sanitized);
      if (!sanitized.sourceId) sanitized.sourceId = sourceId;
      const content = `${JSON.stringify(stableValue(sanitized), null, 2)}\n`;
      return queueStore.put({
        relativePath: path,
        type: 'json',
        content,
        revision: sanitized.revision,
        sourceId: String(sanitized.sourceId),
        contentHash: contentHash(stableStringify(sanitized))
      });
    }

    async function enqueueText(relativePath, value) {
      const path = assertOrdinaryQueuePath(normalizeRelativePath(relativePath));
      const previous = await queueStore.get(path);
      const revision = Math.max(Date.now(), Number(previous?.revision || 0) + 1);
      const content = String(value ?? '');
      return queueStore.put({
        relativePath: path,
        type: 'text',
        content,
        revision,
        sourceId,
        contentHash: contentHash(content)
      });
    }

    async function enqueueWorkspaceJson(relativePath, input) {
      const path = assertOrdinaryQueuePath(normalizeRelativePath(relativePath));
      if (typeof shared.assertWorkspaceSafeValue !== 'function') {
        fail('WORKSPACE_SCHEMA_UNAVAILABLE');
      }
      shared.assertWorkspaceSafeValue(input);
      const value = cloneJsonLike(input);
      validateJsonAsset(value);
      const content = `${JSON.stringify(stableValue(value), null, 2)}\n`;
      return queueStore.put({
        relativePath: path,
        type: 'json',
        content,
        revision: value.revision,
        sourceId: String(value.sourceId || sourceId),
        contentHash: contentHash(stableStringify(value))
      });
    }

    async function readQueuedJson(relativePath) {
      const queued = await queueStore.get(relativePath);
      if (queued?.content) {
        try { return JSON.parse(queued.content); } catch (_) { fail('INVALID_JSON_ASSET'); }
      }
      return null;
    }

    async function enqueueWorkspaceBinary(workspaceInput, relativePath, input, metadata = {}) {
      const location = workspaceAssetPath(workspaceInput, relativePath);
      const bytes = binaryBytes(input);
      if (!bytes.length || bytes.byteLength > 96 * 1024 * 1024) {
        fail('INVALID_BINARY_ASSET');
      }
      const revision = validateRevision(metadata.revision ?? Date.now());
      const declaredHash = String(metadata.contentHash || '').toLowerCase();
      if (!/^[a-f0-9]{64}$/u.test(declaredHash)) fail('INVALID_BINARY_HASH');
      return queueStore.put({
        relativePath: location.fullPath,
        type: 'binary',
        content: new Uint8Array(bytes),
        revision,
        sourceId: String(metadata.sourceId || sourceId),
        contentHash: declaredHash
      });
    }

    // A PDF original may exceed the image queue size. Stream its verified Blob
    // into a content-addressed file and commit the writable only for the same paper.
    async function writeWorkspacePdfAttachment(workspace, attachment, getBlob, checkCurrent) {
      const hash = attachment.sha256;
      if (!/^[a-f0-9]{64}$/u.test(hash) || attachment.kind !== 'pdf') fail('INVALID_BINARY_HASH');
      const stem = Array.from(attachment.name.normalize('NFKC').replace(/\.pdf$/iu, '')
        .replace(/[\x00-\x1f\x7f<>:"/\\|?*]/gu,'_')).slice(0,40).join('').trim() || 'article';
      const path = 'attachments/' + stem + '-' + hash + '.pdf';
      const location = workspaceAssetPath(workspace, path);
      const handle = await handleStore.load();
      if (await permissionState(handle) !== 'granted') fail('DIRECTORY_PERMISSION_REQUIRED');
      const root = await getRootDirectory(handle, true);
      const write = async () => {
        await checkCurrent();
        const fileHandle = await getFileHandle(root, location.fullPath, true);
        const existing = await fileHandle.getFile();
        if (existing.size) {
          if (existing.size !== attachment.size) fail('PDF_ATTACHMENT_FILE_CONFLICT');
          const digest = await cryptoRef.subtle.digest('SHA-256', await existing.arrayBuffer());
          if (Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2,'0')).join('') !== hash)
            fail('PDF_ATTACHMENT_FILE_CONFLICT');
          return { relativePath:path, unchanged:true };
        }
        const bytes = await getBlob();
        await checkCurrent();
        const writable = await fileHandle.createWritable();
        try { await writable.write(bytes); await checkCurrent(); await writable.close(); }
        catch (error) { await writable.abort().catch(() => {}); throw error; }
        return { relativePath:path, saved:true };
      };
      return globalThis.navigator?.locks ? navigator.locks.request('brevess:pdf-attachment:'+location.fullPath, write) : write();
    }

    async function readWorkspaceBinary(workspaceInput, relativePath) {
      const location = workspaceAssetPath(workspaceInput, relativePath);
      const handle = await handleStore.load();
      const permission = await permissionState(handle);
      if (!handle || permission !== 'granted') {
        return { permission, found: false, bytes: null };
      }
      let root;
      try { root = await getRootDirectory(handle, false); } catch (error) {
        if (error?.name === 'NotFoundError') {
          return { permission, found: false, bytes: null };
        }
        throw error;
      }
      const bytes = await readBinary(root, location.fullPath);
      return { permission, found: Boolean(bytes?.length), bytes };
    }

    async function readDiskJson(relativePath) {
      const handle = await handleStore.load();
      if (!handle || await permissionState(handle) !== 'granted') return null;
      let root;
      try { root = await getRootDirectory(handle, false); } catch (error) {
        if (error?.name === 'NotFoundError') return null;
        throw error;
      }
      const content = await readText(root, relativePath);
      if (content === null) return null;
      try { return JSON.parse(content); } catch (_) { fail('INVALID_JSON_ASSET'); }
    }

    async function readQueuedAndDiskJson(relativePath) {
      const queued = await readQueuedJson(relativePath);
      const disk = await readDiskJson(relativePath);
      return { queued, disk };
    }

    async function readQueuedOrDiskJson(relativePath) {
      const queued = await readQueuedJson(relativePath);
      return queued || readDiskJson(relativePath);
    }

    async function enqueueWorkspaceAssetNow(workspaceInput, relativePath, input, metadata = {}) {
      const location = workspaceAssetPath(workspaceInput, relativePath);
      const baseManifest = location.manifest;
      if (baseManifest.workspaceGeneration !== (metadata.workspaceGeneration ??
          baseManifest.workspaceGeneration)) fail('WORKSPACE_GENERATION_CONFLICT');
      if (typeof shared.assertWorkspaceSafeValue !== 'function') {
        fail('WORKSPACE_SCHEMA_UNAVAILABLE');
      }
      shared.assertWorkspaceSafeValue(input);
      const data = cloneJsonLike(input);
      const requestedRevision = validateRevision(metadata.revision ?? Date.now());
      const existingAssetCandidates = await readQueuedAndDiskJson(location.fullPath);
      if (Object.hasOwn(metadata, 'expectedDirectoryAsset')) {
        const expected = metadata.expectedDirectoryAsset;
        const matchesSource = value => value &&
          value.kind === 'sci-logic-highlighter-workspace-asset' &&
          value.workspaceId === baseManifest.workspaceId &&
          value.relativePath === location.assetPath &&
          Number(value.workspaceGeneration) === Number(baseManifest.workspaceGeneration) &&
          Number(value.revision) === Number(expected?.revision) &&
          value.contentHash === expected?.contentHash &&
          stableStringify(value.data) === stableStringify(expected?.data);
        const disk = existingAssetCandidates.disk, queued = existingAssetCandidates.queued;
        // A restore is allowed to advance only the exact source seen by SCAN.
        // Check before touching the asset, manifest or index queue.
        if (expected === null ? (disk || queued) :
            (!isPlainObject(expected) || !matchesSource(disk) ||
              (queued && !matchesSource(queued)))) {
          fail('WORKSPACE_RESTORE_DIRECTORY_CONFLICT');
        }
      }
      const matchingAssets = [
        existingAssetCandidates.queued,
        existingAssetCandidates.disk
      ].filter(existing =>
        existing &&
        existing.kind === 'sci-logic-highlighter-workspace-asset' &&
        existing.workspaceId === baseManifest.workspaceId &&
        existing.relativePath === location.assetPath &&
        Number(existing.workspaceGeneration) ===
          Number(baseManifest.workspaceGeneration)
      ).sort((left, right) =>
        validateRevision(right.revision) - validateRevision(left.revision)
      );
      const existingAsset = matchingAssets[0] || null;
      const existingDataMatches = existingAsset &&
        stableStringify(existingAsset.data) === stableStringify(data);
      const reuseExistingEnvelope = Boolean(existingDataMatches);
      const advanceFromDirectory = metadata.advanceFromDirectory === true;
      // A directory restore may import content without preserving the envelope
      // revision in IndexedDB. Compare both the pending queue and the primary
      // file: an older queued item must never hide a newer disk envelope.
      const revision = reuseExistingEnvelope
        ? validateRevision(existingAsset.revision)
        : existingAsset && advanceFromDirectory
        ? Math.max(requestedRevision, validateRevision(existingAsset.revision) + 1)
        : requestedRevision;
      const timestamp = String(reuseExistingEnvelope
        ? existingAsset.updatedAt
        : metadata.updatedAt || new Date().toISOString());
      const dataHash = String(reuseExistingEnvelope
        ? existingAsset.contentHash
        : metadata.contentHash || contentHash(stableStringify(data)));
      const envelope = {
        schemaVersion: 1,
        kind: 'sci-logic-highlighter-workspace-asset',
        revision,
        updatedAt: timestamp,
        contentHash: dataHash,
        sourceId: String(reuseExistingEnvelope
          ? existingAsset.sourceId
          : metadata.sourceId || sourceId),
        workspaceId: baseManifest.workspaceId,
        workspaceGeneration: baseManifest.workspaceGeneration,
        relativePath: location.assetPath,
        data
      };
      const assetQueued = await enqueueWorkspaceJson(location.fullPath, envelope);

      let existingManifest = null;
      const manifestCandidates = await readQueuedAndDiskJson(location.manifestPath);
      const validManifests = [
        manifestCandidates.queued,
        manifestCandidates.disk
      ].filter(Boolean).map(value => shared.validateWorkspaceManifest(value));
      if (validManifests.some(manifest =>
        manifest.workspaceId !== baseManifest.workspaceId ||
        manifest.workspaceGeneration !== baseManifest.workspaceGeneration
      )) fail('WORKSPACE_MANIFEST_CONFLICT');
      existingManifest = validManifests.slice().sort((left, right) =>
        Number(right.revision || 0) - Number(left.revision || 0)
      )[0] || null;
      const assetsByPath = new Map();
      [baseManifest, ...validManifests].forEach(manifest => {
        (manifest?.assets || []).forEach(asset => {
          const current = assetsByPath.get(asset.path);
          if (!current || Number(asset.revision || 0) >= Number(current.revision || 0)) {
            assetsByPath.set(asset.path, asset);
          }
        });
      });
      assetsByPath.delete(location.assetPath);
      const assets = [...assetsByPath.values()];
      assets.push({
        path: location.assetPath,
        type: 'json',
        revision,
        contentHash: dataHash,
        updatedAt: timestamp
      });
      const manifestRevision = Math.max(
        ...validManifests.map(manifest => Number(manifest.revision || 0) + 1),
        Number(baseManifest.revision || 0), revision
      );
      const manifest = shared.createWorkspaceManifest({
        ...(existingManifest || baseManifest),
        ...baseManifest,
        storageRevision: manifestRevision,
        updatedAt: timestamp
      }, assets);
      const manifestQueued = await enqueueWorkspaceJson(location.manifestPath, manifest);

      const indexValue = await readQueuedOrDiskJson(WORKSPACE_INDEX_PATH);
      let index = null;
      if (indexValue) index = shared.validateWorkspaceIndex(indexValue);
      const workspaceIndex = workspaceIndexWithManifest(index, manifest, manifestRevision);
      const indexQueued = await enqueueWorkspaceJson(WORKSPACE_INDEX_PATH, workspaceIndex);
      return {
        queued: true,
        relativePath: location.fullPath,
        manifestPath: location.manifestPath,
        revision,
        queueRevisions: [
          assetQueued.queueRevision, manifestQueued.queueRevision, indexQueued.queueRevision
        ]
      };
    }

    function enqueueWorkspaceAsset(workspaceInput, relativePath, input, metadata = {}) {
      return serializeWorkspaceMutation(() =>
        enqueueWorkspaceAssetNow(workspaceInput, relativePath, input, metadata));
    }

    // Record the source reference without touching the optional filesystem.
    // A worker restart, missing permission or failed disk read leaves it pending.
    async function deferWorkspaceAsset(workspace, relativePath, { turnId } = {}) {
      const location = workspaceAssetPath(workspace, relativePath);
      if (!workspaceAssetStore?.getWorkspace || !(turnId ? workspaceAssetStore.getTurn : workspaceAssetStore.getAsset)) fail('WORKSPACE_STORE_UNAVAILABLE');
      if (turnId && relativePath !== 'chat/turns/' + encodeURIComponent(turnId).slice(0,240) + '.json') fail('INVALID_TURN_ID');
      await queueStore.put({
        type: 'workspace-mirror',
        ...(turnId ? {turnId} : {}),
        relativePath: location.rootPath + '/.pending-mirror/' + location.assetPath,
        workspaceId: location.manifest.workspaceId,
        workspaceGeneration: location.manifest.workspaceGeneration,
        assetPath: location.assetPath
      });
    }

    function materializeWorkspaceMirror(item) {
      return serializeWorkspaceMutation(async () => {
        if ((await queueStore.get(item.relativePath))?.queueRevision !== item.queueRevision) return;
        const workspace = await workspaceAssetStore.getWorkspace(item.workspaceId);
        if (workspace && !workspace.deletionPending && workspace.workspaceGeneration === item.workspaceGeneration) {
          let asset;
          if (item.assetPath === 'ui/state.json' && workspaceAssetStore.readPublicAssetCandidates) {
            // A new title save can be staged while an earlier sync is waiting.
            // Read the target and stages atomically. Keep the queue entry until
            // the newer write has been confirmed or rolled back.
            const records = await workspaceAssetStore.readPublicAssetCandidates(workspace.workspaceId,
              {relativePath: item.assetPath});
            if (records.some(row => row.content?.kind === 'figure_retry_candidate' &&
                row.content.target?.relativePath === item.assetPath)) return;
            asset = records.find(row => row.relativePath === item.assetPath);
          } else {
            asset = item.turnId
              ? await workspaceAssetStore.getTurn(workspace.workspaceId, item.turnId)
              : await workspaceAssetStore.getAsset(workspace.workspaceId, item.assetPath);
          }
          if (asset && asset.workspaceGeneration === workspace.workspaceGeneration) {
            await enqueueWorkspaceAssetNow(workspace, item.assetPath, item.turnId ? asset : asset.content, {
              revision: asset.revision, contentHash: asset.contentHash, updatedAt: asset.updatedAt,
              advanceFromDirectory: true, workspaceGeneration: workspace.workspaceGeneration
            });
          }
        }
        await queueStore.remove(item.relativePath, item.queueRevision);
      });
    }

    async function readWorkspaceAsset(workspaceInput, relativePath) {
      const location = workspaceAssetPath(workspaceInput, relativePath);
      const result = await readJson(location.fullPath);
      if (!result.found) return result;
      const value = result.value;
      if (value.kind !== 'sci-logic-highlighter-workspace-asset' ||
          value.workspaceId !== location.manifest.workspaceId ||
          value.relativePath !== location.assetPath ||
          value.workspaceGeneration !== location.manifest.workspaceGeneration) {
        fail('WORKSPACE_ASSET_IDENTITY_MISMATCH');
      }
      return result;
    }

    async function snapshotFileNeedsRewrite(workspace) {
      const location = workspaceAssetPath(workspace, 'article/offline-snapshot.html');
      const directory = await handleStore.load();
      if (!directory || await permissionState(directory) !== 'granted') return false;
      try {
        const root = await getRootDirectory(directory, false);
        const file = await (await getFileHandle(root, location.fullPath, false)).getFile();
        const prefix = typeof file.slice === 'function' ? await file.slice(0, 32).text() : (await file.text()).slice(0, 32);
        return !/^<!doctype html>/iu.test(prefix);
      } catch (error) {
        if (error.name === 'NotFoundError') return true;
        throw error;
      }
    }

    async function listWorkspaceChatAssets(workspaceInput) {
      const location = workspaceDirectory(workspaceInput);
      const handle = await handleStore.load();
      const permission = await permissionState(handle);
      if (!handle || permission !== 'granted') {
        return { permission, assets: [], invalidAssets: 0 };
      }
      let root;
      try {
        root = await getRootDirectory(handle, false);
      } catch (error) {
        if (error?.name === 'NotFoundError') {
          return { permission, assets: [], invalidAssets: 0 };
        }
        throw error;
      }
      const assets = [];
      let invalidAssets = 0;
      let recoveredGenerationMismatches = 0;
      const manifestGeneration = Number(location.manifest.workspaceGeneration) || 1;
      const timestamp = value => {
        if (Number.isFinite(Number(value)) && Number(value) > 1_000_000_000_000) {
          return Number(value);
        }
        const parsed = Date.parse(String(value || ''));
        return Number.isFinite(parsed) ? parsed : 0;
      };
      const manifestUpdatedAt = timestamp(location.manifest.updatedAt);
      const acceptEnvelope = (envelope, relativePath) => {
        const envelopeGeneration = Number(envelope?.workspaceGeneration) || 1;
        const envelopeUpdatedAt = Math.max(
          timestamp(envelope?.updatedAt),
          timestamp(envelope?.data?.updatedAt)
        );
        const generationMatches = envelopeGeneration === manifestGeneration;
        // Older builds could keep writing a live chat with generation N after
        // the manifest had already advanced to N+1. Recover only records that
        // are demonstrably newer than that manifest; genuinely stale,
        // pre-clear records remain rejected.
        const recoverableGenerationLag = envelopeGeneration < manifestGeneration &&
          envelopeUpdatedAt > manifestUpdatedAt;
        if (!isPlainObject(envelope) ||
            envelope.kind !== 'sci-logic-highlighter-workspace-asset' ||
            envelope.workspaceId !== location.manifest.workspaceId ||
            (!generationMatches && !recoverableGenerationLag) ||
            envelope.relativePath !== relativePath ||
            envelope.data === undefined) {
          fail('WORKSPACE_ASSET_IDENTITY_MISMATCH');
        }
        shared.assertWorkspaceSafeValue?.(envelope.data);
        if (recoverableGenerationLag) recoveredGenerationMismatches += 1;
        assets.push({
          relativePath,
          content: cloneJsonLike(envelope.data),
          revision: Number(envelope.revision) || 0,
          contentHash: String(envelope.contentHash || ''),
          updatedAt: String(envelope.updatedAt || ''),
          sourceWorkspaceGeneration: envelopeGeneration,
          recoveredGenerationMismatch: recoverableGenerationLag
        });
      };
      try {
        const relativePath = 'chat/index.json';
        const content = await readText(root, `${location.rootPath}/${relativePath}`);
        if (content !== null) acceptEnvelope(JSON.parse(content || ''), relativePath);
      } catch (_) {
        invalidAssets += 1;
      }
      for (const prefix of ['chat/turns', 'chat/tombstones']) {
        let directory;
        try {
          directory = await getDirectoryAtPath(root, `${location.rootPath}/${prefix}`);
        } catch (error) {
          if (error?.name === 'NotFoundError') continue;
          throw error;
        }
        if (typeof directory?.entries !== 'function') continue;
        for await (const [filename, entry] of directory.entries()) {
          if (assets.length >= 10_000) break;
          if (entry?.kind && entry.kind !== 'file') continue;
          if (!/^[^/\\]{1,180}\.json$/iu.test(String(filename || ''))) {
            invalidAssets += 1;
            continue;
          }
          const relativePath = `${prefix}/${filename}`;
          try {
            const content = await readText(
              root, `${location.rootPath}/${relativePath}`
            );
            const envelope = JSON.parse(content || '');
            acceptEnvelope(envelope, relativePath);
          } catch (_) {
            invalidAssets += 1;
          }
        }
      }
      assets.sort((left, right) => left.relativePath.localeCompare(right.relativePath));
      return { permission, assets, invalidAssets, recoveredGenerationMismatches };
    }

    async function listWorkspaceSupplementalAssets(workspaceInput) {
      const location = workspaceDirectory(workspaceInput);
      const handle = await handleStore.load();
      const permission = await permissionState(handle);
      if (!handle || permission !== 'granted') {
        return { permission, assets: [], invalidAssets: 0 };
      }
      let root;
      try {
        root = await getRootDirectory(handle, false);
      } catch (error) {
        if (error?.name === 'NotFoundError') {
          return { permission, assets: [], invalidAssets: 0 };
        }
        throw error;
      }
      const assets = [];
      let invalidAssets = 0;
      let recoveredGenerationMismatches = 0;
      const manifestGeneration = Number(location.manifest.workspaceGeneration) || 1;
      const timestamp = value => {
        if (Number.isFinite(Number(value)) && Number(value) > 1_000_000_000_000) {
          return Number(value);
        }
        const parsed = Date.parse(String(value || ''));
        return Number.isFinite(parsed) ? parsed : 0;
      };
      const manifestUpdatedAt = timestamp(location.manifest.updatedAt);
      let directory;
      try {
        directory = await getDirectoryAtPath(
          root, `${location.rootPath}/figures/supplemental`
        );
      } catch (error) {
        if (error?.name === 'NotFoundError') {
          return { permission, assets, invalidAssets, recoveredGenerationMismatches };
        }
        throw error;
      }
      if (typeof directory?.entries !== 'function') {
        return { permission, assets, invalidAssets, recoveredGenerationMismatches };
      }
      for await (const [filename, entry] of directory.entries()) {
        if (assets.length >= 10_000) break;
        if (entry?.kind && entry.kind !== 'file') continue;
        if (!/^[^/\\]{1,180}\.json$/iu.test(String(filename || ''))) {
          invalidAssets += 1;
          continue;
        }
        const relativePath = `figures/supplemental/${filename}`;
        try {
          const content = await readText(root, `${location.rootPath}/${relativePath}`);
          const envelope = JSON.parse(content || '');
          const envelopeGeneration = Number(envelope?.workspaceGeneration) || 1;
          const envelopeUpdatedAt = Math.max(
            timestamp(envelope?.updatedAt),
            timestamp(envelope?.data?.updatedAt)
          );
          const generationMatches = envelopeGeneration === manifestGeneration;
          const recoverableGenerationLag = envelopeGeneration < manifestGeneration &&
            envelopeUpdatedAt > manifestUpdatedAt;
          if (!isPlainObject(envelope) ||
              envelope.kind !== 'sci-logic-highlighter-workspace-asset' ||
              envelope.workspaceId !== location.manifest.workspaceId ||
              (!generationMatches && !recoverableGenerationLag) ||
              envelope.relativePath !== relativePath ||
              !isPlainObject(envelope.data) ||
              !Array.isArray(envelope.data.figures)) {
            fail('WORKSPACE_ASSET_IDENTITY_MISMATCH');
          }
          shared.assertWorkspaceSafeValue?.(envelope.data);
          if (recoverableGenerationLag) recoveredGenerationMismatches += 1;
          assets.push({
            relativePath,
            content: cloneJsonLike(envelope.data),
            revision: Number(envelope.revision) || 0,
            contentHash: String(envelope.contentHash || ''),
            updatedAt: String(envelope.updatedAt || ''),
            sourceWorkspaceGeneration: envelopeGeneration,
            recoveredGenerationMismatch: recoverableGenerationLag
          });
        } catch (_) {
          invalidAssets += 1;
        }
      }
      assets.sort((left, right) => left.relativePath.localeCompare(right.relativePath));
      return { permission, assets, invalidAssets, recoveredGenerationMismatches };
    }

    async function loadWorkspaceIndexForRead(root) {
      const content = await readText(root, WORKSPACE_INDEX_PATH);
      if (content === null) return shared.createWorkspaceIndex([]);
      try { return shared.validateWorkspaceIndex(JSON.parse(content)); } catch (_) {
        fail('INVALID_WORKSPACE_INDEX');
      }
    }

    // A paper can have two generation-bound workspaces, but needs only one
    // entry in the folder a reader browses. Link only files present on disk.
    async function writeLocalPaperShelf(root) {
      const render = async () => {
        const index = await loadWorkspaceIndexForRead(root);
        const groups = new Map();
        let sourceRoot;
        try { sourceRoot = await root.getDirectoryHandle(WORKSPACE_ROOT_PATH); }
        catch (error) { if (error.name !== 'NotFoundError') throw error; }
        for (const source of sourceRoot ? index.workspaces : []) {
          let directory;
          try { directory = await sourceRoot.getDirectoryHandle(source.directoryName); }
          catch (error) { if (error.name === 'NotFoundError') continue; throw error; }
          const aliases = (source.aliases || []).filter(alias => alias.type === 'doi');
          const doi = aliases.length === 1 ? aliases[0].value.toLowerCase() : '';
          const key = doi || source.workspaceId;
          const group = groups.get(key) || { title: source.title, doi, links: new Map() };
          const folder = 'workspaces/' + encodeURIComponent(source.directoryName) + '/';
          let hasWebSnapshot = false;
          try {
            const article = await directory.getDirectoryHandle('article');
            await article.getFileHandle('offline-snapshot.html');
            group.links.set('html', { url: folder + 'article/offline-snapshot.html', label: '离线网页' });
            group.title = source.title;
            hasWebSnapshot = true;
          } catch (error) { if (error.name !== 'NotFoundError') throw error; }
          try {
            const attachments = await directory.getDirectoryHandle('attachments');
            for await (const [name, handle] of attachments.entries()) {
              const match = /-([a-f0-9]{64})\.pdf$/u.exec(name);
              if (handle.kind !== 'file' || !match || (!hasWebSnapshot && group.links.has(match[1]))) continue;
              group.links.set(match[1], { url: folder + 'attachments/' + encodeURIComponent(name), label: 'PDF 原件' });
              const fileName = name.slice(0, match.index) + '.pdf';
              const source = shared.buildLocalPdfWorkspaceUrl?.(fileName, match[1]);
              const reader = globalThis.chrome?.runtime?.getURL?.('pdf-reader.html');
              const url = source && reader && shared.withLocalPdfWorkspaceSource?.(reader, source);
              if (url) group.links.set(match[1] + ':reader', { url, label: 'PDF 侧栏阅读' });
            }
          } catch (error) { if (error.name !== 'NotFoundError') throw error; }
          if (group.links.size) groups.set(key, group);
        }
        const escape = value => String(value || '').replace(/[&<>"']/gu,
          char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
        const rows = [...groups.values()].sort((a, b) => String(a.title).localeCompare(String(b.title)))
          .map(paper => '<li><strong>' + escape(paper.title || paper.doi) + '</strong> <small>' + escape(paper.doi) +
            '</small><div>' + [...paper.links.values()].map(link =>
              '<a href="' + escape(link.url) + '">' + link.label + '</a>').join(' · ') + '</div></li>');
        const html = '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
          '<title>BREVESS 文献总库</title><style>body{max-width:54rem;margin:2rem auto;padding:0 1rem;font:16px/1.5 system-ui;color:#222}ul{padding:0;list-style:none}li{padding:.8rem 0;border-bottom:1px solid #ddd}small{color:#555}a{color:#185884}</style>' +
          '<h1>文献总库</h1><ul>' + rows.join('') + '</ul></html>';
        await writeText(root, '文献总库.html', html);
      };
      return globalThis.navigator?.locks ? navigator.locks.request('brevess:local-paper-shelf', render) : render();
    }

    async function refreshLocalPaperShelf() {
      const handle = await handleStore.load();
      if (!handle || await permissionState(handle) !== 'granted') fail('DIRECTORY_PERMISSION_REQUIRED');
      return writeLocalPaperShelf(await getRootDirectory(handle, true));
    }

    async function listWorkspaceManifests(identity = {}) {
      const handle = await handleStore.load();
      const permission = await permissionState(handle);
      if (!handle || permission !== 'granted') {
        return { permission, manifests: [], matches: [] };
      }
      let root;
      try { root = await getRootDirectory(handle, false); } catch (error) {
        if (error?.name === 'NotFoundError') return { permission, manifests: [], matches: [] };
        throw error;
      }
      const index = await loadWorkspaceIndexForRead(root);
      const manifests = [];
      let invalidManifests = 0;
      for (const entry of index.workspaces) {
        const content = await readText(root, entry.manifestPath);
        try {
          const manifest = shared.validateWorkspaceManifest(JSON.parse(content || ''));
          if (manifest.workspaceId !== entry.workspaceId) fail('WORKSPACE_INDEX_IDENTITY_MISMATCH');
          manifests.push(manifest);
        } catch (_) {
          invalidManifests += 1;
        }
      }
      return {
        permission,
        manifests,
        matches: shared.matchWorkspaceManifests(identity, manifests),
        invalidManifests
      };
    }

    async function status() {
      const [handle, pending, meta] = await Promise.all([
        handleStore.load(), queueStore.getAll(), queueStore.getMeta()
      ]);
      return {
        directoryName: String(handle?.name || ''),
        permission: await permissionState(handle),
        pendingCount: pending.length,
        conflictCount: Number(meta.conflictCount) || 0,
        lastConflict: meta.lastConflict || null,
        lastError: String(meta.lastError || '').slice(0, MAX_ERROR_LENGTH),
        lastErrorCode: String(meta.lastErrorCode || '').slice(0, 80),
        lastErrorName: String(meta.lastErrorName || '').slice(0, 80),
        lastErrorPath: String(meta.lastErrorPath || '').slice(0, 240),
        requiresReauthorization: meta.requiresReauthorization === true,
        requiresReselection: meta.requiresReselection === true,
        lastSyncAt: String(meta.lastSyncAt || '')
      };
    }

    async function readJson(relativePath) {
      const path = normalizeRelativePath(relativePath);
      const handle = await handleStore.load();
      const permission = await permissionState(handle);
      if (!handle || permission !== 'granted') {
        return { permission, found: false, value: null };
      }
      let root;
      try {
        root = await getRootDirectory(handle, false);
      } catch (error) {
        if (error?.name === 'NotFoundError') return { permission, found: false, value: null };
        throw error;
      }
      const content = await readText(root, path);
      if (content === null) return { permission, found: false, value: null };
      try {
        const value = JSON.parse(content);
        if (!isPlainObject(value)) fail('INVALID_JSON_ASSET');
        return { permission, found: true, value };
      } catch (error) {
        if (error?.code === 'INVALID_JSON_ASSET') throw error;
        fail('INVALID_JSON_ASSET');
      }
    }

    async function loadIndex(root) {
      const content = await readText(root, 'index.json');
      if (!content) return { schemaVersion: 1, revision: 0, assets: [], invalidAssets: 0 };
      try {
        return validIndex(JSON.parse(content));
      } catch (_) {
        fail('INVALID_INDEX');
      }
    }

    function indexWithAsset(index, item) {
      const assets = index.assets.filter(asset => asset.path !== item.relativePath);
      assets.push({
        path: item.relativePath,
        revision: item.revision,
        type: item.type,
        sourceId: item.sourceId,
        contentHash: item.contentHash
      });
      assets.sort((first, second) => first.path.localeCompare(second.path));
      return {
        schemaVersion: 1,
        revision: Math.max(Number(index.revision) || 0, item.revision),
        sourceId,
        assets
      };
    }

    async function recordFailure(error, relativePath = '') {
      const message = String(error?.message || error || 'Directory sync failed')
        .replace(/[\r\n]+/g, ' ').slice(0, MAX_ERROR_LENGTH);
      const name = String(error?.name || 'Error')
        .replace(/[^A-Za-z0-9_$-]/gu, '').slice(0, 80) || 'Error';
      const code = String(error?.code || name)
        .replace(/[^A-Za-z0-9_$-]/gu, '').slice(0, 80) || 'DIRECTORY_SYNC_FAILED';
      const requiresReauthorization = [
        'NotAllowedError', 'SecurityError', 'PermissionDeniedError'
      ].includes(name);
      const requiresReselection = ['NotFoundError', 'InvalidStateError'].includes(name);
      const failedPath = String(relativePath || '').slice(0, 240);
      await queueStore.setMeta({
        lastError: message,
        lastErrorCode: code,
        lastErrorName: name,
        lastErrorPath: failedPath,
        requiresReauthorization,
        requiresReselection
      });
      return {
        message, code, name, failedPath, requiresReauthorization, requiresReselection
      };
    }

    async function recordConflict(item, conflictPath) {
      const meta = await queueStore.getMeta();
      const entry = {
        path: String(item.relativePath).slice(0, 160),
        conflictPath: String(conflictPath).slice(0, 240),
        revision: item.revision,
        createdAt: new Date().toISOString()
      };
      const conflicts = [...(Array.isArray(meta.conflicts) ? meta.conflicts : []), entry]
        .slice(-MAX_CONFLICTS);
      await queueStore.setMeta({
        conflictCount: (Number(meta.conflictCount) || 0) + 1,
        conflicts,
        lastConflict: entry
      });
    }


    // When no folder has been chosen yet, pending writes can already contain
    // complete snapshots. Reconcile them in the same IndexedDB transaction as
    // the local deletion. Never discard an unrelated page's queued changes.
    async function reconcileLocalDeletion(tx, owner, options) {
      const location = workspaceDirectory(owner);
      const prefix = location.rootPath + '/';
      const queue = tx.objectStore(SYNC_QUEUE_STORE_NAME);
      const get = path => requestToPromise(queue.get('pending:' + path));
      const meta = await requestToPromise(queue.get(META_KEY));
      if (!meta) return;
      const remove = new Set(options.paths);
      const changed = new Map(options.replacements.map(row => [row.path, row]));
      const rewrite = (item, value) => {
        shared.assertWorkspaceSafeValue(value);
        queue.put({...item, queueRevision:++meta.pendingSequence, revision:value.revision,
          content:JSON.stringify(stableValue(value),null,2)+'\n',contentHash:contentHash(stableStringify(value))});
      };
      const check = value => {
        if (value.workspaceId !== owner.workspaceId || value.workspaceGeneration !== owner.workspaceGeneration)
          fail('WORKSPACE_GENERATION_CONFLICT');
      };
      const keys = await requestToPromise(queue.getAllKeys());
      for (const key of keys) {
        if (typeof key !== 'string' || !key.startsWith('pending:' + prefix)) continue;
        const path = key.slice(8 + prefix.length).replace(/^\.pending-mirror\//, '');
        if (!remove.has(path) && !changed.has(path) && !(options.deleteTurns && path.startsWith('chat/turns/'))) continue;
        const item = await requestToPromise(queue.get(key));
        const mirror = item.type === 'workspace-mirror';
        const data = mirror ? item : JSON.parse(item.content);
        check(data);
        if ((mirror ? data.assetPath : data.relativePath) !== path) fail('WORKSPACE_ASSET_IDENTITY_CONFLICT');
        if (!changed.has(path)) queue.delete(key);
        else if (!mirror) {
          const edit = changed.get(path);
          if (data.revision > edit.expectedRevision) fail('DIRECTORY_SYNC_UNRESOLVED');
          rewrite(item, {...data, data:edit.content, revision:edit.expectedRevision + 1,
            contentHash:edit.contentHash, updatedAt:owner.updatedAt});
        }
      }
      for (const path of new Set([...options.externalPaths, options.archivePath].filter(Boolean))) {
        const item = await get(path);
        if (!item) continue;
        const value = JSON.parse(item.content), doc = value.documentRecord || value;
        if ((value.documentId || doc.documentId) !== options.documentId ||
            shared.normalizeWorkspaceCanonicalUrl(value.canonicalUrl || doc.canonicalUrl) !== owner.canonicalUrl)
          fail('WORKSPACE_ASSET_IDENTITY_CONFLICT');
        if (path === options.archivePath) rewrite(item, options.redactArchive(value));
        else queue.delete(item.key);
      }
      const pending = await get(location.manifestPath);
      if (pending) {
        const prior = shared.validateWorkspaceManifest(JSON.parse(pending.content));
        check(prior);
        const kept = prior.assets.filter(row => !remove.has(row.path) &&
          !(options.deleteTurns && row.path.startsWith('chat/turns/'))).map(row => {
          const edit = changed.get(row.path);
          return edit ? {...row, revision:edit.expectedRevision+1,contentHash:edit.contentHash,updatedAt:owner.updatedAt} : row;
        });
        const manifest = shared.createWorkspaceManifest({...owner,storageRevision:Math.max(owner.storageRevision,prior.revision+1)}, kept);
        rewrite(pending,manifest);
        const index = await get(WORKSPACE_INDEX_PATH);
        if (index) rewrite(index,workspaceIndexWithManifest(JSON.parse(index.content),manifest,manifest.revision));
      }
      queue.put(meta);
    }

    async function removeSelectedWorkspaceFiles(workspaceInput, options={}) {
      const flushed=await flush();if(flushed.failed||flushed.conflicts||flushed.pendingCount)fail('DIRECTORY_SYNC_UNRESOLVED');
      return serializeWorkspaceMutation(async()=>{
        const location=workspaceDirectory(workspaceInput),handle=await handleStore.load(),permission=await permissionState(handle);
        if(!handle||permission!=='granted')fail('DIRECTORY_PERMISSION_REQUIRED');
        const root=await getRootDirectory(handle,true),paths=new Set((options.paths||[]).map(p=>workspaceAssetPath(workspaceInput,p).fullPath));
        const currentRaw=await readText(root,location.manifestPath);let manifest=currentRaw?shared.validateWorkspaceManifest(JSON.parse(currentRaw)):location.manifest;
        if(manifest.workspaceId!==location.manifest.workspaceId||manifest.workspaceGeneration!==location.manifest.workspaceGeneration)fail('WORKSPACE_GENERATION_CONFLICT');
        const canonical=shared.normalizeWorkspaceCanonicalUrl;
        const external=(options.externalPaths||[]).map(p=>normalizeRelativePath(p));
        for(const path of external){if(!/^(articles|annotations)\/[^/]+\.json$/.test(path))fail('INVALID_RELATIVE_PATH');const disk=await readText(root,path),queued=await queueStore.get(path);for(const raw of [disk,queued?.content])if(raw){const value=JSON.parse(raw);if(String(value.documentId||value.documentRecord?.documentId||'')!==options.documentId||canonical(value.canonicalUrl||value.documentRecord?.canonicalUrl||'')!==canonical(location.manifest.canonicalUrl))fail('WORKSPACE_ASSET_IDENTITY_CONFLICT');}paths.add(path);}
        async function remove(path){const parts=normalizeRelativePath(path,{internal:true}).split('/'),leaf=parts.pop();let parent=root;try{for(const part of parts)parent=await parent.getDirectoryHandle(part,{create:false});await parent.removeEntry(leaf);}catch(e){if(e.name!=='NotFoundError')throw e;}}
        async function copies(path){const found=[backupRelativePath(path)],parts=path.split('/'),file=parts.pop(),dot=file.lastIndexOf('.'),stem=dot>0?file.slice(0,dot):file,extension=dot>0?file.slice(dot):'.txt';let parent=root;try{for(const p of ['conflicts',...parts])parent=await parent.getDirectoryHandle(p,{create:false});for await(const [name,entry]of parent.entries())if(entry.kind==='file'&&name.startsWith(stem+'.r')&&name.endsWith(extension)&&/^\d+\.[a-z0-9_-]{1,40}$/i.test(name.slice(stem.length+2,-extension.length)))found.push(['conflicts',...parts,name].join('/'));}catch(e){if(e.name!=='NotFoundError')throw e;}return found;}
        const copyPaths=new Map();for(const path of [...paths,...(options.redactedPaths||[]).map(p=>workspaceAssetPath(workspaceInput,p).fullPath)])copyPaths.set(path,await copies(path));
        // Validate every primary envelope before any deletion.
        for(const path of paths)if(path.startsWith(location.rootPath+'/')){const raw=await readText(root,path);if(raw){const v=JSON.parse(raw);if(v.kind!=='sci-logic-highlighter-workspace-asset'||v.workspaceId!==location.manifest.workspaceId||v.workspaceGeneration!==location.manifest.workspaceGeneration||v.relativePath!==path.slice(location.rootPath.length+1))fail('WORKSPACE_ASSET_IDENTITY_CONFLICT');}}
        // Legacy flat archives have weaker filenames: validate their older copies too.
        for(const path of external)for(const copy of copyPaths.get(path)||[]){const raw=await readText(root,copy);if(raw){const v=JSON.parse(raw);if(String(v.documentId||v.documentRecord?.documentId||'')!==options.documentId||canonical(v.canonicalUrl||v.documentRecord?.canonicalUrl||'')!==canonical(location.manifest.canonicalUrl))fail('WORKSPACE_ASSET_IDENTITY_CONFLICT');}}
        // A flat archive can be the only copy of other modules. Redact
        // selected fields in place, including recovery copies, after validating
        // all identities. Never remove the whole archive for a partial choice.
        let archiveIndexItem;
        if (options.archivePath) {
          const primary = normalizeRelativePath(options.archivePath);
          if (!/^articles\/[^/]+\.json$/.test(primary) || paths.has(primary) || await queueStore.get(primary)) {
            fail('WORKSPACE_ASSET_IDENTITY_CONFLICT');
          }
          const changes = [];
          for (const path of [primary, ...await copies(primary)]) {
            const raw = await readText(root, path);
            if (!raw) continue;
            const value = JSON.parse(raw);
            if ((value.documentId || value.documentRecord?.documentId) !== options.documentId ||
                canonical(value.canonicalUrl || value.documentRecord?.canonicalUrl) !== canonical(location.manifest.canonicalUrl)) {
              fail('WORKSPACE_ASSET_IDENTITY_CONFLICT');
            }
            const next = options.redactArchive(value);
            if (stableStringify(value) === stableStringify(next)) continue;
            next.revision = Number(next.revision || 0) + 1;
            next.savedAt = new Date().toISOString();
            changes.push({path, next});
            if (path === primary) archiveIndexItem = {relativePath: primary, revision: next.revision, type:'json',
              sourceId: next.sourceId || sourceId, contentHash: contentHash(stableStringify(next))};
          }
          for (const {path, next} of changes) await writeText(root, path, JSON.stringify(stableValue(next), null, 2) + '\n');
        }
        for(const path of paths){const queued=await queueStore.get(path);if(queued)await queueStore.remove(path,queued.queueRevision);await remove(path);}
        for(const list of copyPaths.values())for(const path of list)await remove(path);
        manifest=shared.validateWorkspaceManifest({...manifest,revision:manifest.revision+1,updatedAt:new Date().toISOString(),assets:manifest.assets.filter(a=>!paths.has(location.rootPath+'/'+a.path))});
        await writeText(root,location.manifestPath,JSON.stringify(manifest,null,2)+'\n');
        let index = await loadIndex(root);
        if (archiveIndexItem) index = indexWithAsset(index, archiveIndexItem);
        await writeText(root,'index.json',JSON.stringify({...index,revision:index.revision+1,assets:index.assets.filter(a=>!paths.has(a.path))},null,2)+'\n');
        const wi=await loadWorkspaceIndexForRead(root);await writeText(root,WORKSPACE_INDEX_PATH,JSON.stringify(workspaceIndexWithManifest(wi,manifest,manifest.revision),null,2)+'\n');
        await writeLocalPaperShelf(root);
        return{removed:true,permission,count:paths.size};
      });
    }

    async function clearWebReadingBackup(workspaceInput,expected){
      const location=workspaceAssetPath(workspaceInput,'reading/web-page.json');
      const current=await readWorkspaceAsset(workspaceInput,'reading/web-page.json');
      if(!current.found||stableStringify(current.value)!==stableStringify(expected)||current.value.data?.redacted!==true)fail('WEB_REDACTION_CONFLICT');
      const handle=await handleStore.load();if(await permissionState(handle)!=='granted')fail('DIRECTORY_PERMISSION_REQUIRED');
      const root=await getRootDirectory(handle,false),parts=backupRelativePath(location.fullPath).split('/'),leaf=parts.pop();let parent=root;
      try{for(const part of parts)parent=await parent.getDirectoryHandle(part,{create:false});await parent.removeEntry(leaf);}catch(e){if(e.name!=='NotFoundError')throw e;}
      let conflicts=root;try{for(const part of ['conflicts',...location.fullPath.split('/').slice(0,-1)])conflicts=await conflicts.getDirectoryHandle(part,{create:false});for await(const [name,entry]of conflicts.entries())if(entry.kind==='file'&&/^web-page\.r\d+\.[a-z0-9_-]{1,40}\.json$/i.test(name))await conflicts.removeEntry(name);}catch(e){if(e.name!=='NotFoundError')throw e;}
      return{removed:true};
    }
    async function runFlush(importer) {
      const result = {
        permission: 'unconfigured', written: 0, imported: 0,
        conflicts: 0, failed: 0, pendingCount: 0,
        errorCode: '', errorName: '',
        failedPath: '',
        requiresReauthorization: false, requiresReselection: false
      };
      await discardQueuedPortableConfig();
      const handle = await handleStore.load();
      result.permission = await permissionState(handle);
      if (!handle || result.permission !== 'granted') {
        result.pendingCount = (await queueStore.getAll()).length;
        return result;
      }
      let root;
      try {
        root = await getRootDirectory(handle, true);
      } catch (error) {
        result.failed = 1;
        Object.assign(result, await recordFailure(error));
        result.errorCode = result.code;
        result.errorName = result.name;
        result.pendingCount = (await queueStore.getAll()).length;
        return result;
      }
      let index;
      try {
        index = await loadIndex(root);
      } catch (error) {
        result.failed = 1;
        Object.assign(result, await recordFailure(error));
        result.errorCode = result.code;
        result.errorName = result.name;
        result.pendingCount = (await queueStore.getAll()).length;
        return result;
      }
      let items = await queueStore.getAll();
      const mirrors = items.filter(item => item.type === 'workspace-mirror');
      for (const item of mirrors) {
        try {
          await materializeWorkspaceMirror(item);
        } catch (error) {
          result.failed = 1;
          Object.assign(result, await recordFailure(error, item.assetPath));
          result.errorCode = result.code;
          result.errorName = result.name;
          result.pendingCount = (await queueStore.getAll()).length;
          return result;
        }
      }
      // Include the asset, manifest and index enqueued during materialization.
      // A newer intent belongs to the next pass and must never be written as a file.
      if (mirrors.length) items = await queueStore.getAll();
      for (const item of items) {
        if (item.type === 'workspace-mirror') continue;
        try {
          const guardedArchive = typeof queueStore.withCurrentArchive === 'function' && queuedArticleArchive(item);
          const preserveArchiveConflict = async () => {
            // queueRevision is unique only within this database. Another profile
            // may share this directory: preserve any already-different conflict.
            const conflictPath = conflictRelativePath(item.relativePath, item.revision,
              `archive-q${item.queueRevision}`);
            const previousConflict = await readText(root, conflictPath);
            if (previousConflict !== null && previousConflict !== item.content) {
              fail('ARTICLE_ARCHIVE_CONFLICT_EXISTS');
            }
            if (previousConflict === null) await writeText(root, conflictPath, item.content);
            await recordConflict(item, conflictPath);
            result.conflicts += 1;
            await queueStore.remove(item.relativePath, item.queueRevision);
          };
          const flushItem = async documentConflict => {
            if (documentConflict) return preserveArchiveConflict();
            if (item.relativePath === PORTABLE_CONFIG_PATH) {
              await queueStore.remove(item.relativePath, item.queueRevision);
              return;
            }
            const latestQueued = await queueStore.get(item.relativePath);
            if (!latestQueued || latestQueued.queueRevision !== item.queueRevision) return;
            if (item.type === 'binary') {
              const incoming = binaryBytes(item.content);
              const existing = await readBinary(root, item.relativePath);
              const identical = existing?.byteLength === incoming.byteLength &&
                existing.every((value, index) => value === incoming[index]);
              if (!identical) {
                await writeBinary(root, item.relativePath, incoming);
                result.written += 1;
              }
              index = indexWithAsset(index, item);
              await writeText(root, 'index.json', `${JSON.stringify(index, null, 2)}\n`);
              await queueStore.remove(item.relativePath, item.queueRevision);
              return;
            }
            const snapshotFile = offlineSnapshotFile(item.relativePath);
            const diskText = await readText(root, item.relativePath, true);
            const existingContent = snapshotFile && diskText !== null ? snapshotEnvelopeFromDisk(diskText) : diskText;
            if (item.type === 'json' && existingContent) {
              const existing = parseValidJson(existingContent);
              if (!existing) fail('INVALID_PRIMARY_JSON');
              const incoming = parseValidJson(item.content);
              if (!incoming) fail('INVALID_QUEUED_JSON');
              if (item.relativePath === WORKSPACE_INDEX_PATH &&
                  stableStringify(existing) !== stableStringify(incoming)) {
                const merged = mergeWorkspaceIndexes(existing, incoming);
                const mergedContent = `${JSON.stringify(merged, null, 2)}\n`;
                await writeText(root, item.relativePath, mergedContent);
                result.written += 1;
                result.imported += existing.revision > incoming.revision ? 1 : 0;
                index = indexWithAsset(index, {
                  ...item,
                  revision: merged.revision,
                  contentHash: contentHash(stableStringify(merged))
                });
                await writeText(root, 'index.json', `${JSON.stringify(index, null, 2)}\n`);
                await queueStore.remove(item.relativePath, item.queueRevision);
                return;
              }
              const workspacePath = /^workspaces\/([^/]+)\/(.+)$/u.exec(item.relativePath);
              const newerWorkspace = existing.revision > incoming.revision && workspacePath &&
                ['sci-logic-highlighter-workspace-asset', 'sci-logic-highlighter-workspace'].includes(incoming.kind);
              if (newerWorkspace && (existing.kind !== incoming.kind ||
                  existing.workspaceId !== incoming.workspaceId ||
                  existing.workspaceGeneration !== incoming.workspaceGeneration ||
                  (incoming.kind === 'sci-logic-highlighter-workspace-asset' &&
                    (incoming.relativePath !== workspacePath[2] || existing.relativePath !== incoming.relativePath)))) {
                fail('WORKSPACE_ASSET_IDENTITY_CONFLICT');
              }
              if (existing.revision > incoming.revision && !newerWorkspace) {
                const importNewer = async () => {
                  // Importers may mutate documents. They run after the archive lock
                  // is released, then reacquire it and re-read both durable records.
                  const imported = await importer(item.relativePath, cloneJsonLike(existing));
                  if (!imported?.imported) fail('DIRECTORY_VERSION_NEWER');
                  result.imported += 1;
                  const finishImport = async conflict => {
                    if (conflict) return preserveArchiveConflict();
                    index = indexWithAsset(index, {
                      ...item, revision: existing.revision,
                      sourceId: String(existing.sourceId || ''),
                      contentHash: contentHash(stableStringify(existing))
                    });
                    await writeText(root, 'index.json', `${JSON.stringify(index, null, 2)}\n`);
                    await queueStore.remove(item.relativePath, item.queueRevision);
                  };
                  return guardedArchive
                    ? queueStore.withCurrentArchive(item, finishImport) : finishImport(false);
                };
                return guardedArchive ? importNewer : importNewer();
              }
              if (existing.revision === incoming.revision || newerWorkspace) {
                // Workspace envelopes are restored through their manifest, never
                // the categories/annotations importer. Retain both divergent
                // versions on disk and let unrelated papers finish saving.
                const identicalWorkspaceData = newerWorkspace &&
                  incoming.kind === 'sci-logic-highlighter-workspace-asset' &&
                  Object.hasOwn(existing, 'data') && Object.hasOwn(incoming, 'data') &&
                  stableStringify(existing.data) === stableStringify(incoming.data);
                if (identicalWorkspaceData) {
                  const manifestPath = `workspaces/${workspacePath[1]}/manifest.json`;
                  const pending = await queueStore.get(manifestPath);
                  if (pending?.content) {
                    const manifest = shared.validateWorkspaceManifest(JSON.parse(pending.content));
                    if (manifest.workspaceId !== existing.workspaceId ||
                        manifest.workspaceGeneration !== existing.workspaceGeneration) fail('WORKSPACE_MANIFEST_CONFLICT');
                    const corrected = shared.validateWorkspaceManifest({ ...manifest,
                      revision: Math.max(manifest.revision, existing.revision),
                      assets: manifest.assets.map(asset => asset.path === existing.relativePath
                        ? { ...asset, revision: existing.revision, contentHash: existing.contentHash,
                          updatedAt: existing.updatedAt } : asset)
                    });
                    await enqueueWorkspaceJson(manifestPath, corrected);
                    const workspaceIndex = await readQueuedOrDiskJson(WORKSPACE_INDEX_PATH);
                    await enqueueWorkspaceJson(WORKSPACE_INDEX_PATH,
                      workspaceIndexWithManifest(workspaceIndex, corrected, corrected.revision));
                  }
                }
                if (!identicalWorkspaceData && stableStringify(existing) !== stableStringify(incoming)) {
                  const conflictPath = conflictRelativePath(
                    item.relativePath, item.revision, item.sourceId
                  );
                  const priorConflict = await readText(root, conflictPath);
                  if (priorConflict !== null && priorConflict !== item.content) fail('WORKSPACE_CONFLICT_EXISTS');
                  if (priorConflict === null) await writeText(root, conflictPath, item.content);
                  await recordConflict(item, conflictPath);
                  result.conflicts += 1;
                  const match = /^workspaces\/([^/]+)\/(?!manifest\.json$).+/u
                    .exec(item.relativePath);
                  if (match) {
                    const pendingManifest = await queueStore.get(
                      `workspaces/${match[1]}/manifest.json`
                    );
                    if (pendingManifest?.content) {
                      try {
                        const manifest = shared.validateWorkspaceManifest(
                          JSON.parse(pendingManifest.content)
                        );
                        await queueStore.remove(pendingManifest.relativePath,
                          pendingManifest.queueRevision);
                        const pendingWorkspaceIndex = await queueStore.get(WORKSPACE_INDEX_PATH);
                        if (pendingWorkspaceIndex?.content) {
                          const queuedIndex = shared.validateWorkspaceIndex(
                            JSON.parse(pendingWorkspaceIndex.content)
                          );
                          const diskIndexContent = await readText(root, WORKSPACE_INDEX_PATH);
                          const diskIndex = diskIndexContent
                            ? shared.validateWorkspaceIndex(JSON.parse(diskIndexContent)) : null;
                          const primaryEntry = diskIndex?.workspaces.find(entry =>
                            entry.workspaceId === manifest.workspaceId);
                          const entries = queuedIndex.workspaces.filter(entry =>
                            entry.workspaceId !== manifest.workspaceId);
                          if (primaryEntry) entries.push(primaryEntry);
                          const corrected = shared.validateWorkspaceIndex({
                            ...queuedIndex,
                            revision: queuedIndex.revision + 1,
                            updatedAt: new Date().toISOString(),
                            workspaces: entries
                          });
                          await queueStore.remove(WORKSPACE_INDEX_PATH,
                            pendingWorkspaceIndex.queueRevision);
                          await enqueueWorkspaceJson(WORKSPACE_INDEX_PATH, corrected);
                        }
                      } catch (_) {}
                    }
                  }
                } else if (snapshotFile && !diskSnapshotMarker.test(diskText) &&
                    /^<!doctype html>/iu.test(existing.data)) {
                  await writeText(root, item.relativePath, existingContent);
                  result.written += 1;
                }
                index = indexWithAsset(index, {
                  ...item,
                  revision: existing.revision,
                  sourceId: String(existing.sourceId || ''),
                  contentHash: contentHash(stableStringify(existing))
                });
                await writeText(root, 'index.json', `${JSON.stringify(index, null, 2)}\n`);
                await queueStore.remove(item.relativePath, item.queueRevision);
                return;
              }
              await writeText(root, backupRelativePath(item.relativePath), existingContent);
            } else if (item.type === 'text' && existingContent !== null && existingContent !== item.content) {
              await writeText(root, backupRelativePath(item.relativePath), existingContent);
            }
            if (existingContent !== item.content) {
              await writeText(root, item.relativePath, item.content);
              result.written += 1;
            }
            index = indexWithAsset(index, item);
            await writeText(root, 'index.json', `${JSON.stringify(index, null, 2)}\n`);
            await queueStore.remove(item.relativePath, item.queueRevision);

          };
          const afterUnlock = guardedArchive
            ? await queueStore.withCurrentArchive(item, flushItem) : await flushItem(false);
          if (typeof afterUnlock === 'function') await afterUnlock();
        } catch (error) {
          result.failed += 1;
          Object.assign(result, await recordFailure(error, item.relativePath));
          result.errorCode = result.code;
          result.errorName = result.name;
          break;
        }
      }
      result.pendingCount = (await queueStore.getAll()).length;
      if (!result.failed) {
        await queueStore.setMeta({
          lastError: '',
          lastErrorCode: '',
          lastErrorName: '',
          lastErrorPath: '',
          requiresReauthorization: false,
          requiresReselection: false,
          lastSyncAt: new Date().toISOString()
        });
      }
      return result;
    }

    function flush(importerOverride) {
      const importer = typeof importerOverride === 'function'
        ? importerOverride : assetImporter;
      if (activeFlush) {
        rerunRequested = true;
        rerunImporter = importer;
        return activeFlush;
      }
      activeFlush = runFlush(importer);
      activeFlush.then(result => {
        activeFlush = null;
        const shouldRerun = rerunRequested && !result.failed && result.pendingCount > 0;
        const nextImporter = rerunImporter || importer;
        rerunRequested = false;
        rerunImporter = null;
        if (shouldRerun) void flush(nextImporter).catch(() => undefined);
      }, () => {
        activeFlush = null;
        rerunRequested = false;
        rerunImporter = null;
      });
      return activeFlush;
    }

    async function rebuildIndex(importerOverride) {
      const importer = typeof importerOverride === 'function'
        ? importerOverride : assetImporter;
      const handle = await handleStore.load();
      const permission = await permissionState(handle);
      if (!handle || permission !== 'granted') {
        return { permission, imported: 0, stale: 0, restoredBackups: 0, invalidAssets: 0 };
      }
      const root = await getRootDirectory(handle, false);
      const indexContent = await readText(root, 'index.json');
      let index;
      try {
        index = validIndex(JSON.parse(indexContent || ''));
      } catch (_) {
        fail('INVALID_INDEX');
      }
      const result = {
        permission, imported: 0, stale: 0,
        restoredBackups: 0, invalidAssets: index.invalidAssets
      };
      for (const asset of index.assets) {
        if (asset.type === 'binary') continue;
        let content = await readText(root, asset.path);
        let value;
        let restoredBackup = false;
        if (asset.type === 'json') value = parseValidJson(content);
        else value = typeof content === 'string' ? content : null;
        if (value === null) {
          const backupContent = await readText(root, backupRelativePath(asset.path));
          const backupValue = asset.type === 'json'
            ? parseValidJson(backupContent)
            : (typeof backupContent === 'string' ? backupContent : null);
          if (backupValue === null) {
            result.invalidAssets += 1;
            continue;
          }
          value = backupValue;
          restoredBackup = true;
          result.restoredBackups += 1;
        }
        try {
          const imported = await importer(asset.path, cloneJsonLike(value), {
            indexedRevision: asset.revision,
            restoredBackup
          });
          if (imported?.imported) result.imported += 1;
          else if (imported?.reason === 'stale') result.stale += 1;
          else result.invalidAssets += 1;
        } catch (_) {
          result.invalidAssets += 1;
        }
      }
      return result;
    }

    async function rebuildWorkspaceIndex() {
      const handle = await handleStore.load();
      const permission = await permissionState(handle);
      if (!handle || permission !== 'granted') {
        return { permission, workspaceCount: 0, quarantined: 0, invalidManifests: 0 };
      }
      let root;
      try { root = await getRootDirectory(handle, false); } catch (error) {
        if (error?.name === 'NotFoundError') {
          return { permission, workspaceCount: 0, quarantined: 0, invalidManifests: 0 };
        }
        throw error;
      }
      let workspacesDirectory;
      try {
        workspacesDirectory = await root.getDirectoryHandle(WORKSPACE_ROOT_PATH, { create: false });
      } catch (error) {
        if (error?.name !== 'NotFoundError') throw error;
      }
      const manifests = [];
      let quarantined = 0;
      if (workspacesDirectory && typeof workspacesDirectory.entries === 'function') {
        for await (const [directoryName, entry] of workspacesDirectory.entries()) {
          if (entry?.kind && entry.kind !== 'directory') continue;
          const manifestPath = `${WORKSPACE_ROOT_PATH}/${directoryName}/manifest.json`;
          const content = await readText(root, manifestPath);
          if (content === null) continue;
          try {
            const manifest = shared.validateWorkspaceManifest(JSON.parse(content));
            if (manifest.directoryName !== directoryName) fail('WORKSPACE_DIRECTORY_MISMATCH');
            manifests.push(manifest);
          } catch (_) {
            const safeName = String(directoryName).replace(/[^a-z0-9._-]/giu, '_').slice(0, 120);
            await writeText(root,
              `conflicts/quarantine/${safeName || 'unknown'}.manifest.invalid.json`,
              content.slice(0, 2 * 1024 * 1024));
            quarantined += 1;
          }
        }
      }
      const previousContent = await readText(root, WORKSPACE_INDEX_PATH);
      let previousRevision = 0;
      if (previousContent) {
        try { previousRevision = shared.validateWorkspaceIndex(JSON.parse(previousContent)).revision; }
        catch (_) {}
      }
      const index = shared.createWorkspaceIndex(manifests, {
        revision: previousRevision + 1,
        updatedAt: new Date().toISOString()
      });
      await writeText(root, WORKSPACE_INDEX_PATH, `${JSON.stringify(index, null, 2)}\n`);
      await writeLocalPaperShelf(root);
      return {
        permission,
        workspaceCount: manifests.length,
        quarantined,
        invalidManifests: quarantined,
        indexRevision: index.revision
      };
    }

    async function cancelWorkspaceQueue(workspaceInput) {
      const location = workspaceDirectory(workspaceInput);
      const prefix = `${location.rootPath}/`;
      const pending = await queueStore.getAll();
      const pendingIndex = pending.find(item => item.relativePath === WORKSPACE_INDEX_PATH);
      let cancelled = 0;
      for (const item of pending) {
        if (!item.relativePath.startsWith(prefix)) continue;
        if (await queueStore.remove(item.relativePath, item.queueRevision)) cancelled += 1;
      }
      if (pendingIndex) {
        let index;
        try { index = shared.validateWorkspaceIndex(JSON.parse(pendingIndex.content)); }
        catch (_) { index = null; }
        if (index) {
          const workspaces = index.workspaces.filter(item =>
            item.workspaceId !== location.manifest.workspaceId);
          const next = shared.validateWorkspaceIndex({
            ...index,
            revision: index.revision + 1,
            updatedAt: new Date().toISOString(),
            workspaces
          });
          if (await queueStore.remove(WORKSPACE_INDEX_PATH, pendingIndex.queueRevision)) cancelled += 1;
          await enqueueWorkspaceJson(WORKSPACE_INDEX_PATH, next);
        }
      }
      return { cancelled, workspaceId: location.manifest.workspaceId };
    }

    async function removeWebWorkspace(owner, options) {
      if (activeFlush) await activeFlush;
      return serializeWorkspaceMutation(async () => {
        const handle = await handleStore.load();
        const permission = await permissionState(handle);
        let root = null;
        if (handle && permission === 'granted') {
          try { root = await getRootDirectory(handle, false); }
          catch (error) { if (error.name !== 'NotFoundError') throw error; }
        }
        return globalThis.BrevessWebRetention.removeFiles({
          api:shared, queue:queueStore, location:options.documentOnly ? null : workspaceDirectory(owner),
          permission, root, readText, writeText, loadWorkspaceIndexForRead, writeLocalPaperShelf,
          backupRelativePath, stableStringify, cancelWorkspaceQueue
        }, owner, options);
      });
    }

    async function removeWorkspaceTree(workspaceInput) {
      const location = workspaceDirectory(workspaceInput);
      const handle = await handleStore.load();
      const permission = await permissionState(handle);
      if (!handle || permission !== 'granted') {
        return { permission, removed: false, pending: true };
      }
      let root;
      try { root = await getRootDirectory(handle, false); } catch (error) {
        if (error?.name === 'NotFoundError') return { permission, removed: true, missing: true };
        throw error;
      }
      const workspaceParents = [
        WORKSPACE_ROOT_PATH,
        `backups/${WORKSPACE_ROOT_PATH}`,
        `conflicts/${WORKSPACE_ROOT_PATH}`
      ];
      for (const parentPath of workspaceParents) {
        try {
          let parent = root;
          for (const segment of parentPath.split('/')) {
            parent = await parent.getDirectoryHandle(segment, { create: false });
          }
          await parent.removeEntry(location.manifest.directoryName, { recursive: true });
        } catch (error) {
          if (error?.name !== 'NotFoundError') throw error;
        }
      }
      const meta = await queueStore.getMeta();
      const conflicts = Array.isArray(meta.conflicts) ? meta.conflicts : [];
      const workspacePrefix = `${location.rootPath}/`;
      const conflictPrefix = `conflicts/${workspacePrefix}`;
      const retainedConflicts = conflicts.filter(entry =>
        !String(entry?.path || '').startsWith(workspacePrefix) &&
        !String(entry?.conflictPath || '').startsWith(conflictPrefix)
      );
      const removedConflicts = conflicts.length - retainedConflicts.length;
      if (removedConflicts > 0) {
        const lastConflict = retainedConflicts.at(-1) || null;
        await queueStore.setMeta({
          conflictCount: Math.max(0,
            (Number(meta.conflictCount) || 0) - removedConflicts),
          conflicts: retainedConflicts,
          lastConflict
        });
      }
      const content = await readText(root, WORKSPACE_INDEX_PATH);
      if (content) {
        try {
          const current = shared.validateWorkspaceIndex(JSON.parse(content));
          const next = shared.validateWorkspaceIndex({
            ...current,
            revision: current.revision + 1,
            updatedAt: new Date().toISOString(),
            workspaces: current.workspaces.filter(item =>
              item.workspaceId !== location.manifest.workspaceId)
          });
          await writeText(root, WORKSPACE_INDEX_PATH, `${JSON.stringify(next, null, 2)}\n`);
          await writeLocalPaperShelf(root);
        } catch (_) {
          await rebuildWorkspaceIndex();
        }
      }
      return {
        permission,
        removed: true,
        removedConflicts,
        workspaceId: location.manifest.workspaceId
      };
    }

    async function exportBundle(bundleOverride) {
      const snapshot = bundleOverride === undefined
        ? await bundleExporter() : bundleOverride;
      const bundle = sanitizeValue(snapshot);
      if (!isPlainObject(bundle)) fail('INVALID_EXPORT_BUNDLE');
      return { ...bundle, schemaVersion: 1 };
    }

    return {
      saveDirectoryHandle: saveDirectoryHandleMethod,
      getDirectoryHandle: getDirectoryHandleMethod,
      requestDirectoryPermission,
      readNativeDirectoryBinding,
      prepareNativeDirectoryBinding,
      getWorkspaceDirectoryOpenTarget,
      enqueueJson,
      enqueueText,
      compareAndSwapJson,
      flush,
      status,
      conflictCount: async () => Number((await queueStore.getMeta()).conflictCount) || 0,
      readJson,
      // An article archive can be committed to the local queue even when the
      // reader has not selected a directory for its optional disk copy.
      readCommittedArticleArchive: identity => readQueuedOrDiskJson(shared.articleArchiveRelativePath(identity)),
      enqueueWorkspaceAsset,
      snapshotFileNeedsRewrite,
      deferWorkspaceAsset,
      clearWebReadingBackup,
      removeSelectedWorkspaceFiles, reconcileLocalDeletion,
      enqueueWorkspaceBinary,
      readWorkspaceAsset,
      readWorkspaceBinary, writeWorkspacePdfAttachment, refreshLocalPaperShelf,
      listWorkspaceChatAssets,
      listWorkspaceSupplementalAssets,
      listWorkspaceManifests,
      rebuildIndex,
      rebuildWorkspaceIndex,
      cancelWorkspaceQueue: workspace => serializeWorkspaceMutation(() => cancelWorkspaceQueue(workspace)),
      removeWorkspaceTree, removeWebWorkspace,
      exportBundle
    };
  }

  return {
    USER_DATA_DATABASE_NAME,
    USER_DATA_DATABASE_VERSION,
    DIRECTORY_HANDLE_STORE_NAME,
    SYNC_QUEUE_STORE_NAME,
    ROOT_DIRECTORY_NAME,
    LEGACY_ROOT_DIRECTORY_NAME,
    WORKSPACE_INDEX_PATH,
    createMemoryDirectoryHandleStore,
    createMemorySyncQueue,
    directoryHandlePermission,
    createIndexedDbDirectoryHandleStore,
    createIndexedDbSyncQueue,
    saveDirectoryHandle,
    loadDirectoryHandle,
    createDirectorySync
  };
});
