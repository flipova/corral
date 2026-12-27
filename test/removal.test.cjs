'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { vscode, context } = require('./helpers/vscode-mock.cjs');
const { createFleetForge } = require('../core/fleetforge.cjs');
const removal = require('../core/removal.cjs');

const git = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t.dev', ...args], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
const run = async (cwd, args) => git(cwd, ...args);
let SECRETS = {};
const there = p => fs.access(p).then(() => true, () => false);

async function temp(t, name) { const d = await fs.mkdtemp(path.join(os.tmpdir(), name)); t.after(() => fs.rm(d, { recursive: true, force: true })); return d; }

/** What this file changes for everyone, as it was before its first test: a test may build two fleets, and the CI runs all the files in one process. */
const saved = { fetch: globalThis.fetch, env: { ...process.env }, box: vscode.window.showInputBox, warn: vscode.window.showWarningMessage, pick: vscode.window.showQuickPick, fs: vscode.workspace.fs };

/** A fleet of real repositories (`one`, `two`), their origins on disk, and a forge that answers over a fake `fetch`. */
async function fleet(t, { host = 'github.com', api = 'https://api.github.com', kind, lfs, deny, renamed, scopes } = {}) {
  const root = await temp(t, 'corral-delete-');
  const origins = path.join(root, 'origins', 'acme'), ws = path.join(root, 'ws'), st = path.join(ws, 'starter');
  await fs.mkdir(origins, { recursive: true }); await fs.mkdir(st, { recursive: true });
  git(st, 'init', '-q');
  await fs.writeFile(path.join(st, 'repos.txt'), 'one\ntwo\nthree\n');
  await fs.writeFile(path.join(st, 'repos.deps.txt'), 'one\ntwo\nthree [deps=two]\n');
  await fs.writeFile(path.join(st, 'corral.env'), 'CORRAL_ORG=acme\nCORRAL_HOST=' + host + '\nCORRAL_TOKEN=x\n' + (kind ? 'CORRAL_FORGE=' + kind + '\n' : ''));
  for (const n of ['one', 'two']) {
    git(root, 'init', '-q', '--bare', '-b', 'main', path.join(origins, n + '.git'));
    git(ws, 'init', '-q', '-b', 'main', n);
    const d = path.join(ws, n);
    await fs.writeFile(path.join(d, 'a.txt'), n);
    if (lfs) await fs.writeFile(path.join(d, '.gitattributes'), '*.psd filter=lfs diff=lfs\n');
    git(d, 'add', '.'); git(d, 'commit', '-qm', 'first of ' + n);
    git(d, 'remote', 'add', 'origin', path.join(origins, n + '.git')); git(d, 'push', '-q', '-u', 'origin', 'main');
  }
  // the address of the forge leads to the folder of the origins
  // the tokens of this computer come before those of corral.env
  for (const k of ['CORRAL_TOKEN', 'GITHUB_TOKEN', 'GH_TOKEN', 'GITLAB_TOKEN', 'GL_TOKEN', 'GITEA_TOKEN', 'FORGEJO_TOKEN']) delete process.env[k];
  Object.assign(process.env, { GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'url.' + origins + '/.insteadOf', GIT_CONFIG_VALUE_0: 'https://' + host + '/acme/' });
  const calls = [];
  const alive = new Set(['one', 'two']);
  const hook = {};
  globalThis.fetch = async (url, init) => {
    const other = await hook.fetch?.(url, init);
    if (other) return other;
    const route = decodeURIComponent(String(url)).replace(api, '');
    calls.push(init.method + ' ' + route);
    const answer = (status, body) => ({ ok: status < 400, status, headers: new Map(scopes ? [['x-oauth-scopes', scopes]] : []), text: async () => (body ? JSON.stringify(body) : '') });
    const m = /^\/(?:repos|projects)\/acme\/([^/?]+)$/.exec(route);
    if (!m) return answer(200, []);
    if (m[1] === renamed) return answer(200, { name: 'other', path: 'other' });
    if (!alive.has(m[1])) return answer(404, { message: 'Not Found' });
    if (init.method === 'DELETE') { if (deny) return answer(403, { message: 'Must have admin rights' }); alive.delete(m[1]); return answer(204); }
    return answer(200, { name: m[1], path: m[1], private: true, visibility: 'private', pushed_at: '2026-01-02T00:00:00Z', permissions: kind === 'gitlab' ? {} : { admin: true } });
  };
  const trash = [], asked = [];
  vscode.workspace.fs = { delete: async (u, o) => { trash.push([path.basename(u.fsPath), o.useTrash]); await fs.rm(u.fsPath, { recursive: true }); } };
  vscode.window.showWarningMessage = async (m, o, b) => { asked.push(m + '\n' + (o?.detail || '')); return b; };
  t.after(() => { globalThis.fetch = saved.fetch; for (const k of Object.keys(process.env)) if (!(k in saved.env)) delete process.env[k]; Object.assign(process.env, saved.env); vscode.window.showInputBox = saved.box; vscode.window.showWarningMessage = saved.warn; vscode.window.showQuickPick = saved.pick; vscode.workspace.fs = saved.fs; });
  vscode.workspace.workspaceFolders = [{ uri: vscode.Uri.file(st) }];
  const msgs = [];
  const view = { postMessage: async m => { msgs.push(m); return true; } };
  const { createHost } = require('../host.cjs');
  const store = { ...context, secrets: { get: async k => SECRETS[k], store: async () => {}, delete: async () => {} } };
  const h = createHost(store, { engine: () => ({ status: async () => ({ files: [] }) }), ghPath: () => 'gh', gitPath: () => 'git', onSelectRepo: async () => {}, openPanel: async () => {}, record: async () => {}, authorize: async () => {} });
  await h.handle(view, { type: 'fleet:refresh' });
  const say = async line => { msgs.length = 0; await h.handle(view, { type: 'term:run', line }); for (let i = 0; i < 100 && !msgs.some(m => m.type === 'term:out' && /supprimés|deleted|Rien|départ|corbeille ;/.test(m.text)) && !msgs.some(m => m.tone === 'bad'); i++) await new Promise(r => setTimeout(r, 50)); await new Promise(r => setTimeout(r, 300)); return msgs.filter(m => m.type === 'term:out').map(m => m.text).join('\n'); };
  const answer = v => { vscode.window.showInputBox = async () => v; };
  const archives = async () => (await fs.readdir(path.join(ws, '.corral', 'out', 'backups', 'repos')).catch(() => fs.readdir(path.join(st, '.corral', 'out', 'backups', 'repos')).catch(() => []))).sort();
  return { ws, st, refresh: () => h.handle(view, { type: 'fleet:refresh' }), hook, calls, alive, trash, asked, msgs, say, answer, archives, list: () => fs.readFile(path.join(st, 'repos.txt'), 'utf8') };
}

