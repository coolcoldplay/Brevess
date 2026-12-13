const test = require('node:test');
const assert = require('node:assert/strict');
const { webcrypto } = require('node:crypto');

require('../extension/core/user-data-database.js');
const {
  PORTABLE_CONFIG_PATH,
  PORTABLE_CONFIG_KDF_ITERATIONS,
  derivePortableConfigKey,
  encryptPortableConfig,
  decryptPortableConfig,
  toBase64
} = require('../extension/core/portable-config.js');
const {
  createWorkspaceManifest,
  createWorkspaceIndex,
  validateWorkspaceIndex
} = require('../extension/core/article-workspace.js');
const {
  USER_DATA_DATABASE_NAME,
  USER_DATA_DATABASE_VERSION,
  DIRECTORY_HANDLE_STORE_NAME,
  SYNC_QUEUE_STORE_NAME,
  createMemoryDirectoryHandleStore,
  createMemorySyncQueue,
  createIndexedDbDirectoryHandleStore,
  createIndexedDbSyncQueue,
  createDirectorySync
} = require('../extension/core/directory-sync.js');
const { createIndexedDbDocumentStore } = require('../extension/core/document-store.js');

function createFakeHandleStore(initialPermission = 'granted') {
  let permission = initialPermission;
  let requestedPermission = 'granted';
  let permissionRequests = 0;
  let failWrites = 0;
  let failWriteName = '';
  let pausePath = '';
  let releasePausedWrite;
  let pausedWriteEntered;
  const pausedEntered = new Promise(resolve => { pausedWriteEntered = resolve; });
  const files = new Map();
  const writes = [];
  const reads = [];

  function fileHandle(path) {
    return {
      name: path.split('/').at(-1),
      async getFile() {
        reads.push(path);
        if (!files.has(path)) {
          const error = new Error(`Missing file ${path}`);
          error.name = 'NotFoundError';
          throw error;
        }
        return {
          async text() {
            const value = files.get(path);
            return typeof value === 'string'
              ? value : new TextDecoder().decode(value);
          },
          async arrayBuffer() {
            const value = files.get(path);
            const bytes = value instanceof Uint8Array
              ? value : new TextEncoder().encode(String(value));
            return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
          }
        };
      },
      async createWritable() {
        let next = '';
        return {
          async write(value) {
            next = value instanceof Uint8Array
              ? new Uint8Array(value) : String(value);
          },
          async close() {
            if (failWrites > 0) {
              failWrites -= 1;
              const error = new Error(`simulated write failure ${'x'.repeat(400)}`);
              if (failWriteName) error.name = failWriteName;
              throw error;
            }
            if (path === pausePath) {
              pausedWriteEntered();
              await new Promise(resolve => { releasePausedWrite = resolve; });
              pausePath = '';
            }
            files.set(path, next);
            writes.push(path);
          }
        };
      }
    };
  }

  function directoryHandle(prefix, name) {
    return {
      name,
      kind: 'directory',
      async queryPermission(options) {
        assert.deepEqual(options, { mode: 'readwrite' });
        return permission;
      },
      async requestPermission(options) {
        assert.deepEqual(options, { mode: 'readwrite' });
        permissionRequests += 1;
        permission = requestedPermission;
        return permission;
      },
      async getDirectoryHandle(child) {
        return directoryHandle(`${prefix}${child}/`, child);
      },
      async getFileHandle(child) {
        return fileHandle(`${prefix}${child}`);
      },
      async *entries() {
        const children = new Map();
        for (const path of files.keys()) {
          if (!path.startsWith(prefix)) continue;
          const remainder = path.slice(prefix.length);
          if (!remainder) continue;
          const [child, ...rest] = remainder.split('/');
          children.set(child, rest.length
            ? directoryHandle(`${prefix}${child}/`, child)
            : { ...fileHandle(`${prefix}${child}`), kind: 'file' });
        }
        yield* children.entries();
      },
      async removeEntry(child, options = {}) {
        const target = `${prefix}${child}`;
        const nestedPrefix = `${target}/`;
        const nested = [...files.keys()].filter(path => path.startsWith(nestedPrefix));
        if (nested.length && options.recursive !== true) throw new Error('Directory is not empty');
        nested.forEach(path => files.delete(path));
        files.delete(target);
      }
    };
  }

  const root = directoryHandle('', 'chosen-folder');
  return {
    root,
    async load() { return root; },
    async save() {},
    setPermission(value) { permission = value; },
    setRequestedPermission(value) { requestedPermission = value; },
    get permissionRequests() { return permissionRequests; },
    failNextWrites(count = 1) { failWrites = count; },
    failNextWritesAs(name, count = 1) {
      failWriteName = String(name || '');
      failWrites = count;
    },
    pauseNextWrite(path) { pausePath = path; },
    async waitForPausedWrite() { await pausedEntered; },
    releasePausedWrite() { releasePausedWrite?.(); },
    readText(path) {
      const value = files.get(path);
      return typeof value === 'string' ? value : '';
    },
    readBytes(path) {
      const value = files.get(path);
      return value instanceof Uint8Array ? new Uint8Array(value) : null;
    },
    has(path) { return files.has(path); },
    writeText(path, value) { files.set(path, String(value)); },
    fileEntries() { return [...files.entries()]; },
    writes,
    reads
  };
}

test('requests a stored directory permission only from an explicit caller', async () => {
  const handles = createFakeHandleStore('prompt');
  const sync = createDirectorySync({
    handleStore: handles,
    queueStore: createMemorySyncQueue()
  });

  assert.equal((await sync.status()).permission, 'prompt');
  assert.equal(handles.permissionRequests, 0);
  assert.deepEqual(await sync.requestDirectoryPermission(), {
    permission: 'granted', granted: true
  });
  assert.equal(handles.permissionRequests, 1);
});

test('workspace manifest overview reports health without exposing filesystem paths', async () => {
  const handles = createFakeHandleStore();
  const sync = createDirectorySync({
    handleStore: handles,
    queueStore: createMemorySyncQueue()
  });
  const workspace = workspaceFixture();
  await sync.enqueueWorkspaceAsset(workspace, 'ui/state.json', { view: 'chat' }, {
    revision: 2, workspaceGeneration: 1
  });
  await sync.flush();
  const overview = await sync.listWorkspaceManifests({});
  assert.equal(overview.permission, 'granted');
  assert.equal(overview.manifests.length, 1);
  assert.equal(overview.invalidManifests, 0);
  assert.doesNotMatch(JSON.stringify(overview), /chosen-folder|[A-Z]:\\|\/Users\//i);
});

function workspaceFixture(overrides = {}) {
  return {
    schemaVersion: 1,
    workspaceId: `workspace:${'a'.repeat(64)}`,
    canonicalUrl: 'https://example.org/paper',
    aliases: [{ type: 'doi', value: '10.1000/example' }],
    title: 'Example paper',
    directoryName: `Example paper--${'a'.repeat(16)}`,
    revision: '1'.repeat(64),
    contentHash: '1'.repeat(64),
    storageRevision: 1,
    workspaceGeneration: 1,
    ...overrides
  };
}

test('offline snapshot is directly readable HTML and restores the original sync envelope', async () => {
  const handles = createFakeHandleStore();
  const sync = createDirectorySync({ handleStore: handles, queueStore: createMemorySyncQueue() });
  const workspace = workspaceFixture();
  const assetPath = 'article/offline-snapshot.html';
  const diskPath = 'Brevess/workspaces/' + workspace.directoryName + '/' + assetPath;
  const html = '<!doctype html>\n<html lang="zh"><p data-source="p1">段落 α – β</p></html>';
  const save = async () => {
    await sync.enqueueWorkspaceAsset(workspace, assetPath, html, { revision: 1, workspaceGeneration: 1 });
    assert.equal((await sync.flush()).failed, 0);
  };
  await save();
  const original = (await sync.readWorkspaceAsset(workspace, assetPath)).value;
  assert.equal(original.data, html);
  assert.equal(original.revision, 1);
  const onDisk = handles.readText(diskPath);
  assert.match(onDisk, /^<!doctype html><!--BREVESS-WORKSPACE-V1:/);
  assert.ok(onDisk.includes('<p data-source="p1">段落 α – β</p>'));
  handles.writeText(diskPath, JSON.stringify(original));
  assert.deepEqual((await sync.readWorkspaceAsset(workspace, assetPath)).value, original);
  await save();
  assert.equal(handles.readText(diskPath), onDisk);
  handles.writeText(diskPath, onDisk.replace('段落 α', '另一段'));
  await assert.rejects(sync.readWorkspaceAsset(workspace, assetPath), /WORKSPACE_ASSET_IDENTITY_CONFLICT/);
});

function json(revision, extra = {}) {
  return { schemaVersion: 1, revision, ...extra };
}

test('continues using a legacy workspace root when upgrading to Brevess', async () => {
  const handles = createFakeHandleStore();
  const legacyRoot = await handles.root.getDirectoryHandle('SCI-Highlighter', {
    create: false
  });
  const selectedRoot = {
    ...handles.root,
    async getDirectoryHandle(name, options) {
      if (name === 'Brevess' && options?.create === false) {
        const error = new Error('Missing Brevess directory');
        error.name = 'NotFoundError';
        throw error;
      }
      if (name === 'SCI-Highlighter') return legacyRoot;
      return handles.root.getDirectoryHandle(name, options);
    }
  };
  const sync = createDirectorySync({
    handleStore: {
      async load() { return selectedRoot; },
      async save() {}
    },
    queueStore: createMemorySyncQueue()
  });
  await sync.enqueueJson('categories.json', json(1, { value: 'legacy' }));
  const result = await sync.flush();
  assert.equal(result.permission, 'granted');
  assert.equal(
    JSON.parse(handles.readText('SCI-Highlighter/categories.json')).value,
    'legacy'
  );
  assert.equal(handles.has('Brevess/categories.json'), false);
});

test('writes and restores whole PDF Figure bytes as a workspace binary asset', async () => {
  const handles = createFakeHandleStore();
  const sync = createDirectorySync({
    handleStore: handles,
    queueStore: createMemorySyncQueue()
  });
  const workspace = workspaceFixture();
  const bytes = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3]);
  await sync.enqueueWorkspaceBinary(
    workspace,
    'pdf/figures/main/figure-1.png',
    bytes,
    { revision: 2, contentHash: 'a'.repeat(64) }
  );
  const flushed = await sync.flush();
  assert.equal(flushed.failed, 0);
  assert.equal(flushed.written, 1);
  const fullPath = `Brevess/workspaces/${workspace.directoryName}/` +
    'pdf/figures/main/figure-1.png';
  assert.deepEqual(handles.readBytes(fullPath), bytes);
  const restored = await sync.readWorkspaceBinary(
    workspace, 'pdf/figures/main/figure-1.png'
  );
  assert.equal(restored.found, true);
  assert.deepEqual(restored.bytes, bytes);
});

