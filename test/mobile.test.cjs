'use strict';
// Corral on a phone: who may enter, what a phone receives, whose screen shows a question, and the forge without the computer.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const https = require('node:https');
const crypto = require('node:crypto');
const { vscode } = require('./helpers/vscode-mock.cjs');
const ui = require('../core/ui.cjs');
const { createMobile } = require('../core/mobile.cjs');
const { matrix, svgPath } = require('../core/qr.cjs');
const monitor = require('../core/monitor.cjs');
const root = path.join(__dirname, '..');

/** A server, a host that says what it receives, and the person at the computer who answers `answer`. */
async function world(t, { spawn, typed = [], opened = [], workspace = '', answer = 'Autoriser', on = m => ({ type: 'echo', of: m.type }), exec, via = 'address', trusted = true } = {}) {
  const memory = new Map(), kept = new Map(), views = [], asked = [], disposed = [];
  const mobile = createMobile({
    root, ui, workspace: () => workspace, lang: () => 'fr', mode: () => 'full', isTrusted: () => trusted,
    state: { get: (k, d) => (memory.has(k) ? memory.get(k) : d), update: async (k, v) => { memory.set(k, v); } },
    secrets: { get: async k => kept.get(k), store: async (k, v) => { kept.set(k, v); } },
    bind: view => { views.push(view); const sub = view.onDidReceiveMessage(async m => { const x = await on(m, view); if (x) await view.postMessage(x); }); return { dispose: () => { disposed.push(view); sub.dispose(); } }; },
    confirmAtComputer: async (text, detail, buttons) => { asked.push([text, ui.remote()]); return buttons.find(b => b === answer); },
    noCheck: true, spawn, typeInTerminal: (...a) => typed.push(a.join(': ')), openUrl: u => opened.push(u),
    exec: exec || (async () => ({ code: 127, stdout: '', stderr: '' })), pack: async () => ({ repos: {}, tokens: { 'git.example.org/acme': 'forge-token' } }),
  });
  t.after(() => mobile.dispose());
  const pc = { postMessage: async m => { pc.last = m; return true; } };
  const port = await new Promise(r => { const s = require('node:net').createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => r(p)); }); });
  await mobile.handle(pc, { type: 'mobile:on', via, address: 'https://pc.example.org', port });
  const call = async (p, { body, token, headers } = {}) => { const r = await fetch('http://127.0.0.1:' + port + p, { method: body ? 'POST' : 'GET', body: body && JSON.stringify(body), headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: 'Bearer ' + token } : {}), ...headers } }); const text = await r.text(); let json = null; try { json = JSON.parse(text); } catch { /* a page */ } return { status: r.status, json, text, headers: r.headers }; };
  const pair = async (name = 'iPhone') => { if (!mobile.state().pairing) await mobile.handle(pc, { type: 'mobile:pair' }); const r = await call('/api/pair', { body: { code: mobile.state().pairing.code, name } }); return r.json; };
  const open = async who => { const s = (await call('/api/open', { body: { client: crypto.randomUUID() }, token: who.token })).json; let after = 0, n = 0; const waiting = [];
    return { ...s, send: m => call('/api/send?session=' + s.session, { token: who.token, body: { messages: [{ id: String(++n), m }] } }),
      next: async type => { for (let i = 0; i < 20; i++) { const at = waiting.findIndex(m => m.type === type); if (at >= 0) return waiting.splice(at, 1)[0]; const r = await call('/api/poll?session=' + s.session + '&after=' + after, { token: who.token }); if (r.status !== 200) throw Error('poll ' + r.status); for (const x of r.json.messages) { after = x.n; waiting.push(x.m); } } throw Error('no ' + type); } }; };
  return { mobile, pc, call, pair, open, views, asked, disposed, memory, port };
}

test('a phone enters with the code and the agreement of the computer; the code serves once', async t => {
  const w = await world(t);
  assert.ok(w.mobile.state().pairing, 'the first phone is offered at once');
  const code = w.mobile.state().pairing.code;
  assert.equal((await w.call('/api/pair', { body: { code: 'AAAAA-AAAAA' } })).status, 403);
  const me = (await w.call('/api/pair', { body: { code: code.toLowerCase(), name: 'Mon <b>iPhone</b>' } })).json;
  assert.match(w.asked[0][0], /Mon biPhoneb/); assert.equal(w.asked[0][1], null, 'asked at the computer');
  assert.equal((await w.call('/api/pair', { body: { code } })).status, 403, 'once');
  assert.ok(!JSON.stringify([...w.memory.values()]).includes(me.token), 'only the hash of the token is kept');
  assert.equal((await w.call('/api/open', { body: { client: '12345678' }, token: me.token })).status, 200);
  assert.equal((await w.call('/api/open', { body: { client: '12345678' }, token: me.token + 'x' })).status, 401);
  assert.equal((await w.call('/api/open', { body: { client: '12345678' } })).status, 401);
});