test('the folder says what exists nowhere else, and a bundle holds the whole history', async t => {
  const dir = await temp(t, 'corral-facts-');
  assert.deepEqual(await removal.localFacts(path.join(dir, 'absent'), run), { exists: false });
  git(dir, 'init', '-q', '-b', 'main', 'a');
  const a = path.join(dir, 'a');
  assert.equal(await removal.bundle(a, path.join(dir, 'empty.bundle'), run), '', 'no commit: nothing to keep');
  await fs.writeFile(path.join(a, 'x'), '1'); git(a, 'add', '.'); git(a, 'commit', '-qm', 'one'); git(a, 'tag', 'v1');
  await fs.writeFile(path.join(a, 'y'), '2');
  const f = await removal.localFacts(a, run);
  assert.deepEqual(f.files, ['y']); assert.equal(f.unpushed.length, 1); assert.equal(f.stashes, 0);
  const file = await removal.bundle(a, path.join(dir, 'keep', 'a.bundle'), run);
  git(dir, 'clone', '-q', file, 'again');
  assert.equal(git(path.join(dir, 'again'), 'tag'), 'v1');
  await fs.symlink(a, path.join(dir, 'link'));
  assert.equal((await removal.localFacts(path.join(dir, 'link'), run)).refused, 'link');
});

test('the text to type and the repositories left without what they need', () => {
  assert.equal(removal.phrase('acme', ['one'], 'supprimer'), 'acme/one');
  assert.equal(removal.phrase('acme', ['one', 'two'], 'supprimer'), 'supprimer 2');
  assert.deepEqual(removal.dependents([{ name: 'a', deps: ['one'] }, { name: 'two', deps: ['one'] }], ['one', 'two']), [{ name: 'a', needs: ['one'] }]);
});

