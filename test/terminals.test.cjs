'use strict';
// The terminals of VS Code for the plugins: what is recorded, who may read and type, what reaches a view.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { createTerminals, plain } = require('../core/terminals.cjs');
const documents = require('../core/documents.cjs');

const tick = (ms = 15) => new Promise(r => setTimeout(r, ms));
/** A VS Code with terminals: `run(terminal, command, chunks)` is what its shell integration tells. */
function setup({ answer = 'Allow', shell = true } = {}) {
  const on = {}, asked = [], saved = new Map(), sent = [];
  let phone = null, clip = 'mine', clipOf = '';
  const window = { terminals: [], activeTerminal: null, showWarningMessage: async (...a) => { asked.push(a[0]); return typeof answer === 'function' ? answer() : answer; }, createTerminal: o => { const x = make(o.name || 'new', o); return x; } };
  for (const e of ['onDidOpenTerminal', 'onDidCloseTerminal', 'onDidChangeActiveTerminal', ...(shell ? ['onDidStartTerminalShellExecution', 'onDidEndTerminalShellExecution'] : [])]) window[e] = f => { on[e] = f; return { dispose: () => { delete on[e]; } }; };
  function make(name, creationOptions = {}) { const x = { name, creationOptions, sendText: (text, enter) => sent.push([name, text, enter]), show: () => { window.activeTerminal = x; }, dispose: () => { window.terminals = window.terminals.filter(y => y !== x); on.onDidCloseTerminal?.(x); } }; window.terminals.push(x); on.onDidOpenTerminal?.(x); return x; }
  const vscode = { window, remote: () => phone, atComputer: f => { const p = phone; phone = null; const r = f(); phone = p; return r; },
    env: { clipboard: { readText: async () => clip, writeText: async x => { clip = x; } } }, commands: { executeCommand: async c => { if (/copySelection$/.test(c)) clip = clipOf; } } };
  const run = async (terminal, command, chunks, exitCode = 0) => { const execution = { commandLine: { value: command }, read: async function* () { yield* chunks; } }; const done = on.onDidStartTerminalShellExecution?.({ terminal, execution }); await done; if (exitCode !== undefined) on.onDidEndTerminalShellExecution?.({ terminal, execution, exitCode }); };
  const t = createTerminals({ vscode, state: { get: (k, d) => saved.get(k) ?? d, update: async (k, v) => { saved.set(k, v); } }, t: en => en, wait: 2 });
  return { t, make, run, on, asked, sent, saved, as: device => { phone = device ? { device, tell() {} } : null; }, shows: text => { clipOf = text; }, clip: () => clip };
}

test('what a program writes, as text: no colours, a progress bar in its last state, a full-screen program in one line', () => {
  assert.equal(plain('\x1b]633;C\x07\x1b[32mok\x1b[0m\r\n10%\r50%\r100%\r\nend'), 'ok\n100%\nend');
  assert.equal(plain('a\x1b[?1049h~\r\n~\x1b[?1049lb', '[full]'), 'a\n[full]\nb');
  assert.equal(plain('typo\x08\x08po\x1b['), 'typo');
  assert.equal(plain('one\x1b[4;1Htwo'), 'one\ntwo');
});

test('nothing is recorded until a plugin that may is enabled, and nothing is kept once it is not', async () => {
  const w = setup(), a = w.make('a');
  assert.deepEqual(w.on, {});
  w.t.record(true); await w.run(a, 'echo hi', ['hi\r\n'], 0);
  const [x] = w.t.list();
  assert.equal(w.t.text(x.id), '❯ echo hi\nhi\n'); assert.equal(x.exit, 0);
  w.t.record(false);
  assert.deepEqual(w.on, {}); assert.equal(w.t.text(w.t.list()[0].id), '');
});

