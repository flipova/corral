'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const starter = require('../core/starter.cjs');
const envfile = require('../core/envfile.cjs');
const vaultfile = require('../core/vaultfile.cjs');
const conformity = require('../core/conformity.cjs');
const cli = require('../core/cli.cjs');
const legacy = require('../core/vault.cjs');

const tmp = () => fs.mkdtemp(path.join(os.tmpdir(), 'corral-fleet-'));

test('repos.txt: parsed with comments, disabled and duplicate lines kept', () => {
  const text = '# my repositories\nflipova.app\n# flipova.old\n\nflipova.app\nnot a name\n';
  const m = starter.parseRepos(text);
  assert.equal(starter.serialize(m), text);
  assert.deepEqual(starter.repos(text).map(r => [r.name, r.enabled]), [['flipova.app', true], ['flipova.old', false]]);
  assert.equal(m.rows.find(r => r.duplicate).name, 'flipova.app');
});

test('repos.txt: add, toggle, move and remove keep every other line', () => {
  let t = '# my head\na\nb\n';
  t = starter.edit.add(t, 'c').text;
  assert.equal(t, '# my head\na\nb\nc\n');
  assert.equal(starter.edit.add(t, 'c').changed, false);
  t = starter.edit.toggle(t, 'b', false).text;
  assert.equal(t, '# my head\na\n# b\nc\n');
  assert.equal(starter.edit.add(t, 'b').text, '# my head\na\nb\nc\n');
  t = starter.edit.move(t, 'c', -1).text;
  assert.equal(t, '# my head\na\nc\n# b\n');
  assert.equal(starter.edit.move(t, 'a', -1).changed, false);
  t = starter.edit.remove(t, 'a').text;
  assert.equal(t, '# my head\nc\n# b\n');
  assert.equal(starter.edit.add('x\r\n', 'y').text, 'x\r\ny\r\n');
  assert.throws(() => starter.edit.add(t, '../evil'));
});

test('starter: found among the folders or their children, layout from corral.env', async () => {
  const root = await tmp();
  const s = path.join(root, 'flipova');
  await fs.mkdir(s);
  await fs.writeFile(path.join(s, 'repos.txt'), 'a\n');
  assert.equal(await starter.findStarter([root]), s);
  assert.equal(await starter.findStarter([s]), s);
  assert.equal(await starter.findStarter([path.join(root, 'nothing')]), null);
  const where = starter.layout(s, {});
  assert.equal(where.workspace, root);
  assert.equal(starter.layout(s, { CORRAL_WORKSPACE: '../ws' }).workspace, path.join(root, 'ws'));
  await fs.mkdir(path.join(root, 'stray', '.git'), { recursive: true });
  await fs.mkdir(path.join(root, 'a', '.git'), { recursive: true });
  assert.deepEqual(await starter.compareWorkspace(where, starter.repos('a\n')), ['stray']);
  const json = JSON.parse(starter.workspaceJson(where, starter.repos('a\n# b\n')));
  assert.deepEqual(json.folders.map(f => f.path), ['flipova', 'a']);
});

test('corral.env: parsed, edited in place, sources and masks', () => {
  const text = '# config\nCORRAL_ORG=flipova\nexport GITHUB_TOKEN="ghp_abcdefghijkl"\n';
  assert.deepEqual(envfile.parse(text), { CORRAL_ORG: 'flipova', GITHUB_TOKEN: 'ghp_abcdefghijkl' });
  const t2 = envfile.set(text, 'CORRAL_ORG', 'other org');
  assert.equal(t2, '# config\nCORRAL_ORG="other org"\nexport GITHUB_TOKEN="ghp_abcdefghijkl"\n');
  assert.equal(envfile.unset(t2, 'GITHUB_TOKEN'), '# config\nCORRAL_ORG="other org"\n');
  assert.equal(envfile.set('', 'CORRAL_NODE', '22'), 'CORRAL_NODE=22\n');
  assert.throws(() => envfile.set('', 'bad key', 'x'));
  assert.throws(() => envfile.set('', 'CORRAL_NODE', 'a\nb'));
  const rows = Object.fromEntries(envfile.state(text, { CORRAL_HOST: 'gitlab.com' }).map(r => [r.key, r]));
  assert.equal(rows.GITHUB_TOKEN.shown, 'ghp••••kl');
  assert.equal(rows.GITHUB_TOKEN.source, 'file');
  assert.equal(rows.CORRAL_HOST.source, 'process');
  assert.equal(rows.CORRAL_GIT_PROTOCOL.source, 'default');
  assert.equal(rows.CORRAL_WORKSPACE.source, 'unset');
  assert.ok(envfile.KNOWN.length > 25);
  assert.deepEqual(envfile.readiness(text), { token: true, org: true, host: 'github.com' });
});

