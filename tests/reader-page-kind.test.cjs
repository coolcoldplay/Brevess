const assert = require('node:assert/strict');
const test = require('node:test');
const { classify } = require('../extension/core/reading-focus-classifier.js');
const { classifyLiteratureUrl } = require('../extension/core/literature-url.js');

test('a Cell full-text route identifies a sparse paper without treating the journal homepage as a paper', () => {
  const sparsePage = { readable: true, textChars: 0, outline: [] };
  for (const [url, expected] of [
    ['https://www.cell.com/cell/fulltext/S0092-8674(26)01255-9', 'paper'],
    ['https://www.cell.com/cell/home', 'unknown']
  ]) {
    const articleRoute = classifyLiteratureUrl(url).recognized;
    assert.equal(classify({ ...sparsePage, articleRoute }).type, expected);
  }
});

test('publication metadata identifies an abstract-only paper while search results and blocked pages keep their own states', () => {
  const sparsePaper = { readable: true, meta: { title: 'Paper', author: 'Author', doi: '10.1234/example' } };
  assert.equal(classify(sparsePaper).type, 'paper');
  assert.equal(classify({ ...sparsePaper, searchPage: true }).type, 'nonpaper');
  assert.equal(classify({ ...sparsePaper, articleRoute: true, blocked: true }).type, 'unknown');
});

test('versioned eLife articles and the official Lens reader are article routes', () => {
  assert.ok(classifyLiteratureUrl('https://elifesciences.org/articles/46409v2').recognized);
  assert.ok(classifyLiteratureUrl('https://lens.elifesciences.org/46409/index.html').recognized);
  assert.equal(classifyLiteratureUrl('https://lens.elifesciences.org/').recognized, false);
});
