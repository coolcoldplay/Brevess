const test = require('node:test');
const assert = require('node:assert/strict');
const article = require('../extension/core/article-extractor.js');
const figures = require('../extension/core/figure-extractor.js');
const chat = require('../extension/core/article-chat.js');
const reader = require('../extension/core/saved-reader-runtime.js');
const { isProjectWorkbench } = require('../extension/core/r20-agent-bridge.js');

test('article title and outline retain scientific markup alongside flat navigation text', () => {
  const text = nodeValue => ({nodeType:3,nodeValue});
  const node = (tagName,...childNodes) => ({nodeType:1,tagName,childNodes,querySelectorAll:()=>[]});
  const heading = node('H1',text('CO'),node('SUB',text('2')),text(' and Mg'),node('SUP',text('2+')),text(' absorption'));
  const doc = {title:'CO2 and Mg2+ absorption | Optical Journal',querySelectorAll:()=>[heading],
    querySelector:()=>({content:'CO2 and Mg2+ absorption'})};
  const expected='CO<sub>2</sub> and Mg<sup>2+</sup> absorption';
  assert.equal(article.scientificArticleDisplayTitle(doc),expected);
  assert.equal(article.bilingualHeadingDisplayText(heading),expected);
});

test('figure titles use the owning caption and distinguish panel-only legends', () => {
  const figure=figures.parseFigureLabel('Figure 2');
  const title={textContent:'标题甲。标题乙。'};
  const caption={querySelectorAll:selector=>selector.includes('.caption__title')?[title]:[]};
  assert.equal(figures.extractFigureCaptionTitle('图 2：标题甲。标题乙。 （A）信号强度。',figure,caption).figureTitle,'标题甲。标题乙。');
  assert.equal(figures.extractFigureCaptionTitle('Unlabelled caption lead. (A) Distribution.',figure,{querySelectorAll:()=>[]}).figureTitle,'Unlabelled caption lead.');
  assert.equal(figures.extractFigureCaptionTitle('Fig. 2. a, Control. b, Independent replicate.',figure).figureTitleSource,'panel-legend');
  assert.deepEqual(figures.extractFigureCaptionTitle('Fig. 3. Other figure.',figure),{});
});

test('PLOS figures verify the primary artwork when captions contain an inline equation image', () => {
  const articleDoi='10.1371/journal.pone.0017150',doi=articleDoi+'.g013';
  const doc={location:new URL('https://journals.plos.org/plosone/article?id='+articleDoi)};
  const caption={tagName:'DIV',ownerDocument:doc,textContent:'Figure 13. Raytracing simulation result.',
    matches:s=>s==='#artText .figure > .figcaption',closest:s=>s==='.figure'?owner:null};
  const paragraph={textContent:'Trace of rays through an optical system.'};
  let artworkId=doi;
  const image={getAttribute:()=>'/plosone/article/figure/image?id='+artworkId};
  const equation={getAttribute:()=>'/plosone/article/file?id='+articleDoi+'.e004'};
  const owner={getAttribute:()=>doi,querySelectorAll:selector=>({
    '.figcaption':[caption],':scope > .img-box img':[image],'img':[image,equation],':scope > p':[paragraph]
  })[selector]||[]};
  assert.equal(article.articleCaptionSource(caption)?.sourceIdentity,doi);
  artworkId=articleDoi+'.g012';
  assert.equal(article.articleCaptionSource(caption),null);
});

test('long public reasoning keeps its most recent text and subsequent search steps', () => {
  let state;
  const add=(sequence,kind,text,append=false)=>{state=chat.reduceArticleChatProcess(state,{sequence,kind,text,append},'operation');};
  for(let i=1;i<=12;i++)add(i,'public_reasoning','段'.repeat(6000)+i,true);
  assert.ok(state.truncated);
  assert.equal(state.items[0].text.length,32768);
  assert.ok(state.items[0].text.endsWith('12'));
  for(let i=13;i<=41;i++)add(i,'search','step '+i);
  assert.equal(state.items.length,24);
  assert.equal(state.items.at(-1).text,'step 41');
  assert.equal(chat.reduceArticleChatProcess(state,{sequence:40,kind:'search',text:'late'},'operation'),state);
});

