// Translate the note editor's document tree into editable PowerPoint objects.
(() => {
  const colors = {
    black: '242424',
    red: 'B42318',
    orange: '995700',
    green: '216E39',
    blue: '175CD3',
    purple: '6938A8'
  };
  const width = 12.03,
    availableHeight = 5.28,
    left = 0.65,
    top = 1.44;

  function withoutSources(value) {
    const api = globalThis.SciLLM;
    const projection = api.projectLiteratureNoteSources(value);
    if (!projection.ok) throw Error('笔记来源标记无法解析，请核对该字段。');
    let end = value.length,
      tail = '';
    for (const ref of [...projection.references].reverse()) {
      tail = value.slice(ref.canonicalEnd, end) + tail;
      end = ref.canonicalStart;
      if (!tail || /^[，。；：！？、,.!?;:]/u.test(tail)) {
        while (end && /[ \t]/u.test(value[end - 1])) end--;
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
      if (node.type === 'image') {
        runs.push({ image: node.id, text: node.alt || '笔记图片' });
        continue;
      }
      const format = { ...style };
      if (node.type === 'strong') format.bold = true;
      if (node.type === 'emphasis') format.italic = true;
      if (node.type === 'code') format.fontFace = 'Courier New';
      if (node.type === 'color' && colors[node.color]) format.color = colors[node.color];
      if (node.type === 'link') format.hyperlink = { url: node.url };
      if (typeof node.text === 'string') runs.push({ text: node.text, options: format });
      else runs.push(...inline(node.children, format));
    }
    return runs;
  }

  function noteBlocks(value) {
    const blocks = [];
    function paragraph(runs, props) {
      let pending = [];
      const flush = () => {
        if (pending.some((run) => run.text.trim())) blocks.push({ kind: 'paragraph', runs: pending, ...props });
        pending = [];
      };
      for (const run of runs) {
        if (run.image) {
          flush();
          blocks.push({ kind: 'image', id: run.image, alt: run.text });
        } else pending.push(run);
      }
      flush();
    }
    function walk(node, props = {}) {
      if (node.type === 'list') {
        for (const item of node.items) {
          const depth = (props.depth || 0) + 1;
          item.children.forEach((child, i) =>
            walk(child, {
              depth,
              ...(i === 0
                ? { bullet: node.ordered ? { type: 'number', numberStartAt: item.value } : { characterCode: '2022' } }
                : {})
            })
          );
        }
      } else if (node.type === 'table') {
        const rows = node.children.flatMap((group) =>
          group.children.map((row) =>
            row.children.map((cell) => ({
              text: inline(cell.children, cell.type === 'th' ? { bold: true } : {}),
              options: { align: cell.align, ...(cell.type === 'th' ? { fill: { color: 'E3F2EF' } } : {}) }
            }))
          )
        );
        blocks.push({ kind: 'table', rows });
      } else paragraph(inline(node.children), props);
    }
    const lines = withoutSources(String(value || '')).split(/\r\n?|\n/u);
    let pending = [],
      fence = null,
      code = [];
    const flush = () => {
      if (!pending.length) return;
      const tree = globalThis.SciLLM.parseLiteratureNoteMarkdown(pending.join('\n'));
      if (tree.error) throw Error('该笔记字段超出可排版的长度或层级。');
      tree.children.forEach((node) => walk(node));
      pending = [];
    };
    for (const line of lines) {
      if (fence) {
        if (new RegExp('^ {0,3}' + fence[0] + '{' + fence.length + ',}\\s*$').test(line)) {
          paragraph([{ text: code.join('\n'), options: { fontFace: 'Courier New' } }], {});
          fence = null;
          code = [];
        } else code.push(line);
        continue;
      }
      const opening = /^ {0,3}(`{3,}|~{3,})/.exec(line);
      if (opening) {
        flush();
        fence = opening[1];
        continue;
      }
      const heading = /^ {0,3}#{1,6}\s+(.+?)\s*#*\s*$/u.exec(line);
      const quote = /^ {0,3}>\s?(.*)$/u.exec(line);
      if (heading || quote) {
        flush();
        const tree = globalThis.SciLLM.parseLiteratureNoteMarkdown((heading || quote)[1]);
        tree.children.forEach((node) =>
          paragraph(inline(node.children, heading ? { bold: true } : { italic: true }), { heading: !!heading })
        );
      } else if (/^ {0,3}(?:-{3,}|\*{3,}|_{3,})\s*$/u.test(line)) flush();
      else pending.push(line);
    }
    if (fence) paragraph([{ text: code.join('\n'), options: { fontFace: 'Courier New' } }], {});
    flush();
    return blocks;
  }

  const runText = (runs) => runs.map((run) => run.text).join('');
  // Split on measured line breaks without flattening inline styles or hyperlinks.
  // The slack accounts for East Asian font substitution on a different computer.
  function linesOf(runs, inches, size, measure) {
    const limit = Math.max(size, inches * 72 * 0.9);
    const lines = [[]];
    let used = 0;
    for (const { text, options = {} } of runs) {
      measure.font =
        (options.italic ? 'italic ' : '') +
        (options.bold ? 'bold ' : '') +
        size +
        'px ' +
        (options.fontFace || 'Arial');
      function append(word) {
        const advance = measure.measureText(word).width;
        if (advance > limit && [...word].length > 1) {
          for (const char of word) append(char);
          return;
        }
        if (used && used + advance > limit) {
          lines.push([]);
          used = 0;
        }
        const line = lines.at(-1);
        if (line.at(-1)?.options === options) line.at(-1).text += word;
        else line.push({ text: word, options });
        used += advance;
        if (word === '\n') {
          lines.push([]);
          used = 0;
        }
      }
      for (const word of text.match(/[\p{Script=Latin}\p{N}_]+|[^]/gu) || []) append(word);
    }
    return lines;
  }

  function joinLines(lines) {
    const runs = [];
    for (const line of lines)
      for (const run of line) {
        if (runs.at(-1)?.options === run.options) runs.at(-1).text += run.text;
        else runs.push({ ...run });
      }
    return runs;
  }

  function plan(fields, measure) {
    const pages = [],
      size = 21;
    for (const field of fields) {
      // Only user notes use Markdown. Never interpret a paragraph from the paper
      // as formatting, a note attachment or a link.
      const blocks = field.excerpts
        ? field.excerpts.map((text) => ({
            kind: 'paragraph',
            runs: [{ text }],
            bullet: field.excerpts.length > 1 ? { characterCode: '2022' } : null
          }))
        : noteBlocks(field.value);
      if (!blocks.length) continue;
      const bodySize =
        blocks.length <= 4 &&
        blocks.every(
          (b) => b.kind === 'paragraph' && (b.depth || 0) <= 1 && linesOf(b.runs, width - 0.7, 25, measure).length <= 2
        )
          ? 25
          : size;
      const start = pages.length;
      let page, y;
      function newPage() {
        page = { label: field.label, source: field.source, section: field.section, placed: [] };
        pages.push(page);
        y = 0;
      }
      newPage();
      function place(item, keepWithNext = false) {
        if (y && y + item.h + (keepWithNext ? 0.64 : 0) > availableHeight) newPage();
        page.placed.push({ ...item, y: top + y });
        y += item.h + (keepWithNext ? 0.06 : 0.16);
      }
      for (const [i, block] of blocks.entries()) {
        const x = left + Math.max(0, (block.depth || 1) - 1) * 0.29;
        const w = width - (x - left);
        if (block.kind === 'image') {
          place({ block, x, w, h: blocks.length === 1 ? availableHeight : 3.2 });
        } else if (block.kind === 'table') {
          // Keep the table editable. Large tables repeat the header on each page.
          const columns = block.rows[0].length;
          const pt = columns > 5 ? 16 : 18;
          const lineH = (pt * 1.38) / 72;
          const rows = block.rows.map((row) => row.map((cell) => linesOf(cell.text, w / columns - 0.11, pt, measure)));
          const height = (row) => Math.max(...row.map((lines) => lines.length)) * lineH + 0.11;
          const headerH = height(rows[0]);
          const maxLines = Math.floor((availableHeight - headerH - 0.11) / lineH);
          if (maxLines < 1 || w / columns < 0.42) throw Error('表头过长或列数过多，请拆分表格后再导出。');
          let table;
          for (let r = 1; r < rows.length; r++) {
            const count = Math.max(...rows[r].map((cell) => cell.length));
            for (let offset = 0; offset < count; offset += maxLines) {
              const lines = rows[r].map((cell) => cell.slice(offset, offset + maxLines));
              const h = height(lines);
              if (!table || y + h > availableHeight) {
                if (y && y + headerH + h > availableHeight) newPage();
                // PptxGenJS mutates cell options when serializing each table.
                table = {
                  block: {
                    kind: 'table',
                    rows: [
                      block.rows[0].map((cell) => ({
                        options: { ...cell.options },
                        text: cell.text.map((run) => ({ ...run, options: { ...run.options } }))
                      }))
                    ]
                  },
                  x,
                  y: top + y,
                  w,
                  h: headerH,
                  rowH: [headerH],
                  size: pt
                };
                page.placed.push(table);
                y += headerH;
              }
              table.block.rows.push(
                lines.map((cell, c) => ({
                  options: { ...block.rows[r][c].options },
                  text: joinLines(cell)
                }))
              );
              table.rowH.push(h);
              table.h += h;
              y += h;
            }
          }
          y += 0.16;
        } else {
          const pt = block.heading ? Math.max(22, bodySize) : bodySize;
          const lines = linesOf(block.runs, w - (block.bullet ? 0.45 : 0), pt, measure);
          const lineH = (pt * 1.38) / 72;
          const capacity = Math.floor((availableHeight - 0.07) / lineH);
          for (let j = 0; j < lines.length; ) {
            let end = Math.min(lines.length, j + capacity);
            // Prefer a complete sentence at a page break.
            if (end < lines.length) {
              for (let b = end; b > j + capacity / 2; b--) {
                if (/[。！？.!?]\s*$/u.test(runText(lines[b - 1]))) {
                  end = b;
                  break;
                }
              }
            }
            const part = { ...block, runs: joinLines(lines.slice(j, end)), bullet: j ? null : block.bullet };
            place(
              { block: part, x, w, h: (end - j) * lineH + 0.07, size: pt },
              i + 1 < blocks.length && (block.heading || (blocks[i + 1].depth || 0) > (block.depth || 0))
            );
            j = end;
          }
        }
      }
      const count = pages.length - start;
      for (let n = 0; n < count; n++) {
        const part = pages[start + n];
        if (count > 1) part.label += '  ' + (n + 1) + '/' + count;
        const end = part.placed.at(-1);
        if (!end) {
          pages.pop();
          continue;
        }
        const slack = top + availableHeight - end.y - end.h;
        part.placed.forEach((item, index) => {
          item.y += Math.min(0.65, slack * 0.27) + index * Math.min(0.28, (slack * 0.43) / part.placed.length);
        });
      }
    }
    return { size, pages };
  }

  async function write(slide, page, defaultSize, readImage, warnImage) {
    const notes = [];
    for (const { block, x, y, w, h, rowH, size = defaultSize } of page.placed) {
      const options = {
        x,
        y,
        w,
        h,
        fontFace: 'Arial',
        fontSize: size,
        color: block.heading ? '106B66' : '182F44',
        margin: 0,
        valign: 'top',
        paraSpaceAfter: 0,
        paraSpaceBefore: 0,
        lineSpacingMultiple: 1.04
      };
      if (block.kind === 'table') {
        slide.addTable(block.rows, {
          ...options,
          colW: Array(block.rows[0].length).fill(w / block.rows[0].length),
          rowH,
          autoPage: false,
          margin: [3, 4, 3, 4],
          border: { type: 'solid', pt: 0.5, color: 'C6D9D9' }
        });
        notes.push(...block.rows.map((row) => row.map((cell) => runText(cell.text)).join('  |  ')));
      } else if (block.kind === 'image') {
        let image, data;
        try {
          data = await readImage(block.id);
          image = new Image();
          image.src = data;
          await image.decode();
        } catch (error) {
          if (!warnImage || error.code === 'CANCELLED') throw error;
          warnImage();
          const warning = '笔记图片未能读取';
          slide.addText(warning, { ...options, color: '994717', fontSize: 17 });
          notes.push(warning);
          continue;
        }
        const scale = Math.min(w / image.naturalWidth, h / image.naturalHeight);
        const dw = image.naturalWidth * scale,
          dh = image.naturalHeight * scale;
        slide.addImage({ data, x: x + (w - dw) / 2, y: y + (h - dh) / 2, w: dw, h: dh, altText: block.alt });
        notes.push(block.alt);
      } else {
        if (block.bullet) options.bullet = { ...block.bullet, indent: size };
        slide.addText(block.runs, options);
        notes.push(runText(block.runs));
      }
    }
    if (notes.length) slide.addNotes([page.source, ...notes].filter(Boolean).join('\n\n'));
  }
  globalThis.SciLLM = Object.assign(globalThis.SciLLM || {}, {
    planJournalClubNotes: plan,
    writeJournalClubNote: write
  });
})();
