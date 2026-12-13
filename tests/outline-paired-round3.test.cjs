const test = require('node:test');
const assert = require('node:assert/strict');
require('../extension/core/article-workspace.js');
require('../extension/core/cross-format-anchors.js');
const {paperOutlineFingerprints, readSavedOutlineHints} = require('../extension/core/paper-reading.js');
const {extractPdfArticleDoiEvidence} = require('../extension/core/pdf-bibliography.js');
const {createBackgroundRouter} = require('../extension/core/background-router.js');
const {buildPdfSemanticIndex} = require('../extension/core/pdf-semantic-index.js');
const {createPdfSemanticCompatibilityAdapter} = require('../extension/core/pdf-semantic-compat.js');

const documentHash = 'b'.repeat(64), sourceHash = 'a'.repeat(64), doi = '10.1234/article.22';
const a = 'The first complete paragraph contains sufficiently many distinct characters to protect against a loose match.';
const b = 'A second corresponding paragraph provides further evidence that both documents report the same work.';
const c = 'This sentence is followed by an unexpected extra space.';
const d = 'The rest of this paragraph belongs to the same argument.';
const e = 'The fourth paragraph explains the outcome of the study using a separate example as a useful comparison.';
const f = 'The fifth paragraph introduces other independent considerations about the limitations of data provided.';
const published = [a, b, c + ' ' + d, e, f];
const rows = published.map(text => ({text}));
const keys = paperOutlineFingerprints(rows);
const hints = {documentHash, sourceHash, keys};
const page = (text, pageNumber = 1) => ({text, pageNumber, pageWidth:600, pageHeight:800});
const input = {documentHash, revision:1, pages:[page([a,b,c,d,e + '\n' + f].join('\n\n'))]};
const assisted = (outlineHints = hints, source = input) => buildPdfSemanticIndex({...source, outlineHints});

test('two complete publisher matches unlock a unique join and a line-boundary split with PDF-only provenance', () => {
  const baseline = buildPdfSemanticIndex(input), index = assisted();
  assert.deepEqual(index.paragraphs.map(p => p.normalizedText), published);
  assert.deepEqual(index.layoutDiagnostics.outlineAdjustments.map(r => r.kind), ['join', 'split']);
  assert.notEqual(index.cacheKey, baseline.cacheKey);
  assert.equal(index.paragraphs[0].paragraphId, baseline.paragraphs[0].paragraphId);
  assert.equal(index.mappings[0].rawText, input.pages[0].text);
  assert.equal(JSON.stringify(index).includes(sourceHash), false);
  assert.equal(JSON.stringify(index).includes(keys[0]), false);
});

test('a verified cross-page join still focuses the original pages and rejects altered quotes', () => {
  const pages = [page([a,b,c].join('\n\n')), page(d, 2)];
  const index = assisted(hints, {...input, pages});
  const identity = {documentHash, documentId:'sha256:' + documentHash, adapterId:'pdf-native',
    revision:1, documentGeneration:1, pageCount:2};
  const structure = {...identity, version:'1.0.0-pdf-native', nodes:[],
    pages:pages.map(({pageNumber}) => ({pageNumber})),
    paragraphs:pages.map(({text,pageNumber}, order) => ({paragraphId:'pdf-page-' + pageNumber,
      sourceKey:'pdf-page-' + pageNumber, text, displayText:text, pageNumber, order}))};
  const adapter = createPdfSemanticCompatibilityAdapter({semanticDocument:{...identity,schemaVersion:1,index},
    nativeDocument:{structure,documentGeneration:1,pageCount:2}});
  const p = index.paragraphs.at(-1);
  assert.equal(p.normalizedText, published[2]);
  const flatten = nodes => nodes.flatMap(n => [...n.paragraphTargets, ...flatten(n.children)]);
  const target = flatten(adapter.semanticNavigation.sections).find(t => t.paragraphId === p.paragraphId);
  const focus = text => adapter.createNativeFocusRequest(p.paragraphId, target.normalizedStart, target.normalizedEnd, text);
  assert.deepEqual(focus(p.normalizedText).ranges.map(r => r.pageNumber), [1,2]);
  assert.equal(focus(p.normalizedText + '!'), null);
});

