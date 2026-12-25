(function attach(root, factory) {
  const api = factory(typeof module === 'object' && module.exports ? require('./research-workbench-canvas-interaction.js') : (root.SciLLM ||= {}));
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.SciLLM = Object.assign(root.SciLLM || {}, api);
})(typeof globalThis !== 'undefined' ? globalThis : this, function factory(interaction) {
  'use strict';

  const WIDTH = 168, HEIGHT = 68, GAP_X = 112, GAP_Y = 100, MARGIN = 56, PAD = 20;
  const finite = value => typeof value === 'number' && Number.isFinite(value);
  const point = (x, y) => ({ x, y });
  const distance = (a, b) => Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
  const endpoints = edge => [edge.from || edge.source, edge.to || edge.target];
  const grow = (box, padding) => ({ x: box.x - padding, y: box.y - padding,
    width: box.width + padding * 2, height: box.height + padding * 2 });
  const overlaps = (a, b, padding = 0) => a.x < b.x + b.width + padding &&
    a.x + a.width > b.x - padding && a.y < b.y + b.height + padding && a.y + a.height > b.y - padding;
  const inside = (p, box) => p.x > box.x + .001 && p.x < box.x + box.width - .001 &&
    p.y > box.y + .001 && p.y < box.y + box.height - .001;

  function segmentHits(a, b, box) {
    if (Math.abs(a.y - b.y) < .001) return a.y > box.y + .001 && a.y < box.y + box.height - .001 &&
      Math.max(a.x, b.x) > box.x + .001 && Math.min(a.x, b.x) < box.x + box.width - .001;
    if (Math.abs(a.x - b.x) < .001) return a.x > box.x + .001 && a.x < box.x + box.width - .001 &&
      Math.max(a.y, b.y) > box.y + .001 && Math.min(a.y, b.y) < box.y + box.height - .001;
    return true;
  }

  function simplify(points) {
    const result = [];
    points.forEach(p => {
      const b = result[result.length - 1], a = result[result.length - 2];
      if (b && distance(b, p) < .001) return;
      if (a && ((a.x === b.x && b.x === p.x) || (a.y === b.y && b.y === p.y))) {
        // Keep a reversal: removing it could turn a valid detour into a shortcut.
        if ((b.x - a.x) * (p.x - b.x) >= 0 && (b.y - a.y) * (p.y - b.y) >= 0) result.pop();
      }
      result.push(point(p.x, p.y));
    });
    return result;
  }

  function graphParts(input) {
    const seen = new Set();
    const nodes = (Array.isArray(input.nodes) ? input.nodes : []).filter(node => {
      if (!node || typeof node.id !== 'string' || !node.id || seen.has(node.id)) return false;
      seen.add(node.id); return true;
    });
    const edges = (Array.isArray(input.edges) ? input.edges : []).filter(edge => edge &&
      typeof edge.id === 'string' && endpoints(edge).every(id => seen.has(id)));
    return { nodes, edges };
  }

  function nodeSize(node, saved) {
    return { width: finite(saved && saved.width) && saved.width > 0 ? saved.width :
      finite(node.width) && node.width > 0 ? node.width : WIDTH,
    height: finite(saved && saved.height) && saved.height > 0 ? saved.height :
      finite(node.height) && node.height > 0 ? node.height : HEIGHT };
  }

  function directedLayers(nodes, edges, order) {
    const adjacency = new Map(nodes.map(node => [node.id, []]));
    edges.forEach(edge => { const [from, to] = endpoints(edge); if (from !== to) adjacency.get(from).push(to); });
    const indices = new Map(), low = new Map(), stack = [], stacked = new Set(), components = [];
    let serial = 0;
    function visit(id) {
      indices.set(id, serial); low.set(id, serial++); stack.push(id); stacked.add(id);
      adjacency.get(id).forEach(next => {
        if (!indices.has(next)) { visit(next); low.set(id, Math.min(low.get(id), low.get(next))); }
        else if (stacked.has(next)) low.set(id, Math.min(low.get(id), indices.get(next)));
      });
      if (indices.get(id) === low.get(id)) {
        const component = []; let current;
        do { current = stack.pop(); stacked.delete(current); component.push(current); } while (current !== id);
        components.push(component.sort((a, b) => order.get(a) - order.get(b)));
      }
    }
    nodes.forEach(node => { if (!indices.has(node.id)) visit(node.id); });
    components.sort((a, b) => order.get(a[0]) - order.get(b[0]));
    const componentOf = new Map(); components.forEach((component, i) => component.forEach(id => componentOf.set(id, i)));
    const forward = components.map(() => new Set()), indegree = components.map(() => 0), ranks = components.map(() => 0);
    edges.forEach(edge => {
      const [from, to] = endpoints(edge), a = componentOf.get(from), b = componentOf.get(to);
      if (a !== b && !forward[a].has(b)) { forward[a].add(b); indegree[b]++; }
    });
    const queue = components.map((_, i) => i).filter(i => !indegree[i]);
    while (queue.length) {
      const current = queue.shift();
      forward[current].forEach(next => {
        ranks[next] = Math.max(ranks[next], ranks[current] + components[current].length);
        if (--indegree[next] === 0) { queue.push(next); queue.sort((a, b) => a - b); }
      });
    }
    const layers = new Map();
    components.forEach((component, i) => component.forEach((id, offset) => {
      const rank = ranks[i] + offset;
      if (!layers.has(rank)) layers.set(rank, []);
      layers.get(rank).push(id);
    }));
    return layers;
  }

  /** Compute only missing coordinates. Existing finite coordinates are never rearranged. */
  function computeMechanismDrawingLayout(input = {}) {
    const { nodes, edges } = graphParts(input), saved = input.positions || {};
    const positions = Object.create(null), order = new Map(nodes.map((node, index) => [node.id, index]));
    const layers = directedLayers(nodes, edges, order);
    const occupancy = [];
    nodes.forEach(node => {
      const current = Object.prototype.hasOwnProperty.call(saved, node.id) ? saved[node.id] : null;
      if (current && finite(current.x) && finite(current.y)) {
        positions[node.id] = Object.assign({}, current, nodeSize(node, current));
        occupancy.push(positions[node.id]);
      }
    });
    const columns = Math.max(2, Math.min(5, Math.floor(((finite(input.width) ? input.width : 1120) - MARGIN * 2 + GAP_X) / (WIDTH + GAP_X))));
    const maxRank = layers.size ? Math.max(...layers.keys()) : 0;
    let bandY = MARGIN;
    for (let band = 0; band <= Math.floor(maxRank / columns); band++) {
      let bandRows = 1;
      for (let column = 0; column < columns; column++) bandRows = Math.max(bandRows, (layers.get(band * columns + column) || []).length);
      for (let column = 0; column < columns; column++) {
        const ids = layers.get(band * columns + column) || [];
        ids.sort((a, b) => order.get(a) - order.get(b));
        ids.forEach((id, row) => {
          if (positions[id]) return;
          const node = nodes[order.get(id)], size = nodeSize(node);
          // Serpentine bands keep long backbones local instead of shrinking text to fit.
          const x = MARGIN + (band % 2 ? columns - column - 1 : column) * (WIDTH + GAP_X);
          let candidate = { x, y: bandY + row * (HEIGHT + GAP_Y), ...size };
          while (occupancy.some(box => overlaps(candidate, box, 24))) candidate.y += HEIGHT + GAP_Y;
          positions[id] = candidate; occupancy.push(candidate);
        });
      }
      bandY += bandRows * (HEIGHT + GAP_Y) + GAP_Y;
    }
    return positions;
  }

  // Preserve the main argument, but exchange branch slots before deciding
  // column widths. This works only on newly imported coordinates. The editor
  // remains free to reroute around labels and user-pinned nodes afterwards.
  function refineBranches(slots,spine,links) {
    const ids=[...slots.keys()].filter(id=>!spine.includes(id));
    if (ids.length<3 || links.length<6) return;
    const turn=(a,b,c)=>(b.x-a.x)*(c.y-a.y)-(b.y-a.y)*(c.x-a.x);
    function cost() {
      let total=0;
      const lines=[];
      for (const edge of links) {
        const a=slots.get(edge.from),b=slots.get(edge.to);
        const dx=Math.abs(b.x-a.x),dy=Math.abs(b.y-a.y);
        total+=2*dx+dy+(dx&&dy?2:0)+(a.x>b.x?1:0);
        // Long, apparently straight lines may conceal intervening nodes.
        if (!dx || !dy) total+=6*(dx+dy-1);
        for (const [c,d] of lines) {
          if (a===c || a===d || b===c || b===d) continue;
          if (turn(a,b,c)*turn(a,b,d)<0 && turn(c,d,a)*turn(c,d,b)<0) total+=16;
        }
        lines.push([a,b]);
      }
      return total;
    }
    const swap=(a,b)=>{ const p=slots.get(a); slots.set(a,slots.get(b)); slots.set(b,p); };
    let best=cost();
    // Bound the quadratic pair search even for adversarial 64-node maps.
    let budget=1800;
    for (let pass=0;pass<8;pass++) {
      let pair;
      for (let i=0;i<ids.length;i++) for (let j=i+1;j<ids.length;j++) {
        if (--budget<0) return;
        swap(ids[i],ids[j]);
        const score=cost();
        swap(ids[i],ids[j]);
        if (score<best) { best=score; pair=[ids[i],ids[j]]; }
      }
      if (!pair) return;
      swap(...pair);
    }
  }

  // Give the validated argument its own horizontal track. Grow the rest of
  // the graph from that track, keeping a supporting experiment on one side
  // and a conflicting result on the other when free slots permit.
  function placeArgument(spine, links, byId, points) {
    const slots = new Map(spine.map((id,x) => [id, {x,y:0}]));
    const occupied = (x,y) => [...slots.values()].some(p => p.x===x && p.y===y);
    for (const [anchor,at] of slots) {
      for (const edge of links) {
        const incoming = edge.to === anchor;
        if (!incoming && edge.from !== anchor) continue;
        const next = incoming ? edge.from : edge.to;
        if (slots.has(next)) continue;
        const step = incoming ? -1 : 1;
        const side = Math.sign(at.y) || (edge.role==='counter' ? 1 : -1);
        // Use the nearest three columns on both sides before pushing a
        // convergent branch farther away from the claim it supports.
        for (let lane=1; !slots.has(next); lane++) {
          for (const x of [at.x+step,at.x,at.x-step]) {
            if (occupied(x,lane) && occupied(x,-lane)) continue;
            const y = occupied(x,lane*side) ? -lane*side : lane*side;
            slots.set(next,{x,y});
            break;
          }
        }
      }
    }
    refineBranches(slots,spine,links);
    const centers = (axis,size,gap) => {
      const maxima = new Map();
      for (const [id,p] of slots) maxima.set(p[axis], Math.max(maxima.get(p[axis]) || 0, byId.get(id)[size]));
      let end = 0;
      const result = new Map();
      for (const [slot,length] of [...maxima].sort(([a],[b]) => a-b)) {
        result.set(slot,end+length/2);
        end+=length+gap;
      }
      return result;
    };
    const columns=centers('x','width',228), rows=centers('y','height',128);
    for (const [id,slot] of slots) {
      const {width,height} = byId.get(id);
      points[id] = {width,height,x:Math.round(columns.get(slot.x)-width/2),y:Math.round(rows.get(slot.y)-height/2)};
    }
  }

  // A chat answer may describe several independent experiments. Keep each
  // weakly connected component together, even when the answer lists all the
  // interventions first and all the outcomes afterwards.
  function computeChatFigureMapLayout(input = {}) {
    const raw = graphParts(input);
    const nodes = raw.nodes.map(node => {
      const units = Array.from(String(node.label || '')).reduce((n,c) => n+(c.charCodeAt(0)<128 ? .56 : 1), 0);
      const width = Math.max(156, Math.min(244, Math.ceil(units * 15) + 36));
      const lines = Math.ceil(units * 15 / (width - 36));
      return {id:node.id, width, height:Math.max(68, 28 + lines * 20)};
    });
    const edges = raw.edges.map(e => ({...e, from:e.from || e.source, to:e.to || e.target}));
    const order = new Map(nodes.map((node, index) => [node.id, index]));
    const byId = new Map(nodes.map(node => [node.id, node]));
    const adjacent = new Map(nodes.map(node => [node.id, new Set()]));
    for (const {from,to} of edges) {
      adjacent.get(from).add(to);
      adjacent.get(to).add(from);
    }
    const layers = directedLayers(nodes, edges, order);
    const visited = new Set(), groups = [];
    for (const node of nodes) {
      if (visited.has(node.id)) continue;
      const ids = new Set([node.id]);
      for (const id of ids) {
        visited.add(id);
        for (const next of adjacent.get(id)) ids.add(next);
      }
      const columns = [...layers].sort(([a],[b]) => a-b).map(([,row]) => row.filter(id => ids.has(id))).filter(row => row.length);
      const links = edges.filter(e => ids.has(e.from));
      const points = Object.create(null);
      const spine = input.spine;
      if (Array.isArray(spine) && spine.length>=2 && spine.length<=12 &&
          new Set(spine).size===spine.length && spine.every((id,i)=>ids.has(id) &&
            (!i || links.some(e=>e.from===spine[i-1] && e.to===id)))) {
        placeArgument(spine, links, byId, points);
      } else if (columns.length > 4) {
        // Preserve the canvas's alternating bands on long causal sequences.
        Object.assign(points, computeMechanismDrawingLayout({nodes:[...ids].map(id => byId.get(id)), edges:links}));
      } else {
        const rowHeight = Math.max(...[...ids].map(id => byId.get(id).height)) + 46;
        const count = Math.max(...columns.map(c => c.length));
        const slot = new Map();
        columns.forEach(c => c.forEach((id,i) => slot.set(id, i + (count-c.length)/2)));
        // Stable barycentric sweeps: align a common origin to its children
        // and a shared outcome to its parents, keeping room for every sibling.
        for (const walk of [columns, [...columns].reverse()]) {
          for (const column of walk) {
            const target = new Map(column.map(id => {
              const neighbours = [...adjacent.get(id)];
              return [id, neighbours.length ? neighbours.reduce((s,n) => s+slot.get(n), 0)/neighbours.length : slot.get(id)];
            }));
            column.sort((a,b) => target.get(a)-target.get(b));
            let previous = -1;
            column.forEach((id,i) => {
              previous = Math.min(count-column.length+i, Math.max(previous+1, target.get(id)));
              slot.set(id, previous);
            });
          }
        }
        let x = 0;
        const gap = Math.min(252, Math.max(174, ...links.map(e => 96+Array.from(e.label || '').length*12)));
        for (const column of columns) {
          const widest = Math.max(...column.map(id => byId.get(id).width));
          for (const id of column) {
            const {width,height} = byId.get(id);
            points[id] = { x:Math.round(x+(widest-width)/2), y:Math.round(slot.get(id)*rowHeight+(rowHeight-46-height)/2), width, height };
          }
          x += widest+gap;
        }
      }
      const boxes = Object.values(points);
      groups.push({points, width:Math.max(...boxes.map(p => p.x+p.width)), height:Math.max(...boxes.map(p => p.y+p.height))});
    }
    // Choose a compact arrangement for the wide board above the evidence
    // table. Prefer one stack if it already fits comfortably at full scale.
    let best = {score:Infinity, positions:{}};
    for (let count = 1; count <= Math.min(3,groups.length); count++) {
      const stacks = Array.from({length:count}, () => ({width:0, height:0, groups:[]}));
      for (const group of groups) {
        const stack = stacks.reduce((a,b) => a.height <= b.height ? a : b);
        stack.groups.push(group);
        stack.height += group.height+56;
        stack.width = Math.max(stack.width,group.width);
      }
      const width = stacks.reduce((w,s) => w+s.width+84, -84);
      const height = Math.max(...stacks.map(s => s.height))-56;
      const score = Math.max(width/1320, height/520, .85);
      if (score >= best.score) continue;
      const positions = Object.create(null);
      let x = MARGIN;
      for (const stack of stacks) {
        let y = MARGIN;
        for (const {points, height} of stack.groups) {
          for (const [id,p] of Object.entries(points)) positions[id] = {...p, x:p.x+x, y:p.y+y};
          y += height+56;
        }
        x += stack.width+84;
      }
      best = {score, positions};
    }
    return best.positions;
  }

  function ports(box, offset) {
    const horizontalOffset = Math.max(-box.width / 3, Math.min(box.width / 3, offset));
    const verticalOffset = Math.max(-box.height / 3, Math.min(box.height / 3, offset));
    const cx = box.x + box.width / 2 + horizontalOffset, cy = box.y + box.height / 2 + verticalOffset;
    return [
      { side: 'left', dir: 0, p: point(box.x, cy), out: point(box.x - PAD, cy) },
      { side: 'right', dir: 0, p: point(box.x + box.width, cy), out: point(box.x + box.width + PAD, cy) },
      { side: 'top', dir: 1, p: point(cx, box.y), out: point(cx, box.y - PAD) },
      { side: 'bottom', dir: 1, p: point(cx, box.y + box.height), out: point(cx, box.y + box.height + PAD) }
    ];
  }

  function constrainedPorts(box, offset, constraint) {
    if (!constraint) return ports(box, offset);
    const port = ports(box, 0).find(p => p.side === constraint.side);
    if (!port) return ports(box, offset);
    const vertical = constraint.side === 'left' || constraint.side === 'right';
    const value = Math.max(0, Math.min(1, constraint.offset));
    if (vertical) port.p.y = port.out.y = box.y + box.height * value;
    else port.p.x = port.out.x = box.x + box.width * value;
    return [port];
  }
  function routePenalty(points, used, maximum = Infinity) {
    let score = (points.length - 2) * 24;
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1], b = points[i], horizontal = a.y === b.y;
      score += distance(a, b);
      if (score >= maximum) return Infinity;
      for (const [c, d] of used) {
        const oldHorizontal = c.y === d.y;
        if (horizontal === oldHorizontal && Math.abs(horizontal ? a.y - c.y : a.x - c.x) < 9) {
          const lo = Math.max(Math.min(horizontal ? a.x : a.y, horizontal ? b.x : b.y), Math.min(horizontal ? c.x : c.y, horizontal ? d.x : d.y));
          const hi = Math.min(Math.max(horizontal ? a.x : a.y, horizontal ? b.x : b.y), Math.max(horizontal ? c.x : c.y, horizontal ? d.x : d.y));
          score += Math.max(0, hi - lo) * 2.5;
        } else if (horizontal !== oldHorizontal) {
          const h1 = horizontal ? a : c, h2 = horizontal ? b : d, v1 = horizontal ? c : a, v2 = horizontal ? d : b;
          if (v1.x > Math.min(h1.x, h2.x) && v1.x < Math.max(h1.x, h2.x) && h1.y > Math.min(v1.y, v2.y) && h1.y < Math.max(v1.y, v2.y)) score += 120;
        }
        // All remaining penalties are nonnegative; an earlier equally good
        // candidate wins the stable ordering, so this route cannot improve it.
        if (score >= maximum) return Infinity;
      }
    }
    return score;
  }

  // Used only when simple elbow/corridor candidates are blocked. A* visits a
  // sparse coordinate grid of obstacle boundaries, not a viewport-sized bitmap.
  function searchPath(start, end, obstacles, bounds) {
    const xs = new Set([start.x, end.x, bounds.left, bounds.right]);
    const ys = new Set([start.y, end.y, bounds.top, bounds.bottom]);
    obstacles.forEach(box => { xs.add(box.x); xs.add(box.x + box.width); ys.add(box.y); ys.add(box.y + box.height); });
    const xv = [...xs].sort((a, b) => a - b), yv = [...ys].sort((a, b) => a - b), nx = xv.length;
    const startId = yv.indexOf(start.y) * nx + xv.indexOf(start.x), endId = yv.indexOf(end.y) * nx + xv.indexOf(end.x);
    const p = id => point(xv[id % nx], yv[Math.floor(id / nx)]);
    const costs = new Float64Array(nx * yv.length * 2).fill(Infinity), previous = new Int32Array(costs.length).fill(-1);
    const heap = [], validity = new Map(), connections = new Map();
    function push(item) { let i = heap.length; heap.push(item); while (i) { const parent = (i - 1) >> 1; if (heap[parent].score <= item.score) break; heap[i] = heap[parent]; i = parent; } heap[i] = item; }
    function pop() { const first = heap[0], last = heap.pop(); if (heap.length) { let i = 0; while (i * 2 + 1 < heap.length) { let child = i * 2 + 1; if (child + 1 < heap.length && heap[child + 1].score < heap[child].score) child++; if (heap[child].score >= last.score) break; heap[i] = heap[child]; i = child; } heap[i] = last; } return first; }
    function valid(id) { if (!validity.has(id)) validity.set(id, !obstacles.some(box => inside(p(id), box))); return validity.get(id); }
    for (let dir = 0; dir < 2; dir++) { costs[startId * 2 + dir] = 0; push({ key: startId * 2 + dir, cost: 0, score: distance(start, end) }); }
    let winner = -1;
    while (heap.length) {
      const current = pop(), id = current.key >> 1, dir = current.key % 2;
      if (current.cost !== costs[current.key]) continue;
      if (id === endId) { winner = current.key; break; }
      const ix = id % nx, iy = Math.floor(id / nx), here = p(id);
      [[ix ? id - 1 : -1, 0], [ix + 1 < nx ? id + 1 : -1, 0], [iy ? id - nx : -1, 1], [iy + 1 < yv.length ? id + nx : -1, 1]].forEach(([next, nextDir]) => {
        if (next < 0 || !valid(next)) return;
        const key = Math.min(id, next) + ':' + Math.max(id, next), there = p(next);
        if (!connections.has(key)) connections.set(key, !obstacles.some(box => segmentHits(here, there, box)));
        if (!connections.get(key)) return;
        const target = next * 2 + nextDir, cost = current.cost + distance(here, there) + (dir === nextDir ? 0 : 24);
        if (cost >= costs[target]) return;
        costs[target] = cost; previous[target] = current.key; push({ key: target, cost, score: cost + distance(there, end) });
      });
    }
    if (winner < 0) return null;
    const result = []; for (let key = winner; key >= 0; key = previous[key]) result.push(p(key >> 1));
    return simplify(result.reverse());
  }

  function edgeText(edge) { return typeof edge.label === 'string' ? edge.label : edge.label && typeof edge.label.value === 'string' ? edge.label.value : ''; }

  function placeLabel(route, edge, boxes, occupied, routes) {
    if (edge.omitLabel === true) {
      if (!route.points.length) return;
      const a = route.points[0], b = route.points[1] || a;
      const center = point((a.x + b.x) / 2, (a.y + b.y) / 2);
      route.label = { ...center, width: 0, height: 0 };
      route.labelBox = { ...route.label }; route.labelAnchor = center; route.labelDetached = false;
      return;
    }
    const evidenceCount = (Array.isArray(edge.evidence) ? edge.evidence : Array.isArray(edge.panelEvidence) ? edge.panelEvidence : []).length;
    const width = finite(edge.labelWidth) && edge.labelWidth > 0 ? edge.labelWidth : Math.min(228, Math.max(88, Array.from(edgeText(edge)).reduce((sum, c) => sum + (c.charCodeAt(0) > 255 ? 13 : 7), 20)));
    const height = finite(edge.labelHeight) && edge.labelHeight > 0 ? edge.labelHeight : 26 + (evidenceCount ? Math.min(3, Math.ceil(evidenceCount / 3)) * 22 : 0);
    if (finite(edge.labelPosition?.x) && finite(edge.labelPosition?.y)) {
      const center = interaction.canvasProjectRoutePoint(route.points, edge.labelPosition);
      if (center) {
        route.label = { ...center, width, height };
        route.labelBox = { x: center.x-width/2, y:center.y-height/2, width, height };
        route.labelAnchor = center; route.labelDetached = false; occupied.push(route.labelBox); return;
      }
    }
    const candidates = [], leaderObstacles = boxes.map(node => grow(node, 5));
    let bestScore = Infinity;
    function propose(anchor, dx, dy) {
      const offsetScore = Math.abs(dx) + Math.abs(dy);
      if (offsetScore >= bestScore) return;
      const center = point(anchor.x + dx, anchor.y + dy), box = { x: center.x - width / 2, y: center.y - height / 2, width, height };
      if (boxes.some(node => overlaps(box, node, 4)) || occupied.some(other => overlaps(box, other, 8))) return;
      if ((dx || dy) && leaderObstacles.some(node => segmentHits(anchor, center, node))) return;
      let crossings = 0;
      const crossingBox = grow(box, 3);
      for (const other of routes) {
        if (other === route) continue;
        for (let i = 1; i < other.points.length; i++) if (segmentHits(other.points[i - 1], other.points[i], crossingBox)) {
          crossings++;
          if (offsetScore + crossings * 400 >= bestScore) return;
        }
      }
      bestScore = offsetScore + crossings * 400;
      candidates.push({ center, box, anchor, score: bestScore });
    }
    // Prefer the main line even when a slightly offset label would score better
    // against another edge. Four pixels suffice between a compact tag and a node.
    for (let i = 1; i < route.points.length; i++) {
      const a = route.points[i - 1], b = route.points[i];
      propose(point((a.x+b.x)/2, (a.y+b.y)/2), 0, 0);
    }
    // A crowded route may need a different anchor to create a free label lane.
    // Final placement below returns to a straight segment midpoint when clear.
    if(!candidates.length)for(let i=1;i<route.points.length;i++){
      const a=route.points[i-1],b=route.points[i];
      [.3,.7].forEach(t=>propose(point(a.x+(b.x-a.x)*t,a.y+(b.y-a.y)*t),0,0));
    }
    for (let i = 1; !candidates.length && i < route.points.length; i++) {
      const a = route.points[i - 1], b = route.points[i], horizontal = a.y === b.y;
      [.5, .3, .7].forEach(t => {
        const anchor = point(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t);
        [0, 1, -1, 2, -2].forEach(step => {
          const offset = step ? Math.sign(step) * ((horizontal ? height : width) / 2 + 18 + (Math.abs(step) - 1) * 40) : 0;
          propose(anchor, horizontal ? 0 : offset, horizontal ? offset : 0);
        });
      });
    }
    const anchor = route.points.length ? route.points[Math.floor(route.points.length / 2)] : point(0, 0);
    if (!candidates.length) for (let ring = 1; ring < 80 && !candidates.length; ring++) {
      [[ring * (width + 24), 0], [-ring * (width + 24), 0], [0, ring * (height + 24)], [0, -ring * (height + 24)]].forEach(([dx, dy]) => propose(anchor, dx, dy));
    }
    // Overlapping manual nodes may obstruct every leader. Keep the label visible
    // outside the graph and mark it detached instead of placing it on a node.
    if (!candidates.length) {
      const right = Math.max(0, ...boxes.map(box => box.x + box.width));
      let box = { x: right + 48, y: occupied.length * (height + 24), width, height };
      while (occupied.some(other => overlaps(box, other, 12))) box.y += height + 24;
      candidates.push({ center: point(box.x + width / 2, box.y + height / 2), box, anchor, score: Infinity, detached: true });
    }
    const chosen = candidates.sort((a, b) => a.score - b.score)[0];
    // When the gap is too short for a tag, route the actual edge through a free
    // label lane. This is one continuous edge, never a separate leader branch.
    if (route.manual && distance(chosen.center, chosen.anchor) > .001) {
      const segment = route.points.slice(1).map((p,i)=>[route.points[i],p]).sort((a,b)=>distance(...b)-distance(...a))[0];
      if (segment) { const [a,b]=segment; chosen.center=point((a.x+b.x)/2,(a.y+b.y)/2);chosen.anchor=chosen.center;chosen.box={x:chosen.center.x-width/2,y:chosen.center.y-height/2,width,height};chosen.detached=false; }
    }
    if (!edge.keepEdgePath && !route.blocked && !route.manual && distance(chosen.center, chosen.anchor) > .001) {
      const start = route.points[0], end = route.points[route.points.length - 1];
      const offsets = { left: [-PAD, 0], right: [PAD, 0], top: [0, -PAD], bottom: [0, PAD] };
      const outward = (p, side) => point(p.x + offsets[side][0], p.y + offsets[side][1]);
      const a = outward(start, route.sourceSide), b = outward(end, route.targetSide);
      // An earlier label can cover a later port's escape point (parallel/self
      // edges). It must not make the endpoint unreachable.
      const obstacles = boxes.map(box => grow(box, 4)).concat(occupied.map(box => grow(box, 4)).filter(box => !inside(a, box) && !inside(b, box)), [grow(chosen.box, 4)]);
      const bounds = { left: Math.min(a.x, b.x, chosen.box.x, ...boxes.map(box => box.x)) - 40,
        right: Math.max(a.x, b.x, chosen.box.x + width, ...boxes.map(box => box.x + box.width)) + 40,
        top: Math.min(a.y, b.y, chosen.box.y, ...boxes.map(box => box.y)) - 40,
        bottom: Math.max(a.y, b.y, chosen.box.y + height, ...boxes.map(box => box.y + box.height)) + 40 };
      const lanes = [
        [point(chosen.box.x - 8, chosen.center.y), point(chosen.box.x + width + 8, chosen.center.y)],
        [point(chosen.center.x, chosen.box.y - 8), point(chosen.center.x, chosen.box.y + height + 8)]
      ].flatMap(pair => [pair, pair.slice().reverse()]).sort((x, y) => distance(a, x[0]) + distance(b, x[1]) - distance(a, y[0]) - distance(b, y[1]));
      for (const [enter, leave] of lanes) {
        const first = searchPath(a, enter, obstacles, bounds), last = searchPath(leave, b, obstacles, bounds);
        if (!first || !last || boxes.some(box => segmentHits(enter, leave, grow(box, 4)))) continue;
        route.points = simplify([start, ...first, ...last, end]);
        route.path = route.points.map((p, i) => `${i ? 'L' : 'M'} ${p.x} ${p.y}`).join(' ');
        chosen.anchor = chosen.center; chosen.detached = false;
        break;
      }
    }
    // A rerouted label lane can merge with adjacent collinear segments. Use the
    // midpoint of a clear final straight segment rather than the old bend anchor.
    const midpoints=route.points.slice(1).map((p,i)=>point((p.x+route.points[i].x)/2,(p.y+route.points[i].y)/2));
    const middle=midpoints.sort((a,b)=>distance(a,chosen.center)-distance(b,chosen.center)).find(center=>{
      const box={x:center.x-width/2,y:center.y-height/2,width,height};
      // Leave both node and label obstacle padding clear for later port escapes.
      return !boxes.some(node=>overlaps(box,node,12))&&!occupied.some(other=>overlaps(box,other,12));
    });
    if(middle){chosen.center=middle;chosen.anchor=middle;chosen.box={x:middle.x-width/2,y:middle.y-height/2,width,height};chosen.detached=false;}
    route.label = { ...chosen.center, width, height };
    route.labelBox = chosen.box; route.labelAnchor = chosen.anchor; route.labelDetached = !!chosen.detached;
    occupied.push(chosen.box);
  }

  /** Routes all graph edges; callers filter the result for story visibility. */
  function routeMechanismDrawingEdges(input = {}) {
    const { nodes, edges } = graphParts(input), positions = computeMechanismDrawingLayout(input);
    const boxes = nodes.map(node => ({ ...positions[node.id], id: node.id })), byId = new Map(boxes.map(box => [box.id, box]));
    const obstacles = boxes.map(box => grow(box, PAD)), portObstacles = boxes.map(box => ({ ...grow(box, 4), id: box.id })), routes = [], used = [], pairs = new Map();
    edges.forEach(edge => { const key = JSON.stringify(endpoints(edge).slice().sort()); if (!pairs.has(key)) pairs.set(key, []); pairs.get(key).push(edge); });
    const bounds = { left: Math.min(0, ...boxes.map(box => box.x)) - 60, right: Math.max(0, ...boxes.map(box => box.x + box.width)) + 60,
      top: Math.min(0, ...boxes.map(box => box.y)) - 60, bottom: Math.max(0, ...boxes.map(box => box.y + box.height)) + 60 };
    edges.forEach(edge => {
      const [from, to] = endpoints(edge), a = byId.get(from), b = byId.get(to), group = pairs.get(JSON.stringify([from, to].sort()));
      const ordinal = group.indexOf(edge), offset = (ordinal - (group.length - 1) / 2) * Math.min(16, 36 / Math.max(1, group.length - 1));
      const startPorts = constrainedPorts(a, offset, edge.sourcePort).filter(port => !portObstacles.some(box => box.id !== from && segmentHits(port.p, port.out, box)));
      const endPorts = constrainedPorts(b, offset, edge.targetPort).filter(port => !portObstacles.some(box => box.id !== to && segmentHits(port.p, port.out, box)));
      const choices = [];
      let bestScore = Infinity;
      function accept(middle, start, end) {
        if (!middle || middle.some(p => !finite(p.x) || !finite(p.y) || obstacles.some(box => inside(p, box)))) return;
        for (let i = 1; i < middle.length; i++) if (obstacles.some(box => segmentHits(middle[i - 1], middle[i], box))) return;
        const points = simplify([start.p, ...middle, end.p]);
        if (from === to && points.length < 4) return;
        const score = routePenalty(points, used, bestScore);
        if (score >= bestScore) return;
        bestScore = score;
        choices.push({ points, sourceSide: start.side, targetSide: end.side, score });
      }
      const portPairs = [];
      if (Array.isArray(edge.waypoints) && edge.waypoints.length) {
        for (const start of startPorts) for (const end of endPorts) {
          // Manual bends describe the full centre line between boundary ports.
          // Keep authored bends fixed; validate actual node interiors, including
          // the source/target, without forcing an extra offset stub.
          const points = simplify([start.p, ...edge.waypoints, end.p]);
          const valid = points.every(p => finite(p.x) && finite(p.y)) && points.slice(1).every((p,i) => !boxes.some(box => segmentHits(points[i],p,box)));
          if (valid) choices.push({points,sourceSide:start.side,targetSide:end.side,score:routePenalty(points,used)});
        }
      }
      else
      startPorts.forEach(start => endPorts.forEach(end => {
        // Unpinned loop ends default to a right-side exit and a top-side return.
        if (from === to && ((!edge.sourcePort && start.side !== 'right') || (!edge.targetPort && end.side !== 'top'))) return;
        portPairs.push({ start, end, score: distance(start.out, end.out) });
        const p = start.out, q = end.out, mx = (p.x + q.x) / 2, my = (p.y + q.y) / 2;
        [[p, point(q.x, p.y), q], [p, point(p.x, q.y), q],
          [p, point(mx, p.y), point(mx, q.y), q], [p, point(p.x, my), point(q.x, my), q],
          [p, point(p.x, bounds.top - ordinal * 18), point(q.x, bounds.top - ordinal * 18), q],
          [p, point(p.x, bounds.bottom + ordinal * 18), point(q.x, bounds.bottom + ordinal * 18), q],
          [p, point(bounds.left - ordinal * 18, p.y), point(bounds.left - ordinal * 18, q.y), q],
          [p, point(bounds.right + ordinal * 18, p.y), point(bounds.right + ordinal * 18, q.y), q]
        ].forEach(points => accept(simplify(points), start, end));
      }));
      if (!choices.length && !edge.waypoints?.length) {
        portPairs.sort((x, y) => x.score - y.score);
        for (const pair of portPairs) {
          accept(searchPath(pair.start.out, pair.end.out, obstacles, bounds), pair.start, pair.end);
          if (choices.length) break;
        }
      }
      const chosen = choices.sort((x, y) => x.score - y.score)[0];
      const route = chosen ? { edgeId: edge.id, points: chosen.points, sourceSide: chosen.sourceSide, targetSide: chosen.targetSide, blocked: false } :
        { edgeId: edge.id, points: [], blocked: true, reason: 'node-overlap-or-no-route' };
      route.path = route.points.map((p, i) => `${i ? 'L' : 'M'} ${p.x} ${p.y}`).join(' ');
      for (let i = 1; i < route.points.length; i++) used.push([route.points[i - 1], route.points[i]]);
      routes.push(route);
    });
    const occupied = [];
    routes.forEach((route, i) => { if (edges[i].waypoints?.length) route.manual = true; placeLabel(route, edges[i], boxes, occupied, routes); });
    return routes;
  }

  return { computeMechanismDrawingLayout, computeChatFigureMapLayout, routeMechanismDrawingEdges };
});
