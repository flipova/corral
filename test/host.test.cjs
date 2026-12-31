'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { vscode, context } = require('./helpers/vscode-mock.cjs');
const D = require('../core/documents.cjs');
const { createHost } = require('../host.cjs');

async function workspace(t) {
  const ws = await fs.mkdtemp(path.join(os.tmpdir(), 'corral-host-'));
  t.after(() => fs.rm(ws, { recursive: true, force: true }));
  const st = path.join(ws, 'starter');
  await fs.mkdir(st);
  execFileSync('git', ['init', '-q'], { cwd: st });
  await fs.writeFile(path.join(st, 'repos.txt'), 'acme.api\n');
  await fs.writeFile(path.join(st, 'corral.env'), 'CORRAL_ORG=acme\n');
  await fs.mkdir(path.join(ws, 'acme.api'));
  await D.scaffoldPack(path.join(ws, 'acme.local.assets'), { org: 'acme', local: true });
  vscode.workspace.workspaceFolders = [{ uri: vscode.Uri.file(st) }];
  const msgs = [];
  const view = { postMessage: async m => { msgs.push(m); return true; } };
  const host = createHost(context, { engine: () => ({ status: async () => ({ files: [] }) }), ghPath: () => 'gh', gitPath: () => 'git', onSelectRepo: async () => {}, openPanel: async () => {}, record: async () => {}, authorize: async () => {} });
  await host.handle(view, { type: 'fleet:refresh' });
  return { ws, st, host, view, msgs };
}

test('the style saved in the pack is read back and applied', async t => {
  const { ws, host, view, msgs } = await workspace(t);
  await host.handle(view, { type: 'look:save', values: { name: 'Acme', themeLight: 'light', themeDark: 'dark', accentLight: 'token:primary.700', accentDark: '', font: 'token:serif', logo: 'visuals/logos/mark.svg', radius: 0, density: 'compact' } });
  const saved = JSON.parse(await fs.readFile(path.join(ws, 'acme.local.assets', 'corral', 'theme.json'), 'utf8'));
  assert.equal(saved.accent.light, 'token:primary.700'); assert.equal(saved.font, 'token:serif'); assert.equal(saved.radius, 0);
  const cat = msgs.filter(m => m.type === 'look:catalog').at(-1).data;
  assert.equal(cat.current.logo, 'visuals/logos/mark.svg'); assert.ok(cat.saved);
  const look = msgs.filter(m => m.type === 'fleet').at(-1).appearance;
  assert.equal(look.brand.radius, 0); assert.equal(look.brand.density, 'compact'); assert.match(look.brand.font, /Georgia/);
});

test('the workspace file keeps the assets pack found and the folders of the fleet', async t => {
  const { ws, st, host, view } = await workspace(t);
  await host.handle(view, { type: 'fleet:workspace' });
  const file = (await fs.readdir(ws)).find(f => f.endsWith('.code-workspace'));
  const folders = JSON.parse(await fs.readFile(path.join(ws, file), 'utf8')).folders.map(f => f.path);
  assert.ok(folders.includes('acme.local.assets'), 'the local pack is in the workspace, even when not listed');
  assert.ok(folders.includes('acme.api'), 'a listed folder that is not a clone yet stays');
  assert.ok(folders.includes('starter'));
});

test('the simple mode manages the open git folders without writing any file of Corral in them', async t => {
  const { settings } = require('./helpers/vscode-mock.cjs');
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'corral-simple-'));
  const store = await fs.mkdtemp(path.join(os.tmpdir(), 'corral-store-'));
  t.after(async () => { settings.mode = ''; delete context.globalStorageUri; await fs.rm(root, { recursive: true, force: true }); await fs.rm(store, { recursive: true, force: true }); });
  for (const n of ['web', 'api']) {
    await fs.mkdir(path.join(root, n));
    execFileSync('git', ['init', '-q'], { cwd: path.join(root, n) });
    execFileSync('git', ['remote', 'add', 'origin', 'https://github.com/acme/' + n + '.git'], { cwd: path.join(root, n) });
  }
  const before = (await fs.readdir(root)).sort();
  settings.mode = 'simple';
  context.globalStorageUri = vscode.Uri.file(store);
  vscode.workspace.workspaceFolders = [{ uri: vscode.Uri.file(root) }];
  const msgs = [];
  const view = { postMessage: async m => { msgs.push(m); return true; } };
  const host = createHost(context, { engine: () => ({ status: async () => ({ files: [] }) }), ghPath: () => 'gh', gitPath: () => 'git', onSelectRepo: async () => {}, openPanel: async () => {}, record: async () => {}, authorize: async () => {} });
  await host.handle(view, { type: 'fleet:refresh' });
  const fleet = msgs.filter(m => m.type === 'fleet').at(-1);
  assert.equal(fleet.mode, 'simple');
  assert.ok(fleet.where.simple);
  assert.deepEqual(fleet.repos.map(r => r.name).sort(), ['api', 'web']);
  assert.match(await fs.readFile(path.join(store, 'simple', 'corral.env'), 'utf8'), /CORRAL_ORG=acme/, 'the organization comes from the origin');
  assert.deepEqual((await fs.readdir(root)).sort(), before, 'nothing written next to the repositories');
  for (const n of ['web', 'api']) assert.deepEqual((await fs.readdir(path.join(root, n))).sort(), ['.git']);
  assert.ok((await fs.readdir(path.join(store, 'simple'))).includes('repos.txt'));
});

