const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { functionSource } = require('./helpers/r28-full07-source');
const source = fs.readFileSync(require.resolve('../extension/popup.js'), 'utf8');

test('lower-left preview resize keeps the top-right corner fixed and rolls back a cancelled drag', () => {
  const script = fs.readFileSync(require.resolve('../extension/core/article-figure-surface.js'), 'utf8');
  const bind = vm.runInNewContext('(' + functionSource(script.replace(/^ +function /gm, 'function '),
    'bindPreviewResize') + ')', { clearTimeout });
  const rect = {right:550, top:40, width:300, height:250};
  const card = {ownerDocument:{defaultView:{innerHeight:700}}, getBoundingClientRect:() => rect, matches:() => true};
  const grip = {setPointerCapture() {}, hasPointerCapture:() => false};
  const original = {x:250, y:40};
  const surface = {el:selector => selector === 'aside' ? card : grip, position:original, root:{}};
  const saved = [];
  bind(surface, () => {}, size => saved.push([size.width, size.height]), () => {});
  const events = {button:0, isPrimary:true, pointerId:1, clientX:250, clientY:290, preventDefault() {}};
  grip.onpointerdown(events);
  grip.onpointermove({...events, clientX:210, clientY:320});
  assert.deepEqual([surface.position.x, surface.position.y, surface.size.width, surface.size.height], [210,40,340,280]);
  grip.onpointercancel({...events, type:'pointercancel'});
  assert.equal(surface.position, original);
  assert.equal(surface.size, undefined);
  assert.equal(saved.length, 0);
  grip.onkeydown({...events, key:'ArrowLeft'});
  assert.deepEqual(saved, [[316,250]]);
  assert.equal(surface.position.x + surface.size.width, rect.right);
});

test('Escape dismisses the foreground figure UI and preserves the pinned translator underneath', () => {
  const script = fs.readFileSync(require.resolve('../extension/content.js'), 'utf8');
  const surface = fs.readFileSync(require.resolve('../extension/core/article-figure-surface.js'), 'utf8');
  let closed = 0;
  const ctx = vm.createContext({gallery:{open:true}, previews:new Map(), preview:null,
    highlighter:{hideTooltip(){}}, cancelPdfPick(){}, clearReadingQuote(){}, articleChatReadingSelection:null,
    hidePreview(token) {ctx.previews.delete(token);ctx.preview = null;}, closeManualTransientUi() {closed++;}});
  ctx.BrevessArticleFigures = {handleEscape:vm.runInContext('(' +
    functionSource(surface.replace(/^ +function /gm, 'function '), 'handleEscape') + ')', ctx)};
  const keydown = vm.runInContext('(' + functionSource(script, 'handleManualKeyDown') + ')', ctx);
  const event = {key:'Escape', preventDefault() {this.prevented = true;}, stopPropagation() {}};
  keydown(event);
  assert.equal(closed, 0);
  assert.equal(event.prevented, undefined);
  ctx.gallery.open = false;
  ctx.preview = {};
  ctx.previews.set('current',ctx.preview);
  keydown(event);
  assert.equal(ctx.preview, null);
  assert.equal(event.prevented, true);
  assert.equal(closed, 0);
  keydown(event);
  assert.equal(closed, 1);
});

test('hovering an original plate ignores letterboxing and cropped-out parts of a panel', () => {
  const source = fs.readFileSync(require.resolve('../extension/core/article-figure-surface.js'), 'utf8');
  const hit = vm.runInNewContext('(' + functionSource(source.replace(/^ +function /gm, 'function '), 'hoveredPanel') + ')');
  const image = {naturalWidth:200,naturalHeight:100,getBoundingClientRect:()=>({left:10,top:0,width:200,height:200})};
  const full = {label:'B',rect:{x:0,y:0,width:1,height:1}};
  const inner = {label:'A',rect:{x:0,y:0,width:.5,height:.5},mask:{width:100,height:50,
    cuts:[{x:0,y:0,width:.1,height:.1}],hidden:[[20,10,40,30]]}};
  const at = (x,y) => hit(image,[full,inner],{clientX:x,clientY:y})?.label;
  assert.equal(at(20,20),undefined);
  assert.equal(at(20,70),'A');
  assert.equal(at(12,52),'B');
  assert.equal(at(40,65),'B');
});

