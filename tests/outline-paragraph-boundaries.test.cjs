const test = require('node:test');
const assert = require('node:assert/strict');
const { extractArticleFromOutline, getHeadingLevel, isHeadingElement, buildParagraphRecords } =
  require('../extension/core/article-extractor.js');
const { buildPdfSemanticIndex, pdfHanRowLabel } = require('../extension/core/pdf-semantic-index.js');
const { createPdfSemanticCompatibilityAdapter } = require('../extension/core/pdf-semantic-compat.js');
const { orderPdfTextSegmentsByGeometry, classifyPdfPageFurnitureSegments } =
  require('../extension/core/pdf-text-projection.js');

const documentHash = 'c1'.repeat(32);
function page(pageNumber, rows) {
  let text = '';
  const spans = rows.map(([value, top, left = 40, right = 290, fontSize = 10, fontName = 'body']) => {
    if (text.length) text += '\n';
    const start = text.length;
    text += value;
    return { text: value, start, end: text.length, rect: { left, right, top, bottom: top + fontSize }, fontName, fontSize };
  });
  return { pageNumber, pageWidth: 600, pageHeight: 800, spans, text };
}
function read(pages, outline = []) {
  const index = buildPdfSemanticIndex({ documentHash, revision: 1, pages, outline });
  const identity = { documentHash, revision: 1, documentId: 'sha256:' + documentHash, adapterId: 'pdf-native' };
  const structure = { ...identity, version: '1.0.0-pdf-native', nodes: [],
    pages: pages.map(({ pageNumber }) => ({ pageNumber })),
    paragraphs: pages.map(({ pageNumber, text }, order) => ({ paragraphId: 'pdf-page-' + pageNumber,
      sourceKey: 'pdf-page-' + pageNumber, text, displayText: text, order, pageNumber })) };
  const adapter = createPdfSemanticCompatibilityAdapter({
    semanticDocument: { ...identity, schemaVersion: 1, index, documentGeneration: 1, pageCount: pages.length },
    nativeDocument: { structure, documentGeneration: 1, pageCount: pages.length }
  });
  const flatten = nodes => nodes.flatMap(node => [node, ...flatten(node.children)]);
  const sections = flatten(adapter.semanticNavigation.sections);
  const all = sections.flatMap(node => node.paragraphTargets);
  assert.deepEqual(all.map(p => p.paragraphId).sort(), index.paragraphs.map(p => p.paragraphId).sort());
  for (const p of all) {
    const focus = quote => adapter.createNativeFocusRequest(p.paragraphId, p.normalizedStart, p.normalizedEnd, quote);
    assert.ok(focus(p.expectedNormalizedQuote)?.ranges.length);
    assert.equal(focus(p.expectedNormalizedQuote + '!'), null);
  }
  return { sections, index, text: index.paragraphs.map(p => p.normalizedText) };
}

test('flat sibling anchors fall back to one DOM walk without visiting the shared root', () => {
  const root = { querySelectorAll() { assert.fail('repeated article root'); } };
  const entries = ['Introduction', 'Results', 'Discussion'].map(title => ({ title, target: { tagName: 'H2' }, root }));
  assert.deepEqual(extractArticleFromOutline({ getElementById() {}, querySelectorAll() {} }, { entries }), []);
});

test('an unnumbered publisher heading requires the section wrapper and the publisher host', () => {
  const item = { tagName: 'DIV', classList: { contains: key => key === 'h1' },
    ownerDocument: { location: { hostname: 'acp.copernicus.org' } },
    closest: s => s === '.sec' ? {} : null, matches: s => s.includes('.sec[id] > .header-element') };
  assert.equal(isHeadingElement(item), true);
  assert.equal(getHeadingLevel(item), 2);
  assert.equal(isHeadingElement({ ...item, matches: () => false }), false);
  assert.equal(isHeadingElement({ ...item, ownerDocument: { location: { hostname: 'example.org' } } }), false);
});

