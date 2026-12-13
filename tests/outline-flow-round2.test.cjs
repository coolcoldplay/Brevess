const test = require('node:test');
const assert = require('node:assert/strict');
const { buildPdfSemanticIndex } = require('../extension/core/pdf-semantic-index.js');
const { createPdfSemanticCompatibilityAdapter } = require('../extension/core/pdf-semantic-compat.js');

const documentHash = 'a9'.repeat(32);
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

test('run-in title and body retain separate source offsets when a bookmark is missing', () => {
  const p = page(1, [
    ['Numerical accuracy.', 80, 40, 132, 10, 'heavy'],
    ['We evaluated the approximation', 80, 142, 290],
    ['and reported the maximum observed error.', 93],
    ['This next sentence is separate.', 130]
  ]);
  const { index, text } = read([p]);
  assert.deepEqual(text, ['Numerical accuracy.',
    'We evaluated the approximation and reported the maximum observed error.',
    'This next sentence is separate.']);
  assert.equal(index.paragraphs[1].ranges[0].start, p.spans[1].start);
  assert.equal(index.paragraphs[0].ranges.at(-1).end, p.spans[0].end);
});

test('a caption, an emphasized inline word and a font change before a margin do not become title paragraphs', () => {
  for (const [prefix, rest] of [
    ['Figure 7.', 'Effect of power on interference'],
    ['Earlier reports', 'Demonstrated this observation'],
    ['Experimental design.', 'A comparison in a legend']
  ]) {
    const { text } = read([page(1, [[prefix, 90, 40, 140, 10, 'heavy'], [rest, 90, 150, 290],
      ['with matched control groups.', prefix === 'Experimental design.' ? 150 : 103]])]);
    assert.ok(text[0].includes(rest));
  }
});

test('a short aligned tail finishes the preceding page, while displaced labels stay separate', () => {
  function check(left) {
    return read([page(1, [['We analyzed the combined results of', 715]]),
      page(2, [['the comparison for each of the tested groups', 60], ['in turn.', 73, left, left + 32]])]);
  }
  assert.deepEqual(check(40).text, ['We analyzed the combined results of the comparison for each of the tested groups in turn.']);
  assert.equal(check(55).text[0], 'We analyzed the combined results of');
});

test('a final small-type caption stays selectable between two continued body pages', () => {
  const result = read([
    page(1, [['The experiment established that the subjects', 343], ['were able to maintain their responses to', 356],
      ['Figure 3. Mean response times measured over three weeks.', 690, 40, 540, 8]]),
    page(2, [['repeated stimuli and that responses were', 60], ['stable across all the test sessions.', 73]])
  ]);
  assert.equal(result.text.length, 2);
  assert.match(result.text[0], /responses to repeated stimuli/);
  assert.match(result.text[1], /^Figure 3\./);
  assert.deepEqual([...new Set(result.index.paragraphs[0].ranges.map(r => r.pageNumber))], [1, 2]);
});

test('a full-size legend cannot justify a midpage cross-page join', () => {
  const { text } = read([
    page(1, [['An incomplete paragraph has enough words', 343], ['for a full line at the end of the column', 356],
      ['Figure 3. Mean response times measured over three weeks.', 690, 40, 540]]),
    page(2, [['repeated stimuli and that responses were', 60], ['stable across all the test sessions.', 73]])
  ]);
  assert.equal(text.length, 3);
});

test('a split caption label and a full-width panel description do not absorb a column continuation', () => {
  const { text } = read([
    page(1, [['The analysis of the specimens was mainly', 712]]),
    page(2, [['FIGURE 2', 211, 55, 93, 7, 'heavy'],
      ['(A) Samples on the left, and (B) control specimens on the right.', 219, 55, 543, 7],
      ['ascribed to the unusual shape of the grains', 255],
      ['visible in the micrographs.', 268]])
  ]);
  assert.match(text[0], /mainly ascribed/);
  assert.match(text.slice(1).join(' '), /FIGURE 2.*control specimens/);
});

test('a right-side running title with mixed fonts must recur on three pages', () => {
  function article(count) {
    return read(Array.from({ length: count }, (_, i) => page(i+1, [
      ['Evolutionary history of the nematode', 29, 325, 473, 8],
      ['C. elegans', 29, 476, 541, 8, 'italic'],
      ['Distinct text for the research material on page ' + (i+1) + '.', 90]])));
  }
  assert.equal(article(3).text.some(value => value.includes('nematode')), false);
  assert.equal(article(2).text.some(value => value.includes('nematode')), true);
});

