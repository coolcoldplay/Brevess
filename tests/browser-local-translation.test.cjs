const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const vm = require('node:vm');
const local = require('../extension/core/local-translator.js');

const extension = path.resolve(__dirname, '../extension');
const sentence = 'The first sample absorbed more light than the second sample.';
const translated = '第一个样品比第二个样品吸收了更多的光。';

test('each independent full-page entry loads the local engine before it installs the controller', async () => {
  const manifest = JSON.parse(await fs.readFile(path.join(extension, 'manifest.json'), 'utf8'));
  const entries = manifest.content_scripts.filter(group => group.js.includes('bilingual-translation-content.js')).map(group => group.js);
  const required = ['core/translation-checkpoint.js', 'core/translation-glossary.js', 'core/browser-translation-bridge.js', 'core/local-translator.js',
    'core/bilingual-translation-controller.js', 'bilingual-translation-content.js'];
  for (const file of ['core/tab-messenger.js','core/page-tools.js']) {
    const script = await fs.readFile(path.join(extension, file), 'utf8');
    const end = script.indexOf("'bilingual-translation-content.js'");
    const start = script.lastIndexOf("'core/translation-checkpoint.js'", end);
    assert.ok(start >= 0 && end > start, file);
    entries.push([...script.slice(start, end + "'bilingual-translation-content.js'".length).matchAll(/'([^']+\.js)'/gu)].map(match=>match[1]));
  }
  for (const files of entries) assert.deepEqual(files.filter(name => required.includes(name)), required);
});

test('first use keeps the actual browser download, initialization and slow paragraph alive', async () => {
  const events = [], pause = ms => new Promise(resolve => setTimeout(resolve, ms));
  let creations = 0;
  const provider = local.createProvider({Translator:{
    availability: async () => {await pause(200); return 'downloadable';},
    async create({monitor}) {
      creations++;
      monitor({addEventListener(type, listener) {listener({loaded:0.35, total:1});}});
      await pause(475);
      return {async translate() {await pause(1815); return translated;}, destroy() {}};
    }
  }, onState:value => events.push(value)});
  try {
    assert.equal(await provider.availability(), 'downloadable');
    await provider.initialize();
    assert.equal(await provider.translate(sentence), translated);
    assert.equal(await provider.translate(sentence), translated);
    assert.equal(creations, 1);
    assert.equal(provider.getState().implementation, 'browser');
    assert.ok(events.some(e => e.phase === 'downloading' && e.progress === 0.35));
  } finally { provider.destroy(); }
});

test('a slow advisory capability check cannot fail a demand whose native session is being prepared', async () => {
  const provider = local.createProvider({capabilityTimeoutMs:10, Translator:{
    availability: (() => {let probes = 0; return () => ++probes === 1 ? 'available' : new Promise(() => {});})(),
    async create() {
      await new Promise(resolve => setTimeout(resolve, 40));
      return {translate:async () => translated};
    }
  }});
  try {
    await provider.availability();
    const init = provider.initialize();
    assert.equal(await provider.availability(), 'available');
    await init;
    assert.equal(await provider.translate(sentence), translated);
  } finally { provider.destroy(); }
});

test('an extension PDF reader can translate while its background port is still waking', async () => {
  const origin = 'chrome-extension://test-extension/';
  const runtime = {id:'test-extension', connect() {}, getURL:name => origin + name};
  const context = vm.createContext({
    location:new URL(origin + 'pdf-reader.html?source=paper.pdf'), chrome:{runtime}, isSecureContext:true,
    setTimeout, clearTimeout, AbortController, DOMException,
    BrevessTranslationCheckpoint:require('../extension/core/translation-checkpoint.js'),
    BrevessTranslationGlossary:require('../extension/core/translation-glossary.js')
  });
  vm.runInContext(await fs.readFile(path.join(extension, 'core/local-translator.js'), 'utf8'), context);
  let portRequests = 0;
  const blocked = () => { portRequests++; return new Promise(() => {}); };
  const provider = context.BrevessLocalTranslator.createProvider({capabilityTimeoutMs:50,
    Translator:{availability:async () => 'available', create:async () => ({translate:async () => translated})},
    browserBridge:{client:() => ({availability:blocked, create:blocked})}});
  try {
    assert.equal(await provider.availability(), 'available');
    await provider.initialize();
    assert.equal(await provider.translate(sentence), translated);
    assert.equal(portRequests, 0);
  } finally { provider.destroy(); }
});

test('missing and broken native engines return their real failure and can be retried', async () => {
  const missing = local.createProvider({Translator:{}});
  assert.equal(await missing.availability(), 'unavailable');
  await assert.rejects(missing.initialize(), {code:'API_UNAVAILABLE'});
  let healthy = false;
  const provider = local.createProvider({Translator:{availability:() => 'available', create() {
    if (!healthy) throw new DOMException('Unable to create translator for the given source and target language.', 'NotSupportedError');
    return {translate:async () => translated};
  }}});
  try {
    await assert.rejects(provider.initialize(), {code:'NATIVE_PAIR_REJECTED'});
    healthy = true;
    await provider.initialize();
    assert.equal(await provider.translate(sentence), translated);
  } finally { provider.destroy(); }
});

function testRuntime() {
  const event = () => { const set = new Set(); return {addListener(fn) {set.add(fn);}, fire(...args) {for (const fn of set) fn(...args);}}; };
  const runtime = {id:'test-extension', onConnect:event(), connect({name}) {
    const front = {name,onMessage:event(),onDisconnect:event()}, back = {name, onMessage:event(),onDisconnect:event(),
      sender:{id:runtime.id, tab:{id:3}, frameId:0, url:'https://journal.example/article'}};
    let closed = false;
    front.disconnect = back.disconnect = () => {
      if (closed) return; closed = true; front.onDisconnect.fire(); back.onDisconnect.fire();
    };
    front.postMessage = message => {if (!closed) queueMicrotask(() => back.onMessage.fire(message));};
    back.postMessage = message => {if (!closed) queueMicrotask(() => front.onMessage.fire(message));};
    runtime.onConnect.fire(back);
    return front;
  }};
  return runtime;
}
test('an extension reader reuses the native browser session, receives progress and cancels pending work on disconnect', async () => {
  const bridge = require('../extension/core/browser-translation-bridge.js'), runtime = testRuntime();
  let destroyed = 0, calls = 0, started;
  const running = new Promise(resolve => {started = resolve;});
  bridge.install(runtime,{availability:async () => 'downloadable', async create({monitor}) {
    monitor({addEventListener(type, listener) {listener({loaded:0.5,total:1});}});
    return {async translate(text,{signal}) {calls++; if (text === sentence) return translated;
      started(); return new Promise((_,reject) => signal.addEventListener('abort', () => reject(new DOMException('cancel','AbortError'))));},
      destroy() {destroyed++;}};
  }});
  const client=bridge.client(runtime), pair={sourceLanguage:'en',targetLanguage:'zh'}, progress=[];
  assert.equal(await client.availability(pair),'downloadable');
  const session=await client.create({...pair,monitor:m=>m.addEventListener('downloadprogress',e=>progress.push(e.loaded))});
  assert.equal(session.implementation,'browser-extension');
  assert.deepEqual(progress,[0.5]);
  assert.equal(await session.translate(sentence), translated);
  const unfinished=session.translate('Another sentence.');
  await running;
  session.destroy();
  await assert.rejects(unfinished,{name:'InvalidStateError'});
  assert.equal(calls,2); assert.equal(destroyed,1);
});

test('an ionic charge keeps the element symbol attached when translating', async () => {
  const calls = [];
  const provider = local.createProvider({Translator:{availability:async () => 'available', create:async () => ({
    translate: async text => { calls.push(text); return text.replace('Detection of', '检测').replace(' ions', '离子'); }
  })}});
  const text = 'Detection of Mg2+ ions';
  const offset = text.indexOf('2+');
  await provider.initialize();
  const value = await provider.translate(text, {scientificContext:[{script:'sup', text:'2+', displayText:'²⁺', sourceStart:offset, sourceEnd:offset + 2}]});
  assert.match(value, /Mg²⁺/u);
  assert.ok(calls.every(input => !input.includes('Mg')));
  provider.destroy();
});

test('a non-secure article retains the same glossary revision as a secure extension page', async () => {
  const {webcrypto} = require('node:crypto');
  const glossary = require('../extension/core/translation-glossary.js');
  const memory = [{abbreviation:'SEM', fullName:'scanning electron microscopy', meaningZh:'扫描电子显微镜'}];
  const requests = [];
  const context = vm.createContext({location:{protocol:'http:'}, chrome:{runtime:{async sendMessage(message) {
    requests.push(message);
    const [source, target] = message.glossaryDirection.split('-');
    const signature = await glossary.signature(glossary.compile(memory, source === 'zh'), source, target, webcrypto);
    return {success:true, data:{memory, signature}};
  }}}});
  vm.runInContext(await fs.readFile(path.join(extension, 'core/translation-glossary.js'), 'utf8'), context);
  for (const [source, target] of [['en','zh'], ['zh','en']]) {
    const index = await context.BrevessTranslationGlossary.read(source === 'zh');
    const signature = await context.BrevessTranslationGlossary.signature(index, source, target);
    assert.equal(signature, await glossary.signature(glossary.compile(memory, source === 'zh'), source, target, webcrypto));
  }
  assert.deepEqual(requests.map(message => message.glossaryDirection), ['en-zh', 'zh-en']);
});

test('Safari toolbar translation is bound to the opening document and to its own popup', async () => {
  const origin = 'safari-web-extension://example/';
  let listener, toggles = 0;
  const context = vm.createContext({location:{protocol:'https:'}, document:{title:'Optics'},
    chrome:{runtime:{id:'installed',getURL:file=>origin + file,onMessage:{addListener:fn=>{listener=fn;}}}},
    __brevessBilingualTranslation:{getState:()=>({url:'https://example.org/a',pageId:'current',enabled:false}),
      setEnabled:enabled=>{toggles++; return {enabled};}}});
  vm.runInContext('window=globalThis; window.top=window', context);
  vm.runInContext(await fs.readFile(path.join(extension, 'core/safari-local-reader.js'), 'utf8'), context);
  const own = {id:'installed',url:origin + 'action-popup.html'};
  const command = {type:'BREVESS_SAFARI_LOCAL_READING',action:'toggle',owner:{url:'https://example.org/a',pageId:'current'}};
  assert.equal(listener(command, {id:'installed',url:'https://example.org/a'}, ()=>{}), false);
  assert.equal(listener(command, {...own,id:'some-other-extension'}, ()=>{}), false);
  const stale = await new Promise(resolve=>listener({...command,owner:{...command.owner,pageId:'old'}}, own, resolve));
  assert.equal(stale.success, false);
  assert.equal(toggles, 0);
  assert.equal((await new Promise(resolve=>listener(command, own, resolve))).data.enabled, true);
  assert.equal(toggles, 1);
});

test('mounting the first reader preserves a live paragraph operation only in the same document', async () => {
  const source = await fs.readFile(path.join(extension, 'content.js'), 'utf8');
  const initialize = source.slice(source.indexOf('function firstReaderTranslationBinding()'), source.indexOf('let mechanismDrawingHost'));
  const url = 'https://example.org/current';
  const binding = {pageId:'paragraph-page',documentIdentity:'paragraph-page',navigationIdentity:url,workspaceLifecycle:3};
  function owner({previous=false, observer, live=binding} = {}) {
    return vm.runInNewContext(initialize + '\n[contentDocumentIdentity, initialTranslationBinding?.workspaceLifecycle]', {
      takingOverReadingDocument:previous, contentNavigationIdentity:()=>url, crypto:{randomUUID:()=>'new-owner'},
      __brevessLocalTranslationTaskNotifications:observer, __brevessBilingualTranslation:{captureDocumentBinding:()=>live}
    });
  }
  assert.deepEqual(Array.from(owner()), ['paragraph-page',3]);
  for (const input of [{previous:true},{observer:{}},{live:null},{live:{...binding,navigationIdentity:url+'/changed'}},
    {live:{...binding,documentIdentity:'old-reader'}}]) assert.equal(owner(input)[0], 'new-owner');
});

test('the first PDF shortcut after opening a file keeps its new paragraph connected', async () => {
  const source = await fs.readFile(path.join(extension,'bilingual-translation-content.js'),'utf8');
  const handler = source.slice(source.indexOf('function onKeyUp(event)'),source.indexOf('function onMessage(message'));
  const span = {isConnected:true,closest:()=>true};
  let projected, stale = true, received;
  const checkNavigation = () => { if (stale && projected) projected.isConnected=false; stale=false; };
  const context = vm.createContext({standaloneTranslationAllowed:()=>true, refreshHoveredSource(){}, resetShortcut(){},
    hoveredSource:span,altSource:span,editingEvent:()=>false,requestTranslationPersistence(){},checkNavigation,
    view:{__brevessPdfBilingualReading:{async openParagraph() { return projected = {isConnected:true}; }}},
    toggleParagraph:node=>{checkNavigation();if (node.isConnected) received=node;}});
  vm.runInContext(handler,context);
  context.onKeyUp({key:'Alt',isTrusted:true,preventDefault(){}});
  await new Promise(resolve=>setImmediate(resolve));
  assert.ok(projected?.isConnected);
  assert.equal(received,projected);
});

test('visible local paragraphs start before a long scan finishes while the full range stays open', async () => {
  const script = await fs.readFile(path.join(extension, 'bilingual-translation-content.js'), 'utf8');
  const handler = script.slice(script.indexOf('function publishEntries()'), script.indexOf('function forget(record)'));
  for (const mode of ['local','global']) {
    const rows = [], progress = [];
    const context = vm.createContext({
      provider:{getState:() => ({mode})}, scans:new Map([['body',true]]), scanTimer:null, scope:null,
      pageTask:{taskId:'one'}, state:{enabled:true}, records:new Map([['visible',{id:'visible',text:sentence}]]),
      controller:{setEntries:entries => rows.push(Array.from(entries, entry => entry.id))},
      update:value => progress.push(value), scopeProgress:() => ({}), maybeFinishPageTask() {}
    });
    vm.runInContext(handler,context);
    context.publishEntries();
    assert.deepEqual(rows,mode === 'local' ? [['visible']] : []);
    assert.equal(context.scope,null);
    assert.equal(progress.length,0);
    context.scans.clear();
    context.records.set('later',{id:'later',text:'Another source paragraph.'});
    context.publishEntries();
    assert.deepEqual(rows.at(-1),['visible','later']);
    assert.equal(context.scope.size,2);
    assert.equal(progress[0].rangeFrozen,true);
  }
});

test('removing a publisher placeholder retires it from local progress and preserves a remote request scope', async () => {
  const source = await fs.readFile(path.join(extension, 'bilingual-translation-content.js'), 'utf8');
  const handler = source.slice(source.indexOf('function pruneDetached()'), source.indexOf('function sourceMutations('));
  for (const mode of ['local', 'global']) {
    const connected = {isConnected: true};
    const records = new Map([
      ['paragraph', {id: 'paragraph', element: connected, anchor: connected}],
      ['placeholder', {id: 'placeholder', element: {isConnected: false}, anchor: connected}]
    ]);
    const scope = new Map([['paragraph', 'Original paragraph'], ['placeholder', 'Loading metrics']]);
    const context = vm.createContext({
      records, scope, provider: {getState: () => ({mode})}, state: {enabled: true},
      selectedSources: new Set(), forget: record => records.delete(record.id), queuePublish() {}
    });
    vm.runInContext(handler, context);
    context.pruneDetached();
    assert.deepEqual([...records.keys()], ['paragraph']);
    assert.equal(scope.has('paragraph'), true);
    assert.equal(scope.has('placeholder'), mode !== 'local');
  }
});

test('upgrading a stored paragraph keeps manual edits and prevents an older writer replacing fresh native output', async () => {
  const api = require('../extension/core/translation-checkpoint.js'), data = {};
  const store = api.createStore({storage:{async get(key) {return {[key]:data[key]};}, async set(rows) {Object.assign(data,rows);}}});
  const doc = {url:'https://paper.example/article'}, sig = api.LOCAL_SIGNATURE;
  const old = {sourceKey:'p1', sourceText:sentence, translatedText:'旧译文', sourceLanguage:'en', targetLanguage:'zh',
    confirmed:true, engineSignature:sig, sourceStart:0, sourceEnd:sentence.length};
  const edited = {...old,sourceKey:'p2',manuallyEdited:true};
  await store.write(doc,sig,[old,edited],{expectedRevision:0});
  const native = {...old,translatedText:translated,sourceEnd:20,localEngine:'browser'};
  let saved = await store.write(doc,sig,[native,{...native,sourceKey:'p2'}],{expectedRevision:1});
  assert.equal(saved.translations[0].localEngine,'browser');
  assert.equal(saved.translations[0].sourceEnd,20);
  assert.equal(saved.translations[1].translatedText,'旧译文');
  saved=await store.write(doc,sig,[old],{expectedRevision:2});
  assert.equal(saved.translations[0].translatedText,translated);
});


test('an early PDF translation request resumes once, and stops on cancellation or source change', async () => {
  const script = await fs.readFile(path.join(extension, 'bilingual-translation-content.js'), 'utf8');
  const queue = script.slice(script.indexOf('function clearPendingPdfActivation()'), script.indexOf('async function activate(mode)'));
  const ready = script.slice(script.indexOf('function cancelPendingPdfActivation()'), script.indexOf('if (isPdfReader) onPdfReady();'));
  const state = {}, starts = [], timers = new Map();
  let textReady = false, serial = 0;
  const reader = {hasSource:true, open:() => textReady};
  const context = vm.createContext({
    view:{__brevessNativePdfDocument:{structure:{documentHash:'paper'},documentGeneration:1},
      __brevessPdfBilingualReading:reader,
      setTimeout:fn => {timers.set(++serial,fn); return serial;}, clearTimeout:id => timers.delete(id)},
    getState:() => state, update:patch => Object.assign(state,patch), activate:mode => starts.push(mode),
    checkNavigation() {}, preloadForReader() {}, restoreCurrentDocument() {}
  });
  vm.runInContext('let pendingPdfActivation=null, preparedPdfGeneration; function stop(){clearPendingPdfActivation();update({enabled:false,phase:"idle"})}\n'+queue+ready,context);
  context.queuePdfActivation('page', reader);
  context.onPdfReady();
  assert.equal(state.phase,'preparing-document');
  assert.equal(timers.size,1);
  context.queuePdfActivation('page', reader);
  assert.equal(timers.size,1);
  textReady=true;
  context.onPdfReady(); context.onPdfReady();
  assert.deepEqual(starts,['page']);
  assert.equal(timers.size,0);
  for (const cancel of ['stop','cancelPendingPdfActivation']) {
    textReady=false;
    context.queuePdfActivation('page', reader);
    context[cancel]();
    textReady=true; context.onPdfReady();
    assert.equal(starts.length,1);
    assert.equal(timers.size,0);
  }
  context.queuePdfActivation('page', reader);
  context.onPdfError({detail:{documentGeneration:2,message:'older error'}});
  assert.equal(state.phase,'preparing-document');
  context.onPdfError({detail:{documentGeneration:1,message:'encrypted file'}});
  assert.equal(state.errorCode,'PDF_TEXT_NOT_READY');
  assert.match(state.error,/encrypted file/);
});


test('sidebar progress follows the selected local PDF through replaceState and ignores stale or foreign senders', async () => {
  const script = await fs.readFile(path.join(extension,'popup.js'),'utf8');
  const handler = script.slice(script.indexOf('function receiveBilingualTranslationState('),script.indexOf('let publisherReaderLayoutState'));
  const owner = script.slice(script.indexOf('function isCurrentPdfReaderNoticeSender('),script.indexOf('async function recordCurrentArticleNotification'));
  const reader = 'chrome-extension://own/pdf-reader.html', currentUrl = reader+'?source=current';
  const sender = {id:'own',url:reader,frameId:0,documentId:'document',tab:{id:73}};
  const initial = {pageId:'page',phase:'translating'};
  const message = {type:'BREVESS_TRANSLATION_STATE',state:{...initial,url:currentUrl,phase:'complete',completed:33,total:33}};
  const context = vm.createContext({SciLLM:{normalizeTabDocumentUrl:s=>s||''},chrome:{runtime:{id:'own',getURL:p=>'chrome-extension://own/'+p}},
    activePanelTabContext:{activated:true,pdfMode:true,tabId:73,browserDocumentId:'document',url:currentUrl},
    bilingualTranslationState:initial,renderBilingualTranslationToggle() {}});
  vm.runInContext(owner+'\n'+handler,context);
  for (const changed of [{frameId:2},{documentId:'replaced'},{tab:{id:75}},{id:'other'},{url:'https://example.org/unrelated'}]) {
    context.receiveBilingualTranslationState(message,{...sender,...changed});
    assert.equal(context.bilingualTranslationState,initial);
  }
  context.receiveBilingualTranslationState({...message,state:{...message.state,url:reader+'?source=older'}},sender);
  assert.equal(context.bilingualTranslationState,initial);
  context.receiveBilingualTranslationState(message,sender);
  assert.equal(context.bilingualTranslationState,message.state);
});


test('local page translation overlaps a durable save and isolates an oversized formula', async () => {
  const {createController} = require('../extension/core/bilingual-translation-controller.js');
  const calls = [];
  let releaseSave, nextTranslated;
  const heldSave = new Promise(resolve => { releaseSave = resolve; });
  const reachedLast = new Promise(resolve => { nextTranslated = resolve; });
  const provider = {
    getState: () => ({mode:'local'}), initialize: async () => {}, destroy() {},
    async translate(source) {
      calls.push(source);
      if (source === 'oversize') throw Object.assign(new Error(), {code:'TOKEN_BUDGET_EXCEEDED'});
      if (source === 'last') nextTranslated();
      return '译文';
    }
  };
  const controller = createController({provider, autoRecovery:true,
    onResult: entry => entry.text === 'first' ? heldSave : undefined});
  try {
    controller.setEntries(['first','oversize','last'].map(text => ({id:text,text,automaticRecovery:true})));
    await controller.start();
    await reachedLast;
    assert.deepEqual(calls,['first','oversize','last']);
    assert.equal(controller.getState().saving,1);
    assert.equal(controller.getState().failed,1);
  } finally {
    releaseSave();
    controller.destroy();
  }
});

test('viewport updates leave an unsaved translation in place until saving is retried', async () => {
  const {createController} = require('../extension/core/bilingual-translation-controller.js');
  let saves = 0, translations = 0;
  const provider = {getState: () => ({mode:'local'}), initialize: async () => {}, destroy() {},
    async translate() { translations++; return translated; }};
  const controller = createController({provider, onResult() {
    if (++saves === 1) throw new Error('Storage unavailable');
  }});
  const record = {id:'paragraph', text:sentence};
  try {
    controller.setEntries([record]);
    await controller.start();
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(controller.getState().saveFailed, 1);
    controller.setEntries([{...record, priority:1, confirmedTranslation:translated}]);
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(saves, 1);
    await controller.resume({retryFailed:true});
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(saves, 2);
    assert.equal(translations, 1);
  } finally { controller.destroy(); }
});

test('hash-prefixed catalogue identifiers survive native translation verbatim', async () => {
  const inputs = [];
  const provider = local.createProvider({Translator: {
    availability: async () => 'available',
    create: async () => ({async translate(text) {
      inputs.push(text);
      if (text.includes('#')) throw new DOMException('Native input rejected', 'UnknownError');
      return '已比较两种纸张 ' + (text.match(/BRVTERM\d+Q/gu) || []).join(' 和 ');
    }})
  }});
  try {
    await provider.initialize();
    const result = await provider.translate('The papers (#AB-123, # 456.7 and #blue-grey) were compared.');
    assert.equal(result, '已比较两种纸张 #AB-123 和 # 456.7 和 #blue-grey');
    assert.equal(inputs.length, 1);
  } finally { provider.destroy(); }
});

for (const name of ['QuotaExceededError', 'UnknownError']) test(name + ' splits a rejected native input and keeps its successful translation', async () => {
  const accepted = [], rejected = [];
  const provider = local.createProvider({Translator: {
    availability: async () => 'available',
    create: async () => ({async translate(text) {
      if (text.length > 150) {
        rejected.push(text);
        throw new DOMException('Native input rejected', name);
      }
      accepted.push(text);
      return translated;
    }})
  }});
  try {
    await provider.initialize();
    const input = Array.from({length: 9}, (_, i) => sentence.replace('sample', 'sample ' + String.fromCharCode(65 + i))).join(' ');
    const value = await provider.translate(input);
    assert.ok(rejected.length && accepted.length > 1);
    assert.ok(accepted.every(text => text.length <= 150));
    const count = accepted.length;
    assert.equal(await provider.translate(input), value);
    assert.equal(accepted.length, count);
  } finally { provider.destroy(); }
});

test('a temporary save error resolves automatically without translating the paragraph twice', async () => {
  const {createController} = require('../extension/core/bilingual-translation-controller.js');
  let writes = 0, translations = 0;
  const provider = {getState: () => ({mode:'local'}), initialize: async () => {}, destroy() {},
    async translate() { translations++; return translated; }};
  const controller = createController({provider, autoRecovery:true, onResult() {
    if (++writes === 1) throw Object.assign(new Error('Temporary write failure'), {code:'TRANSLATION_CHECKPOINT_SAVE_FAILED'});
  }});
  try {
    controller.setEntries([{id:'p', text:sentence}]);
    await controller.start();
    for (let i = 0; i < 60 && writes < 2; i++) await new Promise(resolve => setTimeout(resolve, 50));
    assert.equal(writes, 2);
    assert.equal(translations, 1);
    assert.equal(controller.getState().saveFailed, 0);
  } finally { controller.destroy(); }
});

test('Alt on an open page wins over obsolete document handlers, shows only relevant progress and toggles off', async t => {
  const { chromium } = require('playwright');
  const browser = await chromium.launch({channel:process.env.BREVESS_TEST_BROWSER || 'chromium'});
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(5000);
  await page.route('https://reader.test/**', route => route.fulfill({contentType:'text/html;charset=utf-8',
    body:'<article><p id="p">'+sentence+'</p></article><div data-sci-plugin-ui data-brevess-translation-ui class="sci-translation-notice">obsolete</div>'}));
  await page.goto('https://reader.test/article');
  await page.evaluate(value => {
    window.stolen = 0;
    document.addEventListener('keyup', event => {
      if (event.key === 'Alt' && !event.defaultPrevented) {event.preventDefault(); window.stolen++;}
    }, true);
    Object.defineProperty(window,'Translator',{value:{availability:async()=>'available',create:async()=>{
      await new Promise(resolve => {window.unlock = resolve;});
      return {translate:async()=>value,destroy(){}};
    }}});
  },translated);
  for (const script of ['core/translation-source.js','core/translation-checkpoint.js','core/translation-glossary.js',
    'core/local-translator.js','core/bilingual-translation-controller.js','bilingual-translation-content.js']) {
    await page.addScriptTag({path:path.join(extension,script)});
  }
  await page.addStyleTag({path:path.join(extension,'bilingual-translation.css')});
  await page.evaluate(()=>{window.tx=BrevessBilingualTranslationContent.createPageTranslator({document});});
  await page.locator('#p').hover();
  await page.keyboard.press('Alt');
  const notice = page.locator('.sci-translation-notice[data-scope=paragraph]');
  await notice.waitFor();
  assert.equal(await notice.locator('button:visible').count(),1);
  assert.equal(await page.locator('.sci-translation-notice').count(),1);
  await page.evaluate(()=>window.unlock());
  const output = page.locator('.sci-bilingual-translation');
  await output.waitFor();
  assert.equal(await output.textContent(),translated);
  await notice.waitFor({state:'hidden'});
  await page.locator('#p').hover();
  await page.keyboard.press('Alt');
  await output.waitFor({state:'hidden'});
  assert.equal(await page.evaluate(()=>window.stolen),0);
});
