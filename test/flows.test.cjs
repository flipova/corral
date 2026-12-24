const test = require('node:test');
const assert = require('node:assert/strict');
const G = require('../media/graph.js');

test('checks follow dependencies and stop at manual or write actions', () => {
  const nodes = G.template(['inventory','diagnostics','task','issues','publish','releases']);
  nodes.reverse();
  assert.deepEqual(G.batch(nodes).map(n=>n.id), [1,2]);
  assert.ok(nodes.every(n=>!n.done));
  for (const n of nodes) n.done = n.id <= 3;
  assert.deepEqual(G.batch(nodes).map(n=>n.id), [4]);
});

test('reopening a prerequisite resets dependent work only', () => {
  const nodes = G.template(['task','task','issues','review']);
  nodes[1].after = [];
  nodes[2].after = [1,2];
  for (const n of nodes) n.done = true;
  nodes[0].done = false;
  assert.deepEqual(G.normalize(nodes).map(n=>n.done), [false,true,false,false]);
});

test('reject malformed graphs and unregistered commands', () => {
  for (const change of [{after:[2]}, {after:[3]}, {id:2}, {x:Infinity}, {kind:'constructor'}, {kind:'saveFlow'}]) {
    const nodes = G.template(['task','issues']);
    Object.assign(nodes[0],change);
    assert.throws(()=>G.order(nodes));
  }
});

test('the explicit automation plan includes gated delivery but stops at manual actions', () => {
  const nodes=G.template(['inventory','scanSecrets','prepareDelivery','pipelines','createRelease','releases']);
  assert.deepEqual(G.batch(nodes).map(n=>n.id),[1,2]);
  assert.deepEqual(G.batch(nodes,{delivery:true}).map(n=>n.id),[1,2,3,4]);
});

test('read-only Corral commands can run automatically; write or scoped overrides are not automatic', () => {
  const nodes=G.template(['flowCommand','flowCommand','flowCommand']);
  nodes[0].command='conform';
  nodes[1].command='release info';
  nodes[2].command='conform --fix';
  assert.deepEqual(G.batch(nodes).map(n=>n.id),[1,2]);
  assert.equal(G.readOnlyCommand('release info --repo other'),false);
});