test('a view follows one terminal: the list, then only what is added; a closed view is forgotten', async () => {
  const w = setup(), a = w.make('a'), b = w.make('b'), got = [], view = { postMessage: async m => { got.push(m); } };
  w.t.record(true); const [ia, ib] = w.t.list().map(x => x.id);
  w.t.watch(view, 'terminals', ia);
  await w.run(a, 'one', ['1\n']); await tick(); await w.run(a, 'two', ['2\n'], 3); await w.run(b, 'other', ['x\n']); await tick();
  assert.deepEqual(got.filter(m => m.type === 'plugin:terminal').map(m => m.text ?? m.add).join(''), '❯ one\n1\n❯ two\n2\n');
  assert.ok(got.some(m => m.add) && !got.some(m => m.terminal === ib));
  assert.equal(got.filter(m => m.type === 'plugin:terminals').at(-1).items[0].exit, 3);
  const closed = { postMessage: () => { throw Error('disposed'); } }; w.t.watch(closed, 'terminals', ia); await tick();
  const n = got.length; w.t.watch(view, 'terminals', null); await w.run(a, 'three', ['3\n']); await tick(); assert.equal(got.length, n);
});

test('typing, keys, a terminal closed meanwhile', () => {
  const w = setup(); w.make('a'); w.t.record(true); const [{ id }] = w.t.list();
  w.t.type(id, 'git status'); w.t.key(id, 'ctrl-c'); w.t.key(id, 'up');
  assert.deepEqual(w.sent, [['a', 'git status', true], ['a', '\x03', false], ['a', '\x1b[A', false]]);
  assert.throws(() => w.t.key(id, 'constructor'), /key/);
  w.t.close(id); assert.throws(() => w.t.type(id, 'x'), /closed/);
});

test('a phone: asked on the computer once, refused, withdrawn', async () => {
  const w = setup();
  await assert.rejects(w.t.allowed('Terminals'), /No enabled plugin/);
  w.t.record(true); await w.t.allowed('Terminals'); assert.equal(w.asked.length, 0, 'the computer itself is not asked');
  w.as('phone-1'); await Promise.all([w.t.allowed('Terminals'), w.t.allowed('Terminals')]); await w.t.allowed('Terminals');
  assert.equal(w.asked.length, 1); assert.equal(w.t.phones(), 1);
  await assert.rejects(w.t.forget(), /on the computer/);
  w.as('phone-2'); await w.t.allowed('Terminals'); assert.equal(w.asked.length, 2, 'each phone has its own agreement');
  w.as(null); assert.equal(await w.t.forget(), 2); w.as('phone-1'); await w.t.allowed('Terminals'); assert.equal(w.asked.length, 3);
  const no = setup({ answer: null }); no.t.record(true); no.as('p'); await assert.rejects(no.t.allowed('Terminals'), /Refused/); assert.equal(no.t.phones(), 0);
});

test('the screen of a terminal without shell integration, and the clipboard put back', async () => {
  const w = setup({ shell: false }); w.make('cmd'); w.t.record(true); const [x] = w.t.list();
  assert.equal(x.follows, false);
  w.shows('C:\\> dir   \r\nfile\r\n\r\n');
  assert.equal(await w.t.screen(x.id), 'C:\\> dir\nfile\n'); assert.equal(w.clip(), 'mine');
});

test('a Markdown file as a page: its text, the images beside it, nothing from outside', async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'corral-page-')); t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const root = path.join(dir, 'ws'); await fs.mkdir(path.join(root, 'img'), { recursive: true });
  await fs.writeFile(path.join(root, 'img', 'a b.png'), 'png'); await fs.writeFile(path.join(dir, 'out.png'), 'secret');
  await fs.writeFile(path.join(root, 'README.md'), '\ufeff# T\r\n![x](img/a%20b.png) <img width="4" src="img/a b.png"> ![y](../out.png) ![z](https://a.b/c.png) ![w](%zz.png)');
  const p = await documents.readPage(root, path.join(root, 'README.md'));
  assert.ok(p.text.startsWith('# T\n')); assert.deepEqual(Object.keys(p.images), ['img/a%20b.png', 'img/a b.png']); assert.ok(p.images['img/a b.png'].startsWith('data:image/png;base64,'));
  await assert.rejects(documents.readPage(root, path.join(root, 'img', 'a b.png')), /Markdown/);
});

