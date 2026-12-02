const test = require('node:test');
const assert = require('node:assert/strict');
const { decodeBoundedTiff, inspectBoundedTiff } = require('../extension/core/tiff-decoder.js');

function rgb16Tiff(little, predictor, metadataSize = 0) {
  const channels = [0, 32768, 65535, 65535, 32767, 0];
  const tags = [[256, 3, 1, 2], [257, 3, 1, 1], [258, 3, 3, 'bits'],
    [259, 3, 1, 1], [262, 3, 1, 2], [273, 4, 1, 'strip'], [277, 3, 1, 3],
    [278, 4, 1, 1], [279, 4, 1, 12], [317, 3, 1, predictor]];
  if (metadataSize) tags.push([34377, 1, metadataSize, 'metadata']);
  const bits = 8 + 2 + 12 * tags.length + 4;
  const offsets = { bits, strip: bits + 6, metadata: bits + 18 };
  const bytes = new Uint8Array(offsets.metadata + metadataSize);
  const view = new DataView(bytes.buffer);
  const u16 = (at, value) => view.setUint16(at, value, little);
  const u32 = (at, value) => view.setUint32(at, value, little);
  bytes.set(little ? [73, 73] : [77, 77]);
  u16(2, 42); u32(4, 8); u16(8, tags.length);
  tags.forEach(([tag, type, count, value], index) => {
    const at = 10 + 12 * index;
    u16(at, tag); u16(at + 2, type); u32(at + 4, count);
    if (typeof value === 'string') u32(at + 8, offsets[value]);
    else if (type === 3) u16(at + 8, value);
    else u32(at + 8, value);
  });
  [0, 1, 2].forEach(channel => u16(bits + channel * 2, 16));
  channels.forEach((v, i) => u16(offsets.strip + i * 2, predictor === 2 && i >= 3 ? v - channels[i - 3] : v));
  return bytes;
}

test('RGB16 uses original-endian unsigned channel deltas and maps full range to display pixels', () => {
  for (const little of [true, false]) {
    for (const predictor of [1, 2]) {
      const result = decodeBoundedTiff(rgb16Tiff(little, predictor, 14596));
      assert.deepEqual([result.width, result.height], [2, 1]);
      assert.deepEqual([...result.rgba], [0, 128, 255, 255, 255, 127, 0, 255]);
    }
  }
});

test('ignored Photoshop resource bytes still require a bounded in-file payload', () => {
  const valid = rgb16Tiff(true, 2, 14596);
  assert.throws(() => inspectBoundedTiff(valid.subarray(0, valid.length - 1)), { code: 'TIFF_BOUNDS' });
  assert.throws(() => inspectBoundedTiff(rgb16Tiff(true, 2, 256 * 1024 + 1)), { code: 'TIFF_TAG_LIMIT' });
});
