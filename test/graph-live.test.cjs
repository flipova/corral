'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const source = fs.readFileSync(path.join(__dirname, '../media/corral.js'), 'utf8');
const body = source.slice(source.indexOf('  function follow() {'), source.indexOf('  function settle(v, m) {'));

/** follow() of the view, with a clock the test moves by hand. */
function setup(graph) {
  const S = { graph }, sent = [], timers = [];
  const follow = vm.runInNewContext(body + '\nfollow', { S, Math, Number, callKey: a => a.command, begin: (g, k) => { (g.calls ||= new Map()).set(1, k); return 1; }, post: (type, m) => sent.push([type, m]), setTimeout: (fn, ms) => timers.push([fn, ms]) });
  return { S, sent, timers, follow, tick: () => timers.shift()[0]() };
}

test('a graph with `next` calls its plugin again, once per look, while it is open', () => {
  const v = setup({ source: 'p', repo: 'r', next: { command: 'watch', args: { channel: 'rc' }, in: 8 } });
  v.follow(); v.follow();
  assert.equal(v.timers.length, 1, 'one timer per look'); assert.equal(v.timers[0][1], 8000);
  v.tick();
  assert.equal(v.sent.length, 1); assert.equal(v.sent[0][1].command, 'watch'); assert.deepEqual({ ...v.sent[0][1].args }, { repo: 'r', channel: 'rc' });
  // the call failed (no answer to show): the same look is tried again
  v.S.graph.calls.clear(); v.follow(); v.tick(); assert.equal(v.sent.length, 2);
});

test('a graph closed, replaced or busy is not called over', () => {
  const closed = setup({ next: { command: 'watch' } }); closed.follow(); closed.S.graph = null; closed.tick(); assert.equal(closed.sent.length, 0);
  const newer = setup({ next: { command: 'watch' } }); newer.follow(); newer.S.graph = { next: { command: 'run' } }; newer.tick(); assert.equal(newer.sent.length, 0);
  const busy = setup({ next: { command: 'watch' }, calls: new Map([[4, 'reset']]) }); busy.follow(); busy.tick(); assert.equal(busy.sent.length, 0); assert.equal(busy.timers.length, 1, 'it waits for its turn');
  const none = setup({}); none.follow(); assert.equal(none.timers.length, 0);
});
