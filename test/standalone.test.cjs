'use strict';
// Corral on the phone itself: its installer, its files, its secrets, and the synchronization with a computer over the real link.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const net = require('node:net');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawnSync, spawn } = require('node:child_process');
require('./helpers/vscode-mock.cjs');
const ui = require('../core/ui.cjs');
const { createMobile } = require('../core/mobile.cjs');
const { createSyncer, mergeEnv } = require('../core/syncer.cjs');
const { createLink } = require('../core/link.cjs');
const { createVscode, createSecrets } = require('../standalone/vscode.cjs');
const root = path.join(__dirname, '..');
const git = (dir, ...a) => { const r = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.org', '-c', 'commit.gpgsign=false', '-c', 'init.defaultBranch=main', ...a], { cwd: dir, encoding: 'utf8' }); assert.equal(r.status, 0, a.join(' ') + r.stderr); return r.stdout.trim(); };
const memory = () => { const m = new Map(); return { get: (k, d) => (m.has(k) ? structuredClone(m.get(k)) : d), update: async (k, v) => { m.set(k, structuredClone(v)); }, store: async (k, v) => { m.set(k, v); } }; };
const read = f => fs.readFile(f, 'utf8').catch(() => null);
const t = en => en;
async function temp(ctx) { const d = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'corral-phone-'))); ctx.after(() => fs.rm(d, { recursive: true, force: true })); return d; }

test('corral.env, key by key: what changed on one side goes to the other, both sides wait for a choice', () => {
  const base = { A: '1', B: '1', C: '1', D: '1' };
  const r = mergeEnv(base, { A: '2', B: '1', C: '3', E: 'new', CORRAL_WORKSPACE: '/pc' }, { A: '1', B: '2', C: '4', D: '1' });
  assert.deepEqual([r.toMe, r.toThem, r.conflicts], [{ B: '2' }, { A: '2', D: null, E: 'new' }, ['C']]); assert.equal(r.next.C, '1', 'still unsettled next time');
  assert.deepEqual(mergeEnv(base, { ...base, C: '3' }, { ...base, C: '4' }, { C: 'theirs' }).toMe, { C: '4' });
  assert.deepEqual(mergeEnv({}, { CORRAL_WORKSPACE: '/pc' }, { CORRAL_WORKSPACE: '/phone' }).conflicts, [], 'the folders of a device are its own');
});

/** Two workspaces, two synchronizers, and the server of the computer between them. */
async function pair(ctx, { rights = { workspace: true, offline: true }, isPrivate = async () => true } = {}) {
  const dir = await temp(ctx), told = [];
  const side = async name => {
    const ws = path.join(dir, name), st = path.join(ws, 'starter'); await fs.mkdir(st, { recursive: true });
    const repos = []; const where = { starter: st, workspace: ws, env: path.join(st, 'corral.env'), vault: path.join(st, 'corral.vault'), out: path.join(st, '.corral', 'out'), repos: path.join(st, 'repos.txt') };
    return { ws, st, repos, where, state: memory(), secrets: memory() };
  };
  const pc = await side('pc'), tel = await side('tel');
  await fs.writeFile(pc.where.repos, 'api\n'); await fs.writeFile(path.join(pc.st, '.gitignore'), 'corral.env\ncorral.vault\n.corral/\n'); await fs.writeFile(pc.where.env, 'CORRAL_ORG=acme\n'); await fs.writeFile(pc.where.vault, 'encrypted-1');
  git(pc.st, 'init', '-q'); git(pc.st, 'add', '-A'); git(pc.st, 'commit', '-qm', 's');
  const api = path.join(pc.ws, 'api'); await fs.mkdir(api); git(api, 'init', '-q'); await fs.writeFile(path.join(api, 'a.txt'), 'a\n'); git(api, 'add', '-A'); git(api, 'commit', '-qm', 'a'); pc.repos.push({ name: 'api', enabled: true, dir: api, cloned: true });
  const make = (s, id, link) => createSyncer({ state: s.state, secrets: s.secrets, t, version: '1', where: () => s.where, repos: () => s.repos, git: () => 'git', id: () => id, name: () => id, tell: m => told.push(m), isPrivate, link, lockVault: async () => { s.locked = true; }, about: async () => ({ name: 'Ana' }),
    refresh: async () => { for (const n of ['api']) if (!s.repos.some(r => r.name === n) && await read(path.join(s.ws, n, '.git', 'HEAD'))) s.repos.push({ name: n, enabled: true, dir: path.join(s.ws, n), cloned: true }); } });
  pc.sync = make(pc, 'computer-1111', null);
  const token = crypto.randomBytes(32).toString('base64url'), port = await new Promise(r => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => r(p)); }); });
  const mem = memory(); await mem.update('corral:mobile', { enabled: true, via: 'address', address: 'https://pc.example.org', port }); await mem.update('corral:mobile:devices', [{ id: 'd', name: 'phone', hash: crypto.createHash('sha256').update(token).digest('hex'), ...rights }]);
  const server = createMobile({ root, ui, lang: () => 'en', mode: () => '', isTrusted: () => true, state: mem, secrets: mem, bind: () => ({ dispose() {} }), confirmAtComputer: async (_t, _d, b) => b[0], exec: async () => ({ code: 127 }), pack: async () => ({ tokens: {} }), sync: pc.sync, workspace: () => pc.ws });
  await server.apply(); ctx.after(() => server.dispose());
  const link = createLink({ saved: () => ({ address: 'http://127.0.0.1:' + port, token, name: 'pc' }), t });
  const s = await link.pack('@starter', [], true); await fs.rm(tel.st, { recursive: true }); await require('../core/sync.cjs').createSync().clone(tel.st, 'computer-1111', s); await s.done();
  tel.sync = make(tel, 'phone-22222222', link); ctx.after(() => { pc.sync.dispose(); tel.sync.dispose(); });
  return { dir, pc, tel, link, server, port, token, told };
}

