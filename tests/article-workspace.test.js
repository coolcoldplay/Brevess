const test = require('node:test');
const assert = require('node:assert/strict');

const {
  normalizeWorkspaceCanonicalUrl,
  normalizeWorkspaceRelativePath,
  createArticleWorkspaceIdentity,
  createWorkspaceDirectoryName,
  assertWorkspaceSafeValue,
  createWorkspaceManifest,
  validateWorkspaceManifest,
  createWorkspaceIndex,
  validateWorkspaceIndex,
  matchWorkspaceManifests
} = require('../extension/core/article-workspace.js');

test('workspace identity uses normalized canonical URL, aliases, and content hash revision', async () => {
  const workspace = await createArticleWorkspaceIdentity({
    canonicalUrl: 'https://User:pass@EXAMPLE.org:443/paper//one/?utm_source=x#results',
    doi: 'https://doi.org/10.1000/ABC.1',
    siteId: '  PII:S1234  ',
    contentHash: `sha256:${'A'.repeat(64)}`,
    title: 'A result: cells / tissues?'
  });

  assert.equal(workspace.canonicalUrl, 'https://example.org/paper/one');
  assert.equal(workspace.revision, 'a'.repeat(64));
  assert.deepEqual(workspace.aliases, [
    { type: 'doi', value: '10.1000/abc.1' },
    { type: 'site', value: 'pii:s1234' }
  ]);
  assert.match(workspace.workspaceId, /^workspace:[a-f0-9]{64}$/);
  assert.match(workspace.directoryName, /^A result cells tissues--[a-f0-9]{12,}$/);

  const same = await createArticleWorkspaceIdentity({
    canonicalUrl: 'https://example.org/paper/one?different=yes',
    contentHash: 'b'.repeat(64),
    title: 'Changed title'
  });
  assert.notEqual(same.workspaceId, workspace.workspaceId);
  const tracked = await createArticleWorkspaceIdentity({canonicalUrl:'https://example.org/paper/one?utm_medium=mail'});
  assert.equal(tracked.workspaceId, workspace.workspaceId);
  assert.notEqual(same.revision, workspace.revision);
});

test('workspace paths reject traversal, absolute, reserved, control, and credential-shaped data', () => {
  assert.equal(normalizeWorkspaceCanonicalUrl('https://example.org/a/?x=1#b'), 'https://example.org/a');
  assert.equal(
    normalizeWorkspaceCanonicalUrl('file:///D:/papers/Article.pdf?ignored=1#page=4'),
    'file:///D:/papers/Article.pdf'
  );
  assert.equal(normalizeWorkspaceRelativePath('chat/turns.jsonl'), 'chat/turns.jsonl');
  for (const path of ['../secret', '/absolute', 'C:/secret', 'chat/../../secret', 'CON/file.json',
    'chat/bad\u0000name.json']) {
    assert.throws(() => normalizeWorkspaceRelativePath(path), /INVALID_WORKSPACE_PATH/);
  }
  assert.throws(() => createWorkspaceDirectoryName('CON', `workspace:${'a'.repeat(64)}`),
    /INVALID_WORKSPACE_DIRECTORY/);
  assert.throws(() => assertWorkspaceSafeValue({ nested: { api_key: 'secret' } }),
    /WORKSPACE_CONTAINS_CREDENTIALS/);
  assert.throws(() => assertWorkspaceSafeValue({ Authorization: 'Bearer secret' }),
    /WORKSPACE_CONTAINS_CREDENTIALS/);
  for (const key of [
    'token', 'providerToken', 'password', 'bearer', 'authToken',
    'accessToken', 'refreshToken', 'credential', 'secret', 'apiToken',
    'githubToken', 'privateToken', 'personalAccessToken', 'webhookSecret',
    'privateSecret', 'clientSecret', 'privateKey',
    'authorizationHeader', 'authHeader', 'bearerToken', 'databasePassword',
    'accessTokens'
  ]) {
    assert.throws(
      () => assertWorkspaceSafeValue({ [key]: 'must-not-persist' }),
      /WORKSPACE_CONTAINS_CREDENTIALS/,
      key
    );
  }
  assert.deepEqual(assertWorkspaceSafeValue({
    experimentalProtocol: 'retain protocol',
    secretoryPathway: 'retain secretory biology',
    secretome: 'retain secretome biology',
    tokenizationMethod: 'retain scientific tokenization',
    tokenUsage: { input: 12 },
    tokenCount: 16,
    inputTokenCount: 12,
    inputTokens: 12,
    outputTokens: 4,
    cacheHitTokens: 8,
    totalTokens: 16,
    maxOutputTokens: 4096,
    activeProvider: 'vision-route',
    route: { providerId: 'vision-route', provider: 'openai', model: 'gpt-4.1' },
    headerTitle: 'retain section header'
  }), {
    experimentalProtocol: 'retain protocol',
    secretoryPathway: 'retain secretory biology',
    secretome: 'retain secretome biology',
    tokenizationMethod: 'retain scientific tokenization',
    tokenUsage: { input: 12 },
    tokenCount: 16,
    inputTokenCount: 12,
    inputTokens: 12,
    outputTokens: 4,
    cacheHitTokens: 8,
    totalTokens: 16,
    maxOutputTokens: 4096,
    activeProvider: 'vision-route',
    route: { providerId: 'vision-route', provider: 'openai', model: 'gpt-4.1' },
    headerTitle: 'retain section header'
  });
});