test('refused at the computer, five wrong codes, an untrusted workspace: nobody enters', async t => {
  const no = await world(t, { answer: 'x' });
  assert.equal((await no.call('/api/pair', { body: { code: no.mobile.state().pairing.code } })).status, 403);
  assert.deepEqual(no.mobile.state().devices, []);
  const w = await world(t), code = w.mobile.state().pairing.code;
  for (let i = 0; i < 5; i++) await w.call('/api/pair', { body: { code: 'BBBBB-BBBBB' } });
  assert.equal((await w.call('/api/pair', { body: { code } })).status, 403, 'the good one no longer works'); assert.equal(w.asked.length, 0);
  assert.equal((await (await world(t, { trusted: false })).call('/api/pair', { body: { code } })).status, 503);
});

test('messages go both ways, a lost answer is asked again, a removed phone is out at once', async t => {
  const w = await world(t); const me = await w.pair(); const s = await w.open(me);
  await s.send({ type: 'fleet:refresh' });
  assert.equal((await s.next('echo')).of, 'fleet:refresh');
  const again = await w.call('/api/poll?session=' + s.session + '&after=0', { token: me.token });
  assert.ok(again.json.messages.some(x => x.m.type === 'echo'), 'numbered, kept until acknowledged');
  const other = await w.pair('Autre');
  assert.equal((await w.call('/api/poll?session=' + s.session + '&after=0', { token: other.token })).status, 410, 'a session belongs to its phone');
  assert.equal((await w.call('/api/send?session=' + s.session, { token: me.token, body: { messages: [] }, headers: { 'Content-Type': 'text/plain' } })).status, 415);
  await w.mobile.handle(w.pc, { type: 'mobile:unpair', id: me.id });
  assert.equal(w.disposed.length, 1); assert.equal((await w.call('/api/poll?session=' + s.session + '&after=0', { token: me.token })).status, 401);
});

test('the questions of the work of a phone show on that phone, the others stay in VS Code', async t => {
  const shown = []; const saved = { ...vscode.window }; t.after(() => Object.assign(vscode.window, saved));
  vscode.window.showWarningMessage = async (m, _o, b) => { shown.push(m); return b; };
  const w = await world(t, { on: async (m, view) => {
    if (m.type === 'confirm') return { type: 'answer', value: await ui.window.showWarningMessage('Supprimer ?', { modal: true, detail: 'x' }, 'Oui', { title: 'Peut-être' }) };
    if (m.type === 'pick') return { type: 'answer', value: await ui.window.showQuickPick(Promise.resolve([{ label: '$(tag) a', v: 1 }, { label: 'b', v: 2 }]), { canPickMany: true }) };
    if (m.type === 'input') return { type: 'answer', value: await ui.window.showInputBox({ prompt: 'n', validateInput: async v => (v === 'ok' ? null : 'non') }) };
    if (m.type === 'reveal') { for (const v of w.views) await v.postMessage({ type: 'vault:value', key: 'K', value: 'secret' }); return { type: 'echo' }; }
    return void view;
  } });
  const a = await w.open(await w.pair()), b = await w.open(await w.pair('B'));
  await a.send({ type: 'confirm' });
  const q = await a.next('mobile:ask'); assert.deepEqual([q.kind, q.buttons], ['message', ['Oui', 'Peut-être']]);
  await a.send({ type: 'mobile:answer', id: q.id, value: 1 }); assert.deepEqual((await a.next('answer')).value, { title: 'Peut-être' });
  await a.send({ type: 'pick' }); const p = await a.next('mobile:ask'); assert.equal(p.items[0].label, 'a');
  await a.send({ type: 'mobile:answer', id: p.id, value: [1] }); assert.deepEqual((await a.next('answer')).value, [{ label: 'b', v: 2 }], 'the very item of the caller');
  await a.send({ type: 'input' }); const i = await a.next('mobile:ask');
  await a.send({ type: 'mobile:check', id: i.id, seq: 4, value: 'x' }); assert.deepEqual(await a.next('mobile:checked'), { type: 'mobile:checked', id: i.id, seq: 4, error: 'non' });
  await a.send({ type: 'mobile:answer', id: i.id, value: null }); assert.equal((await a.next('answer')).value, undefined);
  assert.deepEqual(shown, []);
  assert.equal(await ui.window.showWarningMessage('Ici ?', {}, 'Oui'), 'Oui'); assert.deepEqual(shown, ['Ici ?'], 'out of a phone, VS Code');
  await a.send({ type: 'reveal' }); assert.equal((await a.next('vault:value')).value, 'secret');
  await b.send({ type: 'other' }); await b.next('mobile:settled');
  const seen = (await w.call('/api/poll?session=' + b.session + '&after=0', { token: 'x' })).status; assert.equal(seen, 401);
  await assert.rejects(Promise.race([b.next('vault:value'), new Promise((_, no) => setTimeout(() => no(Error('nothing')), 300))]), /nothing/, 'a revealed value stays with who asked');
});

