(function labels(root) {
  'use strict';
  const modes = { auto: '自动', row: '横排', column: '竖排', grid: '双列' };
  const maxWidth = 146,
    gap = 4,
    pitch = 19;
  const modeOf = (edge) => (Object.hasOwn(modes, edge.evidenceLayout) ? edge.evidenceLayout : 'auto');
  function pack({ name, materials, mode, from, to, limit, showAll = false }, wrap, measure) {
    const textWidth = (s) => measure(s, 12, 400);
    const badgeWidth = (s) => Math.ceil(measure(s, 11, 650)) + 8;
    const header = name
      ? wrap(name, maxWidth, textWidth).map((text) => ({
          parts: [{ text, width: textWidth(text) }],
          width: textWidth(text)
        }))
      : [];
    const more = (n) => ({ remaining: n, text: `另 ${n} 项`, width: badgeWidth(`另 ${n} 项`) });
    function chip(m, limit) {
      const full = m.src.locator;
      let text = full;
      if (badgeWidth(full) > limit) {
        const chars = Array.from(full);
        let keep = chars.length - 1;
        do {
          text =
            chars.slice(0, Math.ceil(keep / 2)).join('') +
            '…' +
            chars.slice(chars.length - Math.floor(keep / 2)).join('');
          keep--;
        } while (keep > 0 && badgeWidth(text) > limit);
      }
      return { ...m, text, width: badgeWidth(text) };
    }
    function finish(rows, visible, style) {
      const longest = Math.max(0, ...rows.map((r) => r.width));
      return {
        mode: style,
        rows,
        materials,
        visible,
        hidden: materials.length - visible,
        width: rows.length ? Math.ceil(longest) + 12 : 0,
        height: rows.length ? 23 + (rows.length - 1) * pitch : 0
      };
    }
    if (!materials.length) return finish(header, 0, mode);
    const rowOf = (parts) => ({ parts, width: parts.reduce((n, p, i) => n + p.width + (i ? gap : 0), 0) });
    function wrapped(maxRows = Infinity) {
      if (header.length > maxRows) return null;
      const rows = header.map((r) => ({ ...r, parts: [...r.parts] }));
      for (const m of materials) {
        const part = chip(m, maxWidth);
        let row = rows.at(-1);
        if (!row || row.width + gap + part.width > maxWidth) {
          if (rows.length === maxRows) return null;
          row = { parts: [], width: 0 };
          rows.push(row);
        }
        row.width += part.width + (row.parts.length ? gap : 0);
        row.parts.push(part);
      }
      return finish(rows, materials.length, 'row');
    }
    function horizontal() {
      if (showAll) return wrapped();
      const chips = materials.slice(0, limit === 2 ? 2 : 6).map((m) => chip(m, 96));
      let n = chips.length,
        parts,
        row;
      do {
        parts = chips.slice(0, n);
        if (n < materials.length) parts.push(more(materials.length - n));
        row = rowOf(parts);
        if (row.width <= maxWidth || n === 1) break;
        n--;
      } while (n);
      const rows = header.slice(),
        last = rows.at(-1);
      if (last && last.width + gap + row.width <= maxWidth)
        rows[rows.length - 1] = rowOf([...last.parts, ...parts]);
      else rows.push(row);
      return finish(rows, n, 'row');
    }
    function stack(columns) {
      const slots = columns === 1 ? 4 : 6;
      const count = !showAll && limit === 2 ? Math.min(materials.length, 2) : !showAll && materials.length > slots ? slots - 1 : materials.length;
      const parts = materials.slice(0, count).map((m) => chip(m, columns === 1 ? 118 : 71));
      if (count < materials.length) parts.push(more(materials.length - count));
      // Consistent start positions across rows keep both tracks readable, even with different code lengths.
      const widths = Array.from({ length: columns }, (_, col) =>
        Math.max(0, ...parts.filter((_, i) => i % columns === col).map((p) => p.width))
      );
      const bodyWidth = widths[0] + (widths[1] ? gap + widths[1] : 0);
      const rows = header.slice();
      for (let i = 0; i < parts.length; i += columns)
        rows.push({
          width: bodyWidth,
          parts: parts.slice(i, i + columns).map((p, col) => ({ ...p, offset: col ? widths[0] + gap : 0 }))
        });
      return finish(rows, count, columns === 1 ? 'column' : 'grid');
    }
    if (mode === 'row') return horizontal();
    if (mode === 'column') return stack(1);
    if (mode === 'grid') return stack(2);
    const dx = from && to ? Math.abs(from.x + from.width / 2 - (to.x + to.width / 2)) : Infinity;
    const dy = from && to ? Math.abs(from.y + from.height / 2 - (to.y + to.height / 2)) : 0;
    const horizontalTrack = dx >= dy;
    const free =
      from && to
        ? Math.max(
            36,
            (horizontalTrack ? dx - (from.width + to.width) / 2 : dy - (from.height + to.height) / 2) - 30
          )
        : maxWidth;
    function score(candidate) {
      const axial = horizontalTrack ? candidate.width : candidate.height;
      return (
        (Math.min(6, materials.length) - candidate.visible) * 50 +
        Math.max(0, axial - free) * 1.7 +
        candidate.height * 0.64 +
        candidate.width * 0.19 +
        (candidate.mode === 'row' && materials.length > 3 ? 13 : 0)
      );
    }
    const options = [horizontal(), stack(2), stack(1)];
    // Short panel codes can all fit within three rows on a long span.
    if (!showAll && limit !== 2 && materials.length > 3) {
      const compact = wrapped(3);
      if (compact && (horizontalTrack ? compact.width : compact.height) <= free) options.push(compact);
    }
    return options.reduce((best, candidate) => (score(candidate) < score(best) ? candidate : best));
  }
  const api = { modes, modeOf, pack };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.MechanismStudio.figureLabels = api;
})(globalThis);
