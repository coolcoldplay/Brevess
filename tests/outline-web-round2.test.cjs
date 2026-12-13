'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { projectFile } = require('../scripts/project-paths.cjs');

let browser;
test.before(async () => {
  browser = await chromium.launch({ channel: 'chromium', headless: true });
});
test.after(async () => browser?.close());

const prose = 'A complete scholarly paragraph describes the study design, the observed results and the associated uncertainty.';

async function read(t, host, body) {
  const page = await browser.newPage();
  t.after(() => page.close());
  await page.route('**/*', route => route.request().isNavigationRequest()
    ? route.fulfill({ contentType: 'text/html; charset=utf-8', body }) : route.abort());
  await page.goto('https://' + host + '/article');
  for (const file of ['publisher-adapters', 'article-structure', 'article-extractor']) {
    await page.addScriptTag({ path: projectFile('core/' + file + '.js') });
  }
  return page.evaluate(() => {
    const structure = SciLLM.extractArticleStructure(document);
    const again = SciLLM.extractArticleStructure(document);
    const sections = SciLLM.flattenStructureNodes(structure.nodes);
    const exact = (anchor, text) => {
      if (!anchor.dataSelector) return false;
      const matches = document.querySelectorAll(anchor.dataSelector);
      return matches.length === 1 && SciLLM.scientificInlineText(matches[0]) === text;
    };
    return {
      titles: sections.map(n => n.title),
      levels: sections.map(n => n.level),
      bodies: structure.paragraphs.map(p => [p.sectionTitle, p.text]),
      anchored: sections.every(n => exact(n.anchor, n.title)) &&
        structure.paragraphs.every(p => exact(p.anchor, p.text)),
      stable: structure.paragraphs.every((p, i) => p.paragraphId === again.paragraphs[i]?.paragraphId),
      captions: structure.typedRecords.filter(p => p.recordType.endsWith('-caption'))
        .map(p => [p.recordType, p.sectionTitle, p.anchor.domId])
    };
  });
}

test('LaTeXML uses complete appendix titles and preserves unlisted sections and the bibliography', async t => {
  const result = await read(t, 'arxiv.org', `
    <nav><a href="#abstract">Abstract</a><a href="#S1">Introduction</a>
      <a href="#bib">References</a><a href="#A1">A Further results</a></nav>
    <article class="ltx_document">
      <div class="ltx_abstract" id="abstract"><h6 class="ltx_title ltx_title_abstract">Abstract</h6><p>Abstract. ${prose}</p></div>
      <section id="S1"><h2 class="ltx_title">1 Introduction</h2><p>1 Introduction. ${prose}</p>
        <section id="S1.S1"><h3 class="ltx_title">1.1 Evidence</h3><p>1.1 Evidence. ${prose}</p></section></section>
      <section hidden id="H"><h2 class="ltx_title">Template</h2><p>Duplicate.</p></section>
      <section id="Sx1"><h2 class="ltx_title">Unnumbered contributions</h2><p>Unnumbered contributions. ${prose}</p></section>
      <section id="bib"><h2 class="ltx_title">References</h2><ol><li id="bib1">The first source.</li></ol></section>
      <section id="A1"><h2 class="ltx_title">Appendix A Further results</h2><p>Additional results.</p></section>
    </article>`);
  assert.deepEqual(result.titles, ['Abstract', '1 Introduction', '1.1 Evidence',
    'Unnumbered contributions', 'References', 'Appendix A Further results']);
  assert.deepEqual(result.levels, [2, 2, 3, 2, 2, 2]);
  assert.deepEqual(result.bodies.slice(-2), [['References', 'The first source.'],
    ['Appendix A Further results', 'Additional results.']]);
  assert.ok(result.anchored);
  assert.ok(result.stable);
});

