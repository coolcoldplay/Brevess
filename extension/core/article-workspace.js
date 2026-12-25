(function attach(root, factory) {
  const api = factory(root.SciLLM || {});
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.SciLLM = Object.assign(root.SciLLM || {}, api);
})(typeof globalThis !== 'undefined' ? globalThis : this, function factory(shared) {
  const ARTICLE_WORKSPACE_SCHEMA_VERSION = 1;
  const WORKSPACE_MANIFEST_KIND = 'sci-logic-highlighter-workspace';
  const WORKSPACE_INDEX_KIND = 'sci-logic-highlighter-workspace-index';
  const WINDOWS_RESERVED_NAME = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\..*)?$/iu;
  let privacy = shared;
  if (typeof privacy.isCredentialKey !== 'function' && typeof require === 'function') {
    try { privacy = require('./privacy-sanitizer.js'); } catch (_) {}
  }
  if (typeof privacy.isCredentialKey !== 'function') {
    const error = new Error('PRIVACY_SANITIZER_UNAVAILABLE');
    error.code = 'PRIVACY_SANITIZER_UNAVAILABLE';
    throw error;
  }

  function fail(code, details = null) {
    const error = new Error(code);
    error.code = code;
    if (details && typeof details === 'object') Object.assign(error, details);
    throw error;
  }

  function isPlainObject(value) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
    const prototype = Object.getPrototypeOf(value);
    return prototype === Object.prototype || prototype === null;
  }

  function normalizeText(value, maximum = 2000) {
    return String(value ?? '').normalize('NFKC').replace(/\s+/gu, ' ').trim().slice(0, maximum);
  }

  function normalizeWorkspaceCanonicalUrl(value) {
    const raw = normalizeText(value, 4000);
    if (!raw) return '';
    try {
      const parsed = new URL(raw);
      if (!/^(?:https?|file):$/u.test(parsed.protocol)) fail('INVALID_WORKSPACE_URL');
      parsed.username = '';
      parsed.password = '';
      parsed.search = '';
      parsed.hash = '';
      if (parsed.protocol === 'file:') {
        // A local PDF has no HTTP canonical URL. Keep a normalized file URL as
        // its stable article identity so reopening the same PDF restores the
        // same workspace instead of falling back to the extension reader URL.
        parsed.pathname = parsed.pathname.replace(/\/{2,}/gu, '/');
        if (!parsed.pathname || parsed.pathname === '/') fail('INVALID_WORKSPACE_URL');
        return `file://${parsed.host || ''}${parsed.pathname}`;
      }
      parsed.hostname = parsed.hostname.toLocaleLowerCase('en-US');
      parsed.pathname = parsed.pathname.replace(/\/{2,}/gu, '/').replace(/\/+$/u, '') || '/';
      return `${parsed.origin}${parsed.pathname === '/' ? '' : parsed.pathname}`;
    } catch (error) {
      if (error?.code === 'INVALID_WORKSPACE_URL') throw error;
      fail('INVALID_WORKSPACE_URL');
    }
  }

  // An inventory can be dirty from attaching a binding or discovering panels.
  // Exempt only a structural seed reconstructed from IDs. Even a deliberately
  // cleared field has review metadata and must survive an interrupted delete.
  function hasWorkspaceDeletionDraft(draft, createDraft) {
    if (draft?.revision !== 0 || !draft.figures || typeof createDraft !== 'function') return true;
    try {
      const { binding, ...content } = draft;
      const inventory = Object.values(content.figures).map(figure => ({
        figureId: figure.figureId, figureLabel: figure.figureLabel, isSupplemental: figure.isSupplemental,
        panels: Object.keys(figure.panels).map(panelId => ({ panelId }))
      }));
      return JSON.stringify(content) !== JSON.stringify(createDraft(inventory));
    } catch (_) { return true; }
  }

  function workspaceDeletionMessage(error) {
    const code = String(error?.code || error?.message || error || '');
    switch (code) {
      case 'WEB_OPERATION_ACTIVE':
      case 'WORKSPACE_OPEN_TAB_TASK':
        return '这篇文章仍有任务在运行，请在打开它的标签页中等待任务完成或停止任务后重试。';
      case 'WORKSPACE_OPEN_TAB_DRAFT':
        return '这篇文章有未保存的编辑，请检查打开它的标签页和侧栏，保存草稿后重试。';
      case 'WORKSPACE_OPEN_TAB_SAVING':
        return '这篇文章正在保存或恢复，请等待操作完成后重试。';
      case 'WORKSPACE_OPEN_TAB_TIMEOUT':
        return '这篇文章的标签页响应超时，请切回该页，等待页面恢复后重试。';
      case 'WORKSPACE_OPEN_TAB_LOADING':
        return '这篇文章仍有页面正在加载，请等待页面就绪后重试。';
      case 'WORKSPACE_OPEN_TAB_STALE':
        return '这篇文章的标签页仍在使用旧版阅读器，请保存编辑后刷新该页再重试。';
      case 'WEB_PAGE_UNAVAILABLE':
      case 'WORKSPACE_OPEN_TAB_MISSING':
        return '未找到当前文章对应的阅读页面，请回到原标签页并重新打开侧栏后重试。';
      case 'WORKSPACE_OPEN_TAB_BUSY':
        return '其他标签页仍在使用这篇文章，请检查任务和未保存的编辑后重试。';
      case 'WORKSPACE_NOT_FOUND':
        return '未找到这篇文章的本地记录，请重新查看保存状态。';
      case 'WORKSPACE_GENERATION_CONFLICT':
      case 'WORKSPACE_DELETION_CONFLICT':
      case 'WORKSPACE_DOCUMENT_IDENTITY_CONFLICT':
      case 'WEB_CONTEXT_CHANGED':
        return '页面或本地记录已变化，请重新核对要删除的文章后重试。';
      case 'DIRECTORY_PARTIAL_CLEANUP':
        return '浏览器主记录已保留，本地目录可能只清理了一部分，请核对后重试。';
      case 'DIRECTORY_SYNC_UNRESOLVED':
        return '本地目录中有尚未同步或不同版本的资料。请先核对并完成同步，再重试删除。';
      case 'DIRECTORY_PERMISSION_REQUIRED':
        return '需要资料目录的读写权限，请重新授权后重试。';
      default:
        return code || '请重新查看本地记录后重试。';
    }
  }

  function normalizeDoi(value, canonicalUrl = '') {
    let doi = normalizeText(value, 500);
    if (!doi && canonicalUrl) {
      try {
        const parsed = new URL(canonicalUrl);
        if (/^(?:dx\.)?doi\.org$/iu.test(parsed.hostname)) {
          doi = decodeURIComponent(parsed.pathname.replace(/^\/+/, ''));
        }
      } catch (_) {}
    }
    return doi.replace(/^https?:\/\/(?:dx\.)?doi\.org\//iu, '')
      .replace(/^doi\s*:\s*/iu, '').split(/[?#]/u, 1)[0].trim()
      .toLocaleLowerCase('en-US').slice(0, 500);
  }

  function normalizeSiteId(value) {
    return normalizeText(value, 500).toLocaleLowerCase('en-US');
  }

  // A source label is provenance, never permission. Stored workspaces already
  // carry this site alias; restore projections may carry the same explicit label.
  // null means contradictory/malformed evidence, while '' is a legacy URL identity.
  function workspaceRestoreSourceIdentity(value) {
    const own = (object, key) => {
      try {
        const descriptor = Object.getOwnPropertyDescriptor(object || {}, key);
        return descriptor && Object.hasOwn(descriptor, 'value') ? descriptor.value : undefined;
      } catch (_) { return undefined; }
    };
    const raw = own(value, 'sourceIdentity');
    const aliases = own(value, 'aliases');
    const local = (Array.isArray(aliases) ? aliases : []).filter(alias =>
      own(alias, 'type') === 'site' && String(own(alias, 'value') || '').startsWith('library-html:'))
      .map(alias => own(alias, 'value'));
    const sources = [...new Set([...(raw === undefined || raw === null || raw === '' ? [] : [raw]), ...local])];
    if (!sources.length) return '';
    if (sources.length !== 1 || typeof sources[0] !== 'string' ||
        !/^library-html:sha256:[a-f0-9]{64}$/u.test(sources[0])) return null;
    return sources[0];
  }

  function assertWorkspaceSafeValue(value, depth = 0, seen = new Set(), path = []) {
    if (depth > 40) fail('WORKSPACE_VALUE_TOO_DEEP');
    if (value === null || value === undefined || typeof value !== 'object') return value;
    if (seen.has(value)) fail('WORKSPACE_VALUE_CYCLIC');
    seen.add(value);
    if (Array.isArray(value)) {
      value.forEach((item, index) =>
        assertWorkspaceSafeValue(item, depth + 1, seen, [...path, String(index)]));
    } else {
      for (const [key, item] of Object.entries(value)) {
        if (privacy.isCredentialKey(key)) {
          fail('WORKSPACE_CONTAINS_CREDENTIALS', {
            keyPath: [...path, key].join('.').slice(0, 500)
          });
        }
        assertWorkspaceSafeValue(item, depth + 1, seen, [...path, key]);
      }
    }
    seen.delete(value);
    return value;
  }

  function normalizeWorkspaceRelativePath(value) {
    const raw = String(value ?? '').normalize('NFKC').trim().replace(/\\/gu, '/');
    if (!raw || raw.length > 500 || raw.startsWith('/') || /^[a-z]:/iu.test(raw) ||
        /^[a-z][a-z0-9+.-]*:/iu.test(raw) || /[\u0000-\u001f\u007f]/u.test(raw)) {
      fail('INVALID_WORKSPACE_PATH');
    }
    const parts = raw.split('/');
    if (!parts.length || parts.some(part => !part || part === '.' || part === '..' ||
        part.length > 180 || WINDOWS_RESERVED_NAME.test(part) || /[:*?"<>|]/u.test(part))) {
      fail('INVALID_WORKSPACE_PATH');
    }
    return parts.join('/');
  }

  function workspaceHash(value) {
    const normalized = String(value || '').replace(/^workspace:/iu, '').toLocaleLowerCase('en-US');
    if (!/^[a-f0-9]{12,}$/u.test(normalized)) fail('INVALID_WORKSPACE_ID');
    return normalized;
  }

  function createWorkspaceDirectoryName(title, workspaceId) {
    const hash = workspaceHash(workspaceId);
    const rawTitle = normalizeText(title, 400);
    if (WINDOWS_RESERVED_NAME.test(rawTitle)) fail('INVALID_WORKSPACE_DIRECTORY');
    const safeTitle = rawTitle
      .replace(/[\u0000-\u001f\u007f<>:"/\\|?*]/gu, ' ')
      .replace(/[. ]+$/gu, '').replace(/\s+/gu, ' ').trim().slice(0, 92);
    if (!safeTitle || safeTitle === '.' || safeTitle === '..' || WINDOWS_RESERVED_NAME.test(safeTitle)) {
      fail('INVALID_WORKSPACE_DIRECTORY');
    }
    return `${safeTitle}--${hash.slice(0, 16)}`;
  }

  function bytesToHex(buffer) {
    return [...new Uint8Array(buffer)].map(value => value.toString(16).padStart(2, '0')).join('');
  }

  async function sha256Hex(value) {
    if (typeof shared.sha256Hex === 'function') {
      const result = String(await shared.sha256Hex(String(value))).replace(/^sha256:/iu, '').toLowerCase();
      if (/^[a-f0-9]{64}$/u.test(result)) return result;
      fail('INVALID_SHA256_DIGEST');
    }
    let subtle = globalThis.crypto?.subtle;
    if (!subtle && typeof require === 'function') subtle = require('node:crypto').webcrypto.subtle;
    if (!subtle) fail('SHA256_UNAVAILABLE');
    return bytesToHex(await subtle.digest('SHA-256', new TextEncoder().encode(String(value))));
  }

  async function createArticleWorkspaceIdentity(input = {}) {
    if (!isPlainObject(input)) fail('INVALID_WORKSPACE');
    const canonicalUrl = normalizeWorkspaceCanonicalUrl(input.canonicalUrl || input.url);
    const doi = normalizeDoi(input.doi, canonicalUrl);
    const siteId = normalizeSiteId(input.siteId || input.publisherId || input.pii);
    if (!canonicalUrl && !doi && !siteId) fail('WORKSPACE_IDENTITY_REQUIRED');
    const primaryIdentity = canonicalUrl || (doi ? `doi:${doi}` : `site:${siteId}`);
    let identity = primaryIdentity;
    if (/^https?:/i.test(canonicalUrl)) {
      const parameters = new URL(input.canonicalUrl || input.url).searchParams;
      for (const key of [...parameters.keys()]) {
        if (/^(?:utm_.*|fbclid|gclid|tracking|ref|session(?:id)?|token|signature|expires|x-amz-.*|x-oss-.*)$/i.test(key)) parameters.delete(key);
      }
      parameters.sort();
      if (parameters.size) identity += '?' + parameters.toString();
    }
    // Query values distinguish records without persisting sensitive parameters.
    const identityHash = await sha256Hex(identity);
    const suppliedHash = String(input.contentHash || input.documentHash || '')
      .replace(/^sha256:/iu, '').toLocaleLowerCase('en-US');
    const contentHash = suppliedHash
      ? (/^[a-f0-9]{64}$/u.test(suppliedHash) ? suppliedHash : fail('INVALID_CONTENT_HASH'))
      : await sha256Hex(String(input.content || input.text || primaryIdentity)
        .normalize('NFKC').replace(/\s+/gu, ' ').trim());
    const workspaceId = `workspace:${identityHash}`;
    const title = normalizeText(input.title || 'Untitled article', 1000);
    const aliases = [];
    if (doi) aliases.push({ type: 'doi', value: doi });
    if (siteId) aliases.push({ type: 'site', value: siteId });
    return {
      schemaVersion: ARTICLE_WORKSPACE_SCHEMA_VERSION,
      workspaceId,
      canonicalUrl,
      aliases,
      title,
      directoryName: createWorkspaceDirectoryName(title, workspaceId),
      revision: contentHash,
      contentHash
    };
  }

  function validateNonNegativeInteger(value, code) {
    const number = Number(value);
    if (!Number.isSafeInteger(number) || number < 0) fail(code);
    return number;
  }

  function normalizeAliases(value) {
    const aliases = [];
    for (const alias of Array.isArray(value) ? value : []) {
      if (!isPlainObject(alias) || !['doi', 'site'].includes(alias.type)) continue;
      const normalized = alias.type === 'doi'
        ? normalizeDoi(alias.value) : normalizeSiteId(alias.value);
      if (normalized && !aliases.some(item => item.type === alias.type && item.value === normalized)) {
        aliases.push({ type: alias.type, value: normalized });
      }
    }
    return aliases;
  }

  function normalizeManifestAsset(input) {
    if (!isPlainObject(input)) fail('INVALID_WORKSPACE_MANIFEST_ASSET');
    return {
      path: normalizeWorkspaceRelativePath(input.path),
      type: input.type === 'text' ? 'text' : 'json',
      revision: validateNonNegativeInteger(input.revision ?? 0, 'INVALID_WORKSPACE_ASSET_REVISION'),
      contentHash: normalizeText(input.contentHash, 300),
      updatedAt: normalizeText(input.updatedAt, 80)
    };
  }

  function normalizeManifest(input) {
    if (!isPlainObject(input) || input.schemaVersion !== ARTICLE_WORKSPACE_SCHEMA_VERSION ||
        input.kind !== WORKSPACE_MANIFEST_KIND) fail('INVALID_WORKSPACE_MANIFEST');
    assertWorkspaceSafeValue(input);
    const id = `workspace:${workspaceHash(input.workspaceId)}`;
    const directoryName = normalizeText(input.directoryName, 180);
    // The title can itself end in '-' (including at the 92-character limit).
    // Use the final delimiter so overlapping hyphens do not enter the hash.
    const suffixStart = directoryName.lastIndexOf('--');
    const suffix = (suffixStart < 0 ? directoryName : directoryName.slice(suffixStart + 2))
      .toLocaleLowerCase('en-US');
    if (!directoryName || suffix.length < 12 || !workspaceHash(id).startsWith(suffix)) {
      fail('INVALID_WORKSPACE_DIRECTORY');
    }
    const contentHash = String(input.contentHash || input.contentRevision || '')
      .replace(/^sha256:/iu, '').toLocaleLowerCase('en-US');
    if (!/^[a-f0-9]{64}$/u.test(contentHash)) fail('INVALID_CONTENT_HASH');
    const assets = (Array.isArray(input.assets) ? input.assets : []).map(normalizeManifestAsset)
      .sort((first, second) => first.path.localeCompare(second.path));
    if (new Set(assets.map(asset => asset.path)).size !== assets.length) {
      fail('DUPLICATE_WORKSPACE_ASSET');
    }
    return {
      schemaVersion: ARTICLE_WORKSPACE_SCHEMA_VERSION,
      kind: WORKSPACE_MANIFEST_KIND,
      workspaceId: id,
      directoryName,
      canonicalUrl: normalizeWorkspaceCanonicalUrl(input.canonicalUrl),
      aliases: normalizeAliases(input.aliases),
      title: normalizeText(input.title, 1000),
      contentHash,
      revision: validateNonNegativeInteger(input.revision, 'INVALID_WORKSPACE_MANIFEST_REVISION'),
      workspaceGeneration: validateNonNegativeInteger(
        input.workspaceGeneration ?? 1, 'INVALID_WORKSPACE_GENERATION'
      ),
      createdAt: normalizeText(input.createdAt, 80),
      updatedAt: normalizeText(input.updatedAt, 80),
      assets
    };
  }

  function createWorkspaceManifest(workspace, assets = []) {
    if (!isPlainObject(workspace)) fail('INVALID_WORKSPACE');
    return normalizeManifest({
      schemaVersion: ARTICLE_WORKSPACE_SCHEMA_VERSION,
      kind: WORKSPACE_MANIFEST_KIND,
      workspaceId: workspace.workspaceId,
      directoryName: workspace.directoryName,
      canonicalUrl: workspace.canonicalUrl,
      aliases: workspace.aliases,
      title: workspace.title,
      contentHash: workspace.contentHash || workspace.revision,
      revision: Number.isSafeInteger(workspace.storageRevision)
        ? workspace.storageRevision : 1,
      workspaceGeneration: Number.isSafeInteger(workspace.workspaceGeneration)
        ? workspace.workspaceGeneration : 1,
      createdAt: workspace.createdAt || '',
      updatedAt: workspace.updatedAt || '',
      assets
    });
  }

  function validateWorkspaceManifest(input) {
    return normalizeManifest(input);
  }

  function manifestIndexEntry(manifestInput) {
    const manifest = validateWorkspaceManifest(manifestInput);
    return {
      workspaceId: manifest.workspaceId,
      directoryName: manifest.directoryName,
      manifestPath: `workspaces/${manifest.directoryName}/manifest.json`,
      canonicalUrl: manifest.canonicalUrl,
      aliases: manifest.aliases,
      title: manifest.title,
      contentHash: manifest.contentHash,
      revision: manifest.revision,
      workspaceGeneration: manifest.workspaceGeneration,
      createdAt: manifest.createdAt,
      updatedAt: manifest.updatedAt,
      assetCount: manifest.assets.length
    };
  }

  function createWorkspaceIndex(manifests, input = {}) {
    const entries = (Array.isArray(manifests) ? manifests : []).map(manifestIndexEntry)
      .sort((first, second) => first.workspaceId.localeCompare(second.workspaceId));
    if (new Set(entries.map(entry => entry.workspaceId)).size !== entries.length) {
      fail('DUPLICATE_WORKSPACE_INDEX_ENTRY');
    }
    return {
      schemaVersion: ARTICLE_WORKSPACE_SCHEMA_VERSION,
      kind: WORKSPACE_INDEX_KIND,
      revision: Number.isSafeInteger(input.revision)
        ? input.revision : Math.max(0, ...entries.map(entry => entry.revision)),
      updatedAt: normalizeText(input.updatedAt ||
        entries.map(entry => entry.updatedAt).filter(Boolean).sort().at(-1), 80),
      workspaces: entries
    };
  }

  function validateWorkspaceIndex(input) {
    if (!isPlainObject(input) || input.schemaVersion !== ARTICLE_WORKSPACE_SCHEMA_VERSION ||
        input.kind !== WORKSPACE_INDEX_KIND || !Array.isArray(input.workspaces)) {
      fail('INVALID_WORKSPACE_INDEX');
    }
    assertWorkspaceSafeValue(input);
    const workspaces = input.workspaces.map(entry => {
      if (!isPlainObject(entry)) fail('INVALID_WORKSPACE_INDEX_ENTRY');
      const manifest = normalizeManifest({
        schemaVersion: ARTICLE_WORKSPACE_SCHEMA_VERSION,
        kind: WORKSPACE_MANIFEST_KIND,
        ...entry,
        assets: []
      });
      const expectedPath = `workspaces/${manifest.directoryName}/manifest.json`;
      const manifestPath = normalizeWorkspaceRelativePath(entry.manifestPath);
      if (manifestPath !== expectedPath) fail('INVALID_WORKSPACE_INDEX_ENTRY');
      return {
        workspaceId: manifest.workspaceId,
        directoryName: manifest.directoryName,
        manifestPath,
        canonicalUrl: manifest.canonicalUrl,
        aliases: manifest.aliases,
        title: manifest.title,
        contentHash: manifest.contentHash,
        revision: manifest.revision,
        workspaceGeneration: manifest.workspaceGeneration,
        createdAt: manifest.createdAt,
        updatedAt: manifest.updatedAt,
        assetCount: validateNonNegativeInteger(
          entry.assetCount ?? 0, 'INVALID_WORKSPACE_INDEX_ENTRY'
        )
      };
    }).sort((first, second) => first.workspaceId.localeCompare(second.workspaceId));
    if (new Set(workspaces.map(entry => entry.workspaceId)).size !== workspaces.length) {
      fail('DUPLICATE_WORKSPACE_INDEX_ENTRY');
    }
    return {
      schemaVersion: ARTICLE_WORKSPACE_SCHEMA_VERSION,
      kind: WORKSPACE_INDEX_KIND,
      revision: validateNonNegativeInteger(input.revision, 'INVALID_WORKSPACE_INDEX_REVISION'),
      updatedAt: normalizeText(input.updatedAt, 80),
      workspaces
    };
  }

  function queryAliases(identity) {
    const aliases = normalizeAliases(identity?.aliases);
    const doi = normalizeDoi(identity?.doi, identity?.canonicalUrl || identity?.url);
    const site = normalizeSiteId(identity?.siteId || identity?.publisherId || identity?.pii);
    if (doi && !aliases.some(item => item.type === 'doi' && item.value === doi)) {
      aliases.push({ type: 'doi', value: doi });
    }
    if (site && !aliases.some(item => item.type === 'site' && item.value === site)) {
      aliases.push({ type: 'site', value: site });
    }
    return aliases;
  }

  function matchWorkspaceManifests(identity, manifestInputs) {
    if (!isPlainObject(identity)) return [];
    let canonicalUrl = '';
    try { canonicalUrl = normalizeWorkspaceCanonicalUrl(identity.canonicalUrl || identity.url); } catch (_) {}
    const aliases = queryAliases(identity);
    const id = /^workspace:[a-f0-9]{64}$/iu.test(String(identity.workspaceId || ''))
      ? String(identity.workspaceId).toLocaleLowerCase('en-US') : '';
    if (!canonicalUrl && !aliases.length && !id) return [];
    const contentHash = String(identity.contentHash || identity.documentHash || '')
      .replace(/^sha256:/iu, '').toLocaleLowerCase('en-US');
    return (Array.isArray(manifestInputs) ? manifestInputs : []).flatMap(input => {
      let manifest;
      try { manifest = validateWorkspaceManifest(input); } catch (_) { return []; }
      const identityMatches = (id && manifest.workspaceId === id) ||
        (canonicalUrl && manifest.canonicalUrl === canonicalUrl) ||
        aliases.some(alias => manifest.aliases.some(candidate =>
          candidate.type === alias.type && candidate.value === alias.value));
      if (!identityMatches) return [];
      return [{
        match: contentHash && contentHash !== manifest.contentHash ? 'content-changed' : 'exact',
        manifest
      }];
    }).sort((first, second) => {
      if (first.match !== second.match) return first.match === 'exact' ? -1 : 1;
      return String(second.manifest.updatedAt).localeCompare(String(first.manifest.updatedAt));
    });
  }

  return {
    ARTICLE_WORKSPACE_SCHEMA_VERSION,
    WORKSPACE_MANIFEST_KIND,
    WORKSPACE_INDEX_KIND,
    normalizeWorkspaceCanonicalUrl,
    hasWorkspaceDeletionDraft,
    workspaceDeletionMessage,
    normalizeWorkspaceRelativePath,
    normalizeWorkspaceDoi: normalizeDoi,
    normalizeWorkspaceSiteId: normalizeSiteId,
    workspaceRestoreSourceIdentity,
    assertWorkspaceSafeValue,
    createWorkspaceDirectoryName,
    createArticleWorkspaceIdentity,
    createWorkspaceManifest,
    validateWorkspaceManifest,
    createWorkspaceIndex,
    validateWorkspaceIndex,
    matchWorkspaceManifests
  };
});