test('Figure preview detects a pinned window including its native title bar at page zoom', () => {
  const surface = fs.readFileSync(require.resolve('../extension/core/article-figure-surface.js'), 'utf8');
  const source = surface.replace(/^ +function /gm, 'function ');
  const origin = functionSource(source, 'articleScreenOrigin');
  const overlap = functionSource(source, 'overFloatingWindow');
  const overlaps = vm.runInNewContext(origin + '\n(' + overlap + ')', {
    articleRect: {left:240, right:410, top:20, bottom:180},
    window: {screenX:-600, screenY:90, outerWidth:1150, outerHeight:890},
    innerWidth:390, innerHeight:400, sidebarWidth:360, sidebarScreenLeft:180,
    devicePixelRatio:3, sidebarPixelRatio:1.5
  });
  const floating = {screenX:-100, screenY:198, outerWidth:320, outerHeight:30,
    brevessSourceScreenPoint: {x:40, y:40, offsetX:85, offsetY:165}};
  assert.equal(overlaps(floating), true);
  assert.equal(overlaps({...floating, screenX:230}), false);
  assert.equal(overlaps({...floating, screenY:540}), false);
  assert.equal(overlaps({...floating, brevessSourceScreenPoint:null}), true);
  assert.equal(overlaps({...floating, screenX:230, brevessSourceScreenPoint:null}), false);
  assert.equal(overlaps({...floating, screenX:230, brevessSourceScreenPoint:{x:0,y:0,offsetX:800,offsetY:700}}), false);
});

test('whole Figure chat attachments retain a single original and include every page of a continued figure', async () => {
  const surface = fs.readFileSync(require.resolve('../extension/core/article-figure-surface.js'), 'utf8');
  const draws = [];
  const context = {fillRect() {}, scale() {}, drawImage(img,x,y) {draws.push([img.src,x,y]);}};
  const canvas = {getContext:() => context};
  const original = 'data:image/png;base64,iVBORw0KGgo=';
  const env = vm.createContext({
    addEventListener() {}, SciLLM: require('../extension/core/article-chat-attachments.js'),
    document:{createElement:() => canvas}, figureDataUrlBytes:url => Buffer.from(url.split(',')[1],'base64').length,
    Image: class {async decode() {this.naturalWidth=120; this.naturalHeight=80;}},
    encodeFigureImageVariant:() => ({dataUrl:original, mediaType:'image/png'})
  });
  new vm.Script(surface).runInContext(env);
  const read = env.BrevessArticleFigures.readWholeFigureAttachment;
  const single = await read('figure-1', {preview:async () => ({name:'Fig 1',images:[{dataUrl:original}]})}, 'doc');
  assert.equal(single.dataUrl, original);
  assert.equal(single.attachmentId, 'figure:doc:figure-1');
  assert.equal(draws.length, 0);
  const parts = {pages:[4,5], images:[{dataUrl:'front'},{dataUrl:'continued'}]};
  const continued = await read('figure-2', {attachmentImages:async () => parts}, 'doc');
  assert.deepEqual(draws, [['front',0,0],['continued',0,88]]);
  assert.deepEqual([canvas.width,canvas.height], [120,168]);
  assert.equal(continued.pages, parts.pages);
  assert.notEqual(continued.attachmentId, single.attachmentId);
});

test('Extended Data and supplemental figures retain distinct labels and source titles', () => {
  const h = load(['compactFigureDisplayNumber', 'figureSummaryPresentation', 'figureSourceCaption'], {
    SciLLM: require('../extension/core/figure-extractor.js')
  });
  assert.equal(h.compactFigureDisplayNumber({ figureLabel: 'Extended Data Fig. 1', isSupplemental: true }), 'ED1');
  assert.equal(h.compactFigureDisplayNumber({ figureLabel: 'Supplementary Figure S1', isSupplemental: true }), 'S1');
  const figureTitle = 'E. coli challenge (A) at 1.5 h. Response after recovery.';
  assert.equal(h.figureSummaryPresentation(null, { figureTitle, figureLabel: 'Figure 1', caption: 'Figure 1 Old cached caption.' }).text, figureTitle);
});

