(function (root) {
  'use strict';
  const interaction =
    typeof module === 'object' && module.exports
      ? require('../../core/research-workbench-canvas-interaction.js')
      : root.SciLLM;
  const directions = { left: [-1, 0], right: [1, 0], top: [0, -1], bottom: [0, 1] };
  const epsilon = 0.001;
  const equal = (a, b) => Math.abs(a - b) < epsilon;
  const horizontal = (a, b) => equal(a.y, b.y);
  const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  const blend = (a, b, t) => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
  const path = (points) => points.map((p, i) => (i ? 'L ' : 'M ') + p.x + ' ' + p.y).join(' ');
  function hits(a, b, box, pad = 0) {
    if (!box.width || !box.height) return false;
    const left = box.x - pad + epsilon,
      right = box.x + box.width + pad - epsilon;
    const top = box.y - pad + epsilon,
      bottom = box.y + box.height + pad - epsilon;
    return horizontal(a, b)
      ? a.y > top && a.y < bottom && Math.min(a.x, b.x) < right && Math.max(a.x, b.x) > left
      : a.x > left && a.x < right && Math.min(a.y, b.y) < bottom && Math.max(a.y, b.y) > top;
  }
  const overlaps = (a, b, p = 0) =>
    a.width > 0 &&
    b.width > 0 &&
    a.height > 0 &&
    b.height > 0 &&
    a.x < b.x + b.width + p &&
    a.x + a.width + p > b.x &&
    a.y < b.y + b.height + p &&
    a.y + a.height + p > b.y;
  // Weak connectivity is independent of arrow direction. A selection induces
  // its own graph: two members linked only through a third, unselected node
  // are not neighbours for either layout or routing.
  function components(nodes, edges, selection) {
    const members = selection == null ? null : new Set(selection);
    const links = new Map(nodes.filter(n => !members || members.has(n.id)).map(n => [n.id, []]));
    for (const e of edges) {
      if (!links.has(e.from) || !links.has(e.to)) continue;
      links.get(e.from).push(e.to);
      links.get(e.to).push(e.from);
    }
    const parts = [], owner = new Map();
    for (const id of links.keys()) {
      if (owner.has(id)) continue;
      const ids = new Set([id]), part = { ids, nodes: [], edges: [] };
      for (const key of ids) {
        owner.set(key, part);
        for (const neighbour of links.get(key)) ids.add(neighbour);
      }
      parts.push(part);
    }
    // Keep host order. It determines which parallel edge owns each lane.
    for (const n of nodes) owner.get(n.id)?.nodes.push(n);
    for (const e of edges) if (owner.has(e.to)) owner.get(e.from)?.edges.push(e);
    return parts;
  }
  // Find the nearest clear translation on one axis. Merge the forbidden
  // intervals rather than walking a grid, including when coordinates are
  // fractional or a hand-drawn path is much longer than the viewport.
  function clearOffset(box, occupied, gap = 12) {
    if (!occupied.some(o => overlaps(box, o, gap))) return { x: 0, y: 0 };
    const move = (axis, span, cross, breadth) => {
      const ranges = occupied.filter(o => box[cross] < o[cross] + o[breadth] + gap &&
        o[cross] < box[cross] + box[breadth] + gap).map(o =>
          [Math.floor(o[axis] - gap - box[span] - box[axis]), Math.ceil(o[axis] + o[span] + gap - box[axis])]);
      let left = Infinity, right = -Infinity;
      for (const [a,b] of ranges.sort((x,y) => x[0] - y[0])) {
        if (a > right) {
          if (a > 0) break;
          left = a;
        }
        right = Math.max(right,b);
      }
      return right <= -left ? right : left;
    };
    const x = move('x','width','y','height'), y = move('y','height','x','width');
    return Math.abs(x) < Math.abs(y) ? { x, y: 0 } : { x: 0, y };
  }
  function reservedPaths(routes, edges, members) {
    const outside = new Set(edges.filter(e => e.routing && !(members.has(e.from) && members.has(e.to))).map(e => e.id));
    const boxes = [];
    for (const r of routes) {
      if (!outside.has(r.edgeId) || !r.manual || r.blocked) continue;
      if (r.labelBox?.width) boxes.push(r.labelBox);
      for (let i = 1; i < r.points.length; i++) {
        const a = r.points[i-1], b = r.points[i];
        boxes.push({x:Math.min(a.x,b.x)-1,y:Math.min(a.y,b.y)-1,
          width:Math.abs(a.x-b.x)+2,height:Math.abs(a.y-b.y)+2});
      }
    }
    return boxes;
  }
  function outward(a, b, side) {
    const dir = directions[side];
    return (
      dir &&
      (b.x - a.x) * dir[0] + (b.y - a.y) * dir[1] > epsilon &&
      (dir[0] ? horizontal(a, b) : equal(a.x, b.x))
    );
  }
  function crossing(a, b, c, d) {
    if (horizontal(a, b) === horizontal(c, d)) return false;
    if (!horizontal(a, b)) return crossing(c, d, a, b);
    return (
      c.x > Math.min(a.x, b.x) &&
      c.x < Math.max(a.x, b.x) &&
      a.y > Math.min(c.y, d.y) &&
      a.y < Math.max(c.y, d.y)
    );
  }
  function clear(points, route, nodes) {
    if (
      points.length < 2 ||
      !outward(points[0], points[1], route.sourceSide) ||
      !outward(points.at(-1), points.at(-2), route.targetSide)
    )
      return false;
    return points.slice(1).every((b, i) => {
      const a = points[i];
      if (
        !Number.isFinite(a.x + a.y + b.x + b.y) ||
        distance(a, b) < epsilon ||
        (!horizontal(a, b) && !equal(a.x, b.x)) ||
        nodes.some((n) => hits(a, b, n))
      )
        return false;
      // Reject a reversal or a loop in the middle of a connector.
      if (i && horizontal(points[i - 1], a) === horizontal(a, b)) return false;
      return points.slice(1, i).every((d, j) => {
        const c = points[j];
        return ['x', 'y'].some(
          (axis) =>
            Math.max(Math.min(a[axis], b[axis]), Math.min(c[axis], d[axis])) >
            Math.min(Math.max(a[axis], b[axis]), Math.max(c[axis], d[axis])) + epsilon
        );
      });
    });
  }
  // A small sideways step between two runs heading the same way can be removed.
  // Keep the longer run on its track, or try the other track when space is tight.
  function straighten(route, nodes, peers = [], { range = 3, sourceBox, targetBox } = {}) {
    let points = route.points;
    for (let i = 1; i + 2 < points.length; i++) {
      const [a, b, c, d] = points.slice(i - 1, i + 3);
      const flat = horizontal(a, b),
        axis = flat ? 'y' : 'x',
        along = flat ? 'x' : 'y';
      if (
        horizontal(c, d) !== flat ||
        !equal(b[along], c[along]) ||
        Math.abs(b[axis] - c[axis]) > range ||
        (b[along] - a[along]) * (d[along] - c[along]) <= 0
      )
        continue;
      const lanes = distance(a, b) >= distance(c, d) ? [a[axis], d[axis]] : [d[axis], a[axis]];
      function canSlide(p, value, box) {
        if (equal(p[axis], value)) return true;
        if (!box) return false;
        const offset = (value - box[axis]) / (flat ? box.height : box.width);
        const next = { ...p, [axis]: value };
        return (
          offset >= 0.05 &&
          offset <= 0.95 &&
          peers.every((peer) =>
            [peer.points[0], peer.points.at(-1)].every(
              (q) => distance(next, q) + epsilon >= Math.min(9, distance(p, q))
            )
          )
        );
      }
      for (const value of lanes) {
        if (
          (i === 1 && !canSlide(a, value, sourceBox)) ||
          (i + 2 === points.length - 1 && !canSlide(d, value, targetBox))
        )
          continue;
        const start = { ...a, [axis]: value },
          end = { ...d, [axis]: value };
        const candidate = [...points.slice(0, i - 1), start, end, ...points.slice(i + 3)];
        if (!clear(candidate, route, nodes)) continue;
        const newHit = (box, pad) =>
          hits(start, end, box, pad) &&
          !hits(a, b, box, pad) &&
          !hits(b, c, box, pad) &&
          !hits(c, d, box, pad);
        if (nodes.some((n) => newHit(n, 4)) || peers.some((p) => newHit(p.labelBox, 2))) continue;
        const conflict = peers.some((peer) =>
          peer.points.slice(1).some((q, j) => {
            const p = peer.points[j];
            if (crossing(start, end, p, q)) return !crossing(a, b, p, q) && !crossing(c, d, p, q);
            if (horizontal(p, q) !== flat || !equal(p[axis], value)) return false;
            // Reject newly coincident stretches of distinct relationships.
            const shared = (u, v) =>
              equal(u[axis], value)
                ? Math.max(
                    0,
                    Math.min(Math.max(u[along], v[along]), Math.max(p[along], q[along])) -
                      Math.max(Math.min(u[along], v[along]), Math.min(p[along], q[along]))
                  )
                : 0;
            return shared(start, end) > shared(a, b) + shared(c, d) + epsilon;
          })
        );
        if (conflict) continue;
        points = candidate;
        i = Math.max(0, i - 3);
        break;
      }
    }
    return points;
  }
  function portOn(box, p, side) {
    const offset = directions[side][0] ? (p.y - box.y) / box.height : (p.x - box.x) / box.width;
    return { side, offset: Math.max(0, Math.min(1, offset)) };
  }
  function anchor(box, port) {
    const [dx, dy] = directions[port.side];
    return {
      x: box.x + box.width * (dx ? (dx + 1) / 2 : port.offset),
      y: box.y + box.height * (dy ? (dy + 1) / 2 : port.offset)
    };
  }
  function targetPort(nodes, point, zoom, fine = false) {
    const hit = interaction.canvasPortTarget(nodes, point, zoom);
    if (!hit || !fine) return hit;
    const box = nodes.find((n) => n.id === hit.id);
    const port = portOn(box, point, hit.port.side);
    port.offset = Math.max(0.05, Math.min(0.95, port.offset));
    return { id: box.id, port, point: anchor(box, port) };
  }
  function save(points, route, from, to, preserveOffsets = false) {
    return {
      ...(preserveOffsets ? { preserveOffsets: true } : {}),
      sourcePort: portOn(from, points[0], route.sourceSide),
      targetPort: portOn(to, points.at(-1), route.targetSide),
      points: points.map((p) => ({ ...p }))
    };
  }
  function restore(saved, from, to, nodes) {
    if (
      !Array.isArray(saved?.points) ||
      saved.points.length < 2 ||
      ![saved.sourcePort, saved.targetPort].every(
        (p) => p && Object.hasOwn(directions, p.side) && Number.isFinite(p.offset)
      ) ||
      !saved.points.every((p) => p && Number.isFinite(p.x) && Number.isFinite(p.y))
    )
      return null;
    const points = saved.points.map((p) => ({ ...p }));
    const start = anchor(from, saved.sourcePort),
      end = anchor(to, saved.targetPort);
    const dx = start.x - points[0].x,
      dy = start.y - points[0].y;
    const last = points.at(-1);
    if (equal(dx, end.x - last.x) && equal(dy, end.y - last.y)) {
      for (const p of points) {
        p.x += dx;
        p.y += dy;
      }
    } else if (points.length === 2 && !horizontal(start, end) && !equal(start.x, end.x)) {
      const axis = directions[saved.sourcePort.side][0] ? 'x' : 'y';
      const middle = (start[axis] + end[axis]) / 2;
      points.splice(1, 0, { ...start, [axis]: middle }, { ...end, [axis]: middle });
    } else if (points.length > 2) {
      function adjust(index, next, p, side) {
        const [dx, dy] = directions[side],
          along = dx ? 'x' : 'y',
          across = dx ? 'y' : 'x';
        points[index][across] = p[across];
        // If the port moved past its first turn, carry the short lead with it.
        if (points.length >= 5 && (points[index][along] - p[along]) * (dx || dy) < 8) {
          const stub = Math.min(
            24,
            Math.abs(saved.points[index][along] - saved.points[index === 1 ? 0 : points.length - 1][along])
          );
          points[index][along] = points[next][along] = p[along] + (dx || dy) * Math.max(8, stub);
        }
      }
      adjust(1, 2, start, saved.sourcePort.side);
      adjust(points.length - 2, points.length - 3, end, saved.targetPort.side);
    }
    points[0] = start;
    points[points.length - 1] = end;
    const sides = { sourceSide: saved.sourcePort.side, targetSide: saved.targetPort.side };
    const compact = interaction.canvasSimplifyRoute(points);
    return clear(compact, sides, nodes) ? compact : null;
  }
  function edit(points, kind, index, point) {
    if (kind === 'bend') {
      const old = points[index];
      const adjust = (before, corner) => {
        const adjacent = before.at(-1),
          flat = horizontal(adjacent, old);
        const axis = flat ? 'y' : 'x';
        if (before.length === 1 && !equal(adjacent[axis], corner[axis])) {
          const stub = blend(adjacent, old, Math.min(0.3, 18 / distance(adjacent, old)));
          return [...before, stub, { ...stub, [axis]: corner[axis] }];
        }
        return [...before.slice(0, -1), { ...adjacent, [axis]: corner[axis] }];
      };
      const next = [
        ...adjust(points.slice(0, index), point),
        point,
        ...adjust(points.slice(index + 1).reverse(), point).reverse()
      ];
      // The shared editor also removes adjacent duplicate and collinear points.
      return interaction.canvasEditRoute(next, 'bend', next.indexOf(point), point);
    }
    const work = points.slice();
    const a = points[index],
      b = points[index + 1];
    const fraction = Math.min(0.24, 18 / distance(a, b));
    // Make the dragged portion interior so even a formerly straight connector
    // keeps short outward leads at both ports.
    if (index === points.length - 2) {
      const stub = blend(b, a, fraction);
      work.splice(index + 1, 0, stub, stub);
    }
    if (index === 0) {
      const stub = blend(a, b, fraction);
      work.splice(1, 0, stub, stub);
      index += 2;
    }
    return interaction.canvasEditRoute(work, 'segment', index, point);
  }
  // Snap to the actual parallel run, including fractional coordinates from routing.
  function editAligned(route, kind, index, point, nodes, range, keyboard = false) {
    const original = route.points,
      snapped = { ...point },
      guides = [];
    const runs = kind === 'segment' ? [index] : [index - 1, index];
    for (const run of runs) {
      const a = original[run],
        b = original[run + 1];
      const flat = horizontal(a, b),
        axis = flat ? 'y' : 'x',
        along = flat ? 'x' : 'y';
      const refs = [run - 2, run + 2].filter((j) => j >= 0 && j + 1 < original.length);
      if (!keyboard && (run === 0 || run === original.length - 2)) refs.push(run);
      const target = refs
        .filter((j) => horizontal(original[j], original[j + 1]) === flat)
        .filter(
          (j) =>
            !keyboard || Math.abs(original[j][axis] - point[axis]) < Math.abs(original[j][axis] - a[axis])
        )
        .sort(
          (j, k) => Math.abs(original[j][axis] - point[axis]) - Math.abs(original[k][axis] - point[axis])
        )[0];
      if (target === undefined || Math.abs(original[target][axis] - point[axis]) > range) continue;
      const value = original[target][axis];
      snapped[axis] = value;
      const extent = [a, b, original[target], original[target + 1]].map((p) => p[along]);
      guides.push([
        { [axis]: value, [along]: Math.min(...extent) - range },
        { [axis]: value, [along]: Math.max(...extent) + range }
      ]);
    }
    if (guides.length) {
      const points = edit(original, kind, index, snapped);
      if (clear(points, route, nodes)) return { points, guides };
    }
    return { points: edit(original, kind, index, point), guides: [] };
  }
  function facingAxis(side, point, otherSide, otherPoint) {
    const [dx, dy] = directions[side],
      [ox, oy] = directions[otherSide];
    if (dx !== -ox || dy !== -oy || dx * (otherPoint.x - point.x) + dy * (otherPoint.y - point.y) <= 0)
      return null;
    return dx ? 'y' : 'x';
  }
  const minSize = { width: 48, height: 34 };
  function resizeNode(node, grip, delta, neighbors, zoom, assist) {
    const west = grip.includes('w'),
      north = grip.includes('n');
    const horizontal = west || grip.includes('e'),
      vertical = north || grip.includes('s');
    // Mirror leading-edge grips so the shared workbench snapper always resizes from the far edge.
    const mirror = (b) => ({ ...b, x: west ? -b.x - b.width : b.x, y: north ? -b.y - b.height : b.y });
    const raw = mirror(node);
    if (horizontal) raw.width = Math.max(minSize.width, node.width + (west ? -delta.x : delta.x));
    if (vertical) raw.height = Math.max(minSize.height, node.height + (north ? -delta.y : delta.y));
    const result = interaction.canvasSnapBox(raw, assist ? neighbors.map(mirror) : [], {
      enabled: assist,
      resize: true,
      zoom,
      previewRange: 6
    });
    const resolved = { ...raw },
      guides = [];
    for (const g of result.guides) {
      const x = g.axis === 'x',
        size = x ? 'width' : 'height';
      if (!g.snapped || !(x ? horizontal : vertical) || result.box[size] < minSize[size]) continue;
      resolved[size] = result.box[size];
      guides.push({ ...g, other: mirror(g.other), value: (x ? west : north) ? -g.value : g.value });
    }
    const { x, y, width, height } = mirror(resolved),
      box = { x, y, width, height };
    return { box, guides: guides.map((g) => interaction.canvasSnapGuidePath(g, box)) };
  }
  function segmentCost(a, b, peers) {
    let cost = 0;
    const flat = horizontal(a, b),
      axis = flat ? 'x' : 'y',
      other = flat ? 'y' : 'x';
    for (const peer of peers) {
      if (hits(a, b, peer.labelBox, 3)) cost += 220;
      for (let i = 1; i < peer.points.length; i++) {
        const c = peer.points[i - 1],
          d = peer.points[i];
        if (crossing(a, b, c, d)) cost += 120;
        if (flat !== horizontal(c, d) || Math.abs(a[other] - c[other]) >= 10) continue;
        const shared =
          Math.min(Math.max(a[axis], b[axis]), Math.max(c[axis], d[axis])) -
          Math.max(Math.min(a[axis], b[axis]), Math.min(c[axis], d[axis]));
        cost += Math.max(0, shared) * 2.5;
      }
    }
    return cost;
  }
  // Return a common physical track when the two facing borders have an unobstructed centre corridor.
  function axisConnection(from, to, nodes, tolerance = 1) {
    if (!from || !to || from === to) return null;
    for (const vertical of [true, false]) {
      const along = vertical ? 'y' : 'x',
        across = vertical ? 'x' : 'y';
      const span = vertical ? 'height' : 'width',
        width = vertical ? 'width' : 'height';
      const a = from[across] + from[width] / 2,
        b = to[across] + to[width] / 2;
      if (Math.abs(a - b) > Math.min(tolerance, from[width] / 4, to[width] / 4)) continue;
      const down = from[along] < to[along];
      const start = from[along] + (down ? from[span] : 0),
        end = to[along] + (down ? 0 : to[span]);
      if ((end - start) * (down ? 1 : -1) <= 2) continue;
      const track = (a + b) / 2;
      const points = [
        { [across]: track, [along]: start },
        { [across]: track, [along]: end }
      ];
      if (nodes.some((n) => n !== from && n !== to && hits(points[0], points[1], n, 4))) continue;
      const positive = vertical ? 'bottom' : 'right',
        negative = vertical ? 'top' : 'left';
      return { points, sourceSide: down ? positive : negative, targetSide: down ? negative : positive };
    }
    return null;
  }
  function parallelPortGap(span, count, labelCrossSize, verticalTracks) {
    const clearance = (verticalTracks ? Math.min(66, labelCrossSize) : labelCrossSize) + 5;
    return Math.min(clearance, (0.78 * span) / Math.max(1, count - 1));
  }
  function labelClearance(points, label, endInset = 0) {
    if (!label.width && !label.height) return Infinity;
    let best = -Infinity;
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1],
        b = points[i],
        along = horizontal(a, b) ? 'x' : 'y',
        cross = along === 'x' ? 'y' : 'x';
      const lo = Math.min(a[along], b[along]),
        hi = Math.max(a[along], b[along]);
      if (Math.abs(a[cross] - label[cross]) > 0.01 || label[along] < lo || label[along] > hi) continue;
      const half = (along === 'x' ? label.width : label.height) / 2;
      const before = Math.abs(label[along] - a[along]),
        after = Math.abs(b[along] - label[along]) - (i === points.length - 1 ? endInset : 0);
      best = Math.max(best, Math.min(before, after) - half);
    }
    return best;
  }
  function labelFor(route, points, nodes, peers) {
    const { width, height } = route.labelBox;
    const preferred = route.label;
    let result = null,
      best = Infinity,
      bestCrossings = Infinity;
    function consider(at, offsetX = 0, offsetY = 0, verticalFirst = true) {
      const center = { x: at.x + offsetX, y: at.y + offsetY };
      const box = { x: center.x - width / 2, y: center.y - height / 2, width, height };
      if (nodes.some((n) => overlaps(box, n, 4)) || peers.some((p) => overlaps(box, p.labelBox, 4))) return;
      const detached = !!(offsetX || offsetY);
      const leader = [at];
      if (offsetX && offsetY)
        leader.push(verticalFirst ? { x: at.x, y: center.y } : { x: center.x, y: at.y });
      leader.push(center);
      if (
        detached &&
        leader
          .slice(1)
          .some(
            (b, i) =>
              nodes.some((n) => hits(leader[i], b, n, 2)) ||
              peers.some((p) => hits(leader[i], b, p.labelBox, 2))
          )
      )
        return;
      let cost = distance(at, preferred) + (Math.abs(offsetX) + Math.abs(offsetY)) * 3;
      if (!detached)
        cost += Math.max(0, 15 - labelClearance(points, { ...center, width, height }, route.endInset)) * 9;
      let crossings = 0;
      for (const peer of peers) {
        if (peer.points.slice(1).some((b, i) => hits(peer.points[i], b, box, 2))) crossings++;
        if (
          detached &&
          leader
            .slice(1)
            .some((b, i) => peer.points.slice(1).some((d, j) => crossing(leader[i], b, peer.points[j], d)))
        )
          cost += 60;
      }
      if (crossings > bestCrossings || (crossings === bestCrossings && cost >= best)) return;
      bestCrossings = crossings;
      best = cost;
      result = {
        label: { ...center, width, height },
        labelBox: box,
        labelAnchor: at,
        labelDetached: detached,
        labelLeader: detached ? leader : null
      };
    }
    const centers = [];
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1],
        b = points[i];
      // Keep the visible badge clear of the bend or arrow when the run allows it.
      const run = distance(a, b),
        tip = i === points.length - 1 ? Math.min(route.endInset || 0, run / 2) : 0;
      const middle = (run - tip) / (2 * run),
        margin = (horizontal(a, b) ? width : height) / 2 + 15;
      const low = Math.min(middle, margin / run),
        high = Math.max(middle, 1 - (margin + tip) / run);
      const project = interaction.canvasProjectRoutePoint([a, b], preferred);
      const t = Math.max(low, Math.min(high, distance(a, project) / run));
      for (const f of [t, middle, low, high, 0.5, 0.25, 0.75]) {
        const at = blend(a, b, f);
        consider(at);
        centers.push(at);
      }
    }
    if (bestCrossings) {
      for (let i = 1; i < points.length; i++) {
        const a = points[i - 1],
          b = points[i],
          steps = Math.min(20, Math.ceil(distance(a, b) / 18));
        for (let j = 1; j < steps; j++) {
          const at = blend(a, b, j / steps);
          consider(at);
          centers.push(at);
        }
      }
    }
    if (bestCrossings) {
      for (const step of [0.2, 0.5, 1, 2, 3, 4]) {
        for (const at of centers) {
          consider(at, 0, -step * (height + 8));
          consider(at, 0, step * (height + 8));
          consider(at, -step * (width + 8), 0);
          consider(at, step * (width + 8), 0);
        }
        if (!bestCrossings) break;
      }
    }
    // A boxed-in short connector may need a small elbow to reach the free
    // space beside it. Keep the attachment on the original relationship.
    if (bestCrossings) {
      for (const scale of [1, 1.5, 2]) {
        for (const at of centers)
          for (const dx of [-1, 1])
            for (const dy of [-1, 1]) {
              const x = dx * (width / 2 + 8) * scale,
                y = dy * (height + 12) * scale;
              consider(at, x, y);
              consider(at, x, y, false);
            }
        if (!bestCrossings) break;
      }
    }
    return result;
  }
  function relocate(route, points, nodes, peers) {
    if (!route.labelBox.width && !route.labelBox.height) {
      const center = pointAtFraction(points, 0.5);
      const label = { ...center, width: 0, height: 0 };
      return {
        ...route,
        points,
        path: path(points),
        label,
        labelBox: { ...label },
        labelAnchor: center,
        labelDetached: false,
        labelLeader: undefined
      };
    }
    const label = labelFor(route, points, nodes, peers);
    return label && { ...route, ...label, points, path: path(points) };
  }
  function pointAtFraction(points, fraction) {
    const lengths = points.slice(1).map((p, i) => distance(points[i], p));
    let remaining = lengths.reduce((sum, value) => sum + value, 0) * Math.max(0, Math.min(1, fraction));
    for (const [i, length] of lengths.entries()) {
      if (length && remaining <= length) return blend(points[i], points[i + 1], remaining / length);
      remaining -= length;
    }
    return points.at(-1);
  }
  function projectLabel(points, target) {
    let bestDistance = Infinity,
      along = 0,
      total = 0,
      point = points[0];
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1],
        b = points[i];
      const nearest = interaction.canvasProjectRoutePoint([a, b], target);
      const gap = distance(nearest, target);
      if (gap < bestDistance) {
        bestDistance = gap;
        point = nearest;
        along = total + distance(a, nearest);
      }
      total += distance(a, b);
    }
    return { point, fraction: total ? Math.min(1, along / total) : 0 };
  }
  function centerTracks(route, nodes, peers) {
    // A Z-shape has slack between its outer runs. Prefer balanced lengths
    // unless the repositioned track crosses another connector or a badge.
    for (let i = 1; i < route.points.length - 2; i++) {
      const points = route.points;
      const axis = horizontal(points[i], points[i + 1]) ? 'y' : 'x';
      const lo = points[i - 1][axis],
        hi = points[i + 2][axis],
        old = points[i][axis];
      if ((old - lo) * (hi - old) <= 0) continue;
      const mid = (lo + hi) / 2;
      const score = (p) =>
        [i - 1, i, i + 1].reduce((sum, j) => sum + segmentCost(p[j], p[j + 1], peers), 0) +
        Math.abs(p[i][axis] - mid);
      let best = score(points);
      for (const trial of [mid, (lo + mid) / 2, (mid + hi) / 2]) {
        if (Math.min(Math.abs(trial - lo), Math.abs(trial - hi)) < 16) continue;
        const candidate = points.map((p) => ({ ...p }));
        candidate[i][axis] = candidate[i + 1][axis] = trial;
        const cost = score(candidate);
        if (cost + 1 >= best || !clear(candidate, route, nodes)) continue;
        if (nodes.some((n) => hits(candidate[i], candidate[i + 1], n, 10))) continue;
        const updated = relocate(
          { ...route, label: pointAtFraction(candidate, 0.5) },
          candidate,
          nodes,
          peers
        );
        if (updated) {
          route = updated;
          best = cost;
        }
      }
    }
    return route;
  }
  // Re-route one conflicting edge against the current paths of every other edge, including later ones.
  // Side candidates use the nearest free midpoint port; obstacle borders supply additional routing lanes.
  function negotiate(routes, nodes, edges, markerInset) {
    const boxes = new Map(nodes.map((n) => [n.id, n]));
    const channels = {};
    for (const [k, size] of [
      ['x', 'width'],
      ['y', 'height']
    ])
      channels[k] = [...new Set(nodes.flatMap((n) => [n[k] - 18, n[k] + n[size] + 18]))].sort(
        (a, b) => a - b
      );
    function improve(index) {
      const route = routes[index],
        edge = edges.get(route.edgeId);
      if (route.blocked || edge.routing) return false;
      const from = boxes.get(edge.from),
        to = boxes.get(edge.to);
      const peers = routes.filter((p, j) => j !== index && !p.blocked);
      const tracks = peers.flatMap((p) =>
        p.points.slice(1).map((b, j) => {
          const a = p.points[j],
            h = horizontal(a, b),
            k = h ? 'x' : 'y';
          return { h, line: h ? a.y : a.x, lo: Math.min(a[k], b[k]), hi: Math.max(a[k], b[k]) };
        })
      );
      const used = peers.flatMap((p) => [p.points[0], p.points.at(-1)]);
      const portCost = (p, box, side) => {
        const k = ['left', 'right'].includes(side) ? 'y' : 'x',
          size = k === 'x' ? 'width' : 'height';
        return Math.abs(p[k] - box[k] - box[size] / 2);
      };
      function ports(box, constraint, oldSide, current) {
        const result = [];
        for (const side of Object.keys(directions)) {
          if (constraint && constraint.side !== side) continue;
          const k = ['left', 'right'].includes(side) ? 'y' : 'x',
            span = k === 'x' ? box.width : box.height;
          const offsets = constraint ? [constraint.offset] : [0.5];
          if (!constraint) {
            if (side === oldSide) offsets.push((current[k] - box[k]) / span);
            if (used.some((q) => distance(anchor(box, { side, offset: 0.5 }), q) < 9))
              offsets.push(0.5 - 14 / span, 0.5 + 14 / span, 0.5 - 28 / span, 0.5 + 28 / span);
          }
          for (const offset of new Set(offsets)) {
            if (!constraint && (offset < 0.05 || offset > 0.95)) continue;
            const p = anchor(box, { side, offset });
            if (used.some((q) => distance(p, q) < 8)) continue;
            result.push({ side, p });
          }
        }
        return result;
      }
      const score = (points, src, dst, cutoff = Infinity) => {
        let cost =
          (points.length - 2) * 75 +
          0.85 * (portCost(points[0], from, src) + portCost(points.at(-1), to, dst));
        let room = -Infinity;
        for (const p of [points[0], points.at(-1)]) if (used.some((q) => distance(p, q) < 8)) cost += 110000;
        for (let i = 1; i < points.length; i++) {
          const a = points[i - 1],
            b = points[i],
            h = horizontal(a, b),
            k = h ? 'x' : 'y',
            line = h ? a.y : a.x;
          const lo = Math.min(a[k], b[k]),
            hi = Math.max(a[k], b[k]),
            len = hi - lo;
          cost += len * 0.32;
          room = Math.max(
            room,
            len -
              (h ? route.labelBox.width : route.labelBox.height) -
              (i === points.length - 1 ? markerInset(edge) : 0)
          );
          for (const t of tracks) {
            if (h === t.h) {
              if (Math.abs(t.line - line) < 1 && Math.min(hi, t.hi) - Math.max(lo, t.lo) > 1) cost += 110000;
            } else if (
              t.line >= lo - epsilon &&
              t.line <= hi + epsilon &&
              line >= t.lo - epsilon &&
              line <= t.hi + epsilon
            ) {
              cost += 100000;
            }
          }
          if (cost >= cutoff) return Infinity;
          for (const p of peers) if (hits(a, b, p.labelBox, 1)) cost += 19;
        }
        return cost + Math.max(0, 30 - room) * 8;
      };
      const src = route.sourceSide,
        dst = route.targetSide;
      let best = score(route.points, src, dst),
        winner;
      if (best < 100000 && route.points.length === 2) return false;
      const starts = ports(from, edge.sourcePort, src, route.points[0]),
        ends = ports(to, edge.targetPort, dst, route.points.at(-1));
      const lanes = { ...channels };
      if (routes.length > 42)
        for (const k of ['x', 'y']) {
          const a = route.points[0][k],
            b = route.points.at(-1)[k],
            middle = (a + b) / 2;
          const near = (v) => Math.min(Math.abs(v - a), Math.abs(v - b), Math.abs(v - middle));
          const sorted = channels[k].slice().sort((u, v) => near(u) - near(v));
          lanes[k] = [...new Set([channels[k][0], channels[k].at(-1), ...sorted.slice(0, 16)])];
        }
      for (const start of starts)
        for (const finish of ends) {
          const a = start.p,
            b = finish.p,
            h = directions[start.side][0] !== 0,
            lastH = directions[finish.side][0] !== 0;
          const candidate = { sourceSide: start.side, targetSide: finish.side };
          const tryPath = (points) => {
            if (!clear(points, candidate, nodes)) return;
            const cost = score(points, start.side, finish.side, best);
            if (cost < best - 0.05) {
              best = cost;
              winner = { ...candidate, points };
            }
          };
          if (h === lastH) {
            const k = h ? 'x' : 'y',
              t = h ? 'y' : 'x';
            if (equal(a[t], b[t])) tryPath([a, b]);
            for (const value of [(a[k] + b[k]) / 2, ...lanes[k]]) {
              if (
                (value - a[k]) * directions[start.side][h ? 0 : 1] <= 1 ||
                (value - b[k]) * directions[finish.side][h ? 0 : 1] <= 1
              )
                continue;
              tryPath([a, { ...a, [k]: value }, { ...b, [k]: value }, b]);
            }
          } else {
            const turn = (p, q) => (h ? { x: q.x, y: p.y } : { x: p.x, y: q.y });
            tryPath([a, turn(a, b), b]);
            // A three-elbow route can leave and enter on different axes while bypassing two occupied corridors.
            const out = (p, side, d) => ({
              x: p.x + directions[side][0] * d,
              y: p.y + directions[side][1] * d
            });
            const roomA = h ? lanes.x : lanes.y,
              roomB = h ? lanes.y : lanes.x;
            const steps = (v, side, k, lanes) => [
              16,
              (k === 0 ? route.labelBox.width : route.labelBox.height) + 32 + markerInset(edge),
              ...lanes
                .map((t) => (t - v) * directions[side][k])
                .filter((t) => t > 12)
                .sort((u, v) => u - v)
                .slice(0, 3)
            ];
            const xa = steps(h ? a.x : a.y, start.side, h ? 0 : 1, roomA);
            const yb = steps(h ? b.y : b.x, finish.side, h ? 1 : 0, roomB);
            for (const x of xa)
              for (const y of yb) {
                const u = out(a, start.side, x),
                  v = out(b, finish.side, y);
                tryPath([a, u, turn(v, u), v, b]);
              }
          }
        }
      if (!winner) return false;
      const next = relocate(
        { ...route, ...winner, label: pointAtFraction(winner.points, 0.5), endInset: markerInset(edge) },
        winner.points,
        nodes,
        peers
      );
      if (!next) return false;
      routes[index] = next;
      return true;
    }
    const indices = routes.map((_, i) => i);
    for (let pass = 0; pass < 2; pass++) {
      let changed = false;
      for (const i of pass ? indices.slice().reverse() : indices) changed = improve(i) || changed;
      if (!changed) break;
    }
    return routes;
  }
  function mergeCollinear(points) {
    const clean = [];
    for (const p of points) {
      const a = clean.at(-2),
        b = clean.at(-1);
      if (a && b) {
        for (const k of ['x', 'y']) {
          const cross = k === 'x' ? 'y' : 'x';
          if (
            Math.abs(a[cross] - b[cross]) < 1e-7 &&
            Math.abs(b[cross] - p[cross]) < 1e-7 &&
            (b[k] - a[k]) * (p[k] - b[k]) > 0
          ) {
            clean.pop();
            break;
          }
        }
      }
      clean.push(p);
    }
    return clean.length === points.length ? points : clean;
  }
  function alternatives(route, nodes, peers) {
    const candidates = new Map();
    const segments = route.points.slice(1).map((b, i) => ({ i, length: distance(route.points[i], b) }));
    for (const { i, length } of segments.sort((a, b) => b.length - a.length).slice(0, 3)) {
      if (length < 24) continue;
      const a = route.points[i],
        axis = horizontal(a, route.points[i + 1]) ? 'y' : 'x';
      for (const shift of [-44, 44, -80, 80]) {
        const points = edit(route.points, 'segment', i, { ...a, [axis]: a[axis] + shift });
        const key = path(points);
        if (key === route.path || candidates.has(key) || !clear(points, route, nodes)) continue;
        const candidate = relocate(route, points, nodes, peers);
        if (!candidate) continue;
        const score = points
          .slice(1)
          .reduce(
            (sum, p, j) => sum + distance(points[j], p) + segmentCost(points[j], p, peers),
            (points.length - 2) * 24
          );
        candidates.set(key, { candidate, score });
      }
    }
    return [...candidates.values()]
      .sort((a, b) => a.score - b.score)
      .slice(0, 4)
      .map((c) => c.candidate);
  }
  const api = {
    components,
    clearOffset,
    reservedPaths,
    overlaps,
    anchor,
    portOn,
    targetPort,
    path,
    clear,
    straighten,
    edit,
    editAligned,
    facingAxis,
    minSize,
    resizeNode,
    snapBox: interaction.canvasSnapBox,
    snapGuidePath: interaction.canvasSnapGuidePath,
    save,
    restore,
    relocate,
    labelClearance,
    axisConnection,
    segmentCost,
    parallelPortGap,
    centerTracks,
    mergeCollinear,
    negotiate,
    alternatives,
    blend,
    horizontal,
    pointAtFraction,
    projectLabel
  };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.MechanismStudio.routing = api;
})(globalThis);