test('a file opened on the phone is written back only when it did not change meanwhile', async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'corral-phone-')); t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'repos.txt'); await fs.writeFile(file, 'api\n');
  const w = await world(t, { on: async m => { if (m.type === 'open') await ui.window.showTextDocument({ scheme: 'file', fsPath: file }); } }); const a = await w.open(await w.pair());
  await a.send({ type: 'open' }); const f = await a.next('mobile:file'); assert.deepEqual([f.text, f.editable, f.name], ['api\n', true, 'repos.txt']);
  await a.send({ type: 'mobile:save', id: f.id, text: 'api\nweb\n' }); await a.next('mobile:saved'); assert.equal(await fs.readFile(file, 'utf8'), 'api\nweb\n');
  await fs.writeFile(file, 'changed'); await a.send({ type: 'mobile:save', id: f.id, text: 'lost' });
  assert.equal((await a.next('toast')).tone, 'bad'); assert.equal(await fs.readFile(file, 'utf8'), 'changed');
  await a.send({ type: 'mobile:save', id: crypto.randomUUID(), text: 'x' }); assert.equal((await a.next('toast')).tone, 'bad', 'a file nobody opened');
});

test('the files of the workspace: opened, made, renamed, put aside; nothing outside it nor inside .git', async t => {
  const dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'corral-phone-'))); t.after(() => fs.rm(dir, { recursive: true, force: true })); const ws = path.join(dir, 'ws');
  await fs.mkdir(path.join(ws, 'api', '.git'), { recursive: true }); await fs.writeFile(path.join(ws, 'api', '.git', 'config'), 'x'); await fs.writeFile(path.join(dir, 'outside.txt'), 'x'); await fs.symlink(dir, path.join(ws, 'link')).catch(() => {});
  const w = await world(t, { workspace: ws }); const a = await w.open(await w.pair()); const op = async (type, m) => { await a.send({ type: 'mobile:file:' + type, id: 'q', ...m }); }; const there = f => fs.stat(f).then(() => true, () => false);
  await op('new', { path: path.join(ws, 'api', 'n.txt') }); await a.next('mobile:dir'); await op('rename', { path: path.join(ws, 'api', 'n.txt'), to: path.join(ws, 'api', 'm.txt') }); await a.next('mobile:dir'); assert.ok(await there(path.join(ws, 'api', 'm.txt')));
  await op('trash', { path: path.join(ws, 'api', 'm.txt') }); await a.next('mobile:dir'); assert.ok(!await there(path.join(ws, 'api', 'm.txt'))); assert.equal((await fs.readdir(path.join(ws, '.corral-trash'))).length, 1);
  for (const f of [path.join(dir, 'outside.txt'), path.join(ws, '..', 'outside.txt'), path.join(ws, 'link', 'outside.txt'), path.join(ws, 'api', '.git', 'config'), ws]) { await op('trash', { path: f }); assert.equal((await a.next('toast')).tone, 'bad', f); await a.next('mobile:dir'); assert.ok(await there(f), f); }
});

test('the forge tokens go only to a phone allowed to work without the computer, and only the computer allows it', async t => {
  const w = await world(t); const me = await w.pair(); const s = await w.open(me);
  assert.equal((await w.call('/api/pack', { token: me.token })).status, 403);
  await assert.rejects(w.mobile.handle(w.views[0], { type: 'mobile:offline', id: me.id, on: true }), /ordinateur/);
  await assert.rejects(w.mobile.handle(w.views[0], { type: 'mobile:pair' }), /ordinateur/);
  await w.mobile.handle(w.views[0], { type: 'mobile:state' }); assert.equal((await s.next('mobile:state')).pairing, null);
  await w.mobile.handle(w.pc, { type: 'mobile:offline', id: me.id, on: true });
  assert.equal((await w.call('/api/pack', { token: me.token })).json.tokens['git.example.org/acme'], 'forge-token');
});