test('serializes concurrent workspace assets so the manifest retains every chat file', async () => {
  const handles = createFakeHandleStore();
  const sync = createDirectorySync({
    handleStore: handles,
    queueStore: createMemorySyncQueue()
  });
  const workspace = workspaceFixture();
  await Promise.all([
    sync.enqueueWorkspaceAsset(workspace, 'chat/index.json', { turns: [] }, {
      revision: 1, workspaceGeneration: 1
    }),
    sync.enqueueWorkspaceAsset(workspace, 'chat/turns/turn-1.json', {
      turnId: 'turn-1', question: 'First'
    }, { revision: 1, workspaceGeneration: 1 }),
    sync.enqueueWorkspaceAsset(workspace, 'chat/turns/turn-2.json', {
      turnId: 'turn-2', question: 'Second'
    }, { revision: 1, workspaceGeneration: 1 })
  ]);
  await sync.flush();
  const manifest = JSON.parse(handles.readText(
    `Brevess/workspaces/${workspace.directoryName}/manifest.json`
  ));
  assert.deepEqual(manifest.assets.map(asset => asset.path).sort(), [
    'chat/index.json',
    'chat/turns/turn-1.json',
    'chat/turns/turn-2.json'
  ]);
});

test('discovers valid chat turn files omitted by an older workspace manifest', async () => {
  const handles = createFakeHandleStore();
  const sync = createDirectorySync({
    handleStore: handles,
    queueStore: createMemorySyncQueue()
  });
  const workspace = workspaceFixture();
  await sync.enqueueWorkspaceAsset(workspace, 'chat/index.json', { turns: [] }, {
    revision: 1, workspaceGeneration: 1
  });
  await sync.flush();
  const manifest = JSON.parse(handles.readText(
    `Brevess/workspaces/${workspace.directoryName}/manifest.json`
  ));
  const relativePath = 'chat/turns/turn-orphan.json';
  handles.writeText(
    `Brevess/workspaces/${workspace.directoryName}/${relativePath}`,
    JSON.stringify({
      schemaVersion: 1,
      kind: 'sci-logic-highlighter-workspace-asset',
      revision: 3,
      updatedAt: '2026-07-23T00:00:00.000Z',
      contentHash: 'orphan-hash',
      sourceId: 'extension',
      workspaceId: workspace.workspaceId,
      workspaceGeneration: 1,
      relativePath,
      data: { turnId: 'turn-orphan', question: 'Recovered question', sequence: 1 }
    })
  );

  const discovered = await sync.listWorkspaceChatAssets(manifest);
  assert.equal(discovered.invalidAssets, 0);
  assert.deepEqual(discovered.assets.map(asset => asset.relativePath), [
    'chat/index.json', relativePath
  ]);
  assert.equal(discovered.assets[1].content.turnId, 'turn-orphan');
});

test('discovers manual supplemental Figure image and caption files omitted by an older manifest', async () => {
  const handles = createFakeHandleStore();
  const sync = createDirectorySync({
    handleStore: handles,
    queueStore: createMemorySyncQueue()
  });
  const workspace = workspaceFixture();
  await sync.enqueueWorkspaceAsset(workspace, 'ui/state.json', { view: 'figures' }, {
    revision: 1, workspaceGeneration: 1
  });
  await sync.flush();
  const manifest = JSON.parse(handles.readText(
    `Brevess/workspaces/${workspace.directoryName}/manifest.json`
  ));
  const relativePath = 'figures/supplemental/manual-image-s1.json';
  const supplemental = {
    schemaVersion: 1,
    materialId: 'manual-image-s1',
    sourceMode: 'image',
    figures: [{
      figureId: 'supp-manual-image-s1',
      figureLabel: 'Figure S1',
      caption: 'Figure S1. Durable caption.',
      analysisImages: [{
        mediaType: 'image/png',
        dataUrl: 'data:image/png;base64,AQID',
        width: 1,
        height: 1
      }]
    }]
  };
  handles.writeText(
    `Brevess/workspaces/${workspace.directoryName}/${relativePath}`,
    JSON.stringify({
      schemaVersion: 1,
      kind: 'sci-logic-highlighter-workspace-asset',
      revision: 4,
      updatedAt: '2026-08-04T00:00:00.000Z',
      contentHash: 'manual-image-s1-hash',
      sourceId: 'extension',
      workspaceId: workspace.workspaceId,
      workspaceGeneration: 1,
      relativePath,
      data: supplemental
    })
  );

  const discovered = await sync.listWorkspaceSupplementalAssets(manifest);

  assert.equal(discovered.invalidAssets, 0);
  assert.deepEqual(discovered.assets.map(asset => asset.relativePath), [relativePath]);
  assert.equal(discovered.assets[0].content.figures[0].caption,
    'Figure S1. Durable caption.');
  assert.equal(discovered.assets[0].content.figures[0].analysisImages[0].dataUrl,
    'data:image/png;base64,AQID');
});

test('recovers only post-manifest chat writes from an older workspace generation', async () => {
  const handles = createFakeHandleStore();
  const sync = createDirectorySync({
    handleStore: handles,
    queueStore: createMemorySyncQueue()
  });
  const workspace = workspaceFixture({ workspaceGeneration: 2 });
  const manifest = createWorkspaceManifest({
    ...workspace,
    createdAt: '2026-07-24T00:00:00.000Z',
    updatedAt: '2026-07-24T01:00:00.000Z'
  }, []);
  const root = `Brevess/workspaces/${workspace.directoryName}`;
  const writeTurn = (turnId, updatedAt) => {
    const relativePath = `chat/turns/${turnId}.json`;
    handles.writeText(`${root}/${relativePath}`, JSON.stringify({
      schemaVersion: 1,
      kind: 'sci-logic-highlighter-workspace-asset',
      revision: 7,
      updatedAt,
      contentHash: `${turnId}-hash`,
      sourceId: 'extension',
      workspaceId: workspace.workspaceId,
      workspaceGeneration: 1,
      relativePath,
      data: {
        turnId,
        question: `${turnId} question`,
        sequence: turnId === 'turn-live' ? 2 : 1,
        updatedAt
      }
    }));
  };
  writeTurn('turn-stale', '2026-07-24T00:30:00.000Z');
  writeTurn('turn-live', '2026-07-24T02:00:00.000Z');

  const discovered = await sync.listWorkspaceChatAssets(manifest);

  assert.equal(discovered.invalidAssets, 1);
  assert.equal(discovered.recoveredGenerationMismatches, 1);
  assert.deepEqual(discovered.assets.map(asset => asset.content.turnId), ['turn-live']);
  assert.equal(discovered.assets[0].sourceWorkspaceGeneration, 1);
  assert.equal(discovered.assets[0].recoveredGenerationMismatch, true);
});

test('reads exactly one requested JSON asset without enumerating or loading the index', async () => {
  const handles = createFakeHandleStore();
  handles.writeText(
    'Brevess/articles/a1b2c3d4.json',
    JSON.stringify(json(3, { kind: 'sci-logic-highlighter-article', documentId: 'doc-1' }))
  );
  const sync = createDirectorySync({
    handleStore: handles,
    queueStore: createMemorySyncQueue()
  });

  const found = await sync.readJson('articles/a1b2c3d4.json');
  assert.equal(found.permission, 'granted');
  assert.equal(found.found, true);
  assert.equal(found.value.documentId, 'doc-1');
  assert.deepEqual(handles.reads, ['Brevess/articles/a1b2c3d4.json']);

  handles.reads.length = 0;
  const missing = await sync.readJson('articles/ffffffff.json');
  assert.equal(missing.found, false);
  assert.deepEqual(handles.reads, ['Brevess/articles/ffffffff.json']);
});