test('no changes on stale, repeated, short, preview or uncorroborated input', () => {
  const baseline = buildPdfSemanticIndex(input);
  for (const bad of [{...hints, documentHash:sourceHash}, {...hints,sourceHash:documentHash},
    {...hints,keys:[...keys, keys[0]]}, {...hints,keys:keys.slice(1)}, {...hints,keys:['bad', ...keys]}]) {
    assert.deepEqual(assisted(bad), baseline);
  }
  assert.deepEqual(assisted(hints, {...input,buildScope:'visible-adjacent-preview'}), baseline);
  for (const parts of [[a,b,c,d,c,d], [a,b,c,'Other material here.',d], [a,b,c,d.replace('same','different')],
    [a,b,e + ' ' + f]]) {
    const source = {...input,pages:[page(parts.join('\n\n'))]};
    assert.deepEqual(assisted(hints, source), buildPdfSemanticIndex(source));
  }
  assert.deepEqual(paperOutlineFingerprints([rows[0],rows[0],{text:'Short text.'},
    {text:b,sectionTitle:'References'}, {text:e,sectionKind:'caption'}, {text:f.repeat(60)}]), []);
  assert.notDeepEqual(paperOutlineFingerprints([{text:a + ' -7'}]), paperOutlineFingerprints([{text:a + ' 7'}]));
});

function setup() {
  const canonicalUrl = 'https://www.nature.com/articles/reader-test';
  const owner = {workspaceId:'workspace:' + 'd'.repeat(64),workspaceGeneration:2,canonicalUrl,
    aliases:[{type:'doi',value:doi}],contentHash:sourceHash};
  const make = (format, hash, evidence) => ({documentId:'sha256:' + hash, documentHash:hash,
    sourceFormat:format, doi, automaticPaperIdentity:{format,version:1,documentHash:hash,doi,evidence}});
  const target = make('pdf', documentHash, 'pdf-own-doi');
  const peer = {...make('html',sourceHash,'article-meta-doi'),paperWorkspaceId:owner.workspaceId,canonicalUrl};
  const structure = {workspaceGeneration:2,content:{documentId:peer.documentId,documentHash:sourceHash,
    revision:1,readingContentType:'paper',url:canonicalUrl,nodes:[{title:'Methods'}]}};
  const body = {workspaceGeneration:2,content:{revision:1,paragraphs:rows}};
  const workspaceStore = {listWorkspaces:async () => [owner],getWorkspace:async () => owner,
    getAsset:async (_,path) => path === 'article/structure.json' ? structure : body};
  const documentStore = {getDocument:async id => id === peer.documentId ? peer : null};
  return {peer,target,owner,structure,body,documentStore,workspaceStore};
}

test('only one saved main article of the same edition can supply outline hints', async () => {
  const s = setup();
  assert.deepEqual(await readSavedOutlineHints(s.target,s),hints);
  for (const change of [
    s => {s.target.doi = '10.1234/mismatch';},
    s => {s.peer.sourceRole = 'supplement';s.peer.sourceRoleEvidence = 'user-confirmed-v1';},
    s => {s.structure.content.nodes = [];},
    s => {s.structure.content.url = 'https://www.nature.com/articles/other';},
    s => {s.body.content.revision++;},
    s => {s.body.workspaceGeneration++;},
    s => {s.peer.automaticPaperIdentity = null;},
    s => {s.target.crossFormatLinks = [{state:'revoked',scope:{kind:'local'},source:s.peer,
      target:{documentId:s.target.documentId}}];},
    s => {s.workspaceStore.listWorkspaces = async () => [s.owner,s.owner];},
    s => {s.workspaceStore.getWorkspace = async () => ({...s.owner,deletionPending:true});}
  ]) {
    const state = setup();
    change(state);
    assert.equal(await readSavedOutlineHints(state.target,state),null);
  }
});