test('here and on the forge: archived, deleted, trashed, unlisted; the others stay', async t => {
  const f = await fleet(t);
  f.answer('acme/one');
  const said = await f.say('repos delete one --local --remote');
  assert.deepEqual([...f.alive], ['two'], said);
  assert.deepEqual(f.trash, [['one', true]]);
  assert.equal(await f.list(), 'two\nthree\n', said);
  assert.ok(await there(path.join(f.ws, 'two', 'a.txt')));
  const [kept] = await f.archives();
  assert.match(kept, /^one-.*\.bundle$/);
  assert.ok(!(await f.archives()).some(x => x.endsWith('.tmp')));
});

test('a repository another one needs stays on the forge; its folder alone may go', async t => {
  const f = await fleet(t);
  f.answer('acme/two');
  assert.match(await f.say('repos delete two --local --remote'), /three → two/);
  assert.equal(f.alive.size, 2); assert.deepEqual(f.trash, []);
  f.answer('two');
  await f.say('repos delete two --local');
  assert.match(f.asked[0], /three \(two\)/);
  assert.deepEqual(f.trash, [['two', true]]);
});

test('a repository that repos.txt does not list is deleted too, and leaves the list of the forge', async t => {
  const f = await fleet(t);
  await fs.writeFile(path.join(f.st, 'repos.txt'), 'two\nthree\n');
  await fs.writeFile(path.join(f.st, 'repos.deps.txt'), 'two\nthree\n');
  await fs.rm(path.join(f.ws, 'one'), { recursive: true });
  f.answer('acme/one');
  const said = await f.say('repos delete one');
  assert.deepEqual([...f.alive], ['two'], said);
  assert.deepEqual(f.msgs.find(m => m.type === 'remote:gone')?.ids, ['github.com/acme/one']);
  assert.equal(await f.list(), 'two\nthree\n');
});

test('nothing goes away when the name is not typed again', async t => {
  const f = await fleet(t);
  f.answer('acme/two');
  await f.say('repos delete one --local --remote');
  assert.equal(f.alive.size, 2); assert.deepEqual(f.trash, []); assert.ok(!f.calls.some(c => c.startsWith('DELETE')));
});

test('the folder alone: the forge is not touched and the repository stays listed', async t => {
  const f = await fleet(t);
  f.answer('one');
  await f.say('repos delete one --local');
  assert.equal(f.alive.size, 2); assert.deepEqual(f.trash, [['one', true]]);
  assert.equal(await f.list(), 'one\ntwo\nthree\n');
  assert.equal((await f.archives()).length, 1, 'the clone is archived as well');
});

test('a token without the right stops everything, the folder stays, the right is named', async t => {
  const f = await fleet(t, { deny: true });
  await fs.writeFile(path.join(f.st, 'repos.deps.txt'), 'one\ntwo\nthree\n');
  f.answer('supprimer 2');
  const said = await f.say('repos delete one two --local --remote');
  assert.match(said, /delete_repo/);
  assert.equal(f.calls.filter(c => c.startsWith('DELETE')).length, 1, 'not tried on the next one');
  assert.deepEqual(f.trash, []); assert.equal(await f.list(), 'one\ntwo\nthree\n');
});

test('a token without the scope is said before anything is archived, with the token really used', async t => {
  const f = await fleet(t, { scopes: 'repo, workflow, read:org' });
  let typed = 0;
  vscode.window.showInputBox = async () => { typed++; return 'acme/one'; };
  const said = await f.say('repos delete one --local --remote');
  assert.match(said, /CORRAL_TOKEN \(corral\.env\)/); assert.match(said, /delete_repo/);
  assert.ok(!/gh auth refresh/.test(said), 'the token of GitHub CLI is not the one in use');
  assert.equal(typed, 0); assert.deepEqual(await f.archives(), []); assert.deepEqual(f.trash, []);
  const g = await fleet(t, { scopes: 'repo, delete_repo' });
  g.answer('acme/one');
  await g.say('repos delete one --remote');
  assert.deepEqual([...g.alive], ['two']);
});

test('big files outside the archive: refused, unless asked', async t => {
  const f = await fleet(t, { lfs: true });
  f.answer('acme/one');
  assert.match(await f.say('repos delete one --remote'), /LFS/);
  assert.equal(f.alive.size, 2);
  await f.say('repos delete one --remote --no-archive');
  assert.deepEqual([...f.alive], ['two']);
  assert.match(await f.list(), /^one/, 'its folder is still here: it stays listed');
});

