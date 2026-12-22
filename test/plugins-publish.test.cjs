'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const plugins = require('../core/plugins.cjs');

test('the plugins are written into the public repository with a catalog, and a change without a new version is found', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'corral-pp-'));
  const target = path.join(root, 'corral.plugins');
  await fs.mkdir(target);
  await fs.writeFile(path.join(target, 'README.md'), '# Mine\n\nMy text.\n');
  const list = (await plugins.discover({ starter: null, corralVersion: '3.0.0' })).filter(p => p.manifest);
  assert.ok(list.some(p => p.id === 'ci-graph'));
  let plan = await plugins.publishPlan(list, target);
  assert.ok(plan.add.includes('plugins/ci-graph/corral-plugin.json'));
  const cat = await plugins.publishInto(list, target, plan, { corralVersion: '3.0.0' });
  assert.equal(cat.plugins.length, list.length);
  assert.equal(cat.plugins.find(x => x.id === 'ci-graph').versions.length, 1);
  const readme = await fs.readFile(path.join(target, 'README.md'), 'utf8');
  assert.match(readme, /My text\./);
  assert.match(readme, /`ci-graph`/);
  plan = await plugins.publishPlan(list, target);
  assert.deepEqual([plan.add.length, plan.update.length, plan.remove.length, plan.stale.length], [0, 0, 0, 0]);
  // the published copy differs while the version is the same: stale
  const fake = list.map(p => (p.id === 'ci-graph' ? { ...p, integrity: 'sha256-other' } : p));
  plan = await plugins.publishPlan(fake, target);
  assert.deepEqual(plan.stale, ['ci-graph']);
  // writing twice keeps one readme block
  await plugins.publishInto(list, target, await plugins.publishPlan(list, target), { corralVersion: '3.0.0' });
  assert.equal((await fs.readFile(path.join(target, 'README.md'), 'utf8')).match(/<!-- corral:plugins -->/g).length, 1);
});

test('the pipeline graph follows the tracks, the lanes, the security job and the delivery', async () => {
  const { build } = require('../plugins/ci-graph/index.cjs');
  const { STEPS } = await import('../services/ci/steps.mjs');
  const c = { stages: [{ name: 'build', steps: { install: { run: 'npm ci' }, test: { run: 'npm test' }, sast: { use: 'ci/lib/semgrep' } }, lanes: { ios: { steps: { deliver: { use: 'ci/lib/eas' } } }, android: { steps: { deliver: { skip: 'later' } } } } }, { name: 'web', steps: { build: { run: 'npm run build' }, deliver: { use: 'ci/lib/pages' } } }] };
  const g = build(c, STEPS);
  const has = (a, b) => g.edges.some(([x, y]) => x === a && y === b);
  assert.ok(has('trigger', 'g/build/ios/install'));
  assert.ok(has('security/sast', 'g/build/ios/deliver'));
  assert.ok(has('g/build/android/deliver', 'g/web/-/build'));
  assert.ok(has('g/web/-/deliver', 'end'));
  assert.equal(g.nodes.find(n => n.id === 'g/build/android/deliver').kind, 'skip');
});

test('the built-in plugins are valid, and the platforms of the vault get the requests they expect', async () => {
  const list = await plugins.discover({ starter: null, corralVersion: '3.0.0' });
  for (const id of ['ci-graph', 'devenv', 'oss-tools', 'vault-cloud', 'vault-targets']) assert.deepEqual(list.find(p => p.id === id)?.problems, [], id);
  const { SEND } = require('../plugins/vault-cloud/index.cjs');
  const calls = [];
  const corral = { out: () => {}, fetchRaw: async (url, init) => { calls.push({ url, ...init }); return { ok: true, status: 200, text: '{}' }; } };
  const rows = [{ key: 'API_KEY', value: 's3cr3t', secret: true }, { key: 'SUPABASE_URL', value: 'x', secret: false }];
  await SEND.supabase({ ref: 'abc', token: 't' }, rows, 'web', 'prod', corral);
  assert.equal(calls[0].url, 'https://api.supabase.com/v1/projects/abc/secrets');
  assert.deepEqual(JSON.parse(calls[0].body), [{ name: 'API_KEY', value: 's3cr3t' }], 'SUPABASE_ names are left out');
  await SEND.vercel({ project: '{repo}', team: '', token: 't' }, rows.slice(0, 1), 'web', 'staging', corral);
  assert.match(calls[1].url, /\/v10\/projects\/web\/env\?upsert=true$/);
  assert.deepEqual(JSON.parse(calls[1].body)[0].target, ['preview']);
  await SEND.doppler({ project: '{repo}', config: '{env}', token: 't' }, rows.slice(0, 1), 'web', 'prod', corral);
  assert.equal(JSON.parse(calls[2].body).config, 'prd');
  const { READ } = require('../plugins/oss-tools/index.cjs');
  const kuma = { fetchRaw: async url => ({ ok: true, status: 200, text: JSON.stringify(/heartbeat/.test(url) ? { heartbeatList: { 1: [{ status: 1 }], 2: [{ status: 0 }] }, uptimeList: { '1_24': 0.999 } } : { publicGroupList: [{ monitorList: [{ id: 1, name: 'web prod' }, { id: 2, name: 'web api' }] }] }) }) };
  const r = await READ['uptime-kuma']({ url: 'https://s', slug: 'all', match: '{repo}' }, 'web', kuma);
  assert.equal(r.status, '1 down');
});