test('the whole workspace over the link: repositories copied, then both ways, settings and vault included', async ctx => {
  const w = await pair(ctx); assert.equal(await w.tel.sync.run(), true, w.tel.sync.state().error);
  assert.deepEqual([await read(w.tel.where.env), await read(w.tel.where.vault)], ['CORRAL_ORG=acme\n', 'encrypted-1']); assert.deepEqual(w.tel.sync.state().missing.map(r => r.name), ['api']);
  await w.tel.sync.handle({ type: 'sync:fetch', names: ['api'] }); await w.tel.sync.run(); assert.equal(await read(path.join(w.tel.ws, 'api/a.txt')), 'a\n');
  await fs.writeFile(path.join(w.tel.ws, 'api/b.txt'), 'phone\n'); await fs.writeFile(path.join(w.pc.ws, 'api/a.txt'), 'pc\n'); await fs.appendFile(w.tel.where.env, 'CORRAL_OWNER=@ana\n'); await fs.writeFile(w.pc.where.vault, 'encrypted-2');
  await w.tel.sync.run(); assert.equal(w.tel.sync.state().error, '');
  for (const s of [w.pc, w.tel]) assert.deepEqual([await read(path.join(s.ws, 'api/a.txt')), await read(path.join(s.ws, 'api/b.txt')), await read(s.where.vault), /OWNER=@ana/.test(await read(s.where.env))], ['pc\n', 'phone\n', 'encrypted-2', true]);
  assert.ok(w.tel.locked, 'the vault open in memory was the former one'); assert.ok((await fs.readdir(path.join(w.tel.where.out, 'backups/sync'))).some(f => f.startsWith('corral.vault.')));
  // both vaults changed: one is chosen, the other one kept
  await fs.writeFile(w.pc.where.vault, 'pc-3'); await fs.writeFile(w.tel.where.vault, 'tel-3'); await w.tel.sync.run(); assert.equal(w.tel.sync.state().files.vault, true); assert.deepEqual([await read(w.pc.where.vault), await read(w.tel.where.vault)], ['pc-3', 'tel-3']);
  await w.tel.sync.handle({ type: 'sync:resolve', name: 'corral.vault', choice: { how: 'mine' } }); assert.equal(await read(w.pc.where.vault), 'tel-3'); assert.equal(w.tel.sync.state().files.vault, false);
  // the same line on both sides
  await fs.writeFile(path.join(w.pc.ws, 'api/b.txt'), 'x\n'); await fs.writeFile(path.join(w.tel.ws, 'api/b.txt'), 'y\n'); await w.tel.sync.run();
  const c = w.tel.sync.state().repos.find(r => r.name === 'api').conflicts; assert.deepEqual([c.length, c[0].kind, c[0].files], [1, 'work', ['b.txt']]);
  await w.tel.sync.handle({ type: 'sync:resolve', name: 'api', choice: { kind: 'work', branch: 'main', how: 'mine' } }); assert.equal(await read(path.join(w.pc.ws, 'api/b.txt')), 'y\n'); assert.deepEqual(w.tel.sync.state().repos.find(r => r.name === 'api').conflicts, []);
});

