const { projectFile } = require('../scripts/project-paths.cjs');
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
let api;
test.before(async () => { api = await import('../scripts/chrome-store-package.mjs'); });
test('Chrome ZIP preserves file bytes and Unicode paths deterministically and rejects corruption', () => {
  const entries = [{name:'manifest.json',bytes:Buffer.from('{"manifest_version":3}')},
    {name:'_locales/zh_CN/说明.txt',bytes:Buffer.from('科研阅读')}, {name:'empty',bytes:Buffer.alloc(0)}];
  const zip = api.createZip(entries), decoded = api.readZip(zip);
  assert.deepEqual(zip, api.createZip(entries));
  for (const entry of entries) assert.deepEqual(decoded.get(entry.name), entry.bytes);
  const corrupt = Buffer.from(zip); corrupt[45] ^= 1;
  assert.throws(() => api.readZip(corrupt));
  assert.throws(() => api.createZip([...entries, entries[0]]), /Duplicate/);
  assert.throws(() => api.createZip([{name:'../secret',bytes:Buffer.from('x')}]), /Unsafe/);
});
test('Chrome staging keeps source manifest untouched and includes every runtime dependency', () => {
  const root = path.join(__dirname, '..');
  const source = JSON.parse(fs.readFileSync(projectFile('manifest.json')));
  const staged = api.storeManifest(source);
  assert.ok(source.key); assert.equal(staged.key, undefined);
  assert.equal(staged.version, source.version);
  assert.deepEqual(staged.permissions, source.permissions);
  assert.ok(staged.host_permissions.includes('https://*/*'));
  const files = new Map(api.chromeFiles(root).map(f => [f.path, fs.readFileSync(projectFile(f.path))]));
  files.set('manifest.json', Buffer.from(JSON.stringify(staged)));
  assert.equal(files.has('mcp/server.js'), false);
  assert.equal(files.has('mcp/extension/workbench-mcp-bridge.js'), true);
  const audit = api.auditPackage(files);
  assert.deepEqual(audit.errors, []);
  files.delete('core/credential-boundary.js');
  assert.ok(api.auditPackage(files).errors.some(e => e.includes('missing core/credential-boundary.js')));
});

test('unpacked upgrades register new worker code when an imported script changes', () => {
  function build(importedSource) {
    const manifest = {version:'1.0.3', version_name:'1.0.3 RC38', background: {service_worker: 'background.js'}};
    const files = new Map([
      ['background.js', Buffer.from("importScripts('core/reader.js');")],
      ['core/reader.js', Buffer.from(importedSource)]
    ]);
    api.stageUnpackedWorker(manifest, files);
    const entry = manifest.background.service_worker;
    assert.equal(manifest.version, '1.0.3.38');
    const events = new Map(), calls = [];
    const self = {addEventListener:(name, fn) => events.set(name, fn),
      skipWaiting() { calls.push('install'); }, clients:{claim() { calls.push('activate'); }}};
    require('node:vm').runInNewContext(files.get(entry).toString(), {self, importScripts:name => calls.push(name)});
    for (const event of ['install','activate']) events.get(event)({waitUntil() {}});
    assert.deepEqual(calls, ['core/reader.js', 'install', 'activate']);
    assert.ok(files.has('background.js'));
    return entry;
  }
  assert.equal(build('const revision = 1;'), build('const revision = 1;'));
  assert.notEqual(build('const revision = 1;'), build('const revision = 2;'));
});

test('final archive audit rejects extra test data and embedded user paths after ZIP decoding', () => {
  const root = path.join(__dirname, '..');
  const files = new Map(api.chromeFiles(root).map(f => [f.path, fs.readFileSync(path.join(root, f.source))]));
  files.set('manifest.json', Buffer.from(JSON.stringify(api.storeManifest(JSON.parse(files.get('manifest.json'))))));
  files.set('core/fixtures/private-paper.json', Buffer.from('{}'));
  files.set('core/contaminated.js', Buffer.from('const path = "/Users/private-person/research";'));
  const decoded = api.readZip(api.createZip([...files].map(([name, bytes]) => ({name, bytes}))));
  const errors = api.auditPackage(decoded).errors;
  assert.ok(errors.some(e => e.includes('NON_RUNTIME_OR_PRIVATE_FILE')));
  assert.ok(errors.some(e => e.includes('LOCAL_USER_PATH')));
});