test('rejects absolute and traversal paths before queueing', async () => {
  const queue = createMemorySyncQueue();
  const sync = createDirectorySync({
    handleStore: createFakeHandleStore(), queueStore: queue
  });

  for (const path of ['../escape.json', 'annotations/../../escape.json',
    '/absolute.json', 'C:\\absolute.json', 'https://example.test/data.json',
    'backups/forbidden.json', 'conflicts/forbidden.json', 'index.json']) {
    await assert.rejects(() => sync.enqueueJson(path, json(1)), /INVALID_RELATIVE_PATH/);
  }
  await assert.rejects(
    () => sync.enqueueJson('categories.json', { schemaVersion: 1, revision: -1 }),
    /INVALID_REVISION/
  );
  assert.equal((await queue.getAll()).length, 0);
});

test('coalesces the latest path while permission is prompt or denied, then flushes', async () => {
  const handles = createFakeHandleStore('prompt');
  const queue = createMemorySyncQueue();
  const sync = createDirectorySync({ handleStore: handles, queueStore: queue });
  await sync.enqueueJson('categories.json', json(1, { value: 'old' }));
  await sync.enqueueJson('categories.json', json(2, { value: 'latest' }));

  assert.equal((await sync.status()).pendingCount, 1);
  assert.equal((await sync.flush()).permission, 'prompt');
  handles.setPermission('denied');
  assert.equal((await sync.flush()).permission, 'denied');
  assert.equal((await sync.status()).pendingCount, 1);

  handles.setPermission('granted');
  const result = await sync.flush();
  assert.equal(result.written, 1);
  assert.equal((await sync.status()).pendingCount, 0);
  assert.equal(JSON.parse(handles.readText('Brevess/categories.json')).value, 'latest');
});

test('backs up valid JSON deterministically before replacement', async () => {
  const handles = createFakeHandleStore();
  const sync = createDirectorySync({
    handleStore: handles, queueStore: createMemorySyncQueue()
  });
  await sync.enqueueJson('annotations/doc-1.json', json(1, { documentId: 'doc-1' }));
  await sync.flush();
  await sync.enqueueJson('annotations/doc-1.json', json(2, { documentId: 'doc-1' }));
  await sync.flush();

  assert.equal(
    JSON.parse(handles.readText(
      'Brevess/backups/annotations/doc-1.previous.json'
    )).revision,
    1
  );
});

test('preserves divergent equal revisions as a conflict without replacing primary', async () => {
  const handles = createFakeHandleStore();
  handles.writeText('Brevess/categories.json', JSON.stringify(
    json(3, { sourceId: 'folder', value: 'folder' })
  ));
  const sync = createDirectorySync({
    handleStore: handles,
    queueStore: createMemorySyncQueue(),
    sourceId: 'extension'
  });
  await sync.enqueueJson('categories.json', json(3, {
    sourceId: 'extension', value: 'extension'
  }));

  const result = await sync.flush();
  const status = await sync.status();
  assert.equal(result.conflicts, 1);
  assert.equal(status.pendingCount, 0);
  assert.equal(status.conflictCount, 1);
  assert.ok(status.lastConflict.path.length <= 240);
  assert.equal(JSON.parse(handles.readText('Brevess/categories.json')).value, 'folder');
  assert.equal(handles.has('Brevess/conflicts/categories.r3.extension.json'), true);
  const indexed = JSON.parse(handles.readText('Brevess/index.json'));
  assert.equal(indexed.assets[0].sourceId, 'folder');
});

test('uses the per-flush importer when the directory revision is newer', async () => {
  const handles = createFakeHandleStore();
  handles.writeText('Brevess/categories.json', JSON.stringify(
    json(4, { sourceId: 'folder', value: 'folder-newer' })
  ));
  const queue = createMemorySyncQueue();
  const sync = createDirectorySync({
    handleStore: handles,
    queueStore: queue,
    assetImporter: async () => { throw new Error('constructor importer must be replaceable'); }
  });
  await sync.enqueueJson('categories.json', json(2, { value: 'local-older' }));
  const imported = [];

  const result = await sync.flush(async (path, value) => {
    imported.push([path, value.value]);
    return { imported: true };
  });

  assert.equal(result.imported, 1);
  assert.deepEqual(imported, [['categories.json', 'folder-newer']]);
  assert.equal((await sync.status()).pendingCount, 0);
});

test('keeps a newer enqueue made during flush pending for the next flush', async () => {
  const handles = createFakeHandleStore();
  const queue = createMemorySyncQueue();
  const sync = createDirectorySync({ handleStore: handles, queueStore: queue });
  await sync.enqueueJson('categories.json', json(1, { value: 'first' }));
  handles.pauseNextWrite('Brevess/categories.json');
  const flushing = sync.flush();
  await handles.waitForPausedWrite();
  await sync.enqueueJson('categories.json', json(2, { value: 'second' }));
  const requestedWhileActive = sync.flush();
  handles.releasePausedWrite();
  await Promise.all([flushing, requestedWhileActive]);

  for (let attempt = 0; attempt < 20 && (await sync.status()).pendingCount; attempt += 1) {
    await new Promise(resolve => setTimeout(resolve, 0));
  }
  assert.equal(JSON.parse(handles.readText('Brevess/categories.json')).value, 'second');
  assert.equal((await sync.status()).pendingCount, 0);
});

test('serializes concurrent flushes and recovers after a failed write', async () => {
  const handles = createFakeHandleStore();
  const queue = createMemorySyncQueue();
  const sync = createDirectorySync({ handleStore: handles, queueStore: queue });
  await sync.enqueueJson('categories.json', json(1));
  handles.failNextWrites(1);
  const [first, joined] = await Promise.all([sync.flush(), sync.flush()]);

  assert.equal(first.failed, 1);
  assert.deepEqual(joined, first, 'concurrent callers should join the active flush');
  assert.equal((await sync.status()).pendingCount, 1);
  assert.ok((await sync.status()).lastError.length <= 240);
  const recovered = await sync.flush();
  assert.equal(recovered.written, 1);
  assert.equal((await sync.status()).pendingCount, 0);
});

test('retries transient OneDrive-style write locks before reporting a failure', async () => {
  const handles = createFakeHandleStore();
  const sync = createDirectorySync({
    handleStore: handles,
    queueStore: createMemorySyncQueue()
  });
  await sync.enqueueJson('categories.json', json(1));
  handles.failNextWritesAs('OperationError', 2);

  const result = await sync.flush();

  assert.equal(result.failed, 0);
  assert.equal(result.written, 1);
  assert.equal((await sync.status()).pendingCount, 0);
});

test('reports permission failures as reauthorization without dropping queued writes', async () => {
  const handles = createFakeHandleStore();
  const sync = createDirectorySync({
    handleStore: handles,
    queueStore: createMemorySyncQueue()
  });
  await sync.enqueueJson('categories.json', json(1));
  handles.failNextWritesAs('NotAllowedError', 1);

  const result = await sync.flush();
  const status = await sync.status();

  assert.equal(result.failed, 1);
  assert.equal(result.requiresReauthorization, true);
  assert.equal(result.errorName, 'NotAllowedError');
  assert.equal(result.pendingCount, 1);
  assert.equal(status.requiresReauthorization, true);
  assert.equal(status.lastErrorName, 'NotAllowedError');
});

test('a post-restore workspace save advances beyond a newer disk envelope revision', async () => {
  const handles = createFakeHandleStore();
  const queue = createMemorySyncQueue();
  const sync = createDirectorySync({ handleStore: handles, queueStore: queue });
  const workspace = workspaceFixture({ workspaceGeneration: 2 });
  const relativePath = 'chat/index.json';
  const root = `Brevess/workspaces/${workspace.directoryName}`;
  handles.writeText(`${root}/${relativePath}`, JSON.stringify({
    schemaVersion: 1,
    kind: 'sci-logic-highlighter-workspace-asset',
    revision: 5000,
    updatedAt: '2026-07-24T02:00:00.000Z',
    contentHash: 'old-hash',
    sourceId: 'extension',
    workspaceId: workspace.workspaceId,
    workspaceGeneration: 2,
    relativePath,
    data: { turns: [{ turnId: 'old-turn' }], totalTurns: 1 }
  }));

  const queued = await sync.enqueueWorkspaceAsset(
    workspace,
    relativePath,
    { turns: [{ turnId: 'old-turn' }, { turnId: 'new-turn' }], totalTurns: 2 },
    { revision: 2, workspaceGeneration: 2, advanceFromDirectory: true }
  );
  const result = await sync.flush();
  const saved = JSON.parse(handles.readText(`${root}/${relativePath}`));

  assert.equal(queued.revision, 5001);
  assert.equal(result.failed, 0);
  assert.equal(result.pendingCount, 0);
  assert.equal(saved.revision, 5001);
  assert.equal(saved.data.totalTurns, 2);
});

