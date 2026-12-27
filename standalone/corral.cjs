'use strict';
/**
 * Corral without VS Code: the same extension, served to the browser of this very device. Made for a phone (Android,
 * Termux); works on any system with Node.js 20 and git.
 *
 *   corral open      starts it if needed, and opens the page (the first time, this browser is let in)
 *   corral start | stop | status | log
 *   corral sync      synchronizes with the computer now
 *   corral link <address> <code> [certificate]   (typed by the installer)
 */
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const { spawn, spawnSync, execFileSync } = require('node:child_process');

const ROOT = path.join(__dirname, '..'), HOME = process.env.CORRAL_HOME = process.env.CORRAL_HOME || path.join(os.homedir(), '.corral', 'phone');
const PORT = Number(process.env.CORRAL_PORT) || 7718, RESTART = 75;
const WORKSPACE = process.env.CORRAL_WORKSPACE_DIR || path.join(os.homedir(), 'corral');
const at = f => path.join(HOME, f), version = require('../package.json').version;
const fr = /^fr/.test(process.env.LANG || '') || (process.env.PREFIX && spawnSync('getprop', ['persist.sys.locale'], { encoding: 'utf8' }).stdout?.startsWith('fr'));
const t = (en, text) => (fr ? text : en), say = x => console.log(x);
const model = () => { const m = process.env.PREFIX && spawnSync('getprop', ['ro.product.model'], { encoding: 'utf8' }).stdout?.trim(); return m || os.hostname(); };
const control = () => { try { return fs.readFileSync(at('control'), 'utf8'); } catch { fs.mkdirSync(HOME, { recursive: true, mode: 0o700 }); const c = crypto.randomBytes(24).toString('hex'); fs.writeFileSync(at('control'), c, { mode: 0o600 }); return c; } };
const local = (route, body) => fetch('http://127.0.0.1:' + PORT + route, { method: body ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json', 'X-Corral-Control': control() }, body: body && JSON.stringify(body), signal: AbortSignal.timeout(route === '/api/local/sync' ? 30 * 60000 : 5000) }).then(async r => (r.ok ? r.json() : null), () => null);
const up = async () => !!(await local('/api/hello'))?.corral;

/** git asks Corral for the token of a forge; what is configured by hand still answers first. */
function gitEnvironment() {
  const n = Number(process.env.GIT_CONFIG_COUNT) || 0, q = x => "'" + x.replace(/'/g, "'\\''") + "'";
  Object.assign(process.env, { ['GIT_CONFIG_KEY_' + n]: 'credential.helper', ['GIT_CONFIG_VALUE_' + n]: '!' + q(process.execPath) + ' ' + q(path.join(__dirname, 'credential.cjs')), GIT_CONFIG_COUNT: String(n + 1) });
}
function machine() {
  const { createVscode } = require('./vscode.cjs');
  const defaults = Object.fromEntries([].concat(require('../package.json').contributes.configuration).flatMap(c => Object.entries(c.properties)).map(([k, v]) => [k.replace(/^corral\./, ''), v.default]));
  const m = createVscode({ home: HOME, version, defaults: { ...defaults, workspace: WORKSPACE } });
  m.context.extensionUri = m.vscode.Uri.file(ROOT); m.context.extensionPath = ROOT;
  const Module = require('node:module'), load = Module._load;
  Module._load = function (id, ...rest) { return id === 'vscode' ? m.vscode : load.call(this, id, ...rest); };
  m.link = require('../core/link.cjs').createLink({ saved: () => { try { return JSON.parse(m.secrets.all()['corral:link'] || 'null'); } catch { return null; } }, t });
  return m;
}

async function serve() {
  gitEnvironment(); fs.mkdirSync(WORKSPACE, { recursive: true });
  const m = machine(), all = m.secrets.all();
  // the GitHub CLI and the plugins that use it
  if (all['corral:forge-token:github.com'] && !process.env.GH_TOKEN) process.env.GH_TOKEN = all['corral:forge-token:github.com'];
  m.vscode.standalone = { port: PORT, control: control(), name: model(), link: m.link, terminal: m.onTerminal, saved: m.saved, update: () => update(m) };
  require('../extension.cjs').activate(m.context);
  const mobile = await m.vscode.standalone.started;
  m.page.tell = mobile.everyone;
  if (mobile.problem()) { console.error(mobile.problem()); process.exit(1); }
  fs.writeFileSync(at('pid'), String(process.pid));
  const stop = async code => { try { fs.unlinkSync(at('pid')); } catch { /* gone */ } for (const s of m.context.subscriptions) await s?.dispose?.(); process.exit(code); };
  process.on('SIGTERM', () => stop(0)); process.on('SIGINT', () => stop(0)); process.on('unhandledRejection', e => console.error(e)); m.stop = stop;
  say('Corral ' + version + ' · http://127.0.0.1:' + PORT);
}
/** The version of the computer, in place of this one; the former stays beside until it has started. */
async function update(m) {
  const file = at('app.tgz'), next = at('app-next'); fs.rmSync(next, { recursive: true, force: true }); fs.mkdirSync(next, { recursive: true });
  await m.link.app(file); execFileSync('tar', ['-xzf', file, '-C', next]); fs.rmSync(file, { force: true });
  if (!JSON.parse(fs.readFileSync(path.join(next, 'package.json'), 'utf8')).version || !fs.existsSync(path.join(next, 'standalone', 'corral.cjs'))) throw Error('app');
  fs.rmSync(at('app-former'), { recursive: true, force: true }); if (fs.existsSync(at('app'))) fs.renameSync(at('app'), at('app-former')); fs.renameSync(next, at('app'));
  setTimeout(() => m.stop(RESTART), 300);
}
/** Runs `serve`, again after an update; stops with it. */
function keep() {
  const main = fs.existsSync(at('app/standalone/corral.cjs')) ? at('app/standalone/corral.cjs') : __filename;
  const child = spawn(process.execPath, [main, 'serve'], { stdio: 'inherit' });
  for (const s of ['SIGTERM', 'SIGINT', 'SIGHUP']) process.on(s, () => child.kill('SIGTERM'));
  child.on('close', code => (code === RESTART ? keep() : process.exit(code ?? 0)));
}
async function start() {
  if (await up()) return true;
  fs.mkdirSync(HOME, { recursive: true, mode: 0o700 });
  if (process.env.PREFIX) spawnSync('termux-wake-lock'); // Android stops what runs behind a dark screen
  const log = fs.openSync(at('log'), 'w', 0o600);
  spawn(process.execPath, [__filename, 'keep'], { detached: true, stdio: ['ignore', log, log] }).unref();
  for (let i = 0; i < 60; i++) { await new Promise(r => setTimeout(r, 500)); if (await up()) return true; }
  say(t('Corral did not start: corral log', 'Corral n’a pas démarré : corral log')); return false;
}
async function open() {
  if (!await start()) process.exit(1);
  const r = await local('/api/local', {}); const link = r?.link || 'http://127.0.0.1:' + PORT + '/';
  const opened = [['termux-open-url', link], ['xdg-open', link]].some(([p, x]) => (process.env.CORRAL_NO_BROWSER ? false : spawnSync(p, [x], { stdio: 'ignore' }).status === 0));
  say(opened ? t('Opened in the browser. Then: menu, "Add to Home Screen".', 'Ouvert dans le navigateur. Ensuite : menu, « Sur l’écran d’accueil ».') : t('Open: ', 'Ouvrez : ') + link);
}

/** The first copy: the token of this phone, the forge tokens, who commits, the settings, the starter folder, corral.env, the vault. */
async function link(address, code, pem) {
  gitEnvironment(); fs.mkdirSync(WORKSPACE, { recursive: true });
  const m = machine(), ca = pem ? fs.readFileSync(pem, 'utf8') : '';
  const { createLink } = require('../core/link.cjs'), { createSync } = require('../core/sync.cjs'), { STARTER } = require('../core/syncer.cjs'), envfile = require('../core/envfile.cjs');
  const given = await new Promise((resolve, reject) => { const url = new URL('/api/install', address), body = JSON.stringify({ code, name: model() }); const q = (url.protocol === 'https:' ? require('node:https') : require('node:http')).request(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, ...(ca ? { ca } : {}) }, r => { let x = ''; r.on('data', d => { x += d; }).on('end', () => { try { const j = JSON.parse(x); r.statusCode === 200 ? resolve(j) : reject(Error(j.error)); } catch { reject(Error('HTTP ' + r.statusCode)); } }); }); q.on('error', reject); q.end(body); });
  await m.secrets.store('corral:link', JSON.stringify({ address, token: given.token, name: given.name, ca }));
  const l = createLink({ saved: () => ({ address, token: given.token, name: given.name, ca }), t });
  say(t('Linked with ', 'Relié à ') + given.name);
  const pack = await l.pack4offline(), files = await l.files(), list = await l.list();
  for (const [place, token] of Object.entries(pack.tokens)) { const host = place.split('/')[0]; if (!(await m.secrets.get('corral:forge-token:' + host))) await m.secrets.store('corral:forge-token:' + host, token); }
  const about = files.about || {}; m.setSettings({ ...about.settings, workspace: WORKSPACE });
  for (const [k, v] of [['user.name', about.name], ['user.email', about.email]]) if (v && spawnSync('git', ['config', '--global', '--get', k]).status !== 0) spawnSync('git', ['config', '--global', k, v]);
  const starter = list.repos.find(r => r.name === STARTER);
  if (!starter) throw Error(t('On the computer, the starter folder is not followed by git: do it first (screen Repositories), then install again.', 'Sur l’ordinateur, le dossier de départ n’est pas suivi par git : faites-le d’abord (écran Dépôts), puis réinstallez.'));
  const dir = path.join(WORKSPACE, starter.label.replace(/[^\w.-]/g, '-'));
  if (!fs.existsSync(path.join(dir, 'repos.txt'))) {
    say(t('Starter folder…', 'Dossier de départ…'));
    const p = await l.pack(STARTER, [], true); try { await createSync().clone(dir, list.id, p, { origin: starter.origin, branch: starter.branch }); } finally { await p.done(); }
    let env = ''; for (const [k, v] of Object.entries(files.env)) env = envfile.set(env, k, v);
    if (env && !fs.existsSync(path.join(dir, 'corral.env'))) fs.writeFileSync(path.join(dir, 'corral.env'), env, { mode: 0o600 });
    if (files.vault && !fs.existsSync(path.join(dir, 'corral.vault'))) fs.writeFileSync(path.join(dir, 'corral.vault'), await l.vault(), { mode: 0o600 });
  }
  say(t('Ready: choose the repositories to copy in the page, screen Synchronization.', 'Prêt : choisissez les dépôts à copier dans la page, écran Synchronisation.'));
}

const [cmd = 'open', ...args] = process.argv.slice(2);
const pid = () => { try { return Number(fs.readFileSync(at('pid'), 'utf8')); } catch { return 0; } };
const COMMANDS = {
  serve, keep: async () => keep(), open, link: () => link(...args), start: async () => { if (await start()) say('http://127.0.0.1:' + PORT); },
  stop: async () => { const p = pid(); if (p) try { process.kill(p, 'SIGTERM'); } catch { /* gone */ } say(t('Stopped.', 'Arrêté.')); },
  status: async () => say((await up()) ? 'Corral ' + version + ' · http://127.0.0.1:' + PORT : t('Stopped.', 'Arrêté.')), log: async () => { try { process.stdout.write(fs.readFileSync(at('log'), 'utf8')); } catch { /* none yet */ } },
  sync: async () => { if (await start()) { const r = await local('/api/local/sync', {}); say(r?.text || t('Asked.', 'Demandé.')); } },
};
if (!Object.hasOwn(COMMANDS, cmd)) { say('corral open | start | stop | status | sync | log'); process.exit(cmd === 'help' ? 0 : 1); }
COMMANDS[cmd]().catch(e => { console.error(e.message); process.exit(1); });
