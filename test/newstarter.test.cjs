'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { vscode, settings, context } = require('./helpers/vscode-mock.cjs');
const { createHost } = require('../host.cjs');
const N = require('../core/newstarter.cjs');

const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const has = f => fs.stat(f).then(() => true, () => false);

test('the texts: a known host needs no CORRAL_FORGE, an own server does; the ignore is completed once', () => {
  assert.match(N.files({ name: 's', host: 'codeberg.org', forge: '', org: 'acme' })['corral.env'], /CORRAL_ORG=acme\nCORRAL_HOST=codeberg.org\n$/);
  assert.match(N.files({ name: 's', host: 'git.acme.dev', forge: 'gitea', org: 'acme' })['corral.env'], /CORRAL_FORGE=gitea\n$/);
  assert.doesNotMatch(N.files({ name: 's', host: 'github.com', org: 'acme' })['corral.env'], /CORRAL_HOST/);
  const once = N.ignore('node_modules\ncorral.env\n');
  assert.match(once, /^node_modules\ncorral\.env\n/); assert.equal(once.match(/^corral\.env$/gm).length, 1); assert.match(once, /^corral\.vault$/m);
  assert.equal(N.ignore(once), once);
  assert.equal(N.cleanHost('https://Git.Acme.dev/x'), 'git.acme.dev'); assert.equal(N.cleanHost('a b'), ''); assert.equal(N.cleanHost('git.acme.dev:3000'), 'git.acme.dev:3000');
  assert.ok(N.ORG.test('group/sub')); assert.ok(!N.ORG.test('../x'));
});