function load(names, context) {
  vm.createContext(context);
  vm.runInContext(names.map(name => functionSource(source, name)).join('\n'), context);
  return context;
}

function batchHarness() {
  const calls = [], selection = new Set();
  const button = new EventTarget();
  Object.assign(button, { dataset: { workspaceTarget: 'figures' }, setAttribute() {}, appendChild() {} });
  const context = { tabId: 3, key: 'paper', url: 'https://example.org/article' };
  const h = load(['performSidebarModuleBatch', 'setupSidebarBatchActions', 'updateFigureSelection'], {
    AbortController, crypto: require('node:crypto').webcrypto,
    activePanelTabContext: { ...context, activated: true },
    currentWorkspaceSnapshot: { documentId: 'paper', documentHash: 'hash' },
    preparedDocumentState: null, analysisMode: 'llm', figureSelectedIds: selection, figureSelectionAnchor: '',
    capturePanelContext: () => context, sidebarBatchKey: () => 'figures', sidebarTaskDocumentId: () => 'paper',
    sidebarBatchIntents: new Map(), sidebarRuntimeTasks: { get: () => null },
    isCurrentPanelContext: () => true, renderSidebarBatchActions() {}, pollSidebarRuntimeTasks: async () => {},
    syncFigureSelectionUi() {}, showStatus: message => { throw new Error(message); },
    document: { querySelectorAll: () => [button], createElement: () => ({ setAttribute() {} }) },
    runFigureAnalysis: async options => { calls.push({ ...options, ids: [...selection] }); }
  });
  h.setupSidebarBatchActions();
  return { h, button, calls, selection };
}

test('bottom figure double click honours Cmd multi-selection and the unselected fallback', async () => {
  const { h, button, calls, selection } = batchHarness();
  const figures = ['f1', 'f2', 'f3', 'f4'].map(figureId => ({ figureId }));
  h.updateFigureSelection('f1', { metaKey: true }, figures);
  h.updateFigureSelection('f3', { metaKey: true }, figures);
  button.dispatchEvent(new Event('dblclick', { cancelable: true }));
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(calls[0].allFigures, false);
  assert.deepEqual(calls[0].ids, ['f1', 'f3']);
  selection.clear();
  button.dispatchEvent(new Event('dblclick', { cancelable: true }));
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(calls[1].allFigures, true);
});

test('Shift+Enter uses the same scope as Ctrl/Shift range selection', async () => {
  const { h, button, calls } = batchHarness();
  const figures = ['f1', 'f2', 'f3', 'f4'].map(figureId => ({ figureId }));
  h.updateFigureSelection('f2', { ctrlKey: true }, figures);
  h.updateFigureSelection('f3', { shiftKey: true }, figures);
  const event = new Event('keydown', { cancelable: true });
  Object.assign(event, { key: 'Enter', shiftKey: true });
  button.dispatchEvent(event);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(calls[0].allFigures, false);
  assert.deepEqual(calls[0].ids, ['f2', 'f3']);
});

