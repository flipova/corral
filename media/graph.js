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
    flowCommand: 'Corral command', prepareDelivery: 'Prepare delivery', createRelease: 'Draft release', publishRelease: 'Publish release'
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
  /**
   * The layout of a pipeline: jobs (the labelled groups, each a chain of steps) placed as a text is, level after level
   * from left to right, on as many rows as the window asks for; the jobs of one level, which run side by side, are
   * stacked. A wire goes from job to job, through room kept free for it: the gap between two columns, or the channel
   * under a row when the next level starts a new one. Wires that go to the same places share one line, so nothing
   * crosses and nothing runs over a job. Transitive links (a → c beside a → b → c) are left out: the order says them.
   *
   * folded: ids of the jobs shown as one card; hideSkipped: skipped steps left out (a job keeps at least its own).
   * width, height: the room there is; the wrapping that gives the largest scale is kept.
   * Returns { pos, jobs: [{ id, label, x, y, w, h, frame, folded, steps, count, level }], wires: [{ id, from, to, kind,
   * d, points }], cards: { id: { label, sub, job } }, width, height }. from and to are step ids (kind step) or job ids.
   */
  const FLOW = { W: 150, H: 40, GX: 30, GY: 24, PAD: 14, HEAD: 24, JY: 14, GAP: 40, ROW: 48, LANE: 8 };
  function flow({ nodes, edges, groups }, { folded = new Set(), hideSkipped = false, width = 1200, height = 700 } = {}) {
    const { W, H, GX, GY, PAD, HEAD, JY, GAP, ROW, LANE } = FLOW;
    const of = new Map(nodes.map(n => [n.id, n.group]));
    const jobs = groups.map(g => ({ id: g.id, label: g.label, frame: !!g.label, all: nodes.filter(n => n.group === g.id) })).filter(j => j.all.length);
    const byId = new Map(jobs.map(j => [j.id, j]));
    const cards = {};
    for (const j of jobs) {
      const inside = edges.filter(([a, b]) => of.get(a) === j.id && of.get(b) === j.id);
      const rank = layers(j.all.map(n => n.id), inside, { sweeps: 0 }).layer;
      j.all = j.all.map((n, i) => [n, i]).sort((a, b) => rank[a[0].id] - rank[b[0].id] || a[1] - b[1]).map(x => x[0]);
      const kept = hideSkipped ? j.all.filter(n => n.kind !== 'skip') : j.all;
      const shown = kept.length ? kept : j.all;
      j.count = j.all.length; j.hidden = j.all.length - shown.length;
      j.folded = j.frame && j.all.length > 1 && folded.has(j.id);
      if (j.folded) { const id = 'fold/' + j.id; cards[id] = { job: j.id, count: j.count, sub: j.all[0].label + ' → ' + j.all[j.all.length - 1].label }; j.steps = [id]; } else j.steps = shown.map(n => n.id);
    }
    // links from job to job, without the ones the order already says
    const next = new Map(jobs.map(j => [j.id, new Set()]));
    for (const [a, b] of edges) { const x = of.get(a), y = of.get(b); if (x !== y && next.has(x) && next.has(y)) next.get(x).add(y); }
    const reach = (from, to, skip) => { const seen = new Set([from]), todo = [from]; while (todo.length) { const x = todo.pop(); for (const y of next.get(x)) { if (x === from && y === skip) continue; if (y === to) return true; if (!seen.has(y)) { seen.add(y); todo.push(y); } } } return false; };
    const links = [...next].flatMap(([a, l]) => [...l].filter(b => !reach(a, b, b)).map(b => [a, b]));
    const { layer } = layers(jobs.map(j => j.id), links, { sweeps: 0 });
    // a link over several levels goes through a slot of each level it passes
    const cols = [], hops = [];
    for (const j of jobs) (cols[layer[j.id]] ||= []).push(j.id);
    const chains = links.map(([a, b]) => { const path = [a]; for (let l = layer[a] + 1; l < layer[b]; l++) { const id = '~' + a + '>' + b + '@' + l; (cols[l] ||= []).push(id); path.push(id); } path.push(b); for (let i = 1; i < path.length; i++) hops.push([path[i - 1], path[i]]); return { from: a, to: b, path }; });
    const into = id => hops.filter(h => h[1] === id).map(h => h[0]), outof = id => hops.filter(h => h[0] === id).map(h => h[1]);
    for (let s = 0; s < 8; s++) {
      const order = s % 2 ? [...cols.keys()].reverse() : [...cols.keys()];
      for (const l of order) {
        const at = new Map(cols.flatMap(c => c.map((id, i) => [id, i - (c.length - 1) / 2])));
        const mean = id => { const n = s % 2 ? outof(id) : into(id); return n.length ? n.reduce((x, y) => x + at.get(y), 0) / n.length : at.get(id); };
        const m = new Map(cols[l].map(id => [id, mean(id)]));
        cols[l] = cols[l].map((id, i) => [id, i]).sort((a, b) => m.get(a[0]) - m.get(b[0]) || a[1] - b[1]).map(x => x[0]);
      }
    }
    // the bundles between two levels: the targets fed by the very same jobs share one line
    const bundles = cols.map((c, l) => { const by = new Map(); if (l) for (const id of c) { const from = into(id); if (from.length) { const k = from.slice().sort().join('\n'); (by.get(k) || by.set(k, { from, to: [] }).get(k)).to.push(id); } } return [...by.values()]; });
    const size = (id, per) => { const j = byId.get(id); if (!j) return [0, 10]; if (!j.frame) return [W, H]; const n = j.steps.length, p = per.get(id) || per.all, c = Math.min(n, p), lines = Math.ceil(n / p); return [c * W + (c - 1) * GX + PAD * 2, HEAD + lines * H + (lines - 1) * GY + PAD]; };
    const most = Math.max(1, ...jobs.map(j => j.steps.length));
    const plan = (per, limit) => {
      const col = cols.map((c, l) => { const s = c.map(id => size(id, per)); return { ids: c, sizes: s, w: Math.max(...s.map(x => x[0])), h: s.reduce((n, x) => n + x[1], 0) + (c.length - 1) * JY, gap: GAP + Math.max(0, bundles[l].length - 1) * LANE }; });
      const rows = []; let row = null;
      for (const c of col) { if (!row || (row.cols.length && row.w + c.gap + c.w > limit)) rows.push(row = { cols: [], w: 0, h: 0 }); row.w += (row.cols.length ? c.gap : 0) + c.w; row.h = Math.max(row.h, c.h); row.cols.push(c); }
      const turns = rows.slice(1).map(r => ROW + Math.max(0, bundles[cols.indexOf(r.cols[0].ids)].length - 1) * LANE);
      return { rows, turns, w: Math.max(...rows.map(r => r.w)) + (rows.length > 1 ? 60 : 0), h: rows.reduce((n, r) => n + r.h, 0) + turns.reduce((a, b) => a + b, 0) };
    };
    /** Steps per line, for every job (`all`) and for the ones that take more. */
    const perLine = (all, own = []) => Object.assign(new Map(own), { all });
    const tryAll = (per, best) => {
      const w = plan(per, Infinity).rows[0].cols;
      const limits = new Set([Infinity]);
      for (let i = 0; i < w.length; i++) { let n = 0; for (let k = i; k < w.length; k++) { n += (k > i ? w[k].gap : 0) + w[k].w; limits.add(n); } }
      const lines = jobs.reduce((n, j) => n + Math.ceil(j.steps.length / (per.get(j.id) || per.all)) - 1, 0);
      for (const limit of limits) {
        const p = plan(per, limit);
        // the largest scale wins; for nearly the same one, fewer turns of the eye
        const score = Math.min(1.25, width / p.w, height / p.h) * (1 - 0.015 * (p.rows.length - 1) - 0.01 * lines);
        if (!best || score > best.score + 1e-9) best = { ...p, per, score };
      }
      return best;
    };
    let best = null;
    for (let n = 1; n <= most; n++) best = tryAll(perLine(n), best);
    // a job takes a longer line when there is room for it
    for (const j of jobs) for (let n = j.steps.length; n > best.per.all; n--) { const b = tryAll(perLine(best.per.all, [...best.per, [j.id, n]]), best); if (b !== best) { best = b; break; } }
    const box = new Map(), pos = {}, rowOf = new Map();
    let y = 0;
    best.rows.forEach((r, ri) => {
      let x = 0;
      r.y = y;
      r.cols.forEach((c, ci) => {
        if (ci) x += c.gap;
        c.x = x; let cy = y + (r.h - c.h) / 2;
        c.ids.forEach((id, i) => { const [w, h] = c.sizes[i]; box.set(id, { x, y: cy, w: byId.has(id) ? w : c.w, h }); rowOf.set(id, ri); cy += h + JY; });
        x += c.w;
      });
      r.right = x;
      y += r.h + (best.turns[ri] || 0);
    });
    const wires = [];
    const put = (id, from, to, kind, points) => { const p = points.filter((q, i) => i === 0 || Math.abs(q[0] - points[i - 1][0]) > .5 || Math.abs(q[1] - points[i - 1][1]) > .5); const clean = p.filter((q, i) => i === 0 || i === p.length - 1 || !((p[i - 1][0] === q[0] && p[i + 1][0] === q[0]) || (p[i - 1][1] === q[1] && p[i + 1][1] === q[1]))); wires.push({ id, from, to, kind, points: clean, d: rounded(clean, 8) }); };
    for (const j of jobs) {
      const b = box.get(j.id); Object.assign(j, b, { level: layer[j.id] });
      const line = best.per.get(j.id) || best.per.all;
      j.steps.forEach((id, i) => { pos[id] = j.frame ? [b.x + PAD + (i % line) * (W + GX), b.y + HEAD + Math.floor(i / line) * (H + GY)] : [b.x, b.y]; });
      for (let i = 1; i < j.steps.length; i++) {
        const [x1, y1] = pos[j.steps[i - 1]], [x2, y2] = pos[j.steps[i]], a = [x1 + W, y1 + H / 2], z = [x2, y2 + H / 2];
        put(j.steps[i - 1] + '>' + j.steps[i], j.steps[i - 1], j.steps[i], 'step', y1 === y2 ? [a, z] : [a, [a[0] + 7, a[1]], [a[0] + 7, y1 + H + GY / 2], [z[0] - 7, y1 + H + GY / 2], [z[0] - 7, z[1]], z]);
      }
    }
    // each hop: out of the job, along the line of its bundle, into the next one
    const run = new Map();
    cols.forEach((c, l) => bundles[l].forEach((bu, k) => {
      const ri = rowOf.get(c[0]), r = best.rows[ri], turn = r.cols[0].ids === c;
      for (const from of bu.from) {
        const mine = bundles[l].filter(o => o.from.includes(from)), shift = (mine.indexOf(bu) - (mine.length - 1) / 2) * LANE;
        const a = box.get(from), start = [a.x + a.w, a.y + a.h / 2 + shift];
        for (const to of bu.to) {
          const z = box.get(to), end = [z.x, z.y + z.h / 2];
          if (turn && l) { const up = best.rows[ri - 1], right = up.right + 16 + k * LANE, ch = up.y + up.h + best.turns[ri - 1] / 2 + (k - (bundles[l].length - 1) / 2) * LANE, left = -24 - k * LANE; run.set(from + '>' + to, [start, [right, start[1]], [right, ch], [left, ch], [left, end[1]], end]); } else { const bx = box.get(c[0]).x - 20 - (bundles[l].length - 1 - k) * LANE; run.set(from + '>' + to, [start, [bx, start[1]], [bx, end[1]], end]); }
        }
      }
    }));
    for (const c of chains) put(c.from + '>' + c.to, c.from, c.to, 'job', c.path.slice(1).flatMap((id, i) => run.get(c.path[i] + '>' + id)));
    return { pos, jobs: jobs.map(({ all, ...j }) => ({ ...j, members: all.map(n => n.id) })), wires, cards, width: best.w, height: best.h, rows: best.rows.length, per: best.per.all };
  }
  /** What is wrong in a drawing: { crossings, over }: wires that cut each other, wires that run over a box that is not theirs. */
  function faults(wires, boxes) {
    const seg = wires.flatMap((w, i) => w.points.slice(1).map((p, k) => ({ i, w, a: w.points[k], b: p, v: w.points[k][0] === p[0] })));
    const crossings = [], over = [], linked = new Set(wires.map(w => w.from + '\n' + w.to));
    for (let i = 0; i < seg.length; i++) for (let j = i + 1; j < seg.length; j++) {
      const s = seg[i], t = seg[j];
      if (s.i === t.i || s.v === t.v) continue;
      const v = s.v ? s : t, h = s.v ? t : s, x = v.a[0], y = h.a[1];
      // a real cut: both go on beyond the point (a branch leaving a shared line is not one, nor the line shared by jobs
      // that all feed the same ones)
      if (x > Math.min(h.a[0], h.b[0]) + 1 && x < Math.max(h.a[0], h.b[0]) - 1 && y > Math.min(v.a[1], v.b[1]) + 1 && y < Math.max(v.a[1], v.b[1]) - 1 && s.w.from !== t.w.from && s.w.to !== t.w.to && !(linked.has(s.w.from + '\n' + t.w.to) && linked.has(t.w.from + '\n' + s.w.to))) crossings.push([s.w.id, t.w.id]);
    }
    for (const s of seg) for (const b of boxes) {
      if (b.id === s.w.from || b.id === s.w.to) continue;
      const [x0, x1] = [Math.min(s.a[0], s.b[0]), Math.max(s.a[0], s.b[0])], [y0, y1] = [Math.min(s.a[1], s.b[1]), Math.max(s.a[1], s.b[1])];
      if (x1 > b.x + 1 && x0 < b.x + b.w - 1 && y1 > b.y + 1 && y0 < b.y + b.h - 1) over.push([s.w.id, b.id]);
    }
    return { crossings, over };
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
  return { reads, labels, order, template, ready, normalize, batch, readOnlyCommand, layers, ports, route, through, rounded, crossings, flow, faults, FLOW };
})();
if (typeof module !== 'undefined') module.exports = CorralGraph;
