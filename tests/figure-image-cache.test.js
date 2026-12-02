const test = require('node:test');
const assert = require('node:assert/strict');
const {
  normalizeFigureImageCacheKey,
  selectFigureImageCacheEvictions
} = require('../extension/core/figure-image-cache.js');

test('normalizes persistent Figure cache keys without credentials or fragments', () => {
  assert.equal(
    normalizeFigureImageCacheKey('https://user:secret@cdn.example/figure.png?token=1#panel-a'),
    'https://cdn.example/figure.png?token=1'
  );
  assert.equal(normalizeFigureImageCacheKey('blob:https://example.test/id'), '');
});

test('evicts least-recently-used Figure images by both bytes and entry count', () => {
  const records = [
    { cacheKey: 'old', byteLength: 8, lastAccessedAt: 1 },
    { cacheKey: 'middle', byteLength: 7, lastAccessedAt: 2 },
    { cacheKey: 'new', byteLength: 6, lastAccessedAt: 3 }
  ];
  assert.deepEqual(selectFigureImageCacheEvictions(records, 13, 3), ['old']);
  assert.deepEqual(selectFigureImageCacheEvictions(records, 100, 2), ['old']);
});

test('scoped image storage preserves URL receipts on writes and later cache-only reads', async () => {
  const fs = require('node:fs'), vm = require('node:vm');
  const records = new Map();
  const table = {
    get: key => structuredClone(records.get(key)),
    put: row => records.set(row.cacheKey,structuredClone(row)),
    openCursor() {
      const request = {result:null};
      setImmediate(()=>request.onsuccess());
      return request;
    }
  };
  const context = {URL,Uint8Array,SciLLM:{
    runUserDataTransaction:(_db,_name,_mode,run)=>run({objectStore:()=>table}),
    requestToPromise:async value=>value
  }};
  vm.runInNewContext(fs.readFileSync(require.resolve('../extension/core/figure-image-cache.js'),'utf8'),context);
  const cache=context.SciLLM.createIndexedDbFigureImageCache({});
  const url='https://images.example/paper/figure.png', bytes=Uint8Array.from([1,2,3]);
  const write=await cache.put({requestedSourceUrl:url,sourceUrl:url,partition:'studyA',contentType:'image/png',bytes});
  assert.equal(write.cacheKey,url);
  const read=await cache.get(url,'studyA');
  assert.equal(read.cacheKey,url);
  assert.deepEqual(Array.from(read.bytes),[1,2,3]);
  assert.equal(await cache.get(url,'studyB'),null);
  assert.equal(await cache.get(url),null);
});
