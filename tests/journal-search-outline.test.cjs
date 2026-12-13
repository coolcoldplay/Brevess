'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { projectFile } = require('../scripts/project-paths.cjs');

test('search outlines keep journal fields local to their result, including saved filter metadata', async t => {
  const browser = await chromium.launch({channel:'chromium'});
  t.after(() => browser.close());
  const page = await browser.newPage();
  let html;
  await page.route('**/*', route => route.fulfill({ contentType:'text/html;charset=UTF-8', body:'<html><body><main>'+html+'</main></body></html>' }));
  async function visit(url, fixture) {
    html = fixture;
    await page.goto(url);
    for (const script of ['schema','engine']) await page.addScriptTag({path:projectFile('web-filters-general/'+script+'.js')});
    return page.evaluate(() => {
      const engine = WFGEngine.create({document});
      const outline = engine.outlineProjection();
      const rows = outline.groups.flatMap(g => g.items);
      return rows.map(r=>[r.title,r.searchPublication,r.searchJournal,r.searchIssns]);
    });
  }
  const serial = '0960-9822';
  const pubmed = '<article class="full-docsum"><a class="docsum-title">First</a><span class="docsum-journal-citation"><b>Curr Biol</b>. 2024 May; 12:5. doi: 10.1016/j.cub.2023.03.041</span><span class="docsum-journal-citation">Curr Biol. 2024.</span></article>';
  assert.deepEqual(await visit('https://pubmed.ncbi.nlm.nih.gov/?term=test&page=2',
    pubmed+'<article class="full-docsum"><a class="docsum-title">Second</a><span class="docsum-journal-citation">J Pain. 2022 Jan 9.</span></article>'),
    [['First','Curr Biol · 2024-05','Curr Biol',[]],['Second','J Pain · 2022-01','J Pain',[]]]);
  assert.deepEqual(await visit('https://pubmed.ncbi.nlm.nih.gov/?term=test&format=abstract',
    '<div class="results-article"><article class="article-overview"><div class="full-view"><span class="article-source"><button class="journal-actions-trigger" title="Current biology : CB">Curr Biol</button><span class="cit">2020 Jul;5.</span></span><h1 class="heading-title"><a>Abstract</a></h1></div></article></div>'),
    [['Abstract','Current biology : CB · 2020-07','Current biology : CB',[]]]);
  assert.deepEqual(await visit('https://pmc.ncbi.nlm.nih.gov/search/?term=brain',
    '<div class="docsum-wrap"><a class="docsum-title">Archive</a><span class="citation-part">Cell Rep. Author manuscript. 2018 Aug 14;24(7):1687. doi: 10.1016/j.celrep.2018.07.050.</span></div>'),
    [['Archive','Cell Rep · 2018-08','Cell Rep',[]]]);
  assert.deepEqual(await visit('https://www.webofscience.com/wos/woscc/summary/results',
    '<app-record data-issn="0960-9822"><a class="title">WoS</a><span class="source-title"><a href="/journal/aa">Current Biology</a></span><span class="publication-date">2023-01-08</span></app-record>'),
    [['WoS','Current Biology · 2023-01','Current Biology',[serial]]]);
  assert.deepEqual(await visit('https://scholar.google.com/scholar?q=test',
    '<div class="gs_r"><h3 class="gs_rt"><a>Scholar</a></h3><div class="gs_a">A Smith, B Kumar - Current Biology, 2024 - Elsevier</div></div>'+
    '<div class="gs_r"><h3 class="gs_rt"><a>Truncated</a></h3><div class="gs_a">A Smith - Nature …, 2022 - Publisher</div></div>'),
    [['Scholar','Current Biology · 2024','Current Biology',[]],['Truncated','2022','',[]]]);
  assert.deepEqual(await visit('https://www.scopus.com/results/results.uri',
    '<table><tr><td><a class="ddmDocTitle">Scopus</a><span class="ddmSourceTitle">Neuron</span></td></tr></table>'),
    [['Scopus','Neuron','Neuron',[]]]);
  assert.deepEqual(await visit('https://europepmc.org/search?query=test',
    '<div class="search-result"><h3 class="search-result-title"><a>Europe</a></h3><span class="journal-title">J Pain</span></div>'),
    [['Europe','J Pain','J Pain',[]]]);
  assert.deepEqual(await visit('https://www.semanticscholar.org/search?q=test',
    '<div class="cl-paper-row"><a class="cl-paper-title">Semantic</a><span class="cl-paper-venue">Neuron</span></div>'),
    [['Semantic','Neuron','Neuron',[]]]);
  assert.deepEqual(await visit('https://example.org/?term=test', pubmed), []);
  const preprint = await visit('https://arxiv.org/search/?query=test',
    '<div class="arxiv-result"><p class="title">Preprint</p><div class="journal-ref">Journal reference: Neuron</div></div>');
  assert.equal(preprint[0][2], undefined);
});

