(function (root) {
  'use strict';
  const local = typeof module === 'object' && module.exports;
  const G = local ? require('./graph.js') : root.MechanismStudio,
    R = local ? require('./routing.js') : G.routing;
  const M = local ? require('./model.js') : G;
  const center = (n) => ({ x: n.x + n.width / 2, y: n.y + n.height / 2 });
  const length = (a, b) => Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
  const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));
  const sum = (a) => a.reduce((x, y) => x + y, 0);
  const backwardSpan = (d) => (d > 1 ? d + 64 : 0);
  const compare = (a, b) => {
    for (let i = 0; i < a.length; i++) if (Math.abs(a[i] - b[i]) > 0.001) return a[i] - b[i];
    return 0;
  };
  function intersectsBox(seg, b) {
    return seg.horizontal
      ? seg.line > b.y && seg.line < b.y + b.height && seg.lo < b.x + b.width && seg.hi > b.x
      : seg.line > b.x && seg.line < b.x + b.width && seg.lo < b.y + b.height && seg.hi > b.y;
  }
  // Trace uninterrupted, one-way causal sequences. Reciprocal and associative links are branches
  // for this purpose, but they still participate in obstacle, crossing and label checks.
  function principalChain(state) {
    const outgoing = new Map(),
      incoming = new Map(),
      adjacent = new Map();
    for (const n of state.nodes) {
      outgoing.set(n.id, new Set());
      incoming.set(n.id, new Set());
      adjacent.set(n.id, new Set());
    }
    const directed = new Map(state.nodes.map((n) => [n.id, new Set()]));
    for (const e of state.edges) {
      if (e.from === e.to || !adjacent.has(e.from) || !adjacent.has(e.to)) continue;
      adjacent.get(e.from).add(e.to);
      adjacent.get(e.to).add(e.from);
      if (e.polarity === 'positive' || e.polarity === 'negative' || (e.endMarker && e.endMarker !== 'none'))
        directed.get(e.from).add(e.to);
    }
    for (const [id, neighbours] of directed)
      for (const next of neighbours)
        if (!directed.get(next).has(id)) {
          outgoing.get(id).add(next);
          incoming.get(next).add(id);
        }
    // A reader-selected sequence can pass through hubs or a marked open question.
    // Discard the hint if manual edits have broken its topology.
    const declared=state.spine;
    if (Array.isArray(declared) && declared.length>=2 && declared.length<=12 &&
        new Set(declared).size===declared.length &&
        declared.every((id,i)=>adjacent.has(id)&&(!i||state.edges.some(e=>e.from===declared[i-1]&&e.to===id)))) {
      return {ids:declared.slice(), returns:new Map(), direction:1};
    }
    let ids = [];
    for (const n of state.nodes) {
      const start = n.id;
      if (incoming.get(start).size === 1 && outgoing.get(start).size === 1) continue;
      for (const child of outgoing.get(start)) {
        const path = [start],
          seen = new Set(path);
        let id = child;
        while (!seen.has(id)) {
          seen.add(id);
          path.push(id);
          if (incoming.get(id).size !== 1 || outgoing.get(id).size !== 1) break;
          id = outgoing.get(id).values().next().value;
        }
        // An outcome linked back to the upstream sequence can occupy a parallel return lane.
        if (path.length >= 5 && path.slice(0, -2).some((upstream) => adjacent.get(path.at(-1)).has(upstream)))
          path.pop();
        if (path.length > ids.length) ids = path;
      }
    }
    if (ids.length < 4 || ids.length > 12) return null;
    const boxes = new Map(state.nodes.map((n) => [n.id, n])),
      mean = (ids.length - 1) / 2;
    const trend = sum(ids.map((id, i) => (i - mean) * center(boxes.get(id)).x));
    const returns = new Map();
    for (const n of state.nodes) {
      if (ids.includes(n.id)) continue;
      const parents = ids.filter((id) => adjacent.get(n.id).has(id));
      if (parents.length > 1) returns.set(n.id, parents[0]);
    }
    return { ids, returns, direction: trend < -0.5 ? -1 : 1 };
  }
  function measureLayout(state, routes = G.routeEdges(state), spine = principalChain(state)) {
    const nodes = state.nodes,
      byId = new Map(nodes.map((n) => [n.id, n])),
      edges = new Map(state.edges.map((e) => [e.id, e]));
    const m = {
      blocked: 0,
      overlaps: 0,
      crossings: 0,
      sharedTracks: 0,
      portCollisions: 0,
      obscuredLabels: 0,
      shortLabels: 0,
      detached: 0,
      bends: 0,
      straight: 0,
      length: 0,
      area: 0,
      clearanceDebt: 0,
      manualDetours: 0,
      spineBreaks: 0,
      singlePortDeviation: 0,
      portDeviation: 0
    };
    const usable = routes.filter((r) => !r.blocked),
      lines = [],
      portsBySide = new Map(),
      portCenters = new Map();
    for (let i = 0; i < nodes.length; i++)
      for (let j = 0; j < i; j++) if (G.overlap(nodes[i], nodes[j], 8)) m.overlaps++;
    m.blocked = routes.length - usable.length;
    for (const r of usable) {
      const parts = r.points.slice(1).map((b, i) => {
        const a = r.points[i],
          horizontal = Math.abs(a.y - b.y) < 0.001,
          k = horizontal ? 'x' : 'y';
        return {
          horizontal,
          line: horizontal ? a.y : a.x,
          lo: Math.min(a[k], b[k]),
          hi: Math.max(a[k], b[k])
        };
      });
      const edge = edges.get(r.edgeId);
      m.bends += Math.max(0, parts.length - 1);
      if (parts.length === 1) m.straight++;
      m.length += sum(parts.map((p) => p.hi - p.lo));
      m.manualDetours += Number(!!edge.routing && !r.manual);
      const free = R.labelClearance(r.points, r.label, M.markerInset(edge));
      if (r.labelDetached) m.detached++;
      else if (free < 15) {
        m.shortLabels++;
        m.clearanceDebt += Math.max(0, 15 - (Number.isFinite(free) ? free : 0));
      }
      for (const [id, p, side] of [
        [edge.from, r.points[0], r.sourceSide],
        [edge.to, r.points.at(-1), r.targetSide]
      ]) {
        const n = byId.get(id),
          k = ['left', 'right'].includes(side) ? 'y' : 'x';
        m.portDeviation += Math.abs(p[k] - center(n)[k]);
        const group = id + '|' + side;
        portCenters.set(group, center(n)[k]);
        if (!portsBySide.has(group)) portsBySide.set(group, []);
        const used = portsBySide.get(group);
        m.portCollisions += used.filter((v) => Math.abs(v - p[k]) < 8 - 0.01).length;
        used.push(p[k]);
      }
      if (nodes.some((n) => R.overlaps(n, r.labelBox))) m.obscuredLabels++;
      for (const prev of lines) {
        if (R.overlaps(prev.route.labelBox, r.labelBox)) m.obscuredLabels++;
        if (parts.some((p) => intersectsBox(p, prev.route.labelBox))) m.obscuredLabels++;
        if (prev.parts.some((p) => intersectsBox(p, r.labelBox))) m.obscuredLabels++;
        let shared = false;
        const hits = new Set();
        for (const a of parts)
          for (const b of prev.parts) {
            if (a.horizontal === b.horizontal) {
              if (Math.abs(a.line - b.line) < 0.01 && Math.min(a.hi, b.hi) - Math.max(a.lo, b.lo) > 1)
                shared = true;
              continue;
            }
            const h = a.horizontal ? a : b,
              v = a.horizontal ? b : a;
            if (v.line < h.lo - 0.01 || v.line > h.hi + 0.01 || h.line < v.lo - 0.01 || h.line > v.hi + 0.01)
              continue;
            const at = { x: v.line, y: h.line },
              endOf = (route) => length(at, route.points[0]) < 0.05 || length(at, route.points.at(-1)) < 0.05;
            if (endOf(r) && endOf(prev.route)) continue;
            hits.add(at.x.toFixed(2) + ',' + at.y.toFixed(2));
          }
        m.crossings += hits.size;
        m.sharedTracks += Number(shared);
      }
      lines.push({ route: r, parts });
    }
    for (const [group, values] of portsBySide) {
      if (values.length !== 1) continue;
      const delta = Math.abs(values[0] - portCenters.get(group));
      if (delta > 1) m.singlePortDeviation += delta + 8;
    }
    const b = G.extent(state, usable);
    m.area = Math.round(b.width * b.height);
    const imbalance = Math.max(0, b.width - 3.4 * b.height, b.height - 2.1 * b.width);
    if (spine) {
      for (let i = 1; i < spine.ids.length; i++) {
        const from = spine.ids[i - 1],
          to = spine.ids[i],
          a = center(byId.get(from)),
          b = center(byId.get(to));
        if (Math.abs(a.y - b.y) > 0.1 || (b.x - a.x) * spine.direction <= 0) m.spineBreaks++;
      }
    }
    const returnOffset = spine
      ? sum([...spine.returns].map(([id, col]) => Math.abs(center(byId.get(id)).x - center(byId.get(col)).x)))
      : 0;
    const reverse = sum(
      state.edges.map((e) => {
        const a = center(byId.get(e.from)),
          b = center(byId.get(e.to));
        return (
          (spine?.returns.has(e.to) || spine?.returns.has(e.from)
            ? 0
            : backwardSpan((a.x - b.x) * (spine?.direction || 1))) + backwardSpan(a.y - b.y)
        );
      })
    );
    const drawingCost =
      220 * m.spineBreaks +
      0.12 * returnOffset +
      0.11 * reverse +
      52 * m.bends -
      18 * m.straight +
      0.13 * m.length +
      9 * m.clearanceDebt +
      78 * m.detached +
      0.65 * m.singlePortDeviation +
      0.1 * m.portDeviation +
      0.22 * (b.width + b.height) +
      0.55 * imbalance;
    return {
      ...m,
      score: [
        m.blocked + m.overlaps + m.manualDetours,
        m.crossings + m.sharedTracks + m.portCollisions,
        m.crossings,
        m.obscuredLabels,
        drawingCost
      ]
    };
  }
  // Enlarge only the rows/columns that carry a short badge, while pinning the user's dropped and locked rows.
  function spaceForLabels(state, routes, anchors) {
    const index = new Map(state.nodes.map((n, i) => [n.id, i]));
    const output = state.nodes.map((n) => ({ ...n }));
    for (const axis of ['x', 'y']) {
      const size = axis === 'x' ? 'width' : 'height',
        alongX = axis === 'x';
      const coords = state.nodes.map((n) => center(n)[axis]),
        levels = [],
        rank = [];
      for (const i of state.nodes.map((_, i) => i).sort((a, b) => coords[a] - coords[b])) {
        const n = state.nodes[i],
          fixed = n.locked || anchors.has(n.id);
        let level = levels.at(-1);
        if (!level || Math.abs(coords[i] - level.at) > 0.001) {
          level = { at: coords[i], span: 0, fixed: false };
          levels.push(level);
        }
        level.fixed ||= fixed;
        level.span = Math.max(level.span, n[size]);
        rank[i] = levels.length - 1;
      }
      const limits = levels
        .slice(1)
        .map((l, i) => [i, i + 1, Math.min(l.at - levels[i].at, (l.span + levels[i].span) / 2 + 16)]);
      for (const [i, r] of routes.entries()) {
        if (r.blocked || r.points.length !== 2 || R.horizontal(...r.points) !== alongX) continue;
        const e = state.edges[i],
          src = index.get(e.from),
          dst = index.get(e.to),
          a = rank[src],
          b = rank[dst];
        if (a === b) continue;
        const lo = Math.min(a, b),
          hi = Math.max(a, b);
        const tip = M.markerInset(e),
          half = r.label[size] / 2;
        // Retain the chosen longitudinal location when two parallel labels are staggered.
        const c = r.label[axis],
          u = r.points[0][axis],
          v = r.points[1][axis],
          run = Math.abs(v - u);
        const optimal = (run - tip) / (2 * run);
        const f = clamp(r.labelDetached ? optimal : (c - u) / (v - u), 0.15, 0.85);
        const need = Math.max(
          2 * half + 32 + tip,
          Math.min(2 * (2 * half + 32 + tip), Math.max((half + 16) / f, (half + 16 + tip) / (1 - f)))
        );
        limits.push([lo, hi, need + (state.nodes[src][size] + state.nodes[dst][size]) / 2]);
      }
      const positions = levels.map((l) => l.at);
      for (let pass = 0; pass < 70; pass++) {
        let largest = 0;
        for (const [i, j, min] of limits) {
          const gap = min - (positions[j] - positions[i]);
          if (gap <= 0.01 || (levels[i].fixed && levels[j].fixed)) continue;
          largest = Math.max(largest, gap);
          if (!levels[i].fixed) positions[i] -= levels[j].fixed ? gap : gap / 2;
          if (!levels[j].fixed) positions[j] += levels[i].fixed ? gap : gap / 2;
        }
        if (largest <= 0.01) break;
      }
      output.forEach((n, i) => {
        if (!levels[rank[i]].fixed)
          n[axis] += Math.round((positions[rank[i]] - levels[rank[i]].at) * 16) / 16;
      });
    }
    return output;
  }
  function graphIndex(state) {
    const nodes = state.nodes,
      index = new Map(nodes.map((n, i) => [n.id, i])),
      adj = nodes.map(() => new Set()),
      incoming = nodes.map(() => 0);
    const links = state.edges
      .map((e) => [index.get(e.from), index.get(e.to)])
      .filter(([a, b]) => a !== undefined && b !== undefined && a !== b);
    for (const [a, b] of links) {
      adj[a].add(b);
      adj[b].add(a);
      incoming[b]++;
    }
    const ids = nodes.map((_, i) => i);
    const order = ids
      .slice()
      .sort(
        (a, b) => Number(incoming[a] > 0) - Number(incoming[b] > 0) || adj[b].size - adj[a].size || a - b
      );
    const layers = [],
      visited = new Set();
    for (const root of order) {
      if (visited.has(root)) continue;
      let queue = [root];
      visited.add(root);
      while (queue.length) {
        layers.push(queue);
        const next = [];
        for (const a of queue)
          for (const b of adj[a])
            if (!visited.has(b)) {
              visited.add(b);
              next.push(b);
            }
        queue = next;
      }
    }
    // Sweep each rank against the order of its neighbours in the adjacent rank.
    for (let pass = 0; pass < 6; pass++) {
      const step = pass % 2 ? -1 : 1;
      for (let k = step === 1 ? 1 : layers.length - 2; k >= 0 && k < layers.length; k += step) {
        const ranks = new Map(layers[k - step].map((v, i) => [v, i]));
        const mean = new Map(
          layers[k].map((id, i) => {
            const values = [...adj[id]].filter((v) => ranks.has(v)).map((v) => ranks.get(v));
            return [id, values.length ? sum(values) / values.length : i];
          })
        );
        layers[k].sort((a, b) => mean.get(a) - mean.get(b));
      }
    }
    return { nodes, adj, links, ids, layers };
  }
  function stressOrder(graph, cellX, cellY) {
    const { nodes, ids, adj } = graph,
      pos = nodes.map(center);
    // Stress springs use graph distance, so neighbours pull together while remote branches spread.
    const distances = ids.map((start) => {
      const dist = ids.map(() => Infinity),
        queue = [start];
      dist[start] = 0;
      for (let i = 0; i < queue.length; i++)
        for (const b of adj[queue[i]])
          if (dist[b] === Infinity) {
            dist[b] = dist[queue[i]] + 1;
            queue.push(b);
          }
      return dist;
    });
    const span = Math.sqrt(cellX * cellY);
    for (let tick = 0; tick < 42; tick++) {
      const v = ids.map(() => ({ x: 0, y: 0 }));
      for (let i = 0; i < pos.length; i++)
        for (let j = 0; j < i; j++) {
          const hop = distances[i][j];
          let dx = pos[j].x - pos[i].x,
            dy = pos[j].y - pos[i].y;
          if (Math.abs(dx) + Math.abs(dy) < 0.01) {
            const a = (i * 17 + j) * 2.39996;
            dx = Math.cos(a);
            dy = Math.sin(a);
          }
          const d = Math.hypot(dx, dy),
            ideal = (Number.isFinite(hop) ? hop : 3) * span;
          const k = Number.isFinite(hop) ? 1 / (hop * hop) : 0.07;
          const f = clamp((d - ideal) * k * 0.15, -span * 0.2, span * 0.2) / d;
          let x = dx * f,
            y = dy * f;
          if (hop === 1) {
            if (Math.abs(dx) > Math.abs(dy)) y += dy * 0.09;
            else x += dx * 0.09;
          }
          v[i].x += x;
          v[i].y += y;
          v[j].x -= x;
          v[j].y -= y;
        }
      for (const i of ids)
        if (!nodes[i].locked) {
          pos[i].x += clamp(v[i].x, -24, 24);
          pos[i].y += clamp(v[i].y, -24, 24);
        }
    }
    return pos;
  }
  function gridFromPoints(points, cols, order) {
    const rows = Math.ceil(points.length / cols),
      slots = Array.from({ length: rows * cols }, (_, i) => ({ x: i % cols, y: Math.floor(i / cols) }));
    const xs = points.map((p) => p.x),
      ys = points.map((p) => p.y),
      x0 = Math.min(...xs),
      y0 = Math.min(...ys),
      w = Math.max(1, Math.max(...xs) - x0),
      h = Math.max(1, Math.max(...ys) - y0),
      out = [];
    for (const i of order) {
      const x = ((points[i].x - x0) / w) * (cols - 1),
        y = ((points[i].y - y0) / h) * (rows - 1);
      let best = 0;
      const d = (s) => (s.x - x) ** 2 + (s.y - y) ** 2;
      for (let k = 1; k < slots.length; k++) if (d(slots[k]) < d(slots[best])) best = k;
      out[i] = slots.splice(best, 1)[0];
    }
    return out;
  }
  function place(state, slots, anchorIds, labels, scale = 1, spacious = false) {
    const nodes = state.nodes,
      graphEdges = state.edges,
      idx = new Map(nodes.map((n, i) => [n.id, i]));
    const pairKey = (e) => JSON.stringify([e.from, e.to].sort());
    const siblings = new Map();
    for (const e of graphEdges) {
      const key = pairKey(e);
      siblings.set(key, (siblings.get(key) || 0) + 1);
    }
    const axis = (k, size, gap) => {
      const coords = [...new Set(slots.map((p) => p[k]))].sort((a, b) => a - b),
        ranks = new Map(coords.map((v, i) => [v, i]));
      const widths = coords.map(() => 0),
        gaps = coords.map(() => gap * scale),
        cross = k === 'x' ? 'y' : 'x';
      slots.forEach((p, i) => {
        const rank = ranks.get(p[k]);
        widths[rank] = Math.max(widths[rank], nodes[i][size]);
      });
      for (const e of graphEdges) {
        const a = slots[idx.get(e.from)],
          b = slots[idx.get(e.to)];
        if (!a || !b || a[cross] !== b[cross]) continue;
        const u = ranks.get(a[k]),
          v = ranks.get(b[k]);
        if (Math.abs(u - v) !== 1) continue;
        const label = labels.get(e.id),
          at = Math.min(u, v),
          count = siblings.get(pairKey(e)),
          crossSize = k === 'x' ? 'height' : 'width';
        // If adjacent tracks cannot hold their badges abreast, leave space to stagger them along the wires.
        const span = Math.min(nodes[idx.get(e.from)][crossSize], nodes[idx.get(e.to)][crossSize]);
        const tracksOverlap =
          count > 1 &&
          R.parallelPortGap(span, count, label.reserved[crossSize], crossSize === 'width') <
            Math.max(label.reserved[crossSize], label[crossSize]) + 5;
        const compact = label[size] * (tracksOverlap ? Math.min(count + 1, 4) : 1) + 38,
          tip = M.markerInset(e);
        let room = (spacious ? Math.max(label.reserved[size] + 12, compact) : compact) + tip;
        const f = e.labelFraction;
        if (spacious && Number.isFinite(f) && f > 0.15 && f < 0.85) {
          const half = label[size] / 2;
          room = Math.max(
            room,
            Math.min(room * 1.3, Math.ceil(Math.max((half + 16) / f, (half + 16 + tip) / (1 - f))))
          );
        }
        gaps[at] = Math.max(gaps[at], room);
      }
      const centers = [widths[0] / 2];
      for (let i = 1; i < coords.length; i++)
        centers.push(centers[i - 1] + (widths[i - 1] + widths[i]) / 2 + gaps[i - 1]);
      return slots.map((p) => centers[ranks.get(p[k])]);
    };
    const xs = axis('x', 'width', 82),
      ys = axis('y', 'height', 62),
      bounds = G.extent(state, []);
    const fixed = nodes.map((n, i) => (n.locked || anchorIds.has(n.id) ? i : -1)).filter((i) => i >= 0);
    const shift = (k, values) =>
      fixed.length
        ? sum(fixed.map((i) => center(nodes[i])[k] - values[i])) / fixed.length
        : bounds[k] +
          bounds[k === 'x' ? 'width' : 'height'] / 2 -
          (Math.min(...values) + Math.max(...values)) / 2;
    // Fixed nodes can land on a fractional canvas coordinate after zooming. Align each shared
    // row or column to that exact coordinate instead of rounding its neighbours off the axis.
    const alignAxis = (k, values) => {
      const offset = shift(k, values),
        pinned = new Map();
      for (const i of fixed) {
        const key = values[i],
          at = center(nodes[i])[k];
        if (!pinned.has(key)) pinned.set(key, at);
        else if (pinned.get(key) !== at) pinned.set(key, null);
      }
      return values.map(
        (v) => pinned.get(v) ?? (fixed.length ? v + offset : Math.round((v + offset) * 2) / 2)
      );
    };
    const outX = alignAxis('x', xs),
      outY = alignAxis('y', ys),
      occupied = fixed.map((i) => nodes[i]);
    return nodes.map((n, i) => {
      if (n.locked || anchorIds.has(n.id)) return n;
      const p = {
        ...n,
        x: outX[i] - n.width / 2,
        y: outY[i] - n.height / 2
      };
      if (occupied.some((o) => G.overlap(p, o, 12))) {
        const stepX = Math.max(60, n.width + 24),
          stepY = Math.max(48, n.height + 20),
          origin = { ...p };
        let found = false;
        for (let ring = 1; ring <= nodes.length + 1 && !found; ring++)
          for (const [dx, dy] of [
            [0, ring],
            [0, -ring],
            [ring, 0],
            [-ring, 0],
            [ring, ring],
            [-ring, -ring]
          ]) {
            p.x = origin.x + dx * stepX;
            p.y = origin.y + dy * stepY;
            if (!occupied.some((o) => G.overlap(p, o, 12))) {
              found = true;
              break;
            }
          }
      }
      occupied.push(p);
      return p;
    });
  }
  function proxy(nodes, links) {
    const p = nodes.map(center);
    let value = 0;
    const orient = (a, b, c) => (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
    for (let i = 0; i < links.length; i++) {
      const [a, b] = links[i],
        u = p[a],
        v = p[b],
        dx = Math.abs(u.x - v.x),
        dy = Math.abs(u.y - v.y);
      value +=
        dx + dy + (dx > 1 && dy > 1 ? 135 : 0) + 0.14 * (Math.max(0, u.x - v.x) + Math.max(0, u.y - v.y));
      for (let j = 0; j < i; j++) {
        const [c, d] = links[j];
        if (a === c || a === d || b === c || b === d) continue;
        if (orient(u, v, p[c]) * orient(u, v, p[d]) < 0 && orient(p[c], p[d], u) * orient(p[c], p[d], v) < 0)
          value += 3500;
      }
      if (dx <= 1 || dy <= 1) {
        const horizontal = dy <= 1;
        for (let k = 0; k < p.length; k++) {
          if (k === a || k === b) continue;
          const n = nodes[k];
          if (
            horizontal
              ? u.y > n.y &&
                u.y < n.y + n.height &&
                p[k].x > Math.min(u.x, v.x) &&
                p[k].x < Math.max(u.x, v.x)
              : u.x > n.x && u.x < n.x + n.width && p[k].y > Math.min(u.y, v.y) && p[k].y < Math.max(u.y, v.y)
          )
            value += 700;
        }
      }
    }
    return value;
  }
  // Explore different embeddings. Temporary uphill moves let two branches exchange sides of a busy hub.
  function annealSlots(graph, start, seed, quick) {
    const { nodes, links } = graph,
      n = nodes.length,
      ids = graph.ids;
    const cols = Math.ceil(Math.sqrt(n)),
      limit = cols + 2;
    const compress = (values) => {
      const levels = [...new Set(values)].sort((a, b) => a - b);
      return values.map((v) => levels.indexOf(v));
    };
    const xs = compress(start.map((p) => p.x)),
      ys = compress(start.map((p) => p.y));
    let slots = ids.map((i) => ({ x: xs[i], y: ys[i] })),
      state = seed;
    const random = () => {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
      return state / 4294967296;
    };
    const pick = (items) => items[Math.floor(random() * items.length)];
    const neighbours = graph.adj.map((a) => [...a]);
    const directions = [
      [0, 1],
      [1, 0],
      [0, -1],
      [-1, 0]
    ];
    const energy = (p) => {
      const rects = p.map(({ x, y }, i) => ({
        x: x * 174 - nodes[i].width / 2,
        y: y * 113 - nodes[i].height / 2,
        width: nodes[i].width,
        height: nodes[i].height
      }));
      const xx = p.map((o) => o.x),
        yy = p.map((o) => o.y);
      return (
        proxy(rects, links) +
        44 * (Math.max(...xx) - Math.min(...xx) + 1) * (Math.max(...yy) - Math.min(...yy) + 1)
      );
    };
    let cost = energy(slots),
      best = slots,
      low = cost;
    const steps = n * (n > 22 ? (quick ? 15 : 42) : quick ? 22 : 85);
    for (let i = 0; i < steps; i++) {
      const a = pick(ids),
        b = random() < 0.7 && neighbours[a].length ? pick(neighbours[a]) : pick(ids);
      const [dx, dy] = pick(directions),
        base = slots[b],
        action = random();
      const at =
        action < 0.28
          ? base
          : action < 0.88
            ? { x: base.x + dx, y: base.y + dy }
            : random() < 0.5
              ? { x: slots[a].x, y: base.y }
              : { x: base.x, y: slots[a].y };
      if (
        Math.abs(at.x) > limit * 2 ||
        Math.abs(at.y) > limit * 2 ||
        (slots[a].x === at.x && slots[a].y === at.y)
      )
        continue;
      const other = slots.findIndex((p) => p.x === at.x && p.y === at.y);
      const trial = slots.slice();
      if (other >= 0) trial[other] = slots[a];
      trial[a] = at;
      const value = energy(trial),
        heat = 2300 * Math.pow(0.008, i / steps);
      if (value < low) {
        best = trial;
        low = value;
      }
      if (value <= cost || random() < Math.exp((cost - value) / heat)) {
        slots = trial;
        cost = value;
      }
    }
    return best;
  }
  function branchLayouts(graph, quick) {
    const { nodes, ids, adj, links } = graph,
      order = [],
      placed = new Set(),
      options = [];
    const degreeOrder = ids.slice().sort((a, b) => adj[b].size - adj[a].size || a - b);
    while (order.length < nodes.length) {
      const next = degreeOrder
        .filter((i) => !placed.has(i))
        .sort(
          (a, b) =>
            [...adj[b]].filter((j) => placed.has(j)).length - [...adj[a]].filter((j) => placed.has(j)).length
        )[0];
      placed.add(next);
      order.push(next);
    }
    const localId = new Map(order.map((id, i) => [id, i]));
    const localLinks = links.map(([a, b]) => [localId.get(a), localId.get(b)]);
    const steps = [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
      [2, 0],
      [-2, 0],
      [0, 2],
      [0, -2]
    ];
    let beam = [{ p: [{ x: 0, y: 0 }], cost: 0 }];
    for (let k = 1; k < order.length; k++) {
      const next = [],
        edges = localLinks.filter(([a, b]) => a <= k && b <= k);
      const neighbours = [...adj[order[k]]].map((a) => localId.get(a)).filter((i) => i < k);
      for (const candidate of beam) {
        const centres = candidate.p,
          used = new Set(centres.map((p) => p.x + ',' + p.y)),
          tried = new Set();
        const friends = neighbours.length ? neighbours : [k - 1];
        const potential = [];
        for (const i of friends) {
          for (const [dx, dy] of k === 1 ? [[1, 0]] : steps)
            potential.push({ x: centres[i].x + dx, y: centres[i].y + dy });
          for (const j of friends) potential.push({ x: centres[i].x, y: centres[j].y });
        }
        for (const point of potential) {
          const key = point.x + ',' + point.y;
          if (used.has(key) || tried.has(key)) continue;
          tried.add(key);
          const p = [...centres, point],
            boxes = p.map((v, i) => ({ width: 60, height: 34, x: v.x * 165 - 30, y: v.y * 105 - 17 }));
          const xs = p.map((o) => o.x),
            ys = p.map((o) => o.y),
            w = Math.max(...xs) - Math.min(...xs),
            h = Math.max(...ys) - Math.min(...ys);
          next.push({ p, cost: proxy(boxes, edges) + 15 * (w + 1) * (h + 1) });
        }
      }
      next.sort((a, b) => a.cost - b.cost);
      beam = next.slice(0, quick ? 6 : 24);
    }
    for (const item of beam) {
      const slots = [];
      order.forEach((n, i) => {
        slots[n] = item.p[i];
      });
      options.push(slots);
    }
    return options;
  }
  function spineSlots(graph, spine, branchSide, closureEnd) {
    const { nodes, ids, adj } = graph,
      index = new Map(nodes.map((n, i) => [n.id, i]));
    const slots = Array(nodes.length),
      spineIndices = spine.ids.map((id) => index.get(id)),
      occupied = new Set();
    const set = (id, x, y) => {
      slots[id] = { x, y };
      occupied.add(x + ',' + y);
    };
    spineIndices.forEach((id, i) => set(id, i * spine.direction, 0));
    let remaining = ids.filter((i) => !slots[i]);
    while (remaining.length) {
      // Place nodes which join several already positioned relatives before ordinary leaves.
      let picked = remaining[0],
        neighbours = [];
      for (const id of remaining) {
        const attached = [...adj[id]].filter((j) => slots[j]);
        if (attached.length > neighbours.length) {
          picked = id;
          neighbours = attached;
        }
      }
      const main = neighbours
        .filter((id) => slots[id].y === 0)
        .sort((a, b) => spineIndices.indexOf(a) - spineIndices.indexOf(b));
      const joining = main.length > 1,
        parent = joining ? main[closureEnd ? main.length - 1 : 0] : (main[0] ?? neighbours[0]);
      if (parent === undefined) {
        const far = Math.max(...slots.filter(Boolean).map((p) => p.x));
        set(picked, far + 2, 1);
      } else {
        const at = slots[parent],
          side = at.y ? Math.sign(at.y) : joining ? -branchSide : branchSide;
        let y = at.y + side;
        while (occupied.has(at.x + ',' + y)) y += side;
        set(picked, at.x, y);
      }
      remaining = remaining.filter((i) => i !== picked);
    }
    return slots;
  }
  function candidateLayouts(state, anchors, quick, spine) {
    const graph = graphIndex(state),
      { ids, nodes, links, layers } = graph,
      n = ids.length,
      options = [],
      seen = new Set();
    const labels = new Map(
      state.edges.map((e) => [
        e.id,
        { ...G.drawnLabel(state, e), reserved: G.routingLabelSize(e, state.labelWidths, state) }
      ])
    );
    const add = (slots, scale = 1, backbone = false) => {
      const key = JSON.stringify(slots) + scale;
      if (seen.has(key)) return;
      seen.add(key);
      const boxes = place(state, slots, anchors, labels, scale, backbone);
      if (backbone) {
        // Leaves in the same rank can sit closer than a feedback pair that needs two labels.
        const incident = new Map(nodes.map((n) => [n.id, []]));
        for (const e of state.edges) {
          incident.get(e.from).push(e);
          incident.get(e.to).push(e);
        }
        for (const i of ids) {
          const n = boxes[i],
            linksHere = incident.get(n.id);
          if (linksHere.length !== 1 || spine.ids.includes(n.id) || anchors.has(n.id) || n.locked) continue;
          const e = linksHere[0],
            parent = boxes.find((b) => b.id === (e.from === n.id ? e.to : e.from));
          const a = center(n),
            b = center(parent),
            required = n.height / 2 + parent.height / 2 + labels.get(e.id).height + 38 + M.markerInset(e);
          if (Math.abs(a.x - b.x) > 0.01 || Math.abs(a.y - b.y) <= required) continue;
          const smaller = { ...n, y: b.y + Math.sign(a.y - b.y) * required - n.height / 2 };
          if (!boxes.some((other) => other !== n && G.overlap(smaller, other, 12))) boxes[i] = smaller;
        }
      }
      options.push({ boxes, slots, backbone, value: proxy(boxes, links) });
    };
    if (spine)
      for (const side of [-1, 1]) for (const end of [0, 1]) add(spineSlots(graph, spine, side, end), 1, true);
    const compactAxis = (values) => {
      const ordered = [...values].sort((a, b) => a - b),
        levels = [];
      for (const v of ordered) if (!levels.length || v - levels.at(-1) > 14) levels.push(v);
      return values.map((v) => levels.findLastIndex((a) => a <= v));
    };
    const centered = nodes.map(center),
      cx = compactAxis(centered.map((p) => p.x)),
      cy = compactAxis(centered.map((p) => p.y));
    const existing = ids.map((i) => ({ x: cx[i], y: cy[i] }));
    if (new Set(existing.map((p) => p.x + ',' + p.y)).size === n) add(existing);
    const rankSlots = [];
    layers.forEach((row, x) =>
      row.forEach((id, y) => {
        rankSlots[id] = { x, y: y - (row.length - 1) / 2 };
      })
    );
    const transpose = (p) => p.map(({ x, y }) => ({ x: y, y: x }));
    add(rankSlots);
    add(transpose(rankSlots));
    if (n >= 3 && n <= (quick ? 9 : 15)) {
      for (const slots of branchLayouts(graph, quick)) {
        add(slots);
        add(transpose(slots));
      }
    }
    const bfs = layers.flat(),
      cols0 = Math.ceil(Math.sqrt(n)),
      widths = [...new Set([cols0, Math.min(n, cols0 + 1), Math.max(2, cols0 - 1), ...(n <= 12 ? [n] : [])])];
    const ordered = ids.slice().sort((a, b) => graph.adj[b].size - graph.adj[a].size || a - b);
    const stress = n <= 64 ? stressOrder(graph, 155, 95) : null;
    for (const cols of widths) {
      for (const order of [ids, bfs]) {
        const snake = [];
        order.forEach((id, j) => {
          const row = Math.floor(j / cols);
          snake[id] = { x: row % 2 ? cols - 1 - (j % cols) : j % cols, y: row };
        });
        add(snake);
        if (!quick) add(transpose(snake));
      }
      if (stress) add(gridFromPoints(stress, cols, ordered));
    }
    options.sort((a, b) => a.value - b.value);
    // Keep distinct refinements of the force, rank and grid candidates in the final real-route comparison.
    if (links.length >= n && n >= 6 && n <= (quick ? 48 : 64)) {
      const starts = [options[0]?.slots, rankSlots, gridFromPoints(stress, cols0, ordered)];
      for (const [i, start] of starts.entries()) {
        if (!start || (quick && i === 1)) continue;
        const optimized = annealSlots(graph, start, 7919 + (n * 79 + links.length) * 31 + i * 4099, quick);
        add(optimized);
        add(transpose(optimized));
      }
    }
    if (n <= 22 && !quick && links.length <= 42) {
      const dx = Math.max(90, ...nodes.map((n) => n.width)) + 80,
        dy = Math.max(40, ...nodes.map((n) => n.height)) + 64;
      const energy = (slots) =>
        proxy(
          slots.map((p, i) => ({
            ...nodes[i],
            x: p.x * dx - nodes[i].width / 2,
            y: p.y * dy - nodes[i].height / 2
          })),
          links
        );
      for (const base of options.slice(0, 3)) {
        let slots = base.slots.slice(),
          best = energy(slots);
        for (let round = 0; round < 4; round++) {
          let picked = null;
          const grid = new Map(slots.map((p, i) => [p.x + ',' + p.y, i]));
          for (const i of ids) {
            if (nodes[i].locked || anchors.has(nodes[i].id)) continue;
            const nearby = new Set([i, ...graph.adj[i]]);
            for (const j of nearby)
              for (const [x, y] of [
                [1, 0],
                [-1, 0],
                [0, 1],
                [0, -1]
              ]) {
                const point = { x: slots[j].x + x, y: slots[j].y + y },
                  other = grid.get(point.x + ',' + point.y);
                if (
                  other === i ||
                  (other !== undefined && (nodes[other].locked || anchors.has(nodes[other].id)))
                )
                  continue;
                const trial = slots.slice();
                if (other !== undefined) trial[other] = slots[i];
                trial[i] = point;
                const score = energy(trial);
                if (score < best - 0.01) {
                  best = score;
                  picked = trial;
                }
              }
          }
          if (!picked) break;
          slots = picked;
          add(slots);
        }
      }
    }
    for (const candidate of options
      .slice()
      .sort((a, b) => a.value - b.value)
      .slice(0, 3)) {
      for (const [x, y] of [
        [-1, 1],
        [1, -1],
        [-1, -1]
      ])
        add(candidate.slots.map((p) => ({ x: p.x * x, y: p.y * y })));
    }
    return options.sort((a, b) => Number(b.backbone) - Number(a.backbone) || a.value - b.value);
  }
  function dropAlignments(state, anchors) {
    const moved = state.nodes.find((n) => anchors.has(n.id));
    if (!moved || anchors.size !== 1) return [];
    const at = center(moved),
      others = state.nodes.filter((n) => n !== moved);
    if (!others.length) return [];
    const ideal = {};
    for (const k of ['x', 'y']) {
      const nearest = others
        .map((n) => center(n)[k])
        .sort((a, b) => Math.abs(a - at[k]) - Math.abs(b - at[k]))[0];
      const range = k === 'x' ? Math.max(64, moved.width * 0.65) : Math.max(52, moved.height);
      if (Math.abs(nearest - at[k]) <= range) ideal[k] = nearest;
    }
    const results = [];
    for (const all of [false, true])
      for (const keys of [['x'], ['y'], ['x', 'y']]) {
        let changed = false;
        const nodes = state.nodes.map((n) => {
          if (n === moved || n.locked) return n;
          const p = { ...n };
          for (const k of keys)
            if (ideal[k] !== undefined && (all || Math.abs(center(n)[k] - ideal[k]) < 1)) {
              p[k] += at[k] - ideal[k];
              changed ||= Math.abs(p[k] - n[k]) > 0.01;
            }
          return p;
        });
        if (changed) results.push(nodes);
      }
    return results;
  }
  function currentLabelWidths(state) {
    return Object.fromEntries(
      state.edges.map((e) => [
        e.id,
        {
          name: M.edgeLabel(e),
          width: G.drawnLabel(state, e).width + 2
        }
      ])
    );
  }
  // For a mostly aligned drawing, try small moves onto the rows and columns of actual neighbours.
  // Gain counts the connections newly aligned, so a branch is pulled back before a whole row moves.
  function nearbyAlignments(nodes, edges, fixed) {
    const neighbours = new Map(nodes.map((n) => [n.id, new Set()]));
    const centers = new Map(nodes.map((n) => [n.id, center(n)]));
    for (const e of edges) {
      if (e.from === e.to) continue;
      neighbours.get(e.from).add(e.to);
      neighbours.get(e.to).add(e.from);
    }
    const options = [];
    for (const [i, n] of nodes.entries()) {
      if (n.locked || fixed.has(n.id)) continue;
      const at = centers.get(n.id);
      const peers = [...neighbours.get(n.id)].map((id) => centers.get(id));
      for (const axis of ['x', 'y']) {
        const values = peers.map((p) => p[axis]);
        const already = values.filter((v) => Math.abs(v - at[axis]) < 0.1).length;
        const reach = clamp((axis === 'x' ? n.width : n.height) * 0.65, 32, 64);
        for (const v of new Set(values)) {
          const delta = v - at[axis];
          if (Math.abs(delta) < 0.1 || Math.abs(delta) > reach) continue;
          const gain = values.filter((p) => Math.abs(p - v) < 0.1).length - already;
          if (gain <= 0) continue;
          const moved = { ...n, [axis]: v - (axis === 'x' ? n.width : n.height) / 2 };
          if (!nodes.some((other) => other !== n && G.overlap(moved, other, 8)))
            options.push({ i, moved, gain, distance: Math.abs(delta) });
        }
      }
    }
    options.sort((a, b) => b.gain - a.gain || a.distance - b.distance);
    return options.slice(0, 6).map(({ i, moved }) => nodes.map((n, j) => (i === j ? moved : n)));
  }
  function needsGlobalLayout(state, q, aligned) {
    if (state.nodes.length < 2) return false;
    const occupied = sum(state.nodes.map((n) => n.width * n.height));
    if (q.blocked || q.overlaps || q.area > 14 * occupied) return true;
    const count = state.edges.length;
    if (!count) return true;
    const conflicts = q.crossings + q.sharedTracks + q.portCollisions + q.obscuredLabels;
    const averageSize = sum(state.nodes.map((n) => n.width + n.height)) / state.nodes.length;
    return (
      conflicts >= Math.max(2, Math.ceil(count / 4)) ||
      q.shortLabels + q.detached > Math.max(1, count / 3) ||
      q.length / count > Math.max(240, 2.5 * averageSize) ||
      Math.max(aligned, q.straight) < count / 2
    );
  }
  function readabilityDefects(q) {
    return [
      q.blocked + q.overlaps + q.manualDetours,
      q.crossings + q.sharedTracks + q.portCollisions,
      q.crossings,
      q.obscuredLabels,
      q.shortLabels + q.detached
    ];
  }
  const arrangementVersion = 3;
  const geometryKeys = ['routing', 'sourcePort', 'targetPort', 'labelFraction'];
  function* layoutTrials(
    state,
    {
      anchors = [],
      quick = false,
      routesOnly = false,
      rebuildRoutes = !quick && !routesOnly,
      adaptive = false
    } = {}
  ) {
    const fixed = new Set([...anchors, ...state.nodes.filter((n) => n.layoutPinned).map((n) => n.id)]),
      spine = principalChain(state);
    const boxes = new Map(state.nodes.map((n) => [n.id, n]));
    const axes = state.edges.map((e) => R.axisConnection(boxes.get(e.from), boxes.get(e.to), state.nodes, 8));
    const aligned = axes.filter(Boolean).length;
    const measure = (drawing) => {
      const routes = G.routeEdges(drawing);
      return { routes, quality: measureLayout(drawing, routes, spine) };
    };
    const initial = measure(state);
    const q = initial.quality,
      count = state.edges.length;
    const constrained = state.edges.filter((e) => e.sourcePort || e.targetPort || e.routing).length;
    const stalePorts =
      count >= 2 &&
      constrained >= Math.ceil(count / 2) &&
      (q.blocked ||
        q.overlaps ||
        (q.straight < 0.35 * count && (q.bends > count || q.crossings || q.sharedTracks)));
    const globalSearch = !routesOnly && (stalePorts || (adaptive && needsGlobalLayout(state, q, aligned)));
    if (adaptive || globalSearch) {
      quick = !routesOnly && !globalSearch;
      rebuildRoutes = !!globalSearch;
    }
    const localAdjustment = adaptive && quick;
    const strategy = routesOnly ? 'routes' : quick ? 'local' : 'global';
    // When the drawing already admits an all-straight embedding, retain its compass directions while
    // making room for badges. A clean existing column is as valid as a new horizontal causal chain.
    const preserveAxes =
      aligned > 0 &&
      (aligned === axes.length ||
        ((localAdjustment || (quick && fixed.size && state.arrangementVersion === arrangementVersion)) &&
          aligned >= 0.75 * axes.length));
    const measuredRoutes = new WeakMap();
    const check = (
      nodes,
      order,
      edges,
      refineRoutes = false,
      labelWidths = state.labelWidths,
      { routes, quality } = measure({ ...state, nodes, edges, routeOrder: order, refineRoutes, labelWidths })
    ) => {
      if (localAdjustment || (quick && fixed.size))
        quality.score[quality.score.length - 1] +=
          0.045 * sum(nodes.map((n, i) => length(n, state.nodes[i])));
      if (localAdjustment) quality.score.splice(-1, 0, quality.shortLabels + quality.detached);
      if (preserveAxes) {
        const lost = routes.filter(
          (r, i) => axes[i] && (r.points.length !== 2 || r.sourceSide !== axes[i].sourceSide)
        ).length;
        quality.score.splice(quality.score.length - 1, 0, lost);
      }
      const candidate = { nodes, order, edges, quality, refineRoutes, labelWidths, strategy };
      measuredRoutes.set(candidate, routes);
      return candidate;
    };
    let best = check(
      state.nodes,
      state.routeOrder,
      state.edges,
      !!state.refineRoutes,
      state.labelWidths,
      initial
    );
    yield best;
    if (globalSearch) {
      const pins = state.nodes.filter((n) => n.locked || fixed.has(n.id));
      // One anchor removes translation freedom only. Let the full solver try every orientation,
      // then translate the entire winner back onto the exact drop instead of distorting its rows.
      if (pins.length === 1) {
        const pin = pins[0];
        const freeState =
          pin.locked || pin.layoutPinned
            ? {
                ...state,
                nodes: state.nodes.map((n) => (n === pin ? { ...n, locked: false, layoutPinned: false } : n))
              }
            : state;
        let winner;
        for (const trial of layoutTrials(freeState, { quick: false, rebuildRoutes: true })) {
          winner = trial;
          yield best;
        }
        const origin = winner.nodes.find((n) => n.id === pin.id);
        const translated = winner.nodes.map((n) =>
          n.id === pin.id
            ? pin
            : {
                ...n,
                x: pin.x + (n.x - origin.x),
                y: pin.y + (n.y - origin.y)
              }
        );
        const placed = check(translated, winner.order, winner.edges, winner.refineRoutes, winner.labelWidths);
        if (compare(placed.quality.score, best.quality.score) < 0) best = placed;
        yield best;
        if (best.quality.shortLabels || best.quality.detached || best.quality.obscuredLabels) {
          const fitted = check(
            best.nodes,
            best.order,
            best.edges,
            best.refineRoutes,
            currentLabelWidths(state)
          );
          if (compare(fitted.quality.score, best.quality.score) < 0) best = fitted;
          yield best;
        }
        return best;
      }
    }
    const hasHints =
      rebuildRoutes && !routesOnly && state.edges.some((e) => geometryKeys.some((k) => e[k] != null));
    // Explicit routing may replace a detour even between unaligned nodes. A local layout
    // keeps authored routes unless it finds a straight connection.
    const flexible = state.edges.map((e, i) => {
      if (!routesOnly && !hasHints && !axes[i]) return e;
      const keys = hasHints ? geometryKeys : geometryKeys.slice(0, 3);
      if (!keys.some((k) => e[k] != null)) return e;
      const clean = { ...e };
      for (const k of keys) delete clean[k];
      return clean;
    });
    const changedHints = flexible.some((e, i) => e !== state.edges[i]);
    if (changedHints) {
      const trial = check(state.nodes, state.routeOrder, flexible);
      if (compare(trial.quality.score, best.quality.score) < 0) best = trial;
      yield best;
    }
    const candidateEdges = hasHints ? flexible : best.edges;
    const contenders = [best];
    if (quick && !routesOnly)
      for (const nodes of dropAlignments(state, fixed)) {
        const trial = check(nodes, state.routeOrder, candidateEdges);
        contenders.push(trial);
        if (compare(trial.quality.score, best.quality.score) < 0) best = trial;
        yield best;
      }
    if (localAdjustment) {
      for (let pass = 0; pass < 2; pass++) {
        const base = best;
        for (const nodes of nearbyAlignments(base.nodes, base.edges, fixed)) {
          const trial = check(nodes, base.order, base.edges, base.refineRoutes, base.labelWidths);
          contenders.push(trial);
          if (compare(trial.quality.score, best.quality.score) < 0) best = trial;
          yield best;
        }
        if (best === base) break;
      }
    } else if (
      !routesOnly &&
      state.nodes.length > 1 &&
      state.nodes.some((n) => !n.locked && !fixed.has(n.id))
    ) {
      const options = candidateLayouts(state, fixed, quick || state.nodes.length > 64, spine),
        limit = state.nodes.length > 50 ? 2 : quick ? 3 : 8;
      const seen = new Set();
      let genericCount = 0;
      for (const candidate of options) {
        const key = candidate.boxes.map((n) => n.x + ',' + n.y).join('|');
        if (seen.has(key)) continue;
        seen.add(key);
        const trial = check(candidate.boxes, state.routeOrder, candidateEdges);
        contenders.push(trial);
        if (compare(trial.quality.score, best.quality.score) < 0) best = trial;
        yield best;
        if (!candidate.backbone && ++genericCount >= limit) break;
      }
    }
    // Flipping an unpinned drawing can make a chain read left-to-right or top-to-bottom without extra bends.
    if (
      !routesOnly &&
      !quick &&
      state.edges.length &&
      state.nodes.length <= 40 &&
      !fixed.size &&
      !state.nodes.some((n) => n.locked)
    ) {
      const boxes = best.nodes,
        b = G.extent({ ...state, nodes: boxes }, []),
        centres = new Map(boxes.map((n) => [n.id, center(n)]));
      const reverse = (sx, sy) =>
        sum(
          state.edges.map((e) => {
            const a = centres.get(e.from),
              z = centres.get(e.to);
            return backwardSpan((a.x - z.x) * sx) + backwardSpan((a.y - z.y) * sy);
          })
        );
      const baseline = reverse(1, 1);
      const orientations = [
        [-1, 1],
        [1, -1],
        [-1, -1]
      ]
        .map(([sx, sy]) => ({ sx, sy, cost: reverse(sx, sy) }))
        .filter((o) => o.cost < baseline - 0.01)
        .sort((a, b) => a.cost - b.cost);
      for (const { sx, sy } of orientations) {
        const reflected = boxes.map((n) => ({
          ...n,
          x: sx > 0 ? n.x : 2 * b.x + b.width - n.x - n.width,
          y: sy > 0 ? n.y : 2 * b.y + b.height - n.y - n.height
        }));
        const trial = check(reflected, best.order, best.edges);
        if (compare(trial.quality.score, best.quality.score) < 0) best = trial;
        yield best;
      }
    }
    if (state.edges.length > 1 && (!quick || routesOnly || spine || rebuildRoutes)) {
      const pos = new Map(best.nodes.map((n) => [n.id, n])),
        span = (e) => length(center(pos.get(e.from)), center(pos.get(e.to)));
      const sorted = state.edges
        .slice()
        .sort((a, b) => span(a) - span(b) || a.id.localeCompare(b.id))
        .map((e) => e.id);
      // Short, straight links claim their midpoint ports before a long return wire chooses its exit.
      for (const order of quick && !routesOnly ? [sorted] : [sorted, sorted.slice().reverse()]) {
        const trial = check(best.nodes, order, best.edges);
        if (compare(trial.quality.score, best.quality.score) < 0) best = trial;
        yield best;
      }
    }
    // A layout can be one port swap from a much better drawing. Recheck several distinct finalists
    // against *all* their other paths, including a low-bend candidate that lost the initial crossing tie.
    const benefitsFromNegotiation = (q) =>
      q.crossings ||
      q.sharedTracks ||
      q.portCollisions ||
      q.detached ||
      q.shortLabels ||
      q.bends > state.edges.length;
    if (!routesOnly && state.edges.length <= 112 && benefitsFromNegotiation(best.quality)) {
      const sorted = contenders.sort((a, b) => compare(a.quality.score, b.quality.score));
      const compact = sorted.slice().sort((a, b) => {
        const cost = (q) =>
          12 * (q.overlaps + q.blocked) + 2 * (q.crossings + q.sharedTracks) + q.bends + q.detached;
        return cost(a.quality) - cost(b.quality);
      });
      const seen = new Set();
      const finalists =
        state.edges.length > 42
          ? [best, compact[0]]
          : [best, ...sorted.slice(0, quick ? 1 : 3), ...compact.slice(0, quick ? 1 : 3)];
      for (const c of finalists) {
        const key = c.nodes.map((n) => n.x + ',' + n.y).join('|') + JSON.stringify(c.order);
        if (seen.has(key)) continue;
        seen.add(key);
        const trial = check(c.nodes, c.order, c.edges, true);
        if (compare(trial.quality.score, best.quality.score) < 0) best = trial;
        yield best;
      }
    }
    // After routing, spend a little more room on a crowded axis only if the measured drawing improves.
    if (
      !routesOnly &&
      (best.quality.shortLabels || best.quality.obscuredLabels || best.quality.detached) &&
      state.nodes.length > 1
    ) {
      const base = best,
        pinned = base.nodes.filter((n) => n.locked || fixed.has(n.id)).map(center),
        bounds = G.extent({ ...state, nodes: base.nodes }, []);
      const origin = pinned[0] || { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 };
      const canScale = (k) => pinned.every((p) => Math.abs(p[k] - origin[k]) < 0.01);
      for (const [sx, sy] of quick
        ? [[1.14, 1.14]]
        : [
            [1.16, 1],
            [1, 1.2],
            [1.18, 1.18],
            [1.28, 1.25]
          ]) {
        const dx = canScale('x') ? sx : 1,
          dy = canScale('y') ? sy : 1;
        if (dx === 1 && dy === 1) continue;
        const expanded = base.nodes.map((n) => {
          if (n.locked || fixed.has(n.id)) return n;
          const p = center(n);
          return {
            ...n,
            x: origin.x + (p.x - origin.x) * dx - n.width / 2,
            y: origin.y + (p.y - origin.y) * dy - n.height / 2
          };
        });
        const trial = check(expanded, base.order, base.edges, base.refineRoutes);
        if (compare(trial.quality.score, best.quality.score) < 0) best = trial;
        yield best;
      }
    }
    if (!routesOnly && (best.quality.shortLabels || best.quality.detached)) {
      for (let pass = 0; pass < 3; pass++) {
        const next = {
          ...state,
          nodes: best.nodes,
          edges: best.edges,
          routeOrder: best.order,
          refineRoutes: best.refineRoutes
        };
        const trial = check(
          spaceForLabels(next, measuredRoutes.get(best), fixed),
          best.order,
          best.edges,
          best.refineRoutes
        );
        if (compare(trial.quality.score, best.quality.score) >= 0) break;
        best = trial;
        yield best;
      }
    }
    // Global arrangement may release obsolete bends and ports. Restore every compatible user choice
    // at the winning positions, including port or label choices which are compatible with a straight run.
    if (changedHints && best.edges !== state.edges) {
      const original = check(best.nodes, best.order, state.edges, best.refineRoutes);
      if (compare(original.quality.score, best.quality.score) <= 0) best = original;
      yield best;
      if (best.edges !== state.edges)
        for (const [i, edge] of state.edges.entries()) {
          const tried = new WeakMap();
          const restore = (keys) => {
            const missing = keys.filter((k) => edge[k] != null && best.edges[i][k] == null);
            if (!missing.length) return null;
            // On dense graphs, keep compatible authored ports together without running the expensive
            // all-edge solver again for a single port that contradicts the selected path.
            if (
              state.edges.length > 32 &&
              best.refineRoutes &&
              missing.every((k) => k === 'sourcePort' || k === 'targetPort')
            ) {
              const route = measuredRoutes.get(best)[i];
              const compatible = missing.every((k) => {
                const start = k === 'sourcePort',
                  side = start ? route.sourceSide : route.targetSide;
                const box = best.nodes.find((n) => n.id === (start ? edge.from : edge.to));
                return (
                  !route.blocked &&
                  side === edge[k].side &&
                  length(R.anchor(box, edge[k]), start ? route.points[0] : route.points.at(-1)) < 1
                );
              });
              if (!compatible) return null;
            }
            const signature = missing.join(',');
            if (!tried.has(best.edges)) tried.set(best.edges, new Set());
            if (tried.get(best.edges).has(signature)) return null;
            tried.get(best.edges).add(signature);
            const edges = best.edges.slice();
            edges[i] = { ...edges[i] };
            for (const k of missing) edges[i][k] = edge[k];
            return check(best.nodes, best.order, edges, best.refineRoutes);
          };
          for (const keys of [
            ['routing', 'sourcePort', 'targetPort'],
            ['sourcePort'],
            ['targetPort'],
            ['labelFraction']
          ]) {
            const trial = restore(keys);
            if (!trial) continue;
            if (compare(trial.quality.score, best.quality.score) <= 0) best = trial;
            yield best;
          }
        }
    }
    // Recheck fixed-position edits after restoring compatible authored ports.
    if (!best.refineRoutes && state.edges.length <= 112 && benefitsFromNegotiation(best.quality)) {
      const trial = check(best.nodes, best.order, best.edges, true);
      if (compare(trial.quality.score, best.quality.score) < 0) best = trial;
      yield best;
    }
    // At an explicit layout boundary we know the badge that is actually painted (including judgements).
    // Keep this reservation stable between solves so that adding a citation does not rewire the graph.
    if (best.quality.detached || best.quality.shortLabels || best.quality.obscuredLabels) {
      const labelWidths = currentLabelWidths(state);
      const trial = check(best.nodes, best.order, best.edges, best.refineRoutes, labelWidths);
      if (compare(trial.quality.score, best.quality.score) < 0) best = trial;
      yield best;
    }
    // A local pass that leaves a readability defect can still use the global solver. Only replace the
    // user's locally adjusted drawing if the global result actually resolves a higher-priority defect.
    if (localAdjustment) {
      const remaining = readabilityDefects(best.quality);
      if (remaining.some(Boolean) && state.nodes.some((n) => !n.locked && !fixed.has(n.id))) {
        let whole;
        for (const trial of layoutTrials(state, { anchors, rebuildRoutes: true })) {
          whole = trial;
          yield best;
        }
        if (compare(readabilityDefects(whole.quality), remaining) < 0) {
          best = whole;
          yield best;
        }
      }
    }
    return best;
  }
  function applyLayout(graph, best, routesOnly = false) {
    if (!best) return;
    if (best.labelWidths) graph.labelWidths = best.labelWidths;
    if (best.refineRoutes) graph.refineRoutes = true;
    else delete graph.refineRoutes;
    if (!routesOnly) graph.arrangementVersion = arrangementVersion;
    const positions = new Map(best.nodes.map((n) => [n.id, n]));
    for (const n of graph.nodes) {
      const p = positions.get(n.id);
      if (!routesOnly && p && !n.locked && !n.layoutPinned) {
        n.x = p.x;
        n.y = p.y;
      }
    }
    if (best.edges && best.edges !== graph.edges) graph.edges = M.clone(best.edges);
    if (best.order) graph.routeOrder = best.order.filter((id) => graph.edges.some((e) => e.id === id));
  }
  const api = { measureLayout, layoutTrials, applyLayout, arrangementVersion };
  Object.assign((root.MechanismStudio ||= {}), api);
  if (local) module.exports = api;
})(globalThis);
