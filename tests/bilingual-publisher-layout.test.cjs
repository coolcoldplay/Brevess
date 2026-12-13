'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { chromium } = require('playwright');

const article = `<!doctype html><style>
  body { margin: 0; font: 16px/1.4 sans-serif; }
  .c-article-references__item { display: flex; flex-wrap: wrap }
  .c-article-references__item::before { content: attr(data-counter) }
  .c-article-references__text { flex: 1; padding-left: 8px }
  .c-article-references__links { display: flex; flex-basis: 100%; justify-content: end }
  #grid { display: grid; grid-template-columns: 1fr 4rem }
  #heading { display: flex; align-items: start; font-size: 34px }
  .bar { display:flex } .bar button { display:inline-flex }
  td, th { border: 1px solid }
  </style><article>
  <ol class="c-article-references" role="doc-bibliography">
    <li class="c-article-references__item" data-counter="32.">
      <p id="ref" class="c-article-references__text" data-unit>Author. <a href="#evidence">A linked title</a>. <i>Journal</i> 12, 30–40.</p>
      <p id="tools" class="c-article-references__links" data-unit><a href="https://scholar.google.com/scholar_lookup?doi=10.1234%2Fexample&amp;extra=discard">Google Scholar</a> <a href="https://www.ncbi.nlm.nih.gov/entrez/query.fcgi?db=PubMed&amp;list_uids=123456&amp;extra=discard">PubMed</a></p>
    </li>
    <li><p id="generic" data-unit><a href="#pm">PubMed</a> | <a href="#gs">Google Scholar</a></p>
      <p id="linked" data-unit><a href="#work">The entire citation is a link.</a></p></li>
  </ol>
  <div id="grid"><h2 id="heading" data-unit><span id="lane">A heading</span><svg aria-hidden="true" width="12"></svg></h2><button id="control">More</button></div>
  <ol><li id="intro" data-unit="First item">First item<ol><li data-unit>Nested item</li></ol></li></ol>
  <table><caption data-unit>Sample table</caption><tr><th data-unit>Group</th><th data-unit>Amount</th></tr><tr><td data-unit>Short</td><td data-unit>Measured value</td></tr></table>
  <figure><img alt="Specimen"><figcaption id="legend" data-unit>Figure caption.</figcaption></figure>
  <details open><summary id="summary" data-unit>More details</summary><p data-unit>Expanded text.</p></details>
  <div class="bar"><button id="first" data-unit>First action</button><button id="second" data-unit>Second action</button></div>
  </article>`;

function geometry() {
  const width = selector => document.querySelector(selector).getBoundingClientRect().width;
  return { reference: width('#ref'), control: width('#control'),
    cells: Array.from(document.querySelectorAll('td,th'), n => n.getBoundingClientRect().width),
    grid: getComputedStyle(document.querySelector('#grid')).gridTemplateColumns,
    figureChildren: document.querySelector('figure').children.length,
    tableCells: document.querySelector('tr').cells.length,
    links: Array.from(document.querySelectorAll('#ref a,.c-article-references__links a'), a => a.getAttribute('href')),
    page: document.documentElement.scrollWidth };
}

