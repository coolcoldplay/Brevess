(function (root) {
  'use strict';
  const S = typeof module === 'object' && module.exports ? require('./model.js') : root.MechanismStudio;
  const figureWorkspace = () => S.figureWorkspace || require('./figure-workspace.js');
  const routing = typeof module === 'object' && module.exports ? require('./routing.js') : S.routing;
  const drawing =
    typeof module === 'object' && module.exports
      ? require('../../core/mechanism-drawing-layout.js')
      : root.SciLLM;
  const esc = (v) =>
    String(v ?? '').replace(
      /[&<>"']/g,
      (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]
    );
  const clamp = (v, min, max) => Math.min(max, Math.max(min, v));
  const overlap = (a, b, p = 0) =>
    a.x < b.x + b.width + p &&
    a.x + a.width + p > b.x &&
    a.y < b.y + b.height + p &&
    a.y + a.height + p > b.y;
  function hits(a, b, box, p = 0) {
    if (!box.width || !box.height) return false;
    const x = box.x - p,
      y = box.y - p,
      r = box.x + box.width + p,
      t = box.y + box.height + p;
    return a.x === b.x
      ? a.x > x && a.x < r && Math.min(a.y, b.y) < t && Math.max(a.y, b.y) > y
      : a.y > y && a.y < t && Math.min(a.x, b.x) < r && Math.max(a.x, b.x) > x;
  }
  const crossesBox = (points, box, p = 0) =>
    points.slice(1).some((point, i) => hits(points[i], point, box, p));
  function edgeName(state, edge, includeName = true) {
    if (!edge) return '';
    const name = (id) => state.nodes.find((n) => n.id === id)?.label || '';
    const symbol = { arrow: '→', open: '→', bar: '⊣', dot: '—●', diamond: '—◆', none: '—' }[
      S.markerType(edge)
    ];
    const custom = String(edge.name ?? '')
      .trim()
      .replace(/\s+/g, ' ');
    return (
      name(edge.from) +
      ' ' +
      (custom && includeName && !edge.hideName ? custom + ' ' : '') +
      symbol +
      ' ' +
      name(edge.to)
    );
  }
  function separateSharedPorts(edges, routes, positions, originals) {
    const groups = new Map();
    for (const [i, route] of routes.entries()) {
      if (route.blocked) continue;
      const edge = edges[i];
      for (const [key, id, side, p] of [
        ['sourcePort', edge.from, route.sourceSide, route.points[0]],
        ['targetPort', edge.to, route.targetSide, route.points.at(-1)]
      ]) {
        const n = positions[id],
          vertical = side === 'left' || side === 'right';
        const length = vertical ? n.height : n.width,
          offset = vertical ? (p.y - n.y) / length : (p.x - n.x) / length;
        const group = id + '|' + side;
        if (!groups.has(group)) groups.set(group, []);
        const opposite = positions[key === 'sourcePort' ? edge.to : edge.from];
        const order = vertical ? opposite.y + opposite.height / 2 : opposite.x + opposite.width / 2;
        groups
          .get(group)
          .push({ edge, key, side, offset, length, order, straight: route.points.length === 2 });
      }
    }
    let updated = false;
    for (const ports of groups.values()) {
      if (ports.length < 2) continue;
      const fixed = (p) => p.edge.waypoints || originals.get(p.edge.id)[p.key];
      const occupied = ports.filter(fixed).map((p) => p.offset);
      const freePorts = ports
        .filter((p) => !fixed(p))
        .sort((a, b) => a.order - b.order || a.offset - b.offset || a.edge.id.localeCompare(b.edge.id));
      const neighbours = new Set(ports.map((p) => (p.key === 'sourcePort' ? p.edge.to : p.edge.from)));
      const parallel = neighbours.size === 1 && freePorts.length === ports.length;
      const verticalTracks = ['top', 'bottom'].includes(ports[0].side);
      // Parallel feedback tracks use one physical spacing at both ends, even when the two boxes differ in size.
      const other = parallel ? positions[[...neighbours][0]] : null;
      const span = other
        ? Math.min(ports[0].length, verticalTracks ? other.width : other.height)
        : ports[0].length;
      const gap =
        (parallel
          ? routing.parallelPortGap(
              span,
              ports.length,
              Math.max(...ports.map((p) => p.edge[verticalTracks ? 'labelWidth' : 'labelHeight'])),
              verticalTracks
            )
          : Math.min(15, (0.78 * span) / (ports.length - 1))) / ports[0].length;
      const movable = [];
      const distance = (v) => (occupied.length ? Math.min(...occupied.map((o) => Math.abs(o - v))) : 1);
      // Keep an aligned trunk straight. Offset the branching wires on the same side.
      for (const p of freePorts) {
        if (!parallel && p.straight && distance(p.offset) >= gap - 0.001) occupied.push(p.offset);
        else movable.push(p);
      }
      for (const [i, p] of movable.entries()) {
        const box = positions[p.key === 'sourcePort' ? p.edge.from : p.edge.to],
          vertical = ['left', 'right'].includes(p.side);
        const middle = vertical ? box.y + box.height / 2 : box.x + box.width / 2;
        const desired =
          !parallel && occupied.length && movable.length === 1
            ? 0.5 + Math.sign(p.order - middle) * gap
            : 0.5 + (i - (movable.length - 1) / 2) * gap;
        const slots = [desired, 0.5, ...Array.from({ length: 65 }, (_, j) => 0.06 + (j * 0.88) / 64)].filter(
          (v) => v >= 0.05 && v <= 0.95
        );
        slots.sort((a, b) => Math.abs(a - desired) - Math.abs(b - desired));
        const offset =
          slots.find((v) => distance(v) >= gap - 0.001) ?? slots.sort((a, b) => distance(b) - distance(a))[0];
        if (Math.abs(offset - p.offset) > 0.00001) {
          p.edge[p.key] = { side: p.side, offset };
          updated = true;
        }
        occupied.push(offset);
      }
    }
    return updated;
  }
  function drawnLabel(state, edge) {
    if (state.workspace !== 'figure') {
      return S.boardEvidence?.layout(state, edge, wrapLines, textWidth) || edgeLabelLayout(edge, S.counts(state, edge.id));
    }
    const figure = figureWorkspace();
    return figure.labelLayout(state, edge, wrapLines, textWidth);
  }
  function materialLabelMarkup(layout, center, interactive) {
    const grades = figureWorkspace().grades;
    const rows = layout.rows
      .map((row, index) => {
        const start = -row.width / 2;
        let x = start;
        const y = (index - (layout.rows.length - 1) / 2) * 19;
        return row.parts
          .map((part) => {
            const left = part.offset === undefined ? x : start + part.offset;
            x += part.width + 4;
            if (part.remaining) {
              const names = layout.materials
                .slice(layout.visible)
                .map((m) => m.src.locator + ' · ' + grades[m.grade].label)
                .join('，');
              const more = interactive
                ? `data-cmd="arrange-evidence" data-more-edge="${esc(layout.materials[0].ref.edgeId)}" role="button" tabindex="0" aria-label="另 ${part.remaining} 项，查看全部 ${layout.materials.length} 项材料并调整陈列"`
                : '';
              return `<g class="more-evidence" ${more}><title>${esc(interactive ? '查看全部材料并调整陈列' : names)}</title><rect x="${left}" y="${y - 8}" width="${part.width}" height="16" rx="3" style="fill:var(--bv-raised,#f3f4f5);stroke:var(--bv-line,#cdd1d5);stroke-width:.8"/><text x="${left + part.width / 2}" y="${y + 4}" text-anchor="middle" style="font-size:11px;fill:var(--wb-muted,#525a63)">${esc(part.text)}</text></g>`;
            }
            if (!part.ref) return `<text x="${left}" y="${y + 4}">${esc(part.text)}</text>`;
            const grade = grades[part.grade];
            const attrs = interactive
              ? `data-chip-source="${esc(part.src.id)}" data-source="${esc(part.src.id)}" data-ref-id="${esc(part.ref.id)}" data-cmd="matrix-ref" tabindex="0" role="button" aria-label="${esc(part.src.locator + ' · ' + grade.label)}"`
              : '';
            return `<g class="edge-material-chip" data-grade="${part.grade}" ${attrs}><rect x="${left}" y="${y - 8}" width="${part.width}" height="16" rx="3" style="fill:var(--grade-${part.grade}-fill,${grade.fill});stroke:var(--grade-${part.grade}-stroke,${grade.stroke});stroke-width:0.8"/><text x="${left + part.width / 2}" y="${y + 4}" text-anchor="middle" style="font-size:11px;font-weight:650;fill:var(--grade-${part.grade}-ink,${grade.ink})">${esc(part.text)}</text></g>`;
          })
          .join('');
      })
      .join('');
    return `<g class="figure-label-contents" transform="translate(${center.x} ${center.y})">${rows}</g>`;
  }
  function countLabelMarkup(edge, counts, l) {
    const rows = edgeLabelLayout(edge).lines,
      firstY = l.y + 4 - (rows.length - 1) * 8;
    const hasName = !!S.edgeLabel(edge);
    const marks = badgeParts(counts, hasName)
      .map(([s, t], i) => `<tspan class="edge-badge ${s}">${!i && !hasName ? t.trimStart() : t}</tspan>`)
      .join('');
    const contents =
      rows.length === 1
        ? esc(rows[0]) + marks
        : rows
            .map(
              (row, i) =>
                `<tspan data-label-line="" x="${l.x}" dy="${i ? 16 : 0}">${esc(row)}${i === rows.length - 1 ? marks : ''}</tspan>`
            )
            .join('');
    return `<text x="${l.x}" y="${firstY}" text-anchor="middle">${contents}</text>`;
  }
  function routingLabelSize(edge, saved, state) {
    if (state && (state.workspace === 'figure' || S.boardEvidence || edge.hideName === true)) return drawnLabel(state, edge);
    const { width, height } = edgeLabelLayout(edge);
    const stored = saved?.[edge.id];
    if (stored?.name === S.edgeLabel(edge) && Number.isFinite(stored.width) && stored.width > 0)
      return { width: Math.min(width, stored.width), height };
    return { width: !edge.name || S.edgeLabel(edge) === S.actions[edge.polarity] ? 84 : width, height };
  }
  function routeGeometry(state, previous = [], movedId = '', preview = false, grouped = false) {
    if (!grouped && state.edges.length > 1 && state.nodes.length > 2) {
      const parts = routing.components(state.nodes, state.edges);
      if (parts.length > 1) {
        // Distant subgraphs must retain their own ports, lanes and routing
        // budget. If the solved envelopes touch, route against all obstacles.
        const separate = boxes => boxes.every((b,i) => !boxes.some((o,j) => i > j && overlap(b,o,16)));
        if (separate(parts.map(part => extent(part, [])))) {
          const routes = parts.map(({nodes,edges}) => {
            if (!edges.length) return [];
            const ids = new Set(edges.map(e=>e.id));
            const routeOrder = state.routeOrder?.filter(id=>ids.has(id));
            return routeGeometry({...state,nodes,edges,routeOrder}, previous, movedId, preview, true);
          });
          if (separate(parts.map((part,i) => extent(part,routes[i])))) {
            const byId = new Map(routes.flat().map(r => [r.edgeId,r]));
            return state.edges.map(e => byId.get(e.id));
          }
        }
      }
    }
    const positions = Object.fromEntries(state.nodes.map((n) => [n.id, n]));
    const originals = new Map(state.edges.map((e) => [e.id, e]));
    const pairs = new Map();
    for (const edge of state.edges) {
      const key = [edge.from, edge.to].sort().join('|');
      if (!pairs.has(key)) pairs.set(key, []);
      pairs.get(key).push(edge.id);
    }
    const edges = state.edges.map((edge) => {
      const layout = routingLabelSize(edge, state.labelWidths, state);
      const item = {
        ...edge,
        label: S.edgeLabel(edge),
        keepEdgePath: true,
        omitLabel: layout.width === 0 && layout.height === 0,
        labelWidth: layout.width,
        labelHeight: layout.height
      };
      const manual = routing.restore(edge.routing, positions[edge.from], positions[edge.to], state.nodes);
      if (manual) {
        item.sourcePort = edge.routing.sourcePort;
        item.targetPort = edge.routing.targetPort;
        item.waypoints =
          manual.length === 2 ? [routing.blend(manual[0], manual[1], 0.5)] : manual.slice(1, -1);
        return item;
      }
      const siblings = pairs.get([edge.from, edge.to].sort().join('|'));
      if (siblings.length < 2) return item;
      if (edge.from === edge.to) {
        const i=siblings.indexOf(edge.id), sides=['right','top','left','bottom'];
        const offset=(Math.floor(i/4)+1)/(Math.ceil(siblings.length/4)+1);
        item.sourcePort ??= {side:sides[i%4],offset};
        item.targetPort ??= {side:sides[(i+1)%4],offset};
        return item;
      }
      const from = positions[edge.from],
        to = positions[edge.to];
      const dx = to.x + to.width / 2 - from.x - from.width / 2,
        dy = to.y + to.height / 2 - from.y - from.height / 2;
      const horizontal = Math.abs(dx) > Math.abs(dy);
      const sides = horizontal
        ? dx > 0
          ? ['right', 'left']
          : ['left', 'right']
        : dy > 0
          ? ['bottom', 'top']
          : ['top', 'bottom'];
      const offset = (siblings.indexOf(edge.id) + 1) / (siblings.length + 1);
      item.sourcePort ??= { side: sides[0], offset };
      item.targetPort ??= { side: sides[1], offset };
      return item;
    });
    // Route fixed paths first so automatic lines can account for their tracks.
    const priority = (e) =>
      e.waypoints ? 2 : Number(!!(originals.get(e.id).sourcePort || originals.get(e.id).targetPort));
    const order = new Map((state.routeOrder || []).map((id, i) => [id, i]));
    edges.sort(
      (a, b) =>
        priority(b) - priority(a) || (order.get(a.id) ?? edges.length) - (order.get(b.id) ?? edges.length)
    );
    let routes = drawing.routeMechanismDrawingEdges({ nodes: state.nodes, edges, positions });
    if (separateSharedPorts(edges, routes, positions, originals))
      routes = drawing.routeMechanismDrawingEdges({ nodes: state.nodes, edges, positions });
    // A moved obstacle can close a designated return lane. Retry with all ports.
    const blocked = new Set(routes.filter((r) => r.blocked).map((r) => r.edgeId));
    if (blocked.size) {
      const flexible = edges.map((e) =>
        blocked.has(e.id)
          ? {
              ...e,
              waypoints: null,
              sourcePort: originals.get(e.id).sourcePort,
              targetPort: originals.get(e.id).targetPort
            }
          : e
      );
      routes = drawing.routeMechanismDrawingEdges({ nodes: state.nodes, edges: flexible, positions });
    }
    for (let i = 0; i < routes.length; i++) {
      const route = routes[i];
      if (route.blocked) continue;
      const peers = routes.filter((p) => p !== route && !p.blocked);
      const edge = edges[i];
      const arranged = route.manual ? route : routing.centerTracks(route, state.nodes, peers);
      const points =
        route.manual && edge.routing?.preserveOffsets
          ? arranged.points
          : routing.straighten(arranged, state.nodes, peers, {
              sourceBox: !edge.sourcePort && !edge.routing && positions[edge.from],
              targetBox: !edge.targetPort && !edge.routing && positions[edge.to]
            });
      routes[i] =
        route.manual || points !== arranged.points
          ? routing.relocate(arranged, points, state.nodes, peers) || arranged
          : arranged;
      if (edge.routing && !route.manual) routes[i].temporarilyAuto = true;
    }
    // Try an uninterrupted centre track before keeping an elbow chosen for a slightly offset pair.
    for (const [i, route] of routes.entries()) {
      const edge = edges[i];
      if (route.blocked || route.points.length === 2 || edge.routing || edge.sourcePort || edge.targetPort)
        continue;
      const axial = routing.axisConnection(positions[edge.from], positions[edge.to], state.nodes, 8);
      if (!axial) continue;
      const peers = routes.filter((p) => p !== route && !p.blocked);
      if (
        peers.some((p) =>
          [p.points[0], p.points.at(-1)].some((port) =>
            axial.points.some((at) => Math.hypot(at.x - port.x, at.y - port.y) < 8)
          )
        )
      )
        continue;
      const oldCost = route.points
        .slice(1)
        .reduce((s, p, j) => s + routing.segmentCost(route.points[j], p, peers), 0);
      if (routing.segmentCost(...axial.points, peers) > oldCost) continue;
      routes[i] = routing.relocate({ ...route, ...axial }, axial.points, state.nodes, peers) || route;
    }
    if (state.refineRoutes && routes.length <= 112 && !(preview && routes.length > 16))
      routing.negotiate(routes, state.nodes, originals, S.markerInset);
    if (movedId && previous.length) {
      const moved = movedId instanceof Set ? movedId : new Set([movedId]);
      for (let i = 0; i < routes.length; i++) {
        const edge = edges[i],
          old = previous.find((r) => r.edgeId === edge.id);
        if (
          !old ||
          old.blocked ||
          Number.isFinite(old.labelFraction) ||
          edge.routing ||
          moved.has(edge.from) ||
          moved.has(edge.to)
        )
          continue;
        const obstacles = state.nodes.filter((n) => n.id !== edge.from && n.id !== edge.to);
        if (
          obstacles.some((n) => crossesBox(old.points, n, 4)) ||
          state.nodes.some((n) => routing.overlaps(old.labelBox, n, 3))
        )
          continue;
        const collides = routes.some(
          (other, j) =>
            i !== j &&
            !other.blocked &&
            (routing.overlaps(old.labelBox, other.labelBox, 3) ||
              crossesBox(other.points, old.labelBox, 2) ||
              crossesBox(old.points, other.labelBox, 2))
        );
        if (!collides) routes[i] = old;
      }
    }
    // Translating a feedback pair onto a fractional drop may leave its endpoints a few ULPs
    // apart. Coalesce numerically collinear stubs before drawing, hit testing and measuring bends.
    for (const [i, r] of routes.entries()) {
      const points = routing.mergeCollinear(r.points);
      if (points !== r.points) routes[i] = { ...r, points, path: routing.path(points) };
    }
    return routes;
  }
  function positionLabels(state, geometry) {
    const pinned = new Map(
      state.edges.filter((e) => Number.isFinite(e.labelFraction)).map((e) => [e.id, e.labelFraction])
    );
    const tipInsets = new Map(state.edges.map((e) => [e.id, S.markerInset(e)]));
    const routes = geometry.map((geometryRoute) => {
      if (geometryRoute.blocked) return geometryRoute;
      const r = { ...geometryRoute, endInset: tipInsets.get(geometryRoute.edgeId) };
      if (!pinned.has(r.edgeId)) return r;
      const labelFraction = pinned.get(r.edgeId),
        at = routing.pointAtFraction(r.points, labelFraction);
      const { width, height } = r.labelBox;
      return {
        ...r,
        labelFraction,
        label: { ...at, width, height },
        labelBox: { x: at.x - width / 2, y: at.y - height / 2, width, height },
        labelAnchor: at,
        labelDetached: false,
        labelLeader: null
      };
    });
    // Automatic badges yield to explicit label positions without changing any connector.
    for (let i = 0; i < routes.length; i++) {
      const r = routes[i];
      if (r.blocked || !r.labelBox.width || pinned.has(r.edgeId)) continue;
      const peers = routes.filter((other) => other !== r && !other.blocked);
      if (
        r.labelDetached ||
        routing.labelClearance(r.points, r.label, r.endInset) < 15 ||
        state.nodes.some((n) => routing.overlaps(r.labelBox, n, 2)) ||
        peers.some((p) => crossesBox(p.points, r.labelBox, 2) || routing.overlaps(r.labelBox, p.labelBox, 2))
      )
        routes[i] =
          routing.relocate(
            r.labelDetached && r.labelAnchor ? { ...r, label: { ...r.label, ...r.labelAnchor } } : r,
            r.points,
            state.nodes,
            peers
          ) || r;
    }
    // A detached badge may be stranded by an easy neighbour which was placed first. Restart from
    // the most constrained unpinned badges; future labels reserve no space until their turn.
    if (state.refineRoutes && routes.length <= 112 && routes.some((r) => !r.blocked && r.labelDetached)) {
      const placed = routes.slice();
      const empty = { x: Infinity, y: Infinity, width: 1, height: 1 };
      const occupied = new Set(routes.filter((r) => pinned.has(r.edgeId)));
      const slack = (r) =>
        Math.max(
          ...r.points.slice(1).map((b, j) => {
            const a = r.points[j],
              h = routing.horizontal(a, b);
            return (
              Math.hypot(a.x - b.x, a.y - b.y) -
              (h ? r.label.width : r.label.height) -
              (j === r.points.length - 2 ? r.endInset : 0)
            );
          })
        );
      const order = routes
        .map((_, i) => i)
        .filter((i) => !routes[i].blocked && routes[i].labelBox.width && !pinned.has(routes[i].edgeId))
        .sort((a, b) => slack(routes[a]) - slack(routes[b]));
      for (const i of order) {
        const r = placed[i],
          peers = placed
            .filter((p) => p !== r && !p.blocked)
            .map((p) => (occupied.has(p) ? p : { ...p, labelBox: empty }));
        const next = routing.relocate(
          { ...r, label: r.labelAnchor || r.label },
          r.points,
          state.nodes,
          peers
        );
        if (next) placed[i] = next;
        occupied.add(placed[i]);
      }
      const labelCost = (options) => {
        let cost = 0;
        for (const r of options) {
          if (r.blocked || !r.labelBox.width) continue;
          if (
            state.nodes.some((n) => routing.overlaps(r.labelBox, n)) ||
            options.some(
              (p) =>
                p !== r &&
                !p.blocked &&
                (routing.overlaps(r.labelBox, p.labelBox) || crossesBox(p.points, r.labelBox))
            )
          )
            cost += 1000000;
          cost += r.labelDetached
            ? 10000
            : Math.max(0, 15 - routing.labelClearance(r.points, r.label, r.endInset));
        }
        return cost;
      };
      if (labelCost(placed) < labelCost(routes)) routes.splice(0, routes.length, ...placed);
    }
    const byId = new Map(routes.map((r) => [r.edgeId, r]));
    // The router reserves room for judgement counts. Only the painted and interactive
    // box changes when citations are added, so its centre and the wire stay put.
    const painted = state.edges.map((e) => {
      const route = byId.get(e.id);
      if (route.blocked) return route;
      const { width, height } = drawnLabel(state, e),
        { x, y } = route.label;
      return {
        ...route,
        label: { x, y, width, height },
        labelBox: { x: x - width / 2, y: y - height / 2, width, height }
      };
    });
    if (state.labelWidths || S.boardEvidence)
      for (const [i, r] of painted.entries()) {
        if (r.blocked || !r.labelBox.width || pinned.has(r.edgeId)) continue;
        const peers = painted.filter((p, j) => j !== i && !p.blocked);
        const collision = (b) =>
          state.nodes.some((n) => routing.overlaps(n, b)) ||
          peers.some((p) => routing.overlaps(p.labelBox, b) || crossesBox(p.points, b));
        if (!collision(r.labelBox)) continue;
        const next = routing.relocate(r, r.points, state.nodes, peers);
        if (next && !collision(next.labelBox)) painted[i] = next;
      }
    return painted;
  }
  function routeEdges(state, previous = [], movedId = '') {
    return positionLabels(state, routeGeometry(state, previous, movedId));
  }
  function moveEndpoint(state, route, end, hit, free = false) {
    if (!hit || !['source', 'target'].includes(end)) return null;
    const old = state.edges.find((e) => e.id === route.edgeId);
    const node = (id) => state.nodes.find((n) => n.id === id);
    const from = node(old.from),
      to = node(old.to),
      destination = node(hit.id);
    if (!destination) return null;
    const start = routing.portOn(from, route.points[0], route.sourceSide);
    const finish = routing.portOn(to, route.points.at(-1), route.targetSide);
    const source = end === 'source',
      previous = source ? start : finish;
    if (
      hit.id === (source ? old.from : old.to) &&
      hit.port.side === previous.side &&
      Math.abs(hit.port.offset - previous.offset) < 0.00001
    )
      return { edge: old, route, unchanged: true };
    const edge = {
      ...old,
      from: source ? hit.id : old.from,
      to: source ? old.to : hit.id,
      sourcePort: source ? hit.port : start,
      targetPort: source ? finish : hit.port
    };
    const a = source ? destination : from,
      b = source ? to : destination;
    if (
      edge.from === edge.to &&
      edge.sourcePort.side === edge.targetPort.side &&
      Math.abs(edge.sourcePort.offset - edge.targetPort.offset) < 0.02
    )
      return null;
    if (edge.routing) {
      const points = routing.restore(
        { ...edge.routing, sourcePort: edge.sourcePort, targetPort: edge.targetPort },
        a,
        b,
        state.nodes
      );
      if (points)
        edge.routing = routing.save(
          points,
          { sourceSide: edge.sourcePort.side, targetSide: edge.targetPort.side },
          a,
          b,
          free || old.routing.preserveOffsets
        );
      else delete edge.routing;
    }
    const next = routeEdges({ ...state, edges: state.edges.map((e) => (e.id === edge.id ? edge : e)) }).find(
      (r) => r.edgeId === edge.id
    );
    if (!next || next.blocked || !routing.clear(next.points, next, state.nodes)) return null;
    return { edge, route: next };
  }
  function extent(state, routes) {
    const boxes = state.nodes.slice();
    for (const r of routes)
      if (!r.blocked) boxes.push(r.labelBox, ...r.points.map((p) => ({ ...p, width: 0, height: 0 })));
    if (!boxes.length) return { x: 0, y: 0, width: 600, height: 360 };
    const x = Math.min(...boxes.map((b) => b.x)),
      y = Math.min(...boxes.map((b) => b.y));
    return {
      x,
      y,
      width: Math.max(...boxes.map((b) => b.x + b.width)) - x,
      height: Math.max(...boxes.map((b) => b.y + b.height)) - y
    };
  }
  function badgeParts(c, showZero = true) {
    const marks = { support: '+', oppose: '−', pending: '?' };
    const entries = Object.entries(c).filter(([, n]) => n > 0);
    return entries.length
      ? entries.map(([s, n]) => [s, ' ' + marks[s] + (n > 9 ? '9⁺' : n)])
      : showZero
        ? [['pending', ' · 0']]
        : [];
  }
  function markers() {
    const marker = (id, view, width, height, x, y, shape) =>
      `<marker id="${id}" viewBox="${view}" markerWidth="${width}" markerHeight="${height}" refX="${x}" refY="${y}" orient="auto" markerUnits="userSpaceOnUse" stroke-dasharray="none">${shape}</marker>`;
    return (
      '<defs>' +
      [
        marker(
          'arrow',
          '0 0 10 10',
          13,
          13,
          9,
          5,
          '<path d="M0.5 0.5 9.5 5 0.5 9.5Z" fill="context-stroke"/>'
        ),
        marker(
          'open',
          '0 0 10 10',
          14,
          14,
          8,
          5,
          '<path d="M1 1 8 5 1 9" fill="none" stroke="context-stroke" stroke-width="1.6"/>'
        ),
        marker(
          'bar',
          '0 0 10 14',
          13,
          18,
          7,
          7,
          '<path d="M7 1V13" fill="none" stroke="context-stroke" stroke-width="2.4"/>'
        ),
        marker('dot', '0 0 10 10', 13, 13, 9, 5, '<circle cx="5" cy="5" r="4" fill="context-stroke"/>'),
        marker('diamond', '0 0 12 10', 16, 14, 11, 5, '<path d="M1 5 6 1 11 5 6 9Z" fill="context-stroke"/>')
      ].join('') +
      '</defs>'
    );
  }
  function linePath(points, edge) {
    if (points.length < 2) return routing.path(points);
    if (S.markerType(edge) === 'none')
      return points.map((p, i) => (i ? 'L' : 'M') + p.x + ' ' + p.y).join(' ');
    const end = points.at(-1),
      prev = points.at(-2),
      dx = end.x - prev.x,
      dy = end.y - prev.y;
    const length = Math.hypot(dx, dy);
    if (!length) return routing.path(points);
    const inset = Math.min(4, length / 2);
    const last = { x: end.x - (inset * dx) / length, y: end.y - (inset * dy) / length };
    return [...points.slice(0, -1), last].map((p, i) => (i ? 'L' : 'M') + p.x + ' ' + p.y).join(' ');
  }
  const measures = new Map(),
    textWidths = new Map();
  function textWidth(text, size, weight) {
    const key = size + '/' + weight + '/' + text;
    if (textWidths.has(key)) return textWidths.get(key);
    const keyFont = size + '/' + weight;
    let measure = measures.get(keyFont);
    if (measure === undefined && typeof document !== 'undefined') {
      measure = document.createElement('canvas').getContext('2d');
      if (measure)
        measure.font = `${weight} ${size}px -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif`;
      measures.set(keyFont, measure);
    }
    const width = measure
      ? measure.measureText(text).width
      : Array.from(text).reduce((w, c) => w + (c.codePointAt(0) > 255 ? size : 0.6 * size), 0);
    if (textWidths.size >= 4096) textWidths.clear();
    textWidths.set(key, width);
    return width;
  }
  function wrapLines(label, maxWidth, measure) {
    const lines = [];
    for (const paragraph of String(label ?? '').split(/\r\n?|\n/)) {
      let line = '';
      // Keep Latin words together when they fit. Long identifiers and Chinese text can break anywhere.
      for (const token of paragraph.match(/\s+|[^\s]+/g) || []) {
        if (!token.trim()) {
          if (line) line += ' ';
          continue;
        }
        if (line && measure(line + token) > maxWidth && measure(token) <= maxWidth) {
          lines.push(line.trimEnd());
          line = '';
        }
        for (const char of token) {
          if (line && measure(line + char) > maxWidth) {
            lines.push(line.trimEnd());
            line = '';
          }
          line += char;
        }
      }
      lines.push(line.trimEnd());
    }
    return lines;
  }
  function nameLines(label, width) {
    return wrapLines(label, Math.max(1, width - 28), (t) => textWidth(t, 15, 650));
  }
  function edgeLabelLayout(edge, counts = { support: 10, oppose: 10, pending: 10 }) {
    const label = S.edgeLabel(edge);
    const measure = (t) => textWidth(t, 12, 400);
    const lines = wrapLines(label, 150, measure);
    const parts = badgeParts(counts, !!label);
    if (!label && !parts.length) return { lines: [], width: 0, height: 0 };
    const badges = parts.reduce(
      (sum, [, t], i) => sum + textWidth(!label && !i ? t.trimStart() : t, 11, 650),
      0
    );
    const width =
      Math.ceil(Math.max(...lines.map((line, i) => measure(line) + (i === lines.length - 1 ? badges : 0)))) +
      12;
    return { lines, width, height: 23 + (lines.length - 1) * 16 };
  }
  function fittedNodeSize(label) {
    const longest = Math.max(
      ...String(label || '')
        .split(/\r\n?|\n/)
        .map((t) => textWidth(t, 15, 650))
    );
    const width = clamp(Math.ceil(longest) + 28, routing.minSize.width, 220);
    return { width, height: nodeMinHeight(label, width) };
  }
  function fittedNodeBox(n, label = n.label) {
    const size = fittedNodeSize(label);
    if (Object.values(n.qualifiers||{}).some(Boolean)) size.height+=15;
    return { ...size, x: n.x + (n.width - size.width) / 2, y: n.y + (n.height - size.height) / 2 };
  }
  function nodeMinHeight(label, width) {
    return Math.max(routing.minSize.height, (nameLines(label, width).length - 1) * 19 + 34);
  }
  function nodeContent(n, interactive = true, badge) {
    const qualifier = Object.values(n.qualifiers||{}).filter(Boolean).join(' · ');
    const caption = [n.caption,qualifier].filter(Boolean).join(' · ');
    // Never split a trailing abbreviation or leave a single Chinese character
    // orphaned if the whole entity fits at a slightly smaller type size.
    const wide = badge && n.height >= 58 && n.width >= 116;
    const sizeLimit = wide ? Math.max(15, Math.min(19,Math.floor(
      (n.width-14)*18 / Math.max(1,textWidth(n.label,18,650))))) : 15;
    let lines = wide ? wrapLines(n.label,n.width-14, t=>textWidth(t,sizeLimit,650)) : nameLines(n.label,n.width);
    if (wide && lines.length===2 && !/\r|\n/.test(n.label) && lines[1].length<=3) {
      const pieces = Array.from(n.label);
      let score=Infinity;
      for(let i=1;i<pieces.length;i++){
        if (/[A-Za-z0-9]/.test(pieces[i-1]) && /[A-Za-z0-9]/.test(pieces[i])) continue;
        const pair=[pieces.slice(0,i).join(''),pieces.slice(i).join('')];
        const width=Math.max(...pair.map(s=>textWidth(s,sizeLimit,650)));
        if(width<=n.width-14 && width<score){lines=pair;score=width;}
      }
    }
    const subtitle = badge?.count && n.height >= lines.length * 14 + 16 ? badge.markup : '';
    const subSize = subtitle ? Math.min(n.height >= lines.length*19+28 ? 16 : 12,
      (n.width-6)*16/Math.max(1,textWidth(badge.detail,16,700))) : 0;
    const subOffset = Math.min(10,(n.height - subSize)/3);
    const subY = n.height - (n.height>=lines.length*19+28 ? 18 : subSize/2+3);
    const reserve=qualifier ? Math.min(15,Math.max(4,n.height-16*lines.length-(subtitle?subSize+4:0))) : 0;
    const padding=qualifier && lines.length===1 && n.height<44 ? 2 : 8;
    const spacing = Math.min(wide ? 21 : 19, Math.max(1,n.height-reserve-(subtitle ? (subSize+7) : padding)) / lines.length);
    const x = n.width / 2,
      y = (n.height+reserve) / 2 - ((lines.length - 1) * spacing) / 2 - (subtitle ? subOffset : 0);
    const fill = /^#[0-9a-f]{6}$/i.test(n.color) ? n.color : '';
    const luminance = [1,3,5].reduce((sum,offset,index)=>{
      const channel=parseInt(fill.slice(offset,offset+2),16)/255;
      return sum+[0.2126,0.7152,0.0722][index]*(channel<=0.04045?channel/12.92:((channel+0.055)/1.055)**2.4);
    },0);
    const font = (wide || spacing<19 ? `font-size:${sizeLimit*Math.min(1,spacing/19)}px;` : '') +
      (fill ? 'fill:'+(luminance>0.179?'#000':'#fff') : '');
    const size = font ? ` style="${font}"` : '';
    const text =
      lines.length === 1
        ? esc(lines[0])
        : lines.map((line, i) => `<tspan x="${x}" y="${y + i * spacing}">${esc(line)}</tspan>`).join('');
    const accessible = interactive
      ? caption
        ? `<desc>${esc(caption)}</desc>`
        : ''
      : `<title>${esc(caption ? n.label + ' · ' + caption : n.label)}</title>`;
    const pin =
      interactive && (n.layoutPinned || n.locked)
        ? `<g class="node-pin" aria-hidden="true" pointer-events="none" transform="translate(${n.width - 19} -5)"><rect width="16" height="15" rx="4"/><path d="M5 3h6m-1 0v3l2 3H4l2-3V3m2 6v3"/></g>`
        : '';
    const tag=qualifier ? (textWidth(qualifier,11,550)<n.width-8?qualifier:
      Array.from(qualifier).slice(0,Math.max(1,Math.floor((n.width-18)/12))).join('')+'…'):'';
    const qualifierLabel=tag?`<g transform="translate(0 ${reserve-5})" pointer-events="none"><title>${esc(qualifier)}</title><rect x="1" y="-10" width="${n.width-2}" height="15" rx="5" fill="#e0efed"/><text x="${x}" y="1" text-anchor="middle" style="font-size:11px;fill:#13584d">${esc(tag)}</text></g>`:'';
    return `${accessible}<rect class="object-box"${fill ? ` style="fill:${fill}"` : ''} width="${n.width}" height="${n.height}" rx="8"/><text x="${x}" y="${y}" text-anchor="middle" dominant-baseline="central" class="node-title"${size}>${text}</text>${subtitle ? `<text x="${x}" y="${subY}" xml:space="preserve" style="font-size:${subSize}px;font-weight:700" dominant-baseline="central" text-anchor="middle" class="node-ref"${fill ? ' data-shade="'+(luminance>0.179?'light':'dark')+'"' : ''}>${subtitle}</text>` : ''}${qualifierLabel}${pin}`;
  }
  function canEditLabels(ui) {
    return ui.view === 'board' && ui.tool === 'select' && ['inspect', 'routing'].includes(ui.panel);
  }
  function hierarchyLayer(state, hierarchy) {
    if(!hierarchy)return '';
    const {children,hidden,links}=hierarchy;
    const boxes=[];
    for(const n of state.nodes){
      if(hidden.has(n.id)||!children.has(n.id))continue;
      const all=children.get(n.id), family=all.filter(x=>!hidden.has(x.id));
      const b=extent({nodes:[n,...family]},[]);
      // Do not surround unrelated nodes with a misleading family boundary.
      if(family.length && state.nodes.some(x=>x!==n&&!family.includes(x)&&!hidden.has(x.id)&&overlap(x,b)))continue;
      const label=family.length?'分类 · '+n.label:'折叠 '+all.length+' 个实例';
      const width=Math.min(b.width+8,Math.ceil(textWidth(label,11,600))+12);
      boxes.push(`<g class="entity-frame" pointer-events="none">
        <rect x="${b.x-8}" y="${b.y-11}" width="${b.width+16}" height="${b.height+22}" rx="12" stroke="#799a96" stroke-dasharray="3 4" fill="none"/>
        <rect x="${b.x-5}" y="${b.y-24}" width="${width}" height="13" rx="4" fill="#e0efed"/>
        <text x="${b.x+width/2-5}" y="${b.y-14}" style="font-size:11px;fill:#13584d" text-anchor="middle">${esc(textWidth(label,11,600)<=width-8?label:Array.from(label).slice(0,Math.max(1,Math.floor(width/12)-1)).join('')+'…')}</text></g>`);
    }
    if(!links.length)return boxes.join('');
    const nodes=state.nodes.filter(n=>!hidden.has(n.id));
    const groups=new Map();
    for(const {a,b} of links)groups.set(JSON.stringify([a.id,b.id].sort()),{from:a.id,to:b.id});
    const edges=[...groups.values()].map((item,i)=>({...item,id:'nav'+i,omitLabel:true}));
    const positions=Object.fromEntries(nodes.map(n=>[n.id,n]));
    const lines=drawing.routeMechanismDrawingEdges({nodes,edges,positions});
    return boxes.join('')+lines.filter(l=>!l.blocked).map(l=>
      `<path class="entity-summary-line" fill="none" stroke="#698984" stroke-dasharray="1 3" stroke-width="2.5" pointer-events="none" d="${l.path}"><title>分类导航 · 展开查看实际端点，不计入父类证据</title></path>`).join('');
  }
  function artwork(state, routes, ui = {}, controls = '') {
    const hierarchy=S.entities?.hierarchy(state),hidden=hierarchy?.hidden||new Map();
    const lines = [],
      labels = [];
    let selectedLabel = '';
    for (const route of routes) {
      const edge = state.edges.find((e) => e.id === route.edgeId);
      if (!edge || route.blocked || hidden.has(edge.from) || hidden.has(edge.to)) continue;
      const id = esc(edge.id),
        selected = ui.edgeId === edge.id,
        cls = selected ? ' selected' : '';
      const candidate = ui.candidates?.includes(edge.id) ? ' candidate' : '';
      const marker = S.markerType(edge);
      const attrs =
        (S.lineStyle(edge) === 'dashed' ? 'stroke-dasharray="5 4"' : '') +
        (marker === 'none' ? '' : ` marker-end="url(#${marker})"`);
      const figureLabel = state.workspace === 'figure' ? drawnLabel(state, edge) : null;
      const inline = !figureLabel && S.boardEvidence ? drawnLabel(state,edge) : null;
      const counts = figureLabel ? null : inline?.counts || S.counts(state, edge.id);
      const evidenceNames = figureLabel
        ? figureLabel.materials.map((m) => m.src.locator + ' ' + figureWorkspace().grades[m.grade].label)
        : Object.entries(counts).map(([key, n]) => (S.boardEvidence?.voteLabels[key] || S.stances[key]) + n + ' 篇');
      const name = [edgeName(state, edge), ...evidenceNames].join('，');
      lines.push(
        `<g class="edge${cls}${candidate}" data-edge="${id}"${ui.view && !route.labelBox.width ? ` role="button" tabindex="0" aria-label="${esc(name)}" aria-pressed="${selected}"` : ''}>${ui.view ? '' : `<title>${esc(edge.claim ? name + ' · ' + edge.claim : name)}</title>`}<path class="edge-hit" d="${route.path}"/><path class="edge-line" d="${linePath(route.points, edge)}" ${attrs}/></g>`
      );
      const l = route.label,
        b = route.labelBox;
      if (!b.width || !b.height) continue;
      if (route.labelDetached && route.labelAnchor) {
        const leader = route.labelLeader || [route.labelAnchor, l];
        lines.push(
          `<path class="label-leader" data-leader="${id}" d="${routing.path(leader)}" pointer-events="none"/>`
        );
      }
      const title = name + (canEditLabels(ui) ? '。点击查看证据，拖动标签沿线移动，左右键微调。' : '');
      const contents = figureLabel
        ? materialLabelMarkup(figureLabel, l, !!ui.view)
        : inline ? S.boardEvidence.markup(inline,l) : countLabelMarkup(edge, counts, l);
      const label = `<g class="edge-label-set${cls}" ${inline ? `data-tone="${inline.tone}"` : ''} data-edge="${id}" role="${figureLabel ? 'group' : 'button'}" aria-label="${esc(title)}" ${figureLabel ? 'aria-current' : 'aria-pressed'}="${selected}" tabindex="0">${ui.view ? '' : `<title>${esc(edge.claim || name)}</title>`}<rect x="${b.x}" y="${b.y}" width="${b.width}" height="${b.height}" rx="5"/>${contents}</g>`;
      if (selected) selectedLabel = label;
      else labels.push(label);
    }
    const selected = state.edges.find((e) => e.id === ui.edgeId);
    const nodes = state.nodes.filter(n=>!hidden.has(n.id)).map((n) => {
      const cls =
        ui.nodeIds?.includes(n.id) || n.id === ui.nodeId || n.id === ui.connectFrom
          ? ' selected'
          : selected && (n.id === selected.from || n.id === selected.to)
            ? ' selected-node-link'
            : '';
      const badge = state.workspace!=='figure' && S.boardEvidence?.nodeStyle(state,n);
      return `<g class="node${cls}" ${badge ? `data-tone="${badge.tone}"` : ''} data-node="${esc(n.id)}" role="button" tabindex="0" ${ui.view ? `aria-pressed="${ui.nodeIds?.includes(n.id) || n.id === ui.nodeId}"` : ''} aria-label="节点 ${esc(n.label)}${badge?.description ? '，存在性，'+esc(badge.description):''}${ui.view && (n.layoutPinned || n.locked) ? '，位置已固定' : ''}" transform="translate(${n.x} ${n.y})">${nodeContent(n, !!ui.view, badge)}</g>`;
    });
    const tiles =
      state.workspace === 'figure' && state.materialTiles?.length
        ? figureWorkspace().svgTiles(state, !!ui.view, esc)
        : '';
    return hierarchyLayer(state,hierarchy) + lines.join('') + tiles + nodes.join('') + controls + labels.join('') + selectedLabel;
  }
  function displayExtent(state, routes) {
    if (state.workspace !== 'figure' || !state.materialTiles?.length) return extent(state, routes);
    return extent({ nodes: [...state.nodes, ...figureWorkspace().tileBoxes(state)] }, routes);
  }
  function materialAppendix(state, routes, box) {
    if (state.workspace !== 'figure') return null;
    const rows = [];
    const visibleEdges = new Set(routes.filter((r) => !r.blocked).map((r) => r.edgeId));
    for (const edge of state.edges) {
      const label = drawnLabel(state, edge);
      const shortened = new Set(
        label.rows.flatMap((row) =>
          row.parts.filter((p) => p.src && p.text !== p.src.locator).map((p) => p.ref.id)
        )
      );
      const remaining = label.materials.filter(
        (m, i) => !visibleEdges.has(edge.id) || i >= label.visible || shortened.has(m.ref.id)
      );
      if (remaining.length) rows.push({ edge, remaining });
    }
    if (!rows.length) return null;
    const width = Math.max(320, box.width),
      lineWidth = Math.min(800, width),
      left = box.x,
      top = box.y + box.height + 18;
    const items = [
      `<path d="M${left} ${top}h${lineWidth}" stroke="#cdd1d5"/><text x="${left}" y="${top + 20}" font-weight="600">补充材料索引</text>`
    ];
    let y = top + 26;
    for (const { edge, remaining } of rows) {
      for (const line of wrapLines(edgeName(state, edge), lineWidth, (t) => textWidth(t, 12, 650))) {
        y += 16;
        items.push(`<text x="${left}" y="${y}" font-weight="600">${esc(line)}</text>`);
      }
      y += 17;
      let x = 0;
      for (const { src, grade } of remaining) {
        const color = figureWorkspace().grades[grade];
        for (const part of wrapLines(src.locator, lineWidth - 10, (t) => textWidth(t, 11, 650))) {
          const w = Math.ceil(textWidth(part, 11, 650)) + 8;
          if (x && x + w > lineWidth) {
            x = 0;
            y += 19;
          }
          items.push(
            `<g><title>${esc(src.title + ' · ' + color.label)}</title><rect x="${left + x}" y="${y - 11}" width="${w}" height="16" rx="3" fill="${color.fill}" stroke="${color.stroke}"/><text x="${left + x + 4}" y="${y + 1}" font-size="11" font-weight="650" fill="${color.ink}">${esc(part)}</text></g>`
          );
          x += w + 5;
        }
      }
      y += 10;
    }
    return {
      width,
      height: y - box.y,
      markup: `<g class="evidence-appendix" font-family="sans-serif" font-size="12">${items.join('')}</g>`
    };
  }
  // A standalone image needs intrinsic dimensions, its own colours and fonts,
  // and explicit marker colours even in viewers without SVG context-stroke.
  function hypothesisImage(state, routes) {
    const box = displayExtent(state, routes), pad = 26;
    const x = Math.floor(box.x) - pad, y = Math.floor(box.y) - pad;
    const width = Math.ceil(box.x + box.width) + pad - x;
    const height = Math.ceil(box.y + box.height) + pad - y;
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="${x} ${y} ${width} ${height}">
      <title>${esc(state.title)}</title>
      <style>
        text{fill:#202829;font-family:Arial,"PingFang SC","Microsoft YaHei",sans-serif;font-size:15px;font-weight:600}
        .object-box{fill:#fff;stroke:#596b78;stroke-width:1.6}
        .edge-hit{display:none}.edge-line,.label-leader{fill:none;stroke:#788689;stroke-width:2}
        .edge-label-set rect{fill:#fff;stroke:#d7dcde}
        .wire-title{font-size:16px}.vote-support{fill:#08735e}.vote-oppose{fill:#b63832}.vote-pending{fill:#88530a}
        .node-ref[data-shade="dark"] tspan{fill:white}
      </style>
      <rect x="${x}" y="${y}" width="${width}" height="${height}" fill="#fff"/>
      ${markers().replaceAll('context-stroke','#788689')}${artwork(state, routes)}</svg>`;
    return { width, height, svg: svg.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ud800-\udfff\ufffe\uffff]/gu, '') };
  }
  function exportSvg(state, routes, { includeAppendix = true } = {}) {
    const box = displayExtent(state, routes),
      appendix = includeAppendix ? materialAppendix(state, routes, box) : null,
      pad = 26;
    const style =
      '.object-box,.edge-label-set rect{fill:white;stroke:#b7b7b7}.edge-hit{display:none}.edge-line{fill:none;stroke:#53575b;stroke-width:1.7}.label-leader{fill:none;stroke:#81868a;stroke-dasharray:2 3}.node-title{font:bold 15px sans-serif}.edge-label-set text{font:12px -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif}.edge-badge{font-size:11px;font-weight:650}.edge-badge.support{fill:#2878ad}.edge-badge.oppose{fill:#b74c3e}.edge-badge.pending{fill:#737a80}';
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${box.x - pad} ${box.y - pad} ${(appendix?.width ?? box.width) + pad * 2} ${(appendix?.height ?? box.height) + pad * 2}"><title>${esc(state.title)}</title><desc>${state.workspace === 'figure' ? '图解证据。红色表示充分，蓝色表示必要，紫色表示充分且必要，灰色表示相关。' : '机制图。节点表示存在性，连线表示关系。+ 支持，− 反对，? 待核查。同一条线上每篇论文只计一次。'}来源与实验条件见 metadata。</desc><metadata>${esc(JSON.stringify({ documents: state.documents, sources: state.sources, bindings: state.bindings, edges: state.edges, nodes: state.nodes, nodeMaterials: state.nodeMaterials || [], ...(state.materialTiles ? { materialTiles: state.materialTiles } : {}) }))}</metadata><style>${style}</style>${markers()}${artwork(state, routes)}${appendix?.markup || ''}</svg>`;
  }
  function createBoard(svg, ops) {
    // The same saved graph can have intentionally preserved tracks from a node move.
    // History restores its drawing as well as its node coordinates.
    const savedLayouts = new WeakMap();
    let routes = [],
      geometry = [],
      signature = '',
      labelSignature = null,
      view = { x: 0, y: 0, zoom: 1 },
      hasFit = false,
      gesture = null,
      ignoreClick = false;
    let pressConnection = null,
      cachedConnection = null,
      lastCursor = null;
    const screen = (e) => {
      const r = svg.getBoundingClientRect();
      return { x: e.clientX - r.left, y: e.clientY - r.top };
    };
    const world = (p) => ({ x: (p.x - view.x) / view.zoom, y: (p.y - view.y) / view.zoom });
    const multi = S.nodeSelection;
    const navigation = root.SciLLM.canvasNavigation(svg);
    const groupMode = (ui) =>
      ui.view === 'board' &&
      ['select', 'multi'].includes(ui.tool) &&
      !ui.locked &&
      ['inspect', 'routing'].includes(ui.panel);
    const additive = (e) => e.shiftKey || e.metaKey || e.ctrlKey;
    function selectedNodes() {
      const ui = ops.ui();
      if (!groupMode(ui) || ui.nodeIds.length < 2) return [];
      return ops.state().nodes.filter((n) => ui.nodeIds.includes(n.id));
    }
    const others = (ids) => ops.state().nodes.filter((n) => !ids.has(n.id));
    const overlay = multi.createOverlay(svg, document.getElementById('group-tools'), (action) => {
      if (action === 'pin-selection') return ops.pinNodes();
      if (multi.commands.some(([key]) => key === action)) return ops.layoutSelection(action);
      const members = selectedNodes(),
        ids = new Set(members.map((n) => n.id));
      if (members.length < 2 || members.every((n) => n.locked)) return;
      const updated = multi.alignGroup(members, others(ids), action);
      const name = multi.actions.find(([key]) => key === action)[1];
      ops.editGroup(name, updated);
    }, () => [...ops.state().nodes, ...routes.filter(r => !r.blocked && r.labelBox.width).map(r => r.labelBox)]);
    const tooltip = document.getElementById('node-description');
    let tipTimer,
      tipOwner = null,
      tipPoint = null,
      readingTip = false;
    function hideDescription() {
      clearTimeout(tipTimer);
      if (tipOwner) tipOwner.removeAttribute('aria-describedby');
      tipOwner = null;
      tipPoint = null;
      readingTip = false;
      tooltip.hidden = true;
    }
    const descriptionTarget = '[data-node],.edge[data-edge],.edge-label-set[data-edge]';
    function describe(node, cursor) {
      hideDescription();
      const state = ops.state(),
        id = node.dataset.edge;
      const caption = String(
        (id
          ? state.edges.find((e) => e.id === id)?.claim
          : state.nodes.find((n) => n.id === node.dataset.node)?.caption) ?? ''
      ).trim();
      if (gesture || ops.ui().tool === 'connect' || S.boardEvidence) return;
      const materials=ops.ui().presenting && S.presentationMaterials(state,id,node.dataset.node,caption);
      if (!caption && !materials) return;
      tipOwner = node;
      tipPoint = id && cursor;
      tipTimer = setTimeout(() => {
        if (!node.isConnected || gesture) return hideDescription();
        tooltip.classList.toggle('material-popover',!!materials);
        if (materials) tooltip.innerHTML=materials;
        else tooltip.textContent = caption;
        tooltip.hidden = false;
        tooltip.scrollTop = 0;
        node.setAttribute('aria-describedby', tooltip.id);
        const shell = tooltip.parentElement.getBoundingClientRect(),
          box = tipPoint
            ? { left: tipPoint.x, right: tipPoint.x, top: tipPoint.y, height: 0 }
            : node.getBoundingClientRect();
        const w = tooltip.offsetWidth,
          h = tooltip.offsetHeight;
        const x = box.right + 8 + w <= shell.right ? box.right + 8 : box.left - 8 - w;
        tooltip.style.left = clamp(x - shell.left, 4, Math.max(4, shell.width - w - 4)) + 'px';
        const y = tipPoint
          ? box.top + 10 + h <= shell.bottom
            ? box.top + 10
            : box.top - h - 8
          : box.top + (box.height - h) / 2;
        tooltip.style.top = clamp(y - shell.top, 4, Math.max(4, shell.height - h - 4)) + 'px';
      }, 200);
    }
    const leaveTip = () => {
      clearTimeout(tipTimer);
      tipTimer = setTimeout(hideDescription, 120);
    };
    // Keep the read-only tooltip hoverable without stealing presses from diagram objects beneath it.
    function overTip(e) {
      if (tooltip.hidden) return false;
      const b = tooltip.getBoundingClientRect();
      return e.clientX >= b.left && e.clientX <= b.right && e.clientY >= b.top && e.clientY <= b.bottom;
    }
    // Put the grip above labels so that dense graphs and small zoom levels
    // cannot redirect a connection drag to an existing edge.
    function showLinkGrip(e) {
      if (e.target.closest('.quick-link')) return;
      const group = e.target.closest('g.node');
      const old = svg.querySelector('.quick-link');
      if (group && old?.dataset.from === group.dataset.node) return;
      old?.remove();
      if (!group || gesture || pressConnection || e.pointerType === 'touch' ||
          !svg.classList.contains('can-link') || ops.nameEditor()) return;
      const bounds = group.querySelector('.object-box').getBoundingClientRect();
      const rect = svg.getBoundingClientRect(), below = bounds.top - rect.top < 26;
      const x = bounds.left + bounds.width * .32 - rect.left;
      const y = (below ? bounds.bottom : bounds.top) - rect.top;
      const grip = document.createElementNS(svg.namespaceURI, 'g');
      grip.setAttribute('class','quick-link');
      grip.setAttribute('transform',`translate(${x} ${y}) scale(1 ${below ? -1 : 1})`);
      grip.setAttribute('aria-hidden','true');
      grip.dataset.from = group.dataset.node;
      grip.innerHTML = '<title>拖到另一节点建立联系</title><rect x="-11" y="-25" width="22" height="25" fill="transparent"/><circle cy="-14" r="10"/><path d="M-5 -14h10m-4 -4 4 4-4 4"/>';
      svg.append(grip);
    }
    svg.addEventListener('pointerleave', () => svg.querySelector('.quick-link')?.remove());
    svg.addEventListener('pointerover', (e) => {
      showLinkGrip(e);
      if (e.target.closest('.quick-link')) return hideDescription();
      if (e.target.closest('[data-chip-source]')) return hideDescription();
      const node = e.target.closest(descriptionTarget);
      if (e.pointerType !== 'touch' && node && !node.contains(e.relatedTarget) && !overTip(e))
        describe(node, { x: e.clientX, y: e.clientY });
    });
    svg.addEventListener('pointermove', (e) => {
      if (e.target.closest('[data-chip-source]')) return hideDescription();
      if (gesture || e.pointerType === 'touch') return;
      if (overTip(e)) {
        clearTimeout(tipTimer);
        readingTip = true;
        return;
      }
      const point = { x: e.clientX, y: e.clientY };
      if (readingTip && !tipOwner?.contains(e.target)) {
        const owner = e.target.closest(descriptionTarget);
        if (owner) describe(owner, point);
        else leaveTip();
      } else if (tipPoint && tooltip.hidden && tipOwner?.contains(e.target)) tipPoint = point;
      readingTip = false;
    });
    svg.addEventListener('pointerout', (e) => {
      const node = e.target.closest(descriptionTarget);
      if (node && !node.contains(e.relatedTarget) && !overTip(e)) leaveTip();
    });
    svg.addEventListener('pointerleave', leaveTip);
    tooltip.addEventListener('pointerenter', () => clearTimeout(tipTimer));
    tooltip.addEventListener('pointerleave', leaveTip);
    svg.addEventListener('focusin', (e) => {
      const n = e.target.closest(descriptionTarget);
      if (n && ops.ui().tool === 'connect') {
        drawConnection(null, n.dataset.node);
        return;
      }
      if (n) describe(n);
    });
    svg.addEventListener('focusout', (e) => {
      if (e.target.closest(descriptionTarget)) hideDescription();
    });
    document.addEventListener(
      'keydown',
      (e) => {
        if (e.key === 'Escape' && !tooltip.hidden) {
          hideDescription();
          if (ops.ui().presenting) return;
          e.stopImmediatePropagation();
          e.preventDefault();
        }
      },
      true
    );
    function drawConnection(point = lastCursor, hovered = '', from = '') {
      const ui = from ? {tool:'connect', connectFrom:from} : ops.ui(),
        layer = svg.querySelector('.world');
      if (!layer) return;
      let ghost = layer.querySelector('.connection-draft');
      if (ui.tool !== 'connect' || !ui.connectFrom) {
        ghost?.remove();
        lastCursor = null;
        cachedConnection = null;
        return;
      }
      const state = ops.state(),
        src = state.nodes.find((n) => n.id === ui.connectFrom);
      if (!src) return;
      const targetId = ui.connectTo || hovered || '';
      const cx = src.x + src.width / 2,
        cy = src.y + src.height / 2;
      let tip = point || { x: src.x + src.width + 26, y: cy };
      if (
        !targetId &&
        tip.x >= src.x &&
        tip.x <= src.x + src.width &&
        tip.y >= src.y &&
        tip.y <= src.y + src.height
      )
        tip = { x: src.x + src.width + 26, y: cy };
      let points;
      if (targetId) {
        const draft = {
          id: ui.connectId || '@preview',
          from: src.id,
          to: targetId,
          polarity: 'neutral',
          ...ui.connectAppearance
        };
        const signature = JSON.stringify([draft.from, draft.to, draft.name, draft.hideName, draft.polarity]);
        if (cachedConnection?.state !== state || cachedConnection.signature !== signature) {
          const route = routeEdges({ ...state, edges: [...state.edges, draft] }).at(-1);
          cachedConnection = { state, signature, points: route?.blocked ? null : route?.points };
        }
        points = cachedConnection.points;
      }
      if (!points) {
        const dx = tip.x - cx,
          dy = tip.y - cy,
          horizontal = Math.abs(dx) * src.height >= Math.abs(dy) * src.width;
        const a = routing.anchor(src, {
          side: horizontal ? (dx >= 0 ? 'right' : 'left') : dy >= 0 ? 'bottom' : 'top',
          offset: 0.5
        });
        const mid = horizontal ? (a.x + tip.x) / 2 : (a.y + tip.y) / 2;
        points = horizontal
          ? [a, { x: mid, y: a.y }, { x: mid, y: tip.y }, tip]
          : [a, { x: a.x, y: mid }, { x: tip.x, y: mid }, tip];
      }
      if (!ghost) {
        ghost = document.createElementNS(svg.namespaceURI, 'g');
        ghost.setAttribute('class', 'connection-draft');
        ghost.setAttribute('aria-hidden', 'true');
        ghost.innerHTML = '<path class="draft-wire"/><circle class="draft-origin" r="4.2"/>';
        layer.insertBefore(ghost, layer.querySelector('.node'));
      }
      const style = ui.connectAppearance || { polarity: targetId ? 'neutral' : 'positive' },
        marker = S.markerType(style),
        wire = ghost.querySelector('path');
      wire.setAttribute('d', linePath(points, style));
      if (marker === 'none') wire.removeAttribute('marker-end');
      else wire.setAttribute('marker-end', 'url(#' + marker + ')');
      wire.setAttribute(
        'stroke-dasharray',
        targetId ? (S.lineStyle(style) === 'dashed' ? '5 4' : 'none') : '6 4'
      );
      const origin = ghost.querySelector('circle');
      origin.setAttribute('cx', points[0].x);
      origin.setAttribute('cy', points[0].y);
      ghost.dataset.from = src.id;
      ghost.dataset.to = targetId;
      layer.querySelector('.node.connect-target')?.classList.remove('connect-target');
      layer.querySelector('.node[data-node="' + CSS.escape(src.id) + '"]')?.classList.add('connect-source');
      if (targetId)
        layer
          .querySelector('.node[data-node="' + CSS.escape(targetId) + '"]')
          ?.classList.add('connect-target');
    }
    const shownNodes=()=>{
      const graph=ops.state();
      if(!S.entities?.hasFolds())return graph.nodes;
      const {hidden}=S.entities.hierarchy(graph);
      return graph.nodes.filter(n=>!hidden.has(n.id));
    };
    const nodeAt = (p) =>
      shownNodes().find((n) => p.x >= n.x && p.x <= n.x + n.width && p.y >= n.y && p.y <= n.y + n.height)
        ?.id || '';
    function editableRoute() {
      const ui = ops.ui();
      if (canEditLabels(ui)) return routes.find((r) => r.edgeId === ui.edgeId && !r.blocked);
    }
    function alignableBends() {
      const route = editableRoute();
      if (!route) return null;
      const points = routing.straighten(
        route,
        ops.state().nodes,
        routes.filter((r) => r !== route && !r.blocked),
        { range: 16 }
      );
      return points === route.points ? null : points;
    }
    function routeHandles(route) {
      const boxes = routes.filter((r) => !r.blocked && r.labelBox.width > 0).map((r) => r.labelBox);
      const pieces = [];
      const placed = [];
      const clearance = 11 / view.zoom;
      const free = (p) =>
        placed.every((h) => Math.hypot(h.x - p.x, h.y - p.y) * view.zoom >= 16) &&
        ![...boxes, ...ops.state().nodes].some((box) =>
          overlap({ ...p, width: 0, height: 0 }, box, clearance)
        );
      function outsideHandle(origin, axis) {
        const occupied = boxes.find((box) => overlap({ ...origin, width: 0, height: 0 }, box, clearance));
        const size = axis === 'y' ? 'height' : 'width';
        const nearSide = occupied && origin[axis] > occupied[axis] + occupied[size] / 2 ? 1 : -1;
        for (const direction of [nearSide, -nearSide]) {
          const start = occupied ? occupied[axis] + (direction > 0 ? occupied[size] : 0) : origin[axis];
          const outside = { ...origin, [axis]: start + direction * (clearance + 6) };
          if (!free(outside)) continue;
          pieces.push(
            `<path class="grip-leader" d="${routing.path([{ ...origin, [axis]: start }, outside])}"/>`
          );
          return outside;
        }
      }
      function handle(kind, index, at, flat = false) {
        placed.push(at);
        const segment = kind === 'segment';
        const name = segment
          ? flat
            ? '水平线段，上下拖动'
            : '垂直线段，左右拖动'
          : '拐点 ' + index + '，可拖动或用方向键移动';
        const mark = segment
          ? `<rect class="grip" x="${flat ? -6 : -2.5}" y="${flat ? -2.5 : -6}" width="${flat ? 12 : 5}" height="${flat ? 5 : 12}" rx="2"/>`
          : '<circle class="grip" r="4.5"/>';
        pieces.push(
          `<g class="route-handle ${segment ? (flat ? 'horizontal' : 'vertical') : 'bend'}" data-handle="${kind}" data-index="${index}" tabindex="0" role="button" aria-label="${name}" transform="translate(${at.x} ${at.y})"><title>${name}</title><g class="grip-scale"><circle class="grip-hit" r="11"/>${mark}</g></g>`
        );
      }
      const edge = ops.state().edges.find((e) => e.id === route.edgeId);
      for (const end of ['source', 'target']) {
        const source = end === 'source',
          origin = source ? route.points[0] : route.points.at(-1);
        const node = ops.state().nodes.find((n) => n.id === (source ? edge.from : edge.to));
        const side = source ? route.sourceSide : route.targetSide;
        const axis = side === 'left' || side === 'right' ? 'y' : 'x';
        const occupied = (p) =>
          boxes.some((b) => overlap({ ...p, width: 0, height: 0 }, b, clearance)) ||
          placed.some((q) => Math.hypot(q.x - p.x, q.y - p.y) * view.zoom < 18);
        let at = origin;
        // A tag can be pinned exactly at a port. Keep both targets reachable.
        if (occupied(origin)) {
          for (let step = 1; step <= 12 && at === origin; step++)
            for (const sign of [-1, 1]) {
              const candidate = { ...origin, [axis]: origin[axis] + (sign * step * 14) / view.zoom };
              if (!occupied(candidate)) {
                at = candidate;
                break;
              }
            }
          if (at !== origin) pieces.push(`<path class="grip-leader" d="${routing.path([origin, at])}"/>`);
        }
        placed.push(at);
        const name = (source ? '起点' : '终点') + '，' + node.label + '。拖到节点边缘换位置，方向键微调。';
        const mark = source
          ? '<rect class="grip" x="-4.5" y="-4.5" width="9" height="9" rx=".8"/>'
          : '<path class="grip" d="M0 -5.5 5.5 0 0 5.5 -5.5 0Z"/>';
        pieces.push(
          `<g class="route-handle endpoint ${end}" data-handle="endpoint" data-end="${end}" tabindex="0" role="button" aria-label="${esc(name)}" transform="translate(${at.x} ${at.y})"><title>${esc(name)}</title><g class="grip-scale"><circle class="grip-hit" r="11"/>${mark}</g></g>`
        );
      }
      // Reserve the actual corners before placing optional segment grips.
      route.points.slice(1, -1).forEach((p, i) => {
        const at = free(p) ? p : outsideHandle(p, 'x') || outsideHandle(p, 'y');
        if (at) handle('bend', i + 1, at);
      });
      for (let i = 0; i < route.points.length - 1; i++) {
        const a = route.points[i],
          b = route.points[i + 1],
          flat = routing.horizontal(a, b);
        const length = Math.hypot(a.x - b.x, a.y - b.y);
        if (length < 22 && route.points.length > 2) continue;
        // Find an exposed part of the line. Evidence badges remain clickable.
        const at =
          [0.5, 0.29, 0.71, 0.17, 0.83, 0.1, 0.9].map((f) => routing.blend(a, b, f)).find(free) ||
          outsideHandle(routing.blend(a, b, 0.5), flat ? 'y' : 'x');
        if (at) handle('segment', i, at, flat);
      }
      return '<g class="route-handles" data-zoom="' + view.zoom + '">' + pieces.join('') + '</g>';
    }
    function handles() {
      const r = editableRoute();
      if (r) return routeHandles(r);
      const ui = ops.ui(),
        node = ops.state().nodes.find((n) => n.id === ui.nodeId);
      if (!node || node.locked || !canEditLabels(ui) || ui.locked) return '';
      const grips = { nw: '左上', n: '上', ne: '右上', e: '右', se: '右下', s: '下', sw: '左下', w: '左' };
      return (
        '<g class="resize-handles">' +
        Object.entries(grips)
          .map(([dir, label]) => {
            const x = node.x + node.width * (dir.includes('w') ? 0 : dir.includes('e') ? 1 : 0.5);
            const y = node.y + node.height * (dir.includes('n') ? 0 : dir.includes('s') ? 1 : 0.5);
            const name = '调整节点大小，' + label + '侧';
            return `<g class="resize-handle" data-resize="${dir}" transform="translate(${x} ${y})" role="button" tabindex="0" aria-label="${name}"><title>${name}，拖动或使用方向键</title><g class="grip-scale"><circle class="grip-hit" r="10"/><rect class="grip" x="-3.5" y="-3.5" width="7" height="7" rx="1"/></g></g>`;
          })
          .join('') +
        '</g>'
      );
    }
    function transform() {
      svg.querySelector('.quick-link')?.remove();
      svg.style.setProperty('--route-handle-scale', String(1 / view.zoom));
      const grips = svg.querySelector('.route-handles');
      if (grips && grips.dataset.zoom !== String(view.zoom)) grips.outerHTML = handles();
      const layer = svg.querySelector('.world');
      const matrix = `translate(${view.x} ${view.y}) scale(${view.zoom})`;
      if (layer && layer.getAttribute('transform') !== matrix) layer.setAttribute('transform', matrix);
      document.getElementById('zoom-label').textContent = Math.round(view.zoom * 100) + '%';
      const ui = ops.ui();
      if (ui.nodeId && !ui.presenting && groupMode(ui)) {
        const n = ops.state().nodes.find((n) => n.id === ui.nodeId);
        if (n) return overlay.paintSingle(n, view);
      }
      overlay.paint(selectedNodes(), view, false, false, ops.state().edges);
    }
    function fit(overview = true, reserved = 0, focusNodes, cross = false) {
      const r = svg.getBoundingClientRect();
      if (r.width < 1 || r.height < 1) return;
      const graph = ops.state();
      const group = focusNodes?.size ? graph.nodes.filter((n) => focusNodes.has(n.id)) : [];
      const b = group.length ? extent({ nodes: group }, []) : displayExtent(graph, routes),
        small = r.width < 500;
      const rail = document.getElementById('tool-rail');
      const left = Math.max(cross && r.width>800 ? 446 : small ? 18 : 66, rail.offsetLeft + rail.offsetWidth + 10),
        right = (small ? 14 : 24) + Math.min(reserved, Math.max(0,r.width - 260)),
        pad = S.boardEvidence ? 0 : small ? 35 : 44;
      const top = cross ? 62 : S.boardEvidence ? 19 : pad, bottom = cross && r.width<=800 ? Math.min(r.height*.44,305) : S.boardEvidence ? 60 : pad;
      view.zoom = clamp(
        Math.min(
          (r.width - left - right) / Math.max(1, b.width),
          (r.height - top - bottom) / Math.max(1, b.height)
        ),
        0.005,
        1.15
      );
      view.x = left + (r.width - left - right - b.width * view.zoom) / 2 - b.x * view.zoom;
      view.y = top + (r.height - top - bottom - b.height * view.zoom) / 2 - b.y * view.zoom;
      if (!S.boardEvidence && small && !overview && ops.ui().edgeId && view.zoom < 0.84) {
        const state = ops.state(),
          focus = state.edges.find((e) => e.id === ops.ui().edgeId) || state.edges[0];
        const endpoints = focus
          ? state.nodes.filter((n) => n.id === focus.from || n.id === focus.to)
          : state.nodes.slice(0, 1);
        if (endpoints.length) {
          const box = extent({ nodes: endpoints }, []);
          view.zoom = 0.84;
          view.x = left + (r.width - left - right) / 2 - (box.x + box.width / 2) * view.zoom;
          view.y = r.height / 2 - (box.y + box.height / 2) * view.zoom;
        }
      }
      hasFit = true;
      transform();
    }
    function frameArrangement() {
      const { width, height } = svg.getBoundingClientRect();
      const visiblePin = ops.state().nodes.some((n) => {
        if (!n.layoutPinned && !n.locked) return false;
        const x = view.x + (n.x + n.width / 2) * view.zoom,
          y = view.y + (n.y + n.height / 2) * view.zoom;
        return x >= 0 && x <= width && y >= 0 && y <= height;
      });
      // Keep visible fixed nodes at the same screen coordinates. At extreme overview zoom
      // refit the recovered drawing so its nodes and labels become readable again.
      if (!visiblePin || view.zoom < 0.24) fit();
    }
    // Keep the SVG mounted while only the selected nodes change. Compare
    // the actual artwork, not just a graph revision: source votes, catalogue
    // folds and labels can all change independently of a document write.
    let selectionArt = null;
    function paintBoard(state, ui) {
      if (state.workspace !== 'hypothesis' || !canEditLabels(ui) || ui.edgeId ||
          ui.locked || ui.presenting || ui.connectFrom) {
        selectionArt = null;
        svg.innerHTML = markers() + '<g class="world">' + artwork(state, routes, ui, handles()) + '</g>';
        return;
      }
      const art = artwork(state, routes, { ...ui, nodeIds: [], nodeId: '' });
      if (selectionArt !== art) {
        svg.innerHTML = markers() + '<g class="world">' + art + '</g>';
        selectionArt = art;
      }
      const layer = svg.querySelector('.world');
      const selected = new Set(ui.nodeIds);
      for (const node of layer.querySelectorAll('.node[data-node]')) {
        const active = selected.has(node.dataset.node);
        if (node.classList.contains('selected') === active) continue;
        node.classList.toggle('selected', active);
        node.setAttribute('aria-pressed', String(active));
      }
      layer.querySelector('.resize-handles')?.remove();
      const grips = handles();
      if (grips) {
        const firstLabel = layer.querySelector('.edge-label-set');
        if (firstLabel) firstLabel.insertAdjacentHTML('beforebegin', grips);
        else layer.insertAdjacentHTML('beforeend', grips);
      }
    }
    function render(movedId = '', preview = null) {
      hideDescription();
      if (pressConnection && ops.ui().tool !== 'connect') {
        const p = pressConnection;
        pressConnection = null;
        if (svg.hasPointerCapture(p.pointer)) svg.releasePointerCapture(p.pointer);
      }
      // A toolbar action or undo can arrive before the active pointer is lifted.
      if (gesture && !gesture.pan) {
        cancelAnimationFrame(gesture.frame);
        if (svg.hasPointerCapture(gesture.id)) svg.releasePointerCapture(gesture.id);
        gesture = null;
      }
      svg.classList.remove('routing-drag', 'node-drag', 'group-drag', 'marquee-drag');
      if (shell && ops.ui().presenting) stage.style.height = '';
      const state = ops.state(),
        sig = JSON.stringify([
          state.nodes.map((n) => [n.id, n.x, n.y, n.width, n.height]),
          state.routeOrder,
          state.refineRoutes,
          state.labelWidths,
          S.boardEvidence
            ? [state.bindings.map(b=>[b.edgeId,b.sourceId,b.stance,b.needsReview,b.evidenceTags]),state.sources.map(s=>[s.id,s.locator])]
            : state.workspace === 'figure'
            ? state.bindings.map((b) => [b.edgeId, b.sourceId])
            : state.edges.some((e) => e.hideName)
              ? state.bindings.map((b) => [b.edgeId, b.stance])
              : null,
          state.edges.map((e) => [
            e.id,
            e.from,
            e.to,
            e.name,
            e.hideName,
            e.evidenceLayout,
            e.showAllEvidence,
            e.polarity,
            e.endMarker,
            e.routing,
            e.sourcePort,
            e.targetPort
          ])
        ]);
      if (preview && state.refineRoutes && state.edges.length > 16) preview = null;
      if (sig !== signature) {
        geometry = preview?.geometry || savedLayouts.get(state) || routeGeometry(state, geometry, movedId);
        signature = sig;
        labelSignature = null;
      }
      const labels = JSON.stringify([
        state.edges.map((e) => [e.labelFraction ?? null, S.markerType(e)]),
        state.bindings.map((b) => [b.edgeId, b.stance])
      ]);
      if (labels !== labelSignature) {
        routes = preview?.routes || positionLabels(state, geometry);
        labelSignature = labels;
      }
      savedLayouts.set(state, geometry);
      paintBoard(state, ops.ui());
      svg.parentElement.dataset.tool = ops.ui().tool;
      svg.classList.toggle('labels-editable', canEditLabels(ops.ui()));
      svg.classList.toggle('can-link', canEditLabels(ops.ui()) && !ops.ui().presenting);
      transform();
      if (!hasFit) fit(false);
      drawConnection();
    }
    function zoom(factor, p) {
      hideDescription();
      const r = svg.getBoundingClientRect();
      p ||= { x: r.width / 2, y: r.height / 2 };
      const w = world(p);
      view.zoom = clamp(view.zoom * factor, Math.min(0.04, view.zoom), 2.5);
      view.x = p.x - w.x * view.zoom;
      view.y = p.y - w.y * view.zoom;
      transform();
    }
    function choose(el, add = false) {
      if (el.closest('[data-handle],[data-resize],[data-group-grip]')) return;
      const e = el.closest('[data-edge]'),
        n = el.closest('[data-node]');
      if (ops.ui().tool === 'connect') {
        if (n) ops.node(n.dataset.node);
        return;
      }
      if (n) ops.node(n.dataset.node, add);
      else if (e && ops.ui().tool !== 'multi')
        ops.edge(e.dataset.edge, e.classList.contains('edge-label-set'));
      else if (!e && !add) ops.blank();
    }
    function badgeElement(id) {
      return svg.querySelector('.edge-label-set[data-edge="' + CSS.escape(id) + '"]');
    }
    function projectDrag(g, p) {
      return routing.projectLabel(g.route.points, {
        x: g.route.label.x + (p.x - g.start.x) / view.zoom,
        y: g.route.label.y + (p.y - g.start.y) / view.zoom
      });
    }
    function previewLabel(r, at) {
      badgeElement(r.edgeId).setAttribute('transform', `translate(${at.x - r.label.x} ${at.y - r.label.y})`);
    }
    const sameBox = (a, b) => a && b && ['x', 'y', 'width', 'height'].every((k) => a[k] === b[k]);
    const freeDrag = (e) => !ops.ui().alignment || e.altKey;
    function nodePoint(g, p, free) {
      const delta = {
        x: Math.round((100 * (p.x - g.start.x)) / view.zoom) / 100,
        y: Math.round((100 * (p.y - g.start.y)) / view.zoom) / 100
      };
      const n = g.node,
        neighbors = ops.state().nodes.filter((other) => other.id !== n.id);
      g.guides = [];
      if (g.resize) {
        const resized = routing.resizeNode(n, g.resize, delta, neighbors, view.zoom, !free);
        const box = resized.box,
          min = nodeMinHeight(n.label, box.width);
        if (box.height < min) {
          if (g.resize.includes('n')) box.y -= min - box.height;
          box.height = min;
        } else g.guides = resized.guides;
        return box;
      }
      const raw = { x: n.x + delta.x, y: n.y + delta.y, width: n.width, height: n.height };
      if (free || (!delta.x && !delta.y)) return raw;
      const match = routing.snapBox(raw, neighbors, { enabled: true, zoom: view.zoom, previewRange: 6 });
      const point = { ...raw },
        guides = {},
        best = { x: 6 / view.zoom, y: 6 / view.zoom };
      for (const guide of match.guides) {
        const axis = guide.axis;
        if (!guide.snapped || (!delta[axis] && match.box[axis] !== raw[axis])) continue;
        point[axis] = match.box[axis];
        best[axis] = Math.abs(point[axis] - raw[axis]);
        guides[axis] = routing.snapGuidePath(guide, match.box);
      }
      for (const [i, edge] of ops.state().edges.entries()) {
        if (edge.from === edge.to || (edge.from !== n.id && edge.to !== n.id)) continue;
        const r = routes[i];
        if (r.blocked) continue;
        const source = edge.from === n.id;
        const here = source ? r.points[0] : r.points.at(-1),
          there = source ? r.points.at(-1) : r.points[0];
        const moved = { x: here.x + delta.x, y: here.y + delta.y };
        const axis = routing.facingAxis(
          source ? r.sourceSide : r.targetSide,
          moved,
          source ? r.targetSide : r.sourceSide,
          there
        );
        if (!axis || !delta[axis]) continue;
        const offset = there[axis] - here[axis],
          gap = Math.abs(offset - delta[axis]);
        if (gap <= best[axis] && offset * delta[axis] >= 0) {
          point[axis] = n[axis] + offset;
          best[axis] = gap;
          guides[axis] = portGuide(axis, moved, there);
        }
      }
      g.guides = Object.values(guides);
      return point;
    }
    function drawNodeFrame(g) {
      g.frame = 0;
      if (gesture !== g) return;
      const point = g.point;
      if (sameBox(point, g.preview?.point)) {
        showAlignment(g.guides);
        return;
      }
      const state = ops.state(),
        moved = { ...g.node, ...point };
      const draft = { ...state, nodes: state.nodes.map((n) => (n.id === moved.id ? moved : n)) };
      // Start each frame from the committed tracks. The final layout is independent of pointer speed.
      const atOrigin = sameBox(moved, g.node);
      const nextGeometry = atOrigin ? geometry : routeGeometry(draft, geometry, moved.id, true);
      const nextRoutes = atOrigin ? routes : positionLabels(draft, nextGeometry);
      const previous = g.preview?.routes || routes;
      const worldGroup = svg.querySelector('.world');
      if (previous.some((r, i) => r.blocked !== nextRoutes[i].blocked)) {
        worldGroup.innerHTML = artwork(draft, nextRoutes, ops.ui());
      } else {
        for (const [i, r] of nextRoutes.entries()) {
          if (r.blocked) continue;
          const old = previous[i],
            edge = state.edges[i],
            id = CSS.escape(r.edgeId);
          if (r.path !== old.path) {
            const group = worldGroup.querySelector('.edge[data-edge="' + id + '"]');
            group.querySelector('.edge-hit').setAttribute('d', r.path);
            group.querySelector('.edge-line').setAttribute('d', linePath(r.points, edge));
          }
          const resized =
            r.labelBox.width !== old.labelBox.width || r.labelBox.height !== old.labelBox.height;
          if (r.labelBox.width && (resized || r.label.x !== old.label.x || r.label.y !== old.label.y)) {
            const tag = badgeElement(r.edgeId),
              rect = tag.querySelector('rect');
            rect.setAttribute('x', r.labelBox.x);
            rect.setAttribute('y', r.labelBox.y);
            rect.setAttribute('width', r.labelBox.width);
            rect.setAttribute('height', r.labelBox.height);
            const materials = tag.querySelector('.figure-label-contents');
            const copy = tag.querySelector('.wire-copy');
            if (copy) copy.setAttribute('transform', 'translate('+r.label.x+' '+r.label.y+')');
            else if (materials && resized)
              materials.outerHTML = materialLabelMarkup(drawnLabel(draft, edge), r.label, true);
            else if (materials)
              materials.setAttribute('transform', 'translate(' + r.label.x + ' ' + r.label.y + ')');
            else {
              const text = tag.querySelector('text');
              text.setAttribute('x', r.label.x);
              const lines = text.querySelectorAll('[data-label-line]');
              text.setAttribute('y', r.label.y + 4 - Math.max(0, lines.length - 1) * 8);
              for (const line of lines) line.setAttribute('x', r.label.x);
            }
          }
          if (r.labelDetached || old.labelDetached) {
            let leader = worldGroup.querySelector('[data-leader="' + id + '"]');
            if (!r.labelDetached) leader?.remove();
            else {
              if (!leader) {
                leader = document.createElementNS(svg.namespaceURI, 'path');
                leader.setAttribute('class', 'label-leader');
                leader.dataset.leader = r.edgeId;
                leader.setAttribute('pointer-events', 'none');
                worldGroup.insertBefore(leader, worldGroup.querySelector('.node'));
              }
              leader.setAttribute('d', routing.path(r.labelLeader || [r.labelAnchor, r.label]));
            }
          }
        }
      }
      const group = worldGroup.querySelector('.node[data-node="' + CSS.escape(moved.id) + '"]');
      group.setAttribute('transform', `translate(${point.x} ${point.y})`);
      if (g.resize) group.innerHTML = nodeContent(moved,true,S.boardEvidence?.nodeStyle(draft,moved));
      showAlignment(g.guides);
      group.classList.add('moving-node');
      group.classList.toggle(
        'position-blocked',
        state.nodes.some((n) => n.id !== moved.id && overlap(moved, n, 12))
      );
      g.preview = { point, geometry: nextGeometry, routes: nextRoutes };
    }
    function groupBoxes(g, point, free) {
      let delta = { x: (point.x - g.start.x) / view.zoom, y: (point.y - g.start.y) / view.zoom };
      g.guides = [];
      if (!free) {
        if (g.resize) {
          const match = routing.resizeNode(g.box, g.resize, delta, g.others, view.zoom, true);
          delta = {
            x: (match.box.width - g.box.width) * (g.resize.includes('w') ? -1 : 1),
            y: (match.box.height - g.box.height) * (g.resize.includes('n') ? -1 : 1)
          };
          g.guides = match.guides;
        } else {
          const raw = { ...g.box, x: g.box.x + delta.x, y: g.box.y + delta.y };
          const match = routing.snapBox(raw, g.others, { enabled: true, zoom: view.zoom, previewRange: 6 });
          delta = { x: delta.x ? match.box.x - g.box.x : 0, y: delta.y ? match.box.y - g.box.y : 0 };
          g.guides = match.guides
            .filter((guide) => guide.snapped)
            .map((guide) => routing.snapGuidePath(guide, match.box));
        }
      }
      return g.resize
        ? multi.resizeGroup(g.members, g.resize, delta)
        : multi.translateGroup(g.members, delta);
    }
    function drawGroupFrame(g) {
      g.frame = 0;
      if (gesture !== g) return;
      const nodes = g.boxes,
        byId = new Map(nodes.map((n) => [n.id, n]));
      const state = ops.state(),
        draft = { ...state, nodes: state.nodes.map((n) => byId.get(n.id) || n) };
      const nextGeometry = routeGeometry(draft, geometry, g.ids, true),
        nextRoutes = positionLabels(draft, nextGeometry);
      svg.querySelector('.world').innerHTML = artwork(draft, nextRoutes, ops.ui());
      overlay.paint(nodes, view, true, !multi.selectionFits(nodes, g.others));
      showAlignment(g.guides);
      g.preview = { nodes, geometry: nextGeometry, routes: nextRoutes };
    }
    function boxSelection(g, p) {
      const box = multi.rectBetween(world(g.start), world(p)),
        ids = new Set(g.base);
      for (const n of shownNodes()) if (overlap(box, n)) ids.add(n.id);
      return [...ids];
    }
    function endpointProposal(g, p, fine) {
      const hit = routing.targetPort(shownNodes(), p, view.zoom, fine);
      g.guides = [];
      if (hit && !fine) {
        const source = g.end === 'source',
          opposite = source ? g.route.points.at(-1) : g.route.points[0];
        const axis = routing.facingAxis(
          hit.port.side,
          hit.point,
          source ? g.route.targetSide : g.route.sourceSide,
          opposite
        );
        if (axis && Math.abs(p[axis] - opposite[axis]) * view.zoom <= 6) {
          const box = ops.state().nodes.find((n) => n.id === hit.id);
          const offset = (opposite[axis] - box[axis]) / (axis === 'x' ? box.width : box.height);
          if (offset >= 0.05 && offset <= 0.95) {
            hit.port.offset = offset;
            hit.point = routing.anchor(box, hit.port);
            g.guides = [portGuide(axis, hit.point, opposite)];
          }
        }
      }
      if (
        fine !== g.fine ||
        hit?.id !== g.hit?.id ||
        hit?.port.side !== g.hit?.port.side ||
        hit?.port.offset !== g.hit?.port.offset
      ) {
        g.fine = fine;
        g.hit = hit;
        g.proposal = hit && moveEndpoint(ops.state(), g.route, g.end, hit, fine);
      }
      return g.proposal;
    }
    function drawEndpoint(g, p, fine) {
      const candidate = endpointProposal(g, p, fine),
        shown = candidate?.route || g.route;
      showAlignment(candidate ? g.guides : []);
      const line = svg.querySelector('.edge[data-edge="' + CSS.escape(g.route.edgeId) + '"] .edge-line');
      line.setAttribute(
        'd',
        linePath(
          shown.points,
          ops.state().edges.find((e) => e.id === g.route.edgeId)
        )
      );
      previewLabel(g.route, shown.label);
      svg.querySelector('.node.port-target')?.classList.remove('port-target');
      if (candidate)
        svg.querySelector('.node[data-node="' + CSS.escape(g.hit.id) + '"]').classList.add('port-target');
      let guide = svg.querySelector('.endpoint-preview');
      if (!guide) {
        guide = document.createElementNS(svg.namespaceURI, 'g');
        guide.setAttribute('class', 'endpoint-preview');
        svg.querySelector('.world').append(guide);
      }
      const origin = g.end === 'source' ? g.route.points[0] : g.route.points.at(-1);
      const at = candidate ? g.hit.point : p;
      guide.innerHTML =
        (candidate ? '' : `<path class="grip-leader" d="${routing.path([origin, p])}"/>`) +
        `<circle cx="${at.x}" cy="${at.y}" r="${6 / view.zoom}"/>`;
    }
    function editAt(g, p, free) {
      const anchor = g.route.points[g.index],
        nodes = ops.state().nodes;
      const aim = {
        x: anchor.x + (p.x - g.start.x) / view.zoom,
        y: anchor.y + (p.y - g.start.y) / view.zoom
      };
      if (free) {
        const points = routing.edit(g.route.points, g.kind, g.index, aim);
        return { points, guides: [], valid: routing.clear(points, g.route, nodes) };
      }
      const edit = routing.editAligned(g.route, g.kind, g.index, aim, nodes, 6 / view.zoom);
      const valid = routing.clear(edit.points, g.route, nodes);
      if (valid)
        edit.points = routing.straighten(
          { ...g.route, points: edit.points },
          nodes,
          routes.filter((r) => r !== g.route && !r.blocked)
        );
      return { ...edit, valid };
    }
    function portGuide(axis, a, b) {
      const along = axis === 'x' ? 'y' : 'x',
        pad = 10 / view.zoom;
      return routing.path([
        { ...b, [along]: Math.min(a[along], b[along]) - pad },
        { ...b, [along]: Math.max(a[along], b[along]) + pad }
      ]);
    }
    function showAlignment(guides) {
      let guide = svg.querySelector('.route-alignment');
      if (!guides.length) {
        guide?.remove();
        return;
      }
      if (!guide) {
        guide = document.createElementNS(svg.namespaceURI, 'path');
        guide.setAttribute('class', 'route-alignment');
        guide.setAttribute('aria-hidden', 'true');
        const world = svg.querySelector('.world');
        world.insertBefore(guide, world.querySelector('.route-handles,.resize-handles,.edge-label-set'));
      }
      guide.setAttribute('d', guides.join(' '));
    }
    // Selection redraws the SVG between presses. Match the browser's second
    // click by stable node ID, even if the original element was replaced.
    let firstNode = '';
    svg.addEventListener('dblclick', (e) => {
      if (
        e.button !== 0 || additive(e) || e.altKey || ops.ui().presenting || navigation.held() ||
        e.target.closest('.quick-link') || ops.ui().tool !== 'select' ||
        ops.ui().locked ||
        e.target.closest(
          '[data-node],[data-edge],[data-handle],[data-resize],[data-group-grip],[data-leader],[data-tile-id]'
        )
      )
        return;
      e.preventDefault();
      ops.newNodeAt(world(screen(e)));
    });
    svg.addEventListener('click', (e) => {
      const previous = firstNode;
      firstNode = '';
      if (e.target.closest('[data-chip-source],[data-more-edge]')) return;
      if (ignoreClick && e.detail !== 0) {
        ignoreClick = false;
        return;
      }
      const ui = ops.ui();
      const id = e.target.closest('[data-node]')?.dataset.node;
      if (id && e.button === 0 && !additive(e) && !e.altKey && groupMode(ui) && !ui.presenting &&
          !e.target.closest('[data-resize],[data-group-grip],[data-handle]')) {
        if (e.detail === 2 && previous === id) {
          e.preventDefault();
          hideDescription();
          ops.renameNode(id);
          return;
        }
        if (e.detail === 1) firstNode = id;
      }
      choose(e.target, additive(e));
    });
    svg.addEventListener('keydown', (e) => {
      if (e.target.closest('[data-chip-source],[data-more-edge]')) return;
      const h = e.target.closest('[data-handle]');
      if (e.key === 'Escape' && gesture && !gesture.pan) {
        e.preventDefault();
        e.stopPropagation();
        end({ pointerId: gesture.id }, true);
        return;
      }
      const groupGrip = e.target.closest('[data-group-grip]');
      if (groupGrip && ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) {
        e.preventDefault();
        const members = selectedNodes(),
          dir = groupGrip.dataset.groupGrip,
          step = e.shiftKey ? 16 : 4;
        if (members.length < 2) return;
        const boxes = multi.resizeGroup(members, dir, {
          x: e.key === 'ArrowRight' ? step : e.key === 'ArrowLeft' ? -step : 0,
          y: e.key === 'ArrowDown' ? step : e.key === 'ArrowUp' ? -step : 0
        });
        if (multi.selectionFits(boxes, others(new Set(members.map((n) => n.id)))))
          ops.editGroup('批量调整节点大小', boxes);
        else ops.message('当前尺寸会使节点重叠。');
        svg.querySelector('.group-grip[data-group-grip="' + dir + '"]')?.focus({ preventScroll: true });
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a' && groupMode(ops.ui())) {
        e.preventDefault();
        ops.selectNodes(shownNodes().map((n) => n.id));
        return;
      }
      const resize = e.target.closest('[data-resize]');
      if (resize && ['ArrowLeft', 'ArrowUp', 'ArrowRight', 'ArrowDown'].includes(e.key)) {
        e.preventDefault();
        const node = ops.state().nodes.find((n) => n.id === ops.ui().nodeId),
          step = e.shiftKey ? 16 : 4,
          dir = resize.dataset.resize;
        const dx = e.key === 'ArrowRight' ? step : e.key === 'ArrowLeft' ? -step : 0,
          dy = e.key === 'ArrowDown' ? step : e.key === 'ArrowUp' ? -step : 0;
        const point = nodePoint(
          { node, resize: dir, start: { x: 0, y: 0 } },
          { x: dx * view.zoom, y: dy * view.zoom },
          true
        );
        if (ops.state().nodes.some((n) => n.id !== node.id && overlap(point, n, 12)))
          return ops.message('这个尺寸会与其他节点重叠。');
        ops.move(node.id, point, null, dir);
        svg.querySelector('[data-resize="' + dir + '"]')?.focus({ preventScroll: true });
        return;
      }
      const tag = e.target.closest('.edge-label-set');
      if (tag && canEditLabels(ops.ui()) && ['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) {
        e.preventDefault();
        const id = tag.dataset.edge,
          route = routes.find((r) => r.edgeId === id);
        const current =
          route.labelFraction ??
          routing.projectLabel(route.points, route.labelAnchor || route.label).fraction;
        const step = e.shiftKey ? 0.1 : 0.02;
        const next =
          e.key === 'Home'
            ? 0
            : e.key === 'End'
              ? 1
              : clamp(current + (e.key === 'ArrowLeft' ? -step : step), 0, 1);
        ops.label(id, next);
        badgeElement(id)?.focus({ preventScroll: true });
        return;
      }
      if (h && ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) {
        e.preventDefault();
        const route = editableRoute(),
          kind = h.dataset.handle,
          index = Number(h.dataset.index);
        if (!route) return;
        const step = e.shiftKey ? 16 : 4;
        const dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0;
        const dy = e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0;
        if (kind === 'endpoint') {
          const end = h.dataset.end,
            source = end === 'source';
          const edge = ops.state().edges.find((edge) => edge.id === route.edgeId);
          const node = ops.state().nodes.find((n) => n.id === (source ? edge.from : edge.to));
          const side = source ? route.sourceSide : route.targetSide;
          const port = routing.portOn(node, source ? route.points[0] : route.points.at(-1), side);
          const vertical = side === 'left' || side === 'right';
          if ((vertical && dy) || (!vertical && dx))
            port.offset = clamp(port.offset + (vertical ? dy / node.height : dx / node.width), 0.05, 0.95);
          else port.side = dx < 0 ? 'left' : dx > 0 ? 'right' : dy < 0 ? 'top' : 'bottom';
          const proposal = moveEndpoint(ops.state(), route, end, { id: node.id, port }, freeDrag(e));
          if (proposal && !proposal.unchanged) ops.endpoint(end, proposal.edge);
          if (!proposal) ops.message('这个位置没有可用的走线空间。');
          svg.querySelector('[data-end="' + end + '"]')?.focus({ preventScroll: true });
          return;
        }
        const at =
          kind === 'bend'
            ? route.points[index]
            : routing.blend(route.points[index], route.points[index + 1], 0.5);
        const point = { x: at.x + dx, y: at.y + dy };
        const points = freeDrag(e)
          ? routing.edit(route.points, kind, index, point)
          : routing.editAligned(route, kind, index, point, ops.state().nodes, 2, true).points;
        if (routing.path(points) === route.path) return;
        if (!routing.clear(points, route, ops.state().nodes))
          return ops.message('这个位置会穿过节点或让线折回。');
        ops.route(route, points, freeDrag(e));
        // A straight line gains four bends on its first drag. Keep focus on
        // the moved run even when its old ordinal now belongs to a lead.
        const updated = editableRoute();
        if (!updated) return;
        const targets = [...svg.querySelectorAll('[data-handle="' + kind + '"]')];
        const distanceTo = (target) => {
          const i = Number(target.dataset.index),
            a = updated.points[i];
          if (kind === 'bend') return Math.hypot(a.x - point.x, a.y - point.y);
          const b = updated.points[i + 1],
            oldFlat = routing.horizontal(route.points[index], route.points[index + 1]);
          if (routing.horizontal(a, b) !== oldFlat) return Infinity;
          return Math.hypot(
            clamp(point.x, Math.min(a.x, b.x), Math.max(a.x, b.x)) - point.x,
            clamp(point.y, Math.min(a.y, b.y), Math.max(a.y, b.y)) - point.y
          );
        };
        (
          targets.sort((a, b) => distanceTo(a) - distanceTo(b))[0] ||
          svg.querySelector('[data-handle="segment"]')
        )?.focus({ preventScroll: true });
        return;
      }
      if (['Enter', ' '].includes(e.key) && e.target.closest('[data-node],[data-edge]')) {
        e.preventDefault();
        const id = e.target.closest('[data-node]')?.dataset.node;
        choose(e.target, additive(e));
        if (id)
          svg.querySelector('.node[data-node="' + CSS.escape(id) + '"]')?.focus({ preventScroll: true });
      }
    });
    svg.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        if (ops.nameEditor() || gesture || pressConnection) return;
        const motion = navigation.wheel(e);
        if (motion.factor) return zoom(motion.factor, screen(e));
        hideDescription();
        view.x += motion.x;
        view.y += motion.y;
        transform();
      },
      { passive: false }
    );
    svg.addEventListener('pointerdown', (e) => {
      if (e.target.closest('[data-chip-source],[data-more-edge]')) return;
      hideDescription();
      if ((e.button !== 0 && e.button !== 1) || gesture) return;
      ignoreClick = false;
      const p = screen(e),
        ui = ops.ui(),
        n = e.target.closest('[data-node]'),
        edge = e.target.closest('[data-edge]');
      if (e.button === 1 || navigation.held()) e.preventDefault();
      if (ui.presenting || e.button === 1 || navigation.held()) {
        ignoreClick = navigation.held();
        gesture={id:e.pointerId,start:p,original:{...view},node:null,pan:true,moved:false};
        return;
      }
      const gripSource = e.target.closest('.quick-link')?.dataset.from;
      svg.querySelector('.quick-link')?.remove();
      if (gripSource && groupMode(ui) && ui.tool === 'select' && !ops.nameEditor()) {
        e.preventDefault();
        selectionArt = null;
        pressConnection = { pointer:e.pointerId, nodeId:gripSource, quick:true };
        svg.setPointerCapture(e.pointerId);
        return;
      }
      if (ui.tool === 'connect' && e.button === 0 && n && !ui.connectFrom) {
        pressConnection = { pointer: e.pointerId, start: p, nodeId: n.dataset.node, drag: false };
        return;
      }
      const h = e.target.closest('[data-handle]'),
        route = editableRoute();
      const groupGrip = e.target.closest('[data-group-grip]');
      if (e.button === 0 && groupMode(ui)) {
        const members = selectedNodes();
        if (groupGrip || (n && members.some((item) => item.id === n.dataset.node) && !additive(e))) {
          const ids = new Set(members.map((item) => item.id));
          gesture = {
            id: e.pointerId,
            kind: 'group',
            start: p,
            members,
            ids,
            box: multi.bounds(members),
            others: others(ids),
            resize: groupGrip?.dataset.groupGrip,
            moved: false
          };
          groupGrip?.focus({ preventScroll: true });
          return;
        }
        if (
          !n &&
          !e.target.closest('[data-resize],[data-handle]') &&
          (ui.tool === 'multi' || additive(e) || (!edge && e.pointerType !== 'touch'))
        ) {
          gesture = {
            id: e.pointerId,
            kind: 'marquee',
            start: p,
            anchor: world(p),
            base: additive(e) ? ui.nodeIds : [],
            moved: false
          };
          return;
        }
        if (n && (additive(e) || ui.tool === 'multi')) return;
      }
      const grip = e.target.closest('[data-resize]');
      if (grip && e.button === 0) {
        const node = ops.state().nodes.find((n) => n.id === ui.nodeId);
        if (!node || node.locked || ui.locked) return;
        gesture = { id: e.pointerId, start: p, node, resize: grip.dataset.resize, moved: false };
        grip.focus({ preventScroll: true });
        return;
      }
      if (e.button === 0 && edge?.classList.contains('edge-label-set') && canEditLabels(ui)) {
        gesture = {
          id: e.pointerId,
          start: p,
          route: routes.find((r) => r.edgeId === edge.dataset.edge),
          kind: 'label',
          moved: false
        };
        return;
      }
      // Keep the evidence badge and editable stroke as separate pointer targets.
      const onSelectedLine = edge?.classList.contains('edge') && edge.dataset.edge === ui.edgeId;
      if (e.button === 0 && route && (h || onSelectedLine)) {
        let index = h ? Number(h.dataset.index) : 0;
        const at = world(p);
        if (!h) {
          let best = Infinity;
          route.points.slice(1).forEach((b, i) => {
            const a = route.points[i];
            const d = Math.hypot(
              at.x - clamp(at.x, Math.min(a.x, b.x), Math.max(a.x, b.x)),
              at.y - clamp(at.y, Math.min(a.y, b.y), Math.max(a.y, b.y))
            );
            if (d < best) {
              best = d;
              index = i;
            }
          });
        }
        gesture = {
          id: e.pointerId,
          start: p,
          route,
          index,
          end: h?.dataset.end,
          kind: h?.dataset.handle || 'segment',
          moved: false
        };
        if (h) h.focus({ preventScroll: true });
        return;
      }
      const pan = ui.tool === 'pan' || (!n && !edge);
      const node = n && ops.state().nodes.find((item) => item.id === n.dataset.node);
      if (!pan && (!node || ui.tool === 'connect' || ui.locked)) return;
      gesture = {
        id: e.pointerId,
        start: p,
        original: { ...view },
        node: pan ? null : node,
        pan,
        moved: false
      };
    });
    function previewMarquee(g) {
      const {x,y}=g.anchor;
      g.start={x:view.x+x*view.zoom,y:view.y+y*view.zoom};
      overlay.marquee(g.start,g.cursor);
      const ids=new Set(boxSelection(g,g.cursor));
      for (const n of svg.querySelectorAll('.node'))
        n.classList.toggle('group-preview', ids.has(n.dataset.node));
    }
    // Keep the first corner in document coordinates while extending a
    // selection beyond the visible board, including on a small laptop.
    function scrollMarquee(g) {
      if (gesture!==g) return;
      g.frame=0;
      const speed=(p,size)=>clamp((p<24?24-p:p>size-24?size-24-p:0)*.4,-14,14);
      const x=speed(g.cursor.x,svg.clientWidth),y=speed(g.cursor.y,svg.clientHeight);
      if (!x&&!y) return;
      view.x+=x;view.y+=y;
      transform();
      previewMarquee(g);
      g.frame=requestAnimationFrame(()=>scrollMarquee(g));
    }
    svg.addEventListener('pointermove', (e) => {
      const ui = ops.ui();
      if (pressConnection?.quick && pressConnection.pointer === e.pointerId) {
        const at = world(screen(e));
        drawConnection(at, nodeAt(at), pressConnection.nodeId);
        return;
      }
      if (ui.tool === 'connect' && !ui.connectTo && !gesture) {
        const cursor = screen(e),
          worldPoint = world(cursor);
        if (
          pressConnection?.pointer === e.pointerId &&
          !pressConnection.drag &&
          Math.hypot(cursor.x - pressConnection.start.x, cursor.y - pressConnection.start.y) > 4
        ) {
          pressConnection.drag = true;
          ops.node(pressConnection.nodeId);
          svg.setPointerCapture(e.pointerId);
        }
        if (ops.ui().connectFrom) {
          lastCursor = worldPoint;
          drawConnection(worldPoint, nodeAt(worldPoint));
        }
        return;
      }
      if (!gesture || gesture.id !== e.pointerId) return;
      const p = screen(e),
        dx = p.x - gesture.start.x,
        dy = p.y - gesture.start.y;
      if (!gesture.moved && Math.hypot(dx, dy) < (gesture.kind === 'label' ? 6 : 4)) return;
      if (!gesture.moved) {
        if (gesture.node?.locked || (gesture.kind === 'group' && gesture.members.every((n) => n.locked))) {
          gesture = null;
          ignoreClick = true;
          return ops.message('此节点已锁定，可在属性中解除。');
        }
        // Drag previews mutate the live paths and must be discarded on cancel.
        if (!gesture.pan) selectionArt = null;
        gesture.moved = true;
        svg.setPointerCapture(e.pointerId);
        if (gesture.kind === 'label') {
          svg.classList.add('routing-drag');
          const id = gesture.route.edgeId,
            tag = badgeElement(id);
          svg.querySelector('.edge[data-edge="' + CSS.escape(id) + '"]').classList.add('label-target');
          tag.classList.add('moving-label');
          tag.parentNode.append(tag);
        }
      }
      if (gesture.kind === 'marquee') {
        svg.classList.add('marquee-drag');
        const current=gesture;
        current.cursor=p;
        previewMarquee(current);
        if(!current.frame)current.frame=requestAnimationFrame(()=>scrollMarquee(current));
        return;
      }
      if (gesture.kind === 'group') {
        const g = gesture;
        g.boxes = groupBoxes(g, p, freeDrag(e));
        svg.classList.add('group-drag');
        if (!g.frame) g.frame = requestAnimationFrame(() => drawGroupFrame(g));
        return;
      }
      if (gesture.kind === 'label') {
        previewLabel(gesture.route, projectDrag(gesture, p).point);
        return;
      }
      if (gesture.kind === 'endpoint') {
        svg.classList.add('routing-drag');
        drawEndpoint(gesture, world(p), freeDrag(e));
        return;
      }
      if (gesture.route) {
        const { route } = gesture,
          { points, valid, guides } = editAt(gesture, p, freeDrag(e));
        showAlignment(guides.map(routing.path));
        const group = svg.querySelector('.edge[data-edge="' + CSS.escape(route.edgeId) + '"]');
        group.classList.toggle('route-invalid', !valid);
        group.querySelector('.edge-line').setAttribute(
          'd',
          linePath(
            points,
            ops.state().edges.find((e) => e.id === route.edgeId)
          )
        );
        svg.classList.add('routing-drag');
        const fraction = route.labelFraction;
        const label = Number.isFinite(fraction)
          ? routing.pointAtFraction(points, fraction)
          : routing.relocate(
              route,
              points,
              ops.state().nodes,
              routes.filter((r) => r !== route && !r.blocked)
            )?.label;
        if (label) previewLabel(route, label);
        return;
      }
      if (gesture.pan) {
        view.x = gesture.original.x + dx;
        view.y = gesture.original.y + dy;
        transform();
        return;
      }
      const g = gesture;
      g.point = nodePoint(g, p, freeDrag(e));
      svg.classList.add('node-drag');
      if (!g.frame) g.frame = requestAnimationFrame(() => drawNodeFrame(g));
    });
    function end(e, cancel) {
      if (pressConnection?.pointer === e.pointerId) {
        const pressed = pressConnection;
        pressConnection = null;
        if (pressed.quick) {
          ignoreClick = true;
          if (svg.hasPointerCapture(e.pointerId)) svg.releasePointerCapture(e.pointerId);
          const from = pressed.nodeId, to = !cancel && nodeAt(world(screen(e)));
          if (!to || !groupMode(ops.ui())) return render();
          if(to===from) return ops.quickLink(world(screen(e)),{from,to});
          drawConnection(null, to, from);
          const wire = svg.querySelector('.draft-wire');
          if (!wire) return render();
          const point = wire.getPointAtLength(wire.getTotalLength() / 2);
          ops.quickLink(point, { from, to });
          if (!ops.nameEditor()) render();
          return;
        }
        if (pressed.drag) {
          ignoreClick = true;
          if (svg.hasPointerCapture(e.pointerId)) svg.releasePointerCapture(e.pointerId);
          if (cancel) {
            ops.cancelConnection();
            return;
          }
          const to = nodeAt(world(screen(e)));
          if (to) ops.node(to);
        }
        return;
      }
      if (!gesture || gesture.id !== e.pointerId) return;
      const g = gesture;
      gesture = null;
      cancelAnimationFrame(g.frame);
      if (svg.hasPointerCapture(e.pointerId)) svg.releasePointerCapture(e.pointerId);
      if (!g.moved) return;
      ignoreClick = true;
      if (g.pan) return;
      if (g.kind === 'marquee') {
        if (cancel) render();
        else ops.selectNodes(boxSelection(g, screen(e)));
        return;
      }
      if (g.kind === 'group') {
        if (cancel) return render();
        const boxes = groupBoxes(g, screen(e), freeDrag(e));
        if (!multi.selectionFits(boxes, g.others)) {
          render();
          return ops.message('节点会重叠，已恢复到调整前。');
        }
        const preview = g.preview && boxes.every((n, i) => sameBox(n, g.preview.nodes[i])) ? g.preview : null;
        ops.editGroup(g.resize ? '批量调整节点大小' : '移动所选节点', boxes, preview);
        return;
      }
      if (g.route) {
        svg.classList.remove('routing-drag');
        if (g.kind === 'endpoint') {
          const result = !cancel && endpointProposal(g, world(screen(e)), freeDrag(e));
          render();
          if (result && !result.unchanged) ops.endpoint(g.end, result.edge);
          else if (!cancel && !result)
            ops.message(g.hit ? '这个位置没有可用的走线空间。' : '请将端点拖到节点边缘后松开。');
          return;
        } else if (g.kind === 'label') {
          if (!cancel) {
            const { point, fraction } = projectDrag(g, screen(e));
            if (Math.hypot(point.x - g.route.label.x, point.y - g.route.label.y) > 0.001)
              ops.label(g.route.edgeId, fraction);
          }
        } else if (!cancel) {
          const { points, valid } = editAt(g, screen(e), freeDrag(e));
          if (valid && routing.path(points) !== g.route.path) ops.route(g.route, points, freeDrag(e));
          else if (!valid) ops.message('这次调整会穿过节点或让线折回，已保留原走线。');
        }
        render();
        return;
      }
      if (cancel) {
        render();
        return;
      }
      const point = nodePoint(g, screen(e), freeDrag(e));
      const n = { ...g.node, ...point };
      if (ops.state().nodes.some((other) => other.id !== n.id && overlap(n, other, 12))) {
        ops.message(g.resize ? '这个尺寸会与其他节点重叠，已恢复。' : '节点位置重叠，已恢复原位。');
        render();
        return;
      }
      const preview = sameBox(point, g.preview?.point) ? g.preview : null;
      ops.move(n.id, point, preview, g.resize);
      // Persistence can reject a stale revision. Restore the committed drawing in that case.
      if (svg.classList.contains('node-drag')) render();
    }
    svg.addEventListener('pointerup', (e) => end(e, false));
    svg.addEventListener('contextmenu',e=>{if(e.ctrlKey)e.preventDefault();});
    function cancelQuickLink() {
      if (pressConnection?.quick) end({pointerId:pressConnection.pointer},true);
    }
    window.addEventListener('blur',()=>{
      cancelQuickLink();
      if(gesture?.kind==='marquee')end({pointerId:gesture.id},true);
    });
    document.addEventListener('keydown', e => {
      if (pressConnection?.quick && e.key === 'Escape') {
        e.preventDefault();
        e.stopImmediatePropagation();
        cancelQuickLink();
      }
    },true);
    svg.addEventListener('pointercancel', (e) => end(e, true));
    svg.addEventListener('lostpointercapture', (e) => {
      if (e.target === svg) end(e, true);
    });
    const mime = 'application/x-brevess-demo-source';
    const clearDrop = () => svg.querySelectorAll('.drop').forEach((g) => g.classList.remove('drop'));
    svg.addEventListener('dragover', (e) => {
      if (!Array.from(e.dataTransfer.types).some(type => type === mime || type === ops.sidebarDrag?.type)) return;
      e.preventDefault();
      clearDrop();
      const id = e.target.closest('[data-edge]')?.dataset.edge;
      if (id) svg.querySelector('.edge[data-edge="' + CSS.escape(id) + '"]')?.classList.add('drop');
      else e.target.closest('.node[data-node]')?.classList.add('drop');
    });
    svg.addEventListener('dragleave', clearDrop);
    svg.addEventListener('drop', (e) => {
      e.preventDefault();
      clearDrop();
      const external = ops.sidebarDrag && e.dataTransfer.types.includes(ops.sidebarDrag.type);
      const sourceId = external ? ops.sidebarDrag.resolve(e.dataTransfer.getData(ops.sidebarDrag.type)) : e.dataTransfer.getData(mime);
      if (!ops.state().sources.some(s => s.id === sourceId && !s.missing)) return;
      const id = e.target.closest('[data-edge]')?.dataset.edge;
      ops.drop(sourceId, id || '', e.target.closest('.node[data-node]')?.dataset.node, world(screen(e)));
    });
    // A percentage-height stage in the flex layout can cause Chromium to
    // remeasure every SVG label whenever a neighbouring popover changes.
    // Track the actual available space instead. The paper editor has its
    // own split layout. Presentations use the full viewport immediately.
    const stage = svg.parentElement;
    const shell = ops.state().workspace === 'hypothesis' && stage.closest('#canvas-shell');
    let lastSize = '';
    new ResizeObserver(([entry]) => {
      if (shell && entry.contentRect.height > 0) {
        stage.style.height = ops.ui().presenting ? '' : entry.contentRect.height + 'px';
      }
      const r = svg.getBoundingClientRect(),
        size = r.width + ' ' + r.height;
      document.getElementById('tool-rail').classList.toggle('compact', r.height < 360);
      if (r.width > 0 && size !== lastSize) {
        lastSize = size;
        const editor = ops.nameEditor();
        if (editor) editor.place();
        else fit(false);
      }
    }).observe(shell || svg);
    return {
      render,
      viewport: () => ({...view}),
      restoreViewport(previous) {
        Object.assign(view,previous);
        const rect=svg.getBoundingClientRect();
        lastSize=rect.width+' '+rect.height;
        transform();
      },
      centerOn(kind,id,reserved=0) {
        const n = kind==='node' ? ops.state().nodes.find(n=>n.id===id) : null;
        const label = kind==='edge' ? routes.find(r=>r.edgeId===id && !r.blocked)?.label : null;
        if (!n && !label) return false;
        const {width,height}=svg.getBoundingClientRect();
        if(reserved){
          const available=Math.max(200,width-reserved-70);
          view.zoom=Math.min(Math.max(view.zoom,0.95),available/620);
          view.x=70+available/2-(n ? n.x+n.width/2 : label.x)*view.zoom;
          view.y=height/2-(n ? n.y+n.height/2 : label.y)*view.zoom;
          transform();
          return true;
        }
        view.zoom = Math.max(view.zoom,0.95);
        view.x=(width>820 ? width*0.4 : width/2)-(n ? n.x+n.width/2 : label.x)*view.zoom;
        view.y=height/2-(n ? n.y+n.height/2 : label.y)*view.zoom;
        transform();
        return true;
      },
      refreshConnection: () => drawConnection(),
      isInteracting: () => Boolean(gesture || pressConnection),
      editableRoute,
      alignableBends,
      cancelDrag() {
        if (!gesture || gesture.pan) return false;
        end({ pointerId: gesture.id }, true);
        return true;
      },
      focusHandle: () => svg.querySelector('[data-handle]')?.focus({ preventScroll: true }),
      fit,
      frameArrangement,
      revealTarget(id) {
        const state=ops.state(), edge=state.edges.find(e=>e.id===id);
        const nodes=state.nodes.filter(n=>edge ? n.id===edge.from||n.id===edge.to : n.id===id);
        const r=svg.getBoundingClientRect();
        if(!nodes.length||r.width<120||r.height<120)return;
        const b=extent({nodes},[]);
        if(view.zoom>=0.82 && b.x*view.zoom+view.x>65 && b.y*view.zoom+view.y>10 &&
           (b.x+b.width)*view.zoom+view.x<r.width-12 && (b.y+b.height)*view.zoom+view.y<r.height-40)return;
        // The first ResizeObserver delivery must not replace the requested target with a fit.
        lastSize=r.width+' '+r.height;
        view.zoom=Math.min(1.05,(r.width-105)/Math.max(1,b.width),(r.height-90)/Math.max(1,b.height));
        view.x=r.width/2+24-(b.x+b.width/2)*view.zoom;
        view.y=r.height/2-12-(b.y+b.height/2)*view.zoom;
        hasFit=true;
        transform();
      },
      zoom,
      reroute() {
        savedLayouts.delete(ops.state());
        signature = '';
        render();
      },
      routes: () => routes,
      toWorld: (clientX, clientY) => world(screen({ clientX, clientY })),
      center: () => world({ x: svg.clientWidth / 2, y: svg.clientHeight / 2 }),
      export: (graph = ops.state()) => exportSvg(graph, routes),
      image: () => hypothesisImage(ops.state(), routes)
    };
  }
  Object.assign(S, {
    esc,
    edgeName,
    routeEdges,
    createBoard,
    drawnLabel,
    materialLabelMarkup,
    edgeLabelLayout,
    routingLabelSize,
    nodeMinHeight,
    fittedNodeSize,
    fittedNodeBox,
    overlap,
    extent,
    exportSvg
  });
  if (typeof module === 'object' && module.exports)
    module.exports = {
      routeEdges,
      moveEndpoint,
      nameLines,
      nodeMinHeight,
      fittedNodeSize,
      fittedNodeBox,
      drawnLabel,
      edgeLabelLayout,
      routingLabelSize,
      extent,
      exportSvg,
      overlap,
      edgeName
    };
})(globalThis);
