'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { vscode, context } = require('./helpers/vscode-mock.cjs');
const { createHost } = require('../host.cjs');
const eco = require('../core/ecosystem.cjs');

async function workspace(t, repos, deps) {
  const ws = await fs.mkdtemp(path.join(os.tmpdir(), 'corral-eco-'));
  const st = path.join(ws, 'starter');
  await fs.mkdir(st);
  await fs.writeFile(path.join(st, 'repos.txt'), repos);
  await fs.writeFile(path.join(st, 'corral.env'), 'CORRAL_ORG=acme\n');
  if (deps !== null) await fs.writeFile(path.join(st, eco.FILE), deps);
  vscode.workspace.workspaceFolders = [{ uri: vscode.Uri.file(st) }];
  const host = createHost(context, { engine: () => ({ status: async () => ({ files: [] }) }), ghPath: () => 'gh', gitPath: () => 'git', onSelectRepo: async () => {}, openPanel: async () => {}, record: async () => {}, authorize: async () => {} });
  await host.push();
  t.after(async () => { host.dispose(); await fs.rm(ws, { recursive: true, force: true }); });
  const read = f => fs.readFile(path.join(st, f), 'utf8');
  return { host, read, st, ctx: { out() {} } };
}

test('host: adding and removing a repository updates the existing dependency map', async t => {
  const { host, read, ctx } = await workspace(t, 'a\nb\n', 'a [kind=library]\nb [deps=a]\n');
  await host.api.reposAdd({ _: ['sound-studio'], flags: { 'no-clone': true } }, ctx);
  assert.equal(await read('repos.txt'), 'a\nb\nsound-studio\n');
  assert.equal(await read(eco.FILE), 'a [kind=library]\nb [deps=a]\nsound-studio\n');
  await host.api.reposOff({ _: ['sound-studio'], flags: {} }, ctx);
  assert.equal(await read(eco.FILE), 'a [kind=library]\nb [deps=a]\nsound-studio\n');
  await assert.rejects(host.api.reposRemove({ _: ['a'], flags: {} }, ctx), /b depends on a/);
  assert.equal(await read('repos.txt'), 'a\nb\n# sound-studio\n');
  await host.api.reposRemove({ _: ['sound-studio'], flags: {} }, ctx);
  assert.equal(await read('repos.txt'), 'a\nb\n');
  assert.equal(await read(eco.FILE), 'a [kind=library]\nb [deps=a]\n');
});

test('host: ecosystem --fix repairs missing membership and generates both maps', async t => {
  const { host, read, ctx } = await workspace(t, 'a\nb\nsound-studio\n', 'a [kind=library]\nb [deps=a]\n');
  await host.api.ecosystem({ _: [], flags: { fix: true, 'no-open': true } }, ctx);
  assert.deepEqual(eco.check(await read(eco.FILE), await read('repos.txt')).problems, []);
  assert.match(await read('ECOSYSTEM.md'), /sound-studio/);
  assert.match(await read('ecosystem/index.html'), /sound-studio/);
});

test('host: --fix does not write a map with stale members or invalid edges', async t => {
  const { host, read, ctx } = await workspace(t, 'a\nnew\n', 'a [deps=gone]\ngone\n');
  await assert.rejects(host.api.ecosystem({ _: [], flags: { fix: true, 'no-open': true } }, ctx), /gone is in/);
  assert.equal(await read(eco.FILE), 'a [deps=gone]\ngone\n');
  assert.equal(await read('repos.txt'), 'a\nnew\n');
});
