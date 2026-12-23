'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os'); const fs = require('node:fs/promises'); const path = require('node:path');
const plugins = require('../core/plugins.cjs');

async function setup(permissions) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'lib-'));
  const lib = path.join(root, 'plugins'); const dir = path.join(lib, 'demo'); const starter = path.join(root, 'starter');
  await fs.mkdir(dir, { recursive: true }); await fs.mkdir(starter);
  const manifest = { id: 'demo', name: 'Demo', version: '1.0.1', description: 'd', main: 'index.cjs', engines: { corral: '>=3.0.0' }, permissions, contributes: { commands: [{ id: 'x', title: 'X' }] } };
  await fs.writeFile(path.join(dir, 'corral-plugin.json'), JSON.stringify(manifest));
  await fs.writeFile(path.join(dir, 'index.cjs'), 'module.exports = { x() {} };\n');
  const integrity = await plugins.integrity(dir);
  await fs.writeFile(path.join(root, 'catalog.json'), JSON.stringify({ plugins: [{ id: 'demo', version: '1.0.1', integrity }] }));
  await fs.writeFile(path.join(starter, 'corral.plugins.json'), JSON.stringify({ plugins: { demo: { enabled: true, version: '1.0.0', origin: 'library', integrity: 'sha256-old', permissions: ['files'] } } }));
  return { lib, starter, dir };
}

test('plugins: a new version as published with the same permissions stays enabled', async () => {
  const { lib, starter } = await setup(['files']);
  const [p] = await plugins.discover({ starter, corralVersion: '3.0.0', library: lib });
  assert.equal(p.state, 'enabled');
  assert.deepEqual(p.updated, { from: '1.0.0', to: '1.0.1' });
  const [q] = await plugins.discover({ starter, corralVersion: '3.0.0', library: lib, autoUpdate: false });
  assert.equal(q.state, 'approve');
});

test('plugins: a new permission, or files that are not the published ones, wait for an approval', async () => {
  const a = await setup(['files', 'network']);
  const [p] = await plugins.discover({ starter: a.starter, corralVersion: '3.0.0', library: a.lib });
  assert.equal(p.state, 'approve');
  assert.match(p.why, /network/);
  const b = await setup(['files']);
  await fs.appendFile(path.join(b.dir, 'index.cjs'), '// local edit\n');
  const [q] = await plugins.discover({ starter: b.starter, corralVersion: '3.0.0', library: b.lib });
  assert.equal(q.state, 'approve');
  assert.equal(q.why, 'not the published files');
});