test('corral.vault: compatible with the CLI format both ways', async () => {
  const payload = { v: 2, shared: { SENTRY_DSN: { secret: false, dev: 'd', prod: 'p' } }, repos: { 'flipova.app': { API_KEY: { secret: true, value: 'all' } } } };
  const envelope = await vaultfile.seal(payload, 'correct horse');
  // the reader the extension had before (and the CLI's) opens what is written now
  const back = await legacy.decodeVault(JSON.stringify(envelope), 'correct horse');
  assert.deepEqual(back, payload);
  // an envelope written the CLI way (scryptSync, default parameters) opens here
  const salt = crypto.randomBytes(16), iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', crypto.scryptSync('pw', salt, 32), iv);
  const data = Buffer.concat([c.update(JSON.stringify(payload), 'utf8'), c.final()]);
  const cliEnvelope = { v: 1, alg: 'aes-256-gcm', kdf: 'scrypt', salt: salt.toString('base64'), iv: iv.toString('base64'), tag: c.getAuthTag().toString('base64'), data: data.toString('base64') };
  assert.deepEqual(await vaultfile.unseal(cliEnvelope, 'pw'), payload);
  await assert.rejects(vaultfile.unseal(cliEnvelope, 'wrong'), e => e.code === 'PASSPHRASE');
});

test('corral.vault: entries, resolution, inventory without values', async () => {
  let p = vaultfile.empty();
  p = vaultfile.setEntry(p, 'shared', 'SENTRY_DSN', ['dev', 'staging', 'prod'], 'shared-dsn', false);
  p = vaultfile.setEntry(p, 'flipova.app', 'SENTRY_DSN', ['prod'], 'app-dsn');
  p = vaultfile.setEntry(p, 'flipova.app', 'API_KEY', ['dev'], 'k');
  const prod = vaultfile.resolve(p, 'flipova.app', 'prod');
  assert.deepEqual(prod.map(r => [r.key, r.value, r.origin]), [['SENTRY_DSN', 'app-dsn', 'repo']]);
  const dev = vaultfile.resolve(p, 'flipova.app', 'dev');
  assert.deepEqual(dev.map(r => [r.key, r.origin]), [['API_KEY', 'repo'], ['SENTRY_DSN', 'shared']]);
  const inv = vaultfile.inventory(p);
  assert.equal(JSON.stringify(inv).includes('app-dsn'), false);
  assert.deepEqual(inv.find(s => s.scope === 'flipova.app').keys.map(k => k.key), ['API_KEY', 'SENTRY_DSN']);
  // an older entry with `value` keeps the other environments when one is changed or removed
  let q = { v: 2, shared: {}, repos: { r: { X: { secret: true, value: 'v' } } } };
  q = vaultfile.setEntry(q, 'r', 'X', ['dev'], 'd');
  assert.deepEqual(q.repos.r.X, { secret: true, dev: 'd', staging: 'v', prod: 'v' });
  q = vaultfile.unsetEntry(q, 'r', 'X', 'dev').payload;
  assert.deepEqual(q.repos.r.X, { secret: true, staging: 'v', prod: 'v' });
  // one environment at a time: the others stay, filled or to fill; the key goes with the last one
  const w = { v: 2, shared: {}, repos: { r: { K: { secret: true, note: 'n', prod: 'p', pending: ['staging'] } } } };
  let u = vaultfile.unsetEntry(w, 'r', 'K', ['prod']); assert.deepEqual([u.removed, u.gone, u.payload.repos.r.K], [['prod'], false, { secret: true, note: 'n', pending: ['staging'] }]);
  assert.equal(vaultfile.unsetEntry(w, 'r', 'K', 'dev').changed, false);
  u = vaultfile.unsetEntry(u.payload, 'r', 'K', 'staging'); assert.deepEqual([u.gone, u.payload.repos], [true, {}]);
  u = vaultfile.unsetEntry(q, 'r', 'X', ['staging', 'prod']); assert.deepEqual([u.removed, u.gone], [['staging', 'prod'], true]); assert.throws(() => vaultfile.unsetEntry(q, 'r', 'X', 'nope'));
  q = vaultfile.unsetEntry(q, 'r', 'X', null).payload;
  assert.deepEqual(q.repos, {});
  assert.throws(() => vaultfile.setEntry(p, 'shared', 'K', ['qa'], 'v'));
  assert.throws(() => vaultfile.setEntry(p, 'shared', 'K', ['dev'], ''));
  const imported = vaultfile.importDotenv(vaultfile.empty(), 'r', 'dev', 'A=1\nSECRET_TOKEN=xyz\n', envfile.parse);
  assert.equal(imported.count, 2);
  assert.equal(imported.payload.repos.r.SECRET_TOKEN.secret, true);
  assert.equal(imported.payload.repos.r.A.secret, false);
  assert.equal(vaultfile.exportLines([{ key: 'A', value: "it's" }]), "export A='it'\\''s'");
  assert.match(vaultfile.environmentDoc(p, 'flipova.app'), /\| `API_KEY` \| this repo \| dev \| \*\*secret\*\* \|/);
});

