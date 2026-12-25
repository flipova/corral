'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const source = fs.readFileSync(path.join(__dirname, '../media/corral.js'), 'utf8');
const body = source.slice(source.indexOf('  function tableSelection('), source.indexOf('  function tableView('));
const select = vm.runInNewContext(body + '\ntableSelection');
const rows = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];
test('filtered selection only operates on visible rows and clears hidden picks', () => {
  const tv = { selectionScope: 'visible', rows, sel: new Set(['a', 'b', 'c']) };
  assert.deepEqual([...select(tv, [rows[1]])], ['b']);
  assert.deepEqual([...tv.sel], ['b']);
  assert.deepEqual([...select(tv, [])], []);
  assert.equal(tv.sel.size, 0);
});
test('existing plugin tables retain their previous cross-filter selection behaviour', () => {
  const tv = { rows, sel: new Set(['a', 'b', 'stale']) };
  assert.deepEqual([...select(tv, [rows[1]])], ['a', 'b']);
  assert.ok(tv.sel.has('a'));
});
