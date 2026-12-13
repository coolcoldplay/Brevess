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

function read(pages, outline = []) {
  const identity = { documentHash, revision: 1, adapterId: 'pdf-native',
    documentGeneration: 1, pageCount: pages.length, documentId: 'sha256:' + documentHash };
  const index = buildPdfSemanticIndex({ ...identity, pages, outline });
  const structure = { ...identity, version: '1.0.0-pdf-native', nodes: [],
    pages: pages.map(({ pageNumber }) => ({ pageNumber })),
    paragraphs: pages.map(({ text, pageNumber }, order) => ({ pageNumber, order, text, displayText: text,
      paragraphId: 'pdf-page-' + pageNumber, sourceKey: 'pdf-page-' + pageNumber })) };
  const adapter = createPdfSemanticCompatibilityAdapter({ semanticDocument: { ...identity, schemaVersion: 1, index },
    nativeDocument: { structure, documentGeneration: 1, pageCount: pages.length } });
  const flatten = items => items.flatMap(s => [s, ...flatten(s.children)]);
  const sections = flatten(adapter.semanticNavigation.sections);
  const targets = sections.flatMap(s => s.paragraphTargets);
  assert.deepEqual(targets.map(t => t.paragraphId).sort(), index.paragraphs.map(p => p.paragraphId).sort());
  for (const t of targets) assert.ok(adapter.createNativeFocusRequest(t.paragraphId,
    t.normalizedStart, t.normalizedEnd, t.expectedNormalizedQuote)?.ranges.length);
  return sections;
}

const bookmark = title => [{ title, pageNumber: 1, level: 1, outlinePath: [0] }];
const sentence = 'The passage continues at the original margin with enough text to confirm the running body.';

test('a publisher control character is ignored only in a complete bookmark match', () => {
  const [entry] = read([page(1, [['First section', 50, 'head'], [sentence, 70]])], bookmark('First\u0092section'));
  assert.equal(entry.title, 'First section');
  assert.equal(entry.target.expectedNormalizedQuote, 'First section');
  assert.deepEqual(entry.outlinePath, [0]);
  assert.equal(entry.paragraphTargets[0].expectedNormalizedQuote, sentence);
  const [partial] = read([page(1, [['First section embedded in prose', 50]])], bookmark('First\u0092section'));
  assert.equal(partial.matchStatus, 'unresolved');
});

test('kerned ligatures and a discretionary hyphen match while retaining the complete printed quote', () => {
  const p = page(1, [['Ef', 60, 'head', 10, 40, 50], ['fi', 60, 'lig', 10, 49, 56],
    ['ciency of long-term measure-', 60, 'head', 10, 55, 180], ['ments', 73, 'head', 10, 40, 70],
    [sentence, 92]]);
  const [section] = read([p], bookmark('Efficiency of long-term measurements'));
  assert.equal(section.target.expectedNormalizedQuote, 'Ef fi ciency of long-term measure- ments');
  assert.equal(section.paragraphTargets[0].expectedNormalizedQuote, sentence);
  const [wrong] = read([p], bookmark('Efficiency of longterm measurements'));
  assert.equal(wrong.matchStatus, 'unresolved');
});

test('repeated wide-gap run-ins become children, reversed and narrow-gap runs stay in the text', () => {
  const run = (title, top, inset = 130) => [[title, top, 'bold', 10, 40, 120],
    ['An opening phrase leads directly into the rest of the paragraph', top, 'body', 10, inset, 290],
    [sentence, top + 13]];
  const reversed = run('Reversed heading', 180);
  const first = page(1, [['Introduction', 40, 'head', 14], ...run('First heading', 72), ...run('Second heading', 116)]);
  const second = page(2, [...run('Third heading', 70), ...run('Inline emphasis', 124, 122),
    reversed[1], reversed[0], reversed[2]]);
  const [root, ...children] = read([first, second], bookmark('Introduction'));
  assert.deepEqual(children.map(s => s.title), ['First heading', 'Second heading', 'Third heading']);
  for (const child of children) {
    assert.equal(child.parentSectionId, root.sectionId);
    assert.equal(child.outlinePath, undefined);
    assert.match(child.paragraphTargets[0].expectedNormalizedQuote, /^An opening phrase/);
  }
  assert.match(children.at(-1).paragraphTargets.map(t => t.expectedNormalizedQuote).join(' '), /Reversed heading/);
});

test('small Methods headings can span fonts and include lower-case or numeric prefixes', () => {
  const p = page(1, [['Methods', 40, 'head', 15], ['Study design', 72, 'minor'],
    [sentence, 86], [sentence, 99], ['4-A analysis', 135, 'minor'], [sentence, 149], [sentence, 162],
    ['scRNA analysis', 200, 'minor'], [sentence, 214], [sentence, 227]]);
  const sections = read([p]);
  assert.deepEqual(sections.map(s => s.title), ['Methods', 'Study design', '4-A analysis', 'scRNA analysis']);
  assert.equal(sections[0].children.length, 3);
});

test('publisher information resumes after the bounded peer-review statement', () => {
  const p = page(1, [['Additional information', 40, 'head', 14], ...Array.from({ length: 6 }, (_, i) =>
    [sentence, 65 + i * 14]), ['Peer review information', 180, 'minor', 10, 40, 150],
    ['Journal thanks the reviewers.', 180, 'body', 10, 153, 290],
    ['Reprints and permissions', 210, 'minor'], ['Readers may request copies.', 225]]);
  const [parent, review] = read([p], bookmark('Additional information'));
  assert.equal(review.parentSectionId, parent.sectionId);
  assert.deepEqual(review.paragraphTargets.map(t => t.expectedNormalizedQuote), ['Journal thanks the reviewers.']);
  assert.ok(parent.paragraphTargets.some(t => t.expectedNormalizedQuote.includes('Reprints and permissions')));
});
