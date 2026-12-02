const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const script = fs.readFileSync(require.resolve('../extension/web-filters-general/ux-panel.js'), 'utf8');
const start = script.indexOf('function savedNativeContext(');
const end = script.indexOf('function restoreNativeTimeline()', start);
assert.ok(start >= 0 && end > start);

const url = 'https://paper.example/article';
const snapshot = { documentId: 'article', documentHash: 'content-1', url };
const native = { activated: true, tabId: 21, url, browserDocumentId: 'frame-a', tabContextSequence: 4 };
function fixture(changes = {}) {
  const scope = { URL, contextPending: false, nativeSequenceFloor: 4,
    currentWorkspaceSnapshot: snapshot, contextTarget: null,
    state: { tabId: 21, navigationUrl: url, browserDocumentId: 'frame-a' }, ...changes };
  vm.runInNewContext(script.slice(start, end), scope);
  return scope.acceptNativeContext;
}

test('a native turn renders if both observers witnessed the same committed document in either order', () => {
  const accept = fixture();
  for (const sequence of [4, 5]) {
    assert.equal(accept({ ...native, tabContextSequence: sequence, url: url + '#results' }, snapshot), true);
  }
  assert.equal(accept({ ...native, tabContextSequence: 3 }, snapshot), false);
});

test('switching tabs or reloading the same URL cannot render another document’s turn', () => {
  const accept = fixture();
  for (const change of [{ tabId: 22 }, { url: url + '?next' }, { browserDocumentId: 'reloaded' }, { activated: false }]) {
    assert.equal(accept({ ...native, tabContextSequence: 5, ...change }, snapshot), false);
  }
  for (const change of [{ documentId: 'other-article' }, { documentHash: 'content-2' }]) {
    assert.equal(accept(native, { ...snapshot, ...change }), false);
  }
  assert.equal(fixture({ contextPending: true })(native, snapshot), false);
});

test('without a confirmed top-frame ID a new native sequence is still required', () => {
  const accept = fixture({ state: null, contextTarget: { tabId: 21, navigationUrl: url } });
  assert.equal(accept(native, snapshot), false);
  assert.equal(accept({ ...native, tabContextSequence: 5 }, snapshot), true);
  assert.equal(fixture()({ ...native, browserDocumentId: '' }, snapshot), false);
});
