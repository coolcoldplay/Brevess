const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { projectFile } = require('../scripts/project-paths.cjs');
const { functionSource } = require('./helpers/r28-full07-source');

function sidebar() {
    const source = fs.readFileSync(projectFile('popup.js'), 'utf8');
    const timers = new Map(), writes = [], notices = [];
    let nextTimer = 1, synchronizations = 0;
    const context = vm.createContext({
        pdfContextRecovery: null,
        currentWorkspaceSnapshot: null, currentPdfRuntimeBinding: null,
        capturePanelContext: () => ({tabId: 4}),
        refreshArticleWorkspace: async options => { context.inPlaceRefresh = options; },
        activePanelTabContext: { activated: true, key: 'reader', tabId: 4 },
        setTimeout(callback) { const id = nextTimer++; timers.set(id, callback); return id; },
        clearTimeout(id) { timers.delete(id); },
        chrome: {}, SciLLM: { sendTabMessageIfPresent: async () => context.reader },
        sendTabMessage: async (id, message) => writes.push({id, ...message}),
        scheduleActiveTabContextSync() { synchronizations++; },
        document: {getElementById: () => null}, renderArticleConnectionStage() {},
        recordSidePanelNotification(message) { notices.push(message); }
    });
    for (const name of ['clearPdfContextRecovery', 'refreshIndexedPdfInPlace', 'schedulePdfContextRecovery']) {
        vm.runInContext(functionSource(source, name), context);
    }
    const update = fields => {
        context.reader = {runtimeBinding: {documentHash: 'pdf', readerGeneration: 5}, ...fields};
        context.schedulePdfContextRecovery('reader', context.reader);
    };
    const tick = async () => {
        const [[id, callback]] = timers;
        timers.delete(id);
        await callback();
    };
    return {context, update, tick, timers, writes, notices, syncs: () => synchronizations};
}

test('slow PDF loading uses no index-save retries, and succeeds with a single sidebar refresh', async () => {
    const qa = sidebar();
    qa.update({nativePhase: 'indexing'});
    for (let i = 0; i < 5; ++i) await qa.tick();
    assert.equal(qa.timers.size, 0);
    assert.equal(qa.writes.length, 0);
    assert.equal(qa.notices.length, 0);
    qa.update({nativePhase: 'text-ready', indexError: 'interrupted write'});
    qa.update({nativePhase: 'text-ready', indexError: 'interrupted write'});
    assert.equal(qa.timers.size, 1);
    qa.context.reader = {ready: true};
    await qa.tick();
    assert.deepEqual(qa.writes, [{id: 4, action: 'retryPdfWorkspaceIndex', documentHash: 'pdf', readerGeneration: 5}]);
    assert.equal(qa.syncs(), 1);
    assert.equal(qa.timers.size, 0);
});

test('a late PDF index refresh keeps the active export only for the same file and reader generation', async () => {
    for (const [hash, generation, expected] of [['pdf', 5, true], ['another-pdf', 5, false], ['pdf', 6, false]]) {
        const qa = sidebar();
        qa.context.activePanelTabContext.pdfMode = true;
        qa.context.currentWorkspaceSnapshot = { documentHash: 'pdf', documentGeneration: 5 };
        qa.update({ nativePhase: 'indexing' });
        qa.context.reader = { ready: true, runtimeBinding: { documentHash: hash, readerGeneration: generation } };
        await qa.tick();
        assert.equal(qa.context.inPlaceRefresh?.forceRefresh === true, expected);
        assert.equal(qa.syncs(), expected ? 0 : 1);
        assert.equal(qa.context.currentPdfRuntimeBinding?.documentHash === 'pdf', expected);
    }
});

test('PDF recovery stops after three failed saves and never crosses a document switch or hash mismatch', async () => {
    const qa = sidebar();
    const failure = {nativePhase: 'text-ready', indexError: 'store unavailable'};
    qa.update(failure);
    for (let i = 0; i < 3; ++i) await qa.tick();
    qa.update(failure);
    assert.equal(qa.timers.size, 0);
    assert.equal(qa.writes.length, 3);
    assert.equal(qa.notices.length, 1);
    qa.context.clearPdfContextRecovery();
    qa.update(failure);
    qa.update({...failure, indexError: 'PDF_WORKSPACE_SOURCE_CHANGED'});
    assert.equal(qa.timers.size, 0);
    qa.update(failure);
    qa.context.activePanelTabContext.key = 'different';
    await qa.tick();
    assert.equal(qa.writes.length, 3);
});

test('the PDF reader provides usable chapter and page previews while saved records load', () => {
    const source = fs.readFileSync(projectFile('content.js'), 'utf8');
    const readerUrl = 'chrome-extension://brevess/pdf-reader.html?source=file%3A%2F%2F%2Fpaper.pdf';
    const context = {
        location: {href: readerUrl},
        __brevessNativePdfDocument: {documentGeneration: 3, structure: {
            documentId: 'paper', documentHash: 'same-bytes', revision: 2, title: 'Paper',
            nodes: [{sectionId: 'results', title: 'Results', level: 1, pageNumber: 7,
                paragraphIds: ['pdf-page-7'], children: []}],
            paragraphs: [{paragraphId: 'pdf-page-7', sectionId: 'results', pageNumber: 7,
                text: 'sample '.repeat(200)}]
        }}
    };
    const preview = vm.runInNewContext('(' + functionSource(source, 'nativePdfBookmarkPreview') + ')()', context);
    assert.equal(preview.url, readerUrl);
    assert.equal(preview.documentGeneration, 3);
    assert.equal(preview.documentHash, 'same-bytes');
    assert.equal(preview.nodes[0].paragraphCount, 1);
    assert.equal(preview.paragraphs[0].pageNumber, 7);
    assert.equal(preview.paragraphs[0].text.length, 240);
});

test('a lost PDF index save receipt requires the exact durable asset and the same workspace lease', async () => {
    const source = fs.readFileSync(projectFile('content.js'), 'utf8');
    const message = {workspaceId: 'paper', workspaceGeneration: 2, relativePath: 'article/structure.json',
        content: {documentHash: 'original', nodes: [{title: 'Results'}]}};
    const asset = {relativePath: message.relativePath, revision: 9, content: structuredClone(message.content)};
    const response = {success: true, data: {workspaceGeneration: 2, asset}};
    const context = {articleWorkspaceLifecycleGeneration: 3, currentArticleWorkspace: message,
        chrome: {runtime: {sendMessage: async () => response}}};
    const read = vm.runInNewContext('(' + functionSource(source, 'readCommittedPdfIndexAsset') + ')', context);
    const proof = await read(message, 3);
    assert.equal(proof.asset.revision, 9);
    assert.equal(proof.directoryPersisted, false);
    assert.equal(await read(message, 2), null);
    response.data.workspaceGeneration = 1;
    assert.equal(await read(message, 3), null);
    response.data.workspaceGeneration = 2;
    asset.content.nodes[0].title = 'Other';
    assert.equal(await read(message, 3), null);
});
