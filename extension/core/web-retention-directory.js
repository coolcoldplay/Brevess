(function(root, factory) {
  const remove = factory();
  if (typeof module === 'object' && module.exports) module.exports = remove;
  root.BrevessWebRetention = Object.assign(root.BrevessWebRetention || {}, { removeFiles: remove });
})(globalThis, function() {
  'use strict';
  function fail(code = 'WORKSPACE_DELETION_CONFLICT') { throw Object.assign(Error(code), { code }); }
  // Remove only verified extension envelopes. Never recursively unlink a
  // publication directory: a user can put an unrelated PDF or export in it.
  async function removeFiles(env, owner, {assets, turns, documentId, record:localRecord, automatic, assertCurrent}) {
    const {api, queue, location, permission, root, readText, writeText, loadWorkspaceIndexForRead,
      writeLocalPaperShelf, backupRelativePath, stableStringify, cancelWorkspaceQueue} = env;
    const external = new Set();
    if (documentId) {
      external.add('annotations/' + encodeURIComponent(documentId) + '.json');
      const identity = {documentId, canonicalUrl:owner.canonicalUrl};
      external.add(api.articleArchiveRelativePath(identity));
      external.add(api.articleArchiveRelativePath(identity, {legacyCanonicalPath:true}));
    }
    const prefix = location ? location.rootPath + '/' : '';
    const pending = await queue.getAll();
    const meta = await queue.getMeta();
    const affected = path => path && (external.has(path) || prefix && path.startsWith(prefix));
    if (meta.conflicts?.some(item => affected(item.path))) fail('DIRECTORY_SYNC_UNRESOLVED');
    if (!['unconfigured','granted'].includes(permission)) fail('DIRECTORY_PERMISSION_REQUIRED');
    if (permission === 'granted' && pending.some(item => affected(item.relativePath) ||
        location && item.relativePath === 'workspace-index.json')) fail('DIRECTORY_SYNC_UNRESOLVED');
    const files = new Map(), parents = new Set();
    const local = new Map(assets.map(asset => [asset.relativePath, asset]));
    const chat = new Map(turns.map(turn => [turn.turnId, turn]));
    const same = (left, right) => stableStringify(left) === stableStringify(right);
    function validate(value, path, previous) {
      if (external.has(path)) {
        const record = value?.documentRecord || value;
        if ((value.documentId || record.documentId) !== documentId ||
            api.normalizeWorkspaceCanonicalUrl(value.canonicalUrl || record.canonicalUrl) !== owner.canonicalUrl) {
          // A legacy URL-only archive may belong to a different query record.
          if (path.startsWith('articles/')) return false;
          fail();
        }
        if (!localRecord || automatic && (path.startsWith('articles/') || record.annotations?.length || record.studyType)) fail();
        if (!previous) {
          if (path.startsWith('annotations/') && !same(record,localRecord)) fail();
          if (path.startsWith('articles/') && !same(value,local.get('legacy/archive.json')?.content)) fail();
        } else if (record.revision > localRecord.revision) fail();
        return true;
      }
      if (!location || value?.workspaceId !== owner.workspaceId ||
          value.workspaceGeneration !== owner.workspaceGeneration) fail();
      if (path === location.manifestPath) {
        const manifest = api.validateWorkspaceManifest(value);
        if (manifest.directoryName !== owner.directoryName || manifest.canonicalUrl !== owner.canonicalUrl) fail();
        return true;
      }
      const relativePath = path.slice(prefix.length);
      if (value.kind !== 'sci-logic-highlighter-workspace-asset' || value.relativePath !== relativePath) fail();
      if (!previous) {
        const asset = local.get(relativePath);
        const turn = relativePath.startsWith('chat/turns/') && chat.get(value.data?.turnId);
        if (asset && !same(asset.content, value.data) || !asset && !turn ||
            turn && !same(turn, value.data)) fail('DIRECTORY_SYNC_UNRESOLVED');
      }
      if (automatic && globalThis.BrevessWebRetention.durableAction(relativePath, value.data)) fail();
      return true;
    }
    async function add(path) {
      for (const candidate of [path, backupRelativePath(path)]) {
        const raw = await readText(root, candidate);
        if (raw !== null && validate(JSON.parse(raw), path, candidate !== path)) files.set(candidate, raw);
      }
    }
    let index, portable, rawIndex, rawPortable;
    if (root) {
      if (location) {
        rawIndex = await readText(root, 'workspace-index.json');
        index = await loadWorkspaceIndexForRead(root);
        const entry = index.workspaces.find(item => item.workspaceId === owner.workspaceId);
        if (entry && entry.directoryName !== owner.directoryName) fail();
        const raw = await readText(root, location.manifestPath);
        const manifest = raw === null ? null : api.validateWorkspaceManifest(JSON.parse(raw));
        if (entry && !manifest) fail();
        if (manifest) validate(manifest, location.manifestPath, false);
        const paths = new Set([...local.keys(), ...(manifest?.assets || []).map(asset => asset.path)]);
        for (const path of paths) {
          if (/^(attachments|pdf)\//.test(path)) fail();
          await add(prefix + api.normalizeWorkspaceRelativePath(path));
        }
        await add(location.manifestPath);
      }
      for (const path of external) await add(path);
      rawPortable = await readText(root, 'index.json');
      if (rawPortable !== null) {
        portable = JSON.parse(rawPortable);
        if (!Array.isArray(portable.assets) || portable.schemaVersion !== 1) fail();
      }
    }
    for (const item of pending.filter(item => affected(item.relativePath))) {
      if (external.has(item.relativePath) && (!item.content ||
          !validate(JSON.parse(item.content), item.relativePath, false))) fail();
    }
    await assertCurrent();
    // A mirror or another browser may have committed between selection and now.
    if (root) {
      if (location && rawIndex !== await readText(root, 'workspace-index.json') ||
          rawPortable !== await readText(root, 'index.json')) fail();
      for (const [path,raw] of files) if (raw !== await readText(root, path)) fail();
    }
    if (location && pending.some(item => item.relativePath.startsWith(prefix) ||
        item.relativePath === 'workspace-index.json')) await cancelWorkspaceQueue(owner);
    for (const item of pending.filter(item => external.has(item.relativePath))) {
      if (!await queue.remove(item.relativePath,item.queueRevision)) fail('DIRECTORY_SYNC_UNRESOLVED');
    }
    if (!root) return {permission, removed:true};
    async function unlink(path, folder = false) {
      const parts = path.split('/'), leaf = parts.pop();
      let parent = root;
      try {
        for (const part of parts) parent = await parent.getDirectoryHandle(part, {create:false});
        await parent.removeEntry(leaf);
      } catch (error) {
        if (error.name !== 'NotFoundError' && !(folder && error.name === 'InvalidModificationError')) throw error;
      }
    }
    for (const path of files.keys()) {
      await unlink(path);
      if (prefix && (path.startsWith(prefix) || path.startsWith('backups/' + prefix))) {
        let parent = path;
        while (parent.includes(prefix)) {
          parent = parent.slice(0, parent.lastIndexOf('/'));
          parents.add(parent);
        }
      }
    }
    for (const path of [...parents].sort((a,b) => b.length-a.length)) await unlink(path,true);
    if (portable && portable.assets.some(item => files.has(item.path))) {
      if (rawPortable !== await readText(root, 'index.json')) fail('DIRECTORY_PARTIAL_CLEANUP');
      await writeText(root, 'index.json', JSON.stringify({...portable,revision: Number(portable.revision || 0)+1,
        assets:portable.assets.filter(item => !files.has(item.path))}, null, 2) + '\n');
    }
    if (index?.workspaces.some(item => item.workspaceId === owner.workspaceId)) {
      const next = api.validateWorkspaceIndex({...index, revision:index.revision+1, updatedAt:new Date().toISOString(),
        workspaces:index.workspaces.filter(item => item.workspaceId !== owner.workspaceId)});
      if (rawIndex !== await readText(root,'workspace-index.json')) fail('DIRECTORY_PARTIAL_CLEANUP');
      await writeText(root,'workspace-index.json', JSON.stringify(next,null,2) + '\n');
      await writeLocalPaperShelf(root);
    }
    return {permission, removed:true, count:files.size};
  }
  return removeFiles;
});
