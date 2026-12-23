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