// taken once, before any test: a test that makes several worlds gives back the state of the start, not of the previous one
const saved = { fetch: global.fetch, env: { ...process.env }, w: { ...vscode.window }, exec: vscode.commands.executeCommand };
/** A person who answers the questions in order, a forge in memory, and bare repositories instead of its git server. */
async function world(t, { answers, existing = {}, remotes = ['web', 'api'], folders = [], host = 'github.com' }) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'corral-zero-'));
  const ws = path.join(root, 'work'), served = path.join(root, 'served', 'acme');
  await fs.mkdir(ws); await fs.mkdir(served, { recursive: true });
  t.after(async () => { global.fetch = saved.fetch; for (const k of Object.keys(process.env)) if (!(k in saved.env)) delete process.env[k]; Object.assign(process.env, saved.env); Object.assign(vscode.window, saved.w); vscode.commands.executeCommand = saved.exec; settings.mode = ''; vscode.workspace.workspaceFolders = []; await fs.rm(root, { recursive: true, force: true }); });
  for (const k of ['GITHUB_TOKEN', 'GH_TOKEN', 'CORRAL_ORG', 'CORRAL_HOST']) delete process.env[k];
  Object.assign(process.env, { CORRAL_TOKEN: 'tok', GIT_AUTHOR_NAME: 'A', GIT_AUTHOR_EMAIL: 'a@b.c', GIT_COMMITTER_NAME: 'A', GIT_COMMITTER_EMAIL: 'a@b.c', GIT_CONFIG_COUNT: '3', GIT_CONFIG_KEY_0: 'url.' + path.join(root, 'served') + '/.insteadOf', GIT_CONFIG_VALUE_0: 'https://' + host + '/', GIT_CONFIG_KEY_1: 'user.name', GIT_CONFIG_VALUE_1: 'A', GIT_CONFIG_KEY_2: 'user.email', GIT_CONFIG_VALUE_2: 'a@b.c' });
  const bare = async (name, content) => { const d = path.join(served, name + '.git'); git(served, 'init', '-q', '--bare', '-b', 'main', d); if (content) { const c = path.join(root, 'c-' + name); git(root, 'clone', '-q', d, c); await fs.writeFile(path.join(c, 'a.txt'), 'x'); git(c, 'add', '-A'); git(c, 'commit', '-qm', 'x'); git(c, 'push', '-q', 'origin', 'HEAD:main'); } };
  for (const r of remotes) await bare(r, true);
  for (const [r, content] of Object.entries(existing)) await bare(r, content);
  const all = new Set([...remotes, ...Object.keys(existing)]);
  const created = [];
  const reply = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  global.fetch = async (url, o = {}) => {
    const p = new URL(url).pathname.replace(/^\/api\/v\d/, ''), m = o.method || 'GET';
    if (p === '/user') return reply(200, { login: 'ana' });
    if (m === 'POST' && p === '/orgs/acme/repos') { const b = JSON.parse(o.body); created.push(b); await bare(b.name, false); all.add(b.name); return reply(201, b); }
    if (p === '/orgs/acme/repos') return reply(200, new URL(url).searchParams.get('page') > 1 ? [] : [...all].map(name => ({ name, private: true })));
    const one = /^\/repos\/acme\/([^/]+)$/.exec(p);
    if (one) return all.has(one[1]) ? reply(200, { name: one[1] }) : reply(404, { message: 'Not Found' });
    return reply(404, { message: 'Not Found' });
  };
  // `git remote get-url` shows the address after insteadOf (the local folder): the tests want the one of the forge
  const wrapper = path.join(root, 'git');
  await fs.writeFile(wrapper, '#!/bin/sh\nif [ "$1 $2" = "remote get-url" ]; then exec git config remote.origin.url; fi\nexec git "$@"\n', { mode: 0o755 });
  const queue = [...answers], asked = [], opened = [];
  const answer = (kind, title, choices) => { asked.push(title); assert.ok(queue.length, 'unexpected question: ' + kind + ' ' + title); const a = queue.shift(); return typeof a === 'function' ? a(choices) : a; };
  vscode.window.showOpenDialog = async o => answer('folder', o.title) && [vscode.Uri.file(ws)];
  vscode.window.showQuickPick = async (items, o) => { const list = await items; const a = answer('pick', o?.title, list); if (o?.canPickMany) return a === 'picked' ? list.filter(x => x.picked) : a && list.filter(x => a.includes(x.label)); const hit = a && list.find(x => x.id === a); assert.ok(!a || hit, a + ' offered in ' + list.map(x => x.id)); return hit; };
  vscode.window.showInputBox = async o => { const a = answer('input', o.prompt); if (a !== undefined) assert.equal(o.validateInput?.(a) ?? null, null, a + ' refused'); return a; };
  const confirms = [];
  vscode.window.showWarningMessage = async (msg, o, b) => { confirms.push(msg + '\n' + (o?.detail || '')); return b; };
  vscode.commands.executeCommand = async (c, ...a) => { if (c === 'vscode.openFolder') opened.push(a[0].fsPath); };
  vscode.workspace.workspaceFolders = folders.map(f => ({ uri: vscode.Uri.file(path.join(ws, f)) }));
  settings.mode = '';
  const msgs = [];
  const view = { postMessage: async m => { msgs.push(m); return true; } };
  const h = createHost(context, { engine: () => ({ status: async () => ({ files: [] }) }), ghPath: () => '/nonexistent/gh', gitPath: () => wrapper, onSelectRepo: async () => {}, openPanel: async () => {}, record: async () => {}, authorize: async () => {} });
  await h.handle(view, { type: 'fleet:refresh' });
  return { ws, served, h, view, msgs, created, opened, confirms, queue, bad: () => msgs.filter(m => m.tone === 'bad').map(m => m.text) };
}

