'use strict';
// One place per setting: data/env-keys.json against the code, the order of the sources, and the cleaning of corral.env.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { vscode, context, settings } = require('./helpers/vscode-mock.cjs');
const { createHost } = require('../host.cjs');
const envfile = require('../core/envfile.cjs');

const root = path.join(__dirname, '..');
async function code() {
  let text = '';
  for (const dir of ['.', 'core', 'services', 'services/ci', 'media']) for (const f of await fs.readdir(path.join(root, dir))) if (/\.(cjs|mjs|js)$/.test(f) && !/\.min\./.test(f)) text += await fs.readFile(path.join(root, dir, f), 'utf8') + '\n';
  return text;
}

test('settings: every key offered is read by the code, every key read is in the list', async () => {
  const text = await code();
  const unread = envfile.KNOWN.filter(k => !new RegExp('\\b' + k.key + '\\b').test(text)).map(k => k.key);
  assert.deepEqual(unread, [], 'read by nothing: mark them retired in data/env-keys.json');
  const read = new Set([...text.matchAll(/(?:\benv|processEnv|process\.env|settings\(\))\??\.(CORRAL_[A-Z_]+)/g)].map(m => m[1]));
  // of the pipelines, of the tests, of the hooks and of the terminals: not settings of a workspace
  const other = new Set(['CORRAL_LANG', 'CORRAL_SESSION', 'CORRAL_PLUGINS_DIR', 'CORRAL_VERSION_SYNC', 'CORRAL_ALLOW_DEFAULT']);
  assert.deepEqual([...read].filter(k => !other.has(k) && !envfile.ALL.some(x => x.key === k)), [], 'add them to data/env-keys.json');
  assert.equal(new Set(envfile.ALL.map(k => k.key)).size, envfile.ALL.length, 'one line per key');
  const get = require('../data/where-to-get.json').env;
  assert.deepEqual(Object.keys(get).filter(k => !envfile.KNOWN.some(x => x.key === k)), []);
});

test('settings: process, then corral.env, then the git remote, then the default', () => {
  const derived = { CORRAL_ORG: 'acme', CORRAL_HOST: 'gitlab.com' };
  const of = (text, processEnv = {}) => envfile.resolve(text, { processEnv, derived });
  assert.equal(of('').CORRAL_HOST, 'gitlab.com'); assert.equal(envfile.resolve('', { processEnv: {}, derived: {} }).CORRAL_HOST, 'github.com');
  assert.equal(of('CORRAL_ORG=other\n').CORRAL_ORG, 'other'); assert.equal(of('CORRAL_ORG=\n').CORRAL_ORG, 'acme');
  assert.equal(of('CORRAL_ORG=other\n', { CORRAL_ORG: 'ci' }).CORRAL_ORG, 'ci');
  assert.equal(of('DRIFT_STALE_DAYS=30\n').DRIFT_STALE_DAYS, '30', 'a key of a plugin stays readable');
  const row = envfile.state('', {}, derived).find(r => r.key === 'CORRAL_ORG');
  assert.deepEqual([row.source, row.shown], ['derived', 'acme']);
  assert.ok(!envfile.state('').some(r => r.key === 'CORRAL_TEAM')); assert.equal(envfile.state('CORRAL_TEAM=x\n').find(r => r.key === 'CORRAL_TEAM').group, 'retired');
});

test('settings: what is in corral.env for nothing is found, what says something of its own is not', () => {
  const text = 'CORRAL_ORG=acme\nCORRAL_HOST=git.acme.org\nCORRAL_TEAM=core\nCORRAL_AI_PROVIDER=openai\nCORRAL_AI_MODEL=\nCORRAL_PUBLIC_REPO=corral\nCORRAL_GIT_PROTOCOL=https\nCORRAL_OWNER=@ana\nDRIFT_STALE_DAYS=30\nCORRAL_TOKEN=t\nCORRAL_VAULT_KEY=k\n';
  assert.deepEqual(envfile.cleanup(text, { derived: { CORRAL_ORG: 'acme', CORRAL_HOST: 'github.com' } }).map(x => x.key + ':' + x.kind),
    ['CORRAL_ORG:same', 'CORRAL_TEAM:unused', 'CORRAL_AI_PROVIDER:move', 'CORRAL_AI_MODEL:unused', 'CORRAL_PUBLIC_REPO:unused', 'CORRAL_GIT_PROTOCOL:same', 'CORRAL_VAULT_KEY:unused']);
  assert.deepEqual(envfile.cleanup('CORRAL_HOST=github.com\n', { derived: { CORRAL_HOST: 'gitlab.com' } }), [], 'the default value is an override when the remote says otherwise');
});