test('MDPI keeps numbered sections, a nested supplement and one source for each caption', async t => {
  const copy = 'Table 1. ' + prose;
  const result = await read(t, 'www.mdpi.com', `
    <nav><a href="#abstract">Abstract</a><a href="#results">Results</a>
      <a href="#References_a5">References</a><a href="#paper-t001">Table 1</a></nav>
    <main id="article-contents">
      <section class="html-abstract"><div id="abstract"><section><h2>Abstract</h2>
        <div class="html-p">Abstract. ${prose}</div></section></div></section>
      <div id="results"><section><h2>2. Results</h2><section id="sub">
        <h3>2.1. Study groups</h3><div class="html-p">2.1. Study groups. ${prose}</div>
        <div id="paper-f001" class="html-fig-wrap"><div class="html-fig_img"><img></div>
          <div class="html-fig_description">Figure 1. ${prose}</div></div>
        <div id="paper-t001" class="html-table-wrap"><div class="html-table_wrap_discription">${copy}</div></div>
        <div class="html-table_show mfp-hide"><div class="html-caption">${copy}</div></div>
      </section></section></div>
      <section><div id="supp"><section><h2>Supplementary Materials</h2><div class="html-p">Supplementary Materials. ${prose}</div></section></div></section>
      <div id="Author_Contributions_a4"><section><h2>Author Contributions</h2><div class="html-p">Author Contributions. ${prose}</div></section></div>
      <div id="References_a5"><section id="html-references_list"><h2>References</h2><ol><li>One citation.</li></ol></section></div>
      <section id="FiguresandTables"><div id="media_paper-f001" class="html-fig-wrap">Figure 1. ${prose}</div>
        <div class="html-fig_show mfp-hide"><div>Figure 1. ${prose}</div></div></section>
      <section id="html-copyright">${prose}</section>
    </main>`);
  assert.deepEqual(result.titles, ['Abstract', '2. Results', '2.1. Study groups',
    'Supplementary Materials', 'Author Contributions', 'References']);
  assert.equal(result.bodies.length, 5, JSON.stringify(result.bodies));
  assert.deepEqual(result.bodies.at(-1), ['References', 'One citation.']);
  assert.deepEqual(result.captions, [['figure-caption', '2.1. Study groups', 'paper-f001'],
    ['table-caption', '2.1. Study groups', 'paper-t001']]);
  assert.ok(result.anchored);
  assert.ok(result.stable);
});

test('MDPI root fallback excludes popup copies and the copyright notice but keeps real footnotes', async t => {
  const result = await read(t, 'www.mdpi.com', `
    <article id="article-contents"><h2>Results</h2><div class="html-p">${prose}</div>
      <div class="html-table_show mfp-hide"><div class="html-p">Hidden duplicate. ${prose}</div></div>
      <section id="Figures"><div id="media_gallery" class="html-fig-wrap">Gallery copy. ${prose}</div></section>
      <section id="html-copyright">Copyright. ${prose}</section>
      <h2>Footnotes</h2><section class="html-fn_group"><div class="html-p">An explanatory note.</div></section>
      <section class="html-fn_group"><div class="html-p">Disclaimer/Publisher’s Note: ${prose}</div></section>
    </article>`);
  assert.deepEqual(result.bodies, [['Results', prose], ['Footnotes', 'An explanatory note.']]);
});

test('Frontiers keeps real subsection jumps and removes only an identical unanchored statement mirror', async t => {
  const markup = statement => `
    <nav><a href="#s1">Introduction</a><a href="#s2">Results</a><a href="#s3">Funding</a></nav>
    <article class="ArticleContent">
      <div id="s1"><h2>Introduction</h2><p>Introduction. ${prose}</p></div>
      <div id="s2"><h2>Results</h2><h3>Findings</h3><p>Results. ${prose}</p></div>
      <div id="s3"><h2>Funding</h2><p>Grants. ${prose}</p>
        <h3>Conflict of interest statement</h3><p>Declared interests. ${prose}</p></div>
      <div class="Statement__Conflictofinterest"><h3>Conflict of interest</h3><p>${statement}</p></div>
    </article>`;
  const mirrored = await read(t, 'www.frontiersin.org', markup('Declared interests. ' + prose));
  assert.deepEqual(mirrored.titles, ['Introduction', 'Results', 'Findings', 'Funding', 'Conflict of interest statement']);
  assert.ok(mirrored.anchored && mirrored.stable);
  const withoutToc = statement => markup(statement).replace(/<nav>.*<\/nav>/, '');
  const mirroredRoot = await read(t, 'www.frontiersin.org', withoutToc('Declared interests. ' + prose));
  assert.deepEqual(mirroredRoot.bodies, mirrored.bodies);
  const distinct = await read(t, 'www.frontiersin.org', withoutToc('A different disclosure.'));
  assert.deepEqual(distinct.bodies.at(-1), ['Conflict of interest', 'A different disclosure.']);
});
