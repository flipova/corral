'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const P = require('../core/plugins.cjs');
// the plugins of the library (corral.plugins) beside Corral: without it, the tests that need them are skipped
const NO_LIB = P.defaultLibrary() ? false : 'no corral.plugins clone beside Corral (CORRAL_PLUGINS_DIR)';

test('plugins: discovered, enabled with their SHA-256, stopped when their files change, run in their own process', { skip: NO_LIB }, async t => {
  const starter = await fs.mkdtemp(path.join(os.tmpdir(), 'corral-plug-'));
  t.after(() => fs.rm(starter, { recursive: true, force: true }));
  let list = await P.discover({ starter, corralVersion: '3.0.0' });
  assert.equal(list.find(p => p.id === 'devenv').state, 'disabled', 'the plugin of the library is there, off until enabled');
  await P.scaffold(starter, { id: 'hello', name: 'Hello' });
  list = await P.discover({ starter, corralVersion: '3.0.0' });
  const hello = list.find(p => p.id === 'hello');
  assert.deepEqual(hello.problems, []);
  await assert.rejects(P.runCommand(hello, 'hello', {}, {}), /not enabled/);
  await P.setEnabled(starter, hello, true);
  const lock = JSON.parse(await fs.readFile(path.join(starter, P.LOCK), 'utf8'));
  assert.match(lock.plugins.hello.integrity, /^sha256-/);
  list = await P.discover({ starter, corralVersion: '3.0.0' });
  const on = list.find(p => p.id === 'hello');
  assert.equal(on.state, 'enabled');
  const said = [];
  const r = await P.runCommand(on, 'hello', { who: 'Ana' }, { out: x => said.push(x.text), fleet: async () => [{ name: 'api', cloned: true }, { name: 'web', cloned: false }] });
  assert.equal(r.rows.length, 2); assert.match(said[0], /Hello Ana: 2 repositories/);
  await fs.appendFile(path.join(on.dir, 'index.cjs'), '\n');
  assert.equal((await P.discover({ starter, corralVersion: '3.0.0' })).find(p => p.id === 'hello').state, 'approve');
  assert.equal((await P.discover({ starter, corralVersion: '2.0.0' })).find(p => p.id === 'hello').state, 'incompatible');
});

test('plugins: permissions are checked, a crash or a hang does not stop Corral', async t => {
  const starter = await fs.mkdtemp(path.join(os.tmpdir(), 'corral-plug-'));
  t.after(() => fs.rm(starter, { recursive: true, force: true }));
  const dir = path.join(starter, 'plugins', 'bad');
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(path.join(dir, 'corral-plugin.json'), JSON.stringify({ id: 'bad', name: 'Bad', version: '1.0.0', main: 'index.cjs', permissions: [], contributes: { commands: [{ id: 'exec', title: 'x' }, { id: 'crash', title: 'x' }, { id: 'hang', title: 'x' }] } }));
  await fs.writeFile(path.join(dir, 'index.cjs'), "module.exports = { exec: (a, c) => c.exec('ls', []), crash: () => { process.exit(3); }, hang: () => new Promise(() => {}) };");
  let p = (await P.discover({ starter, corralVersion: '3.0.0' })).find(x => x.id === 'bad');
  await P.setEnabled(starter, p, true);
  p = (await P.discover({ starter, corralVersion: '3.0.0' })).find(x => x.id === 'bad');
  await assert.rejects(P.runCommand(p, 'exec', {}, { exec: async () => ({ code: 0 }) }), /Permission "process"/);
  await assert.rejects(P.runCommand(p, 'crash', {}, {}), /process ended \(3\)/);
  await assert.rejects(P.runCommand(p, 'hang', {}, {}, { timeout: 600 }), /longer than/);
  assert.deepEqual(P.validate({ id: 'X', name: '', version: '1', main: '../x.js', permissions: ['root'], contributes: {} }).length, 6);
  assert.equal(P.satisfies('3.2.1', '>=3.0.0'), true); assert.equal(P.satisfies('3.2.1', '^4.0.0'), false);
});

test('plugins: actions in the screens are checked, a plugin of the starter can be removed (kept in the backups)', { skip: NO_LIB }, async t => {
  const starter = await fs.mkdtemp(path.join(os.tmpdir(), 'corral-plug-'));
  t.after(() => fs.rm(starter, { recursive: true, force: true }));
  const vt = (await P.discover({ starter, corralVersion: '3.0.0' })).find(p => p.id === 'vault-targets');
  assert.deepEqual(vt.problems, []);
  assert.deepEqual(vt.manifest.contributes.actions.map(a => a.slot), ['vault.publish']);
  assert.match(P.validate({ ...vt.manifest, contributes: { commands: vt.manifest.contributes.commands, actions: [{ id: 'x', slot: 'nowhere', command: 'export' }, { id: 'y', slot: 'fleet', command: 'missing' }] } }, 'vault-targets').join(' | '), /unknown slot: nowhere.*command missing is not declared/);
  await P.scaffold(starter, { id: 'temp', name: 'Temp' });
  let p = (await P.discover({ starter, corralVersion: '3.0.0' })).find(x => x.id === 'temp');
  await P.setEnabled(starter, p, true);
  p = (await P.discover({ starter, corralVersion: '3.0.0' })).find(x => x.id === 'temp');
  const backup = await P.remove(starter, p, path.join(starter, 'backups'));
  assert.ok(await fs.stat(path.join(backup, 'corral-plugin.json')));
  assert.equal((await P.discover({ starter, corralVersion: '3.0.0' })).some(x => x.id === 'temp'), false);
  assert.equal(JSON.parse(await fs.readFile(path.join(starter, P.LOCK), 'utf8')).plugins.temp, undefined);
  await assert.rejects(P.remove(starter, vt, path.join(starter, 'backups')), /library/);
});

test('a button of the slot repo.ci with placement "runs" is in the Runs tab as well, the others stay in the contract tab', async () => {
  const src = await require('node:fs/promises').readFile(require.resolve('../media/repo.js'), 'utf8');
  const tab = (from, to) => src.slice(src.indexOf("V.ciTab === '" + from + "')"), src.indexOf("V.ciTab === '" + to + "')"));
  assert.match(tab('runs', 'runners'), /slotButtons\('repo\.ci', \{ repo: repoName\(\) \}, \{ placement: 'runs'/);
  assert.match(src.slice(src.indexOf("V.ciTab === 'contract')")), /slotButtons\('repo\.ci', \{ repo: repoName\(\) \}, \{ small: false \}\)/);
});