test('the page: its own files only, closed headers, one version for all of it', async t => {
  const w = await world(t); const page = await w.call('/');
  const csp = page.headers.get('content-security-policy');
  assert.match(csp, /default-src 'none'.*script-src 'self';.*frame-ancestors 'none'/); assert.ok(!/unsafe-eval/.test(csp));
  const v = /data-version="(\w+)"/.exec(page.text)[1];
  for (const [, f] of page.text.matchAll(/(?:src|href)="(\/[^"]+)"/g)) assert.equal((await w.call(f)).status, 200, f);
  const sw = (await w.call('/sw.js')).text; assert.ok(sw.includes('"' + v + '"')); for (const f of JSON.parse(/FILES = (\[.*?\]);/.exec(sw)[1])) assert.equal((await w.call(f)).status, 200, f);
  assert.match((await w.call('/app/sandbox.js')).headers.get('content-security-policy'), /connect-src 'none'/);
  for (const f of ['/host.cjs', '/media/../host.cjs', '/media/%2e%2e/host.cjs', '/package.json', '/core/mobile.cjs']) assert.equal((await w.call(f)).status, 404, f);
});

test('Tailscale: what is served, what is refused, and closed when turned off', async t => {
  const ran = []; let served = '{}';
  const exec = async (p, a) => { ran.push([p, ...a].join(' ')); if (a[0] === 'status') return { code: 0, stdout: '{"Self":{"DNSName":"pc.tail1.ts.net."}}', stderr: '' }; if (a[1] === 'status') return { code: 0, stdout: served, stderr: '' }; return { code: 0, stdout: '', stderr: '' }; };
  const { EventEmitter } = require('node:events'); let says = '', code = 0;
  const spawn = (p, a) => { ran.push([p, ...a].join(' ')); const c = Object.assign(new EventEmitter(), { stdout: new EventEmitter(), stderr: new EventEmitter(), kill() { c.killed = true; } }); setImmediate(() => { if (says) c.stderr.emit('data', says); if (!/visit/.test(says)) c.emit('close', code); }); return c; };
  const w = await world(t, { via: 'tailscale', exec, spawn });
  assert.equal(w.mobile.state().live.address, 'https://pc.tail1.ts.net:8443');
  assert.ok(ran.includes('tailscale serve --bg --https=8443 http://127.0.0.1:' + w.port));
  await w.mobile.handle(w.pc, { type: 'mobile:off' }); assert.ok(ran.includes('tailscale serve --https=8443 off')); await assert.rejects(w.call('/'));
  served = JSON.stringify({ Web: { 'pc.tail1.ts.net:8443': { Handlers: { '/': { Proxy: 'http://127.0.0.1:9999' } } } } }); ran.length = 0;
  await w.mobile.handle(w.pc, { type: 'mobile:on', via: 'tailscale', port: w.port });
  assert.match(w.mobile.state().problem, /sert déjà autre chose/); assert.ok(!ran.some(x => /serve (--bg|--https)/.test(x)), 'what someone else serves is left alone');
  served = '{}'; says = 'Serve is not enabled on your tailnet.\nTo enable, visit:\n\n         https://login.tailscale.com/f/serve?node=nAbc\n\n';
  await w.mobile.handle(w.pc, { type: 'mobile:on', via: 'tailscale', port: w.port }); assert.equal(w.mobile.state().consent, 'https://login.tailscale.com/f/serve?node=nAbc', 'the page to open, instead of a wait without end'); assert.equal(w.mobile.state().live, null);
  says = 'Access denied: serve config denied\n'; code = 1; await w.mobile.handle(w.pc, { type: 'mobile:on', via: 'tailscale', port: w.port }); assert.match(w.mobile.state().problem, /--operator/); assert.equal(w.mobile.state().consent, '');
  const missing = await world(t, { via: 'tailscale' }); assert.match(missing.mobile.state().problem, /pas installé/);
  await missing.mobile.handle(missing.pc, { type: 'mobile:on', via: 'address', address: 'http://pc.example.org' }); assert.match(missing.mobile.state().problem, /https/);
});

test('the certificate of the same Wi-Fi is valid for its addresses', async () => {
  const c = require('../core/selfcert.cjs').selfSigned(['192.168.1.20']);
  const x = new crypto.X509Certificate(c.cert);
  assert.equal(x.checkIP('192.168.1.20'), '192.168.1.20'); assert.equal(x.checkIP('10.0.0.1'), undefined); assert.ok(x.verify(x.publicKey));
  const server = https.createServer(c, (_q, r) => r.end('ok')); await new Promise(r => server.listen(0, '127.0.0.1', r));
  const status = await new Promise((ok, no) => https.get({ host: '127.0.0.1', port: server.address().port, ca: c.cert, agent: false }, r => { r.resume(); ok(r.statusCode); }).on('error', no)); server.close();
  assert.equal(status, 200);
});