test('the git operations of the starter band go through the engine of the host (fetch, sync, status)', async t => {
  const { host, view, msgs } = await workspace(t);
  const calls = [];
  const engine = { status: async () => { calls.push('status'); return { branch: 'main', ahead: 0, behind: 2, files: [] }; }, sync: async () => { calls.push('sync'); } };
  const h2 = createHost(context, { engine: () => engine, ghPath: () => 'gh', gitPath: () => 'git', onSelectRepo: async () => {}, openPanel: async () => {}, record: async () => {}, authorize: async () => {} });
  await h2.handle(view, { type: 'fleet:refresh' });
  await h2.handle(view, { type: 'starter:git', op: 'sync' });
  assert.deepEqual(calls, ['status', 'sync', 'status']);
  const st = msgs.filter(m => m.type === 'starter:git').at(-1);
  assert.equal(st.data.branch, 'main');
  assert.ok(!msgs.some(m => m.type === 'toast' && m.tone === 'bad'), msgs.filter(m => m.tone === 'bad').map(m => m.text).join(' '));
  assert.ok(msgs.some(m => m.type === 'toast' && /2 commit/.test(m.text)));
  void host;
});

test('every prefix the webview sends is routed to the host, not to the repository handler', () => {
  const fs = require('node:fs'); const path = require('node:path');
  const page = fs.readFileSync(path.join(__dirname, '..', 'media', 'corral.js'), 'utf8');
  const sent = new Set([...page.matchAll(/post\('([a-z]+):/g)].map(m => m[1]));
  for (const file of ['host.cjs', 'extension.cjs']) {
    const src = fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
    const list = /\/\^\((fleet\|[a-z|]+)\):\//.exec(src)[1].split('|');
    // mobile: goes to core/mobile.cjs and sync: to core/syncer.cjs, before the others
    if (file === 'extension.cjs') { assert.match(src, /startsWith\('mobile:'\)[^\n]*mobile\.handle/); assert.match(src, /startsWith\('sync:'\)[^\n]*syncer\.handle/); }
    for (const p of sent) assert.ok(['mobile', 'sync'].includes(p) || list.includes(p), `${file} does not route ${p}: (lang:set, mode:set answered "Choose a repository first")`);
  }
});

test('fleet clone action adopts a listed local folder and refreshes the fleet', async t => {
  const { ws, host, view, msgs } = await workspace(t);
  const local = path.join(ws, 'acme.api'), bare = path.join(ws, 'forge.git');
  await fs.writeFile(path.join(local, 'app.txt'), 'original local source');
  execFileSync('git', ['init', '--bare', '--initial-branch=main', bare]);
  const keys = ['GIT_CONFIG_COUNT', 'GIT_CONFIG_KEY_0', 'GIT_CONFIG_VALUE_0', 'GIT_AUTHOR_NAME', 'GIT_AUTHOR_EMAIL', 'GIT_COMMITTER_NAME', 'GIT_COMMITTER_EMAIL'];
  const old = Object.fromEntries(keys.map(k => [k, process.env[k]]));
  t.after(() => { for (const k of keys) { if (old[k] === undefined) delete process.env[k]; else process.env[k] = old[k]; } });
  Object.assign(process.env, {
    GIT_CONFIG_COUNT: '1',
    GIT_CONFIG_KEY_0: 'url.' + bare + '.insteadOf',
    GIT_CONFIG_VALUE_0: 'https://github.com/acme/acme.api.git',
    GIT_AUTHOR_NAME: 'Corral Tests', GIT_AUTHOR_EMAIL: 'test@example.invalid',
    GIT_COMMITTER_NAME: 'Corral Tests', GIT_COMMITTER_EMAIL: 'test@example.invalid'
  });
  await host.handle(view, { type: 'fleet:clone', name: 'acme.api' });
  assert.equal(execFileSync('git', ['show', 'HEAD:app.txt'], { cwd: local, encoding: 'utf8' }), 'original local source');
  assert.equal(execFileSync('git', ['rev-parse', '--abbrev-ref', '@{u}'], { cwd: local, encoding: 'utf8' }).trim(), 'origin/main');
  assert.equal(msgs.filter(m => m.type === 'fleet').at(-1).repos.find(r => r.name === 'acme.api').cloned, true);
  assert.ok(!msgs.some(m => m.type === 'toast' && m.tone === 'bad'));
});

test('overwrite on the fleet: read first, one confirmation, the replaced side kept, default branches of origin only when asked', async t => {
  const { ws, st, host: _h, view } = await workspace(t);
  const env = { ...process.env, GIT_AUTHOR_NAME: 'T', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 'T', GIT_COMMITTER_EMAIL: 't@t' };
  const sh = (dir, ...a) => execFileSync('git', a, { cwd: dir, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  const last = (dir, ref = 'HEAD') => sh(dir, 'log', '-1', '--format=%s', ref);
  await fs.rm(path.join(ws, 'acme.api'), { recursive: true });
  for (const n of ['acme.api', 'acme.web', 'acme.same']) {
    const bare = path.join(ws, n + '.git'), dir = path.join(ws, n);
    sh(ws, 'init', '-q', '--bare', '-b', 'main', bare); sh(ws, 'clone', '-q', bare, dir); sh(dir, 'config', 'user.name', 'T'); sh(dir, 'config', 'user.email', 't@t');
    sh(dir, 'switch', '-qc', 'main'); await fs.writeFile(path.join(dir, 'f'), '1'); sh(dir, 'add', '.'); sh(dir, 'commit', '-qm', 'old'); sh(dir, 'push', '-qu', 'origin', 'main');
    // the history is rewritten on origin: the same content, another message
    if (n !== 'acme.same') { sh(dir, 'commit', '-q', '--amend', '-m', 'new'); sh(dir, 'push', '-qf', 'origin', 'main'); sh(dir, 'reset', '-q', '--hard', 'HEAD@{1}'); }
  }
  await fs.writeFile(path.join(st, 'repos.txt'), 'acme.api\nacme.web\nacme.same\n');
  const { createGit } = require('../core/git.cjs');
  const host = createHost(context, { engine: () => createGit(), ghPath: () => 'gh', gitPath: () => 'git', onSelectRepo: async () => {}, openPanel: async () => {}, record: async () => {}, authorize: async () => {} });
  const { showWarningMessage, showQuickPick, showInputBox } = vscode.window; t.after(() => Object.assign(vscode.window, { showWarningMessage, showQuickPick, showInputBox }));
  let detail = '', agree = false, picks = [], typed = '';
  vscode.window.showWarningMessage = async (_m, o, ...b) => { detail = o.detail; return agree ? b[0] : undefined; };
  vscode.window.showQuickPick = async items => items.find(picks.shift());
  vscode.window.showInputBox = async o => (typed = o.prompt.split(': ').pop());
  await host.handle(view, { type: 'fleet:refresh' });

  picks = [x => x.side === 'origin'];
  await host.handle(view, { type: 'fleet:overwrite' });
  assert.match(detail, /acme\.api · main/); assert.match(detail, /acme\.web/); assert.doesNotMatch(detail, /acme\.same/);
  assert.match(detail, /all their changes are on the other side|tous leurs changements/);
  assert.equal(last(path.join(ws, 'acme.api')), 'old', 'refused: nothing moves');

  agree = true; picks = [x => x.side === 'origin'];
  await host.handle(view, { type: 'fleet:bulk', action: 'overwrite', names: ['acme.api'] });
  assert.equal(last(path.join(ws, 'acme.api')), 'new'); assert.equal(last(path.join(ws, 'acme.api'), 'corral-backup/main'), 'old');
  assert.equal(last(path.join(ws, 'acme.web')), 'old', 'only the selection');

  picks = [x => x.side === 'local', x => !x.main];
  await host.handle(view, { type: 'fleet:overwrite' });
  assert.equal(last(path.join(ws, 'acme.web.git'), 'main'), 'new', 'the default branch is left alone');
  picks = [x => x.side === 'local', x => x.main];
  await host.handle(view, { type: 'fleet:overwrite' });
  assert.ok(typed); assert.equal(last(path.join(ws, 'acme.web.git'), 'main'), 'old'); assert.equal(last(path.join(ws, 'acme.web'), 'corral-backup/origin-main'), 'new');
});
