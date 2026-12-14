// Translate the note editor's document tree into editable PowerPoint objects.
(() => {
  const colors = { black: '242424', red: 'B42318', orange: '995700', green: '216E39', blue: '175CD3', purple: '6938A8' };
  const width = 12.00, availableHeight = 5.95, left = 0.65, top = 1.23;

  function withoutSources(value) {
    const api = globalThis.SciLLM;
    const projection = api.projectLiteratureNoteSources(value);
    if (!projection.ok) throw Error('笔记来源标记无法解析，请核对该字段。');
    let end = value.length, tail = '';
    for (const ref of [...projection.references].reverse()) {
      tail = value.slice(ref.canonicalEnd, end) + tail;
      end = ref.canonicalStart;
      if (!tail || /^[，。；：！？、,.!?;:]/u.test(tail)) {
        while (end && /[ \t]/u.test(value[end-1])) end--;
      }
    }
    const label = api.LITERATURE_NOTE_FIELD_SOURCE_LABEL;
    let clean = value.slice(0, end) + tail;
    if (label && projection.references.length && clean.trimEnd().endsWith('\n' + label)) {
      clean = clean.trimEnd().slice(0, -label.length);
    }
    return clean.trim();
  }

  function inline(nodes, style = {}) {
    const runs = [];
    for (const node of nodes || []) {
      if (node.type === 'image') { runs.push({ image: node.id, text: node.alt || '笔记图片' }); continue; }
      const format = { ...style };
      if (node.type === 'strong') format.bold = true;
      if (node.type === 'emphasis') format.italic = true;
      if (node.type === 'code') format.fontFace = 'Courier New';
      if (node.type === 'color' && colors[node.color]) format.color = colors[node.color];
      if (node.type === 'link') format.hyperlink = { url: node.url };
      if (typeof node.text === 'string') runs.push({text:node.text, options:format});
      else runs.push(...inline(node.children, format));
    }
    return runs;
  }

  function noteBlocks(value) {
    const blocks = [];
    function paragraph(runs, props) {
      let pending = [];
      const flush = () => {
        if (pending.some(run => run.text.trim())) blocks.push({kind:'paragraph', runs:pending, ...props});
        pending = [];
      };
      for (const run of runs) {
        if (run.image) { flush(); blocks.push({kind:'image', id:run.image, alt:run.text}); }
        else pending.push(run);
      }
      flush();
    }
    function walk(node, props = {}) {
      if (node.type === 'list') {
        for (const item of node.items) {
          const depth = (props.depth || 0) + 1;
          item.children.forEach((child, i) => walk(child, {depth,
            ...(i === 0 ? {bullet:node.ordered ? {type:'number',numberStartAt:item.value} : {characterCode:'2022'}} : {})}));
        }
      } else if (node.type === 'table') {
        const rows = node.children.flatMap(group => group.children.map(row =>
          row.children.map(cell => ({ text:inline(cell.children, cell.type === 'th' ? {bold:true} : {}),
            options:{align:cell.align, ...(cell.type === 'th' ? {fill:{color:'E8F2F9'}} : {})} }))));
        blocks.push({kind:'table', rows});
      } else paragraph(inline(node.children), props);
    }
    const lines = withoutSources(String(value || '')).split(/\r\n?|\n/u);
    let pending = [], fence = null, code = [];
    const flush = () => {
      if (!pending.length) return;
      const tree = globalThis.SciLLM.parseLiteratureNoteMarkdown(pending.join('\n'));
      if (tree.error) throw Error('该笔记字段超出可排版的长度或层级。');
      tree.children.forEach(node => walk(node));
      pending = [];
    };
    for (const line of lines) {
      if (fence) {
        if (new RegExp('^ {0,3}' + fence[0] + '{' + fence.length + ',}\\s*$').test(line)) {
          paragraph([{text:code.join('\n'), options:{fontFace:'Courier New'}}], {});
          fence = null; code = [];
        } else code.push(line);
        continue;
      }
      const opening = /^ {0,3}(`{3,}|~{3,})/.exec(line);
      if (opening) { flush(); fence = opening[1]; continue; }
      const heading = /^ {0,3}#{1,6}\s+(.+?)\s*#*\s*$/u.exec(line);
      const quote = /^ {0,3}>\s?(.*)$/u.exec(line);
      if (heading || quote) {
        flush();
        const tree = globalThis.SciLLM.parseLiteratureNoteMarkdown((heading || quote)[1]);
        tree.children.forEach(node => paragraph(inline(node.children, heading ? {bold:true} : {italic:true}), {}));
      } else if (/^ {0,3}(?:-{3,}|\*{3,}|_{3,})\s*$/u.test(line)) flush();
      else pending.push(line);
    }
    if (fence) paragraph([{text:code.join('\n'),options:{fontFace:'Courier New'}}], {});
    flush();
    return blocks;
  }

  const runText = runs => runs.map(run => run.text).join('');
  function layout(blocks, size, measure) {
    // Measure real font advances in the sidebar. Keep a small wrap allowance
    // for the font substituted by PowerPoint when opening on another system.
    function height(runs, inches) {
      const limit = Math.max(1, inches * 72 * 0.92);
      let rows = 1, used = 0;
      for (const run of runs) {
        measure.font = (run.options?.italic ? 'italic ' : '') + (run.options?.bold ? 'bold ' : '') +
          size + 'px ' + (run.options?.fontFace || 'Arial');
        for (const word of run.text.match(/\n|[\p{Script=Latin}\p{N}_]+|[^\n]/gu) || []) {
          if (word === '\n') { rows++; used = 0; continue; }
          const advance = measure.measureText(word).width;
          if (used && advance + used > limit) { rows++; used = 0; }
          used += advance;
          if (used > limit) { rows += Math.ceil(used / limit) - 1; used %= limit; }
        }
      }
      return rows * size * 1.31 / 72 + size * 0.14 / 72;
    }
    let y = top;
    const placed = blocks.map(block => {
      const x = left + Math.max(0,(block.depth || 1) - 1) * 0.27;
      const w = width - (x - left);
      const rowH = block.kind === 'table' ? block.rows.map(row => Math.max(...row.map(cell =>
        height(cell.text, w / row.length - size * 0.45 / 72))) + size * 0.41 / 72) : null;
      const h = rowH ? rowH.reduce((a,b)=>a+b,0) : block.kind === 'image' ? 2.05 :
        height(block.runs, w - (block.bullet ? size * 1.3 / 72 : 0));
      const result = {block, x, y, w, h, rowH};
      y += h + size * 0.20 / 72;
      return result;
    });
    return {placed, total: y - top - (blocks.length ? size * 0.20 / 72 : 0)};
  }

  function plan(fields, measure) {
    const parsed = fields.map(field => ({...field, blocks:noteBlocks(field.value)}));
    // Choose a single actual point size for the entire deck, including tables.
    for (let size = 20; size >= 4; size -= 0.5) {
      const pages = parsed.map(field => ({label:field.label, ...layout(field.blocks,size,measure)}));
      if (pages.every(page => page.total <= availableHeight)) return {size, pages};
    }
    throw Error('笔记字段过长，一页无法完整容纳。请缩短该字段后再导出。');
  }

  async function write(slide, page, size, readImage) {
    const notes = [];
    for (const {block, x, y, w, h, rowH} of page.placed) {
      const options = {x,y,w,h, fontFace:'Arial', fontSize:size, color:'182F44', margin:0,
        valign:'top', paraSpaceAfter:0, paraSpaceBefore:0, lineSpacingMultiple:1};
      if (block.kind === 'table') {
        slide.addTable(block.rows, {...options,colW:Array(block.rows[0].length).fill(w/block.rows[0].length),
          rowH,autoPage:false,margin:[size*0.16,size*0.18,size*0.16,size*0.18],
          border:{type:'solid',pt:0.5,color:'BDD2E2'}});
        notes.push(...block.rows.map(row => row.map(cell => runText(cell.text)).join('  |  ')));
      } else if (block.kind === 'image') {
        const data = await readImage(block.id);
        const image = new Image(); image.src = data; await image.decode();
        const scale = Math.min(w / image.naturalWidth,h / image.naturalHeight);
        slide.addImage({data,x,y,w:image.naturalWidth*scale,h:image.naturalHeight*scale,altText:block.alt});
        notes.push(block.alt);
      } else {
        if (block.bullet) options.bullet = {...block.bullet,indent:size};
        slide.addText(block.runs, options);
        notes.push(runText(block.runs));
      }
    }
    if (notes.length) slide.addNotes(notes.join('\n'));
  }
  globalThis.SciLLM = Object.assign(globalThis.SciLLM || {}, {planJournalClubNotes:plan, writeJournalClubNote:write});
})();