test('a stale queued workspace asset cannot hide a newer disk revision during explicit save', async () => {
  const handles = createFakeHandleStore('prompt');
  const queue = createMemorySyncQueue();
  const sync = createDirectorySync({ handleStore: handles, queueStore: queue });
  const workspace = workspaceFixture({ workspaceGeneration: 2 });
  const relativePath = 'annotations/highlights.json';
  const root = `Brevess/workspaces/${workspace.directoryName}`;

  await sync.enqueueWorkspaceAsset(
    workspace,
    relativePath,
    { highlights: [{ id: 'queued-old' }] },
    { revision: 2, workspaceGeneration: 2, advanceFromDirectory: true }
  );
  handles.writeText(`${root}/${relativePath}`, JSON.stringify({
    schemaVersion: 1,
    kind: 'sci-logic-highlighter-workspace-asset',
    revision: 5000,
    updatedAt: '2026-07-24T02:00:00.000Z',
    contentHash: 'disk-hash',
    sourceId: 'extension',
    workspaceId: workspace.workspaceId,
    workspaceGeneration: 2,
    relativePath,
    data: { highlights: [{ id: 'disk-newer' }] }
  }));
  handles.setPermission('granted');

  const queued = await sync.enqueueWorkspaceAsset(
    workspace,
    relativePath,
    { highlights: [{ id: 'current-safe-result' }] },
    { revision: 3, workspaceGeneration: 2, advanceFromDirectory: true }
  );
  const result = await sync.flush();
  const saved = JSON.parse(handles.readText(`${root}/${relativePath}`));

  assert.equal(queued.revision, 5001);
  assert.equal(result.failed, 0);
  assert.equal(result.pendingCount, 0);
  assert.deepEqual(saved.data.highlights, [{ id: 'current-safe-result' }]);
});

test('does not overwrite a malformed existing index during flush', async () => {
  const handles = createFakeHandleStore();
  const queue = createMemorySyncQueue();
  handles.writeText('Brevess/index.json', '{malformed');
  const sync = createDirectorySync({ handleStore: handles, queueStore: queue });
  await sync.enqueueJson('categories.json', json(1, { categoryOverrides: {} }));

  const result = await sync.flush();

  assert.equal(result.failed, 1);
  assert.equal((await sync.status()).pendingCount, 1);
  assert.match((await sync.status()).lastError, /INVALID_INDEX/);
  assert.equal(handles.readText('Brevess/index.json'), '{malformed');
  assert.equal(handles.has('Brevess/categories.json'), false);
});

test('rebuild imports only valid indexed assets and skips traversal and malformed entries', async () => {
  const handles = createFakeHandleStore();
  handles.writeText('Brevess/index.json', JSON.stringify({
    schemaVersion: 1,
    assets: [
      { path: 'annotations/doc-1.json', revision: 4, type: 'json' },
      { path: '../outside.json', revision: 8, type: 'json' },
      { path: 'annotations/broken.json', revision: 2, type: 'json' },
      { path: 'unlisted.json', revision: 1, type: 'json' }
    ]
  }));
  handles.writeText('Brevess/annotations/doc-1.json', JSON.stringify(
    json(4, { documentId: 'doc-1', annotations: [] })
  ));
  handles.writeText('Brevess/annotations/broken.json', '{broken');
  handles.writeText('Brevess/unlisted.json', JSON.stringify(json(1)));
  handles.writeText('Brevess/not-in-index.json', JSON.stringify(json(99)));
  const imported = [];
  const sync = createDirectorySync({
    handleStore: handles,
    queueStore: createMemorySyncQueue(),
    assetImporter: async (path, value) => {
      imported.push([path, value]);
      return { imported: true };
    }
  });

  const result = await sync.rebuildIndex();
  assert.deepEqual(imported.map(item => item[0]), ['annotations/doc-1.json']);
  assert.equal(result.imported, 1);
  assert.ok(result.invalidAssets >= 2);
});

test('rebuild restores a validated backup without replacing a corrupt primary', async () => {
  const handles = createFakeHandleStore();
  handles.writeText('Brevess/index.json', JSON.stringify({
    schemaVersion: 1,
    assets: [{ path: 'categories.json', revision: 2, type: 'json' }]
  }));
  handles.writeText('Brevess/categories.json', '{broken');
  handles.writeText('Brevess/backups/categories.previous.json', JSON.stringify(
    json(1, { categoryOverrides: {} })
  ));
  const imported = [];
  const sync = createDirectorySync({
    handleStore: handles,
    queueStore: createMemorySyncQueue(),
    assetImporter: async (path, value) => {
      imported.push([path, value]);
      return { imported: true };
    }
  });

  const result = await sync.rebuildIndex();
  assert.equal(result.restoredBackups, 1);
  assert.equal(imported[0][1].revision, 1);
  assert.equal(handles.readText('Brevess/categories.json'), '{broken');
});

test('rebuild rejects malformed index and stale assets reported by the importer', async () => {
  const handles = createFakeHandleStore();
  const sync = createDirectorySync({
    handleStore: handles,
    queueStore: createMemorySyncQueue()
  });
  handles.writeText('Brevess/index.json', '{broken');
  await assert.rejects(() => sync.rebuildIndex(), /INVALID_INDEX/);

  handles.writeText('Brevess/index.json', JSON.stringify({
    schemaVersion: 1, revision: -1, assets: []
  }));
  await assert.rejects(() => sync.rebuildIndex(), /INVALID_INDEX/);

  handles.writeText('Brevess/index.json', JSON.stringify({
    schemaVersion: 1,
    assets: [{ path: 'categories.json', revision: 2, type: 'json' }]
  }));
  handles.writeText('Brevess/categories.json', JSON.stringify(
    json(2, { categoryOverrides: {} })
  ));
  const staleSync = createDirectorySync({
    handleStore: handles,
    queueStore: createMemorySyncQueue(),
    assetImporter: async () => ({ imported: false, reason: 'stale' })
  });
  const result = await staleSync.rebuildIndex();
  assert.equal(result.imported, 0);
  assert.equal(result.stale, 1);
});

test('export bundle strips credentials, provider headers, cache, handles, and queues', async () => {
  const sync = createDirectorySync({
    handleStore: createFakeHandleStore(),
    queueStore: createMemorySyncQueue(),
    bundleExporter: async () => ({
      schemaVersion: 1,
      categories: { revision: 2, categoryOverrides: {} },
      documents: { schemaVersion: 1, documents: [] },
      feedbackCorpus: '{"quote":"safe"}',
      providers: { openai: { apiKey: 'secret', headers: { Authorization: 'Bearer secret' } } },
      analysisCache: [{ secret: true }],
      directoryHandle: { name: 'private' },
      syncQueue: [{ path: 'private' }]
    })
  });

  const bundle = await sync.exportBundle();
  const serialized = JSON.stringify(bundle);
  assert.equal(bundle.schemaVersion, 1);
  assert.match(serialized, /safe/);
  assert.doesNotMatch(serialized, /secret|providers|analysisCache|directoryHandle|syncQueue/i);
});

test('accepts per-call importer and bundle snapshots for serialized router operations', async () => {
  const handles = createFakeHandleStore();
  handles.writeText('Brevess/index.json', JSON.stringify({
    schemaVersion: 1,
    assets: [{ path: 'categories.json', revision: 3, type: 'json' }]
  }));
  handles.writeText('Brevess/categories.json', JSON.stringify(
    json(3, { categoryOverrides: {} })
  ));
  const imported = [];
  const sync = createDirectorySync({
    handleStore: handles,
    queueStore: createMemorySyncQueue(),
    assetImporter: async () => { throw new Error('constructor importer must be replaceable'); },
    bundleExporter: async () => ({ marker: 'stale-constructor-snapshot' })
  });

  const rebuilt = await sync.rebuildIndex(async (path, value) => {
    imported.push([path, value.revision]);
    return { imported: true };
  });
  const bundle = await sync.exportBundle({
    marker: 'fresh-router-snapshot',
    providers: { openai: { apiKey: 'secret' } }
  });

  assert.equal(rebuilt.imported, 1);
  assert.deepEqual(imported, [['categories.json', 3]]);
  assert.equal(bundle.marker, 'fresh-router-snapshot');
  assert.doesNotMatch(JSON.stringify(bundle), /secret|providers/i);
});

test('export sanitization rejects credential, provider-header, cache, and handle key variants', async () => {
  const sync = createDirectorySync({
    handleStore: createFakeHandleStore(),
    queueStore: createMemorySyncQueue()
  });
  const bundle = await sync.exportBundle({
    schemaVersion: 1,
    safe: { quote: 'keep me' },
    api_key: 'secret-1',
    credentials: { token: 'secret-2' },
    providerConfigs: { customHeaders: { Authorization: 'secret-3' } },
    resultCache: [{ hidden: true }],
    selectedHandle: { name: 'private-folder' }
  });
  const serialized = JSON.stringify(bundle);

  assert.match(serialized, /keep me/);
  assert.doesNotMatch(
    serialized,
    /secret|credentials|providerConfigs|customHeaders|resultCache|selectedHandle|private-folder/i
  );
});