test('bilingual reading preserves publisher tracks, reference links and offline HTML structure', async t => {
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 650, height: 880 } });
  const url = 'https://paper.test/layout';
  await page.route(url, route => route.fulfill({ contentType: 'text/html', body: article }));
  await page.goto(url);
  const extension = path.join(__dirname, '../extension');
  for (const script of ['core/translation-source.js','core/translation-checkpoint.js','bilingual-translation-content.js','core/faithful-page-snapshot.js']) {
    await page.addScriptTag({ path: path.join(extension, script) });
  }
  await page.addStyleTag({ path: path.join(extension, 'bilingual-translation.css') });
  const before = await page.evaluate(geometry);
  const result = await page.evaluate(async () => {
    const adapter = window.testReader = BrevessBilingualTranslationContent.createPageTranslator({document, window});
    const units = [...document.querySelectorAll('[data-unit]')];
    const entries = units.map(el => {
      const sourceText = el.dataset.unit || BrevessTranslationSource.extractSource(el,{allowButtonRoot:true}).text;
      return {sourceKey:BrevessTranslationCheckpoint.sourceKey(el), sourceText, sourceStart:0, sourceEnd:sourceText.length,
        sourceLanguage:'en', targetLanguage:'zh', confirmed:true, engineSignature:'layout-test',
        translatedText:'译文 ' + sourceText + ' LONG_IDENTIFIER'.repeat(6)};
    });
    const snapshot = {version:1, documentBinding:{url:location.href}, translations:entries};
    const restored = await adapter.restoreSavedTranslations({snapshot});
    const displayed = adapter.captureDisplayedTranslations();
    const options = {document, articleRoot:document.querySelector('article'), documentUrl:location.href, exportSnapshot:snapshot,
      translationSourceByElement:new Map(units.map((el,i)=>[el,entries[i].sourceKey]))};
    const saved = await SciLLM.exportFaithfulPageSnapshot({...options,displayedTranslations:displayed});
    const stored = await SciLLM.exportFaithfulPageSnapshot(options);
    return {count:units.length, restored:restored.restored, saved:saved.html, stored:stored.html,
      preserved:saved.report.preservedTranslations, storedCount:stored.report.preservedTranslations};
  });
  assert.equal(result.restored, result.count - 2);
  // The inert snapshot omits the two publisher buttons.
  assert.equal(result.preserved, result.restored - 2);
  assert.equal(result.storedCount, result.preserved);
  assert.deepEqual(await page.evaluate(geometry), before);
  assert.equal(await page.locator('#lane > .sci-bilingual-translation, #legend > .sci-bilingual-translation').count(), 2);
  assert.equal(await page.locator('#tools [data-sci-translation],#generic [data-sci-translation],ol > [data-sci-translation], tr > [data-sci-translation]').count(), 0);
  assert.equal(await page.locator('#intro > .sci-bilingual-translation + ol, figure > figcaption:last-child').count(), 2);
  assert.match(await page.locator('.bar + .sci-bilingual-translation').innerText(), /First action/);
  await page.locator('summary').click();
  assert.equal(await page.locator('details').evaluate(n=>n.open), false);
  await page.evaluate(()=>window.testReader.hideTranslations(true));
  assert.equal(await page.locator('.sci-bilingual-translation:visible').count(), 0);
  for (const html of [result.saved, result.stored]) {
    const offline = await browser.newPage({ viewport: { width: 650, height: 880 } });
    await offline.route('**/*', route => route.abort());
    await offline.setContent(html);
    assert.equal(await offline.locator('#ref > span.bv-offline-translation, #legend > span.bv-offline-translation, #linked > span.bv-offline-translation').count(), 3);
    assert.equal(await offline.locator('.c-article-references__item').evaluate(n=>n.children.length), 2);
    assert.equal(await offline.locator('#tools a').count(), 2);
    assert.deepEqual(await offline.locator('#tools a').evaluateAll(nodes => nodes.map(a => a.href)), [
      'https://scholar.google.com/scholar_lookup?doi=10.1234%2Fexample', 'https://pubmed.ncbi.nlm.nih.gov/123456/'
    ]);
    assert.equal(await offline.locator('#generic .bv-offline-translation').count(), 0);
    assert.equal(await offline.locator('tr').first().evaluate(n=>n.cells.length), 2);
    await offline.close();
  }
  const rootGrid = await page.evaluate(() => {
    document.body.innerHTML = '<nav class="bar"><button>Publisher action</button></nav><main><p>Article body</p></main>';
    document.body.style.cssText = 'display:grid;grid-template-columns:100px 1fr';
    const main = document.querySelector('main'), before = main.getBoundingClientRect().x;
    const slot = BrevessTranslationSource.translationSlot(document.querySelector('button'));
    const translation = document.createElement('span');
    translation.textContent = '操作';
    slot.parent.insertBefore(translation, slot.before || null);
    return [before, main.getBoundingClientRect().x, document.body.childElementCount, main.contains(translation)];
  });
  assert.deepEqual(rootGrid, [100,100,2,true]);
});

test('a replaced page translator removes orphan display nodes and restores exactly one saved title per source', async t => {
  const browser = await chromium.launch({channel:'msedge', headless:true});
  t.after(()=>browser.close());
  const page = await browser.newPage();
  const url = 'https://paper.test/already-open';
  const old = name => '<span class="sci-bilingual-' + name + '" data-sci-plugin-ui data-sci-translation>old</span>';
  const title = 'An example article title';
  await page.route(url,route=>route.fulfill({contentType:'text/html',body:'<article><h1>'+title+
    old('translation').repeat(3)+old('pending')+old('error')+'</h1><p>'+title+'</p>'+
    '<span data-sci-translation id="other">Other</span><span class="bv-offline-translation">'+old('translation')+'</span></article>'}));
  await page.goto(url);
  for (const script of ['core/translation-source.js','core/translation-checkpoint.js','bilingual-translation-content.js']) {
    await page.addScriptTag({path:path.join(__dirname,'../extension',script)});
  }
  const result = await page.evaluate(async () => {
    const adapter=BrevessBilingualTranslationContent.createPageTranslator({document,window});
    const sources=[document.querySelector('h1'),document.querySelector('p')];
    const translations=sources.map(el=>{
      const sourceText=BrevessTranslationSource.readSourceText(el);
      return {sourceKey:BrevessTranslationCheckpoint.sourceKey(el),sourceText,translatedText:'已修改的译名',
        confirmed:true,manuallyEdited:true,sourceLanguage:'en',targetLanguage:'zh',sourceStart:0,sourceEnd:sourceText.length,engineSignature:'test'};
    });
    const snapshot={version:1,documentBinding:{url:location.href},translations};
    await adapter.restoreSavedTranslations({snapshot});
    const active=sources[0].querySelector('.sci-bilingual-translation');
    sources[0].append(active.cloneNode(true));
    await adapter.restoreSavedTranslations({snapshot});
    return {sources:sources.map(e=>BrevessTranslationSource.readSourceText(e)),active:active.isConnected,
      output:sources.map(e=>[...e.querySelectorAll('[data-sci-translation]')].map(x=>x.textContent)),
      foreign:document.querySelector('#other').textContent,offline:document.querySelector('.bv-offline-translation').textContent};
  });
  assert.deepEqual(result,{sources:[title,title],active:true,output:[['已修改的译名'],['已修改的译名']],foreign:'Other',offline:'old'});
});
