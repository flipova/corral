'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');

test('plugins: the SHA-256 ignores CRLF line ends of text files (a Windows checkout)', async () => {
  const os = require('node:os'); const fsp = require('node:fs/promises'); const path = require('node:path');
  const plugins = require('../core/plugins.cjs');
  const a = await fsp.mkdtemp(path.join(os.tmpdir(), 'lf-')); const b = await fsp.mkdtemp(path.join(os.tmpdir(), 'crlf-'));
  await fsp.writeFile(path.join(a, 'index.cjs'), "'use strict';\nmodule.exports = {};\n");
  await fsp.writeFile(path.join(b, 'index.cjs'), "'use strict';\r\nmodule.exports = {};\r\n");
  await fsp.writeFile(path.join(a, 'icon.png'), Buffer.from([1, 13, 10, 2]));
  await fsp.writeFile(path.join(b, 'icon.png'), Buffer.from([1, 13, 10, 2]));
  assert.equal(await plugins.integrity(a), await plugins.integrity(b));
});
