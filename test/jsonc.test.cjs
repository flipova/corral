'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { parseJsonc } = require('../core/starter.cjs');
test('a workspace file with comments, trailing commas and // inside strings reads as VS Code reads it', () => {
  const text = '{\n  // folders\n  "folders": [\n    { "path": "../flipova.app" },\n    { "uri": "file:///w/flipova.api", "name": "api // back" }, /* x */\n  ],\n  "settings": { "a": "https://x.y", },\n}\n';
  assert.deepStrictEqual(parseJsonc(text), { folders: [{ path: '../flipova.app' }, { uri: 'file:///w/flipova.api', name: 'api // back' }], settings: { a: 'https://x.y' } });
});

test('a workspace file left without a comma between two folders is mended, the error says the line', () => {
  const { repairJsonc } = require('../core/starter.cjs');
  const bad = '{\n  // folders\n  "folders": [\n    { "path": "../a" }\n    { "path": "../b" }\n  ],\n  "settings": { "x": 1\n  "y": "https://z" },\n}\n';
  assert.throws(() => parseJsonc(bad), /line 5: \{ "path": "\.\.\/b" \}/);
  const fixed = repairJsonc(bad);
  assert.deepStrictEqual(parseJsonc(fixed), { folders: [{ path: '../a' }, { path: '../b' }], settings: { x: 1, y: 'https://z' } });
  assert.match(fixed, /\/\/ folders/);
  assert.strictEqual(repairJsonc('{"a": [1, ]}'), '{"a": [1, ]}', 'a trailing comma is what VS Code accepts: nothing to mend');
  assert.strictEqual(repairJsonc('{"a": [1, }'), null, 'mismatched brackets: not a missing comma');
  assert.strictEqual(repairJsonc('{"a": tru }'), null);
});
