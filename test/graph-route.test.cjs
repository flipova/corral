'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const G = require('../media/graph.js');

test('the layered order removes the crossings of a crossed graph', () => {
  // a→d, b→c, c→e, d→f laid out in the given order crosses; the layered order must not
  const ids = ['a', 'b', 'c', 'd', 'e', 'f'];
  const edges = [['a', 'd'], ['b', 'c'], ['c', 'f'], ['d', 'e']];
  const { order } = G.layers(ids, edges);
  const at = (id, side) => { const l = order.findIndex(col => col.includes(id)); return [l * 100 + (side === 'out' ? 50 : 0), order[l].indexOf(id) * 60]; };
  assert.equal(G.crossings(edges, at), 0);
});

test('a wire goes around the boxes in its way, and two wires from one port are spread', () => {
  const d = G.route(0, 50, 300, 50, [[100, 20, 200, 80]]);
  const ys = [...d.matchAll(/L[-\d.]+,([-\d.]+)/g)].map(m => +m[1]);
  assert.ok(ys.some(y => y < 20 || y > 80), 'the route leaves the band of the box');
  const free = G.route(0, 0, 200, 40, []);
  assert.doesNotMatch(free, /C/, 'no bezier curve: every wire has the same look');
  assert.match(free, /^M0,0 L/, 'a free way is one elbow with rounded corners');
  assert.equal(G.route(0, 10, 200, 10, []), 'M0,10 L200,10', 'aligned ends: a straight line');
  const off = G.ports([['a', 'b'], ['a', 'c']], id => ({ a: 0, b: -50, c: 50 })[id], 40);
  assert.ok(off.get(0)[0] < off.get(1)[0], 'the upper target leaves from the upper part of the port');
});

test('a wire through reserved slots runs straight inside each slot and turns with rounded elbows in the gaps', () => {
  const d = G.through(0, 10, [[100, 50, 80], [300, 50, 80]], 500, 20);
  assert.doesNotMatch(d, /C/);
  assert.match(d, /^M0,10 /);
  assert.match(d, /L500,20$/);
  // through the slots the wire is one straight run at their height, from before the first to after the last
  const run = /(\d+),50 L(\d+),50/.exec(d);
  assert.ok(run && +run[1] <= 100 && +run[2] >= 380, d);
});

/** A pipeline as the plugin draws it: tracks one after the other, their lanes side by side, security, then the deliveries. */
function pipeline(tracks, security = 4) {
  const nodes = [{ id: 'trigger', group: 'trigger', kind: 'trigger', label: 't' }], groups = [{ id: 'trigger', label: '' }], edges = [];
  let last = ['trigger'];
  const job = (id, n, from) => { groups.push({ id, label: id }); let prev = from; for (let i = 0; i < n; i++) { const s = id + '/' + i; nodes.push({ id: s, group: id, kind: i % 3 === 1 ? 'skip' : 'step', label: 's' + i }); for (const p of prev) edges.push([p, s]); prev = [s]; } return prev; };
  for (const [i, lanes] of tracks.entries()) last = lanes.flatMap((n, k) => job('t' + i + '.' + k, n, last));
  if (security) last = job('sec', security, last);
  for (const [i, lanes] of tracks.entries()) last = lanes.flatMap((n, k) => job('d' + i + '.' + k, 1, last));
  nodes.push({ id: 'end', group: 'end', kind: 'end', label: 'e' }); groups.push({ id: 'end', label: '' }); for (const p of last) edges.push([p, 'end']);
  return { nodes, edges, groups };
}
const clean = (g, o) => {
  const f = G.flow(g, o), size = Object.entries(f.pos).map(([id, [x, y]]) => ({ id, x, y, w: G.FLOW.W, h: G.FLOW.H }));
  const a = G.faults(f.wires.filter(w => w.kind === 'job'), f.jobs), b = G.faults(f.wires.filter(w => w.kind === 'step'), size);
  return { f, faults: [...a.crossings, ...a.over, ...b.crossings, ...b.over] };
};

test('a pipeline is laid out without a link over another or over a job, whatever its shape, its size and the window', () => {
  let seed = 7; const rnd = n => (seed = (seed * 1103515245 + 12345) % 2147483648) % n;
  const shapes = [[[10], [1], [1], [1, 1, 1, 1]], [[10], [8, 8]], [[1]], [[12, 3, 1]]];
  for (let i = 0; i < 60; i++) shapes.push(Array.from({ length: 1 + rnd(5) }, () => Array.from({ length: 1 + rnd(6) }, () => 1 + rnd(12))));
  for (const [i, shape] of shapes.entries()) for (const [width, height] of [[1360, 680], [800, 600], [360, 700]]) {
    const g = pipeline(shape, rnd(6));
    const { f, faults } = clean(g, { width, height, hideSkipped: i % 3 === 0, folded: new Set(i % 4 === 0 ? ['t0.0'] : []) });
    assert.deepEqual(faults, [], JSON.stringify(shape) + ' ' + width);
    // jobs do not overlap either
    for (const a of f.jobs) for (const b of f.jobs) if (a.id < b.id) assert.ok(a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y, a.id + ' over ' + b.id);
  }
});

test('the pipeline uses the window: more rows when it is narrow, and larger than one long line', () => {
  const g = pipeline([[10], [1], [1], [1, 1, 1, 1]]);
  const wide = G.flow(g, { width: 1360, height: 680 }), narrow = G.flow(g, { width: 500, height: 900 });
  assert.ok(narrow.rows > wide.rows);
  assert.ok(Math.min(1360 / wide.width, 680 / wide.height) > 0.8, 'the ten jobs stay readable');
});

test('folding, hiding, and links the order already says', () => {
  const g = pipeline([[6], [2]]);
  g.edges.push(['t0.0/5', 'sec/0']); // t0 → sec beside t0 → t1 → sec
  const f = G.flow(g, { folded: new Set(['t0.0']), hideSkipped: true });
  assert.ok(!f.wires.some(w => w.id === 't0.0>sec'));
  const job = id => f.jobs.find(j => j.id === id);
  assert.deepEqual([job('t0.0').folded, job('t0.0').steps, job('t0.0').count, f.cards['fold/t0.0'].count], [true, ['fold/t0.0'], 6, 6]);
  assert.deepEqual(job('sec').steps, ['sec/0', 'sec/2', 'sec/3']); assert.equal(job('sec').hidden, 1);
  assert.ok(f.wires.some(w => w.id === 'sec/0>sec/2'), 'the chain goes on over the hidden step');
  // a job made of skipped steps only keeps them: it is still a place of the pipeline
  const only = G.flow({ nodes: [{ id: 'a', group: 'g', kind: 'skip', label: 'a' }], edges: [], groups: [{ id: 'g', label: 'g' }] }, { hideSkipped: true });
  assert.deepEqual(only.jobs[0].steps, ['a']);
});

test('a link that skips a level keeps out of the jobs of that level', () => {
  const nodes = ['a', 'b', 'c', 'd', 'e'].map(id => ({ id, group: id, kind: 'step', label: id })), groups = nodes.map(n => ({ id: n.id, label: n.id }));
  const { f, faults } = clean({ nodes, groups, edges: [['a', 'b'], ['b', 'c'], ['a', 'd'], ['d', 'e'], ['c', 'e']] }, { width: 1200, height: 600 });
  assert.equal(f.wires.length, 5); assert.deepEqual(faults, []);
});
