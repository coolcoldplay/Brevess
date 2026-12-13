const { projectFile } = require('../scripts/project-paths.cjs');
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { execFileSync } = require('node:child_process');

test('public preview preserves the existing extension identity and ships only audited browser files', async () => {
  const { readZip, sha256 } = await import('../scripts/chrome-store-package.mjs');
  const root = path.join(__dirname, '..'), name = 'public-build-test-' + randomUUID();
  const destination = projectFile('dist', name);
  try {
    execFileSync(process.execPath, ['scripts/build-public-test-release.mjs', '--name', name], { cwd: root });
    const metadata = JSON.parse(fs.readFileSync(path.join(destination, 'release-manifest.json')));
    const bytes = fs.readFileSync(path.join(destination, metadata.artifact.file));
    const files = readZip(bytes), shipped = JSON.parse(files.get('manifest.json'));
    const source = JSON.parse(fs.readFileSync(projectFile('manifest.json')));
    assert.equal(shipped.key, source.key, 'manual updates must retain the public extension identity');
    const candidate = /\bRC(\d+)$/i.exec(source.version_name || '');
    const expectedVersion = candidate && source.version.split('.').length === 3
      ? source.version + '.' + Number(candidate[1]) : source.version;
    assert.equal(shipped.version, expectedVersion);
    assert.equal(shipped.version_name, source.version_name);
    assert.equal(metadata.version, shipped.version);
    assert.ok(files.get('offscreen.html').toString().includes(
      '<meta name="brevess-background-worker" content="' + shipped.background.service_worker + '">'));
    assert.equal(shipped.update_url, undefined);
    assert.equal(metadata.extensionId, 'finhfnjbpidfakpmkghkfjlfcfpoandh');
    assert.equal(metadata.artifact.sha256, sha256(bytes));
    assert.equal(files.size, metadata.files.length);
    assert.equal(files.has('mcp/server.js'), false);
    assert.equal(files.has('mcp/extension/workbench-mcp-bridge.js'), true);
    // The research workspace and library ship with the reader. The local
    // experiment workspace and desktop integrations have their own build.
    assert.equal([...files.keys()].some(f => /^(?:experiments|desktop-plugins)\//.test(f)), false);
    for (const name of [
      'workbench/index.html', 'workbench/library-catalog-ui.js', 'literature-radar/index.html',
      'core/note-template-detection.js', 'core/researcher-highlights.js', 'core/mechanism-plan.js',
      'core/pdf-semantic-index.js', 'core/article-extractor.js', 'core/journal-metrics.js',
      'core/citation-counts.js', 'core/sidebar-figures.css'
    ]) {
      assert.ok(files.has(name), 'missing reader dependency ' + name);
      assert.deepEqual(files.get(name), fs.readFileSync(projectFile(name)), 'outdated reader dependency ' + name);
    }
    assert.equal([...files.keys()].some(f => /^(?:tests|outputs|tmp|native-host|scripts)\//.test(f)), false);
    for (const f of metadata.files) assert.equal(sha256(files.get(f.path)), f.sha256);
    assert.throws(() => execFileSync(process.execPath, ['scripts/build-public-test-release.mjs', '--name', name], { cwd: root, stdio: 'pipe' }), /EEXIST/);
    assert.equal(sha256(fs.readFileSync(path.join(destination, metadata.artifact.file))), metadata.artifact.sha256);
  } finally { fs.rmSync(destination, { recursive: true, force: true }); }
});

test('store verifier checks the archived runtime and documentation using their source layout', () => {
  const root = path.join(__dirname, '..'), name = 'store-layout-test-' + randomUUID();
  const destination = projectFile('dist', name);
  try {
    execFileSync(process.execPath, ['scripts/build-chrome-store-release.mjs', '--name', name], {cwd:root});
    const result = execFileSync(process.execPath, ['scripts/verify-chrome-store-release.mjs', destination], {cwd:root,encoding:'utf8'});
    assert.equal(JSON.parse(result).status,'PASS');
  } finally { fs.rmSync(destination, {recursive:true,force:true}); }
});