test('late lookups cannot overwrite another paper, a corrected venue or a disabled view', async t => {
  const browser = await chromium.launch({channel:'chromium'});
  t.after(() => browser.close());
  const page = await browser.newPage();
  await page.setContent('<main></main>');
  await page.evaluate(() => {
    window.calls = [];
    window.chrome.runtime = { sendMessage: msg => new Promise(resolve => calls.push({msg,resolve})) };
    window.chrome.storage = { onChanged: { addListener(fn) { window.changed = fn; } } };
  });
  await page.addScriptTag({path:projectFile('core/journal-metrics-ui.js')});
  const result = await page.evaluate(async () => {
    const main = document.querySelector('main');
    const original = {fields:{journal:'Original'},issns:['0960-9822']};
    const attach = paper => BrevessJournalMetrics.attach(main,paper);
    const tick = () => new Promise(resolve => setTimeout(resolve,0));
    const reply = impact => ({year:2025,updatedAt:1,rows:[{name:'Journal',best:'Q1',impact,categories:[]}]});
    attach({journal:'Original',sourceRecords:[original]});
    attach({journal:'Original',sourceRecords:[original]});
    await tick();
    const old = [...main.children];
    main.replaceChildren();
    attach({journal:'Original',sourceRecords:[{...original,preprint:true}]});
    attach({journal:'Corrected',sourceRecords:[original]});
    await tick();
    calls[1].resolve(reply('4.1'));
    await tick();
    calls[0].resolve(reply('7.7'));
    await tick();
    const text = main.textContent;
    changed({brevessJournalMetricsUpdatedAt:{}},'local');
    await tick();
    changed({brevessJournalMetricsEnabled:{}},'local');
    await tick();
    calls[3].resolve({disabled:true});
    calls[2].resolve(reply('8.0'));
    await tick();
    return {items:calls.slice(0,2).map(c=>c.msg.items),detached:old.map(el=>el.textContent),
      count:main.children.length,text,disabled:main.textContent};
  });
  assert.deepEqual(result,{items:[[{journal:'Original',issns:['0960-9822']}],[{journal:'Corrected',issns:[]}]],
    detached:['',''],count:1,text:'Q1IF 4.1',disabled:''});
});

test('a late content-world binding requests fresh search targets and never reuses stale references', async t => {
  const browser = await chromium.launch({channel:'chromium'});
  t.after(() => browser.close());
  const page = await browser.newPage();
  await page.evaluate(() => {
    window.chrome.runtime = {onMessage:{addListener(){}}};
    window.renderArticleNavigationTree = () => {};
  });
  await page.addScriptTag({path:projectFile('unified-reading-ui.js')});
  await page.evaluate(() => {
    const url = 'https://pubmed.ncbi.nlm.nih.gov/?term=brain&format=abstract';
    window.activePanelTabContext = {key:'tab-2',tabId:2};
    window.manualAnnotationState = {contentWorldNonce:''};
    window.currentWorkspaceSnapshot = {url,nodes:[]};
    window.calls = 0;
    window.currentResult = () => BrevessUnifiedReading.projectOutline(currentWorkspaceSnapshot).nodes[0]?.unifiedFilterReference?.session;
    function publish(session) {
      document.dispatchEvent(new CustomEvent('brevess:temporary-outline',{detail:{
        tabId:2,provider:'search-default',frames:[{frameId:0,url,searchResults:true,session,version:1,
          groups:[{operation:0,items:[{title:'Paper',id:'search:1',level:1,searchJournal:'Curr Biol'}]}]}]
      }}));
    }
    window.BrevessUnifiedComposer = {getOutline:async()=>{calls++;publish('updated');}};
    publish('original');
  });
  assert.equal(await page.evaluate(()=>currentResult()),'original');
  const stale = await page.evaluate(()=>{
    manualAnnotationState.contentWorldNonce = 'assigned';
    return [currentResult(),currentResult()];
  });
  assert.deepEqual(stale,[undefined,undefined]);
  await page.waitForFunction(()=>currentResult()==='updated',{},{timeout:3000});
  assert.equal(await page.evaluate(()=>calls),1);
  await page.evaluate(()=>{manualAnnotationState.contentWorldNonce='changed';currentResult();activePanelTabContext={key:'tab-3',tabId:3};});
  await page.waitForTimeout(180);
  assert.equal(await page.evaluate(()=>calls),1);
});

test('cited-by values and identifiers belong only to the matching search result',async t=>{
  const browser=await chromium.launch({channel:'chromium'});
  t.after(()=>browser.close());
  const page=await browser.newPage();
  let html;
  await page.route('**/*',route=>route.fulfill({contentType:'text/html;charset=UTF-8',body:html}));
  async function lookup(url,source) {
    html='<html><body>'+source+'</body></html>';
    await page.goto(url);
    for(const script of ['schema','engine'])await page.addScriptTag({path:projectFile('web-filters-general/'+script+'.js')});
    return page.evaluate(()=>WFGEngine.create({document}).outlineProjection().groups.flatMap(g=>g.items.map(x=>x.searchCitation)));
  }
  const rows=await lookup('https://pubmed.ncbi.nlm.nih.gov/?term=private',
    '<article class="full-docsum"><a class="docsum-title" data-article-id="123" href="/123/?key=secret">First</a>'+
    '<span class="docsum-journal-citation">Curr Biol. 2024. doi: 10.1016/abc.</span><a href="/456/">Similar study 456</a></article>'+
    '<article class="full-docsum"><a class="docsum-title">Other</a><span>References 18</span></article>');
  assert.deepEqual(rows[0],{pmid:'123',doi:'10.1016/abc',origin:'https://pubmed.ncbi.nlm.nih.gov',url:'https://pubmed.ncbi.nlm.nih.gov/123/'});
  assert.deepEqual(rows[1],{origin:'https://pubmed.ncbi.nlm.nih.gov'});
  const scholar=await lookup('https://scholar.google.com/scholar?q=example',
    ['Cited by 1,234','被引用次数：0','Cited by 1.2k'].map(s=>'<div class="gs_r"><h3 class="gs_rt"><a>Study</a></h3>'+
    '<div class="gs_fl"><a href="?cites=987">'+s+'</a></div></div>').join(''));
  assert.deepEqual(scholar.map(x=>x.citationCount),[1234,0,undefined]);
  const wos=await lookup('https://www.webofscience.com/wos/woscc/summary/1',
    '<app-record><a class="title">Title</a><span class="times-cited">54</span></app-record>');
  assert.equal(wos[0].citationCount,54);
});
