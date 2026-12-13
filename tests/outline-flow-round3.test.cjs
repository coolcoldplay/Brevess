const test = require('node:test');
const assert = require('node:assert/strict');
const { buildPdfSemanticIndex } = require('../extension/core/pdf-semantic-index.js');
const { createPdfSemanticCompatibilityAdapter } = require('../extension/core/pdf-semantic-compat.js');

const documentHash = 'c9'.repeat(32);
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
function read(pages, modify) {
  const built = buildPdfSemanticIndex({ documentHash, revision: 1, pages });
  const index = modify ? structuredClone(built) : built;
  modify?.(index);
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
  const focusById = new Map();
  for (const p of all) {
    const focus = quote => adapter.createNativeFocusRequest(p.paragraphId, p.normalizedStart, p.normalizedEnd, quote);
    const request = focus(p.expectedNormalizedQuote);
    assert.ok(request?.ranges.length);
    focusById.set(p.paragraphId, request);
    assert.equal(focus(p.expectedNormalizedQuote + '!'), null);
  }
  return { sections, index, focusById, text: index.paragraphs.map(p => p.normalizedText) };
}

const journal = 'Journal of Methods | (2025)19:204';
function columns(number, margin, first = 'the expected increase in model accuracy', caption = []) {
  return page(number, [
    ['This comparison examines the response', 683],
    ['to independent observations reported', 695],
    ['in the last study and demonstrates', 707],
    margin,
    ...caption,
    [first, 202, 310, 560],
    ['that occurs with more complete records', 214, 310, 560],
    ['across all available sets of observations.', 226, 310, 560]
  ]);
}

test('a repeated journal folio between columns is omitted from the highlight only with independent margin evidence', () => {
  const pages = [1, 2, 3].map(n => columns(n, [journal, 763, 40, 208, 8]));
  const { text, index, focusById } = read(pages);
  assert.equal(text.length, 3);
  for (const p of index.paragraphs) {
    assert.match(p.normalizedText, /demonstrates the expected/);
    const focus = focusById.get(p.paragraphId);
    assert.equal(focus.ranges.length, 2);
    assert.ok(!focus.ranges.some(r => r.quote.includes(journal)));
  }
  assert.ok(read(pages.slice(0, 1)).text.some(s => s.includes(journal)));
});

test('right-aligned running titles need matching text on another page', () => {
  const pages = [1, 2].map(n => columns(n, ['A Detailed Investigation of Rainfall', 28, 405, 560, 7]));
  const { text } = read(pages);
  assert.equal(text.length, 2);
  assert.match(text[0], /demonstrates the expected/);
  assert.throws(() => read(pages, index => {
    const ranges = index.layoutDiagnostics.repeatedFurnitureRanges;
    index.layoutDiagnostics.repeatedFurnitureRanges = ranges.filter(r => r.pageNumber === 1);
  }));
});

test('a smaller right-column legend stays selectable between two body fragments', () => {
  const pages = [1, 2].map(n => columns(n, [journal, 763, 40, 208, 8],
    'the expected increase in model accuracy', [
      ['Figure 3. Distribution of the observed data', 105, 310, 560, 8],
      ['in the group of retained samples.', 115, 310, 534, 8]
    ]));
  const { index, text, focusById } = read(pages);
  assert.match(text[0], /demonstrates the expected/);
  assert.match(text[1], /^Figure 3/);
  const ranges = focusById.get(index.paragraphs[0].paragraphId).ranges;
  assert.ok(ranges.every(r => !/Figure 3|Journal of Methods/.test(r.quote)));
});

test('a parenthetical citation continues from a full column, a separate heading does not', () => {
  const p = columns(1, ['intermediate results on the same issue', 719], '(Simons et al., 2025) the predicted increase');
  assert.match(read([p]).text[0], /issue \(Simons et al\., 2025\)/);
  p.spans[3].rect.right = 147;
  assert.ok(!read([p]).text[0].includes('Simons'));
});

test('a complete sentence can continue on another page only with observed first-line indent evidence', () => {
  const first = page(1, [['The preceding material describes the', 704], ['effect of the experimental procedure.', 716]]);
  function next(indent) {
    return page(2, [['This finding explains the results of the', 65],
      ['model in the following analysis.', 77], ['An independent test was carried out by', 100, indent],
      ['a different group of researchers.', 112]]);
  }
  assert.match(read([first, next(52)]).text[0], /procedure\. This finding/);
  assert.doesNotMatch(read([first, next(40)]).text[0], /This finding/);
});

test('hanging numbered steps start new paragraphs and retain their continuation lines', () => {
  const p = page(1, [['The conditions were as follows.', 72],
    ['(1)', 84, 40, 49, 8], ['First, measure the response to', 84, 60, 290, 8],
    ['stimulation while holding all other quantities fixed.', 96, 60, 290, 8],
    ['(2)', 108, 40, 49, 8], ['Second, examine the corresponding', 108, 60, 290, 8],
    ['effects under the initial conditions.', 120, 60, 290, 8]]);
  assert.deepEqual(read([p]).text, ['The conditions were as follows.',
    '(1) First, measure the response to stimulation while holding all other quantities fixed.',
    '(2) Second, examine the corresponding effects under the initial conditions.']);
});

test('three justified words require equal internal gaps and aligned column edges', () => {
  const make = middle => page(1, [['This example demonstrates that the', 60],
    ['high-throughput', 72, 40, 115], ['preclinical', 72, middle, 224], ['surveillance.', 72, 254, 290]]);
  assert.equal(read([make(145)]).text.length, 1);
  assert.ok(read([make(164)]).text.length > 1);
});

test('an embedded function definition begins a separate source block after its introduction', () => {
  const { text } = read([page(1, [['The following script was used:', 70],
    ['calculate <- function(value) {', 82], ['return(value)', 94], ['}', 106]])]);
  assert.deepEqual(text, ['The following script was used:', 'calculate <- function(value) { return(value) }']);
});

test('a bracketed reference at the next column does not continue an unfinished sentence', () => {
  const p = columns(1, ['a sentence ending at the bottom of a page', 719], '[19] Williams, K. Longitudinal studies.');
  assert.doesNotMatch(read([p]).text[0], /Williams/);
});
