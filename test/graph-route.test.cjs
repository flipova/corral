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
  assert.match(G.route(0, 0, 200, 40, []), /^M0,0 C/, 'a free way stays a curve');
  const off = G.ports([['a', 'b'], ['a', 'c']], id => ({ a: 0, b: -50, c: 50 })[id], 40);
  assert.ok(off.get(0)[0] < off.get(1)[0], 'the upper target leaves from the upper part of the port');
});

test('a wire through reserved slots runs straight inside each slot and curves only in the gaps', () => {
  const d = G.through(0, 10, [[100, 50, 80], [300, 50, 80]], 500, 20);
  const pts = [...d.matchAll(/[MLC]([^MLC]+)/g)].map(m => m[1].trim().split(' ').pop().split(',').map(Number));
  assert.deepEqual(pts, [[0, 10], [100, 50], [180, 50], [300, 50], [380, 50], [500, 20]]);
  // the runs are straight lines
  assert.match(d, /L180,50/);
  assert.match(d, /L380,50/);
});
