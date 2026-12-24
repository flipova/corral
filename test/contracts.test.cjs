'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const schemas = require('../core/schemas.cjs');

test('every Corral JSON file has a contract: each key, at every depth, explained in English and French', () => {
  for (const kind of Object.keys(schemas.SCHEMAS)) {
    for (const lang of ['en', 'fr']) {
      const missing = [];
      const walk = (s, at) => {
        if (!s || typeof s !== 'object') return;
        for (const [k, p] of Object.entries(s.properties || {})) { if (!k.startsWith('$') && !p.description) missing.push(at + k); walk(p, at + k + '.'); }
        if (s.items && typeof s.items === 'object') walk(s.items, at + '[].');
        if (s.additionalProperties && typeof s.additionalProperties === 'object') { if (Object.keys(s.additionalProperties).length && !s.additionalProperties.description && !s.additionalProperties.properties) missing.push(at + '*'); walk(s.additionalProperties, at + '*.'); }
      };
      walk(schemas.jsonSchema(kind, lang), '');
      assert.deepEqual(missing, [], kind + ' (' + lang + ')');
    }
  }
});

test('the JSON view and the form editor share the contracts: each one is declared for the JSON editor and opened by the form', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'package.json'), 'utf8'));
  const urls = pkg.contributes.jsonValidation.map((j) => j.url);
  for (const kind of Object.keys(schemas.SCHEMAS)) assert.ok(urls.includes('./data/schemas/' + kind + '.schema.json'), kind + ' in jsonValidation');
  const patterns = pkg.contributes.customEditors.find((e) => e.viewType === 'corral.form').selector.map((x) => x.filenamePattern);
  const glob = (p) => new RegExp('(^|/)' + p.replace(/^\*\*\//, '').replace(/\./g, '\\.').replace(/\*/g, '[^/]*') + '$');
  for (const kind of Object.keys(schemas.SCHEMAS)) assert.ok(patterns.some((p) => glob(p).test(schemas.SCHEMAS[kind].file)), schemas.SCHEMAS[kind].file + ' opens in the form');
});

test('the form editor keeps the indentation and the final newline of the file it rewrites', () => {
  const Module = require('node:module');
  const load = Module._load;
  Module._load = function (r, ...rest) { return r === 'vscode' ? {} : load.call(this, r, ...rest); };
  try {
    const { textOf, kindOf } = require('../core/form-editor.cjs');
    assert.equal(textOf({ a: [1] }, '{\n    "a": []\n}\n'), '{\n    "a": [\n        1\n    ]\n}\n');
    assert.equal(textOf({ a: 1 }, '{\n\t"a": 0\n}'), '{\n\t"a": 1\n}');
    assert.equal(kindOf('/x/legal/profile.json'), 'legal');
    assert.equal(kindOf('/x/corral.vault-template.json'), 'vault-template');
    assert.equal(kindOf('/x/plugins/a/corral-plugin.json'), 'plugin');
    assert.equal(kindOf('/x/corral.unknown.json'), null);
  } finally { Module._load = load; }
});
