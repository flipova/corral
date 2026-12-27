'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const source = fs.readFileSync(path.join(__dirname, '../media/corral.js'), 'utf8');
const body = source.slice(source.indexOf('  async function tableAction('), source.indexOf('  const newGraph ='));

test('a value chosen in a list of the bar runs the command at once; a button still asks', async () => {
  const sent = [], asked = [], tv = { source: 'x', repo: 'old', sel: new Set() };
  const run = vm.runInNewContext(body + '\ntableAction', { S: { table: tv }, callKey: () => 'k', calling: () => false, begin: () => 1, render() {}, safeRegex: () => undefined, post: (type, m) => sent.push(m), ask: async (q) => { asked.push(q); return { repo: 'asked' }; } });
  const action = { command: 'check', label: 'Repository', args: { view: 'keys' }, fields: [{ id: 'repo', type: 'select', options: ['a', 'b'] }] };
  await run(tv, action, null, { repo: 'b' });
  assert.equal(asked.length, 0); assert.deepEqual({ ...sent[0].args }, { repo: 'b', view: 'keys' });
  await run(tv, action); assert.equal(asked.length, 1); assert.equal(sent[1].args.repo, 'asked');
});
