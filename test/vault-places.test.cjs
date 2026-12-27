'use strict';
// Where each key of the vault goes: a place that comes from who reads it, kept from one publication to the next.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');
const { vscode, context } = require('./helpers/vscode-mock.cjs');
const { plan, placeOf, refsOf, leftovers, namesAll, orgReach, unscoped, scopedKey } = require('../core/vaultplan.cjs');
const environments = require('../core/environments.cjs');
const vaultfile = require('../core/vaultfile.cjs');

const WF = `jobs:
  verify:
    steps:
      - run: check \${{ secrets.INSTALL_TOKEN }} \${{ vars.API_URL }} \${{ secrets.DB }}
  deliver:
    environment: \${{ 'production' }}
    steps:
      - run: deploy \${{ secrets.DEPLOY_TOKEN }} \${{ vars.API_URL }}
`;
const refs = refsOf({ workflows: [WF] });
const rows = o => Object.entries(o).map(([key, value]) => ({ key, value, secret: !/URL/.test(key) }));
const both = (staging, prod, more = {}) => ({ staging: plan({ rows: rows(staging), others: { prod: rows(prod) }, refs, env: 'staging', ...more }), prod: plan({ rows: rows(prod), others: { staging: rows(staging) }, refs, env: 'prod', ...more }) });
const places = p => p.entries.map(e => e.key + ':' + (e.environment || e.level)).sort();

test('the place comes from who reads the key, whatever its values and the environment published', () => {
  const same = both({ INSTALL_TOKEN: 'a', DEPLOY_TOKEN: 'x', API_URL: 'u' }, { INSTALL_TOKEN: 'a', DEPLOY_TOKEN: 'x', API_URL: 'u' });
  assert.deepEqual(places(same.staging), ['API_URL:repository', 'DEPLOY_TOKEN:staging', 'INSTALL_TOKEN:repository']); assert.deepEqual(places(same.prod), ['API_URL:repository', 'DEPLOY_TOKEN:production', 'INSTALL_TOKEN:repository']);
  // a value changes: the deliveries get their own, the place of the others does not move
  const differ = both({ API_URL: 's', DB: '1' }, { API_URL: 'p', DB: '2' });
  assert.deepEqual([places(differ.staging), places(differ.prod)], [['API_URL:staging'], ['API_URL:production']]);
  assert.deepEqual(differ.prod.conflicts.map(c => c.key).sort(), ['API_URL', 'DB'], 'two values for the one place of the repository: asked, not overwritten in turn');
  const chosen = both({ API_URL: 's', DB: '1' }, { API_URL: 'p', DB: '2' }, { pins: { API_URL: { from: 'staging' }, DB: { from: 'prod' } } });
  assert.deepEqual([places(chosen.staging), places(chosen.prod)], [['API_URL:repository', 'API_URL:staging'], ['API_URL:production', 'DB:repository']]); assert.deepEqual(chosen.staging.held, [{ key: 'DB', from: 'prod' }]); assert.deepEqual(chosen.prod.conflicts, []);
});

test('what chooses the machine of a job is read before its environment: the repository, even for a delivery', () => {
  const r = refsOf({ workflows: ["jobs:\n  save:\n    runs-on: ${{ fromJSON(vars.RUNS_ON || vars.OTHER) }}\n    environment: production\n    env:\n      A: ${{ vars.IN_ENV }}\n    steps:\n      - if: vars.IN_STEP\n        run: x ${{ secrets.TOKEN }}\n"] });
  assert.deepEqual(['RUNS_ON', 'OTHER', 'IN_ENV', 'IN_STEP', 'TOKEN'].map(k => [r[k].outsideEnvJob, r[k].inEnvJob]), [[true, false], [true, false], [false, true], [false, true], [false, true]]);
  assert.deepEqual(places(plan({ rows: rows({ RUNS_ON: '"ubuntu-latest"', TOKEN: 't' }), refs: r, env: 'prod' })), ['RUNS_ON:repository', 'TOKEN:production']);
});