function createFakeIndexedDb(initialStores = {}) {
  const stores = new Map(
    Object.entries(initialStores).map(([name, records]) => [name, new Map(records)])
  );
  const openCalls = [];
  const database = {
    objectStoreNames: { contains: name => stores.has(name) },
    createObjectStore(name) {
      stores.set(name, new Map());
      return { createIndex() {} };
    },
    transaction(storeName) {
      const records = stores.get(storeName);
      if (!records) throw new Error(`Missing store ${storeName}`);
      const transaction = {
        pending: 0,
        objectStore() {
          const request = operation => {
            const output = {};
            transaction.pending += 1;
            setTimeout(() => {
              try {
                output.result = operation();
                output.onsuccess?.();
              } catch (error) {
                output.error = error;
                transaction.error = error;
                output.onerror?.();
                transaction.onerror?.();
                transaction.onabort?.();
              } finally {
                transaction.pending -= 1;
                if (!transaction.pending) setTimeout(() => transaction.oncomplete?.(), 0);
              }
            }, 0);
            return output;
          };
          return {
            get(key) { return request(() => records.get(key)); },
            getAll() { return request(() => [...records.values()]); },
            put(value) {
              return request(() => {
                const key = value.key || value.relativePath || value.documentId;
                records.set(key, value);
                return key;
              });
            },
            delete(key) { return request(() => records.delete(key)); }
          };
        }
      };
      return transaction;
    }
  };
  const indexedDb = {
    open(name, version) {
      openCalls.push({ name, version });
      const request = {};
      setTimeout(() => {
        request.result = database;
        request.onupgradeneeded?.();
        request.onsuccess?.();
      }, 0);
      return request;
    }
  };
  return { indexedDb, stores, openCalls };
}

test('IndexedDB handle and coalescing queue adapters survive service-worker recreation', async () => {
  const fake = createFakeIndexedDb();
  const firstHandles = createIndexedDbDirectoryHandleStore(fake.indexedDb);
  const firstQueue = createIndexedDbSyncQueue(fake.indexedDb);
  const handle = { name: 'persisted-folder' };
  await firstHandles.save(handle);
  await firstQueue.put({ relativePath: 'categories.json', type: 'json', content: '{}', revision: 1 });
  await firstQueue.put({ relativePath: 'categories.json', type: 'json', content: '{"latest":true}', revision: 2 });

  const restartedHandles = createIndexedDbDirectoryHandleStore(fake.indexedDb);
  const restartedQueue = createIndexedDbSyncQueue(fake.indexedDb);
  assert.equal((await restartedHandles.load()).name, 'persisted-folder');
  const pending = await restartedQueue.getAll();
  assert.equal(pending.length, 1);
  assert.equal(pending[0].revision, 2);
  assert.equal(USER_DATA_DATABASE_NAME, 'sci-logic-highlighter-user-data');
  assert.equal(USER_DATA_DATABASE_VERSION, 4);
  assert.equal(DIRECTORY_HANDLE_STORE_NAME, 'directoryHandles');
  assert.equal(SYNC_QUEUE_STORE_NAME, 'syncQueue');
  assert.ok(fake.openCalls.every(call => call.version === 4));
  ['documents', 'meta', 'directoryHandles', 'syncQueue', 'workspaces',
    'workspaceAssets', 'workspaceTurns', 'workspaceTombstones', 'figureImages']
    .forEach(name => assert.equal(fake.stores.has(name), true));
});

test('v1 document data survives the v4 upgrade in both adapter opening orders', async () => {
  const legacyRecord = {
    schemaVersion: 1,
    documentId: 'sha256:legacy',
    title: 'Legacy document',
    canonicalUrl: '',
    studyType: null,
    annotations: [],
    revision: 1,
    updatedAt: '2026-01-01T00:00:00.000Z',
    documentHash: 'legacy',
    documentHashes: ['legacy']
  };
  for (const first of ['documents', 'directory']) {
    const fake = createFakeIndexedDb({
      documents: [['sha256:legacy', legacyRecord]],
      meta: [['legacy-meta', { key: 'legacy-meta', value: 'preserve-me' }]]
    });
    const documents = createIndexedDbDocumentStore(fake.indexedDb);
    const handles = createIndexedDbDirectoryHandleStore(fake.indexedDb);
    const queue = createIndexedDbSyncQueue(fake.indexedDb);

    if (first === 'documents') {
      assert.equal((await documents.getDocument('sha256:legacy')).title, 'Legacy document');
      await handles.save({ name: 'chosen-folder' });
    } else {
      await handles.save({ name: 'chosen-folder' });
      assert.equal((await documents.getDocument('sha256:legacy')).title, 'Legacy document');
    }
    await queue.put({
      relativePath: 'categories.json', type: 'json', content: '{}', revision: 1
    });

    assert.equal(fake.stores.get('documents').get('sha256:legacy').title, 'Legacy document');
    assert.equal(fake.stores.get('meta').get('legacy-meta').value, 'preserve-me');
    assert.ok(fake.openCalls.every(call => call.version === 4));
    ['documents', 'meta', 'directoryHandles', 'syncQueue', 'workspaces',
      'workspaceAssets', 'workspaceTurns', 'workspaceTombstones', 'figureImages']
      .forEach(name => assert.equal(fake.stores.has(name), true));
  }
});

test('queues nested workspace assets before manifest and central index while permission is pending', async () => {
  const handles = createFakeHandleStore('prompt');
  const queue = createMemorySyncQueue();
  const sync = createDirectorySync({ handleStore: handles, queueStore: queue });
  const workspace = workspaceFixture();

  await sync.enqueueWorkspaceAsset(workspace, 'figures/figure-1/panel-questions/q-1.json', {
    question: 'What changed?', answer: 'Signal increased.'
  }, { revision: 1 });
  assert.deepEqual((await queue.getAll()).map(item => item.relativePath), [
    `workspaces/${workspace.directoryName}/figures/figure-1/panel-questions/q-1.json`,
    `workspaces/${workspace.directoryName}/manifest.json`,
    'workspace-index.json'
  ]);
  assert.equal((await sync.flush()).permission, 'prompt');
  assert.equal((await queue.getAll()).length, 3);

  handles.setPermission('granted');
  const flushed = await sync.flush();
  assert.equal(flushed.written, 3);
  const assetPath = `Brevess/workspaces/${workspace.directoryName}/figures/figure-1/panel-questions/q-1.json`;
  const manifestPath = `Brevess/workspaces/${workspace.directoryName}/manifest.json`;
  assert.ok(handles.writes.indexOf(assetPath) < handles.writes.indexOf(manifestPath));
  assert.ok(handles.writes.indexOf(manifestPath) < handles.writes.indexOf('Brevess/workspace-index.json'));
  const loaded = await sync.readWorkspaceAsset(workspace, 'figures/figure-1/panel-questions/q-1.json');
  assert.equal(loaded.found, true);
  assert.equal(loaded.value.data.answer, 'Signal increased.');
});

test('merges a newer on-disk workspace index with a stale queued index without losing either workspace', async () => {
  const handles = createFakeHandleStore();
  const queue = createMemorySyncQueue();
  const sync = createDirectorySync({ handleStore: handles, queueStore: queue });
  const first = workspaceFixture();
  const second = workspaceFixture({
    workspaceId: `workspace:${'b'.repeat(64)}`,
    canonicalUrl: 'https://example.org/second',
    aliases: [{ type: 'doi', value: '10.1000/second' }],
    title: 'Second paper',
    directoryName: `Second paper--${'b'.repeat(16)}`,
    revision: '2'.repeat(64),
    contentHash: '2'.repeat(64)
  });

  await sync.enqueueWorkspaceAsset(first, 'chat/index.json', { turns: [] }, {
    revision: 1, workspaceGeneration: 1
  });
  await sync.flush();
  await sync.enqueueWorkspaceAsset(first, 'chat/turns/turn-2.json', {
    turnId: 'turn-2', question: 'Queued after the first flush'
  }, { revision: 2, workspaceGeneration: 1 });

  const secondManifest = createWorkspaceManifest(second);
  handles.writeText(
    `Brevess/workspaces/${second.directoryName}/manifest.json`,
    `${JSON.stringify(secondManifest)}\n`
  );
  const diskIndex = createWorkspaceIndex([
    createWorkspaceManifest(first),
    secondManifest
  ], { revision: 50, updatedAt: '2026-07-28T12:00:00.000Z' });
  handles.writeText(
    'Brevess/workspace-index.json',
    `${JSON.stringify(diskIndex)}\n`
  );

  const flushed = await sync.flush();
  assert.equal(flushed.failed, 0);
  assert.equal(flushed.pendingCount, 0);
  const merged = validateWorkspaceIndex(JSON.parse(
    handles.readText('Brevess/workspace-index.json')
  ));
  assert.equal(merged.revision, 51);
  assert.deepEqual(merged.workspaces.map(item => item.workspaceId), [
    first.workspaceId,
    second.workspaceId
  ]);
});

