'use strict';
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');
const { vscode, context } = require('./vscode-mock.cjs');
const vaultfile = require('../../core/vaultfile.cjs');

const WF = `jobs:
  verify:
    steps:
      - run: check \${{ secrets.INSTALL_TOKEN }} \${{ vars.API_URL }} \${{ secrets.DB }}
  deliver:
    environment: \${{ 'production' }}
    steps:
      - run: deploy \${{ secrets.DEPLOY_TOKEN }} \${{ vars.API_URL }}
`;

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
  const held = new Set(), vars = new Map(), calls = [], state = { scopes };
  globalThis.fetch = async (url, init) => {
    const route = decodeURIComponent(String(url)).replace('https://api.github.com', ''), answer = (status, body) => ({ ok: status < 400, status, headers: new Map(state.scopes ? [['x-oauth-scopes', state.scopes]] : []), text: async () => (body ? JSON.stringify(body) : '') });
    calls.push(init.method + ' ' + route); const v = /^\/repos\/acme\/api\/(actions|environments\/\w+)\/variables(?:\/(\w+))?/.exec(route), vat = v && (v[1] === 'actions' ? 'repository' : v[1].slice(13));
    if (v && init.method === 'DELETE') { vars.delete(vat + ':' + v[2]); return answer(204); }
    if (v && ['POST', 'PATCH'].includes(init.method)) { const x = JSON.parse(init.body), id = vat + ':' + x.name; if (init.method === 'POST' && vars.has(id)) return answer(409, { message: 'exists' }); vars.set(id, x.value); return answer(201); }
    if (v) return answer(200, { variables: [...vars].filter(([k]) => k.startsWith(vat + ':')).map(([k, value]) => ({ name: k.split(':')[1], value, updated_at: '2026-01-01T00:00:00Z' })) });
    const m = /^\/repos\/acme\/api\/(actions|dependabot|environments\/\w+)\/secrets(?:\/(\w[\w-]*))?/.exec(route); const at = m && ({ actions: 'repository', dependabot: 'dependabot' }[m[1]] || m[1].slice(13));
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
  const h = require('../../host.cjs').createHost(context, { engine: () => ({ status: async () => ({ files: [] }) }), ghPath: () => bin, gitPath: () => 'git', onSelectRepo: async () => {}, openPanel: async () => {}, record: async () => {}, authorize: async () => {} });
  await h.handle(view, { type: 'fleet:refresh' });
  const say = async line => { const end = '-- ' + crypto.randomUUID(); msgs.length = 0; await h.execute(line, (text, tone) => msgs.push({ text, tone })).catch(e => msgs.push({ text: e.message, tone: 'bad' })); return msgs.filter(m => m.text && m.text !== end).map(m => m.text).join('\n'); };
  t.after(() => say('vault lock')); // its timer would keep the process
  return { refresh: () => h.handle(view, { type: 'fleet:refresh' }), st, say, held, vars, calls, asked, picks, state };
}
module.exports = { bench, WF };