test('corral.vault: written atomically with a backup, the key file read', async () => {
  const dir = await tmp();
  const file = path.join(dir, 'corral.vault');
  await vaultfile.write(file, 'pw', vaultfile.empty(), path.join(dir, 'bak'));
  await vaultfile.write(file, 'pw', vaultfile.setEntry(vaultfile.empty(), 'shared', 'A', ['dev'], '1'), path.join(dir, 'bak'));
  assert.equal(vaultfile.get(await vaultfile.read(file, 'pw'), 'shared', 'A', 'dev'), '1');
  assert.equal((await fs.readdir(path.join(dir, 'bak'))).length, 1);
  assert.equal(await vaultfile.knownPassphrase({}, dir), null);
  await vaultfile.writeKeyFile('secret phrase', dir);
  assert.deepEqual(await vaultfile.knownPassphrase({}, dir), { source: '~/.corral/key', passphrase: 'secret phrase' });
  assert.equal((await vaultfile.knownPassphrase({ CORRAL_VAULT_KEY: 'x' }, dir)).source, 'CORRAL_VAULT_KEY');
  await vaultfile.removeKeyFile(dir);
  assert.equal(await vaultfile.knownPassphrase({}, dir), null);
});

test('conformity: a bare clone, then the proposed files', async () => {
  const dir = await tmp();
  await fs.mkdir(path.join(dir, '.git', 'hooks'), { recursive: true });
  await fs.writeFile(path.join(dir, 'package.json'), '{}');
  const git = { origin: async () => 'https://github.com/o/r.git', tracked: async () => ['.env', 'a/.env.local', '.env.example'], status: async () => ({ files: [], ahead: 0, behind: 0 }) };
  const rows = Object.fromEntries((await conformity.check(dir, git)).map(r => [r.id, r]));
  assert.equal(rows.cloned.ok, true);
  assert.equal(rows.readme.ok, false);
  assert.equal(rows['env-tracked'].detail, '.env, a/.env.local');
  assert.equal(rows.clean.ok, true);
  const ctx = { repo: 'r', env: { CORRAL_ORG: 'flipova', CORRAL_LICENSE: 'MIT' } };
  assert.match((await conformity.propose(dir, 'license', ctx)).text, /MIT License[\s\S]*flipova/);
  assert.match((await conformity.propose(dir, 'dependabot', ctx)).text, /package-ecosystem: "npm"/);
  assert.match((await conformity.propose(dir, 'codeowners', ctx)).text, /\* @flipova/);
  assert.match((await conformity.propose(dir, 'gitignore', ctx)).text, /\.env\n\.env\.\*\n!\.env\.example/);
  const guard = await conformity.propose(dir, 'guard', ctx);
  await fs.writeFile(path.join(dir, guard.file), guard.text);
  assert.equal(Object.fromEntries((await conformity.check(dir, git)).map(r => [r.id, r.ok])).guard, true);
  const missing = await conformity.check(path.join(dir, 'none'), git);
  assert.equal(missing[0].ok, false);
  assert.equal(missing.filter(r => r.ok === null).length, conformity.CHECKS.length - 1);
  assert.deepEqual(conformity.score(missing), { ok: 0, total: 1 });
});