test('rebuilds a workspace index from manifests, quarantines malformed data, and matches exact identity only', async () => {
  const handles = createFakeHandleStore();
  const first = workspaceFixture();
  const second = workspaceFixture({
    workspaceId: `workspace:${'b'.repeat(64)}`,
    canonicalUrl: 'https://example.org/other',
    aliases: [{ type: 'doi', value: '10.1000/other' }],
    title: 'Same visible title',
    directoryName: `Same visible title--${'b'.repeat(16)}`,
    contentHash: '2'.repeat(64), revision: '2'.repeat(64)
  });
  handles.writeText(`Brevess/workspaces/${first.directoryName}/manifest.json`,
    `${JSON.stringify(createWorkspaceManifest(first))}\n`);
  handles.writeText(`Brevess/workspaces/${second.directoryName}/manifest.json`,
    `${JSON.stringify(createWorkspaceManifest(second))}\n`);
  handles.writeText('Brevess/workspaces/Broken--cccccccccccccccc/manifest.json', '{bad json');
  const sync = createDirectorySync({ handleStore: handles, queueStore: createMemorySyncQueue() });

  const rebuilt = await sync.rebuildWorkspaceIndex();
  assert.equal(rebuilt.workspaceCount, 2);
  assert.equal(rebuilt.quarantined, 1);
  assert.ok(handles.has('Brevess/conflicts/quarantine/Broken--cccccccccccccccc.manifest.invalid.json'));
  const index = validateWorkspaceIndex(JSON.parse(handles.readText('Brevess/workspace-index.json')));
  assert.equal(index.workspaces.length, 2);

  const exactUrl = await sync.listWorkspaceManifests({
    canonicalUrl: 'https://example.org/paper?tracking=1', contentHash: '1'.repeat(64)
  });
  assert.equal(exactUrl.matches[0].match, 'exact');
  const exactDoi = await sync.listWorkspaceManifests({
    doi: '10.1000/other', contentHash: '2'.repeat(64)
  });
  assert.equal(exactDoi.matches[0].manifest.workspaceId, second.workspaceId);
  const changed = await sync.listWorkspaceManifests({
    canonicalUrl: first.canonicalUrl, contentHash: '9'.repeat(64)
  });
  assert.equal(changed.matches[0].match, 'content-changed');
  const titleOnly = await sync.listWorkspaceManifests({ title: 'Same visible title' });
  assert.deepEqual(titleOnly.matches, []);
});

test('workspace deletion removes its active, backup, and conflict trees without touching another workspace', async () => {
  const handles = createFakeHandleStore();
  const queue = createMemorySyncQueue();
  const sync = createDirectorySync({ handleStore: handles, queueStore: queue });
  const first = workspaceFixture();
  const second = workspaceFixture({
    workspaceId: `workspace:${'b'.repeat(64)}`,
    canonicalUrl: 'https://example.org/other',
    directoryName: `Other--${'b'.repeat(16)}`,
    contentHash: '2'.repeat(64), revision: '2'.repeat(64)
  });
  await sync.enqueueWorkspaceAsset(first, 'chat/turns/turn-1.json', { answer: 'first' }, { revision: 1 });
  await sync.enqueueWorkspaceAsset(second, 'chat/turns/turn-1.json', { answer: 'other' }, { revision: 1 });
  await sync.flush();
  await sync.enqueueWorkspaceAsset(first, 'chat/turns/turn-1.json', { answer: 'divergent' }, { revision: 1 });
  const conflict = await sync.flush();
  assert.ok(conflict.conflicts >= 1);
  assert.equal(JSON.parse(handles.readText(
    `Brevess/workspaces/${first.directoryName}/chat/turns/turn-1.json`
  )).data.answer, 'first');

  await sync.enqueueWorkspaceAsset(first, 'ui/state.json', { view: 'chat' }, { revision: 2 });
  await sync.enqueueWorkspaceAsset(second, 'ui/state.json', { view: 'figure' }, { revision: 2 });
  const firstBackup =
    `Brevess/backups/workspaces/${first.directoryName}/chat/index.previous.json`;
  const secondBackup =
    `Brevess/backups/workspaces/${second.directoryName}/chat/index.previous.json`;
  const firstConflict =
    `Brevess/conflicts/workspaces/${first.directoryName}/chat/index.r2.extension.json`;
  const secondConflict =
    `Brevess/conflicts/workspaces/${second.directoryName}/chat/index.r2.extension.json`;
  handles.writeText(firstBackup, JSON.stringify({ answer: 'first-backup' }));
  handles.writeText(secondBackup, JSON.stringify({ answer: 'second-backup' }));
  handles.writeText(firstConflict, JSON.stringify({ answer: 'first-conflict' }));
  handles.writeText(secondConflict, JSON.stringify({ answer: 'second-conflict' }));
  const cancelled = await sync.cancelWorkspaceQueue(first);
  assert.ok(cancelled.cancelled >= 1);
  assert.ok((await queue.getAll()).some(item => item.relativePath.includes(second.directoryName)));
  const removed = await sync.removeWorkspaceTree(first);
  assert.equal(removed.removed, true);
  assert.equal(handles.has(`Brevess/workspaces/${first.directoryName}/chat/turns/turn-1.json`), false);
  assert.equal(handles.has(`Brevess/workspaces/${second.directoryName}/chat/turns/turn-1.json`), true);
  assert.equal(handles.has(firstBackup), false);
  assert.equal(handles.has(firstConflict), false);
  assert.equal(handles.has(secondBackup), true);
  assert.equal(handles.has(secondConflict), true);
  assert.equal(removed.removedConflicts, 1);
  assert.equal((await sync.status()).conflictCount, 0);
});

function portableEnvelope(revision, overrides = {}) {
  return {
    schemaVersion: 1,
    kind: 'brevess-encrypted-portable-config',
    backupId: 'backup-cas-test-0001',
    revision,
    updatedAt: `2026-08-03T00:00:${String(revision).padStart(2, '0')}.000Z`,
    encryption: {
      algorithm: 'AES-GCM',
      keyLength: 256,
      kdf: 'PBKDF2-SHA-256',
      iterations: PORTABLE_CONFIG_KDF_ITERATIONS,
      salt: toBase64(new Uint8Array(16).fill(7)),
      iv: toBase64(new Uint8Array(12).fill(revision % 255))
    },
    ciphertext: toBase64(new Uint8Array([revision + 1, 2, 3, 4])),
    ...overrides
  };
}

test('portable CAS requires granted permission and never queues or writes when unavailable', async () => {
  for (const permission of ['prompt', 'denied']) {
    const handles = createFakeHandleStore(permission);
    const queue = createMemorySyncQueue();
    const sync = createDirectorySync({ handleStore: handles, queueStore: queue });

    await assert.rejects(
      () => sync.compareAndSwapJson(PORTABLE_CONFIG_PATH, portableEnvelope(1), {
        mode: 'create'
      }),
      error => error.code === 'DIRECTORY_PERMISSION_REQUIRED' &&
        error.permission === permission
    );
    assert.equal(handles.writes.length, 0);
    assert.deepEqual(await queue.getAll(), []);
  }
});

test('portable CAS creates only a genuinely missing encrypted file without queue/index writes', async () => {
  const handles = createFakeHandleStore();
  const queue = createMemorySyncQueue();
  const sync = createDirectorySync({ handleStore: handles, queueStore: queue });
  const envelope = portableEnvelope(1);

  const result = await sync.compareAndSwapJson(PORTABLE_CONFIG_PATH, envelope, {
    mode: 'create'
  });

  assert.deepEqual(result, {
    committed: true,
    permission: 'granted',
    mode: 'create',
    revision: 1,
    previousRevision: null
  });
  assert.deepEqual(
    JSON.parse(handles.readText(`Brevess/${PORTABLE_CONFIG_PATH}`)),
    envelope
  );
  assert.deepEqual(await queue.getAll(), []);
  assert.equal(handles.has('Brevess/index.json'), false);
});

test('portable CAS rejects unauthenticated metadata that could smuggle plaintext credentials', async () => {
  const secret = 'sk-portable-metadata-secret-123';
  const handles = createFakeHandleStore();
  const queue = createMemorySyncQueue();
  const sync = createDirectorySync({ handleStore: handles, queueStore: queue });

  await assert.rejects(
    () => sync.compareAndSwapJson(PORTABLE_CONFIG_PATH, portableEnvelope(1, {
      sourceId: `apiKey=${secret}`
    }), { mode: 'create' }),
    error => error.code === 'PORTABLE_CONFIG_ENVELOPE_UNSAFE'
  );

  assert.equal(handles.writes.length, 0);
  assert.deepEqual(await queue.getAll(), []);
  assert.doesNotMatch(JSON.stringify(await sync.status()), new RegExp(secret));
});

