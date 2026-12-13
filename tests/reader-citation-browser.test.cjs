'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { chromium } = require('playwright');
const { projectFile } = require('../scripts/project-paths.cjs');
const { functionSource } = require('./helpers/r28-full07-source.js');

let browser;
test.before(async () => { browser = await chromium.launch({ channel: 'msedge' }); });
test.after(async () => { await browser?.close(); });

test('first pointer click and keyboard activation reach citations in an editable note', async t => {
  const page = await browser.newPage();
  t.after(() => page.close());
  await page.setContent('<style>.literature-note-editor:not([data-active="true"]) .literature-note-editor-toolbar{display:none}</style><section><textarea>Finding.</textarea></section>');
  for (const name of ['format','renderer','editor','table-tools','rich-editor']) {
    await page.addScriptTag({ path: projectFile('core/literature-note-' + name + '.js') });
  }
  await page.evaluate(() => {
    const textarea = document.querySelector('textarea');
    const editor = SciLLM.attachLiteratureNoteEditor({ textarea,
      sourceEditor: { canonicalValue: () => textarea.value },
      renderMedia(surface) {
        const chip = document.createElement('button');
        chip.type = 'button';
        chip.dataset.noteCitationChip = '';
        chip.dataset.noteSourceId = 'p-1234567890abcdef';
        chip.textContent = '1';
        surface.append(chip);
      }
    });
    textarea.after(editor.element);
    window.visits = 0;
    document.querySelector('section').addEventListener('click', e => {
      if (e.target.closest('[data-note-source-id]')) visits++;
    });
  });
  const chip = page.getByRole('button', {name:'1', exact:true});
  const box = await chip.boundingBox();
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  assert.equal(await page.evaluate(() => visits), 1);
  await chip.press('Enter');
  await chip.press('Space');
  assert.equal(await page.evaluate(() => visits), 3);
  assert.equal(await page.locator('textarea').inputValue(), 'Finding.');
});

test('an exact source jump follows late reflow in an independent reading pane and yields to the reader', async t => {
  const page = await browser.newPage();
  t.after(() => page.close());
  await page.setContent('<main style="height:240px;overflow:auto;overflow-anchor:none"><header style="height:1500px"></header><p>Original sentence.</p><footer style="height:2400px"></footer></main>');
  const source = fs.readFileSync(projectFile('content.js'), 'utf8');
  await page.addScriptTag({content: 'let articleChatCitationHighlightSource,articleChatCitationHighlightTimer,articleCitationScrollController; const ARTICLE_CHAT_CITATION_HIGHLIGHT_NAME="focus";\n' +
    ['clearArticleChatCitationHighlight','highlightArticleSourceRange'].map(n => functionSource(source,n)).join('\n')});
  const visible = () => page.evaluate(() => {
    const view = document.querySelector('main').getBoundingClientRect();
    const rect = document.querySelector('p').getBoundingClientRect();
    return CSS.highlights.has('focus') && rect.top >= view.top && rect.bottom <= view.bottom;
  });
  await page.evaluate(() => {
    const p = document.querySelector('p'), r = document.createRange();
    r.selectNodeContents(p);
    highlightArticleSourceRange(p, r);
    document.querySelector('header').style.height = '2300px';
  });
  await page.waitForFunction(() => {
    const rect = document.querySelector('p').getBoundingClientRect();
    return rect.bottom <= document.querySelector('main').getBoundingClientRect().bottom;
  });
  assert.ok(await visible());
  await page.locator('main').click({position:{x:8,y:8}});
  await page.evaluate(() => { document.querySelector('main').scrollTop = 0; });
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  assert.equal(await visible(), false);
});

test('a publisher media copy and a mismatched caption cannot replace the MDPI body figure', async t => {
  const page = await browser.newPage();
  t.after(() => page.close());
  const fig = (id, label) => '<div class="html-fig-wrap" id="'+id+'"><div class="html-fig_img"><img width="350" height="250" data-original="/original-1.png" src="/plate.jpg"></div><div class="html-fig_description"><b>Figure '+label+'.</b> Caption.</div></div>';
  await page.route('https://www.mdpi.com/**', route => route.request().isNavigationRequest() ?
    route.fulfill({contentType:'text/html',body:'<main id="article-contents">'+fig('cells-15-02241-f001',1)+fig('cells-15-02241-f002',3)+'</main><aside>'+fig('media_cells-15-02241-f001',1)+'</aside>'}) : route.abort());
  await page.goto('https://www.mdpi.com/2073-4409/15/24/2241');
  for (const name of ['publisher-adapters','article-extractor','figure-extractor','figure-viewer']) {
    await page.addScriptTag({path:projectFile('core/'+name+'.js')});
  }
  assert.deepEqual(await page.evaluate(() => SciLLM.extractArticleFigures(document,[]).map(f=>({
    id:f.figureId, owner:f.element.id, original:SciLLM.collectFigureImageSources(f,location.href)[0]
  }))), [{id:'figure-1',owner:'cells-15-02241-f001',original:'https://www.mdpi.com/original-1.png'}]);
});