test('the starter and a renamed repository are refused', async t => {
  const f = await fleet(t, { renamed: 'one' });
  f.answer('acme/one');
  assert.match(await f.say('repos delete starter'), /dossier de départ|starter folder/);
  assert.match(await f.say('repos delete one --remote'), /renomm|renamed/);
  assert.ok(!f.calls.some(c => c.startsWith('DELETE')));
});

for (const [kind, host, api, route] of [['gitlab', 'gitlab.com', 'https://gitlab.com/api/v4', '/projects/acme/one'], ['forgejo', 'codeberg.org', 'https://codeberg.org/api/v1', '/repos/acme/one'], ['gitea', 'git.acme.dev', 'https://git.acme.dev/api/v1', '/repos/acme/one']]) {
  test('deleted on ' + kind, async t => {
    const f = await fleet(t, { host, api, kind });
    f.answer('acme/one');
    const said = await f.say('repos delete one --remote');
    assert.ok(f.calls.includes('DELETE ' + route), said + f.calls.join());
    assert.deepEqual([...f.alive], ['two']);
  });
}

test('a renamed repository answers with a redirection: said, not followed', async () => {
  const forge = createFleetForge({ env: () => ({ CORRAL_ORG: 'acme', CORRAL_TOKEN: 'x' }), processEnv: {}, starterOrigin: async () => '', request: async () => { throw Object.assign(TypeError('fetch failed'), { cause: Error('unexpected redirect') }); } });
  await assert.rejects(async () => forge.repoFacts(await forge.describe(), 'old'), e => e.code === 'RENAMED');
});

/** `two` is a clone of Codeberg in a fleet of GitHub, where another `two` exists; GitLab is known by the clone `lab`. */
async function threeForges(t, deny = '') {
  const f = await fleet(t);
  const root = path.dirname(f.ws);
  const there2 = { 'codeberg.org/api/v1/repos/other': new Set(['two', 'old']), 'gitlab.com/api/v4/projects/team/sub': new Set(['lab', 'spare']) };
  let k = 1;
  for (const [host, org, n] of [['codeberg.org', 'other', 'two'], ['gitlab.com', 'team/sub', 'lab']]) {
    const bare = path.join(root, host, org, n + '.git');
    git(root, 'init', '-q', '--bare', '-b', 'main', bare);
    if (n === 'lab') { git(f.ws, 'init', '-q', '-b', 'main', 'lab'); await fs.writeFile(path.join(f.ws, 'lab', 'a'), 'lab'); git(path.join(f.ws, 'lab'), 'add', '.'); git(path.join(f.ws, 'lab'), 'commit', '-qm', 'lab'); git(path.join(f.ws, 'lab'), 'remote', 'add', 'origin', bare); }
    const d = path.join(f.ws, n);
    git(d, 'push', '-q', bare, 'main');
    git(d, 'remote', 'set-url', 'origin', 'https://' + host + '/' + org + '/' + n + '.git');
    process.env['GIT_CONFIG_KEY_' + k] = 'url.' + path.join(root, host) + '/.insteadOf'; process.env['GIT_CONFIG_VALUE_' + k] = 'https://' + host + '/'; k++;
  }
  git(root, 'init', '-q', '--bare', path.join(root, 'codeberg.org', 'other', 'old.git'));
  await f.refresh();
  process.env.GIT_CONFIG_COUNT = String(k);
  const tokens = [];
  f.hook.fetch = async (url, init) => {
    const u = decodeURIComponent(String(url)).replace('https://', '').replace(/\?.*/, '');
    const answer = (status, body) => ({ ok: status < 400, status, headers: new Map(), text: async () => (body ? JSON.stringify(body) : '') });
    tokens.push([u.split('/')[0], JSON.stringify(init.headers)]);
    const at = Object.keys(there2).find(b => u.startsWith(b + '/'));
    if (at) {
      const n = u.slice(at.length + 1);
      if (n.includes('/')) return answer(200, []);
      if (!there2[at].has(n)) return answer(404, {});
      if (init.method === 'DELETE') { if (at.startsWith(deny || '-')) return answer(403, {}); there2[at].delete(n); return answer(204); }
      return answer(200, { name: n, path: n, private: true, visibility: 'private', ...(at.startsWith('codeberg') ? { permissions: { admin: true } } : {}) });
    }
    if (/codeberg.org.*\/orgs\/other\/repos$/.test(u)) return answer(200, [...there2['codeberg.org/api/v1/repos/other']].map(name => ({ name, private: true })));
    if (/gitlab.com.*\/groups\/team\/sub\/projects$/.test(u)) return answer(200, [...there2['gitlab.com/api/v4/projects/team/sub']].map(name => ({ name, path: name, visibility: 'private' })));
    if (/api.github.com\/orgs\/acme\/repos$/.test(u)) return answer(200, ['one', 'two', 'far'].map(name => ({ name, private: true })));
    return undefined;
  };
  f.away = there2; f.tokens = tokens;
  return f;
}
const TOKENS = { 'corral:forge-token:codeberg.org': 'cb', 'corral:forge-token:gitlab.com': 'gl' };