test('portable settings primary, backup, conflicts, queue metadata, and index stay ciphertext-only', async () => {
  const secret = 'sk-portable-folder-secret-123';
  const headerSecret = 'portable-authorization-secret';
  const abbreviationSecret = 'tumor necrosis factor';
  const salt = new Uint8Array(16).fill(13);
  const keyBytes = await derivePortableConfigKey('portable-test-password', {
    salt,
    iterations: PORTABLE_CONFIG_KDF_ITERATIONS,
    cryptoRef: webcrypto
  });
  const payload = {
    kind: 'brevess-portable-user-config',
    schemaVersion: 1,
    settings: {
      profiles: {
        private: {
          providerId: 'openai-compatible',
          config: {
            apiKey: secret,
            model: 'private-model',
            customHeaders: { Authorization: `Bearer ${headerSecret}` }
          }
        }
      }
    },
    globalAbbreviations: {
      schemaVersion: 1,
      entries: [{ abbreviation: 'TNF', fullName: abbreviationSecret }]
    }
  };
  const encryptRevision = revision => encryptPortableConfig(payload, {
    keyBytes,
    salt,
    backupId: 'backup-ciphertext-regression',
    revision,
    now: `2026-08-03T00:01:${String(revision).padStart(2, '0')}.000Z`,
    cryptoRef: webcrypto
  });
  const handles = createFakeHandleStore();
  const queue = createMemorySyncQueue();
  const sync = createDirectorySync({ handleStore: handles, queueStore: queue });
  const first = await encryptRevision(1);
  const second = await encryptRevision(2);

  await sync.compareAndSwapJson(PORTABLE_CONFIG_PATH, first, { mode: 'create' });
  await sync.compareAndSwapJson(PORTABLE_CONFIG_PATH, second, {
    mode: 'update', expected: first
  });
  await assert.rejects(
    () => sync.compareAndSwapJson(PORTABLE_CONFIG_PATH, second, {
      mode: 'update', expected: first
    }),
    error => error.code === 'DIRECTORY_CAS_CONFLICT'
  );

  const portableFiles = handles.fileEntries().filter(([path]) =>
    path.includes('portable-config')
  );
  assert.deepEqual(portableFiles.map(([path]) => path).sort(), [
    'Brevess/backups/settings/portable-config.enc.previous.json',
    `Brevess/${PORTABLE_CONFIG_PATH}`
  ]);
  for (const [, content] of portableFiles) {
    assert.doesNotMatch(content, new RegExp(secret));
    assert.doesNotMatch(content, new RegExp(headerSecret));
    assert.doesNotMatch(content, new RegExp(abbreviationSecret));
    assert.doesNotMatch(content, /"apiKey"|"customHeaders"|Authorization/u);
    assert.equal(JSON.parse(content).kind, 'brevess-encrypted-portable-config');
  }
  assert.deepEqual(await queue.getAll(), []);
  assert.equal(handles.has('Brevess/index.json'), false);
  assert.equal(handles.fileEntries().some(([path]) => path.includes('/conflicts/')), false);
  assert.doesNotMatch(
    JSON.stringify(await sync.status()),
    new RegExp(`${secret}|${headerSecret}|${abbreviationSecret}`)
  );
});

test('normal export removes the complete credential/provider family without over-removing scientific fields', async () => {
  const sync = createDirectorySync({
    handleStore: createFakeHandleStore(),
    queueStore: createMemorySyncQueue()
  });
  const bundle = await sync.exportBundle({
    schemaVersion: 1,
    nested: {
      apiKey: 'secret-api-key',
      customHeaders: { Authorization: 'secret-authorization' },
      token: 'secret-generic-token',
      providerToken: 'secret-provider-token',
      providerId: 'secret-provider-id',
      provider: 'secret-provider',
      password: 'secret-password',
      bearer: 'secret-bearer',
      authToken: 'secret-auth-token',
      accessToken: 'secret-access-token',
      refreshToken: 'secret-refresh-token',
      credential: 'secret-credential',
      secret: 'secret-secret',
      apiToken: 'secret-api-token',
      githubToken: 'secret-github-token',
      privateToken: 'secret-private-token',
      personalAccessToken: 'secret-personal-access-token',
      webhookSecret: 'secret-webhook-secret',
      privateSecret: 'secret-private-secret',
      clientSecret: 'secret-client-secret',
      privateKey: 'secret-private-key',
      activeProvider: 'secret-active-provider',
      authorizationHeader: 'secret-authorization-header',
      authHeader: 'secret-auth-header',
      bearerToken: 'secret-bearer-token',
      databasePassword: 'secret-database-password',
      accessTokens: 'secret-access-tokens',
      experimentalProtocol: 'retain protocol',
      secretoryPathway: 'retain secretory biology',
      secretome: 'retain secretome biology',
      tokenizationMethod: 'retain scientific tokenization',
      tokenUsage: { input: 12, output: 4 },
      tokenCount: 16,
      inputTokenCount: 12,
      inputTokens: 12,
      outputTokens: 4,
      cacheHitTokens: 8,
      totalTokens: 16,
      maxOutputTokens: 4096,
      headerTitle: 'retain section header',
      proteinAccess: 'retain assay access'
    }
  });

  assert.deepEqual(bundle.nested, {
    experimentalProtocol: 'retain protocol',
    secretoryPathway: 'retain secretory biology',
    secretome: 'retain secretome biology',
    tokenizationMethod: 'retain scientific tokenization',
    tokenUsage: { input: 12, output: 4 },
    tokenCount: 16,
    inputTokenCount: 12,
    inputTokens: 12,
    outputTokens: 4,
    cacheHitTokens: 8,
    totalTokens: 16,
    maxOutputTokens: 4096,
    headerTitle: 'retain section header',
    proteinAccess: 'retain assay access'
  });
});

test('portable previous backup canonicalizes validated JSON before writing it', async () => {
  const smuggled = 'apiKey=sk-duplicate-ciphertext-smuggle';
  const salt = new Uint8Array(16).fill(19);
  const keyBytes = await derivePortableConfigKey('portable-canonical-password', {
    salt,
    iterations: PORTABLE_CONFIG_KDF_ITERATIONS,
    cryptoRef: webcrypto
  });
  const payload = {
    kind: 'brevess-portable-user-config',
    schemaVersion: 1,
    settings: { profiles: { safe: { config: { apiKey: 'encrypted-only' } } } },
    globalAbbreviations: { schemaVersion: 1, entries: [] }
  };
  const encryptRevision = revision => encryptPortableConfig(payload, {
    keyBytes,
    salt,
    backupId: 'backup-canonical-regression',
    revision,
    now: `2026-08-03T00:02:${String(revision).padStart(2, '0')}.000Z`,
    cryptoRef: webcrypto
  });
  const first = await encryptRevision(1);
  const second = await encryptRevision(2);
  const canonicalFirst = JSON.stringify(first);
  const rawFirst = `  ${canonicalFirst.replace(
    `"ciphertext":"${first.ciphertext}"`,
    `"ciphertext":"${smuggled}","ciphertext":"${first.ciphertext}"`
  )}  \n`;
  const handles = createFakeHandleStore();
  const queue = createMemorySyncQueue();
  const sync = createDirectorySync({ handleStore: handles, queueStore: queue });
  handles.writeText(`Brevess/${PORTABLE_CONFIG_PATH}`, rawFirst);

  await sync.compareAndSwapJson(PORTABLE_CONFIG_PATH, second, {
    mode: 'update', expected: first
  });

  const previousPath = 'Brevess/backups/settings/portable-config.enc.previous.json';
  const previousText = handles.readText(previousPath);
  const previous = JSON.parse(previousText);
  assert.doesNotMatch(previousText, new RegExp(smuggled));
  assert.equal(previousText, `${JSON.stringify(previous, null, 2)}\n`);
  assert.deepEqual(Object.keys(previous).sort(), [
    'backupId', 'ciphertext', 'encryption', 'kind', 'revision',
    'schemaVersion', 'updatedAt'
  ]);
  assert.deepEqual(
    (await decryptPortableConfig(previous, { keyBytes, cryptoRef: webcrypto })).payload,
    payload
  );
});

test('portable CAS update mismatch performs zero writes and preserves the primary', async () => {
  const handles = createFakeHandleStore();
  const queue = createMemorySyncQueue();
  const sync = createDirectorySync({ handleStore: handles, queueStore: queue });
  const first = portableEnvelope(1);
  await sync.compareAndSwapJson(PORTABLE_CONFIG_PATH, first, { mode: 'create' });
  const writesBefore = handles.writes.length;

  await assert.rejects(
    () => sync.compareAndSwapJson(PORTABLE_CONFIG_PATH, portableEnvelope(3), {
      mode: 'update',
      expected: portableEnvelope(2)
    }),
    error => error.code === 'DIRECTORY_CAS_CONFLICT'
  );
  assert.equal(handles.writes.length, writesBefore);
  assert.deepEqual(JSON.parse(handles.readText(`Brevess/${PORTABLE_CONFIG_PATH}`)), first);
  assert.deepEqual(await queue.getAll(), []);
});

test('failed portable CAS leaves no replayable item for a later ordinary flush', async () => {
  const handles = createFakeHandleStore();
  const queue = createMemorySyncQueue();
  const sync = createDirectorySync({ handleStore: handles, queueStore: queue });
  handles.failNextWrites();

  await assert.rejects(
    () => sync.compareAndSwapJson(PORTABLE_CONFIG_PATH, portableEnvelope(1), {
      mode: 'create'
    })
  );
  assert.deepEqual(await queue.getAll(), []);
  await sync.flush();
  assert.equal(handles.has(`Brevess/${PORTABLE_CONFIG_PATH}`), false);
});