test('a phone without the right, a computer out of reach, a public repository: refused, and said', async ctx => {
  const w = await pair(ctx); w.pc.repos.length = 0; const call = (p, token = w.token) => fetch('http://127.0.0.1:' + w.port + p, { headers: { Authorization: 'Bearer ' + token } }).then(r => r.status);
  assert.deepEqual([await call('/api/sync/vault', 'x'.repeat(43)), await call('/api/sync/list')], [401, 200]);
  const plain = await pair(ctx).then(async x => { await x.server.handle({ postMessage: async () => {} }, { type: 'mobile:unpair', id: 'd' }); return fetch('http://127.0.0.1:' + x.port + '/api/sync/files', { headers: { Authorization: 'Bearer ' + x.token } }).then(r => r.status); }); assert.equal(plain, 401);
  await w.server.stop(); assert.equal(await w.tel.sync.run(), false); assert.match(w.tel.sync.state().error, /does not answer/); assert.equal(await w.tel.sync.run({ by: 'time' }), true, 'by itself, an absence is no news');
  const open = await pair(ctx, { isPrivate: async () => false }); git(open.pc.st, 'remote', 'add', 'origin', path.join(open.dir, 'nowhere.git')); await open.pc.sync.handle({ type: 'sync:set', forge: true }); await open.pc.sync.run();
  const row = open.pc.sync.state().repos.find(r => r.name === '@starter'); assert.match(row.skipped, /public repository/); assert.equal(row.error || '', '');
});