test('a clone is deleted where it comes from, never the repository of the same name on the forge of the fleet', async t => {
  t.after(() => { SECRETS = {}; }); SECRETS = TOKENS;
  const f = await threeForges(t);
  await fs.writeFile(path.join(f.st, 'repos.deps.txt'), 'one\ntwo\nthree\n');
  f.answer('other/two');
  const said = await f.say('repos delete two --local --remote');
  assert.deepEqual([...f.away['codeberg.org/api/v1/repos/other']], ['old'], said);
  assert.ok(f.alive.has('two'), 'the one of GitHub is another repository');
  assert.ok(!f.tokens.some(([host, h]) => host !== 'api.github.com' && /Bearer x/.test(h)), 'the token of a forge stays with it');
});

test('several forges in one go: GitHub, Forgejo and GitLab; a refusal on one does not stop the others', async t => {
  t.after(() => { SECRETS = {}; }); SECRETS = TOKENS;
  const f = await threeForges(t, 'codeberg');
  await fs.writeFile(path.join(f.st, 'repos.deps.txt'), 'one\ntwo\nthree\n');
  f.answer('supprimer 3');
  const said = await f.say('repos delete one two lab --local --remote');
  assert.ok(!f.alive.has('one'), said);
  assert.deepEqual([...f.away['gitlab.com/api/v4/projects/team/sub']], ['spare'], said);
  assert.equal(f.away['codeberg.org/api/v1/repos/other'].size, 2);
  assert.deepEqual(f.trash.map(x => x[0]).sort(), ['lab', 'one'], 'the folder of the refused one stays');
});

test('a whole address reaches a repository that has no clone, and leaves a folder of the same name alone', async t => {
  t.after(() => { SECRETS = {}; }); SECRETS = TOKENS;
  const f = await threeForges(t);
  f.answer('other/old');
  await f.say('repos delete https://codeberg.org/other/old');
  assert.deepEqual([...f.away['codeberg.org/api/v1/repos/other']], ['two']);
  f.answer('acme/two');
  const said = await f.say('repos delete github.com/acme/two --remote');
  assert.ok(!f.alive.has('two'), said);
  assert.ok(await there(path.join(f.ws, 'two', 'a.txt')), 'its folder is the one of Codeberg');
  assert.match(await f.list(), /^two$/m);
});

test('the list of the forges: each at its place, what is cloned left out', async t => {
  t.after(() => { SECRETS = {}; }); SECRETS = TOKENS;
  const f = await threeForges(t);
  await f.say('repos remote');
  for (let i = 0; i < 60 && !f.msgs.some(m => m.type === 'remote:repos'); i++) await new Promise(r => setTimeout(r, 50));
  const groups = f.msgs.find(m => m.type === 'remote:repos').groups.map(g => [g.place, g.main, g.repos.map(r => r.name)]);
  assert.deepEqual(groups, [['github.com/acme', true, ['two', 'far']], ['codeberg.org/other', false, ['old']], ['gitlab.com/team/sub', false, ['lab', 'spare']]]);
});

test('this file leaves the environment and the window as it found them', () => {
  assert.deepEqual({ ...process.env }, saved.env);
  assert.equal(globalThis.fetch, saved.fetch); assert.equal(vscode.window.showInputBox, saved.box);
});