test('concurrent portable CAS updates with one expected revision commit exactly once', async () => {
  const handles = createFakeHandleStore();
  const queue = createMemorySyncQueue();
  const sync = createDirectorySync({ handleStore: handles, queueStore: queue });
  const first = portableEnvelope(1);
  await sync.compareAndSwapJson(PORTABLE_CONFIG_PATH, first, { mode: 'create' });
  const secondA = portableEnvelope(2, { ciphertext: toBase64(new Uint8Array([8, 8, 8])) });
  const secondB = portableEnvelope(2, { ciphertext: toBase64(new Uint8Array([9, 9, 9])) });

  const results = await Promise.allSettled([
    sync.compareAndSwapJson(PORTABLE_CONFIG_PATH, secondA, {
      mode: 'update', expected: first
    }),
    sync.compareAndSwapJson(PORTABLE_CONFIG_PATH, secondB, {
      mode: 'update', expected: first
    })
  ]);

  assert.equal(results.filter(result => result.status === 'fulfilled').length, 1);
  assert.equal(results.filter(result =>
    result.status === 'rejected' && result.reason?.code === 'DIRECTORY_CAS_CONFLICT'
  ).length, 1);
  assert.equal(JSON.parse(handles.readText(`Brevess/${PORTABLE_CONFIG_PATH}`)).revision, 2);
  assert.deepEqual(await queue.getAll(), []);
});

test('ordinary JSON and text queues reject the reserved portable config path', async () => {
  const queue = createMemorySyncQueue();
  const sync = createDirectorySync({
    handleStore: createFakeHandleStore(),
    queueStore: queue
  });

  await assert.rejects(
    () => sync.enqueueJson(PORTABLE_CONFIG_PATH, portableEnvelope(1)),
    error => error.code === 'PORTABLE_CONFIG_REQUIRES_CAS'
  );
  await assert.rejects(
    () => sync.enqueueText(PORTABLE_CONFIG_PATH, 'legacy portable config'),
    error => error.code === 'PORTABLE_CONFIG_REQUIRES_CAS'
  );
  assert.deepEqual(await queue.getAll(), []);
});

test('flush discards a legacy portable queue item and continues ordinary assets', async () => {
  const handles = createFakeHandleStore();
  const queue = createMemorySyncQueue();
  const sync = createDirectorySync({ handleStore: handles, queueStore: queue });
  const legacy = portableEnvelope(1);
  await queue.put({
    relativePath: PORTABLE_CONFIG_PATH,
    type: 'json',
    content: `${JSON.stringify(legacy, null, 2)}\n`,
    revision: legacy.revision,
    sourceId: 'legacy-portable-queue',
    contentHash: 'legacy-portable-queue'
  });
  await sync.enqueueJson('categories.json', json(1, { value: 'ordinary' }));

  const result = await sync.flush();

  assert.equal(result.failed, 0);
  assert.equal(result.written, 1);
  assert.equal(result.pendingCount, 0);
  assert.equal(handles.has(`Brevess/${PORTABLE_CONFIG_PATH}`), false);
  assert.equal(JSON.parse(handles.readText('Brevess/categories.json')).value, 'ordinary');
  assert.deepEqual(await queue.getAll(), []);
});

test('portable CAS clears a legacy queue item so a later flush cannot replay it', async () => {
  const handles = createFakeHandleStore();
  const queue = createMemorySyncQueue();
  const sync = createDirectorySync({ handleStore: handles, queueStore: queue });
  const legacy = portableEnvelope(1, {
    backupId: 'legacy-portable-queue',
    ciphertext: toBase64(new Uint8Array([9, 9, 9]))
  });
  await queue.put({
    relativePath: PORTABLE_CONFIG_PATH,
    type: 'json',
    content: `${JSON.stringify(legacy, null, 2)}\n`,
    revision: legacy.revision,
    sourceId: 'legacy-portable-queue',
    contentHash: 'legacy-portable-queue'
  });
  const committed = portableEnvelope(1);

  await sync.compareAndSwapJson(PORTABLE_CONFIG_PATH, committed, { mode: 'create' });
  assert.deepEqual(await queue.getAll(), []);
  await sync.flush();

  assert.deepEqual(
    JSON.parse(handles.readText(`Brevess/${PORTABLE_CONFIG_PATH}`)),
    committed
  );
  assert.deepEqual(await queue.getAll(), []);
});

test('PDF index mirror is queued before filesystem access and resumes from the latest durable asset', async () => {
  const workspace = workspaceFixture({ workspaceGeneration: 1 });
  const path = 'article/structure.json';
  const queueStore = createMemorySyncQueue();
  const asset = { relativePath:path, workspaceGeneration:1, revision:2, contentHash:'22222222',
    content:{title:'Complete index'}, updatedAt:'2026-11-30T00:00:00.000Z' };
  const workspaceAssetStore = { getWorkspace:async () => workspace, getAsset:async () => asset };
  const directory = createFakeHandleStore();
  let directoryReads = 0;
  const offline = createDirectorySync({ queueStore, workspaceAssetStore,
    handleStore: { async load() { directoryReads++; throw Error('Folder inaccessible'); } } });
  await offline.deferWorkspaceAsset(workspace, path);
  await offline.deferWorkspaceAsset(workspace, path);
  assert.equal(directoryReads, 0);
  assert.equal((await queueStore.getAll()).length, 1);
  const restarted = createDirectorySync({ queueStore, workspaceAssetStore, handleStore:directory });
  const flushed = await restarted.flush();
  assert.equal(flushed.failed, 0);
  assert.equal(flushed.pendingCount, 0);
  const disk = await restarted.readWorkspaceAsset(workspace, path);
  assert.equal(disk.value.contentHash, asset.contentHash);
  assert.deepEqual(disk.value.data, asset.content);
  assert.deepEqual(directory.writes.filter(name => name.includes('.pending-mirror')), []);
  await restarted.deferWorkspaceAsset(workspace, path);
  workspace.workspaceGeneration = 2;
  asset.content = {title:'Different generation'};
  assert.equal((await restarted.flush()).pendingCount, 0);
  assert.equal((await restarted.readWorkspaceAsset({...workspace, workspaceGeneration:1},path)).value.data.title,'Complete index');
});

test('an outline folder mirror waits through pending writes and resumes with confirmed rows', async () => {
  const workspace = workspaceFixture({workspaceGeneration:1});
  const queueStore = createMemorySyncQueue(), handleStore = createFakeHandleStore();
  const path = 'ui/state.json';
  const item = {relativePath:path,workspaceGeneration:1,revision:2,contentHash:'22222222',
    content:{rows:['pending']},updatedAt:'2026-12-13T00:00:00.000Z'};
  const data = [item,{content:{kind:'figure_retry_candidate',target:{relativePath:path}}}];
  const workspaceAssetStore = {getWorkspace:async () => workspace, getAsset:async () => assert.fail('raw read'),
    readPublicAssetCandidates:async () => structuredClone(data)};
  const sync = createDirectorySync({queueStore,handleStore,workspaceAssetStore});
  await sync.deferWorkspaceAsset(workspace,path);
  assert.equal((await sync.flush()).pendingCount,1);
  assert.equal((await sync.readWorkspaceAsset(workspace,path)).found,false);
  data.pop();
  item.content = {rows:['confirmed']};
  assert.equal((await sync.flush()).pendingCount,0);
  assert.deepEqual((await sync.readWorkspaceAsset(workspace,path)).value.data,item.content);
});

test('chat mirror acknowledges offline, flushes the latest turn after restart and skips deleted turns',async()=>{
  const workspace=workspaceFixture({workspaceGeneration:1});
  const queueStore=createMemorySyncQueue(), handleStore=createFakeHandleStore();
  const turnId='turn-17', path='chat/turns/turn-17.json';
  let turn={turnId,workspaceGeneration:1,revision:1,status:'generating',updatedAt:'2026-12-01T00:00:00.000Z'};
  const workspaceAssetStore={getWorkspace:async()=>workspace,getTurn:async(id,t)=>t===turnId?turn:null};
  let reads=0;
  const offline=createDirectorySync({queueStore,workspaceAssetStore,handleStore:{load(){reads++;throw Error('offline')}}});
  await offline.deferWorkspaceAsset(workspace,path,{turnId});
  turn={...turn,revision:2,status:'completed',summary:'模型已返回。'};
  await offline.deferWorkspaceAsset(workspace,path,{turnId});
  assert.equal(reads,0);
  assert.equal((await queueStore.getAll()).length,1);
  const online=createDirectorySync({queueStore,workspaceAssetStore,handleStore});
  assert.equal((await online.flush()).failed,0);
  assert.deepEqual((await online.readWorkspaceAsset(workspace,path)).value.data,turn);
  await online.deferWorkspaceAsset(workspace,'chat/turns/deleted.json',{turnId:'deleted'});
  assert.equal((await online.flush()).pendingCount,0);
  assert.equal(handleStore.writes.some(name=>name.includes('deleted.json')),false);
});
