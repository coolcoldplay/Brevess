const test = require('node:test');
const assert = require('node:assert/strict');
const { buildPdfSemanticIndex } = require('../extension/core/pdf-semantic-index.js');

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