test('through the host: a plugin opens its pages, a phone waits for the computer, a plugin without the permission gets nothing', async t => {
  const { vscode, context, settings } = require('./helpers/vscode-mock.cjs');
  const ui = require('../core/ui.cjs'); const { createHost } = require('../host.cjs'); const P = require('../core/plugins.cjs');
  const ws = await fs.mkdtemp(path.join(os.tmpdir(), 'corral-term-')), starter = path.join(ws, 'starter'); t.after(() => fs.rm(ws, { recursive: true, force: true }));
  await fs.mkdir(starter); await fs.writeFile(path.join(starter, 'repos.txt'), 'app\n'); await fs.writeFile(path.join(starter, 'corral.env'), '');
  for (const [id, permissions] of [['terms', ['terminals']], ['plain', []]]) {
    await fs.mkdir(path.join(starter, 'plugins', id), { recursive: true });
    await fs.writeFile(path.join(starter, 'plugins', id, 'corral-plugin.json'), JSON.stringify({ id, name: id, version: '1.0.0', main: 'index.cjs', permissions, contributes: { commands: [{ id: 'open', title: 'Open' }, { id: 'type', title: 'Type' }] } }));
    await fs.writeFile(path.join(starter, 'plugins', id, 'index.cjs'), "module.exports = { open: async (a, corral) => ({ view: { kind: 'pages', live: 'terminals', title: corral.language, items: await corral.terminals.list() } }), type: (a, corral) => corral.terminals.type(a.terminal, a.text) };");
  }
  for (const p of await P.discover({ starter, corralVersion: '4.2.0', library: null })) await P.setEnabled(starter, p, true);
  const none = path.join(ws, 'library'); await fs.mkdir(path.join(none, 'plugins'), { recursive: true }); context.globalStorageUri = vscode.Uri.file(path.join(ws, 'store')); settings.pluginsFolder = none; t.after(() => { delete context.globalStorageUri; delete settings.pluginsFolder; });
  const typed = [], asked = [], former = { folders: vscode.workspace.workspaceFolders, warn: vscode.window.showWarningMessage };
  let answer = 'refuse';
  vscode.workspace.workspaceFolders = [{ uri: vscode.Uri.file(starter) }];
  vscode.window.terminals = [{ name: 'pwsh', creationOptions: {}, sendText: x => typed.push(x) }];
  vscode.window.showWarningMessage = async (...a) => { asked.push(a[0]); return answer === 'allow' ? a[2] : undefined; };
  t.after(() => { vscode.workspace.workspaceFolders = former.folders; vscode.window.showWarningMessage = former.warn; delete vscode.window.terminals; });
  const host = createHost(context, { engine: () => ({ status: async () => ({ files: [] }) }), ghPath: () => 'gh', gitPath: () => 'git', onSelectRepo: async () => {}, openPanel: async () => {}, record: async () => {}, authorize: async () => {}, openPluginView: async x => { views.push(x.value.view); } });
  t.after(() => host.dispose?.());
  const views = [], got = [], view = { postMessage: async m => { got.push(m); return true; } };
  await host.handle(view, { type: 'fleet:refresh' });
  await host.handle(view, { type: 'plugin:run', id: 'terms', command: 'open' });
  assert.equal(views[0]?.items?.[0].name, 'pwsh', JSON.stringify(got.filter(m => m.tone === 'bad')));
  const terminal = views[0].items[0].id, call = text => ({ type: 'plugin:call', id: 'terms', command: 'type', args: { terminal, text } });
  await host.handle(view, call('ls')); assert.deepEqual(typed, ['ls']); assert.equal(asked.length, 0);
  // the same from a phone
  const phone = { device: 'd1', view, ask: async () => 0, tell() {} }, from = m => ui.withRemote(phone, () => host.handle(view, m).catch(e => e));
  await from(call('rm -rf /')); assert.deepEqual(typed, ['ls'], 'refused on the computer'); assert.equal(asked.length, 1);
  assert.match(String((await from({ type: 'plugin:watch', id: 'terms', terminal }))?.message), /ordinateur|computer/);
  answer = 'allow'; await from(call('git status')); assert.deepEqual(typed, ['ls', 'git status']);
  await from({ type: 'plugin:watch', id: 'terms', terminal }); assert.ok(got.some(m => m.type === 'plugin:terminals'));
  assert.match(String(await host.handle(view, { type: 'plugin:watch', id: 'plain', terminal }).catch(e => e.message)), /terminaux|terminals/);
  got.length = 0; await host.handle(view, { type: 'plugin:call', id: 'plain', command: 'open' }); assert.match(got.find(m => m.error)?.error || '', /Permission "terminals"/);
});
