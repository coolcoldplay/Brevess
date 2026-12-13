'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { extractNativePdfFigures } = require('../extension/core/pdf-native-figures.js');
const { scientificInlineText } = require('../extension/core/article-extractor.js');
require('../extension/core/cross-format-anchors.js');
const { savedArticlePublisherIdentity } = require('../extension/core/paper-reading.js');

test('opening the offline webpage keeps the verified publisher DOI only for that saved edition', () => {
  const doi = '10.1371/journal.pone.0325155', documentHash = 'a'.repeat(64);
  const saved = {documentId:'original', workspaceId:'article', doi, documentHash};
  const proof = {doi, documentHash, format:'html', evidence:'article-meta-doi', version:1};
  const original = {...saved, sourceFormat:'html', paperWorkspaceId:'article', automaticPaperIdentity:proof};
  assert.deepEqual(savedArticlePublisherIdentity(saved,original),proof);
  assert.deepEqual(savedArticlePublisherIdentity({...saved,publisherProof:proof},null),proof);
  for (const change of [{documentId:'other'}, {workspaceId:'other'}, {documentHash:'b'.repeat(64)}, {doi:'10.1371/other'}]) {
    assert.equal(savedArticlePublisherIdentity({...saved,...change},original),null);
  }
  assert.equal(savedArticlePublisherIdentity({...saved,publisherProof:{...proof,format:'pdf'}},null),null);
  assert.equal(savedArticlePublisherIdentity({...saved,publisherProof:proof},{...original,sourceRole:'supplement'}),null);
});

test('publisher equation hydration preserves the inline and display source identities', () => {
  for (const [open, close, type] of [['\\(', '\\)', 'math/tex'], ['\\[', '\\]', 'math/tex; mode=display']]) {
    const text = 'x^{2}';
    const hydrated = { nodeType: 1, classList: { contains: n => n === 'mathjax-tex' },
      querySelector: selector => selector === 'script[type^="math/tex"]' ? { textContent: text, type } : null };
    const plain = { nodeType: 3, nodeValue: open + text + close };
    assert.equal(scientificInlineText(hydrated), scientificInlineText(plain));
  }
});

function plosPages(endDoi) {
  const doi = '10.1371/journal.pone.0000001';
  const line = (str, x, y, height, width = 340) => ({
    str, transform: [height, 0, 0, height, x, y], width, height, hasEOL: true
  });
  const page = (pageNumber, items) => ({ pageNumber, view: [0, 0, 612, 792], textContent: { items } });
  return [
    page(1, [line('PLOS One Article title', 36, 744, 11),
      line('Fig 5. Observations from two viewing angles.', 156, 75, 8),
      line('Measurements were collected using', 156, 65, 8),
      line('PLOS One https://doi.org/' + doi + ' June 13, 2025 1/2', 36, 25, 9)]),
    page(2, [line('PLOS One Article title', 36, 744, 11),
      line('a common reference in both views (a, b).', 156, 708, 8),
      line('Panels (c, d) show the distribution.', 156, 698, 8),
      line('https://doi.org/' + endDoi, 156, 683, 8),
      line('Fig 6. An independent illustration.', 156, 292, 8)])
  ];
}

test('a publisher caption crosses the header only for its own article and figure DOI', () => {
  const extract = doi => extractNativePdfFigures({ pages: plosPages(doi) }).find(row => row.figureId === 'figure-5');
  const figure = extract('10.1371/journal.pone.0000001.g005');
  assert.equal(figure.captionComplete, true);
  assert.deepEqual(figure.captionPageNumbers, [1, 2]);
  assert.match(figure.caption, /using a common reference/);
  assert.doesNotMatch(figure.caption, /PLOS One|independent illustration|doi\.org/);
  for (const wrong of ['10.1371/journal.pone.0000001.g006', '10.1371/journal.pone.0000002.g005']) {
    assert.equal(extract(wrong).captionComplete, false);
    assert.doesNotMatch(extract(wrong).caption, /common reference/);
  }
});
