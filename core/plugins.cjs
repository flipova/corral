'use strict';
/**
 * Plugins of Corral: folders with a manifest (corral-plugin.json) and a CommonJS entry, that add commands to Corral
 * through its API. Built for a team, not for one machine:
 *
 *   where      the library of plugins (the repository corral.plugins: a local clone in the workspace, or the public
 *              repository cached on this computer; nothing ships inside the extension any more), and the starter folder
 *              (plugins/<id>/), versioned with it, so every member of the fleet gets the same plugins; a plugin of the
 *              starter replaces the library's one of the same id
 *   lock       corral.plugins.json in the starter (in simple mode: in the storage of the extension): which plugins are enabled, their version, where they come from (a
 *              Git URL and its commit) and the SHA-256 of their files. A plugin whose files changed since it was
 *              approved does not run until it is approved again: the same plugins run everywhere, or none
 *   run        each command runs in its own Node process (crash, endless loop or heavy work never freeze VS Code),
 *              with a time limit; it talks to Corral only through the API it is given (see plugin-runner.cjs)
 *   permissions declared in the manifest, shown before approval, checked by the API on every call:
 *              process (run programs, open a terminal), terminals (read the ones that are open, type in them), network (fetch), files (read and write in the starter and the
 *              repositories), corral (run corral commands). A plugin is still Node code: approve only plugins you trust.
 *
 * Manifest:
 *   { "id": "devenv", "name": "…", "version": "1.0.0", "description": "…", "main": "index.cjs",
 *     "engines": { "corral": ">=3.0.0" }, "permissions": ["process", "network"],
 *     "contributes": { "commands": [{ "id": "check", "title": "…", "description": "…",
 *        "args": [{ "id": "stack", "label": "…", "type": "select|text", "options": [...], "required": true }] }] } }
 */
const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const { fork } = require('node:child_process');

// the plugins once shipped inside the extension: still read when the folder is there (an older copy of Corral)
const BUILTIN = path.join(__dirname, '..', 'plugins');
/** The library found without settings: CORRAL_PLUGINS_DIR, then a corral.plugins clone beside Corral or its starter. */
function defaultLibrary() {
  const fsSync = require('node:fs');
  const list = [process.env.CORRAL_PLUGINS_DIR, BUILTIN, path.join(__dirname, '..', '..', 'corral.plugins', 'plugins'), path.join(__dirname, '..', '..', '..', 'corral.plugins', 'plugins')];
  return list.find(d => d && fsSync.existsSync(d)) || null;
}
const LOCK = 'corral.plugins.json';
const PERMISSIONS = ['process', 'network', 'files', 'corral', 'connectors', 'vault', 'forge', 'secrets', 'accounts', 'organization', 'terminals'];
/** Where a plugin may add buttons in the screens of Corral; the screen gives the command its context as arguments. */
const SLOTS = {
  'vault.publish': 'Vault, next to Publish (arguments: repo, env)',
  'fleet': 'Repositories, menu of the toolbar (arguments: names, the selected repositories)',
  'repo.tools': 'Repository tools (arguments: repo)',
  'repo.ci': 'Pipelines of a repository, contract tab; with placement "runs", the Runs tab too (arguments: repo)',
  'repo.runners': 'Pipelines of a repository, Runners tab (arguments: repo)',
  'branches.commit': 'Branches, graph: menu of a commit (arguments: repo, sha, ref when a branch points to it)',
  'branches.ref': 'Branches, graph: menu of a branch (arguments: repo, ref)',
  'branches.drop': 'Branches, graph: a branch dropped on another one (arguments: repo, source, target)',
  'docs': 'Documents, toolbar (arguments: repo, version)',
  'releases': 'Versions, header (arguments: repo, tag)',
  'security': 'Security of a repository, Protection card (arguments: repo)',
  'home': 'Home, quick actions',
};
const ID = /^[a-z][a-z0-9-]{1,39}$/;
const VERSION = /^\d+\.\d+\.\d+(?:-[\w.]+)?$/;

const readJson = async file => { try { return JSON.parse(await fs.readFile(file, 'utf8')); } catch { return null; } };
const exists = p => fs.access(p).then(() => true, () => false);

