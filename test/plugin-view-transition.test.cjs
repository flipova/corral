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
  const id = 'release-flow';
  const graph = { kind: 'graph', repo: '', nodes: [{ id: 'languages' }], groups: [] };
  const S = { graph: { ...graph, source: id, pick: 'languages', zoom: 2, busy: true, calls: new Map([[1, 'release']]) } };
  let renders = 0;
  const receive = vm.runInNewContext(settle + '\nm => { switch(m.type) { ' + cases + ' } }',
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
