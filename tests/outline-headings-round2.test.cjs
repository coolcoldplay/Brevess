const test = require('node:test');
const assert = require('node:assert/strict');
const { buildPdfSemanticIndex } = require('../extension/core/pdf-semantic-index.js');
const { createPdfSemanticCompatibilityAdapter } = require('../extension/core/pdf-semantic-compat.js');

const documentHash = 'ab'.repeat(32);
function page(pageNumber, lines) {
  let text = '';
  const spans = lines.map(([value, top, fontName = 'body', fontSize = 10, left = 40, right = 290]) => {
    if (text) text += '\n';
    const start = text.length;
    text += value;
    return { text: value, start, end: text.length, fontName, fontSize,
      rect: { left, right, top, bottom: top + fontSize } };
  });
  return { pageNumber, pageWidth: 600, pageHeight: 800, text, spans };
}

function read(pages, outline) {
  const identity = { documentHash, revision: 1, documentId: 'sha256:' + documentHash, adapterId: 'pdf-native' };
  const index = buildPdfSemanticIndex({ documentHash, revision: 1, pages, outline });
  const structure = { ...identity, version: '1.0.0-pdf-native', nodes: [],
    pages: pages.map(({ pageNumber }) => ({ pageNumber })),
    paragraphs: pages.map(({ text, pageNumber }, order) => ({ paragraphId: 'pdf-page-' + pageNumber,
      sourceKey: 'pdf-page-' + pageNumber, pageNumber, text, displayText: text, order })) };
  const adapter = createPdfSemanticCompatibilityAdapter({
    semanticDocument: { ...identity, schemaVersion: 1, index, documentGeneration: 1, pageCount: pages.length },
    nativeDocument: { structure, documentGeneration: 1, pageCount: pages.length }
  });
  const flatten = nodes => nodes.flatMap(node => [node, ...flatten(node.children)]);
  const sections = flatten(adapter.semanticNavigation.sections);
  const targets = sections.flatMap(s => s.paragraphTargets);
  assert.deepEqual(targets.map(t => t.paragraphId).sort(), index.paragraphs.map(p => p.paragraphId).sort());
  for (const target of targets) {
    assert.ok(adapter.createNativeFocusRequest(target.paragraphId, target.normalizedStart,
      target.normalizedEnd, target.expectedNormalizedQuote)?.ranges.length);
  }
  assert.deepEqual(sections.filter(s => s.source === 'embedded-outline').map(s => s.outlinePath),
    outline.map(o => o.outlinePath));
  for (const section of sections.filter(s => s.source === 'inferred')) {
    const { pageNumber, start, end } = section.target;
    assert.equal(section.target.kind, 'heading');
    assert.equal(section.target.expectedNormalizedQuote, pages[pageNumber - 1].text.slice(start, end));
    assert.equal(section.analysisSectionId, `pdf-fallback-section:${documentHash}:${pageNumber}:${start}:${end}`);
    assert.equal(section.outlinePath, undefined);
  }
  return sections;
}

const body = label => label + ' has enough original, continuous prose to distinguish it from short labels.';
const article = page(1, [['Study', 40, 'title', 20], ['Discussion', 80, 'major', 14],
  ...Array.from({ length: 7 }, (_, i) => [body('Finding ' + i), 110 + i * 14])]);
const bookmarks = [
  { title: 'Study', pageNumber: 1, level: 1, outlinePath: [0] },
  { title: 'Discussion', pageNumber: 1, level: 2, outlinePath: [0, 0] },
  { title: 'Fig. 1 Plot', pageNumber: 1, level: 2, outlinePath: [0, 1] }
];

test('a printed Methods section with repeated subheads precedes trailing figure bookmarks', () => {
  const methods = page(2, [['Methods', 40, 'major', 14], ['Design', 65, 'minor', 10],
    [body('Design'), 80], ['Fig. 2 Overview', 112, 'minor', 10], [body('This caption'), 125],
    ['Statistics', 150, 'minor', 10], [body('Statistics'), 165],
    ['Data availability', 190, 'major', 14], [body('Our dataset'), 215]]);
  const rows = read([article, methods], bookmarks);
  assert.deepEqual(rows.map(n => n.title),
    ['Study', 'Discussion', 'Methods', 'Design', 'Statistics', 'Data availability', 'Fig. 1 Plot']);
  assert.deepEqual(rows[2].children.map(n => n.level), [3, 3]);
  assert.equal(rows[3].paragraphTargets[0].expectedNormalizedQuote, body('Design'));
  assert.equal(rows[4].paragraphTargets[0].expectedNormalizedQuote, body('Statistics'));
  assert.equal(rows[5].parentSectionId, rows[0].sectionId);
});

