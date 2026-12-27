'use strict';
// The command `corral` of the terminals of VS Code, through its real files and its real socket; the environments of an import.
const { vscode, context } = require('./helpers/vscode-mock.cjs');
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { spawn, execFileSync } = require('node:child_process');
const { createShell } = require('../core/shell.cjs');
const vaultfile = require('../core/vaultfile.cjs');
const envfile = require('../core/envfile.cjs');

const windows = process.platform === 'win32';
const typed = (shell, args, { cwd, stop } = {}) => new Promise(done => {
  const env = { ...process.env, ...shell.env, PATH: shell.bin + path.delimiter + process.env.PATH };
  const p = windows ? spawn('corral.cmd', args.map(a => (/\s/.test(a) ? '"' + a + '"' : a)), { cwd, env, shell: true }) : spawn('sh', ['-c', 'corral "$@"', 'sh', ...args], { cwd, env });
  let out = ''; p.stdout.on('data', d => { out += d; }); p.stderr.on('data', d => { out += d; });
  p.on('close', code => done({ out, code })); stop?.(p);
});
async function folder(t) { const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'corral sh é-')); t.after(() => fs.rm(dir, { recursive: true, force: true })); return dir; }

test('corral in a terminal: the words as typed, the folder, the output, the result', async t => {
  const dir = await folder(t), seen = [];
  const shell = createShell({ storage: path.join(dir, 'storage'), name: 'w', run: async (args, { out, cwd }) => { seen.push([args, cwd]); out('été ' + args.length, 'ok'); return args[0] !== 'bad'; } });
  t.after(() => shell.dispose()); await shell.ready;
  const r = await typed(shell, ['vault', 'import', 'my keys.env', '--env', 'prod'], { cwd: dir });
  assert.deepEqual([r.code, r.out.trim()], [0, 'été 5'], 'no color outside a terminal');
  assert.deepEqual(seen[0], [['vault', 'import', 'my keys.env', '--env', 'prod'], await fs.realpath(dir)]);
  assert.equal((await typed(shell, ['bad'])).code, 1);
  if (!windows) assert.equal((await fs.stat(shell.env.CORRAL_SESSION)).mode & 0o077, 0, 'the token is for this account only');
});

test('a wrong token is not served; a closed window is said; a reloaded one is found again from the same terminal', async t => {
  const dir = await folder(t), storage = path.join(dir, 's'); let ran = 0;
  const make = () => createShell({ storage, name: 'w', run: async (_a, { out }) => { ran++; out('here'); return true; } });
  const first = make(); await first.ready;
  const s = JSON.parse(await fs.readFile(first.env.CORRAL_SESSION, 'utf8')), other = path.join(dir, 'other.json');
  await fs.writeFile(other, JSON.stringify({ ...s, token: 'x'.repeat(s.token.length) }));
  assert.equal((await typed({ bin: first.bin, env: { ...first.env, CORRAL_SESSION: other } }, ['status'])).code, 1); assert.equal(ran, 0);
  first.dispose();
  const closed = await typed(first, ['status']); assert.equal(closed.code, 1); assert.match(closed.out, /Open a new terminal/);
  const second = make(); await second.ready; t.after(() => second.dispose());
  assert.equal((await typed(first, ['status'])).out.trim(), 'here');
});

test('Ctrl+C in the terminal cancels the command', { skip: windows }, async t => {
  const dir = await folder(t); let cancelled;
  const gone = new Promise(done => { cancelled = done; });
  const shell = createShell({ storage: dir, name: 'w', run: (_a, { out, token }) => new Promise(done => { out('started'); token.onCancellationRequested(() => { cancelled(true); done(false); }); }) });
  t.after(() => shell.dispose()); await shell.ready;
  const env = { ...process.env, ...shell.env }, p = spawn(process.execPath, [path.join(shell.bin, 'corral.cjs'), 'x'], { env });
  p.stdout.once('data', () => p.kill('SIGINT')); const code = new Promise(done => p.on('close', done));
  assert.equal(await gone, true); assert.equal(await code, 130);
});

test('an import goes into the environments chosen, key by key if wanted; a value already there can stay', () => {
  const start = vaultfile.setEntry(vaultfile.empty(), 'api', 'A', ['prod'], 'old', true), text = 'A=new\nB=2\nEMPTY=\nC=3\n';
  let r = vaultfile.importDotenv(start, 'api', ['staging', 'prod'], text, envfile.parse, { keep: true });
  assert.deepEqual([r.count, r.kept, r.empty], [3, ['A (prod)'], ['EMPTY']]);
  assert.deepEqual(['dev', 'staging', 'prod'].map(e => vaultfile.get(r.payload, 'api', 'A', e)), [undefined, 'new', 'old']);
  r = vaultfile.importDotenv(start, 'api', [], text, envfile.parse, { only: { A: { envs: ['prod'] }, B: { envs: ['dev'], secret: false } } });
  assert.equal(r.count, 2); assert.equal(vaultfile.get(r.payload, 'api', 'A', 'prod'), 'new'); assert.equal(vaultfile.get(r.payload, 'api', 'B', 'prod'), undefined); assert.equal(vaultfile.get(r.payload, 'api', 'C', 'dev'), undefined);
  assert.equal(vaultfile.inventory(r.payload).find(x => x.scope === 'api').keys.find(k => k.key === 'B').secret, false);
  assert.deepEqual(['.env.production', 'C:\\x\\cles.prod.env', '.env.local', 'cles.env', 'reproduction.env'].map(vaultfile.envsOfFile), [['prod'], ['prod'], ['dev'], [], []]);
});

