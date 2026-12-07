/* Host adapter for the BREVESS PDF reader. The standalone editor only sees a
 * File from the owning reader. Persist rectangles, not duplicate PDF images. */
const BrevessPanelEditor = (() => {
  const store = SciLLM.PdfPanelEvidence;
  function restore(job, rec) {
    const row = job.priorRecords?.get(store.key(rec));
    if (!row?.edit) return;
    rec.brevessKey = row.key;
    rec.edit = row.edit;
    Object.assign(rec, row.restore);
  }
  function geometry(page, rec, model, manual) {
    const pixels = [model.source.width, model.source.height];
    const panels = model.items.flatMap((item, id) => {
      if (item.whole) return [];
      const box = PanelOutput.bounds(model,id,0);
      const rect = store.pageRect(box, rec.box, pixels, [page.w,page.h]);
      if (!rect) return [];
      const evidence = PaperCaption.forItem(rec.evidence,item);
      const issues = (rec.fusion?.issues || []).filter(i => !i.label || i.label === item.label);
      return [{label:item.label, rect, pixelBox:box, mask:PanelOutput.cropMask(model,id,box), authorText:evidence.targetText,
        legend:evidence.sharedLegend, members:item.members || [], ...(item.edited ? {method:'manual'} : {}), needsReview:!!(rec.uncertain || item.review || issues.length),
        ambiguous:issues.some(i => ['anchor-ambiguous','figure-location','candidate-conflict'].includes(i.code))}];
    });
    const row = {key:store.key(rec),figureId:store.figureId(rec), name:rec.name, title:rec.evidence?.title || '',
      page:rec.page,captionPage:rec.captionPage || null,pageSize:[page.w,page.h], figureBox:rec.box.slice(),
      verifiedPage:!!(rec.evidence?.figureId===store.figureId(rec) && rec.evidence.complete && !rec.uncertain &&
        rec.evidence.expected?.length && rec.evidence.expected.every(l => panels.some(p=>p.label.toUpperCase()===l)) &&
        !rec.fusion?.issues?.some(i => ['missing-label','figure-location','candidate-conflict','expansion-conflict'].includes(i.code))),
      sourcePixels:pixels, panels, issues:rec.fusion?.issues || []};
    if (manual) {
      const settings = rec.saved || {};
      row.restore = {name:rec.name, page:rec.page,box:rec.box.slice(),manualRegion:!!rec.manualRegion,
        resolution:rec.resolution,fusion:rec.fusion,uncertain:!!rec.uncertain,
        saved:{items:structuredClone(model.items),pad:settings.pad || 0,paper:settings.paper || 'paper'}};
    }
    return row;
  }
  async function record(job, rec, model, manual = false) {
    if (!job.hash) return;
    const row = geometry(job.pages[rec.page - 1], rec, model, manual);
    const saved = await store.put(job.hash,row,manual,rec.edit);
    if (manual) rec.edit = saved.edit;
    return saved;
  }
  async function save() {
    try {
      await PaperBatch.saveCurrent();
      PanelEditor.status('Panel 校正已保存到这份 PDF。','ok');
    } catch(e) { PanelEditor.status(e.message,'warn'); throw e; }
  }
  // Manually corrected panels are anchored to the PDF page. Keep those fully
  // inside the new figure, including erased areas, in both reader and export.
  function manualItem(panel, box) {
    const item = {label:panel.label, edited:true, shape:{type:'rect', box}};
    const mask = panel.mask;
    if (!mask?.hidden?.length && !mask?.cuts?.length) return item;
    const [x,y,width,height] = PanelOutput.asXYWH(box);
    const canvas = document.createElement('canvas');
    canvas.width = width; canvas.height = height;
    try {
      const ctx = canvas.getContext('2d', {willReadFrequently:true});
      ctx.fillStyle = 'black'; ctx.fillRect(0,0,width,height);
      store.paintMask(ctx, {...mask, paper:[255,0,0]}, width, height);
      const data = ctx.getImageData(0,0,width,height).data;
      const bands = [], whiteBands = [];
      for (let row=0;row<height;row++) {
        const keep = [], white = [];
        let kept = false, erased = false;
        for (let col=0;col<=width;col++) {
          const i = 4*(row*width+col);
          const ink = col<width && data[i]===0, blank = col<width && data[i+2]===255;
          if (ink!==kept) { keep.push(x+col); kept=ink; }
          if (blank!==erased) { white.push(x+col); erased=blank; }
        }
        PanelOutput.band(bands,y+row,keep);
        PanelOutput.band(whiteBands,y+row,white);
      }
      item.shape = {type:'mask',box,bands,whiteBands};
      return item;
    } finally { canvas.width=canvas.height=0; }
  }
  function retainManualPanels(model, row, newBox) {
    const retained = new Map();
    const frame = store.pageRect([0,0,1,1],newBox,[1,1],row.pageSize);
    for (const panel of row.panels) {
      const label = panel.label.toUpperCase();
      if (panel.method!=='manual' && !row.restore?.saved?.items?.some(p=>p.edited && p.label.toUpperCase()===label)) continue;
      const r = panel.rect;
      if (r.x < frame.x-1e-6 || r.y < frame.y-1e-6 ||
          r.x+r.width > frame.x+frame.width+1e-6 || r.y+r.height > frame.y+frame.height+1e-6) continue;
      const p = store.relative(r,frame), w = model.source.width, h = model.source.height;
      const box = [Math.round(p.x*w), Math.round(p.y*h), Math.min(w,Math.round((p.x+p.width)*w)), Math.min(h,Math.round((p.y+p.height)*h))];
      if (box[2]<=box[0] || box[3]<=box[1]) continue;
      const item = manualItem(panel,box);
      const i = model.items.findIndex(v=>v.label.toUpperCase()===label);
      if (i<0) model.items.push(item);
      else model.items[i]=item;
      retained.set(label,panel);
    }
    return retained;
  }
  async function withWorker(run) {
    const worker = new Worker('analysis-worker.js');
    const analyzeRaster = async (canvas, letters, words, run, settings) => {
      const bitmap = await createImageBitmap(canvas);
      return new Promise((resolve, reject) => {
        worker.onmessage = ({data}) => data.error ? reject(Error(data.error)) : resolve(data);
        worker.onerror = event => reject(Error(event.message || 'Panel 图像分析器未就绪'));
        worker.postMessage({bitmap, letters, words, run, options:settings}, [bitmap]);
      });
    };
    try { return await run(analyzeRaster); } finally { worker.terminate(); }
  }
  function ready() {
    document.getElementById('persistCorrections').onclick = () => save().catch(() => {});
    globalThis.BrevessPanelFrame = {
      async prepare(source, options) {
        return withWorker(analyzeRaster => PaperBatch.load({name:'PDF'},
          {...options, sharedDocument:source, indexOnly:true, analyzeRaster}));
      },
      async reframe(doc, row, figureBox, figure, alive) {
        const page = await PaperPDF.scanPage(doc, row.page);
        if (!alive()) throw Error('PDF 已切换，请在当前论文重试');
        const pages = [];
        pages[row.page - 1] = page;
        const source = figure || {figureId:row.figureId, figureLabel:row.name, caption:row.title || ''};
        const rec = {name:row.name, brevessKey:row.key, page:row.page, captionPage:row.captionPage,
          box:figureBox.slice(), manualRegion:true, resolution:row.restore?.resolution || 3,
          evidence:PaperCaption.fromFigure(source, row.hash, (source.captionLineEvidence || []).map(line => ({page:line.pageNumber, text:line.text})))};
        const result = await withWorker(analyze => PaperFusion.analyze(doc, rec, pages, alive, analyze));
        try {
          if (!alive()) throw Error('PDF 已切换，请在当前论文重试');
          const model = {...result.model, source:result.source};
          model.items.forEach((item, index) => { item.autoId = index; });
          const retained = retainManualPanels(model, row, figureBox);
          rec.saved = row.restore?.saved;
          const detected = geometry(page, rec, model, true);
          detected.panels = detected.panels.map(panel => {
            const saved = retained.get(panel.label.toUpperCase());
            return saved ? {...saved, pixelBox:panel.pixelBox, method:'manual'} : panel;
          });
          if (!detected.panels.length) detected.restore.saved.items = [{label:'整图',whole:true,
            shape:{type:'rect',box:[0,0,model.source.width,model.source.height]},review:true}];
          return {...detected, figureId:row.figureId, title:detected.title || row.title,
            // The user owns the page and box even when the image has no panel labels.
            verifiedPage:true};
        } finally { result.source.width = result.source.height = 0; }
      },
      async load(file,hash,preferred,indexOnly) {
        const existing = await store.read(hash);
        return PaperBatch.load(file,{hash,preferred,indexOnly,priorRecords:new Map(existing.figures.map(r => [r.key,r]))});
      },
      select: (id,label) => PaperBatch.selectEvidence(id,label),
      save
    };
  }
  document.addEventListener('DOMContentLoaded',ready,{once:true});
  return {restore,record};
})();
