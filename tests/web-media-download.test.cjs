const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { projectFile } = require('../scripts/project-paths.cjs');
const { sanitizeExportFilename } = require('../extension/core/export-bundle.js');

const context = vm.createContext({ SciLLM: { sanitizeExportFilename }, URL });
vm.runInContext(fs.readFileSync(projectFile('core/web-media.js'), 'utf8'), context);
const filename = context.SciLLM.webMediaImageFilename;
test('web image download names use the returned original image type and exclude URL query strings', () => {
  assert.equal(filename('https://cdn.example/figure%201.png?download=secret','image/jpeg','Photo'), 'figure 1.jpg');
  assert.equal(filename('data:image/svg+xml;base64,PHN2Zy8+', 'image/svg+xml','画像.svg'), '画像.svg');
  assert.equal(filename('blob:https://example.org/unique','image/webp','图片 3'), '图片 3.webp');
  assert.equal(filename('https://cdn.example/CON.jpg','image/png'), '_CON.png');
  assert.equal(filename('blob:https://example.org/unique','image/gif','..'), '图片.gif');
});

test('a previous web card can only read a still-matching live image in the current document', () => {
  const file = fs.readFileSync(projectFile('content.js'), 'utf8');
  const fn = file.match(/function currentWebMediaFigure\(id, identity\) \{[\s\S]*?\n\}/)[0];
  const live = { figureId: 'figure-a', webMedia: { identity: 'image:new' } };
  let isWeb = true;
  const resolve = vm.runInNewContext('('+fn+')', {
    document: {}, isWebMediaPage: () => isWeb, SciLLM: { collectWebMedia: () => [live] }
  });
  assert.equal(resolve('figure-a','image:new'), live);
  assert.throws(() => resolve('figure-a','image:old'), /图片来源已变化/);
  assert.throws(() => resolve('other','image:new'), /图片来源已变化/);
  isWeb = false;
  assert.throws(() => resolve('figure-a','image:new'), /网页类型已变化/);
});

test('explicit public previews are bounded and only the same live element, URL and document can reuse original bytes', () => {
  const jobs = new Map();
  let seq = 0;
  context.setTimeout = (fn, ms) => { const id = ++seq; jobs.set(id, {fn, ms}); return id; };
  context.clearTimeout = id => jobs.delete(id);
  const cache = context.SciLLM.createWebMediaPreviewCache();
  const elements = Array.from({length:5}, () => ({}));
  const resource = {byteLength:1848}, url = 'https://static.example/figure.png';
  elements.forEach(el => cache.set(el,url,1,resource,120000));
  assert.equal(jobs.size,4);
  assert.equal(cache.get(elements[0],url,1),null);
  assert.equal(cache.get(elements[1],url,1),resource);
  assert.equal(cache.get(elements[1],url,2),null);
  assert.equal(cache.get(elements[2],url+'?other',1),null);
  assert.equal(cache.get({},url,1),null);
  cache.set(elements[3],url,1,{byteLength:2097153},5000);
  assert.equal(cache.get(elements[3],url,1),null);
  const [pending] = jobs.values();
  assert.equal(pending.ms,60000);
  pending.fn();
  assert.equal(cache.get(elements[4],url,1),null);
  cache.set(elements[0],url,1,resource,0);
  assert.equal(jobs.size,0);
});

test('private or stale HTTP responses cannot be reused as public preview files', () => {
  const background = fs.readFileSync(projectFile('background.js'),'utf8');
  const source = background.match(/function publicWebMediaPreviewLifetime\([^]*?\n\}/)[0];
  const lifetime = vm.runInNewContext('('+source+')');
  for (const rule of ['private','no-store','public, No-Cache','max-age=0']) assert.equal(lifetime(new Headers({'Cache-Control':rule})),0);
  assert.equal(lifetime(new Headers({'Cache-Control':'public, max-age="10"','Age':'8'})),2000);
  assert.equal(lifetime(new Headers({'Cache-Control':'max-age=4','Age':'5'})),0);
  assert.equal(lifetime(new Headers({'Expires':'Thu, 01 Jan 1970 00:00:02 GMT'}),1000),1000);
  assert.equal(lifetime(new Headers(),1000),60000);
});