test('cli: tokens, flags, matching, help and completion', async () => {
  assert.deepEqual(cli.tokenize('vault set "MY KEY" --env dev'), ['vault', 'set', 'MY KEY', '--env', 'dev']);
  assert.deepEqual(cli.tokenize("exec -- log --oneline 'a b'"), ['exec', '--', 'log', '--oneline', 'a b']);
  assert.throws(() => cli.tokenize('"open'));
  const a = cli.parseArgs(['K', '--env', 'dev', '--shared', '--repo=x', '--', 'npm', 'start'], ['shared']);
  assert.deepEqual(a, { _: ['K'], flags: { env: 'dev', shared: true, repo: 'x' }, rest: ['npm', 'start'] });
  assert.deepEqual(cli.match(['vault', 'set', 'K']).words, ['vault', 'set']);
  assert.deepEqual(cli.match(['vault']).words, ['vault']);
  assert.equal(cli.match(['nope']), null);
  assert.deepEqual(cli.complete('corral vault re'), ['rekey', 'resolve']);
  assert.ok(cli.helpText('fr').some(l => l.includes('Créer le coffre')));
  const seen = [], out = [];
  const ctx = { language: 'fr', out: (t, tone) => out.push([t, tone]), api: { vaultSet: async (args) => seen.push(args) } };
  await cli.run('corral vault set API_KEY --env all --repo flipova.app', ctx);
  assert.deepEqual(seen[0].flags, { env: 'all', repo: 'flipova.app' });
  assert.equal(await cli.run('frobnicate', ctx), null);
  assert.equal(out[0][1], 'bad');
  await assert.rejects(cli.run('vault set K --env qa', ctx));
  await cli.run('help vault', ctx);
  assert.ok(out.some(([t]) => t.startsWith('corral vault init')));
  assert.deepEqual(cli.splitScript('status; fetch\npull'), ['status', 'fetch', 'pull']);
  // every command of the help points to a function and a screen
  for (const c of cli.COMMANDS) assert.ok(c.api && c.screen && c.en && c.fr, c.words.join(' '));
});

test('the workspace file follows the fleet and keeps what belongs to the person', () => {
  const starter = require('../core/starter.cjs');
  const where = { starter: '/w/flipova', workspace: '/w', workspaceFile: '/w/flipova.code-workspace' };
  const current = '{\n  // mine\n  "folders": [{ "path": "flipova", "name": "Départ" }, { "path": "old" }, { "path": "../notes" }, { "path": "api", "name": "API" },],\n  "settings": { "editor.tabSize": 2 }\n}';
  const fleet = [{ name: 'api', enabled: true, cloned: true }, { name: 'app', enabled: true, cloned: true }, { name: 'old', enabled: false, cloned: true }, { name: 'web', enabled: true, cloned: false }];
  const r = starter.mergeWorkspace(where, current, fleet, ['/w/extra']);
  const data = JSON.parse(r.text);
  assert.deepEqual(data.folders, [{ path: 'flipova', name: 'Départ' }, { path: '../notes' }, { path: 'api', name: 'API' }, { path: 'app' }, { path: 'extra' }]);
  assert.deepEqual(data.settings, { 'editor.tabSize': 2 });
  assert.equal(starter.mergeWorkspace(where, '{ not json', fleet), null);
  // the folder added by hand joined repos.txt (adoptFolders): with it in the fleet, the file stays as it is
  const withExtra = [...fleet, { name: 'extra', enabled: true, cloned: true }];
  assert.equal(starter.mergeWorkspace(where, r.text, withExtra).text, r.text);
  // removed from repos.txt, a repository of the workspace folder leaves the workspace; ../notes (elsewhere) stays
  assert.deepEqual(JSON.parse(starter.mergeWorkspace(where, r.text, fleet).text).folders, [{ path: 'flipova', name: 'Départ' }, { path: '../notes' }, { path: 'api', name: 'API' }, { path: 'app' }]);
});
