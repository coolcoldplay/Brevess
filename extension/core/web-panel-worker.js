// One Figure per worker. Returning geometry keeps the full-resolution artwork
// on its owning page and frees the detector's pixel buffers on termination.
'use strict';
importScripts('web-panel-index.js','../vendor/panel-extract/engine.js', '../vendor/panel-extract/plate.js', '../vendor/panel-extract/export.js');

// White letters over photos can blend into the scene. Where the legend
// enumerates the panels, a complete grid of physical gutters can still supply
// their boundaries. Keep reading-order labels reviewable.
function captionPhotoGrid(model, labels) {
  const {w,h,tileTone,tileInk} = model;
  if (labels.length < 2 || labels.length > 12 || !labels.every((label,i) => label === 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'[i]) ||
      !tileTone || !tileInk) return [];
  const columns = new Uint32Array(w), rows = new Uint32Array(h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y*w + x;
      if (tileTone[i] < 245 || tileInk[i]) { columns[x]++; rows[y]++; }
    }
  }
  function strips(projection, cross) {
    const ends = [];
    let start = 0, gap = -1;
    for (let i = 0; i <= projection.length; i++) {
      if (i < projection.length && projection[i] <= cross * .005) {
        if (gap < 0) gap = i;
      } else if (gap >= 0) {
        if (gap > 0 && i < projection.length && i - gap >= Math.max(3, projection.length * .003)) {
          ends.push([start,gap]);
          start = i;
        }
        gap = -1;
      }
    }
    ends.push([start,projection.length]);
    const widths = ends.map(([from,to]) => to-from);
    return Math.min(...widths) >= Math.max(20, Math.max(...widths)*.50) ? ends : [];
  }
  const xs = strips(columns,h), ys = strips(rows,w);
  if (xs.length*ys.length !== labels.length) return [];
  const panels = [];
  for (const [top,bottom] of ys) for (const [left,right] of xs) {
    let dark = 0;
    for (let y = top; y < bottom; y++) for (let x = left; x < right; x++) dark += tileInk[y*w+x];
    if (dark < (right-left)*(bottom-top)*.30) return [];
    panels.push({label:labels[panels.length],rect:{x:left/w,y:top/h,width:(right-left)/w,height:(bottom-top)/h},
      method:'caption-gutters',needsReview:true});
  }
  return panels;
}

self.onmessage = async ({data}) => {
  let bitmap;
  try {
    const {raster, expected, direct, sourceWidth, sourceHeight} = data;
    const bytes = Uint8Array.from(atob(raster.slice(raster.indexOf(',') + 1)), c => c.charCodeAt(0));
    const hash = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), n => n.toString(16).padStart(2,'0')).join('');
    const fingerprint = hash + '-' + sourceWidth + 'x' + sourceHeight;
    if (data.unletteredCaption === true && !direct && !expected.length) {
      self.postMessage({fingerprint, panels:[]});
      return;
    }
    if (direct) {
      self.postMessage({fingerprint, panels:[{label:direct, rect:{x:0,y:0,width:1,height:1}, method:'publisher', needsReview:false}]});
      return;
    }
    const cacheKey = ['r4-4',fingerprint,expected.join('')].join(':');
    const cached = await WebPanelIndex.read(cacheKey);
    if (cached) { self.postMessage({fingerprint,panels:cached}); return; }
    bitmap = await createImageBitmap(new Blob([bytes], {type:'image/png'}));
    if (Math.max(bitmap.width,bitmap.height) > 1750) throw Error('Panel 分析图超出尺寸限制');
    const source = new OffscreenCanvas(bitmap.width,bitmap.height);
    source.getContext('2d').drawImage(bitmap,0,0);
    const letters = expected.join('');
    const run = letters.length >= 2 && 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.startsWith(letters) ? letters : '';
    const model = PanelEngine.analyze(source, [], [], run, {captionCandidates:!!run, matchPrintedCase:true, neutralGlyphs:true, plate:true});
    model.source = source;
    const found = model.items.map(item => item.label.toUpperCase());
    const incomplete = expected.some(letter => !found.includes(letter));
    const bounds = model.items.map((_, i) => PanelOutput.bounds(model, i, 0));
    const margin = Math.max(2, Math.round(Math.max(source.width,source.height) * 0.003));
    const candidates = model.items.flatMap((item,i) => {
      const label = found[i];
      if (!/^[A-Z]$/.test(label) || found.indexOf(label)!==i || !item.anchor ||
          (expected.length >= 2 && !expected.includes(label))) return [];
      const padded = PanelOutput.bounds(model,i,margin);
      const overlaps = bounds.some((b,j) => j !== i && padded[0] < b[2] && padded[2] > b[0] &&
        padded[1] < b[3] && padded[3] > b[1]);
      const box = overlaps ? bounds[i] : padded;
      const [x,y,w,h] = PanelOutput.asXYWH(box);
      if (w<8 || h<8 || w*h < 120) return [];
      const rect = {x:x/source.width, y:y/source.height, width:w/source.width, height:h/source.height};
      const mask = PanelOutput.cropMask(model,i,box);
      const complexMask = mask && mask.hidden.length + mask.white.length > 8000;
      const needsReview = incomplete || !expected.includes(label) || item.error > .26 || !!complexMask;
      return [{label, rect, mask:complexMask ? null : mask, method:'detected', needsReview}];
    });
    // A lone letter in a map, equation or diagram is often a symbol. With
    // no legend to corroborate it, require at least a run beginning A, B.
    // Explicit publisher subimages and user-drawn regions retain their labels.
    const detected = expected.length || (candidates.some(p => p.label === 'A') && candidates.some(p => p.label === 'B'))
      ? candidates : [];
    const panels = detected.length ? detected : captionPhotoGrid(model, expected);
    await WebPanelIndex.save(cacheKey,panels);
    self.postMessage({fingerprint,panels});
  } catch (e) { self.postMessage({error:e.message || '无法识别 Panel'}); }
  finally { bitmap?.close(); }
};