test('settings: corral env clean moves each value to its place, keeps a copy, and the settings in effect do not change', async t => {
  const ws = await fs.mkdtemp(path.join(os.tmpdir(), 'corral-settings-'));
  t.after(() => { settings.runnerLabels = undefined; return fs.rm(ws, { recursive: true, force: true }); });
  const st = path.join(ws, 'starter');
  await fs.mkdir(path.join(st, 'legal'), { recursive: true });
  execFileSync('git', ['init', '-q'], { cwd: st }); execFileSync('git', ['remote', 'add', 'origin', 'https://github.com/acme/starter.git'], { cwd: st });
  await fs.writeFile(path.join(st, 'repos.txt'), 'api\n');
  await fs.writeFile(path.join(st, 'legal/profile.json'), '{\n  "entity": "Your company name",\n  "country": "FR"\n}\n');
  await fs.writeFile(path.join(st, 'corral.ai.json'), '{ "models": { "openai": ["gpt-5"] }, "selected": { "openai": "gpt-5" } }');
  const before = '# mine\nCORRAL_ORG=acme\nCORRAL_TEAM=core\nCORRAL_OWNER=@ana\nCORRAL_AI_PROVIDER=mistral\nCORRAL_AI_MODEL=mistral-large-latest\nCORRAL_LICENSE_HOLDER="Acme SAS"\nCORRAL_RUNNER_LABELS=corral,gpu\n';
  await fs.writeFile(path.join(st, 'corral.env'), before);
  vscode.workspace.workspaceFolders = [{ uri: vscode.Uri.file(st) }];
  const msgs = [];
  const view = { postMessage: async m => { msgs.push(m); return true; } };
  const host = createHost(context, { engine: () => ({ status: async () => ({ files: [] }) }), ghPath: () => 'gh', gitPath: () => 'git', onSelectRepo: async () => {}, openPanel: async () => {}, record: async () => {}, authorize: async () => {} });
  await host.handle(view, { type: 'fleet:refresh' });
  await host.handle(view, { type: 'env:state' });
  assert.equal(msgs.filter(m => m.type === 'env').at(-1).rows.filter(r => r.clean).length, 6);
  await host.handle(view, { type: 'env:clean' });
  assert.equal(await fs.readFile(path.join(st, 'corral.env'), 'utf8'), '# mine\nCORRAL_OWNER=@ana\n');
  const ai = JSON.parse(await fs.readFile(path.join(st, 'corral.ai.json'), 'utf8'));
  assert.deepEqual(ai.selected, { mistral: 'mistral-large-latest', openai: 'gpt-5' }); assert.equal(Object.keys(ai.selected)[0], 'mistral');
  assert.deepEqual(JSON.parse(await fs.readFile(path.join(st, 'legal/profile.json'), 'utf8')), { entity: 'Acme SAS', country: 'FR' });
  assert.equal(settings.runnerLabels, 'corral,gpu');
  const dir = path.join(st, '.corral/out/backups/env');
  assert.equal(await fs.readFile(path.join(dir, (await fs.readdir(dir))[0]), 'utf8'), before);
  const rows = msgs.filter(m => m.type === 'env').at(-1).rows;
  assert.deepEqual([rows.find(r => r.key === 'CORRAL_ORG').source, rows.filter(r => r.clean).length], ['derived', 0]);
  assert.equal(msgs.filter(m => m.type === 'fleet').at(-1).env.org, true, 'the organization is still known');
});

test('settings: a git that fails once does not make Corral forget the forge and the organization', { skip: process.platform === 'win32' }, async t => {
  const ws = await fs.mkdtemp(path.join(os.tmpdir(), 'corral-origin-'));
  t.after(() => fs.rm(ws, { recursive: true, force: true }));
  const st = path.join(ws, 'starter');
  await fs.mkdir(st);
  execFileSync('git', ['init', '-q'], { cwd: st }); execFileSync('git', ['remote', 'add', 'origin', 'https://github.com/acme/starter.git'], { cwd: st });
  await fs.writeFile(path.join(st, 'repos.txt'), 'api\n');
  await fs.writeFile(path.join(st, 'corral.env'), 'CORRAL_ORG=acme\n');
  // the first reading of the remote is refused, as on a computer short of processes
  const git = path.join(ws, 'git');
  await fs.writeFile(git, '#!/bin/sh\nif [ "$1 $2" = "remote get-url" ] && [ ! -f "' + ws + '/failed" ]; then touch "' + ws + '/failed"; echo "fatal: unable to create thread: Resource temporarily unavailable" >&2; exit 128; fi\nexec git "$@"\n', { mode: 0o755 });
  vscode.workspace.workspaceFolders = [{ uri: vscode.Uri.file(st) }];
  const msgs = [];
  const view = { postMessage: async m => { msgs.push(m); return true; } };
  const host = createHost(context, { engine: () => ({ status: async () => ({ files: [] }) }), ghPath: () => 'gh', gitPath: () => git, onSelectRepo: async () => {}, openPanel: async () => {}, record: async () => {}, authorize: async () => {} });
  await host.handle(view, { type: 'fleet:refresh' });
  await host.handle(view, { type: 'env:state' });
  assert.ok(await fs.stat(path.join(ws, 'failed')));
  assert.equal(msgs.filter(m => m.type === 'env').at(-1).rows.find(r => r.key === 'CORRAL_ORG').clean, 'same');
});