test('publisher titles ending in hyphens at the directory limit preserve manifest identity and assets', async () => {
  const titles = [
    'ACOX2 destabilizes the MRE11-RAD50-NBS1 complex and boosts anticancer immunity via the cGAS-STING pathway',
    ...[1, 2, 3].map(count => 'X'.repeat(92 - count) + '-'.repeat(count) + 'continued')
  ];
  for (const title of titles) {
    const identity = await createArticleWorkspaceIdentity({
      title, canonicalUrl: 'https://link.springer.com/article/10.1186/s12943-025-02420-9',
      contentHash: 'b'.repeat(64)
    });
    const assets = [{ path: 'notes/literature.json', revision: 3, type: 'json',
      contentHash: 'retained-user-edits', updatedAt: '2026-10-11T00:00:00.000Z' }];
    const manifest = createWorkspaceManifest(identity, assets);
    const restored = validateWorkspaceManifest(JSON.parse(JSON.stringify(manifest)));
    assert.equal(restored.directoryName, identity.directoryName);
    assert.equal(restored.workspaceId, identity.workspaceId);
    assert.equal(restored.contentHash, identity.contentHash);
    assert.deepEqual(restored.assets, assets);
    assert.deepEqual(validateWorkspaceIndex(createWorkspaceIndex([restored])),
      createWorkspaceIndex([manifest]));
    const wrongHash = (identity.workspaceId.endsWith('0') ? '1' : '0').repeat(64);
    assert.throws(() => validateWorkspaceManifest({ ...manifest, workspaceId: `workspace:${wrongHash}` }),
      /INVALID_WORKSPACE_DIRECTORY/);
  }
});

test('workspace credential rejection reports only the safe key path', () => {
  let failure = null;
  try {
    assertWorkspaceSafeValue({ analysis: { provider: { api_key: 'never-log-this' } } });
  } catch (error) {
    failure = error;
  }
  assert.equal(failure?.code, 'WORKSPACE_CONTAINS_CREDENTIALS');
  assert.equal(failure?.keyPath, 'analysis.provider.api_key');
  assert.doesNotMatch(JSON.stringify(failure), /never-log-this/);
});

test('workspace manifests expose only relative assets and exact identity matching ignores titles', async () => {
  const workspace = await createArticleWorkspaceIdentity({
    canonicalUrl: 'https://example.org/paper', doi: '10.1000/example',
    contentHash: '1'.repeat(64), title: 'Shared title'
  });
  const manifest = createWorkspaceManifest(workspace, [{
    path: 'chat/turns/turn-1.json', type: 'json', revision: 1,
    contentHash: 'asset-1', updatedAt: '2026-07-20T01:00:00.000Z'
  }]);
  assert.deepEqual(validateWorkspaceManifest(manifest), manifest);
  assert.throws(() => createWorkspaceManifest(workspace, [{
    path: '../escape.json', revision: 1
  }]), /INVALID_WORKSPACE_PATH/);
  const index = createWorkspaceIndex([manifest]);
  assert.deepEqual(validateWorkspaceIndex(index), index);

  assert.equal(matchWorkspaceManifests({
    canonicalUrl: workspace.canonicalUrl, contentHash: workspace.contentHash
  }, [manifest])[0].match, 'exact');
  assert.equal(matchWorkspaceManifests({
    doi: '10.1000/example', contentHash: '2'.repeat(64)
  }, [manifest])[0].match, 'content-changed');
  assert.deepEqual(matchWorkspaceManifests({ title: 'Shared title' }, [manifest]), []);
});