test('a value of development never takes the place of the others; a choice comes first; GitLab goes by the values', () => {
  const p = plan({ rows: rows({ INSTALL_TOKEN: 'dev', DEPLOY_TOKEN: 'dev' }), others: { staging: rows({ INSTALL_TOKEN: 'a' }), prod: rows({ INSTALL_TOKEN: 'a', DEPLOY_TOKEN: 'x' }) }, refs, env: 'dev' });
  assert.deepEqual(p.entries, []); assert.deepEqual(p.held.map(h => h.key), ['INSTALL_TOKEN', 'DEPLOY_TOKEN']);
  assert.deepEqual(places(plan({ rows: rows({ INSTALL_TOKEN: 'dev' }), refs, env: 'dev' })), ['INSTALL_TOKEN:repository']);
  assert.equal(placeOf({ values: { staging: 'a', prod: 'b' }, ref: refs.INSTALL_TOKEN, pin: { place: 'environment' } }).mode, 'environment');
  assert.equal(placeOf({ values: { staging: 'a', prod: 'a' }, ref: refs.DEPLOY_TOKEN, pin: { place: 'repository' } }).mode, 'repository');
  const gl = v => placeOf({ values: v, ref: refs.INSTALL_TOKEN, kind: 'gitlab' }).mode; assert.deepEqual([gl({ staging: 'a', prod: 'a' }), gl({ staging: 'a', prod: 'b' }), gl({ prod: 'b' })], ['repository', 'environment', 'environment']);
});

test('what a key left behind goes only once its places have it, and only when no job can miss it', () => {
  const { staging, prod } = both({ DEPLOY_TOKEN: 's' }, { DEPLOY_TOKEN: 'p' }), plans = [staging, prod], at = (...l) => l.map(x => ({ key: 'DEPLOY_TOKEN', kind: 'secret', level: x ? 'environment' : 'repository', environment: x }));
  const left = (found, more) => leftovers({ keys: ['DEPLOY_TOKEN'], found, plans, sure: true, ...more }).map(x => x.environment || x.level);
  assert.deepEqual(left(at('', 'production')), [], 'staging still lives on the repository copy'); assert.deepEqual(left(at('', 'staging', 'production')), ['repository']);
  assert.deepEqual(left(at('', 'staging', 'production'), { sure: false }), []); assert.deepEqual(left(at('', 'staging', 'production'), { kind: 'gitlab' }), []); assert.deepEqual(left([...at('staging', 'production'), { key: 'DEPLOY_TOKEN', kind: 'secret', level: 'organization' }]), []);
  const r = both({ INSTALL_TOKEN: 'a' }, { INSTALL_TOKEN: 'a' }); assert.deepEqual(leftovers({ keys: ['INSTALL_TOKEN'], found: at('', 'production', 'preview').map(x => ({ ...x, key: 'INSTALL_TOKEN' })), plans: [r.staging, r.prod], sure: true }).map(x => x.environment), ['production']);
  assert.equal(namesAll([WF]), true); assert.equal(namesAll([WF + '    secrets: inherit\n']), false); assert.equal(namesAll([]), false);
});

test('the environments are a setting: any number, each with its name on the forge, dev and prod always there', t => {
  assert.deepEqual(environments.parse('').list.map(e => [e.id, e.forge]), [['dev', ''], ['staging', 'staging'], ['prod', 'production']]);
  const p = environments.parse('dev, qa, staging=preprod, eu=production-eu, qa, All, x=;'); assert.deepEqual(p.list.map(e => [e.id, e.forge]), [['dev', ''], ['qa', 'qa'], ['staging', 'preprod'], ['eu', 'production-eu'], ['prod', 'production']]); assert.deepEqual(p.problems, ['qa', 'All', 'x=;']);
  environments.use(() => 'dev, qa, staging, prod, eu=production-eu'); t.after(() => environments.use(() => ''));
  assert.deepEqual([scopedKey('DB', 'production-eu'), unscoped('DB__PRODUCTION_EU'), unscoped('DB__PRODUCTION')], ['DB__PRODUCTION_EU', { key: 'DB', environment: 'production-eu' }, { key: 'DB', environment: 'production' }]);
  const others = { qa: rows({ DEPLOY_TOKEN: 'q', DB: '1' }), staging: rows({ DEPLOY_TOKEN: 's', DB: '1' }), prod: rows({ DEPLOY_TOKEN: 'p', DB: '1' }) }, eu = plan({ rows: rows({ DEPLOY_TOKEN: 'e', DB: '2' }), others, refs, env: 'eu' });
  assert.deepEqual(places(eu), ['DEPLOY_TOKEN:production-eu']); assert.deepEqual(eu.conflicts, [{ key: 'DB', secret: true, referenced: true, envs: ['qa', 'staging', 'prod', 'eu'] }], 'one of four differs: to choose');
  assert.equal(refsOf({ workflows: ["jobs:\n  a:\n    steps:\n      - run: x ${{ secrets.DB__QA }}\n"] }).DB__QA.inEnvJob, true, 'Gitea and Forgejo: the end of the name is the environment');
  let v = vaultfile.setEntry(vaultfile.empty(), 'api', 'DB', ['eu', 'prod'], 'x', true); assert.throws(() => vaultfile.setEntry(v, 'api', 'DB', ['nope'], 'x'), /dev, qa, staging, prod, eu/);
  environments.use(() => ''); assert.deepEqual(vaultfile.inventory(v).find(x => x.scope === 'api').keys[0].envs, ['prod']); v = vaultfile.unsetEntry(v, 'api', 'DB', 'prod').payload;
  assert.equal(vaultfile.mergePayload(vaultfile.empty(), v).payload.repos.api.DB.eu, 'x', 'an environment off the list keeps its values, through a transport too');
});