test('the QR code: its patterns, its size, and what is too long', () => {
  const g = matrix('https://pc.tail1234.ts.net:8443/#ABCDEFGHJK'); // version 4
  assert.equal(g.length, 33); assert.deepEqual(g[0].slice(0, 8).map(Number), [1, 1, 1, 1, 1, 1, 1, 0]); assert.ok(g[33 - 8][8]);
  assert.match(svgPath('a').d, /^M4 4h1v1h-1z/); assert.throws(() => matrix('x'.repeat(214)), /Too long/);
});

test('watch: the last run of each workflow decides, a merge names the commit that was read', async () => {
  const sent = []; const sha = 'a'.repeat(40);
  const run = (id, status, conclusion, more = {}) => ({ id, name: 'ci', status, conclusion, head_branch: 'main', head_sha: sha, ...more });
  const client = runs => ({ call: async (p, init) => { sent.push([init?.method || 'GET', p, init?.body]); if (p.includes('/actions/runs?')) return { workflow_runs: runs }; if (p.includes('/pulls?')) return [{ number: 4, title: 't', head: { ref: 'x', sha }, base: { ref: 'main' } }]; if (init?.method === 'POST' && p.endsWith('rerun-failed-jobs')) throw Object.assign(Error('no'), { status: 403 }); return { allow_merge_commit: false }; } });
  const remote = { host: 'github.com', org: 'acme', repo: 'api' };
  const fixed = await monitor.look('api', remote, client([run(2, 'completed', 'success'), run(1, 'completed', 'failure')]));
  assert.deepEqual([fixed.state, fixed.runs.map(r => r.id), fixed.prs[0].checks], ['passed', [2], 'passed']);
  assert.equal((await monitor.look('api', remote, client([run(3, 'completed', 'timed_out')]))).state, 'failed');
  assert.equal((await monitor.look('api', null, null)).state, 'error');
  sent.length = 0; await monitor.act(remote, client([]), { action: 'merge', id: 4, sha });
  assert.deepEqual(sent.at(-1), ['PUT', '/repos/acme/api/pulls/4/merge', JSON.stringify({ sha, merge_method: 'squash' })]);
  await assert.rejects(monitor.act(remote, client([]), { action: 'merge', id: 4 }), /Refresh/);
  sent.length = 0; await monitor.act(remote, client([]), { action: 'rerun', id: 9 }); assert.match(sent.at(-1)[1], /runs\/9\/rerun$/);
  await assert.rejects(monitor.act(remote, client([]), { action: 'constructor', id: 1 }), /Unknown/); await assert.rejects(monitor.act(remote, client([]), { action: 'cancel', id: '1/../2' }), /Unknown/);
});

/** mobile-host.js and the modules of the phone, in a context without Node, with a forge that answers over fetch. */
async function phone(pack, forge) {
  const w = await (async () => { const m = createMobile({ root, ui, lang: () => 'fr', mode: () => '', isTrusted: () => true, state: { get: (_k, d) => d, update: async () => {} }, secrets: {}, bind() {}, exec() {}, pack() {} }); const f = await m._test.files(); await m.dispose(); return f.map.get('/app/modules.js').toString(); })();
  const said = [], asked = [];
  const window = {}; const context = vm.createContext({ window, URL, URLSearchParams, AbortSignal, TextEncoder, TextDecoder, structuredClone, setTimeout, clearTimeout, Date, navigator: { onLine: true }, localStorage: { getItem: () => null, setItem() {} }, document: { documentElement: { lang: 'fr' }, body: { dataset: { version: '1' } } }, atob, btoa, fetch: forge, console }, {});
  // `import('../services/forge.mjs')` of the modules
  const file = path.join(root, 'app', 'modules.js');
  vm.runInContext(w, context, { filename: file, importModuleDynamically: vm.constants?.USE_MAIN_CONTEXT_DEFAULT_LOADER });
  vm.runInContext(await fs.readFile(path.join(root, 'media/mobile-host.js'), 'utf8'), context);
  const memory = { state: { type: 'state', repositories: [{ id: '/w/api', name: 'api' }], selected: '/w/api' }, fleet: { type: 'fleet', repos: [] } };
  const host = window.corralPhoneHost({ T: (_e, f) => f, emit: m => said.push(m), ask: async (kind, q) => { asked.push([kind, q]); return kind === 'message' ? 0 : [0]; }, tell: text => said.push({ type: 'told', text }), cache: { get: k => memory[k] || null }, pack: () => pack, openUrl() {} });
  return { host, said, asked };
}
const PACK = { version: '3', repos: { api: { host: 'git.example.org', org: 'acme', repo: 'api', enabled: true, branch: 'main' } }, tokens: { 'git.example.org/acme': 'tok' }, types: { 'git.example.org': 'gitea' }, env: {}, plugins: [], policy: false };