test('glossary prose is retained under its own HTML heading', () => {
  const blocks = [{ kind: 'heading', level: 2, text: 'Abbreviations' },
    { kind: 'paragraph', text: 'ABC denotes the first three letters of the alphabet.' }];
  const records = buildParagraphRecords(blocks);
  assert.equal(records[0].sectionTitle, 'Abbreviations');
  assert.equal(records[0].sectionKind, 'abbreviation-list');
});

test('typeset number and ligature runs stay in the bookmark quote and out of the body', () => {
  const p = page(1, [['First paragraph.', 80], ['2.1', 126, 40, 55, 12, 'f1'],
    ['Ef', 126, 70, 81, 12, 'f1'], ['ﬁ', 126, 81, 86, 12, 'f2'], ['ciency.', 126, 87, 130, 12, 'f1'],
    ['The second paragraph begins here.', 151]]);
  const result = read([p], [{ title: 'Efficiency', pageNumber: 1, targetTop: 129, level: 1 }]);
  assert.equal(result.sections[0].matchStatus, 'resolved');
  assert.equal(result.sections[0].target.start, p.text.indexOf('2.1'));
  assert.deepEqual(result.text, ['First paragraph.', 'The second paragraph begins here.']);
});

test('a shared destination does not let an unmatched bookmark take the resolved section', () => {
  const p = page(1, [['Introduction', 90, 40, 120, 14], ['This belongs to the introduction.', 119]]);
  const { sections } = read([p], ['Abstract', 'Introduction'].map(title =>
    ({ title, pageNumber: 1, level: 1, targetTop: 90, targetLeft: 40 })));
  assert.deepEqual(sections.map(s => s.paragraphTargets.length), [0, 1]);
});

test('a native figure bookmark owns the caption and compact plot labels but never the next prose', () => {
  const p = page(1, [['Results', 70, 40, 120, 14], ['Body before the plot.', 105],
    ...['A', '0', '5', 'Time'].map((s, i) => [s, 181 + 26 * i, 60, 80, 8]),
    ['Fig. 1 | Overview of the measured interval.', 301, 40, 360, 8],
    ['The following body remains under Results.', 345]]);
  const { sections } = read([p], [{ title: 'Results', level: 1, pageNumber: 1, targetTop: 70 },
    { title: 'Fig. 1 Overview', level: 2, pageNumber: 1, targetTop: 301 }]);
  assert.equal(sections[0].paragraphTargets.length, 2);
  assert.deepEqual(sections[1].paragraphTargets.map(t => t.outlineRole),
    ['media-label', 'media-label', 'media-label', 'media-label', 'caption']);
});

test('a sentence can resume under a smaller caption on the next page, with both targets intact', () => {
  const previous = page(1, [['This sentence continues across a physical page and', 710, 305, 550]]);
  const next = page(2, [['Figure 1. A full caption about the plotted observations.', 246, 40, 550, 8],
    ['resumes just below the figure in the left column.', 299]]);
  const { index, text } = read([previous, next]);
  assert.equal(text.length, 2);
  assert.match(text[0], /and resumes/);
  assert.equal(index.paragraphs[0].ranges.at(-1).pageNumber, 2);
  assert.match(text[1], /^Figure 1/);
  const blocked = read([previous, next], [{ title: 'resumes just below the figure in the left column.', pageNumber: 2, level: 1 }]);
  assert.doesNotMatch(blocked.text[0], /resumes/);
});