test('the organization: chosen, used where the forge and the plan allow it, the repository otherwise', () => {
  assert.deepEqual([orgReach({ visibility: 'private', plan: 'free', owner: 'organization' }), orgReach({ visibility: 'private', plan: 'team' }), orgReach({ visibility: 'public', plan: 'free' }), orgReach({ visibility: 'private', owner: 'organization' }, 'gitlab'), orgReach({ visibility: 'public', owner: 'user' }, 'gitea')].map(r => r.allowed), [false, true, true, true, false]);
  const pins = { INSTALL_TOKEN: { place: 'organization' } }, shared = o => rows(o).map(r => ({ ...r, origin: 'shared' })), p = (org, origin) => plan({ rows: shared({ INSTALL_TOKEN: 'a' }).map(r => ({ ...r, origin: origin || r.origin })), others: { staging: shared({ INSTALL_TOKEN: 'a' }) }, refs, env: 'prod', pins, org });
  assert.deepEqual([places(p(true)), places(p(false)), places(p(true, 'repo'))], [['INSTALL_TOKEN:organization'], ['INSTALL_TOKEN:repository'], ['INSTALL_TOKEN:repository']]); assert.match(p(false).entries[0].why, /plan of the forge/);
  const found = ['repository', 'organization'].map(level => ({ key: 'INSTALL_TOKEN', kind: 'secret', level, environment: '' }));
  assert.deepEqual(leftovers({ keys: ['INSTALL_TOKEN'], found, plans: [p(true)], sure: true }).map(x => x.level), ['repository'], 'the copy of the repository would hide the one of the organization');
});

