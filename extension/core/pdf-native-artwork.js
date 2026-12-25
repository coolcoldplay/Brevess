(function attach(root, factory) {
  const shared = typeof module === 'object' && module.exports
    ? require('./pdf-native-figures.js') : root.SciLLM;
  const api = factory(shared);
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.SciLLM = Object.assign(root.SciLLM || {}, api);
})(typeof globalThis !== 'undefined' ? globalThis : this, function factory(shared) {
  'use strict';

  const finite = (a,n) => (Array.isArray(a) || ArrayBuffer.isView(a)) &&
    a.length === n && a.every(Number.isFinite);
  const box = a => finite(a,4) && a[2] > a[0] && a[3] > a[1];
  const intersect = (a,b) => [Math.max(a[0],b[0]), Math.max(a[1],b[1]),
    Math.min(a[2],b[2]), Math.min(a[3],b[3])];
  const project = ([sx,sy,x,y],[l,b,r,t]) => [x+sx*l,y+sy*b,x+sx*r,y+sy*t];

  // PDF.js 5 constructPath: moveTo, three lineTo operations, closePath.
  // The bounding box alone does not prove a rectangular (e.g. hole-free) clip.
  function rectanglePath(paths, bounds) {
    const p = paths?.[0];
    if (paths?.length !== 1 || !finite(p,13) || p[0] !== 0 || p[3] !== 1 ||
        p[6] !== 1 || p[9] !== 1 || p[12] !== 4 || !box(bounds)) return false;
    const corners = new Set();
    for (let i = 1; i < 12; i += 3) {
      const x = p[i], y = p[i+1], next = i === 10 ? 1 : i+3;
      if ((x !== bounds[0] && x !== bounds[2]) || (y !== bounds[1] && y !== bounds[3]) ||
          (x !== p[next] && y !== p[next+1])) return false;
      corners.add(x + '/' + y);
    }
    return corners.size === 4;
  }

  // Only simple, positive, axis-aligned images on disjoint horizontal bands.
  // This evidence is separate from page coverage, never a union or a single raster.
  function measurePdfPlateGeometry(list, view, ops) {
    if (!box(view) || !ops || !Array.isArray(list?.fnArray) || list.fnArray.length > 250000 ||
        list.argsArray?.length !== list.fnArray.length) return null;
    let count = 0;
    for (const op of list.fnArray) {
      if (op === ops.paintImageXObject && ++count > 4) return null;
    }
    if (count < 2) return null;
    const known = new Set(Object.values(ops));
    const unsupported = new Set([ops.paintImageMaskXObject, ops.paintImageMaskXObjectRepeat,
      ops.paintImageMaskXObjectGroup, ops.paintImageXObjectRepeat, ops.paintInlineImageXObject,
      ops.paintInlineImageXObjectGroup, ops.paintSolidColorImageMask, ops.shadingFill,
      ops.beginGroup, ops.endGroup, ops.beginAnnotation, ops.endAnnotation, ops.rawFillPath,
      ops.paintXObject, ops.beginInlineImage, ops.beginImageData, ops.endInlineImage,
      ops.stroke, ops.closeStroke, ops.fill, ops.eoFill, ops.fillStroke, ops.eoFillStroke,
      ops.closeFillStroke, ops.closeEOFillStroke]);
    const stack = [], images = [], ids = new Set(), paths = [];
    let matrix = [1,1,0,0], clip = view, pendingClip = false, lineWidth = 1;
    for (let i = 0; i < list.fnArray.length; i++) {
      const op = list.fnArray[i], args = list.argsArray[i] || [];
      if (!Number.isSafeInteger(op) || !known.has(op) || unsupported.has(op) ||
          (!Array.isArray(args) && !ArrayBuffer.isView(args)) ||
          (pendingClip && op !== ops.constructPath) ||
          (op === ops.setTextRenderingMode && args[0] >= 4)) return null;
      if (op === ops.save || op === ops.paintFormXObjectBegin) {
        if (stack.length >= 256) return null;
        stack.push({matrix,clip,lineWidth,form:op === ops.paintFormXObjectBegin});
      }
      if (op === ops.restore || op === ops.paintFormXObjectEnd) {
        const last = stack.pop();
        if (!last || last.form !== (op === ops.paintFormXObjectEnd)) return null;
        ({matrix,clip,lineWidth} = last);
      } else if (op === ops.transform || op === ops.paintFormXObjectBegin) {
        const m = op === ops.transform ? args : args[0];
        if (m != null) {
          if (!finite(m,6) || m[1] || m[2] || m[0] <= 0 || m[3] <= 0) return null;
          const [sx,sy,x,y] = matrix;
          matrix = [sx*m[0],sy*m[3],x+sx*m[4],y+sy*m[5]];
          if (!finite(matrix,4)) return null;
        }
        if (op === ops.paintFormXObjectBegin && args[1] != null) {
          if (!box(args[1])) return null;
          clip = intersect(clip,project(matrix,args[1]));
        }
      } else if (op === ops.setLineWidth) {
        if (!Number.isFinite(args[0]) || args[0] < 0) return null;
        lineWidth = args[0];
      } else if (op === ops.clip || op === ops.eoClip) {
        pendingClip = true;
      } else if (op === ops.constructPath) {
        const [paint,commands,bounds] = args;
        if (!finite(bounds,4)) return null;
        const area = project(matrix,bounds);
        if (!finite(area,4) || area[3] < area[1] || area[2] < area[0]) return null;
        if (pendingClip) {
          if (paint !== ops.endPath || !rectanglePath(commands,bounds)) return null;
          clip = intersect(clip,area);
          pendingClip = false;
        } else if (paint !== ops.endPath) {
          if (paths.length >= 256) return null;
          // PDF.js reports the path centerline, excluding the stroke.
          if (paint !== ops.fill && paint !== ops.eoFill) {
            const radius = Math.max(.5,lineWidth*matrix[1]/2);
            area[1] -= radius;
            area[3] += radius;
          }
          paths.push(area);
        }
      } else if (op === ops.setGState) {
        if (!Array.isArray(args[0]) || args[0].some(pair => !Array.isArray(pair) ||
            pair[0] === 'LW' || (pair[0] === 'SMask' && pair[1]) || (pair[0] === 'ca' && pair[1] !== 1) ||
            (pair[0] === 'BM' && pair[1] !== 'source-over'))) return null;
      } else if (op === ops.paintImageXObject) {
        const [id,width,height] = args, rect = project(matrix,[0,0,1,1]);
        if (typeof id !== 'string' || !id || ids.has(id) || ![width,height].every(v=>Number.isSafeInteger(v) && v>0) ||
            !box(rect) || !box(clip)) return null;
        // Allow only sub-point rounding between the printed image and its clip.
        if (intersect(clip,rect).some((edge,j)=>Math.abs(edge-rect[j]) > 0.1)) return null;
        ids.add(id);
        images.push(rect);
      }
    }
    if (pendingClip || stack.length) return null;
    images.sort((a,b)=>b[3]-a[3]);
    const w = view[2]-view[0], h = view[3]-view[1];
    // A running head may be ruled. Require a matching footer, equal endpoints,
    // and clearance beyond the 3 pt crop pad. Never classify a lone axis.
    const headerRule = ([l,b,r,t]) => b > view[3]-h*.08 && t-b <= 2 &&
      r-l >= w*.75 && b > images[0][3]+6 &&
      paths.some(([x,y,right,top]) => top < view[1]+h*.08 && Math.abs((top-y)-(t-b)) < .01 &&
        Math.abs(x-l) < .5 && Math.abs(right-r) < .5);
    // Reject vector panels anywhere in the body, even if they do not touch
    // the bitmaps. Only hairline separators and page furniture may remain.
    if (paths.some(([,b,,t]) => t-b > 1 && t > view[1]+h*.08 && b < view[3]-h*.08)) return null;
    for (const [i,[,bottom,,top]] of images.entries()) {
      if ((i && images[i-1][1] <= top+12) ||
          paths.some(path=>path[3] >= bottom-4 && path[1] <= top+12 && !headerRule(path))) return null;
    }
    return {view:[...view],images};
  }

  function pagePairs(figures, page, hint) {
    const {view,images} = hint.stackedPlates;
    if (!box(view) || !Array.isArray(images) || images.length < 2 || images.length > 4 ||
        !images.every(box) || !page || page.documentHash !== hint.documentHash ||
        page.documentGeneration !== hint.documentGeneration || page.rotate !== 0 ||
        !box(page.view) || view.some((v,i)=>v !== page.view[i]) || hint.raster) return [];
    const n = page.pageNumber;
    const matches = figures.filter(f => f.pageNumber === n || f.captionPageNumbers?.includes(n) ||
      f.artworkPageNumbers?.includes(n) || f.artworkPageRecommendation?.includes(n));
    if (matches.length !== images.length || new Set(matches.map(f=>f.figureId)).size !== matches.length ||
        matches.some(f => !f.figureId || f.pageNumber !== n || !f.captionLineEvidence?.length ||
          f.captionLineEvidence.some(line=>line.pageNumber !== n || line.geometry?.orientation !== 0 ||
            !Number.isFinite(line.geometry.y)))) return [];
    matches.sort((a,b)=>b.captionLineEvidence[0].geometry.y-a.captionLineEvidence[0].geometry.y);
    const text = page.textContent?.items;
    if (!Array.isArray(text)) return [];
    // Between plates, unaccounted text could be an independent panel label
    // or a key. A caption's source link may occupy its own baseline.
    const legends = matches.flatMap(f=>f.captionLineEvidence);
    for (const item of text) {
      if (item?.marginSpacer) return [];
      if (!item?.str?.trim()) continue;
      const m = item.transform;
      if (!finite(m,6) || m[1] || m[2] || m[0]<=0 || m[3]<=0 ||
          !Number.isFinite(item.height) || item.height <= 0) return [];
      if (m[5] > images[0][3] && m[5] < view[3]-.08*(view[3]-view[1])) return [];
      if (m[5] > images.at(-1)[3] && m[5] < images[0][1] &&
          !legends.some(({geometry:g})=>Math.abs(m[5]-g.y) <= 1) &&
          !/^https?:\/\/doi\.org\/10\.\d{4,9}\/\S+$/iu.test(item.str.trim())) return [];
    }
    const pairs = [];
    for (const [i,figure] of matches.entries()) {
      const raster = images[i], [,bottom,,top] = raster;
      const lines = figure.captionLineEvidence, first = lines[0].geometry;
      if (first.y+first.height > bottom-4 || lines.some(({geometry:g}) =>
        g.y > first.y+1 || (i+1 < images.length && g.y <= images[i+1][3]+12))) return [];
      // Check the whole strip, including the padding and adjacent columns.
      // A separate axis, letter or other text layer prevents automatic use.
      let anchor = false;
      for (const item of text) {
        if (!item?.str?.trim()) continue;
        const m = item.transform;
        if (m[5] < top+12 && (m[5]+item.height > bottom-4 || m[5] > first.y+1)) return [];
        if (Math.abs(m[5]-first.y) <= 1 && Math.abs(m[4]-first.xMin) <= 1) anchor = true;
      }
      if (!anchor) return [];
      // Only now is the band isolated. Reuse every ordinary single-plate
      // check (including identity, source, review, dimensions and spacing).
      const crop = shared.nativePdfArtworkCrop(figure,[figure],{...hint,view,raster},page.textContent);
      if (!crop) return [];
      pairs.push([figure,{...crop,edit:'stack-1/' + crop.edit}]);
    }
    return pairs;
  }

  // Resolve all pairs before publishing any of them. One failure rejects
  // the page, irrespective of the order in which the reader visits figures.
  function stackedPdfArtworkCrops(figures, visualHints, pages) {
    const crops = new Map();
    for (const page of pages) {
      const hint = visualHints[page.pageNumber];
      if (!hint?.stackedPlates || hint.pageNumber !== page.pageNumber) continue;
      for (const [figure,crop] of pagePairs(figures,page,hint)) crops.set(figure,crop);
    }
    return crops;
  }

  return {measurePdfPlateGeometry, stackedPdfArtworkCrops};
});