test('with the computer off, the phone reads and acts on the forge with the client of Corral', { skip: !vm.constants?.USE_MAIN_CONTEXT_DEFAULT_LOADER }, async () => {
  const sent = [];
  const forge = async (url, init) => { sent.push([init.method, String(url), init.headers.Authorization]); const p = new URL(url).pathname; return new Response(p.endsWith('/issues') ? '[{"number":1,"title":"Un ticket","state":"open"}]' : p.endsWith('/actions/runs') ? '{"workflow_runs":[]}' : '[]', { status: 200 }); };
  const { host, said } = await phone(PACK, forge);
  await host.handle({ type: 'ready', requestId: 1 }); assert.equal(said.find(m => m.type === 'state').selected, '/w/api');
  await host.handle({ type: 'issues', requestId: 2 });
  const r = said.find(m => m.type === 'results'); assert.deepEqual([r.requestId, r.data[0].title], [2, 'Un ticket'], JSON.stringify(said.slice(-2)));
  assert.match(sent[0][1], /^https:\/\/git\.example\.org\/api\/v1\/repos\/acme\/api\/issues/); assert.equal(sent[0][2], 'token tok');
  await host.handle({ type: 'watch:list' }); assert.equal(said.at(-1).rows[0].state, 'none');
  assert.equal(await host.handle({ type: 'sync' }), 'later'); assert.equal(await host.handle({ type: 'vault:unlock' }), 'no'); assert.equal(await host.handle({ type: 'env:set', key: 'X', value: 'secret' }), 'no', 'what may hold a secret never waits on the phone');
});

test('a workspace with a policy: the phone alone reads, and changes nothing', { skip: !vm.constants?.USE_MAIN_CONTEXT_DEFAULT_LOADER }, async () => {
  const sent = []; const { host, said } = await phone({ ...PACK, policy: true }, async (_u, init) => { sent.push(init.method); return new Response('[]', { status: 200 }); });
  await host.handle({ type: 'watch:act', repo: 'api', action: 'merge', id: 1, sha: 'a'.repeat(40) });
  assert.match(said.find(m => m.type === 'told').text, /politique/); assert.deepEqual(sent, []);
});