test('from nothing: the starter folder here, then on the forge (private), its repositories chosen and cloned', async t => {
  const w = await world(t, { answers: [true, 'github', 'acme', 'starter', 'publish', ['web', 'api'], 'clone'] });
  await w.h.handle(w.view, { type: 'starter:new' });
  assert.deepEqual(w.bad(), []); assert.equal(w.queue.length, 0);
  const st = path.join(w.ws, 'starter');
  assert.match(await fs.readFile(path.join(st, 'repos.txt'), 'utf8'), /^web$/m);
  assert.deepEqual(w.created.map(c => [c.name, c.private, c.auto_init]), [['starter', true, false]]);
  const sent = git(path.join(w.served, 'starter.git'), 'ls-tree', '--name-only', 'main').split('\n');
  assert.deepEqual(sent, ['.gitignore', 'README.md', 'repos.txt'], 'neither corral.env nor the vault leaves the computer');
  assert.doesNotMatch(await fs.readFile(path.join(st, 'corral.env'), 'utf8'), /^CORRAL_ORG/m, 'the remote says the organization: one place per setting');
  assert.ok(await has(path.join(w.ws, 'web', '.git')) && await has(path.join(w.ws, 'api', 'a.txt')));
  assert.equal(settings.mode, 'full');
  assert.equal(path.dirname(w.opened[0]), w.ws); assert.match(w.opened[0], /acme\.code-workspace$/);
  await w.h.handle(w.view, { type: 'fleet:refresh' });
  const guide = Object.fromEntries(w.msgs.filter(m => m.type === 'fleet').at(-1).guide.map(g => [g.id, g.done]));
  assert.deepEqual([guide.starter, guide.forge, guide.env, guide.remote, guide.repos, guide.clone], [true, true, true, true, true, true]);
});

test('from nothing without a forge: everything stays on the computer; clones already there join the fleet', async t => {
  const w = await world(t, { answers: ['none', 'starter', 'picked', 'open'].slice(0) });
  for (const n of ['lib', 'site']) { await fs.mkdir(path.join(w.ws, n)); git(path.join(w.ws, n), 'init', '-q'); }
  w.queue.unshift(true);
  await w.h.handle(w.view, { type: 'starter:new' });
  assert.deepEqual(w.bad(), []); assert.equal(w.queue.length, 0);
  assert.match(await fs.readFile(path.join(w.ws, 'starter', 'repos.txt'), 'utf8'), /\nlib\nsite\n$/);
  assert.equal(w.created.length, 0);
  const guide = w.msgs.filter(m => m.type === 'fleet').at(-1).guide;
  assert.equal(guide.find(g => g.id === 'remote').done, false, 'the forge step stays open on the home screen');
});

test('the forge and organization are read from the clones already there; a taken name on the forge is refused, the folder stays usable', async t => {
  const w = await world(t, { answers: [true, 'guess', 'starter', 'picked', 'publish', 'open'], existing: { starter: true } });
  git(w.ws, 'clone', '-q', 'https://github.com/acme/web.git');
  await w.h.handle(w.view, { type: 'starter:new' });
  assert.equal(w.queue.length, 0);
  assert.match(w.bad().join('\n'), /existe déjà sur la forge/);
  assert.equal(w.created.length, 0);
  const st = path.join(w.ws, 'starter');
  assert.match(await fs.readFile(path.join(st, 'corral.env'), 'utf8'), /^CORRAL_ORG=acme$/m);
  assert.equal(git(st, 'remote'), '', 'no remote left behind');
  assert.equal(w.opened.length, 1, 'the workspace opens all the same');
});

test('leaving at any question before the confirmation writes nothing', async t => {
  for (const answers of [[undefined], [true, undefined], [true, 'gitea', undefined], [true, 'gitea', 'git.acme.dev', undefined], [true, 'github', 'acme', undefined]]) {
    const w = await world(t, { answers });
    await w.h.handle(w.view, { type: 'starter:new' });
    assert.deepEqual(await fs.readdir(w.ws), []); assert.equal(w.confirms.length, 0);
  }
});

test('starter publish: a file that must stay here and is already followed by git stops it', async t => {
  const w = await world(t, { answers: [true, 'github', 'acme', 'starter', 'later', 'open'] });
  await w.h.handle(w.view, { type: 'starter:new' });
  const st = path.join(w.ws, 'starter');
  git(st, 'add', '-f', 'corral.env'); git(st, 'commit', '-qm', 'x');
  await w.h.handle(w.view, { type: 'starter:publish' });
  assert.match(w.bad().join('\n'), /corral\.env/); assert.equal(w.created.length, 0);
});