/** A repository with its pipeline, a vault, and GitHub behind a fake fetch that keeps what it is sent. */
async function bench(t, { scopes, gh } = {}) {
  const saved = { fetch: globalThis.fetch, env: { ...process.env }, warn: vscode.window.showWarningMessage, pick: vscode.window.showQuickPick, term: vscode.window.createTerminal, closed: vscode.window.onDidCloseTerminal, clip: vscode.env.clipboard };
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'corral-places-')), st = path.join(root, 'starter'), api = path.join(root, 'api'), git = (cwd, ...a) => execFileSync('git', a, { cwd, stdio: 'ignore' });
  t.after(async () => { globalThis.fetch = saved.fetch; for (const k of Object.keys(process.env)) if (!(k in saved.env)) delete process.env[k]; Object.assign(process.env, saved.env); Object.assign(vscode.window, { showWarningMessage: saved.warn, showQuickPick: saved.pick, createTerminal: saved.term, onDidCloseTerminal: saved.closed }); vscode.env.clipboard = saved.clip; await fs.rm(root, { recursive: true, force: true }); });
  await fs.mkdir(st); git(st, 'init', '-q'); await fs.mkdir(path.join(api, '.github', 'workflows'), { recursive: true }); git(api, 'init', '-q', '-b', 'main'); git(api, 'remote', 'add', 'origin', 'https://github.com/acme/api.git'); await fs.writeFile(path.join(api, '.github', 'workflows', 'ci.yml'), WF);
  await fs.writeFile(path.join(st, 'repos.txt'), 'api\n'); await fs.writeFile(path.join(st, 'corral.env'), 'CORRAL_ORG=acme\nCORRAL_HOST=github.com\n' + (gh ? '' : 'CORRAL_TOKEN=x\n'));
  for (const k of ['CORRAL_TOKEN', 'GITHUB_TOKEN', 'GH_TOKEN']) delete process.env[k]; process.env.CORRAL_VAULT_KEY = 'a passphrase for the tests';
  let payload = vaultfile.empty(); for (const [k, s, p] of [['DEPLOY_TOKEN', 's', 'p'], ['INSTALL_TOKEN', 'i', 'i'], ['DB', 'db-s', 'db-p']]) { payload = vaultfile.setEntry(payload, 'api', k, ['staging'], s, true); payload = vaultfile.setEntry(payload, 'api', k, ['prod'], p, true); }
  await vaultfile.write(path.join(st, 'corral.vault'), process.env.CORRAL_VAULT_KEY, payload);
  const key = crypto.generateKeyPairSync('x25519').publicKey.export({ type: 'spki', format: 'der' }).subarray(-32).toString('base64');
  const held = new Set(), calls = [], state = { scopes };
  globalThis.fetch = async (url, init) => {
    const route = decodeURIComponent(String(url)).replace('https://api.github.com', ''), answer = (status, body) => ({ ok: status < 400, status, headers: new Map(state.scopes ? [['x-oauth-scopes', state.scopes]] : []), text: async () => (body ? JSON.stringify(body) : '') });
    calls.push(init.method + ' ' + route); const m = /^\/repos\/acme\/api\/(actions|environments\/\w+)\/secrets(?:\/(\w[\w-]*))?/.exec(route); const at = m && (m[1] === 'actions' ? 'repository' : m[1].slice(13));
    if (m?.[2] === 'public-key') return answer(200, { key, key_id: '1' });
    if (m?.[2]) { init.method === 'DELETE' ? held.delete(at + ':' + m[2]) : held.add(at + ':' + m[2]); return answer(init.method === 'DELETE' ? 204 : 201); }
    if (m) return answer(200, { secrets: [...held].filter(x => x.startsWith(at + ':')).map(x => ({ name: x.split(':')[1], updated_at: '2026-01-01T00:00:00Z' })) });
    if (/\/environments(\?|$)/.test(route)) return answer(200, { environments: [{ name: 'staging' }, { name: 'production' }] });
    if (state.plan && route === '/orgs/acme') return answer(200, { login: 'acme', plan: { name: state.plan } });
    const o = state.plan && /^\/orgs\/acme\/actions\/secrets(?:\/(\w[\w-]*))?/.exec(route); if (o?.[1] === 'public-key') return answer(200, { key, key_id: '1' });
    if (o?.[1] && init.method === 'PUT') { held.add('organization:' + o[1]); return answer(201); }
    if (/^\/repos\/acme\/api\/actions\/organization-secrets/.test(route)) return answer(200, { secrets: [...held].filter(x => x.startsWith('organization:')).map(x => ({ name: x.split(':')[1] })) });
    if (route === '/repos/acme/api') return answer(200, { name: 'api', id: 1, private: true, visibility: 'private', permissions: { admin: true }, owner: {} });
    if (init.method === 'PUT' && /\/environments\/\w+$/.test(route)) return answer(200, {});
    if (route === '/user') return answer(200, { login: 'ana' });
    return answer(/variables/.test(route) ? 200 : 404, /variables/.test(route) ? { variables: [] } : { message: 'Not Found' });
  };
  const asked = []; vscode.window.showWarningMessage = async (m, o, ...b) => { asked.push([m, o?.detail || '', b]); return b[0]; };
  const picks = []; vscode.window.showQuickPick = async (items, o) => { picks.push([o.title, items]); return o.canPickMany ? items.filter(i => i.picked) : items.find(i => i.from === state.from) || items[0]; };
  let bin = 'gh'; if (gh) { bin = path.join(root, 'gh'); await fs.writeFile(bin, '#!/bin/sh\necho token-of-gh\n', { mode: 0o755 }); }
  vscode.workspace.workspaceFolders = [{ uri: vscode.Uri.file(st) }]; const msgs = [], view = { postMessage: async m => { msgs.push(m); return true; } };
  const h = require('../host.cjs').createHost(context, { engine: () => ({ status: async () => ({ files: [] }) }), ghPath: () => bin, gitPath: () => 'git', onSelectRepo: async () => {}, openPanel: async () => {}, record: async () => {}, authorize: async () => {} });
  await h.handle(view, { type: 'fleet:refresh' });
  const say = async line => { const end = '-- ' + crypto.randomUUID(); msgs.length = 0; await h.execute(line, (text, tone) => msgs.push({ text, tone })).catch(e => msgs.push({ text: e.message, tone: 'bad' })); return msgs.filter(m => m.text && m.text !== end).map(m => m.text).join('\n'); };
  t.after(() => say('vault lock')); // its timer would keep the process
  return { refresh: () => h.handle(view, { type: 'fleet:refresh' }), st, say, held, calls, asked, picks, state };
}