test('same Wi-Fi: the address of the real network first, virtual cards last', () => {
  const { localAddresses, windowsRule } = require('../core/lan.cjs'); const card = (address, mac = '3c:22:fb:00:00:01') => [{ address, mac, family: 'IPv4', internal: false }];
  const nets = { 'Ethernet 2': card('192.168.56.1', '0a:00:27:00:00:05'), 'VMware Network Adapter VMnet8': card('192.168.80.1', '00:50:56:c0:00:08'), 'vEthernet (WSL)': card('172.20.0.1'), 'Wi-Fi': card('10.0.0.12'), Ethernet: card('192.168.1.20') };
  assert.deepEqual(localAddresses('192.168.1.20', nets), ['192.168.1.20', '10.0.0.12', '192.168.56.1']); assert.equal(localAddresses('', nets)[0], '10.0.0.12'); assert.deepEqual(localAddresses('', { eth0: card('8.8.8.8') }), []);
  const { script, args } = windowsRule("C:\\Users\\O'Neil\\Code.exe", 7717); assert.match(script, /'C:\\Users\\O''Neil\\Code\.exe'/); assert.match(script, /-LocalPort 7717 .*-RemoteAddress LocalSubnet/);
  assert.equal(Buffer.from(/EncodedCommand','([^']+)'/.exec(args.at(-1))[1], 'base64').toString('utf16le'), script);
});

test('same Wi-Fi: an address typed without https leads to it, and nothing else is served in clear', async t => {
  const cards = os.networkInterfaces; os.networkInterfaces = () => ({ wlan0: [{ address: '192.168.77.1', mac: '3c:22:fb:00:00:01', family: 'IPv4', internal: false }] }); t.after(() => { os.networkInterfaces = cards; });
  const w = await world(t, { via: 'wifi' }); assert.equal(w.mobile.problem(), ''); const at = '127.0.0.1:' + w.port;
  for (const p of ['/', '/install/' + 'A'.repeat(20), '/api/hello']) { const r = await fetch('http://' + at + p, { redirect: 'manual' }); assert.deepEqual([r.status, r.headers.get('location'), await r.text()], [302, w.mobile.live().address + '/', '']); }
  const get = (p, headers = {}) => new Promise((resolve, reject) => require('node:https').get('https://' + at + p, { rejectUnauthorized: false, headers }, r => { let b = ''; r.on('data', d => { b += d; }); r.on('end', () => resolve({ status: r.statusCode, body: b, headers: r.headers })); }).on('error', reject));
  assert.equal((await get('/api/hello')).status, 200); assert.equal(w.mobile.state().live.reached, 0, 'this computer is not a phone');
  await w.mobile.handle(w.pc, { type: 'mobile:install' }); const { link, command, qr } = w.pc.last; assert.ok(qr.d); const p = new URL(link).pathname;
  const page = await get(p, { Accept: 'text/html,*/*' }); assert.match(page.headers['content-type'], /html/); assert.match(page.headers['content-security-policy'], /script-src 'nonce-/); const shown = /<textarea[^>]*>([^<]*)</.exec(page.body)[1].replace(/&#(\d+);/g, (_m, n) => String.fromCharCode(n)); assert.equal(shown, command);
  assert.match((await get(p, { Accept: '*/*' })).body, /^#!\/bin\/sh/, 'curl still gets the installer'); assert.equal((await get('/install/' + 'A'.repeat(20), { Accept: 'text/html' })).status, 404);
});

test('the firewall and the address are set at the computer only', async t => {
  const calls = []; const w = await world(t, { exec: async (...a) => { calls.push(a); return { code: 0, stdout: '', stderr: '' }; } }); const a = await w.open(await w.pair());
  for (const type of ['mobile:firewall', 'mobile:lan']) { await a.send({ type, ip: '10.0.0.1' }); } await assert.rejects(w.mobile.handle({ remote: { device: 'x' }, postMessage: async () => {} }, { type: 'mobile:firewall' }), /ordinateur/); assert.deepEqual(calls, []);
});

test('a way set up by itself, step after step, with programs that answer as the real ones', { skip: process.platform === 'win32' }, async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'corral-ways-')); t.after(() => fs.rm(dir, { recursive: true, force: true })); const { execFile } = require('node:child_process'); const at = f => path.join(dir, f), put = (f, x = '') => fs.writeFile(at(f), x), has = f => fs.stat(at(f)).then(() => true, () => false);
  const tool = (name, text) => fs.writeFile(at(name), '#!/bin/sh\nD=' + JSON.stringify(dir) + '\necho "$@" >> "$D/' + name + '.ran"\n' + text, { mode: 0o755 });
  const env = { ...process.env, PATH: dir + ':' + process.env.PATH, HOME: dir };
  const exec = (p, a) => new Promise(r => execFile(p, a, { env }, (e, stdout, stderr) => r({ code: e ? (typeof e.code === 'number' ? e.code : 127) : 0, stdout, stderr }))), spawn = (p, a, o) => require('node:child_process').spawn(p, a, { ...o, env });
  const until = async (f, what) => { for (let i = 0; i < 150; i++) { if (await f()) return; await new Promise(r => setTimeout(r, 100)); } assert.fail(what + ' ' + JSON.stringify(w.mobile.state())); };
  const homedir = os.homedir; os.homedir = () => dir; t.after(() => { os.homedir = homedir; });
  const typed = [], opened = []; const w = await world(t, { exec, spawn, typed, opened }); await w.mobile.handle(w.pc, { type: 'mobile:off' }); const s = () => w.mobile.state(), { createWays } = require('../core/ways.cjs');
  if (createWays({ t: x => x, exec }).program('tailscale') !== 'tailscale' || createWays({ t: x => x, exec }).program('cloudflared') !== 'cloudflared') return t.skip('installed here for real');

  // Tailscale: installed in the terminal, signed in, HTTPS allowed, open
  await w.mobile.handle(w.pc, { type: 'mobile:setup', way: 'tailscale' }); await until(() => s().setup.step === 'install', 'install'); assert.equal(typed.length + opened.length, 1);
  await tool('tailscale', 'case "$1 $2" in\n"status --json") if [ -f "$D/in" ]; then echo \'{"BackendState":"Running","Self":{"DNSName":"pc.t.ts.net."},"Peer":{"k":{"OS":"android","HostName":"Pixel"}}}\'; else echo \'{"BackendState":"NeedsLogin"}\'; fi;;\n"serve status") echo "{}";;\n"serve --bg") if [ -f "$D/https" ]; then exit 0; fi; printf "To enable, visit:\\n\\n   https://login.tailscale.com/f/serve?node=x\\n\\n"; exec sleep 30;;\n"up "*) printf "To authenticate, visit:\\n\\n\\thttps://login.tailscale.com/a/123\\n\\n"; exec sleep 30;;\nesac\n');
  await until(() => s().setup.step === 'connect', 'connect'); if (process.platform === 'linux') assert.match(typed.at(-1), /sudo tailscale up --operator/); else await until(() => opened.includes('https://login.tailscale.com/a/123'), 'login');
  await put('in'); await until(() => s().setup.link.includes('/f/serve'), 'https'); assert.ok(opened.includes('https://login.tailscale.com/f/serve?node=x')); assert.deepEqual(s().setup.steps.map(x => x[1]), [true, true, false]); assert.deepEqual(s().setup.phones, ['Pixel']);
  await put('https'); await until(() => s().live, 'open'); assert.equal(s().live.address, 'https://pc.t.ts.net:8443'); assert.equal(s().setup, null); assert.ok(s().pairing.code); assert.equal(opened.filter(u => u.includes('/f/serve')).length, 1, 'opened once');
  await w.mobile.handle(w.pc, { type: 'mobile:off' });

  // Cloudflare: the name asked, an entry already used refused, then the tunnel that lives and ends with Corral
  await assert.rejects(w.mobile.handle(w.pc, { type: 'mobile:setup', way: 'cloudflare', host: 'x y' }), /domaine/);
  await tool('cloudflared', 'ID=11111111-2222-3333-4444-555555555555\ncase "$*" in\n*login*) echo "https://dash.cloudflare.com/argotunnel?aud=&callback=x " >&2; while [ ! -f "$D/ok" ]; do sleep 0.1; done; mkdir -p "$D/.cloudflared"; touch "$D/.cloudflared/cert.pem";;\n*create*) echo "{}" > "$D/.cloudflared/$ID.json"; echo "Created tunnel x with id $ID";;\n*"route dns"*) if [ -f "$D/used" ]; then echo "An A, AAAA, or CNAME record with that host already exists." >&2; exit 1; fi; echo "INF Added CNAME corral.exemple.fr which will route to this tunnel tunnelID=$ID" >&2;;\n*run*) echo "INF Registered tunnel connection connIndex=0" >&2; echo $$ > "$D/pid"; exec sleep 60;;\nesac\n');
  await put('used'); await w.mobile.handle(w.pc, { type: 'mobile:setup', way: 'cloudflare', host: 'https://Corral.exemple.fr/' }); await until(() => s().setup.link.includes('argotunnel'), 'sign in'); await put('ok');
  await until(() => s().setup.error, 'used'); assert.match(s().setup.error, /mène déjà ailleurs/); assert.match(await fs.readFile(at('cloudflared.ran'), 'utf8'), /tunnel delete 11111111/); await fs.rm(at('used'));
  await w.mobile.handle(w.pc, { type: 'mobile:setup', way: 'cloudflare', host: 'corral.exemple.fr' }); await until(() => s().live, 'tunnel'); assert.equal(s().live.address, 'https://corral.exemple.fr');
  assert.match(await fs.readFile(at('.corral/cloudflared/11111111-2222-3333-4444-555555555555.yml'), 'utf8'), new RegExp('hostname: "corral.exemple.fr"\n    service: "http://127.0.0.1:' + w.port)); await until(() => has('pid'), 'pid'); const pid = Number(await fs.readFile(at('pid'), 'utf8')); process.kill(pid, 0);
  await w.mobile.handle(w.pc, { type: 'mobile:off' }); await until(() => { try { process.kill(pid, 0); return false; } catch { return true; } }, 'the tunnel ends with Corral');

  await w.mobile.handle(w.pc, { type: 'mobile:proxy', host: 'corral.exemple.fr' }); assert.match(w.pc.last.caddy, /reverse_proxy 127\.0\.0\.1:/); await assert.rejects(w.mobile.handle(w.pc, { type: 'mobile:proxy', host: 'a;b' }), /adresse/);
  await assert.rejects(w.mobile.handle({ remote: { device: 'x' }, postMessage: async () => {} }, { type: 'mobile:setup', way: 'tailscale' }), /ordinateur/);
});

test('every script the page of the phone names is served', async t => {
  const w = await world(t); const page = await fetch('http://127.0.0.1:' + w.port + '/').then(r => r.text());
  const names = [...page.matchAll(/(?:src="|href="|[ >])(\/(?:media|app)\/[^" <]+)/g)].map(m => m[1]); assert.ok(names.some(n => n.includes('mobile-fit.js')));
  for (const n of new Set(names)) assert.equal((await fetch('http://127.0.0.1:' + w.port + n)).status, 200, n);
});