test('single labels do not seed a subsection style and bookmarked Methods is never cloned', () => {
  const methods = page(2, [['Methods', 40, 'major', 14], ['One label', 65, 'minor', 10], [body('Study'), 80]]);
  assert.deepEqual(read([article, methods], bookmarks).map(s => s.title), ['Study', 'Discussion', 'Methods', 'Fig. 1 Plot']);
  const original = [...bookmarks, { title: 'Methods', pageNumber: 2, level: 2, outlinePath: [0, 2] }];
  assert.equal(read([article, methods], original).filter(s => s.source === 'inferred').length, 0);
});

test('a bottom-of-page bookmark keeps its native page while paragraph ownership follows its unique printed number', () => {
  const first = page(1, [['Introduction', 60, 'major', 14], [body('End of page'), 750]]);
  const second = page(2, [[body('Before the heading'), 60], ['2. Evaluation', 400, 'major', 14],
    [body('After the heading'), 425]]);
  const outline = [{ title: 'Introduction', level: 1, pageNumber: 1, outlinePath: [0] },
    { title: 'Evaluation', level: 1, pageNumber: 1, targetTop: 742, outlinePath: [1] }];
  const [intro, evaluation] = read([first, second], outline);
  assert.equal(evaluation.target.kind, 'page');
  assert.equal(evaluation.target.pageNumber, 1);
  assert.equal(evaluation.matchStatus, 'unresolved');
  assert.equal(evaluation.paragraphBinding, 'printed-heading');
  assert.ok(intro.paragraphTargets.some(t => t.expectedNormalizedQuote.includes('Before the heading')));
  assert.deepEqual(evaluation.paragraphTargets.map(t => t.expectedNormalizedQuote), [body('After the heading')]);
  const ambiguous = page(2, [['2. Evaluation', 80, 'major', 14], [body('Part one'), 110],
    ['3. Evaluation', 160, 'major', 14], [body('Part two'), 185]]);
  assert.notEqual(read([first, ambiguous], outline)[1].paragraphBinding, 'printed-heading');
});

test('a shared destination on page two can own the inline abstract printed on page one', () => {
  const first = page(1, [['Abstract.', 80, 'major', 10, 40, 90], [body('Abstract text'), 80, 'body', 10, 93, 290]]);
  const second = page(2, [['Introduction', 40, 'major', 14], [body('Introduction text'), 70]]);
  const [abstract, intro] = read([first, second], ['Abstract', 'Introduction'].map((title, i) =>
    ({ title, pageNumber: 2, targetTop: 40, targetLeft: 40, level: 1, outlinePath: [i] })));
  assert.equal(abstract.pageNumber, 2);
  assert.equal(abstract.target.kind, 'page');
  assert.deepEqual(abstract.paragraphTargets.map(t => t.expectedNormalizedQuote), [body('Abstract text')]);
  assert.deepEqual(intro.paragraphTargets.map(t => t.expectedNormalizedQuote), [body('Introduction text')]);
});

test('an issue page promotes the actual two-line title, preserving the byline in the article text', () => {
  const preceding = Array.from({ length: 8 }, (_, i) => [body('Earlier ' + i), 50 + i * 14]);
  const issue = page(1, [...preceding, ['Supporting Online Material', 180, 'small', 7],
    ['Materials and Methods', 192, 'small', 7], ['An Article Starting', 260, 'large', 21, 190, 440],
    ['Halfway Down the Page', 284, 'large', 21, 165, 465],
    ['Alice Example,', 320, 'large', 11, 190, 280], ['1', 320, 'large', 7, 280, 287],
    ['B. Author', 320, 'large', 11, 290, 350], [body('New article'), 342, 'summary', 10, 150, 480],
    [body('New continuation'), 354, 'summary', 10, 150, 480]]);
  const { headings, paragraphs } = buildPdfSemanticIndex({ documentHash, revision: 1, pages: [issue] });
  assert.deepEqual(headings.map(h => h.normalizedText), ['An Article Starting Halfway Down the Page']);
  assert.equal(headings[0].level, 1);
  assert.ok(paragraphs.some(p => p.normalizedText.includes('Alice Example')));
  assert.ok(paragraphs.some(p => p.normalizedText.includes('Materials and Methods')));
});

test('a large two-line graphic label without a byline does not become a new article', () => {
  const graphic = page(1, [...Array.from({ length: 8 }, (_, i) => [body('Content ' + i), 50 + i * 14]),
    ['A Chart Label', 260, 'large', 21], ['Second Line', 284, 'large', 21],
    ['Distance', 320], [body('Axis one'), 342, 'body', 10, 150, 480], [body('Axis two'), 354, 'body', 10, 150, 480]]);
  const { headings } = buildPdfSemanticIndex({ documentHash, revision: 1, pages: [graphic] });
  assert.ok(!headings.some(h => h.normalizedText === 'A Chart Label Second Line'));
});
