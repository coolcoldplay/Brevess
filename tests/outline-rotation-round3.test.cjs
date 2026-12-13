const test = require('node:test');
const assert = require('node:assert/strict');
const { createCanonicalPdfPageRecord } = require('../extension/core/pdf-canonical-page.js');
const { buildPdfSemanticIndex, pdfSemanticCacheKey } = require('../extension/core/pdf-semantic-index.js');
const { createPdfSemanticCompatibilityAdapter } = require('../extension/core/pdf-semantic-compat.js');

const documentHash = 'fe'.repeat(32);
const identity = { documentHash, documentGeneration: 1, revision: 1, pageCount: 1,
  adapterId: 'pdf-native', documentId: 'sha256:' + documentHash };
const distances = [0, 14, 28, 68, 82, 96, 136, 150, 164];
function pageFixture(rotate, sideways, adjust) {
  const items = distances.map((offset, i) => ({
    str: ['The first line opens paragraph ', 'with a following line numbered ', 'then ends the paragraph at line '][i % 3] +
      (i + 1) + (i % 3 === 2 ? '.' : ''),
    width: 170, height: 10, fontName: 'normal', dir: 'ltr', hasEOL: true,
    transform: sideways ? [0, 10, -10, 0, 50 + offset, 40] : [10, 0, 0, 10, 40, 450 - offset]
  }));
  adjust?.(items);
  const page = { rotate, view: sideways ? [0, 0, 500, 320] : [0, 0, 320, 500] };
  const record = createCanonicalPdfPageRecord({ ...identity, pageNumber: 1, page, textContent: { items } });
  return { record, items };
}

for (const [rotate, sideways] of [[90, false], [0, true], [90, true], [0, false]]) {
  test(`viewport rotation ${rotate}, glyph quarter-turn ${sideways}: preserve native offsets and bounds`, () => {
    const { record, items } = pageFixture(rotate, sideways);
    const vertical = Boolean(rotate) !== sideways;
    assert.equal(record.text, items.map(item => item.str).join('\n'));
    assert.deepEqual(record.spans.filter(s => s.physicalBreakBefore).map(s => s.readingOrder),
      vertical ? [3, 6] : []);
    for (const [i, span] of record.spans.entries()) {
      const delta = distances[i];
      const expected = vertical ? (sideways
        ? { left: 40 + delta, top: 110, right: 50 + delta, bottom: 280 }
        : { left: 450 - delta, top: 40, right: 460 - delta, bottom: 210 })
        : { left: 40, top: 40 + delta, right: 210, bottom: 50 + delta };
      assert.deepEqual(span.rect, expected);
      assert.equal(record.text.slice(span.start, span.end), items[i].str);
    }
    const input = { ...identity, pages: [record] };
    const index = buildPdfSemanticIndex(input);
    const withoutMarkers = record.spans.map(({ physicalBreakBefore, ...span }) => span);
    assert.equal(pdfSemanticCacheKey(input) !== pdfSemanticCacheKey({ ...identity,
      pages: [{ ...record, spans: withoutMarkers }] }), vertical);
    assert.equal(index.paragraphs.length, 3);
    assert.equal(index.spans.length, items.length);
    for (const span of index.spans) {
      const source = record.spans.find(s => s.start === span.start && s.end === span.end);
      assert.deepEqual(span.geometry.rect, source.rect);
      assert.equal(span.geometry.precision, 'exact-source-span');
    }
    const structure = { ...identity, version: '1.0.0-pdf-native', nodes: [], pages: [{ pageNumber: 1 }],
      paragraphs: [{ paragraphId: 'pdf-page-1', sourceKey: 'pdf-page-1', pageNumber: 1,
        text: record.text, displayText: record.text, order: 0 }] };
    const adapter = createPdfSemanticCompatibilityAdapter({ semanticDocument: { ...identity, schemaVersion: 1, index },
      nativeDocument: { structure, documentGeneration: 1, pageCount: 1 } });
    const targets = adapter.semanticNavigation.sections.flatMap(node => node.paragraphTargets);
    assert.equal(targets.length, 3);
    for (const [i, target] of targets.entries()) {
      const quote = items.slice(3 * i, 3 * i + 3).map(item => item.str).join(' ');
      const focus = text => adapter.createNativeFocusRequest(target.paragraphId, target.normalizedStart,
        target.normalizedEnd, text);
      const request = focus(quote);
      assert.equal(request.mode, 'ranges');
      assert.equal(request.ranges[0].start, record.spans[i * 3].start);
      assert.equal(request.ranges.at(-1).end, record.spans[i * 3 + 2].end);
      for (const r of request.ranges) assert.equal(record.text.slice(r.start, r.end), r.quote);
      assert.equal(focus('X' + quote.slice(1)), null);
    }
  });
}

test('mixed, vertical-script, reverse-order and sparse layouts never seed physical breaks', () => {
  for (const adjust of [
    items => { items[4].transform = [10, 0, 0, 10, 50, 120]; },
    items => { items[2].dir = 'ttb'; },
    items => items.reverse(),
    items => items.splice(5),
    items => { items[5].transform[5] += 50; },
    items => { items[5].width = 0; }
  ]) {
    const { record } = pageFixture(0, true, adjust);
    assert.ok(record.spans.every(span => !Object.hasOwn(span, 'physicalBreakBefore')));
  }
});
