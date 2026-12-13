'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { projectFile } = require('../scripts/project-paths.cjs');

let browser;
test.before(async () => { browser = await chromium.launch({ channel: 'chromium' }); });
test.after(async () => browser?.close());

async function read(t, host, body) {
  const page = await browser.newPage();
  t.after(() => page.close());
  await page.route('**/*', route => route.request().isNavigationRequest()
    ? route.fulfill({ contentType: 'text/html; charset=utf-8', body }) : route.abort());
  await page.goto('https://' + host + '/articles/view/123');
  for (const name of ['publisher-adapters', 'article-structure', 'article-extractor']) {
    await page.addScriptTag({ path: projectFile('core/' + name + '.js') });
  }
  const data = await page.evaluate(() => {
    const capture = () => {
      const s = SciLLM.extractArticleStructure(document);
      const headings = SciLLM.flattenStructureNodes(s.nodes);
      const matches = (anchor, text) => {
        if (!anchor.dataSelector) return false;
        const nodes = document.querySelectorAll(anchor.dataSelector);
        return nodes.length === 1 && SciLLM.scientificInlineText(nodes[0]) === text;
      };
      return {
        strategy: s.strategy,
        headings: headings.map(n => [n.level, n.title]),
        paragraphs: s.paragraphs.map(p => [p.sectionTitle, p.text]),
        ids: s.paragraphs.map(p => p.paragraphId),
        exact: headings.every(n => matches(n.anchor, n.title)) &&
          s.paragraphs.every(p => matches(p.anchor, p.text))
      };
    };
    const first = capture();
    const article = SciLLM.extractArticle(document);
    return { first, second: capture(), texts: article.map(r => r.text) };
  });
  assert.deepEqual(data.first, data.second);
  assert.deepEqual(data.texts, data.first.paragraphs.map(p => p[1]));
  assert.equal(data.first.exact, true);
  return data.first;
}

test('Nature download and search controls do not become references or erase genuine short text', async t => {
  const result = await read(t, 'www.nature.com', `
    <article id="article-body">
      <h2>Results</h2><p>Download references manually.</p>
      <h2>References</h2><ol class="c-article-references">
        <li><p>First source.</p><p class="c-article-references__links">Article PubMed Google Scholar</p></li>
        <li><p>Second source.</p></li></ol>
      <p class="c-article-references__download u-hide-print">Download references</p>
      <h2>Authors and affiliations</h2><p>A. Reader</p>
      <p class="c-article-authors-search__text">Search author on:PubMed Google Scholar</p>
    </article>`);
  assert.deepEqual(result.paragraphs, [['Results', 'Download references manually.'],
    ['References', 'First source.'], ['References', 'Second source.'], ['Authors and affiliations', 'A. Reader']]);
});

test('JCI standalone level-3 headings organize methods while run-in descriptions stay in the source', async t => {
  const result = await read(t, 'www.jci.org', `
    <article class="content_well"><div class="article-section">
      <h2 class="section-title">Methods</h2><div class="content active">
        <p class="level-3">Animals</p><p><span class="level-4">Age.</span> Three months.</p>
        <p class="level-3">Analysis</p><p>Blinded.</p>
      </div></div>
      <h2>Discussion</h2><p class="level-3">Outside the section.</p>
    </article>`);
  assert.deepEqual(result.headings, [[2, 'Methods'], [3, 'Animals'], [3, 'Analysis'], [2, 'Discussion']]);
  assert.deepEqual(result.paragraphs, [['Animals', 'Age. Three months.'], ['Analysis', 'Blinded.'],
    ['Discussion', 'Outside the section.']]);
});

test('PLOS supplement descriptions survive file badge removal, including a DOI-only item', async t => {
  const result = await read(t, 'journals.plos.org', `
    <article id="artText"><h2>Supporting information</h2>
      <div class="supplementary-material"><h3>S1 Data</h3>
        <p class="preSiDOI">All measurements.</p><p class="siDoi">https://doi.org/10.1371/sample.s001</p>
        <p class="postSiDOI">(XLSX)</p></div>
      <div class="supplementary-material"><h3>S2 Data</h3>
        <p class="siDoi">https://doi.org/10.1371/sample.s002</p><p class="postSiDOI">(PDF)</p></div>
      <div class="supplementary-material"><h3>S3 Data</h3><p class="postSiDOI">(PDF) Read the notes.</p></div>
    </article>`);
  assert.deepEqual(result.paragraphs, [['S1 Data', 'All measurements.'],
    ['S2 Data', 'https://doi.org/10.1371/sample.s002'], ['S3 Data', '(PDF) Read the notes.']]);
});

test('short semantic list entries are separated without duplicating parent wrappers', async t => {
  const result = await read(t, 'example.org', `
    <article><h2>Results</h2><div role="list">
      <div role="listitem">One.</div><div role="listitem"><p>Two.</p></div>
      <div role="listitem">Three.</div></div>
      <ol><li><p>Four.</p><ul><li>Five.</li></ul></li></ol></article>`);
  assert.deepEqual(result.paragraphs.map(p => p[1]), ['One.', 'Two.', 'Three.', 'Four.', 'Five.']);
});

test('a rejected TOC cannot leave stale jump selectors on repeated subsection names', async t => {
  const text = 'Evidence from the study appears in a separate paragraph, with sufficient detail to test the outline and its fallback.';
  const body = ['Methods', 'Results', 'Discussion'].map((label, i) =>
    `<section id="s${i}"><h2>${i + 1}. ${label}</h2><h3>Details</h3><p>${label}. ${text}</p></section>`).join('');
  const result = await read(t, 'example.org', `
    <nav><a href="#s0">Methods</a><a href="#s1">Results</a><a href="#s2">Discussion</a></nav>
    <article><h2>Abstract</h2><p data-sci-llm-paragraph-id="old">Summary.</p>${body}</article>`);
  assert.equal(result.strategy, 'root-scoring');
  assert.equal(result.headings.filter(([, title]) => title === 'Details').length, 3);
  assert.equal(result.paragraphs.length, 4);
});
