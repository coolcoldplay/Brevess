const test = require('node:test');
const assert = require('node:assert/strict');
const { highlights, inlineHighlights } = require('./helpers/offline-highlights.js');
const { validateUnifiedCategory } = require('../extension/core/category-store.js');
const { createUnifiedCategoryCatalog } = require('../extension/core/adaptive-catalog.js');
const cases = require('./fixtures/regex-evidence.js');
const catalog = createUnifiedCategoryCatalog();

for (const [id, { include, exclude }] of Object.entries(cases)) {
  for (const mode of ['word', 'sentence']) {
    test(id + ' retains evidence and rejects near misses in ' + mode + ' mode', () => {
      const errors = [];
      for (const [text, fragment] of include) {
        const hits = highlights(catalog[id], text, mode);
        if (!hits.some(hit => !fragment || hit.matchedKeyword.includes(fragment))) {
          errors.push('missed ' + (fragment || 'cue') + ' in ' + text);
        }
      }
      for (const text of exclude) {
        if (highlights(catalog[id], text, mode).length) errors.push('unexpected hit in ' + text);
      }
      assert.deepEqual(errors, []);
    });
  }
}

test('an exclusion applies to its own cue, even in sentence mode', () => {
  const text = 'A was not associated with B, but C was associated with D.';
  for (const mode of ['word', 'sentence']) {
    const hits = highlights(catalog.association_evidence, text, mode);
    assert.equal(hits.length, 1);
    assert.equal(hits[0].matchedText, mode === 'word' ? 'associated with' : text);
    assert.equal(hits[0].matchedKeyword, 'associated with');
    if (mode === 'word') assert.equal(hits[0].start, text.lastIndexOf('associated'));
  }
});

test('all built-ins validate and reject their own hard negatives', () => {
  for (const rule of Object.values(catalog)) {
    assert.deepEqual(validateUnifiedCategory(rule), [], rule.categoryId);
    if (!rule.enabledEngines.includes('regex')) continue;
    for (const text of rule.hardNegativeExamples) {
      assert.deepEqual(highlights(rule, text), [], rule.categoryId + ' / ' + text);
    }
  }
});

test('a formatted negation stays inside a single result without counting an association', () => {
  const rules = [catalog.association_evidence, catalog.result];
  const { hits, counts } = inlineHighlights(rules, ['X was ', 'not', ' associated with Y.']);
  assert.deepEqual(hits.map(h => h.matchedText), ['was not associated with']);
  assert.deepEqual(counts, { result: 1 });
  const split = inlineHighlights(rules, ['There was no ', 'significant', ' difference between groups.']);
  assert.deepEqual(split.hits.map(h => h.matchedText), ['There was no significant difference']);
});

test('a custom rule in a mixed selection keeps its per-node anchors and exclusions', () => {
  const custom = {
    categoryId: 'custom_note', builtIn: false,
    regex: { phrases: [], expressions: ['^note'], excludeExpressions: ['note omitted'] }
  };
  const parts = ['X was ', 'not', ' associated with Y. ', 'note added. ', 'note omitted.'];
  const { hits, counts } = inlineHighlights([catalog.association_evidence, custom], parts);
  assert.deepEqual(counts, { custom_note: 1 });
  assert.equal(hits[0].start, parts.join('').indexOf('note'));
  assert.equal(hits[0].matchedText, 'note');
  assert.equal(highlights(custom, 'note added, note omitted.', 'sentence').length, 0);
  assert.equal(highlights(custom, 'note added. note omitted.', 'sentence').length, 1);
});

test('an informative null or uncertainty is retained in the correct category', () => {
  const pairs = [
    ['result', 'association_evidence', 'X was not associated with Y.'],
    ['result', 'evidence', 'We found no evidence of an association between X and Y.'],
    ['confounding_reverse_causality', 'causal_effect', 'Residual confounding cannot be excluded.'],
    ['causal_overreach', 'causal_effect', 'The observational design precludes causal inference.'],
    ['proof_step', 'proof_claim', 'It follows from Lemma 2 that the bound holds.']
  ];
  for (const [keep, reject, text] of pairs) {
    const hits = highlights([catalog[reject], catalog[keep]], text);
    assert.deepEqual([...new Set(hits.map(h => h.category))], [keep], text);
  }
});

test('custom expressions and explicit empty exclusions take precedence over defaults', () => {
  const regex = {
    phrases: [], expressions: ['associated with'], excludeExpressions: [],
    excludePhrases: ['weakly associated with'], caseSensitive: false, wholeWord: true
  };
  const custom = createUnifiedCategoryCatalog({ association_evidence: { regex } }).association_evidence;
  assert.deepEqual(custom.regex, regex);
  assert.equal(highlights(custom, 'X was not associated with Y.').length, 1);
  assert.equal(highlights(custom, 'X was weakly associated with Y.').length, 0);
  assert.equal(highlights(catalog.association_evidence, 'X was not associated with Y.').length, 0);
});
