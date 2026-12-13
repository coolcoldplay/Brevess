const test = require('node:test');
const assert = require('node:assert/strict');
const { buildPdfSemanticIndex } = require('../extension/core/pdf-semantic-index.js');
const { extractNativePdfFigures } = require('../extension/core/pdf-native-figures.js');
const { retainPdfOriginalTextContent } = require('../extension/core/pdf-text-projection.js');

function indexWithCaption(continuation, next) {
  let text = '';
  const spans = [];
  function span(label, fontName, left, right, top, separator = '\n') {
    if (text.length) text += separator;
    const start = text.length;
    text += label;
    spans.push({ text: label, start, end: text.length, fontName, fontSize: 10,
      rect: { left, right, top, bottom: top + 10 } });
  }
  span('Introduction', 'section', 20, 91, 20);
  span('Body text with ordinary typography and enough context. '.repeat(9), 'body', 20, 282, 40);
  span('Figure 1:', 'label', 312, 350, 80);
  span('A distribution across the sampled sources', 'section', 354, 555, 80, ' ');
  continuation(span);
  next(span);
  span('Results', 'section', 20, 73, 180);
  return buildPdfSemanticIndex({ documentHash: 'caption-heading-test', revision: 2,
    pages: [{ pageNumber: 2, pageWidth: 610, pageHeight: 790, text, spans }] });
}

test('a numbered multi-line caption stays available for exact Figure lookup even in the section font', () => {
  const index = indexWithCaption(span => {
    span('in two regions.', 'section', 312, 386, 91);
    span('7.8 million samples remained', 'section', 390, 555, 91, ' ');
    span('after matching all sources.', 'section', 312, 485, 102);
  }, span => span('Evaluation criteria', 'section', 312, 415, 139));
  assert.deepEqual(index.headings.map(h => h.normalizedText), ['Introduction', 'Evaluation criteria', 'Results']);
  assert.match(index.paragraphs.map(p => p.normalizedText).join(' '),
    /Figure 1: A distribution across the sampled sources in two regions\. 7\.8 million samples remained after matching all sources\./u);
});

test('an adjacent section in another column is still a heading', () => {
  const index = indexWithCaption(() => {}, span => span('Additional analysis', 'section', 20, 135, 91));
  assert.ok(index.headings.some(h => h.normalizedText === 'Additional analysis'));
});

test('full-width PDF captions use the source order when the reader projects the page into columns', () => {
  const item = (str, x, y, width, hasEOL = false) => ({
    str, width, height: 9, hasEOL, transform: [9, 0, 0, 9, x, y]
  });
  const label = item('Figure 1.', 42, 82, 38);
  const title = item('Experimental and data analyses procedures.', 90, 82, 182, true);
  const detail = item('(A) Recording position. (B) Signal processing.', 42, 71, 236, true);
  const ordered = retainPdfOriginalTextContent(
    { items: [label, detail, title] }, { items: [label, title, detail] }
  );
  const [figure] = extractNativePdfFigures([{ pageNumber: 3, textContent: ordered }]);
  assert.equal(figure.caption, 'Figure 1. Experimental and data analyses procedures. (A) Recording position. (B) Signal processing.');
  assert.deepEqual(figure.panelHints, ['A', 'B']);
});

test('an artwork page pointer cannot replace its numbered caption on the next page', () => {
  const [figure] = extractNativePdfFigures([
    { pageNumber: 4, text: 'Extended Data Fig. 3 | See next page for caption.' },
    { pageNumber: 5, text: 'Extended Data Fig. 3 | Quantification of optical signals. (A) Measurements across regions.' }
  ]);
  assert.equal(figure.figureId, 'figure-ed3');
  assert.equal(figure.pageNumber, 5);
  assert.match(figure.caption, /Quantification of optical signals/u);
});

test('uppercase comma and range markers require corroborating panel clauses', () => {
  const { nativePdfCaptionPanelHints: hints } = require('../extension/core/pdf-native-figures.js');
  assert.deepEqual(hints('Figure 4. A, Correlation. B, Scatter plot. C-E, Additional comparisons.'), ['A', 'B', 'C', 'D', 'E']);
  assert.deepEqual(hints('Figure 1. (A) Image. B, Comparison. C, Map. Conditions: D, dorsal; L, lateral.'), ['A', 'B', 'C']);
  assert.deepEqual(hints('Figure 7. D, Dorsal orientation.'), []);
});

test('supplemental plate titles recover their own legend and adjacent continuation from the same PDF', () => {
  const { recoverSupplementalPlateCaptions, nativePdfCaptionPanelHints } = require('../extension/core/pdf-native-figures.js');
  const figure = { figureId: 'plate-one', kind: 'supplemental', figureNumber: 'S1', pageIndex: 1,
    caption: 'Figure S1. Measured reflectance across regions', image: { sha256: 'original-image' } };
  const manifest = { documentFingerprint: 'doc-a', figures: [figure] };
  const page = (pageNumber, text) => ({ pageNumber, kind: 'pdf-page-text', text });
  const structure = { documentHash: 'doc-a', paragraphs: [
    page(2, 'Supplementary Figure 1. Measured reflectance across regions. (a) Overview. (b) Surface map.'),
    page(3, '(c) Reference spectrum. Signal was collected'),
    page(4, 'under daylight. (d) Composite view.'),
    page(5, 'Supplementary Table 1. Calibrated references.')
  ] };
  const [enriched] = recoverSupplementalPlateCaptions(manifest, structure).figures;
  assert.equal(enriched.image, figure.image);
  assert.equal(enriched.figureId, figure.figureId);
  assert.deepEqual(enriched.captionPageNumbers, [2, 3, 4]);
  assert.deepEqual(nativePdfCaptionPanelHints(enriched.caption), ['A', 'B', 'C', 'D']);
  assert.doesNotMatch(enriched.caption, /Calibrated references/);
  assert.equal(recoverSupplementalPlateCaptions(manifest, { ...structure, documentHash: 'other' }), manifest);
  for (const paragraphs of [
    [page(2, 'Supplementary Figure 1. Different optical experiment. (a) Noise histogram.')],
    [page(2, structure.paragraphs[0].text + ' Figure 2. A separate legend.')],
    [page(2, structure.paragraphs[0].text), page(2, 'Unrelated body text.')],
    [page(2, structure.paragraphs[0].text), page(3, structure.paragraphs[0].text)]
  ]) assert.equal(recoverSupplementalPlateCaptions(manifest, { ...structure, paragraphs }), manifest);
});
