(function (root) {
  'use strict';
  const local = typeof module === 'object' && module.exports;
  const G = local ? require('./graph.js') : root.MechanismStudio;
  const R = local ? require('./routing.js') : G.routing;
  const W = local ? require('../../workbench/model.js') : root.Workbench;
  const actions = [
    ['align-left', '左对齐'],
    ['align-center-x', '水平居中对齐'],
    ['align-right', '右对齐'],
    ['align-top', '顶对齐'],
    ['align-center-y', '垂直居中对齐'],
    ['align-bottom', '底对齐'],
    ['distribute-horizontal', '水平等间距'],
    ['distribute-vertical', '垂直等间距']
  ];
  const commands = [
    ['size-selection', '统一所选节点尺寸'],
    ['arrange-selection', '自动布局所选节点', 'arrange'],
    ['route-selection', '仅为所选节点之间的连线自动布线', 'route']
  ];
  const handles = { nw: '左上', n: '上', ne: '右上', e: '右', se: '右下', s: '下', sw: '左下', w: '左' };
  const bounds = (nodes) => G.extent({ nodes }, []);
  const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));
  const rectBetween = (a, b) => ({
    x: Math.min(a.x, b.x),
    y: Math.min(a.y, b.y),
    width: Math.abs(a.x - b.x),
    height: Math.abs(a.y - b.y)
  });
  function selectionFits(nodes, obstacles) {
    return nodes.every(
      (n, i) =>
        n.locked ||
        (!obstacles.some((o) => G.overlap(n, o, 12)) && !nodes.some((o, j) => i !== j && G.overlap(n, o, 12)))
    );
  }
  function translateGroup(nodes, delta) {
    return nodes.map((n) => (n.locked ? n : { ...n, x: n.x + delta.x, y: n.y + delta.y }));
  }

  // Horizontal handles keep height fixed, even for a long name that would wrap at a smaller width.
  function widthFloor(n) {
    let low = Math.min(R.minSize.width, n.width),
      high = n.width;
    if (G.nodeMinHeight(n.label, low) <= n.height) return low;
    while (high - low > 0.25) {
      const mid = (low + high) / 2;
      if (G.nodeMinHeight(n.label, mid) <= n.height) high = mid;
      else low = mid;
    }
    return high;
  }
  function resizeGroup(nodes, dir, delta) {
    const b = bounds(nodes),
      free = nodes.filter((n) => !n.locked);
    if (!free.length || (!delta.x && !delta.y)) return nodes;
    const west = dir.includes('w'),
      north = dir.includes('n'),
      horizontal = west || dir.includes('e'),
      vertical = north || dir.includes('s');
    const anchorX = west ? b.x + b.width : b.x,
      anchorY = north ? b.y + b.height : b.y;
    let sx = horizontal ? 1 + (west ? -delta.x : delta.x) / b.width : 1;
    if (horizontal)
      for (const n of free)
        sx = Math.max(sx, (vertical ? Math.min(n.width, R.minSize.width) : widthFloor(n)) / n.width);
    let sy = vertical ? 1 + (north ? -delta.y : delta.y) / b.height : 1;
    if (vertical)
      for (const n of free) {
        const required = G.nodeMinHeight(n.label, n.width * sx);
        const floor = sx < 1 ? required : Math.min(required, n.height);
        sy = Math.max(sy, floor / n.height);
      }
    return nodes.map((n) =>
      n.locked
        ? n
        : {
            ...n,
            x: sx === 1 ? n.x : anchorX + (n.x - anchorX) * sx,
            width: n.width * sx,
            y: sy === 1 ? n.y : anchorY + (n.y - anchorY) * sy,
            height: n.height * sy
          }
    );
  }

  function alignGroup(nodes, obstacles, action) {
    const result = nodes.map((n) => ({ ...n }));
    const operation = action.replace(/^(align|distribute)-/, '');
    W.arrange(result, operation);
    const alignX = ['left', 'center-x', 'right', 'horizontal'].includes(operation);
    // A hard-locked node can serve as the fixed reference for the selected movable nodes.
    const reference = nodes.find((n) => n.locked);
    if (reference && action.startsWith('align-')) {
      const coord = alignX ? 'x' : 'y',
        span = alignX ? 'width' : 'height';
      const fraction = operation.startsWith('center-')
        ? 0.5
        : ['right', 'bottom'].includes(operation)
          ? 1
          : 0;
      for (const n of result)
        if (!n.locked) n[coord] = reference[coord] + fraction * (reference[span] - n[span]);
    }
    const axis = alignX ? 'y' : 'x',
      size = alignX ? 'height' : 'width';
    const placed = [...obstacles, ...result.filter((n) => n.locked)];
    // Keep the perpendicular coordinate wherever possible. Packing only colliding nodes also lets
    // the user turn a horizontal sequence into a column without hiding nodes behind each other.
    const order = result.filter((n) => !n.locked).sort((a, b) => a[axis] - b[axis]);
    for (const n of order) {
      if (placed.some((o) => G.overlap(n, o, 12))) {
        const origin = n[axis];
        const candidates = placed
          .flatMap((o) => [o[axis] + o[size] + 12, o[axis] - n[size] - 12])
          .sort((a, b) => Math.abs(a - origin) - Math.abs(b - origin) || b - a);
        for (const at of candidates) {
          n[axis] = at;
          if (!placed.some((o) => G.overlap(n, o, 12))) break;
        }
      }
      placed.push(n);
    }
    return result;
  }

  function uniformSize(nodes, obstacles) {
    const width = Math.max(R.minSize.width, ...nodes.map(n => n.width));
    const height = Math.max(R.minSize.height, ...nodes.flatMap(n => [n.height, G.nodeMinHeight(n.label, width)]));
    const placed = [...obstacles, ...nodes.filter(n => n.locked)];
    const result = new Map();
    const editable = nodes.filter(n => !n.locked).sort((a,b) => Number(!!b.layoutPinned) - Number(!!a.layoutPinned));
    for (const n of editable) {
      const box = { ...n, width, height };
      if (!n.layoutPinned) {
        box.x += (n.width - width) / 2;
        box.y += (n.height - height) / 2;
        const offset = R.clearOffset(box, placed);
        box.x += offset.x;
        box.y += offset.y;
      } else if (placed.some(o => G.overlap(box, o, 0))) {
        throw Error('统一尺寸会遮挡固定节点或其他内容，请留出空间后重试。');
      }
      result.set(n.id,box);
      placed.push(box);
    }
    return nodes.map(n => result.get(n.id) || n);
  }

  function createOverlay(svg, tools, onAction, obstacles) {
    tools.innerHTML = actions.map(([action, name]) => W.iconButton(action, name)).join('');
    for (const [action, label, icon] of commands) {
      const button = document.createElement('button');
      button.type = 'button';
      button.dataset.action = action;
      button.setAttribute('aria-label', label);
      button.title = action === 'size-selection' ? label + '，按最大宽高调整，已锁定的节点保持不变' : label;
      button.innerHTML = icon ? W.canvasGlyph(icon) :
        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true"><path d="M2 8h8v8H2z M14 8h8v8h-8z M2 4h20M2 20h20"/></svg>';
      tools.append(button);
    }
    tools.setAttribute('aria-label', '节点对齐、分布、尺寸、布局、布线与固定');
    const singlePin = document.createElement('button');
    singlePin.type = 'button';
    singlePin.className = 'canvas-pin';
    singlePin.hidden = true;
    singlePin.innerHTML = `<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true"><path d="M6 3h8m-1 0v5l3 3v1H4v-1l3-3V3m3 9v5"/></svg>`;
    const groupPin = singlePin.cloneNode(true);
    groupPin.hidden = false;
    groupPin.dataset.action = 'pin-selection';
    tools.append(groupPin);
    singlePin.id = 'node-pin-toggle';
    singlePin.addEventListener('click', () => onAction('pin-selection'));
    tools.after(singlePin);
    function pinState(button, nodes) {
      const fixed = nodes.filter((n) => n.layoutPinned || n.locked).length;
      const all = fixed === nodes.length;
      const locked = nodes.every((n) => n.locked);
      const label = locked ? '已锁定' : all ? '取消固定' : '固定';
      const name = label + (button === groupPin ? '所选节点' : '节点位置');
      button.disabled = locked;
      button.setAttribute('aria-label', name);
      button.setAttribute('aria-pressed', all ? 'true' : fixed ? 'mixed' : 'false');
      button.title = locked ? '已锁定，请在属性中解除锁定' :
        name + (all ? '，允许自动布局移动' : '，自动布局时保留位置，仍可手动移动') +
        (nodes.some((n) => n.locked) ? '（已锁定的节点保持不变）' : '');
    }
    function paintSingle(n, view) {
      const right = view.x + (n.x + n.width) * view.zoom;
      const top = view.y + n.y * view.zoom;
      const width = svg.clientWidth, height = svg.clientHeight;
      if (right < 0 || top < -4 || right > width + 4 || top > height) return clear();
      clearGroup();
      pinState(singlePin, [n]);
      if (singlePin.hidden) singlePin.hidden = false;
      // Keep the corner grip reachable even at overview zoom.
      const options = [[9, -22], [-35, -30], [9, 2], [-14, -36]];
      const boxes = obstacles();
      let best;
      for (const [dx, dy] of options) {
        const x = clamp(right + dx, 2, width - 28);
        const y = clamp(top + dy, 2, height - 28);
        const world = {x:(x-view.x)/view.zoom, y:(y-view.y)/view.zoom, width:26/view.zoom, height:26/view.zoom};
        const hit = G.overlap({ x, y, width:26, height:26 }, { x:right-9, y:top-9, width:18, height:18 });
        const score = Math.abs(x-right-dx) + Math.abs(y-top-dy) + (hit ? 500 : 0) +
          (boxes.some(b => G.overlap(world, b, 2)) ? 100 : 0);
        if (!best || score < best.score) best = {x, y, score};
        if (!score) break;
      }
      singlePin.style.left = best.x + 'px';
      singlePin.style.top = best.y + 'px';
    }
    tools.addEventListener('click', (e) => {
      const b = e.target.closest('[data-action]');
      if (b && !b.disabled) onAction(b.dataset.action);
    });
    tools.addEventListener('keydown', (e) => {
      if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return;
      const buttons = Array.from(tools.querySelectorAll('button:not(:disabled)'));
      const index = buttons.indexOf(e.target);
      if (index < 0) return;
      const next =
        e.key === 'Home'
          ? 0
          : e.key === 'End'
            ? buttons.length - 1
            : (index + (e.key === 'ArrowLeft' ? buttons.length - 1 : 1)) % buttons.length;
      e.preventDefault();
      buttons[next].focus({ preventScroll: true });
    });
    const layer = document.createElementNS(svg.namespaceURI, 'g');
    layer.setAttribute('class', 'group-overlay');
    function mount() {
      if (layer.parentNode !== svg) svg.append(layer);
    }
    function clearGroup() {
      layer.replaceChildren();
      tools.hidden = true;
    }
    function clear() {
      clearGroup();
      singlePin.hidden = true;
    }
    function marquee(a, b) {
      mount();
      const r = rectBetween(a, b);
      tools.hidden = true;
      singlePin.hidden = true;
      layer.innerHTML = `<rect class="group-marquee" x="${r.x}" y="${r.y}" width="${r.width}" height="${r.height}"/>`;
    }
    function placeTools(b) {
      const width = svg.clientWidth,
        height = svg.clientHeight,
        barW = tools.offsetWidth,
        barH = tools.offsetHeight;
      const right = b.x + b.width,
        bottom = b.y + b.height;
      const avoid = ['tool-rail', 'viewport-controls']
        .map((id) => document.getElementById(id))
        .map((el) => ({ x: el.offsetLeft, y: el.offsetTop, width: el.offsetWidth, height: el.offsetHeight }));
      const points = [
        [right - barW, b.y - barH - 10],
        [Math.max(b.x, avoid[0].x + avoid[0].width + 6), b.y - barH - 10],
        [right - barW, bottom + 10],
        [Math.max(b.x, avoid[0].x + avoid[0].width + 6), bottom + 10],
        [right + 10, b.y],
        [b.x - barW - 10, b.y],
        [right - barW, b.y + 12]
      ];
      let best,
        lowest = Infinity;
      for (const [x, y] of points) {
        const p = {
          x: clamp(x, 5, width - barW - 5),
          y: clamp(y, 5, height - barH - 5),
          width: barW,
          height: barH
        };
        const cost =
          Math.abs(p.x - x) +
          2 * Math.abs(p.y - y) +
          (G.overlap(p, b, 3) ? 180 : 0) +
          (avoid.some((o) => G.overlap(o, p, 3)) ? 1000 : 0);
        if (cost < lowest) {
          best = p;
          lowest = cost;
        }
      }
      tools.style.left = best.x + 'px';
      tools.style.top = best.y + 'px';
    }
    function paint(nodes, view, dragging = false, invalid = false, edges = []) {
      if (nodes.length < 2) return clear();
      singlePin.hidden = true;
      mount();
      const b = bounds(nodes),
        pad = 8;
      const left = view.x + b.x * view.zoom - pad,
        top = view.y + b.y * view.zoom - pad,
        width = b.width * view.zoom + 2 * pad,
        height = b.height * view.zoom + 2 * pad,
        right = left + width,
        bottom = top + height;
      if (right < 0 || bottom < 0 || left > svg.clientWidth || top > svg.clientHeight) return clear();
      const locked = nodes.every((n) => n.locked);
      let html = `<rect class="group-outline${invalid ? ' invalid' : ''}" x="${left}" y="${top}" width="${width}" height="${height}" rx="3"/>`;
      if (!locked) {
        const sides = {
          n: [left, top, right, top],
          s: [left, bottom, right, bottom],
          w: [left, top, left, bottom],
          e: [right, top, right, bottom]
        };
        for (const [dir, [x1, y1, x2, y2]] of Object.entries(sides)) {
          html += `<line class="group-edge-hit" data-group-grip="${dir}" x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}"/>`;
        }
        for (const [dir, label] of Object.entries(handles)) {
          const x = dir.includes('w') ? left : dir.includes('e') ? right : left + width / 2;
          const y = dir.includes('n') ? top : dir.includes('s') ? bottom : top + height / 2;
          const name =
            label + '侧批量调整' + (dir.length === 2 ? '宽高' : dir === 'w' || dir === 'e' ? '宽度' : '高度');
          html += `<g class="group-grip" data-group-grip="${dir}" tabindex="0" role="button" aria-label="${name}" transform="translate(${x} ${y})">
            <title>${name}，拖动或使用方向键</title>
            <rect class="grip-hit" x="-9" y="-9" width="18" height="18"/><rect class="grip" x="-3.5" y="-3.5" width="7" height="7" rx="1"/>
          </g>`;
        }
      }
      layer.innerHTML = html;
      tools.hidden = dragging;
      if (!dragging) {
        const ids = new Set(nodes.map(n => n.id));
        const linked = edges.some(e => ids.has(e.from) && ids.has(e.to));
        for (const button of tools.querySelectorAll('button')) {
          const action = button.dataset.action;
          button.disabled = action === 'route-selection' ? !linked :
            action === 'arrange-selection' ? nodes.every(n => n.layoutPinned || n.locked) :
              locked || (nodes.length < 3 && action.startsWith('distribute'));
        }
        pinState(groupPin, nodes);
        placeTools({ x: left, y: top, width, height });
      }
    }
    return { clear, paint, paintSingle, marquee };
  }
  const api = { actions, commands, bounds, rectBetween, selectionFits, translateGroup, resizeGroup, alignGroup, uniformSize, createOverlay };
  (root.MechanismStudio ||= {}).nodeSelection = api;
  if (local) module.exports = api;
})(globalThis);
