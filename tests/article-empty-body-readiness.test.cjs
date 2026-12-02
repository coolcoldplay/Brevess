const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { functionSource } = require('./helpers/r28-full07-source.js');

const content = fs.readFileSync(require.resolve('../extension/content.js'), 'utf8');

test('a pending browser navigation or visible article loader can outlive the empty-body grace period', () => {
    let now = 1000;
    let loader = false;
    const root = {
        matches: () => loader, getClientRects: () => [{}], closest: () => null,
        querySelectorAll: () => []
    };
    const context = vm.createContext({
        articleEmptyBodyWait: null, articleStructureWaiting: false, articleWorkspaceLifecycleGeneration: 1,
        document: { readyState: 'loading' }, Date: { now: () => now }, clearTimeout() {}, setTimeout: () => 1,
        activeNativePdfStructure: () => false, activeLibraryHtmlDocument: () => false,
        canonicalArticlePreindexUrl: () => 'https://example.test/slow-article',
        getArticleStructureObserveRoots: () => [root]
    });
    vm.runInContext(['clearArticleEmptyBodyWait','isArticleEmptyBodyPending'].map(name => functionSource(content, name)).join('\n'), context);
    assert.equal(context.isArticleEmptyBodyPending(), true);
    now += 120000;
    assert.equal(context.isArticleEmptyBodyPending(), true);
    context.document.readyState = 'complete';
    loader = true;
    assert.equal(context.isArticleEmptyBodyPending(), true);
    loader = false;
    assert.equal(context.isArticleEmptyBodyPending(), false);
    assert.equal(context.articleStructureWaiting, true);
});
