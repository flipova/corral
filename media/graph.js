'use strict';
const CorralGraph = (() => {
  const reads = {
    diagnostics: 'Git diagnostics', inventory: 'Project files', inspectCI: 'CI contract',
    issues: 'Open issues', pullRequests: 'Pull requests', pipelines: 'Recent runs',
    releases: 'Releases', activity: 'Recent activity', scanSecrets: 'Credential scan'
  };
  const labels = {
    ...reads, task: 'Manual task', createIssue: 'New issue', switchBranch: 'Switch branch',
    sync: 'Synchronize', publish: 'Publish branch', review: 'Open pull request',
    runTask: 'Local task', dispatch: 'Run workflow', generateWorkflow: 'Workflow preview',
    docs: 'Documentation', backup: 'Git backup',
    calculateVersion: 'Next version', syncManifests: 'Manifest preview',
    flowCommand: 'Corral command', prepareDelivery: 'Prepare delivery (GitHub)', createRelease: 'Draft release', publishRelease: 'Publish release'
  };
  function order(nodes) {
    if (!Array.isArray(nodes) || nodes.length > 100) throw Error('Maximum 100 steps.');
    const ids = new Set();
    for (const n of nodes) {
      if (!n || !Number.isSafeInteger(n.id) || n.id < 1 || ids.has(n.id) ||
          !Object.hasOwn(labels,n.kind) || typeof n.kind !== 'string' ||
          typeof n.title !== 'string' || n.title.length > 80 ||
          typeof n.notes !== 'string' || n.notes.length > 2000 ||
          (n.command !== undefined && (n.kind !== 'flowCommand' || typeof n.command !== 'string' || n.command.length > 500)) ||
          typeof n.done !== 'boolean' || !Array.isArray(n.after) ||
          new Set(n.after).size !== n.after.length || n.after.length > nodes.length ||
          ![n.x,n.y].every(v => Number.isInteger(v) && v >= 0 && v <= 20000))
        throw Error('Invalid step.');
      ids.add(n.id);
    }
    const result = [], seen = new Set();
    while (result.length < nodes.length) {
      const next = nodes.find(n => !seen.has(n.id) && n.after.every(id => seen.has(id)));
      if (!next) throw Error('Connections must reference existing steps and cannot form loops.');
      result.push(next);
      seen.add(next.id);
    }
    return result;
  }
  function template(kinds) {
    return kinds.map((kind,i) => ({ id:i+1, kind, title:labels[kind], notes:'', done:false,
      x:30+240*(i%3), y:30+140*Math.floor(i/3), after:i ? [i] : [] }));
  }
  const ready = (nodes,n) => n.after.every(id => nodes.some(p => p.id===id && p.done));
  function normalize(nodes) {
    for (const n of order(nodes)) if (!ready(nodes,n)) n.done = false;
    return nodes;
  }
  // The host uses the same conservative list: no flags that can change repository state.
  function readOnlyCommand(line) {
    return /^(?:corral\s+)?(?:conform|branch\s+list|release\s+info|docs\s+list|docs\s+fields\s+--ref\s+[A-Za-z0-9._-]+)$/.test(String(line || '').trim());
  }
  function batch(nodes, { delivery = false } = {}) {
    const plan = structuredClone(nodes);
    return order(plan).filter(n => {
      if (n.done || !(Object.hasOwn(reads,n.kind) || (n.kind === 'flowCommand' && readOnlyCommand(n.command)) || (delivery && n.kind === 'prepareDelivery')) || !ready(plan,n)) return false;
      n.done = true;
      return true;
    });
  }
  /**
   * Layered layout (Sugiyama): a node's layer is its longest path from a start; inside a layer, nodes are ordered by
   * the mean position of their neighbours, sweeping down and up, which removes most crossings. `fixed` keeps the
   * group of a node together when given (groupOf). Returns { layer: {id: n}, order: [[ids of layer 0], …] }.
   */
  function layers(ids, edges, { groupOf = null, sweeps = 8 } = {}) {
    const inc = new Map(ids.map(id => [id, []])), out = new Map(ids.map(id => [id, []]));
    for (const [a, b] of edges) if (inc.has(b) && out.has(a)) { inc.get(b).push(a); out.get(a).push(b); }
    const layer = {}, seen = new Set();
    const L = id => { if (layer[id] !== undefined) return layer[id]; if (seen.has(id)) return 0; seen.add(id); layer[id] = Math.max(-1, ...inc.get(id).map(L)) + 1; return layer[id]; };
    ids.forEach(L);
    const order = [];
    for (const id of ids) (order[layer[id]] ||= []).push(id);
    for (let i = 0; i < order.length; i++) order[i] ||= [];
    const pos = () => { const m = {}; order.forEach(l => l.forEach((id, i) => { m[id] = i; })); return m; };
    const key = (id, p, nb) => { const ns = nb.get(id).filter(x => p[x] !== undefined); return ns.length ? ns.reduce((s, x) => s + p[x], 0) / ns.length : p[id]; };
    for (let k = 0; k < sweeps; k++) {
      const down = k % 2 === 0;
      const range = down ? order.map((_, i) => i).slice(1) : order.map((_, i) => i).reverse().slice(1);
      for (const i of range) {
        const p = pos();
        const nb = down ? inc : out;
        const g = groupOf ? id => groupOf(id) : null;
        order[i].sort((a, b) => (g && g(a) !== g(b) ? groupRank(g(a), p, order, g) - groupRank(g(b), p, order, g) : key(a, p, nb) - key(b, p, nb)));
      }
    }
    return { layer, order };
  }
  const groupRank = (g, p, order, groupOf) => { let s = 0, n = 0; for (const l of order) for (const id of l) if (groupOf(id) === g) { s += p[id]; n++; } return n ? s / n : 0; };
  /**
   * Port offsets: the wires leaving (or entering) one node are spread along its side, in the order of the other end,
   * so that two wires never share a port and do not cross right at the node. Returns Map(edgeIndex → [dyOut, dyIn]).
   */
  function ports(edges, y, height) {
    const res = new Map(edges.map((_, i) => [i, [0, 0]]));
    const spread = (list, side) => {
      const n = list.length; if (n < 2) return;
      const gap = Math.min(10, (height - 14) / (n - 1));
      list.forEach((i, k) => { res.get(i)[side] = (k - (n - 1) / 2) * gap; });
    };
    const bySrc = new Map(), byDst = new Map();
    edges.forEach(([a, b], i) => { (bySrc.get(a) || bySrc.set(a, []).get(a)).push(i); (byDst.get(b) || byDst.set(b, []).get(b)).push(i); });
    for (const list of bySrc.values()) spread(list.sort((i, j) => y(edges[i][1]) - y(edges[j][1])), 0);
    for (const list of byDst.values()) spread(list.sort((i, j) => y(edges[i][0]) - y(edges[j][0])), 1);
    return res;
  }
  /**
   * The path of one wire from (x1, y1) to (x2, y2) that keeps out of the boxes [x0, y0, x1, y1] it would cross. Every
   * wire has the same look: straight runs joined by rounded corners (never a mix of curves and lines). When the way is
   * free it is one elbow in the middle of the gap; else it runs along a free horizontal channel above or below the
   * boxes in its way. `lane` shifts the elbow or the channel so that wires sharing it run side by side.
   */
  const R = 8;
  function route(x1, y1, x2, y2, boxes = [], lane = 0) {
    const lo = Math.min(x1, x2), hi = Math.max(x1, x2);
    const between = boxes.filter(b => b[2] > lo + 4 && b[0] < hi - 4);
    const hits = yy => between.some(b => yy > b[1] - 2 && yy < b[3] + 2);
    const top = Math.min(y1, y2), bot = Math.max(y1, y2);
    if (x2 > x1 + 16 && !between.some(b => b[3] > top - 2 && b[1] < bot + 2)) {
      if (Math.abs(y2 - y1) < 1) return `M${x1},${y1} L${x2},${y2}`;
      const mx = Math.round(x1 + (x2 - x1) / 2 + (lane % 3 - 1) * 6);
      return rounded([[x1, y1], [mx, y1], [mx, y2], [x2, y2]], R);
    }
    const above = Math.min(...between.map(b => b[1]), top) - 12 - lane * 8;
    const below = Math.max(...between.map(b => b[3]), bot) + 12 + lane * 8;
    let cy = Math.abs(above - (y1 + y2) / 2) <= Math.abs(below - (y1 + y2) / 2) ? above : below;
    if (hits(cy)) cy = cy === above ? below : above;
    const ox = x1 + 10 + lane * 6, ix = x2 - 10 - lane * 6;
    return rounded([[x1, y1], [ox, y1], [ox, cy], [ix, cy], [ix, y2], [x2, y2]], R);
  }
  /**
   * The path of a wire that crosses columns through free slots its plugin reserved: `slots` are [x, y, width], each a
   * horizontal run left free between the boxes of a column. Between two runs (and the ends) the wire turns with one
   * elbow in the gap between columns, so it never goes over a box; the same rounded corners as every other wire.
   */
  function through(x1, y1, slots, x2, y2) {
    const pts = [[x1, y1]];
    let [px, py] = [x1, y1];
    const step = (x, y) => { if (Math.abs(y - py) >= 1) { const mx = Math.round(px + (x - px) / 2); pts.push([mx, py], [mx, y]); } pts.push([x, y]); };
    for (const [x, y, w] of slots) { step(x, y); pts.push([x + w, y]); [px, py] = [x + w, y]; }
    step(x2, y2);
    // collinear points add nothing
    const clean = pts.filter((p, i) => i === 0 || i === pts.length - 1 || !((pts[i - 1][0] === p[0] && pts[i + 1][0] === p[0]) || (pts[i - 1][1] === p[1] && pts[i + 1][1] === p[1])));
    return rounded(clean, R);
  }
  function rounded(pts, r) {
    let d = `M${pts[0][0]},${pts[0][1]}`;
    for (let i = 1; i < pts.length - 1; i++) {
      const [px, py] = pts[i - 1], [x, y] = pts[i], [nx, ny] = pts[i + 1];
      const a = Math.min(r, Math.hypot(x - px, y - py) / 2), b = Math.min(r, Math.hypot(nx - x, ny - y) / 2);
      const ux = Math.sign(x - px), uy = Math.sign(y - py), vx = Math.sign(nx - x), vy = Math.sign(ny - y);
      d += ` L${x - ux * a},${y - uy * a} Q${x},${y} ${x + vx * b},${y + vy * b}`;
    }
    const last = pts[pts.length - 1];
    return d + ` L${last[0]},${last[1]}`;
  }
  /** How many pairs of straight segments cross: what the tests use to compare layouts. */
  function crossings(edges, at) {
    let n = 0;
    const seg = edges.map(([a, b]) => [at(a, 'out'), at(b, 'in')]);
    const ccw = (A, B, C) => (C[1] - A[1]) * (B[0] - A[0]) > (B[1] - A[1]) * (C[0] - A[0]);
    for (let i = 0; i < seg.length; i++) for (let j = i + 1; j < seg.length; j++) {
      const [A, B] = seg[i], [C, D] = seg[j];
      if (edges[i][0] === edges[j][0] || edges[i][1] === edges[j][1] || edges[i][1] === edges[j][0] || edges[i][0] === edges[j][1]) continue;
      if (ccw(A, C, D) !== ccw(B, C, D) && ccw(A, B, C) !== ccw(A, B, D)) n++;
    }
    return n;
  }
  return { reads, labels, order, template, ready, normalize, batch, readOnlyCommand, layers, ports, route, through, rounded, crossings };
})();
if (typeof module !== 'undefined') module.exports = CorralGraph;
