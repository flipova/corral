'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const source = fs.readFileSync(require.resolve('../media/corral.js'), 'utf8');

// Exercise the webview message handler without starting VS Code or dispatching a workflow.
test('release review opens over the graph and returns to the selected node after confirmation', () => {
  const cases = source.slice(source.indexOf("case 'plugin:progress':"), source.indexOf("case 'ai:state':"));
  const settle = source.match(/function settle\(v, m\).*$/m)[0];
  const follows = source.slice(source.indexOf('  function follows(m)'), source.indexOf('  function settle(v, m)'));
  const id = 'release-flow';
  const graph = { kind: 'graph', repo: '', nodes: [{ id: 'languages' }], groups: [] };
  const S = { graph: { ...graph, source: id, pick: 'languages', zoom: 2, busy: true, calls: new Map([[1, 'release']]) } };
  let renders = 0;
  const receive = vm.runInNewContext(settle + '\n' + follows + '\nm => { switch(m.type) { ' + cases + ' } }',
    { S, render: () => renders++, document: { querySelector: () => null } });
  const result = (callId, view, error) => receive({ type: 'plugin:result', quiet: true, id, callId, value: { view }, error });
  receive({ type: 'plugin:progress', id, text: 'Reading GitHub' });
  assert.equal(S.graph.line, 'Reading GitHub');
  result(1, { kind: 'table', rows: [] });
  assert.equal(S.graph.busy, false);
  assert.equal(S.table.source, id);
  assert.match(source, /root.replaceChildren\(S.table \? tableView\(S.table\) : S.graph/);
  S.table.calls = new Map([[2, 'release']]);
  S.table.busy = true;
  result(2, null, 'dispatch failed');
  assert.equal(S.table.busy, false);
  S.table.calls.set(3, 'release');
  result(3, graph);
  assert.equal(S.table, null);
  assert.equal(S.graph.pick, 'languages');
  assert.equal(S.graph.zoom, 2);
  assert.equal(renders, 3);
});

test('a view shown while its command works: opened at once, completed in place, left alone once someone acted in it', () => {
  const cases = source.slice(source.indexOf("case 'plugin:progress':"), source.indexOf("case 'ai:state':"));
  const between = (a, b) => source.slice(source.indexOf(a), source.indexOf(b));
  const code = [between('  function follows(m)', '  function graphCall'), between('  function begin(v, key)', '  function follows(m)'), between('  function tableKeepsState', '  /**\n   * Rows put in another order')].join('\n');
  const S = { pending: new Map([['models:models', { started: Date.now(), title: 'Models' }]]) };
  const { receive, begin } = vm.runInNewContext('let callSeq = 0;' + code + "\n({ begin, receive: m => { switch(m.type) { " + cases + ' } } })', { S, render: () => {}, updatePending: () => {}, toast: () => {}, document: { querySelector: () => null } });
  const send = (rows, more) => receive({ type: 'plugin:result', id: 'models', command: 'models', run: 'r1', value: { view: rows && { kind: 'table', rows: rows.map(id => ({ id })) } }, ...more });
  send(['a'], { partial: true });
  assert.equal(S.table.loading, true); assert.equal(S.pending.size, 0, 'the card of the wait leaves');
  S.table.q = 'volte';
  send(['a', 'b'], { partial: true, update: true });
  assert.equal(S.table.rows.length, 2); assert.equal(S.table.q, 'volte', 'what is typed stays'); assert.equal(S.table.loading, true);
  send(['a', 'b', 'c'], { update: true }); assert.equal(S.table.rows.length, 3); assert.equal(S.table.loading, false);
  // an action of its own: the answer of the action wins over the end of the first reading
  send(['x'], { partial: true, run: 'r1' }); begin(S.table, 'train'); send(['late'], { update: true }); assert.equal(S.table.rows[0].id, 'x');
  // closed meanwhile: it stays closed
  S.table = null; send(['late'], { update: true }); assert.equal(S.table, null);
  // failed on the way: what was read stays, no longer waiting
  send(['x'], { partial: true }); send(null, { update: true }); assert.equal(S.table.rows[0].id, 'x'); assert.equal(S.table.loading, false);
});