test('batch request keeps the selected IDs captured before an async input-mode dialog', async () => {
  const requests = [], statuses = [];
  const selection = new Set(['figure-1', 'figure-3']);
  const context = { tabId: 3, key: 'paper', url: 'https://example.org/article' };
  const h = load(['runFigureAnalysis'], {
    window: new EventTarget(), chrome: { runtime: {} }, figureSelectedIds: selection, activePanelTabContext:context,
    waitForAnalysisPreparationResume: async () => {},
    currentWorkspaceSnapshot: { documentHash: 'paper-hash', figures: { figures: [1, 2, 3, 4].map(n => ({ figureId: 'figure-' + n })) } },
    sidebarBatchIntents: new Map(), sidebarBatchKey: () => 'figures', capturePanelContext: () => context,
    queryPanelTargetTab: async () => ({ id: 3 }), figureTaskGeneration: 1,
    isCurrentPanelContext: () => true, isCurrentFigureTask: () => true, isSidebarOperationStopping: () => false,
    requestFigureInputModeChoice: async options => {
      assert.equal(options.figureLabel, '所选 2 张 Figure');
      selection.clear(); selection.add('figure-4');
      return 'caption_context';
    },
    figureAnalysisState: {}, updateFigureButton() {}, showStatus: message => statuses.push(message),
    refreshFigureAnalysisProgress: async () => null,
    waitForFigureSourceResume: async () => {}, startFigureProgressPolling() {}, stopFigureProgressPolling() {},
    observeStoppedFigureNativeRequest: async () => {}, acceptSidebarRuntimeTask() {},
    refreshArticleWorkspace: async () => {}, persistCurrentArticleArchive: async () => ({ saved: { saved: true } }),
    figureBulkAwaitRead: value => value, formatEffectiveRoute: message => message,
    SciLLM: { formatFigureBulkSourceSummary: () => '' },
    sendTabMessage: async (_tab, request) => {
      requests.push(request);
      return { success: true, analyzedCount: 2, totalCount: 2, failedCount: 0 };
    }
  });
  await h.runFigureAnalysis({ operationId: 'selected-test' });
  assert.equal(requests.length, 1, statuses.join('\n'));
  assert.deepEqual(Array.from(requests[0].figureIds), ['figure-1', 'figure-3']);
  assert.equal(requests[0].documentHash, 'paper-hash');
  assert.notEqual(requests[0].allFigures, true);
  assert.equal(h.figureAnalysisState.completedFigures, 2, statuses.join('\n'));
});

const titleHarness = () => load(['figureSourceCaption', 'figureSummaryPresentation'], {
  SciLLM: require('../extension/core/figure-extractor.js')
});

test('initial figure names use the source title without the panel legend or a pending Chinese summary', () => {
  const h = titleHarness();
  const title = 'Neuron-released α-synuclein is engulfed by microglia in vivo.';
  const value = h.figureSummaryPresentation(null, {
    figureLabel: 'Figure 1', caption: 'Fig. 1: ' + title + ' a, b Mice injected with AAV9.'
  });
  assert.equal(value.text, title);
  assert.equal(value.source, 'figureTitle');
  assert.equal(h.figureSummaryPresentation(null, { figureLabel: 'Figure 2', caption: '' }).text, '暂无图标题');
});

test('source-title fallback preserves human names, deliberate blanks and existing Chinese conclusions', () => {
  const h = titleHarness(), figure = { title: 'Original figure title' };
  assert.equal(h.figureSummaryPresentation(null, figure, { displayName: { humanReviewed: true, value: '我的图名' } }).text, '我的图名');
  assert.equal(h.figureSummaryPresentation(null, figure, { displayName: { humanReviewed: true, value: '' } }).state, 'cleared');
  assert.equal(h.figureSummaryPresentation({ coreConclusion: '微胶质细胞清除 α-synuclein' }, figure).text, '微胶质细胞清除 α-synuclein');
  assert.equal(h.figureSummaryPresentation(null, figure).text, 'Original figure title');
});

test('a completed Chinese conclusion replaces a publisher heading and a panel-only placeholder', () => {
  const h = titleHarness();
  const figure = { figureTitle: 'Optical response curves', figureTitleSource: 'heading' };
  const result = { coreConclusion: '这是模型结论' };
  assert.equal(h.figureSummaryPresentation(result, figure).text, result.coreConclusion);
  assert.equal(h.figureSummaryPresentation(result, { figureTitleSource: 'panel-legend' }, {overview: []}).text, result.coreConclusion);
  assert.equal(h.figureSummaryPresentation({figureTitleZh: '光响应曲线'}, figure).text, '光响应曲线');
  assert.equal(h.figureSummaryPresentation(result, figure, {displayName: {value: '我的命名', humanReviewed: true}}).text, '我的命名');
});
