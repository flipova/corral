'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { parseJsonc } = require('../core/starter.cjs');
test('a workspace file with comments, trailing commas and // inside strings reads as VS Code reads it', () => {
  const text = '{\n  // folders\n  "folders": [\n    { "path": "../flipova.app" },\n    { "uri": "file:///w/flipova.api", "name": "api // back" }, /* x */\n  ],\n  "settings": { "a": "https://x.y", },\n}\n';
  assert.deepStrictEqual(parseJsonc(text), { folders: [{ path: '../flipova.app' }, { uri: 'file:///w/flipova.api', name: 'api // back' }], settings: { a: 'https://x.y' } });
});