test('a phone only paired cannot read the workspace; the installation is agreed at the computer and serves once', async ctx => {
  const w = await pair(ctx, { rights: { offline: true } }).catch(e => e); assert.match(w.message, /Not allowed/);
  const x = await pair(ctx); let m; await x.server.handle({ postMessage: async y => { m = y; } }, { type: 'mobile:install' });
  assert.match(m.command, /^curl -fsS https:\/\/pc\.example\.org\/install\/[A-Z0-9]{20} \| sh$/); const at = 'http://127.0.0.1:' + x.port + '/install/' + /install\/(\w+)/.exec(m.command)[1];
  const script = await fetch(at).then(r => r.text()); assert.equal(spawnSync('sh', ['-n'], { input: script }).status, 0); assert.match(script, /^#!\/bin\/sh/);
  const dir = await temp(ctx); await fs.writeFile(path.join(dir, 'app.tgz'), Buffer.from(await fetch(at + '/app.tgz').then(r => r.arrayBuffer()))); assert.equal(spawnSync('tar', ['-xzf', 'app.tgz'], { cwd: dir }).status, 0);
  for (const f of ['package.json', 'extension.cjs', 'standalone/corral.cjs', 'services/forge.mjs', 'services/ci/', 'data/env-keys.json', 'media/corral.js']) assert.ok(await fs.stat(path.join(dir, f)).then(() => 1, () => 0), f);
  assert.equal(await fs.stat(path.join(dir, 'test')).then(() => 1, () => 0), 0);
  const post = body => fetch('http://127.0.0.1:' + x.port + '/api/install', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then(r => r.status);
  assert.equal(await post({ code: 'A'.repeat(20) }), 404); assert.equal(await post({ code: at.slice(-20), name: 'Pixel' }), 200); assert.equal(await post({ code: at.slice(-20) }), 404, 'once'); assert.equal((await fetch(at)).status, 404);
});

test('the secrets of the phone are encrypted, readable by their owner only, and git gets a token over https only', async ctx => {
  const home = await temp(ctx); const s = createSecrets(home); await s.store('corral:forge-token:git.example.org', 'tok-123');
  assert.ok(!(await fs.readFile(path.join(home, 'secrets'))).includes('tok-123')); if (process.platform !== 'win32') for (const f of ['secrets', 'secrets.key']) assert.equal((await fs.stat(path.join(home, f))).mode & 0o777, 0o600, f);
  assert.equal(await createSecrets(home).get('corral:forge-token:git.example.org'), 'tok-123');
  const ask = x => spawnSync(process.execPath, [path.join(root, 'standalone/credential.cjs'), 'get'], { input: x, encoding: 'utf8', env: { ...process.env, CORRAL_HOME: home } }).stdout;
  assert.match(ask('protocol=https\nhost=git.example.org\n\n'), /password=tok-123/); assert.equal(ask('protocol=http\nhost=git.example.org\n\n'), ''); assert.equal(ask('protocol=https\nhost=evil.example.org\n\n'), '');
});

test('without VS Code: settings, files watched, edits, and a program that runs', async ctx => {
  const dir = await temp(ctx), ws = path.join(dir, 'ws'); await fs.mkdir(path.join(ws, 'starter'), { recursive: true }); const said = [];
  const m = createVscode({ home: path.join(dir, 'home'), defaults: { workspace: ws, language: 'auto' } }), v = m.vscode; m.page.tell = x => said.push(x);
  await v.workspace.getConfiguration('corral').update('language', 'fr'); assert.equal(createVscode({ home: path.join(dir, 'home') }).vscode.workspace.getConfiguration('corral').get('language'), 'fr');
  const file = path.join(ws, 'starter', 'corral.ai.json'); await fs.writeFile(file, 'one\ntwo\n'); const doc = await v.workspace.openTextDocument(v.Uri.file(file)); const e = new v.WorkspaceEdit(); e.replace(doc.uri, new v.Range(doc.positionAt(4), doc.positionAt(7)), 'TWO'); await v.workspace.applyEdit(e); assert.equal(await read(file), 'one\nTWO\n');
  await v.workspace.fs.delete(v.Uri.file(file), { useTrash: true }); assert.equal(await read(file), null); assert.equal((await fs.readdir(path.join(ws, '.corral-trash'))).length, 1);
  if (process.platform === 'win32') return;
  const term = v.window.createTerminal({ name: 'x', shellPath: 'sh', cwd: ws, env: { WORD: 'hello' } }); const closed = new Promise(r => v.window.onDidCloseTerminal(r)); term.sendText('echo "$WORD-$PWD"; exit 3'); assert.equal(await closed, term); assert.ok(said.some(x => x.type === 'mobile:term' && x.data?.includes('hello-' + ws))); assert.equal(term.exitStatus.code, 3);
});

test('started as on Android: the page is there, for this device only', { skip: process.platform === 'win32' }, async ctx => {
  const dir = await temp(ctx), port = await new Promise(r => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => r(p)); }); });
  await fs.writeFile(path.join(dir, 'android.cjs'), "Object.defineProperty(process, 'platform', { value: 'android' });");
  const env = { ...process.env, HOME: dir, CORRAL_HOME: path.join(dir, 'c'), CORRAL_PORT: String(port), NODE_OPTIONS: '--require ' + path.join(dir, 'android.cjs') }; delete env.NODE_TEST_CONTEXT;
  const child = spawn(process.execPath, [path.join(root, 'standalone/corral.cjs'), 'serve'], { env }); let out = ''; child.stdout.on('data', d => { out += d; }); child.stderr.on('data', d => { out += d; }); const gone = new Promise(r => child.on('close', r)); ctx.after(async () => { child.kill('SIGTERM'); await gone; });
  for (let i = 0; i < 100 && !/127\.0\.0\.1/.test(out); i++) await new Promise(r => setTimeout(r, 100)); assert.match(out, /Corral .*127\.0\.0\.1/);
  const at = 'http://127.0.0.1:' + port; assert.match(await fetch(at).then(r => r.text()), /data-local/);
  const local = c => fetch(at + '/api/local', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Corral-Control': c }, body: '{}' }); assert.equal((await local('x')).status, 403, 'another app of the phone does not get in');
  const { link } = await (await local(await read(path.join(dir, 'c/control')))).json(); const code = link.split('#')[1];
  const me = await fetch(at + '/api/pair', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code, name: 'x' }) }).then(r => r.json()); assert.ok(me.token);
  assert.equal((await fetch(at + '/install/' + 'A'.repeat(20))).status, 404);
});