test('an intervening section prevents a cross-page join even below a caption', () => {
  const { text } = read([page(1, [['An incomplete first page sentence followed by', 704]]),
    page(2, [['Figure 2. An independently selectable short caption.', 155, 40, 510, 8],
      ['Methods', 200, 40, 100, 15], ['some lowercase prose on the next page.', 222]])],
    [{ title: 'Methods', pageNumber: 2, level: 1, targetTop: 200 }]);
  assert.equal(text.length, 3);
});
test('inline abstract labels and bullets start paragraphs without splitting each visual line', () => {
  const { text } = read([page(1, [['Rationale: First statement.', 70], ['Methods: A long line', 82],
    ['continues here.', 94], ['Results: The outcome.', 106], ['• First item', 118], ['• Second item', 130]])]);
  assert.deepEqual(text, ['Rationale: First statement.', 'Methods: A long line continues here.',
    'Results: The outcome.', '• First item', '• Second item']);
});
test('a hanging bibliography with final years has distinct targets', () => {
  const { index } = read([page(1, [['References', 100, 40, 120, 14],
    ['River, D., Example title with a long', 136], ['journal description, 2011.', 148, 52],
    ['Stone, B., A second document with', 160], ['a later publication date, 2018.', 172, 52]])]);
  assert.deepEqual(index.paragraphs.map(p => p.referenceEntry), [true, true]);
});
test('a DOI and a compact folio form a footer, a page fraction in a table survives', () => {
  const items = page(1, [['Ratio 1/ 12', 510], ['Source', 760, 30, 80, 8],
    ['https://doi.org/10.1000/example', 760, 110, 330, 8], ['1/ 12', 760, 540, 580, 8]]).spans;
  const result = classifyPdfPageFurnitureSegments(items, { left: 0, top: 0, right: 600, bottom: 800 });
  assert.deepEqual(result.filter(s => s.furniture).map(s => s.text), items.slice(1).map(s => s.text));
});
test('aligned smaller bibliography columns restart after the upper right body', () => {
  const spans = page(1, [[40, 285], [315, 560]].flatMap(([l, r]) =>
    [60, 75, 90, 105, 232, 245, 258, 271, 284].map(y => [String(l) + '-' + y, y, l, r, y < 200 ? 10 : 8]))
    .concat([['References', 210, 40, 124, 14]])).spans;
  const sorted = orderPdfTextSegmentsByGeometry(spans, { left: 0, top: 0, right: 600, bottom: 800 });
  const values = sorted.map(item => item.text);
  assert.equal(new Set(values).size, spans.length);
  assert.ok(values.indexOf('315-105') < values.indexOf('References'));
  assert.ok(values.indexOf('References') < values.indexOf('40-232'));
});
test('overprinting Chinese titles is distinct from repetition at different positions', () => {
  const glyphs = [...'人人'].flatMap((char, i) => [0, 0.2, 0.4].map(dx =>
    [char, 84, 72 + 12 * i + dx, 84 + 12 * i + dx, 12]));
  const p = page(1, glyphs);
  assert.deepEqual(pdfHanRowLabel(p.spans, p.text), { text: '人人', repeats: 4 });
});
test('glyph-heavy Chinese headings recover depth and retain the raw focus offsets', () => {
  const p = page(1, [['2.1', 80, 40, 55, 12],
    ...[...'相关工作'].flatMap((s, i) => [0, .2, .4].map(dx => [s, 80, 68 + i*12 + dx, 80 + i*12 + dx, 12])),
    ...Array.from({ length: 96 }, (_, i) => ['文', 120 + 14 * Math.floor(i/24), 40 + i%24*10, 50 + i%24*10])]);
  const { sections } = read([p]);
  assert.equal(sections[0].title, '2.1 相关工作');
  assert.equal(sections[0].level, 3);
  assert.match(sections[0].target.expectedNormalizedQuote, /相 相 相/);
});
test('a small licensing footnote does not interrupt Chinese prose across pages', () => {
  const { sections, text } = read([
    page(1, [['这个段落跨越两页，正文最后一个词尚未写完，下页继', 701, 60, 530, 11],
      ['© 2022 Published under the Creative Commons license.', 733, 60, 450, 8]]),
    page(2, [['续说明具体的数据处理过程和统计结果。', 72, 60, 530, 11]])
  ]);
  assert.equal(text.length, 2);
  assert.match(text[0], /继\s*续说明/);
  assert.equal(sections[0].paragraphTargets[1].outlineRole, 'footnote');
});

test('duplicate unlocated bookmark labels stay ambiguous', () => {
  const p = page(1, [['Results', 70], ['One structured abstract paragraph.', 92],
    ['Results', 210], ['One article body paragraph.', 232]]);
  const { sections } = read([p], [{ title: 'Results', pageNumber: 1, level: 1 }]);
  assert.equal(sections[0].matchStatus, 'unresolved');
  assert.equal(sections[0].matchReason, 'ambiguous-title-without-target');
});
