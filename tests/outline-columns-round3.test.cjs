const test = require('node:test');
const assert = require('node:assert/strict');
const { orderPdfTextSegmentsByGeometry: order, orderPdfTextContentForReading } =
  require('../extension/core/pdf-text-projection.js');

const bounds = { left: 0, right: 1000, top: 0, bottom: 500 };
function layout(starts = [55, 290, 525, 760], width = 187) {
  const rows = [];
  for (let i = 0; i < 16; i++) {
    const top = 55 + i * 15 + Math.floor(i / 4) * 22;
    starts.forEach((left, column) => rows.push({
      id: column + '-' + i, text: i % 4 === 3 ? 'and the observed result.' : 'the measured mean response',
      rect: { left, right: left + width - i % 4 * 4, top, bottom: top + 11 }
    }));
  }
  return rows;
}
const ids = rows => rows.map(s => s.id);
function expected(rows) {
  return ids([...rows].sort((a, b) => a.rect.left - b.rect.left || a.rect.top - b.rect.top));
}

test('four sustained prose columns use measured gutters with either stream order', () => {
  const rows = layout([47, 272, 526, 756]);
  const target = expected(rows);
  assert.deepEqual(ids(order(rows, bounds)), target);
  assert.deepEqual(ids(order([...rows].reverse(), bounds)), target);
  const result = order(rows, bounds);
  assert.deepEqual(ids(order(result, bounds)), target);
  assert.ok(result.every(s => !Object.hasOwn(s, 'sourceIndex')));
});

test('three supported columns retain their reading order', () => {
  const rows = layout([75, 370, 665], 263);
  assert.deepEqual(ids(order(rows, bounds)), expected(rows));
});

test('numeric table cells do not provide four prose columns', () => {
  const rows = layout().map((s, i) => ({ ...s, text: (10 + i / 10).toFixed(1) + ' ± 0.3' }));
  assert.deepEqual(ids(order(rows, bounds)), ids(rows));
});

test('a short grid or an interrupted gutter cannot establish four columns', () => {
  const rows = layout();
  const grid = rows.slice(0, 20);
  assert.notDeepEqual(ids(order(grid, bounds)), expected(grid));
  rows.push({ id: 'across', text: 'Table 1. Comparative annual results across the four reporting regions.',
    rect: { top: 157, bottom: 169, left: 38, right: 972 } });
  const result = order(rows, bounds);
  assert.deepEqual(ids(result).sort(), ids(rows).sort());
  const idsBefore = ids(result).slice(0, ids(result).indexOf('across'));
  assert.ok(idsBefore.includes('3-0'));
  assert.ok(!idsBefore.includes('0-15'));
});

test('a whole page of sideways horizontal type retains its original stream', () => {
  for (const direction of [-1, 1]) {
    const items = layout().map(s => ({ str: s.text, dir: 'ltr', height: 11, width: 175,
      transform: [0, direction * 11, -direction * 11, 0, s.rect.top, s.rect.left] }));
    const content = { items };
    assert.equal(orderPdfTextContentForReading(content, { view: [0, 0, 500, 1000] }), content);
  }
});

test('a rotated side note does not disable sorting the ordinary body', () => {
  const rows = layout();
  const body = rows.map(s => ({ str: s.text, id: s.id, dir: 'ltr', height: 11, width: 180,
    transform: [11, 0, 0, 11, s.rect.left, 500 - s.rect.bottom] }));
  const margin = { str: 'Note', dir: 'ltr', height: 8, width: 21, transform: [0, 8, -8, 0, 3, 308] };
  const result = orderPdfTextContentForReading({ items: [margin, ...body] }, { view: [0, 0, 1000, 500] });
  assert.equal(result.items.filter(item => item === margin).length, 1);
  assert.deepEqual(ids(result.items.filter(item => item !== margin)), expected(rows));
});

test('three narrow bands with broad gutters use the prose fallback only when sustained', () => {
  const rows = layout([70, 370, 670], 202);
  assert.deepEqual(ids(order(rows, bounds)), expected(rows));
  const sparse = rows.slice(0, 15);
  assert.notDeepEqual(ids(order(sparse, bounds)), expected(sparse));
});