test('offline anchors distinguish repeated paragraphs in a mixed legacy/marked snapshot', () => {
  const el=(id)=>({dataset:{},textContent:'Repeated text',getAttribute:()=>id});
  const a=el('p-a'),b=el('');
  const doc={getElementById:()=>null,querySelectorAll:selector=>selector==='[data-brevess-paragraph]'?[a]:
    selector==='[data-brevess-section]'?[]:[a,b]};
  reader.bindSavedArticleDom(doc,{paragraphs:[{paragraphId:'p-b',text:'Repeated text'},{paragraphId:'p-a',text:'Repeated text'}]});
  assert.equal(a.dataset.sciLlmParagraphId,'p-a');assert.equal(b.dataset.sciLlmParagraphId,'p-b');
});

test('only project workbench tabs receive the Agent panel', () => {
  const base='chrome-extension://fixture/';
  for(const hash of ['', '#library', '#radar']) assert.ok(isProjectWorkbench(base+'workbench/index.html'+hash,base));
  for(const path of ['options.html','literature-radar/index.html','offline-reader.html','workbench/agent-sidebar.html'])
    assert.equal(isProjectWorkbench(base+path,base),false,path);
  assert.equal(isProjectWorkbench('https://example.org/workbench/index.html',base),false);
});

test('panel lasso and rectangular edits survive serialization and keep the same crop coordinates', () => {
  const geometry = require('../extension/core/pdf-panel-evidence.js');
  const lasso = geometry.lassoRegion([{x:.1,y:.1},{x:.7,y:.1},{x:.1,y:.7}]);
  const cut = {x:.22,y:.22,width:.06,height:.08};
  const clipped = geometry.editRegion(lasso,cut,true);
  assert.deepEqual(clipped.polygon,lasso.polygon);
  assert.equal(clipped.cuts.length,1);
  const edited = geometry.editRegion(clipped,{x:.65,y:.65,width:.15,height:.15},false);
  const restored = JSON.parse(JSON.stringify(edited));
  assert.ok(geometry.validOutline(restored.polygon,restored.additions));
  assert.ok(geometry.validCuts(restored.cuts));
  const pageCut = geometry.project(restored.cuts[0],restored.rect);
  for (const key of Object.keys(cut)) assert.ok(Math.abs(pageCut[key]-cut[key])<1e-8);
  function contains(x,y) {
    return geometry.insideOutline(restored,(x-restored.rect.x)/restored.rect.width,(y-restored.rect.y)/restored.rect.height);
  }
  assert.equal(contains(.18,.2),true);
  assert.equal(contains(.58,.60),false);
  assert.equal(contains(.72,.73),true);
  assert.ok(geometry.validOutline(undefined), 'legacy rectangular edits');
  assert.equal(geometry.validOutline([{x:0,y:0},{x:0,y:0},{x:1,y:0}]),false);
});

test('existing lookup settings gain PubMed and bioRxiv once and keep the selected site', () => {
  const {normalizeAbbreviationLookupSettings} = require('../extension/core/abbreviation-lookup.js');
  const prev={schemaVersion:1,defaultSiteId:'custom',sites:[{id:'custom',name:'Paper search',url:'https://example.org/?q={query}'}]};
  const next=normalizeAbbreviationLookupSettings(prev);
  assert.deepEqual(next.sites.map(s=>s.id),['custom','pubmed','biorxiv']);
  assert.equal(next.defaultSiteId,'custom');
  assert.deepEqual(normalizeAbbreviationLookupSettings(next),next);
  const removed={...next,sites:next.sites.filter(s=>s.id!=='pubmed')};
  assert.deepEqual(normalizeAbbreviationLookupSettings(removed),removed);
});
