const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { projectFile } = require('../scripts/project-paths.cjs');

const content = fs.readFileSync(projectFile('content.js'), 'utf8');
const popup = fs.readFileSync(projectFile('popup.js'), 'utf8');
function load(script, name, context) {
    const source = script.match(new RegExp('(?:async )?function ' + name + '\\([\\s\\S]*?\\n}'));
    assert.ok(source, name);
    return vm.runInNewContext('(' + source[0] + ')', context);
}

test('publish only serializable page figure fields, including a completed empty paper catalog', () => {
    const context = {
        activeNativePdfStructure: () => null, isWebMediaPage: () => false,
        contentDocumentIdentity: 'doc', SciLLM: { extractFigureCaptionTitle: () => ({figureTitle:'Title'}) }
    };
    const catalog = load(content, 'htmlReadingFigureCatalog', context);
    const figure = {figureId:'figure-1', figureLabel:'Figure 1', caption:'Source text', imageElements:[{}], deep:{}, element:{}};
    const result = JSON.parse(JSON.stringify(catalog([figure, {...figure,webMedia:{}}, {...figure,sourceExternal:true}], 4)));
    assert.deepEqual(result, {documentIdentity:'doc', sequence:4, figures:[{figureId:'figure-1', figureLabel:'Figure 1',
        figureTitle:'Title', caption:'Source text', isSupplemental:false}]});
    assert.deepEqual(Array.from(catalog([], 4).figures), []);
    context.isWebMediaPage = () => true;
    assert.equal(catalog([figure], 4), null);
    context.isWebMediaPage = () => false;
    context.activeNativePdfStructure = () => ({});
    assert.equal(catalog([figure], 4), null);
});

test('jump in a partial catalog uses the actual image and rejects stale documents without reseeding', async () => {
    let jumps = 0;
    const image = {scrollIntoView: () => { jumps++; }};
    const context = {
        contentDocumentIdentity:'doc', articleStructureChangeSequence:7, currentArticleWorkspaceReadUrl: () => 'https://example.org/paper',
        figureWorkspaceInventory:[{figureId:'figure-1',imageElements:[image],captionElement:{}}],
        revealFigureSourceAncestors() {}, isFigureSourceElementVisible: () => true, setTimeout() {}
    };
    const locate = load(content, 'focusHtmlFigureWorkspaceSource', context);
    const target = {kind:'html-reading-figure', figureId:'figure-1', documentIdentity:'doc', sequence:7, url:context.currentArticleWorkspaceReadUrl()};
    assert.equal((await locate(target)).focused, true);
    for (const changed of [{documentIdentity:'other'}, {url:'https://example.org/other'}, {sequence:8}, {figureId:'missing'}]) {
        assert.equal((await locate({...target, ...changed})).focused, false);
    }
    assert.equal(jumps, 1);
});

test('a publisher link-only plate opens its own figure page and never follows unrelated links', async () => {
    const href = 'https://www.nature.com/articles/example';
    let opened = 0, scrolled = 0;
    const link = {href:href + '/figures/5', matches:() => true, querySelector:() => null,
        click() { opened++; }, scrollIntoView() { scrolled++; }};
    const context = {location:new URL(href), URL, findFigureAnalysisTarget:() => ({imageElements:[link]}),
        revealFigureSourceAncestors() {}, isFigureSourceElementVisible:() => true, setTimeout() {}};
    const locate = load(content, 'focusHtmlFigureWorkspaceSource', context);
    assert.equal((await locate({figureId:'figure-ed1'})).focused, true);
    for (const unrelated of ['https://other.example/figures/5', href + '/figures/video', href + '/data/5']) {
        link.href = unrelated;
        assert.equal((await locate({figureId:'figure-ed1'})).focused, true);
    }
    assert.equal(opened, 1);
    assert.equal(scrolled, 3);
});