test('Publish asks once which value a shared place gets, keeps the answer, and removes the copy left behind', async t => {
  const b = await bench(t); b.held.add('repository:DEPLOY_TOKEN'); b.state.from = 'staging';
  let said = await b.say('vault publish --repo api --env prod');
  assert.deepEqual([...b.held].sort(), ['production:DEPLOY_TOKEN', 'repository:DEPLOY_TOKEN', 'repository:INSTALL_TOKEN'], said); assert.ok(b.picks.some(([title]) => /^DB/.test(title)));
  assert.deepEqual(JSON.parse(await fs.readFile(path.join(b.st, 'corral.vault-places.json'), 'utf8')), { repos: { api: { DB: { from: 'staging' } } } });
  b.picks.length = 0; said = await b.say('vault publish --repo api --env staging'); assert.ok(!b.picks.some(([title]) => /^DB/.test(title)), 'not asked again');
  assert.deepEqual([...b.held].sort(), ['production:DEPLOY_TOKEN', 'repository:DB', 'repository:INSTALL_TOKEN', 'staging:DEPLOY_TOKEN'], said);
  const list = b.picks.find(([, items]) => items.some(i => i.e))[1]; assert.equal(list.filter(i => !i.e).length, 2, 'a heading per place');
  await b.say('vault publish --repo api --env prod'); assert.ok(b.held.has('repository:DB')); assert.equal(b.calls.filter(c => c === 'PUT /repos/acme/api/actions/secrets/DB').length, 1, 'production does not replace the value of staging');
});

test('without the right to delete, a window gives the command and runs it, then the deletion goes on', { skip: process.platform === 'win32' }, async t => {
  const b = await bench(t, { gh: true, scopes: 'repo' }); const terms = []; let close;
  vscode.window.onDidCloseTerminal = f => { close = f; return { dispose() {} }; };
  vscode.window.createTerminal = o => { const x = { show() { terms.push(o.shellArgs.join(' ')); b.state.scopes = 'repo, delete_repo'; setTimeout(() => close(x), 20); } }; return x; };
  const box = vscode.window.showInputBox; let typed = 0; vscode.window.showInputBox = async () => { typed++; return undefined; }; t.after(() => { vscode.window.showInputBox = box; });
  await b.say('repos delete api --remote'); assert.match(b.asked[0][1], /gh auth refresh -h github\.com -s delete_repo/); assert.deepEqual(terms, ['auth refresh -h github.com -s delete_repo']); assert.equal(typed, 1, 'the name is asked next');
  b.state.scopes = 'repo'; const copied = []; vscode.env.clipboard = { writeText: async x => { copied.push(x); } }; vscode.window.showWarningMessage = async (_m, _o, ...x) => x[1];
  await b.say('repos delete api --remote'); assert.deepEqual(copied, ['gh auth refresh -h github.com -s delete_repo']); assert.equal(typed, 1, 'nothing more is asked'); assert.ok(!b.calls.some(c => c.startsWith('DELETE')));
});

test('a key kept for the organization goes there on a paid plan, and its repository copy goes away', async t => {
  const b = await bench(t); b.state.plan = 'team'; b.held.add('repository:INSTALL_TOKEN');
  await fs.writeFile(path.join(b.st, 'corral.env'), 'CORRAL_ORG=acme\nCORRAL_HOST=github.com\nCORRAL_TOKEN=x\nCORRAL_ENVIRONMENTS=dev, qa, staging, prod\n');
  await fs.writeFile(path.join(b.st, 'corral.vault-places.json'), JSON.stringify({ shared: { INSTALL_TOKEN: { place: 'organization' } }, repos: { api: { DB: { from: 'prod' } } } }));
  let payload = await vaultfile.read(path.join(b.st, 'corral.vault'), process.env.CORRAL_VAULT_KEY); payload = vaultfile.unsetEntry(payload, 'api', 'INSTALL_TOKEN').payload; environments.use(() => 'dev, qa, staging, prod');
  payload = vaultfile.setEntry(payload, 'shared', 'INSTALL_TOKEN', ['qa', 'staging', 'prod'], 'i', true); payload = vaultfile.setEntry(payload, 'api', 'DEPLOY_TOKEN', ['qa'], 'q', true); await vaultfile.write(path.join(b.st, 'corral.vault'), process.env.CORRAL_VAULT_KEY, payload);
  await b.refresh();
  const said = await b.say('vault publish --repo api --env qa');
  assert.deepEqual([...b.held].sort(), ['organization:INSTALL_TOKEN', 'qa:DEPLOY_TOKEN'], said + '\n' + b.calls.join('\n'));
});
