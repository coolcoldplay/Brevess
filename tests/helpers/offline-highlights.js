const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

// Exercise the production phrase order, exclusion spans and sentence expansion.
const context = vm.createContext({ SciLLM: require('../../extension/core/sentence-boundary.js') });
function section(file, start, end) {
  const source = fs.readFileSync(path.join(__dirname, '../../extension', file), 'utf8');
  const a = source.indexOf(start);
  const b = source.indexOf(end, a + start.length);
  assert.ok(a >= 0 && b > a, 'Missing highlighter source in ' + file);
  return source.slice(a, b);
}

const helpers = section('popup.js', '// DOM-independent popup UI helpers: start',
  '// DOM-independent popup UI helpers: end');
const translate = vm.runInContext(helpers + '\nPopupUiHelpers.translateUnifiedRegexCategories', context);
const methods = section('content.js', '    buildRegexes(categories) {', '    getSentenceBlocks(root) {');
const Matcher = vm.runInContext('(class Matcher {' + methods + '})', context);

function highlights(category, text, mode = 'word') {
  const matcher = new Matcher();
  matcher.matchCounts = {};
  const rules = translate(Array.isArray(category) ? category : [category]);
  return Array.from(matcher.findMatches(text, matcher.buildRegexes(rules), mode));
}

function inlineHighlights(categories, parts) {
  const matcher = new Matcher();
  matcher.matchCounts = {};
  const nodes = parts.map(textContent => ({ textContent }));
  const hits = matcher.findWordMatches(nodes, matcher.buildRegexes(translate(categories)));
  return { hits: Array.from(hits), counts: matcher.matchCounts };
}

module.exports = { highlights, inlineHighlights };