test('early figure cards offer caption, preview and guarded navigation while the archive is pending', async () => {
    class Element {
        constructor(tag, cls, text) { Object.assign(this,{tag, cls, text, dataset:{}, children:[], handlers:{}, isConnected:true}); }
        classList = {toggle() {}};
        addEventListener(type, fn) { this.handlers[type] = fn; }
        appendChild(node) { this.children.push(node); }
        append(...nodes) { this.children.push(...nodes); }
    }
    const figure = {figureId:'figure-1', figureLabel:'Figure 1', figureTitle:'Header', caption:'Full caption'};
    const preview = {url:'https://example.org', figureCatalog:{documentIdentity:'doc', sequence:4, figures:[figure]}};
    const container = new Element('div');
    const actions = [];
    const context = {capturePanelContext: () => ({}), document:{getElementById: () => ({})}, renderFigureQuickNav(){},
        createWorkspaceElement: (...args) => new Element(...args), figureExpansionState:new Map(), readingFigureExpansionChoices:new Set(),
        bindFigureWorkspaceCardBody: (card, render) => { card.render = render; }, readingNavigationPreview:preview,
        focusWorkspaceSource: async target => { actions.push(target); return true; }, isCurrentPanelContext: () => true};
    const render = load(popup, 'renderReadingFigureCatalog', context);
    render(container, preview);
    const card = container.children[0], badge = card.children[0].children[0];
    assert.equal(badge.dataset.figureBadge, figure.figureId);
    assert.equal(badge.dataset.catalogDocument, 'doc');
    assert.equal(badge.dataset.catalogSequence, '4');
    card.open = true;
    card.handlers.toggle();
    assert.ok(context.figureExpansionState.get(figure.figureId));
    assert.ok(context.readingFigureExpansionChoices.has(figure.figureId));
    card.render();
    assert.equal(card.children[1].text, figure.caption);
    const event = {preventDefault(){}, stopPropagation(){}};
    await badge.handlers.click(event);
    assert.equal(actions[0].kind, 'html-reading-figure');
    context.readingNavigationPreview = null;
    await badge.handlers.click(event);
    assert.equal(actions.length, 1);
    const pdfPreview = { ...preview, pdfBookmarkPreview: true, documentHash: 'pdf-hash', documentGeneration: 2 };
    context.readingNavigationPreview = pdfPreview;
    const pdfCatalog = new Element('div');
    render(pdfCatalog, pdfPreview);
    await pdfCatalog.children[0].children[0].children[0].handlers.click(event);
    assert.deepEqual(JSON.parse(JSON.stringify(actions.at(-1))), {
        kind: 'native-pdf-preview-figure', figureId: 'figure-1',
        documentHash: 'pdf-hash', documentGeneration: 2
    });
    const empty = new Element('div');
    render(empty, {...preview, figureCatalog:{...preview.figureCatalog, figures:[]}});
    assert.match(empty.children[0].text, /暂未识别到图/u);
});

test('terminal restore timeout keeps the current HTML figure preview readable', () => {
    const status = {parentElement:{}};
    const indicator = {classList: {remove(){}, toggle(name, on) { assert.equal(on, false); }}};
    let figureRenders = 0;
    const preview = {title:'Article', figureCatalog:{figures:[{figureId:'figure-1'}]}};
    const context = {
        document:{getElementById: id => id === 'sidePanelDocumentLabel' ? status : id === 'sidePanelDocumentStatus' ? indicator : null},
        currentWorkspaceSnapshot:null, readingNavigationPreview:preview, activePanelTabContext:{pdfMode:false},
        articleInitializationState:{paused:true}, activeWorkspaceView:'figures', prepareState:'loading',
        articleReadReason: () => '正文读取超时', renderFigureWorkspaceSnapshot: () => { figureRenders++; }, updateApplyButton(){}
    };
    const fail = load(popup, 'renderArticleConnectionFailure', context);
    fail({code:'ARTICLE_PREPARATION_TIMEOUT'});
    assert.match(status.textContent, /图目录可用.*阅读记录载入超时/u);
    assert.equal(context.readingNavigationPreview, preview);
    assert.equal(figureRenders, 1);
});
