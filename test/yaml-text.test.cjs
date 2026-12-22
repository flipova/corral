'use strict';
const test = require('node:test');
const assert = require('node:assert');
test('a value opening with a YAML indicator is quoted', async () => {
  const { plain } = await import('../services/ci/yaml-text.mjs');
  for (const v of ['@flipova', '%x', ',a', '!x', '&a', '*a']) assert.strictEqual(plain(v), JSON.stringify(v));
  for (const v of ['ubuntu-latest', 'a@b', 'ci/lib/x']) assert.strictEqual(plain(v), v);
});