test('only the live top-level PDF reader can request fingerprints using the current PDF DOI proof', async () => {
  const s = setup();
  const router = createBackgroundRouter({documentStore:s.documentStore,articleWorkspaceStore:s.workspaceStore,
    cacheStore:{},corpusStore:{}});
  const message = {type:'DOCUMENT_PAPER_SOURCES',outlineOnly:true,documentId:s.target.documentId,
    documentHash,documentGeneration:1,doi,doiEvidence:extractPdfArticleDoiEvidence({
      documentHash,documentGeneration:1,metadata:{info:{DOI:doi}}})};
  let checks = 0;
  const context = {trustedExtensionSender:true,senderFrameId:0,senderDocumentId:'owner',
    runtimeBaseUrl:'chrome-extension://test/',senderUrl:'chrome-extension://test/pdf-reader.html?local=1',
    assertTrustedOwnerCurrent:async () => { checks++; }};
  assert.deepEqual(await router.handle(message,context),{success:true,data:{outlineHints:hints}});
  assert.equal(checks,2);
  for (const bad of [{senderFrameId:1},{senderUrl:'https://www.nature.com/articles/reader-test'},
    {senderUrl:'chrome-extension://test/popup.html'},{senderDocumentId:''}]) {
    assert.equal((await router.handle(message,{...context,...bad})).success,false);
  }
  for (const bad of [{documentGeneration:2},{title:'Supplementary information'},{doi:'10.1234/other'},
    {documentId:'sha256:' + sourceHash},{doiEvidence:null}]) {
    assert.deepEqual((await router.handle({...message,...bad},context)).data,{outlineHints:null});
  }
});

test('only exact same-page body ownership refines a page-only bookmark, preserving native coordinates', async () => {
  const source = require('node:fs').readFileSync(require.resolve('../extension/content.js'),'utf8');
  const code = source.slice(source.indexOf('function findPdfSemanticOutlineHeader('),
    source.indexOf('function pdfSemanticParagraphTargets('));
  const target = {sectionId:'methods',source:'embedded-outline'}, node = {anchor:{pageNumber:2}};
  const first = {kind:'paragraph',pageNumber:2};
  const section = {...target,matchStatus:'resolved',paragraphBinding:'heading',
    target:{kind:'heading',pageNumber:2},paragraphTargets:[first]};
  const context = {navigation:{preferEmbeddedOutline:true,outlineSections:[section]}};
  const focus = require('node:vm').runInNewContext(code + '\nfocusPdfSemanticOutlineHeading', {
    pdfSemanticFocusSequence:0, __brevessNativePdfDocument:{focusSemanticTarget:async () => ({}),
      focusOutlineTarget:async () => true},
    refreshActivePdfSemanticNavigationContext:() => context, readPdfSemanticNavigationContext:() => context,
    samePdfSemanticNavigationContext:(left,right) => left === right,
    resolvePdfSemanticOutlineHeader:() => ({target,node}),flattenPdfSemanticNavigationSections:x => x,
    focusPdfSemanticNavigationTarget:p => p, publicPdfSemanticFocusResult:x => x,
    pdfSemanticFocusFailure:reasonCode => ({reasonCode})
  });
  assert.equal(await focus({...target}), first);
  assert.equal((await focus({...target,extra:1})).reasonCode, 'PDF_FOCUS_STALE');
  for (const [object,field,value] of [[first,'outlineRole','caption'],[first,'pageNumber',3],
    [section,'matchStatus','unresolved'],[section,'paragraphBinding','page']]) {
    const original = object[field];
    object[field] = value;
    assert.equal((await focus(target)).precision,'page-only');
    object[field] = original;
  }
  node.anchor.targetTop = 100;
  assert.equal((await focus(target)).precision,'native-outline');
});