/** Checks a manifest: the list of problems (empty when it is valid). */
function validate(m, folderName) {
  const p = [];
  if (!m || typeof m !== 'object') return ['corral-plugin.json is missing or is not JSON'];
  if (!ID.test(m.id || '')) p.push('id: lowercase letters, digits and dashes (2 to 40)');
  if (folderName && m.id !== folderName) p.push('id must be the name of its folder (' + folderName + ')');
  if (typeof m.name !== 'string' || !m.name.trim()) p.push('name is required');
  if (!VERSION.test(m.version || '')) p.push('version: SemVer (1.0.0)');
  if (typeof m.main !== 'string' || !/^[\w./-]+\.c?js$/.test(m.main) || m.main.includes('..')) p.push('main: a .cjs or .js file of the plugin');
  for (const x of m.permissions || []) if (!PERMISSIONS.includes(x)) p.push('unknown permission: ' + x + ' (' + PERMISSIONS.join(', ') + ')');
  const cmds = m.contributes?.commands;
  if (!Array.isArray(cmds) || !cmds.length) p.push('contributes.commands: at least one command');
  else for (const c of cmds) if (!/^[a-z][a-z0-9-]{0,39}$/.test(c?.id || '') || typeof c.title !== 'string') p.push('each command needs an id and a title');
  for (const a of m.contributes?.actions || []) {
    if (!SLOTS[a?.slot]) p.push('unknown slot: ' + a?.slot + ' (' + Object.keys(SLOTS).join(', ') + ')');
    if (!(cmds || []).some(c => c.id === a?.command)) p.push('action ' + (a?.id || '?') + ': command ' + a?.command + ' is not declared');
  }
  return p;
}

/** ">=3.0.0", "^3.1.0", "3.x": does `version` satisfy it? (enough for the engine field) */
function satisfies(version, range) {
  if (!range) return true;
  const v = String(version).split(/[.-]/).map(Number);
  const m = /^(>=|\^|~)?\s*(\d+)(?:\.(\d+|x))?(?:\.(\d+|x))?/.exec(String(range).trim());
  if (!m) return false;
  const want = [m[2], m[3], m[4]].map(x => (x === undefined || x === 'x' ? null : Number(x)));
  const cmp = (a, b) => { for (let i = 0; i < 3; i++) { if (b[i] === null) return 0; if (a[i] !== b[i]) return a[i] - b[i]; } return 0; };
  if (m[1] === '>=') return cmp(v, want) >= 0;
  if (m[1] === '^') return v[0] === want[0] && cmp(v, want) >= 0;
  if (m[1] === '~') return v[0] === want[0] && v[1] === (want[1] ?? v[1]) && cmp(v, want) >= 0;
  return cmp(v, want) === 0;
}

