'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {createHash} = require('node:crypto');

test('extension and public demo ship the locked Mermaid distribution with only reproducible layout read changes', async () => {
  const { shippingMermaidFile } = await import('../scripts/sync-mermaid-runtime.mjs');
  const root = path.resolve(__dirname,'..');
  const upstream = path.join(root,'node_modules/mermaid');
  const extension = path.join(root,'extension/vendor/mermaid');
  const demo = path.join(root,'docs/assets/demo/native/vendor/mermaid');
  const lock = require('../package-lock.json').packages['node_modules/mermaid'];
  assert.equal(JSON.parse(fs.readFileSync(path.join(upstream,'package.json'))).version,lock.version);
  assert.match(lock.integrity,/^sha512-/);
  const chunks = 'chunks/mermaid.esm.min';
  const list = dir => fs.readdirSync(path.join(dir,chunks)).filter(name=>name.endsWith('.mjs')).sort();
  const modules = list(path.join(upstream,'dist'));
  assert.deepEqual(list(extension),modules);
  assert.deepEqual(list(demo),modules);
  const manifest = new Map(require('../docs/assets/demo/native/source-manifest.json').entries.map(row=>[row.file,row]));
  for (const file of ['LICENSE','mermaid.esm.min.mjs','mermaid.min.js',...modules.map(name=>chunks+'/'+name)]) {
    const bytes = fs.readFileSync(path.join(extension,file));
    assert.ok(bytes.equals(fs.readFileSync(path.join(demo,file))),file);
    if (file !== 'mermaid.min.js') {
      const official = path.join(upstream,file==='LICENSE' ? file : 'dist/'+file);
      assert.ok(bytes.equals(shippingMermaidFile(file, fs.readFileSync(official))),file);
    }
    assert.equal(createHash('sha256').update(bytes).digest('hex'),manifest.get('vendor/mermaid/'+file)?.sha256,file);
  }
});

test('read-only drawing reuses one detached configuration until the Mermaid scope changes', async () => {
  const { createLayoutConfigReader } = await import('../scripts/sync-mermaid-runtime.mjs');
  const measure = text => text.length;
  let source = { flowchart: { curve: 'basis' }, colors: [{ color: 'blue' }], sequence: { measure } };
  let calls = 0;
  const read = createLayoutConfigReader(() => source, () => { calls++; return source; });
  const first = read();
  assert.equal(read(), first);
  assert.equal(calls, 1);
  assert.equal(first.sequence.measure('abc'), 3);
  assert.notEqual(first.flowchart, source.flowchart);
  assert.throws(() => { first.colors[0].color = 'red'; }, TypeError);
  assert.throws(() => { first.colors.push({}); }, TypeError);
  assert.equal(source.colors[0].color, 'blue');
  source = { flowchart: { curve: 'step' }, securityLevel: 'strict' };
  assert.equal(read().flowchart.curve, 'step');
  assert.equal(read().securityLevel, 'strict');
  assert.equal(calls, 2);
  assert.equal(first.flowchart.curve, 'basis');
});

test('unusual config keys stay own data, and custom configurations still use the upstream accessor', async () => {
  const { createLayoutConfigReader } = await import('../scripts/sync-mermaid-runtime.mjs');
  const ownKeys = Object.fromEntries([['__proto__', { sample: 123 }]]);
  const read = createLayoutConfigReader(() => ownKeys, () => ownKeys);
  assert.equal(Object.getPrototypeOf(read()), Object.prototype);
  assert.equal(Object.hasOwn(read(), '__proto__'), true);
  assert.equal(read().sample, undefined);
  assert.equal(Object.isFrozen(read().__proto__), true);
  const custom = new Map([['key', 1]]);
  let calls = 0;
  const fallback = createLayoutConfigReader(() => custom, () => ({ custom, call: ++calls }));
  assert.equal(fallback().call, 1);
  assert.equal(fallback().call, 2);
  assert.equal(fallback().custom.get('key'), 1);
});