test('raised inline math preceding the baseline fragment keeps the native order and offsets', () => {
  const p = page(1, [
    ['The preceding expression has variable x', 80, 40, 234],
    ['d', 79, 259, 263, 7, 'script'],
    ['i', 83, 234, 237, 7, 'script'],
    ['in R', 80, 239, 258],
    ['and denotes a point in the vector space.', 93]
  ]);
  const { text } = read([p]);
  assert.equal(text.length, 1);
  assert.match(text[0], /variable x d i in R and/);
});

test('continued numbered references need consecutive numbers, dates and author evidence before declarations', () => {
  function run(numbers, surname) {
    const rows = [['Data availability', 75, 40, 130, 11, 'title'], ['All data are publicly available.', 95]];
    for (const [i, n] of numbers.entries()) {
      rows.push([n+'.', 145 + i*11, 40, 49, 7], [surname + ' A historical survey in applied mathematics (2020).', 145 + i*11, 54, 275, 7]);
    }
    rows.push(['Acknowledgements', 211, 40, 110, 8, 'title'], ['We thank our collaborators for their time.', 225]);
    return read([page(1, rows)]).index.paragraphs.filter(p => p.referenceEntry);
  }
  assert.deepEqual(run([51,52,53,54], 'Smith, J.').map(p => p.referenceEntryNumber), [51,52,53,54]);
  assert.equal(run([51,52,54,55], 'Smith, J.').length, 0);
  assert.equal(run([51,52,53,54], 'Appendix.').length, 0);
});

test('a numbered equation and aligned variable definitions remain in the sentence, including the number', () => {
  function equation(label, description) {
    return read([page(1, [
      ['The observed relationship may be expressed as', 95],
      ['A = k × l,', 116, 134, 185], [label, 116, 275, 290],
      [description, 139], ['corresponding to the experiment.', 152]
    ])]);
  }
  const result = equation('(12)', 'where k is a fitted coefficient');
  assert.deepEqual(result.text, [
    'The observed relationship may be expressed as A = k × l, (12) where k is a fitted coefficient corresponding to the experiment.'
  ]);
  assert.ok(equation('(12)', 'The next issue to consider is').text.length > 1);
  assert.ok(equation('Table 12', 'where k is a fitted coefficient').text.length > 1);
});

test('an italic genus initial continues across columns only with its matching epithet', () => {
  function article(font) {
    return read([page(1, [
      ['We compared values found for', 735, 40, 279],
      ['S.', 735, 280, 290, 10, 'italic'],
      ['aureus', 72, 306, 338, 10, font], ['in the published data.', 72, 340, 547]
    ])]);
  }
  assert.deepEqual(article('italic').text, ['We compared values found for S. aureus in the published data.']);
  assert.equal(article('body').text.length, 2);
});

test('a mixed-case technical term with indentation and a font change starts a new paragraph', () => {
  const { text } = read([page(1, [
    ['Here we report the previous finding.', 120],
    ['scRNA analysis.', 133, 55, 136, 10, 'italic'],
    ['The dataset was analyzed', 133, 136, 290],
    ['by the same group.', 146]
  ])]);
  assert.deepEqual(text, ['Here we report the previous finding.', 'scRNA analysis. The dataset was analyzed by the same group.']);
});

test('a long continued paragraph maps real line breaks without selecting a page caption', () => {
  const column = (count, top, left) => Array.from({ length: count }, (_, i) => [
    'a line of continuous body text with measurement ' + i, top + i * 12, left, left + 246
  ]);
  const left = column(36, 300, 305);
  left[0][0] = 'Figure 3 summarizes these observations for';
  left.at(-1)[0] = 'the humidity values are associated with';
  const right = column(39, 242, 45);
  right.at(-1)[0] = 'the threshold selected in advance.';
  const caption = 'Figure 2. Projected values from independent measurements.';
  const pages = [page(1, left), page(2, [[caption, 193, 45, 550, 8], ...right])];
  const { index, focusById, text } = read(pages);
  assert.equal(text.length, 2);
  assert.equal(text[0], [...left, ...right].map(row => row[0]).join(' '));
  assert.equal(text[1], caption);
  const focus = focusById.get(index.paragraphs[0].paragraphId);
  assert.equal(focus.ranges.length, 2);
  assert.deepEqual(focus.ranges.map(r => r.quote), [pages[0].text, pages[1].text.slice(caption.length + 1)]);
  assert.equal(index.paragraphs[0].positionRuns.filter(r => r.kind === 'virtual-space').length, 1);
});