test('vault import: from the folder of the terminal, never into dev without a word; what gives values away asks in VS Code', async t => {
  const root = await folder(t), st = path.join(root, 'starter'), api = path.join(root, 'api');
  await fs.mkdir(st); await fs.mkdir(api); for (const d of [st, api]) execFileSync('git', ['init', '-q'], { cwd: d });
  await fs.writeFile(path.join(st, 'repos.txt'), 'api\n'); await fs.writeFile(path.join(st, 'corral.env'), 'CORRAL_ORG=acme\n'); await fs.writeFile(path.join(api, 'cles.env'), 'TOKEN_A=1\nURL_B=2\n');
  const pass = 'a passphrase for the tests', file = path.join(st, 'corral.vault'); await vaultfile.write(file, pass, vaultfile.empty());
  const saved = { key: process.env.CORRAL_VAULT_KEY, warn: vscode.window.showWarningMessage, pick: vscode.window.showQuickPick, open: vscode.window.showOpenDialog };
  process.env.CORRAL_VAULT_KEY = pass; vscode.workspace.workspaceFolders = [{ uri: vscode.Uri.file(st) }];
  const msgs = [], view = { postMessage: async m => { msgs.push(m); return true; } };
  const host = require('../host.cjs').createHost(context, { engine: () => ({ status: async () => ({ files: [] }) }), ghPath: () => 'gh', gitPath: () => 'git', onSelectRepo: async () => {}, openPanel: async () => {}, record: async () => {}, authorize: async () => {} });
  await host.handle(view, { type: 'fleet:refresh' });
  t.after(async () => { await host.execute('vault lock', () => {}); if (saved.key === undefined) delete process.env.CORRAL_VAULT_KEY; else process.env.CORRAL_VAULT_KEY = saved.key; Object.assign(vscode.window, { showWarningMessage: saved.warn, showQuickPick: saved.pick, showOpenDialog: saved.open }); host.dispose?.(); });
  const shell = createShell({ storage: path.join(root, 'storage'), name: 'w', run: (args, { out, cwd, token }) => host.execute(args, out, { cwd, token }) });
  t.after(() => shell.dispose()); await shell.ready;
  const holds = async key => { const p = await vaultfile.read(file, pass); return ['dev', 'staging', 'prod'].filter(e => vaultfile.get(p, 'api', key, e) !== undefined); };

  let r = await typed(shell, ['vault', 'import', 'cles.env', '--env', 'staging,prod', '--repo', 'api'], { cwd: api });
  assert.equal(r.code, 0, r.out); assert.deepEqual(await holds('TOKEN_A'), ['staging', 'prod']);
  r = await typed(shell, ['vault', 'import', 'none.env', '--env', 'prod', '--repo', 'api'], { cwd: api }); assert.equal(r.code, 1); assert.match(r.out, /none\.env/);
  r = await typed(shell, ['vault', 'import', 'cles.env', '--env', 'prod,nope', '--repo', 'api'], { cwd: api }); assert.equal(r.code, 1); assert.match(r.out, /nope/);

  const picks = []; vscode.window.showQuickPick = async (items, o) => { picks.push(o); return undefined; };
  await host.execute('vault import ' + JSON.stringify(path.join(api, 'cles.env')) + ' --repo api', () => {});
  assert.equal(picks.length, 1); assert.equal(picks[0].canPickMany, true); assert.deepEqual(await holds('URL_B'), ['staging', 'prod'], 'nothing chosen, nothing written');

  const asked = []; vscode.window.showWarningMessage = async (m, o) => { asked.push(o.detail); return undefined; };
  r = await typed(shell, ['vault', 'get', 'TOKEN_A', '--env', 'prod', '--repo', 'api', '--reveal'], { cwd: api });
  assert.equal(asked.length, 1); assert.equal(r.code, 1); assert.doesNotMatch(r.out, /TOKEN_A = 1/);
  await host.execute('vault get TOKEN_A --env prod --repo api --reveal', () => {}); assert.equal(asked.length, 1, 'typed in Corral itself: as before');

  // the form of the Vault screen: names to the page, never a value
  vscode.window.showOpenDialog = async () => [{ fsPath: path.join(api, 'cles.env') }]; msgs.length = 0;
  await host.handle(view, { type: 'vault:import', scope: 'api', ask: 'a1' });
  const plan = msgs.find(m => m.type === 'vault:importPlan'); assert.deepEqual(plan.keys.map(k => k.key), ['TOKEN_A', 'URL_B']); assert.ok(plan.keys.every(k => !('value' in k)));
  await host.handle(view, { type: 'vault:importApply', ask: 'a1', scope: 'api', keep: false, keys: { URL_B: { envs: ['dev'], secret: false } } });
  assert.deepEqual([await holds('URL_B'), await holds('TOKEN_A')], [['dev', 'staging', 'prod'], ['staging', 'prod']]);
});