// integrity is computed again only when a file of the plugin changed (names, sizes, dates): a restart reads no content
const integrityCache = new Map();
async function stampOf(dir) {
  const parts = [];
  const walk = async rel => {
    const entries = (await fs.readdir(path.join(dir, rel), { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name));
    for (const e of entries) {
      if (e.name === '.git' || e.name === 'node_modules' || e.name === '.DS_Store') continue;
      const r = rel ? rel + '/' + e.name : e.name;
      if (e.isDirectory()) await walk(r);
      else if (e.isFile()) { const st = await fs.stat(path.join(dir, r)); parts.push(r + ':' + st.size + ':' + st.mtimeMs); }
    }
  };
  await walk('');
  return parts.join('|');
}

/** SHA-256 of the files of a plugin (names and contents, sorted, text files with LF line ends; .git and node_modules left out). */
async function integrity(dir) {
  const stamp = await stampOf(dir).catch(() => '');
  const known = integrityCache.get(dir);
  if (stamp && known?.stamp === stamp) return known.value;
  const value = await hashOf(dir);
  if (stamp) integrityCache.set(dir, { stamp, value });
  return value;
}
// a text file counts with LF line ends: a checkout that turns them into CRLF (git on Windows) keeps the same SHA-256
const TEXT = /\.(c?js|mjs|json|md|txt|ya?ml|css|html?|ts|svg|csv)$/i;
const lf = (name, buf) => (TEXT.test(name) && buf.includes(13) ? Buffer.from(buf.toString('utf8').replace(/\r\n/g, '\n'), 'utf8') : buf);
async function hashOf(dir) {
  const hash = crypto.createHash('sha256');
  const walk = async rel => {
    const entries = (await fs.readdir(path.join(dir, rel), { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name));
    for (const e of entries) {
      if (e.name === '.git' || e.name === 'node_modules' || e.name === '.DS_Store') continue;
      const r = rel ? rel + '/' + e.name : e.name;
      if (e.isDirectory()) await walk(r);
      else if (e.isFile()) { hash.update(r + '\0'); hash.update(lf(r, await fs.readFile(path.join(dir, r)))); hash.update('\0'); }
    }
  };
  await walk('');
  return 'sha256-' + hash.digest('base64');
}

async function readLock(starter) {
  const data = starter ? await readJson(path.join(starter, LOCK)) : null;
  return data && typeof data.plugins === 'object' ? data : { $doc: 'Plugins of Corral for this fleet: enabled, version, source and SHA-256 of their files. Written by Corral; commit it.', plugins: {} };
}
async function writeLock(starter, lock) {
  const sorted = { ...lock, plugins: Object.fromEntries(Object.entries(lock.plugins).sort(([a], [b]) => a.localeCompare(b))) };
  await fs.writeFile(path.join(starter, LOCK), JSON.stringify(sorted, null, 2) + '\n');
}

/**
 * Every plugin found: the library's, then the starter's (a starter plugin of the same id replaces the library's one).
 * [{ id, dir, origin: 'library'|'starter', manifest, problems, state, integrity, locked }]
 * state: enabled | disabled | approve (enabled in the lock but its files changed) | invalid | incompatible
 * updated: { from, to } when an enabled plugin of the library moved to files exactly as published, with no new
 * permission: it stays enabled (autoUpdate, CORRAL_PLUGINS_AUTO_UPDATE=false in corral.env turns it off)
 * library: the plugins folder of the library (default: defaultLibrary()); lockDir: where corral.plugins.json is
 * (default: the starter).
 */
async function discover({ starter, corralVersion, library, lockDir, autoUpdate = true }) {
  const found = new Map();
  const lib = library === undefined ? defaultLibrary() : library;
  for (const [origin, root] of [['library', lib], ['starter', starter ? path.join(starter, 'plugins') : null]]) {
    if (!root) continue;
    for (const e of await fs.readdir(root, { withFileTypes: true }).catch(() => [])) {
      if (!e.isDirectory()) continue;
      const dir = path.join(root, e.name);
      const manifest = await readJson(path.join(dir, 'corral-plugin.json'));
      if (!manifest && origin === 'starter' && !await exists(path.join(dir, 'corral-plugin.json'))) continue;
      found.set(e.name, { id: e.name, dir, origin, manifest, problems: validate(manifest, e.name) });
    }
  }
  const lock = await readLock(lockDir || starter);
  // the catalog of the library: the SHA-256 of each plugin as it was published (reviewed in its repository)
  const catalog = lib ? Object.fromEntries(((await readJson(path.join(lib, '..', CATALOG)))?.plugins || []).map(x => [x.id, x])) : {};
  const out = [];
  for (const p of found.values()) {
    const entry = lock.plugins[p.id];
    p.integrity = p.problems.length ? '' : await integrity(p.dir);
    p.locked = entry || null;
    if (p.problems.length) p.state = 'invalid';
    else if (!satisfies(corralVersion, p.manifest.engines?.corral)) p.state = 'incompatible';
    else if (!entry?.enabled) p.state = 'disabled';
    else if (entry.integrity !== p.integrity) {
      // a new version of an enabled plugin of the library, exactly as published, that asks for no new permission:
      // enabled again by itself (corral.plugins.json is updated); anything else waits for an approval
      const published = p.origin === 'library' && catalog[p.id]?.integrity === p.integrity;
      const same = Array.isArray(entry.permissions) && (p.manifest.permissions || []).every(x => entry.permissions.includes(x));
      if (autoUpdate && published && same) { p.state = 'enabled'; p.updated = { from: entry.version || '', to: p.manifest.version }; }
      else { p.state = 'approve'; p.why = !published ? 'not the published files' : 'new permissions: ' + (p.manifest.permissions || []).filter(x => !(entry.permissions || []).includes(x)).join(', '); }
    } else p.state = 'enabled';
    out.push(p);
  }
  return out.sort((a, b) => (a.origin === b.origin ? a.id.localeCompare(b.id) : a.origin === 'library' ? -1 : 1));
}

/** Enables (approves the current files) or disables a plugin in the lock. */
async function setEnabled(starter, plugin, enabled) {
  const lock = await readLock(starter);
  const prev = lock.plugins[plugin.id] || {};
  lock.plugins[plugin.id] = { ...prev, enabled, version: plugin.manifest.version, origin: plugin.origin, ...(prev.source ? { source: prev.source } : {}), integrity: plugin.integrity, permissions: plugin.manifest.permissions || [] };
  await writeLock(starter, lock);
}

/** Records where a plugin was installed from (a Git URL and its commit), to install the same again elsewhere. */
async function recordSource(starter, id, source) {
  const lock = await readLock(starter);
  lock.plugins[id] = { ...(lock.plugins[id] || { enabled: false }), source };
  await writeLock(starter, lock);
}

/** Removes a plugin of the starter: its folder goes to `backupDir` (never deleted), its entry leaves the lock. */
async function remove(starter, plugin, backupDir) {
  if (plugin.origin !== 'starter') throw Error('A plugin of the library cannot be removed: disable it.');
  await fs.mkdir(backupDir, { recursive: true });
  const to = path.join(backupDir, plugin.id + '-' + new Date().toISOString().replace(/[:.]/g, '-'));
  await fs.cp(plugin.dir, to, { recursive: true });
  await fs.rm(plugin.dir, { recursive: true, force: true });
  const lock = await readLock(starter);
  delete lock.plugins[plugin.id];
  await writeLock(starter, lock);
  return to;
}

/** A new plugin in the starter: manifest, entry with one command, README. */
async function scaffold(starter, { id, name, description = '' }) {
  if (!ID.test(id)) throw Error('Plugin id: lowercase letters, digits and dashes.');
  const dir = path.join(starter, 'plugins', id);
  if (await exists(dir)) throw Error('A plugin named ' + id + ' exists already.');
  await fs.mkdir(dir, { recursive: true });
  const manifest = { id, name: name || id, version: '0.1.0', description, main: 'index.cjs', engines: { corral: '>=3.0.0' }, permissions: [], contributes: { commands: [{ id: 'hello', title: 'Say hello', description: 'Shows the repositories of the fleet.', args: [{ id: 'who', label: 'To whom', type: 'text', placeholder: 'the team' }] }] } };
  await fs.writeFile(path.join(dir, 'corral-plugin.json'), JSON.stringify(manifest, null, 2) + '\n');
  await fs.writeFile(path.join(dir, 'index.cjs'), `'use strict';
/**
 * ${name || id}: a Corral plugin. Each command receives its arguments and \`corral\`, the API of Corral:
 *   corral.out(text, tone)             a line in the output (tone: ok, info, warn, bad, dim)
 *   corral.show(view)                  the view as it is known so far, while the command goes on; what it returns replaces it
 *   corral.fleet()                     the repositories of repos.txt: [{ name, dir, cloned, enabled }]
 *   corral.env(key)                    a setting of corral.env (never a secret)
 *   corral.os                          { platform, arch, release }; corral.version: the version of Corral
 *   corral.pick(items, options)        a choice in VS Code; corral.input(prompt), corral.confirm(message)
 *   corral.exec(program, args, opts)   runs a program (permission "process"); corral.terminal(name, lines) shows commands in a terminal
 *   corral.fetchJson(url)              (permission "network")
 *   corral.readFile(path), corral.list(dir), corral.writeFile(path, text)   in the starter or a repository (permission "files")
 *   corral.code.usage(keys, { repos })  where the code reads these keys, in these repositories (a list, or { name: [its keys] }; the whole fleet without it): { usage: { KEY: [{ repo, file, line, how }] }, computed, failed } (permission "files")
 *   corral.run(line)                   a corral command (permission "corral")
 *   corral.storage.get(key), corral.storage.set(key, value)   the plugin's own small state
 *   corral.secrets.get(key), corral.secrets.set(key, value)   its secrets, kept by VS Code (permission "secrets")
 *   corral.vault.resolve(repo, env, purpose)   the values of the vault, after the user agrees (permission "vault")
 *   corral.vault.environments()         the environments of the vault, in order: [{ id, forge }] (permission "vault")
 *   corral.vault.inventory(), corral.vault.declare(entries)   names only, and keys to fill without a value (permission "vault")
 *   corral.vault.fill(entries)          values typed in a form, written only where the vault has none (permission "vault")
 *   corral.vault.undefine(entries, { on })   { scope, key, env } left undefined on purpose: nobody asks for a value there any more (permission "vault")
 *   corral.connector(id, action, args)          a connector of the fleet (permission "connectors")
 * Return { rows: [{ name, detail, state }] } to show a table, or nothing.
 */
module.exports = {
  async hello({ who }, corral) {
    const repos = await corral.fleet();
    corral.out('Hello ' + (who || 'the team') + ': ' + repos.length + ' repositories in the fleet.', 'ok');
    return { rows: repos.map(r => ({ name: r.name, detail: r.cloned ? 'cloned' : 'not cloned', state: r.cloned ? 'ok' : 'warn' })) };
  },
};
`);
  await fs.writeFile(path.join(dir, 'README.md'), '# ' + (name || id) + '\n\n' + (description || 'A Corral plugin.') + '\n\nCommands are declared in `corral-plugin.json` and written in `index.cjs`. After a change, approve the plugin again in the Plugins screen: Corral runs only the files it approved.\n');
  return dir;
}

/** Copies a plugin folder into the starter (plugins/<id>), after checking its manifest. */
async function installFolder(starter, from) {
  const manifest = await readJson(path.join(from, 'corral-plugin.json'));
  const problems = validate(manifest);
  if (problems.length) throw Error('Not a valid plugin: ' + problems.join(' · '));
  const dir = path.join(starter, 'plugins', manifest.id);
  if (await exists(dir)) throw Error('A plugin named ' + manifest.id + ' exists already: remove it first.');
  await fs.cp(from, dir, { recursive: true, filter: src => !/[\\/](?:\.git|node_modules)(?:[\\/]|$)/.test(src) });
  return { id: manifest.id, dir };
}

/**
 * Runs one command of an enabled plugin in its own process. `host` answers the calls of the plugin:
 * { [method]: async (params) => value } (out, fleet, env, pick, input, confirm, exec, terminal, fetchJson, readFile,
 * writeFile, run, storageGet, storageSet). Permissions are checked here, before the host is called.
 */
function runCommand(plugin, command, args, host, { timeout = 10 * 60000, token, language = 'en' } = {}) {
  if (plugin.state !== 'enabled') return Promise.reject(Error('The plugin ' + plugin.id + ' is not enabled (or its files changed: approve it again).'));
  const decl = plugin.manifest.contributes.commands.find(c => c.id === command);
  if (!decl) return Promise.reject(Error('Unknown command of ' + plugin.id + ': ' + command));
  const granted = new Set(plugin.manifest.permissions || []);
  const NEEDS = { exec: 'process', terminal: 'process', fetchJson: 'network', fetchRaw: 'network', readFile: 'files', list: 'files', codeUsage: 'files', ciContract: 'files', ciRender: 'files', ciWrite: 'files', ciUpgrade: 'files', writeFile: 'files', run: 'corral', ecosystem: 'files', releaseInfo: 'files', connector: 'connectors', vaultResolve: 'vault', vaultPlan: 'vault', vaultKeys: 'vault', vaultEnvironments: 'vault', vaultInventory: 'vault', vaultDeclare: 'vault', vaultFill: 'vault', vaultUndefine: 'vault', vaultTargets: 'vault', vaultPlace: 'vault', vaultKeep: 'vault', vaultExpect: 'vault', vaultDescribe: 'vault', vaultCompare: 'vault', vaultUpdate: 'vault', secretGet: 'secrets', secretSet: 'secrets', forgeInfo: 'forge', forgeKeys: 'forge', forgePublish: 'forge', forgeRemove: 'forge', forgeCheck: 'forge', forgeApply: 'forge', forgeCall: 'forge', accountList: 'accounts', accountAdd: 'accounts', accountSelect: 'accounts', accountRotate: 'accounts', accountRemove: 'accounts', accountCheck: 'accounts', accountGit: 'accounts', organizationOverview: 'organization', organizationTeam: 'organization', organizationChange: 'organization', terminalList: 'terminals', terminalText: 'terminals', terminalScreen: 'terminals', terminalType: 'terminals', terminalKey: 'terminals', terminalCreate: 'terminals', terminalShow: 'terminals', terminalClose: 'terminals', terminalPhones: 'terminals', terminalForget: 'terminals', readPage: 'files' };
  return new Promise((resolve, reject) => {
    const env = { ...process.env, ELECTRON_RUN_AS_NODE: '1', CORRAL_PLUGIN: plugin.id };
    delete env.NODE_TEST_CONTEXT; // a plugin is never a test file, even when Corral runs under node --test
    const child = fork(path.join(__dirname, 'plugin-runner.cjs'), [], { env, execArgv: [], stdio: ['ignore', 'pipe', 'pipe', 'ipc'], cwd: plugin.dir });
    let done = false, stderr = '';
    const finish = (err, value) => { if (done) return; done = true; clearTimeout(timer); cancelSub?.dispose?.(); try { child.kill(); } catch { /* gone */ } err ? reject(err) : resolve(value); };
    const timer = setTimeout(() => finish(Error('The plugin took longer than ' + Math.round(timeout / 60000) + ' min: stopped.')), timeout);
    const cancelSub = token?.onCancellationRequested?.(() => finish(Object.assign(Error('Cancelled.'), { code: 'CANCELLED' })));
    child.stderr.on('data', d => { stderr = (stderr + d).slice(-4000); });
    child.stdout.on('data', d => { for (const line of String(d).split(/\r?\n/).filter(Boolean)) host.out?.({ text: line, tone: 'dim' }); });
    child.on('exit', code => finish(Error('The plugin process ended (' + code + ')' + (stderr ? ': ' + stderr.trim().split('\n').slice(-3).join(' · ') : ''))));
    child.on('message', async msg => {
      if (msg?.type === 'result') return finish(null, msg.value);
      if (msg?.type === 'error') return finish(Error(msg.message));
      if (msg?.type !== 'call') return;
      const reply = (error, value) => { try { child.send({ type: 'reply', id: msg.id, error, value }); } catch { /* gone */ } };
      try {
        const need = NEEDS[msg.method];
        if (need && !granted.has(need)) throw Error('Permission "' + need + '" is not declared by the plugin ' + plugin.id + '.');
        const fn = host[msg.method];
        if (typeof fn !== 'function') throw Error('Unknown API: ' + msg.method);
        reply(null, await fn(msg.params || {}));
      } catch (e) { reply(e.message || String(e)); }
    });
    child.send({ type: 'run', main: path.join(plugin.dir, plugin.manifest.main), command, args: args || {}, plugin: { id: plugin.id, version: plugin.manifest.version, dir: plugin.dir }, language });
  });
}


// ---- the public repository of the plugins (corral.plugins) ------------------------------------------------------------
const CATALOG = 'catalog.json';
const SKIP = new Set(['.git', 'node_modules', '.DS_Store']);
async function filesOf(dir, rel = '') {
  const out = [];
  for (const e of (await fs.readdir(path.join(dir, rel), { withFileTypes: true }).catch(() => [])).sort((a, b) => a.name.localeCompare(b.name))) {
    if (SKIP.has(e.name)) continue;
    const r = rel ? rel + '/' + e.name : e.name;
    if (e.isDirectory()) out.push(...await filesOf(dir, r));
    else if (e.isFile()) out.push(r);
  }
  return out;
}
/**
 * What writing the plugins into the clone of the public repository changes. Each plugin goes to plugins/<id>/ (the
 * folders of plugins that are no longer listed stay, unless `prune`), catalog.json lists them with their version,
 * their SHA-256 and the history of their versions. `stale`: plugins whose files changed while their version did not.
 */
async function publishPlan(list, target, { prune = false } = {}) {
  const previous = await readJson(path.join(target, CATALOG));
  const before = Object.fromEntries((previous?.plugins || []).map(x => [x.id, x]));
  const add = [], update = [], remove = [], stale = [];
  for (const p of list) {
    const was = before[p.id];
    if (was && was.version === p.manifest.version && was.integrity !== p.integrity) stale.push(p.id);
    const files = await filesOf(p.dir);
    const into = path.join(target, 'plugins', p.id);
    const there = new Set(await filesOf(into));
    for (const f of files) {
      const dest = 'plugins/' + p.id + '/' + f;
      if (!there.has(f)) add.push(dest);
      else if (!(await fs.readFile(path.join(p.dir, f))).equals(await fs.readFile(path.join(into, f)))) update.push(dest);
      there.delete(f);
    }
    for (const f of there) remove.push('plugins/' + p.id + '/' + f);
  }
  if (prune) for (const id of Object.keys(before)) if (!list.some(p => p.id === id)) for (const f of await filesOf(path.join(target, 'plugins', id))) remove.push('plugins/' + id + '/' + f);
  return { add, update, remove, stale, previous };
}
function catalogOf(list, previous, { corralVersion, now = new Date().toISOString() } = {}) {
  const before = Object.fromEntries((previous?.plugins || []).map(x => [x.id, x]));
  const plugins = list.map(p => {
    const was = before[p.id];
    const versions = [...(was?.versions || [])];
    if (!versions.length || versions[versions.length - 1].version !== p.manifest.version || versions[versions.length - 1].integrity !== p.integrity) {
      if (versions.length && versions[versions.length - 1].version === p.manifest.version) versions.pop();
      versions.push({ version: p.manifest.version, integrity: p.integrity, date: now.slice(0, 10) });
    }
    const m = p.manifest;
    return { id: p.id, name: m.name, version: m.version, description: m.description || '', author: m.author || '', engines: m.engines || {}, permissions: m.permissions || [], slots: [...new Set((m.contributes?.actions || []).map(a => a.slot))], path: 'plugins/' + p.id, integrity: p.integrity, builtin: p.origin === 'library', versions: versions.slice(-30) };
  });
  const keep = (previous?.plugins || []).filter(x => !list.some(p => p.id === x.id));
  return { $doc: 'Plugins of Corral: written by `corral plugin publish`. Each folder plugins/<id> is installed with `corral plugin install <this repository>/plugins/<id>`; integrity is the SHA-256 of its files, checked by Corral before it runs.', corral: corralVersion || '', updated: now, plugins: [...plugins, ...keep].sort((a, b) => a.id.localeCompare(b.id)) };
}
function readmeOf(catalog) {
  const rows = catalog.plugins.map(p => '| `' + p.id + '` | ' + p.name + ' | ' + p.version + ' | ' + (p.permissions.join(', ') || 'none') + ' | ' + String(p.description).replace(/\|/g, '/').replace(/\n/g, ' ') + ' |');
  return ['<!-- written by corral plugin publish: the text outside the two markers is yours -->', '<!-- corral:plugins -->', '| Plugin | Name | Version | Permissions | What it does |', '|---|---|---|---|---|', ...rows, '<!-- /corral:plugins -->'].join('\n');
}
async function publishInto(list, target, plan, { corralVersion } = {}) {
  for (const f of [...plan.add, ...plan.update]) {
    const [, id, ...rest] = f.split('/');
    const p = list.find(x => x.id === id);
    await fs.mkdir(path.dirname(path.join(target, f)), { recursive: true });
    await fs.copyFile(path.join(p.dir, rest.join('/')), path.join(target, f));
  }
  for (const f of plan.remove) await fs.rm(path.join(target, f), { force: true });
  const catalog = catalogOf(list, plan.previous, { corralVersion });
  await fs.writeFile(path.join(target, CATALOG), JSON.stringify(catalog, null, 2) + '\n');
  const file = path.join(target, 'README.md');
  const current = await fs.readFile(file, 'utf8').catch(() => null);
  const block = readmeOf(catalog);
  const head = '# Corral plugins\n\nPlugins for Corral, the fleet manager for VS Code. Install one from the Plugins screen of Corral, or with `corral plugin install <url of this repository>/plugins/<id>`; Corral asks to approve its permissions and checks its SHA-256 before it runs.\n\n';
  const inner = block.split('\n').slice(1).join('\n');
  const MARKED = /<!-- corral:plugins -->[\s\S]*<!-- \/corral:plugins -->/;
  const next = current === null ? head + block + '\n' : MARKED.test(current) ? current.replace(MARKED, () => inner) : current.trimEnd() + '\n\n' + block + '\n';
  if (next !== current) await fs.writeFile(file, next);
  return catalog;
}

module.exports = { defaultLibrary, publishPlan, publishInto, catalogOf, CATALOG, discover, validate, satisfies, integrity, readLock, writeLock, setEnabled, recordSource, scaffold, installFolder, remove, runCommand, BUILTIN, LOCK, PERMISSIONS, SLOTS };
