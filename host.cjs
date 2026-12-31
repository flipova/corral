'use strict';
/**
 * The host of the fleet features: repos.txt, corral.env, corral.vault, conformity, scripts, the guided setup and the
 * `corral …` command line. The panel, the sidebar and the « Corral » terminal all go through it, so a change made in
 * one place shows everywhere at once (one state, pushed to every view).
 *
 * Safety rules:
 *  - a write is announced, previewed when it changes a file of a repository, and confirmed;
 *  - the vault passphrase stays in memory for the session (locked again after `corral.vault.lockMinutes`), unless the
 *    person chooses ~/.corral/key, the CLI's own place; values are shown only on an explicit « Reveal »;
 *  - git runs without prompts (GIT_TERMINAL_PROMPT=0); a clone has a long timeout and can be cancelled.
 */
const vscode = require('./core/ui.cjs'); // vscode, whose windows go to the phone when the work comes from it
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { spawn } = require('node:child_process');
const starter = require('./core/starter.cjs');
const newstarter = require('./core/newstarter.cjs');
const envfile = require('./core/envfile.cjs');
const envscan = require('./core/envscan.cjs');
const vaultfile = require('./core/vaultfile.cjs');
const conformity = require('./core/conformity.cjs');
const ecosystem = require('./core/ecosystem.cjs');
const cli = require('./core/cli.cjs');
const { createFleetForge } = require('./core/fleetforge.cjs');
const { createWorkAccounts, gitAuthEnv } = require('./core/work-accounts.cjs');
const organization = require('./core/organization.cjs');
const monitor = require('./core/monitor.cjs');
const { createQueue, withFileLock, retryGitLock, staleGitLock } = require('./core/queue.cjs');
const envseed = require('./core/envseed.cjs');
const schemas = require('./core/schemas.cjs');
const plugins = require('./core/plugins.cjs');
const assistant = require('./core/assistant.cjs');
const skills = require('./core/skills.cjs');
const connectors = require('./core/connectors.cjs');
const { whereToGet } = require('./core/sources.cjs');
const { execFile } = require('node:child_process');
const CORRAL_VERSION = require('./package.json').version;
const { appearance } = require('./core/appearance.cjs');
const { createRepoTools } = require('./core/repotools.cjs');
const removal = require('./core/removal.cjs');
const { adoptFolder, assertPlainFolder } = require('./core/adopt.cjs');
const documents = require('./core/documents.cjs');
const config = require('./core/config.cjs');
const migration = require('./core/migration.cjs');
const outputs = require('./core/consolidate.cjs');
const { commandEnvironment } = require('./core/git.cjs');
const textdiff = require('./core/textdiff.cjs');
const deps = require('./core/deps.cjs');
const bots = require('./core/bots.cjs');
const dependabot = require('./core/dependabot.cjs');
const environments = require('./core/environments.cjs');
const vaultplan = require('./core/vaultplan.cjs');
const vaulttemplate = require('./core/vaulttemplate.cjs');

const fr = () => require('./core/lang.cjs').isFr();
const t = (en, frText) => (fr() ? frText : en);

/** Runs a program, collects its output; `token` cancels it. Never a shell. */
/** Runs a program; git is retried while another git holds .git/index.lock (VS Code refreshes often). */
function runProcess(bin, args, options = {}) {
  const once = () => runOnce(bin, args, options);
  return /(^|[\\/])git(\.exe)?$/i.test(String(bin)) && !options.token?.isCancellationRequested ? retryGitLock(once) : once();
}

function runOnce(bin, args, { cwd, env, input, timeout = 120000, token, onLine } = {}) {
  return new Promise((resolve, reject) => {
    let child;
    try {
      child = spawn(bin, args, { cwd, env: env || commandEnvironment(), windowsHide: true });
    } catch (e) { reject(e); return; }
    let out = '', err = '', done = false;
    const finish = (fn, v) => { if (done) return; done = true; clearTimeout(timer); sub?.dispose(); fn(v); };
    const timer = setTimeout(() => { child.kill(); finish(reject, Error(t('Timed out.', 'Délai dépassé.'))); }, timeout);
    const sub = token?.onCancellationRequested(() => { child.kill(); finish(reject, Object.assign(Error(t('Cancelled.', 'Annulé.')), { code: 'CANCELLED' })); });
    const lines = (chunk, tone) => { if (onLine) for (const l of String(chunk).split(/\r?\n|\r/)) if (l.trim()) onLine(l, tone); };
    child.stdout.on('data', d => { out += d; lines(d); });
    child.stderr.on('data', d => { err += d; lines(d, 'dim'); });
    child.on('error', e => finish(reject, e.code === 'ENOENT' ? Object.assign(Error(t('Program not found: ', 'Programme introuvable : ') + bin), { code: 'ENOENT' }) : e));
    child.on('close', code => (code === 0 ? finish(resolve, out.trimEnd()) : finish(reject, Object.assign(Error((err || out).trim() || 'exit ' + code), { exitCode: code }))));
    if (input !== undefined) { child.stdin.on('error', () => {}); child.stdin.end(input); } else child.stdin.end();
  });
}

/** At most `n` tasks at a time. */
async function pool(items, n, task) {
  const results = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => {
    while (next < items.length) { const i = next++; results[i] = await task(items[i], i); }
  }));
  return results;
}

function createHost(context, { engine, ghPath, gitPath, onSelectRepo, openPanel, openPluginView, record, authorize, prepareDelivery }) {
  const views = new Set();
  const cfg = () => vscode.workspace.getConfiguration('corral');
  let where = null;
  let envText = '';
  let derived = {}; // what the git remote of the starter folder says (core/envseed.cjs)
  /** The settings in effect, the only way to read them: process, corral.env, git remote, default. */
  const settings = () => envfile.resolve(envText, { processEnv: process.env, derived });
  // the environments of the vault: a setting, read again each time (core/environments.cjs)
  let envSetting = { text: null, value: '' };
  environments.use(() => { if (envSetting.text !== envText) envSetting = { text: envText, value: settings().CORRAL_ENVIRONMENTS || '' }; return envSetting.value; });
  let fleet = [];
  const workAccounts = createWorkAccounts({ state: context.workspaceState, secrets: context.secrets, workspace: () => where?.workspace || 'unbound', identify: async (fw, token) => (await forge.client(fw, { token, source: 'Candidate account' })).call('/user') });
  const forge = createFleetForge({
    workAccount: fw => workAccounts.credential(fw),
    env: settings,
    forgeTypes: () => vscode.workspace.getConfiguration('corral').get('forgeTypes') || {},
    secrets: context.secrets,
    starterOrigin: async () => (where ? (await runProcess(gitPath(), ['remote', 'get-url', 'origin'], { cwd: where.starter, timeout: 15000 })).trim() : ''),
    gh: args => runProcess(ghPath(), args, { timeout: 15000 }),
  });
  const organizationCache = new Map();
  let strays = [];
  let conformityCache = new Map();
  let session = null; // { passphrase, payload, timer }
  const changed = new vscode.EventEmitter();

  // ---- state --------------------------------------------------------------------------------------------------------

  const mode = () => cfg().get('mode') || '';
  /**
   * Simple mode: no file of Corral in the repositories nor next to them. The repositories are the git folders open in
   * VS Code (or the git folders inside an open folder); repos.txt and corral.env are kept in the storage of VS Code,
   * the organization comes from the origin of the first repository.
   */
  async function locateSimple(folders) {
    derived = {};
    const home = path.join(context.globalStorageUri.fsPath, 'simple');
    await fs.mkdir(home, { recursive: true });
    const found = [];
    for (const f of folders) {
      if (await starter.exists(path.join(f, '.git'))) { found.push(f); continue; }
      for (const e of await fs.readdir(f, { withFileTypes: true }).catch(() => [])) if (e.isDirectory() && !e.name.startsWith('.') && await starter.exists(path.join(f, e.name, '.git'))) found.push(path.join(f, e.name));
    }
    if (!found.length) { where = null; envText = ''; return null; }
    // the parent of most repositories is the workspace: repositories elsewhere are left out (said in the fleet screen)
    const parents = {}; for (const d of found) parents[path.dirname(d)] = (parents[path.dirname(d)] || 0) + 1;
    const root = Object.entries(parents).sort((a, b) => b[1] - a[1])[0][0];
    const envFile = path.join(home, starter.FILES.env);
    envText = (await starter.readText(envFile)) || '';
    let env = envfile.parse(envText);
    if (!env.CORRAL_ORG) {
      const origin = (await runProcess(gitPath(), ['remote', 'get-url', 'origin'], { cwd: found[0], timeout: 15000 }).catch(() => '')).trim();
      const r = origin ? forge.parseRemote(origin) : null;
      if (r?.org) {
        envText = (envText ? envText.replace(/\n?$/, '\n') : '# Settings of the simple mode of Corral (kept by VS Code, outside the repositories)\n') + 'CORRAL_ORG=' + r.org + '\n' + (r.host && r.host !== 'github.com' ? 'CORRAL_HOST=' + r.host + '\n' : '');
        await fs.writeFile(envFile, envText);
        env = envfile.parse(envText);
      }
    }
    const listFile = path.join(home, starter.FILES.repos);
    const before = starter.repos((await starter.readText(listFile)) || '');
    const names = found.filter(d => path.dirname(d) === root).map(d => path.basename(d));
    const rows = [...before.filter(r => names.includes(r.name)), ...names.filter(n => !before.some(r => r.name === n)).map(n => ({ name: n, enabled: true }))];
    const text = '# Repositories open in VS Code (simple mode of Corral)\n' + rows.map(r => (r.enabled ? '' : '# ') + r.name).join('\n') + '\n';
    if (text !== await starter.readText(listFile)) await fs.writeFile(listFile, text);
    where = { ...starter.layout(home, { ...env, CORRAL_WORKSPACE: root }), simple: true, outside: found.filter(d => path.dirname(d) !== root) };
    where.workspaceFile = path.join(home, 'simple.code-workspace');
    return where;
  }
  let starterOnForge = ''; // the remote of the starter folder, once something was sent there or came from there
  let originCache = { dir: '', at: 0, value: '' };
  /** The remote of a folder, '' when it has none. A git that failed for another reason has said nothing: asked again, then thrown. */
  async function readOrigin(dir) {
    for (let attempt = 0; ; attempt++) {
      try { return (await runProcess(gitPath(), ['remote', 'get-url', 'origin'], { cwd: dir, timeout: 15000 })).trim(); } catch (e) {
        if (/no such remote|not a git repository/i.test(e.message) || e.exitCode === 2) return '';
        if (attempt === 2) throw e;
        await new Promise(r => setTimeout(r, 150 * (attempt + 1)));
      }
    }
  }
  async function originOf(dir) {
    if (originCache.dir === dir && Date.now() - originCache.at <= 30000) return originCache.value;
    try { originCache = { dir, at: Date.now(), value: await readOrigin(dir) }; } catch {
      // a failure is not "no remote": what was known stays, and the next call asks again
      return originCache.dir === dir ? originCache.value : '';
    }
    return originCache.value;
  }
  async function locate() {
    const folders = (vscode.workspace.workspaceFolders || []).filter(f => f.uri.scheme === 'file').map(f => f.uri.fsPath);
    if (mode() === 'simple') return locateSimple(folders);
    const hint = forcedStarter || cfg().get('starter') || '';
    const found = await starter.findStarter(folders, hint ? path.resolve(folders[0] || os.homedir(), hint) : '');
    if (!found) { where = null; envText = ''; return null; }
    envText = (await starter.readText(path.join(found, starter.FILES.env))) || '';
    const origin = await originOf(found);
    if (!starterOnForge || starterOnForge !== origin) starterOnForge = origin && (await runProcess(gitPath(), ['for-each-ref', '--count=1', 'refs/remotes/origin'], { cwd: found, timeout: 15000 }).catch(() => '')).trim() ? origin : '';
    derived = envseed.derive(origin);
    where = starter.layout(found, settings());
    // a starter folder found while no mode was ever chosen: that is the full mode, kept so the choice is not asked again
    if (!mode()) await cfg().update('mode', 'full', vscode.ConfigurationTarget.Global).then(undefined, () => undefined);
    return where;
  }

  async function gitStatus(dir) {
    try {
      const s = await engine().status(dir);
      return { branch: s.branch, changes: s.files.length, ahead: s.ahead, behind: s.behind, upstream: s.upstream, conflict: s.conflict, ...(await waitingBranches(dir)) };
    } catch (e) { return { error: e.message }; }
  }

  /**
   * The branches of a clone not merged into its default branch (local, and on origin as last fetched): what waits
   * beside main. { main, waiting: [{ name, local, remote, date, bot }] }, newest first, at most 30.
   */
  const waitingCache = new Map();
  async function waitingBranches(dir) {
    // the refs of a clone change only with a fetch, a commit or a branch: the answer is kept until one of those moves
    const stamp = (await Promise.all(['HEAD', 'logs/HEAD', 'FETCH_HEAD', 'packed-refs', 'refs/heads', 'refs/remotes/origin'].map(f => fs.stat(path.join(dir, '.git', f)).then(x => x.mtimeMs, () => 0)))).join(':');
    const kept = waitingCache.get(dir);
    if (kept?.stamp === stamp) return kept.value;
    const value = await waitingBranchesNow(dir);
    waitingCache.set(dir, { stamp, value });
    return value;
  }
  async function waitingBranchesNow(dir) {
    try {
      const main = await repotools.defaultBranch(dir);
      const base = (await runProcess(gitPath(), ['rev-parse', '--verify', '--quiet', 'origin/' + main], { cwd: dir, timeout: 15000 }).catch(() => '')).trim() ? 'origin/' + main : main;
      const text = await runProcess(gitPath(), ['for-each-ref', '--sort=-committerdate', '--no-merged=' + base, '--format=%(refname)\t%(committerdate:iso-strict)', 'refs/heads', 'refs/remotes/origin'], { cwd: dir, timeout: 15000 });
      const by = new Map();
      for (const line of text.split(/\r?\n/).filter(Boolean)) {
        const [ref, date] = line.split('\t');
        if (ref.endsWith('/HEAD')) continue;
        const local = ref.startsWith('refs/heads/');
        const name = local ? ref.slice(11) : ref.slice('refs/remotes/origin/'.length);
        if (name === main) continue;
        const b = by.get(name) || { name, local: false, remote: false, date, bot: /^(dependabot|renovate)\//.test(name) };
        if (local) b.local = true; else b.remote = true;
        if (date > b.date) b.date = date;
        by.set(name, b);
      }
      return { main, waiting: [...by.values()].slice(0, 30) };
    } catch { return { main: '', waiting: [] }; }
  }

  // ---- periodic fetch: every corral.fetchMinutes (0: never), each enabled clone, quietly; the screens follow
  let fetchTimer, fetching = false;
  function scheduleFetch() {
    clearInterval(fetchTimer);
    const minutes = Number(cfg().get('fetchMinutes') ?? 15);
    if (!(minutes > 0)) return;
    fetchTimer = setInterval(() => { void fetchQuietly(); }, Math.max(1, minutes) * 60000);
    fetchTimer.unref?.();
  }
  async function fetchQuietly() {
    if (fetching || !where || where.simple) return;
    fetching = true;
    try {
      await scanFleet();
      // never a prompt in the background: a repository that needs a sign-in is left for the next manual fetch
      const env = { ...commandEnvironment(), GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never' };
      await pool(fleet.filter(r => r.enabled && r.cloned), 3, r => runProcess(gitPath(), ['fetch', '--prune', '--force', '--quiet'], { cwd: r.dir, env, timeout: 120000 }).catch(() => ''));
      lastFetch = Date.now();
      await push();
    } finally { fetching = false; }
  }
  let lastFetch = 0;
  context.subscriptions.push(vscode.workspace.onDidChangeConfiguration(e => { if (e.affectsConfiguration('corral.fetchMinutes')) scheduleFetch(); }), { dispose: () => clearInterval(fetchTimer) });
  scheduleFetch();

  /** git grep of core/envscan.cjs: exit code 1 is "nothing found". */
  const grep = (dir, args, input) => runProcess(gitPath(), args, { cwd: dir, timeout: 60000, ...(input === undefined ? {} : { input }) }).catch(e => { if (e.exitCode === 1) return ''; throw e; });
  /**
   * Where the code uses these keys, one search per clone; a clone that cannot be searched is named. `repos`: these
   * repositories only (a list), or each with its own keys ({ name: [keys] }); without it, the whole fleet.
   */
  async function codeUsage(keys, repos) {
    const own = repos && !Array.isArray(repos) ? repos : null, names = own ? Object.keys(own) : repos;
    const usage = Object.fromEntries(keys.map(k => [k, []])), computed = {}, failed = [], searched = [];
    await pool((await pluginFleet()).filter(r => r.cloned && (!names || names.includes(r.name))), 4, async r => {
      try {
        const [found, unknown] = await Promise.all([envscan.usage(grep, r.dir, own ? own[r.name].filter(k => keys.includes(k)) : keys), envscan.computed(grep, r.dir)]);
        if (unknown.length) computed[r.name] = unknown.slice(0, 5);
        for (const [k, rows] of Object.entries(found)) for (const x of rows) usage[k].push({ repo: r.name, ...x });
        searched.push(r.name);
      } catch (e) { failed.push({ repo: r.name, why: e.message }); }
    });
    return { usage, computed, searched, failed };
  }

  // Plugin lookups need clone locations, without refreshing Git status or the sidebar.
  async function pluginFleet() {
    if (!where) return [];
    const { workspace, repos } = where;
    const rows = starter.repos((await starter.readText(repos)) || '');
    return pool(rows, 6, async ({ name, enabled }) => {
      const dir = path.join(workspace, name);
      return { name, enabled, dir, cloned: await starter.exists(path.join(dir, '.git')) };
    });
  }

  async function scanFleet() {
    if (!where) { fleet = []; strays = []; return; }
    const text = (await starter.readText(where.repos)) || '';
    const rows = starter.repos(text);
    fleet = await pool(rows, 6, async r => {
      const dir = path.join(where.workspace, r.name);
      const cloned = await starter.exists(path.join(dir, '.git'));
      const folder = cloned || await starter.exists(dir);
      return { name: r.name, enabled: r.enabled, dir, cloned, folder, ...(cloned ? await gitStatus(dir) : {}) };
    });
    strays = await starter.compareWorkspace(where, rows);
  }

  async function vaultState() {
    if (!where) return { exists: false };
    const exists = await starter.exists(where.vault);
    const known = await vaultfile.knownPassphrase();
    return { exists, unlocked: !!session, source: session?.source || known?.source || '', inventory: session ? vaultfile.inventory(session.payload) : null };
  }

  let forgeCache = { at: 0, value: { state: 'unknown' } };
  /** gh runs as the terminal's own program: no shell quoting to get wrong (PowerShell refuses a quoted path followed by arguments). */
  function ghSignIn(host) {
    const term = vscode.window.createTerminal({ name: 'GitHub CLI', shellPath: ghPath(), shellArgs: ['auth', 'login', '--hostname', host, '--web'] });
    term.show();
    const done = vscode.window.onDidCloseTerminal(closed => { if (closed === term) { done.dispose(); forgeCache.at = 0; push(false).catch(() => {}); } });
    context.subscriptions.push(done);
  }
  async function snapshot(full = true) {
    await locate();
    if (full) await scanFleet();
    if (Date.now() - forgeCache.at > 60000) forgeCache = { at: Date.now(), value: await forge.status() };
    const env = where ? envfile.readiness(envText, process.env, derived) : null;
    return {
      type: 'fleet',
      language: fr() ? 'fr' : 'en',
      languageSetting: cfg().get('language') || 'auto',
      where: where && { starter: where.starter, workspace: where.workspace, repos: where.repos, env: where.env, vault: where.vault, simple: !!where.simple, outside: where.outside || [] },
      mode: mode(),
      hasEnv: !!where && await starter.exists(where.env),
      env,
      forge: forgeCache.value,
      vault: await vaultState(),
      environments: environments.list(),
      environmentProblems: environments.parse(settings().CORRAL_ENVIRONMENTS).problems,
      repos: fleet,
      strays,
      conformity: Object.fromEntries([...conformityCache].map(([k, v]) => [k, conformity.score(v)])),
      guide: guide(),
      folders: (vscode.workspace.workspaceFolders || []).length,
      appearance: await appearanceState(),
      fetchEvery: Number(cfg().get('fetchMinutes') ?? 15), lastFetch,
    };
  }

  /** The guided setup: each step, done or not, and the action that does it. */
  function guide() {
    const cloned = fleet.filter(r => r.enabled && r.cloned).length;
    const enabled = fleet.filter(r => r.enabled).length;
    const checked = [...conformityCache.values()];
    const conform = checked.length && checked.every(rows => conformity.score(rows).ok === conformity.score(rows).total);
    return [
      { id: 'starter', done: !!where, action: 'starter:new' },
      { id: 'forge', done: forgeCache.value.state === 'connected', action: 'forge:login', detail: forgeCache.value.label ? forgeCache.value.label + ' · ' + forgeCache.value.host + (forgeCache.value.login ? ' · ' + forgeCache.value.login : '') : '' },
      { id: 'env', done: !!where && !!settings().CORRAL_ORG, action: 'env:init' },
      { id: 'remote', done: !!where && !!starterOnForge, action: 'starter:publish' },
      { id: 'repos', done: enabled > 0, action: 'fleet:pick', detail: enabled ? String(enabled) : '' },
      { id: 'vault', done: !!where && session !== null, action: 'vault:open' },
      { id: 'clone', done: enabled > 0 && cloned === enabled, action: 'fleet:cloneAll', detail: cloned + '/' + enabled },
      { id: 'conformity', done: !!conform, action: 'conform:all' },
      { id: 'ci', done: false, action: 'open:ci' },
      { id: 'release', done: false, action: 'open:releases' },
    ];
  }

  // ---- the workspace file follows the fleet and the folders opened in VS Code --------------------------------------------
  const keyOf = p => path.resolve(p).replace(/[\\/]+$/, '').toLowerCase();
  let lastWanted = null;
  /**
   * The open Corral workspace is changed through VS Code (which writes its own file), only by what changed in the
   * fleet since the last time: a folder the person removed by hand is not put back. Otherwise the file is merged on
   * disk (settings, names, order and other folders kept); it is created only when asked.
   */
  /**
   * VS Code takes one change of the workspace folders at a time: a second call before onDidChangeWorkspaceFolders
   * fires fails ("Unable to write into the file"). Every change goes through this queue and waits for the event.
   * `start` 'end' is the number of folders when the change runs.
   */
  /**
   * A workspace file VS Code cannot read: said where (line and excerpt), and mended on request. A copy is kept next to
   * it first (<name>.bak-<date>); a missing comma is added where it is missing, otherwise the file is written again
   * from the fleet (its settings are then in the copy).
   */
  let repairOffered = '';
  async function offerWorkspaceRepair(file, problem) {
    if (repairOffered === file + problem) return; // once per problem, not at every change of folders
    repairOffered = file + problem;
    const repair = t('Repair', 'Réparer'), open = t('Open the file', 'Ouvrir le fichier');
    const pick = await vscode.window.showWarningMessage(t('The workspace file cannot be read by VS Code: ', 'Le fichier d’espace de travail n’est pas lisible par VS Code : ') + path.basename(file) + ' (' + problem + ')', repair, open);
    if (pick === open) return void vscode.window.showTextDocument(vscode.Uri.file(file));
    if (pick !== repair) return;
    const text = await fs.readFile(file, 'utf8');
    const copy = file + '.bak-' + new Date().toISOString().replace(/[:.]/g, '-');
    await fs.writeFile(copy, text);
    let next = starter.repairJsonc(text), how = t('the missing commas added', 'les virgules manquantes ajoutées');
    if (!next && where && !where.simple) {
      const merged = starter.mergeWorkspace(where, '', fleet, [], []);
      next = merged?.text || null; how = t('written again from the fleet (the settings of the old file are in the copy)', 'réécrit depuis la flotte (les réglages de l’ancien fichier sont dans la copie)');
    }
    if (!next) return void vscode.window.showErrorMessage(t('Not repaired: correct it by hand (copy kept: ', 'Non réparé : corrigez-le à la main (copie gardée : ') + path.basename(copy) + ').');
    await withFileLock(file, () => starter.writeAtomic(file, next));
    repairOffered = '';
    void vscode.window.showInformationMessage(path.basename(file) + t(' repaired: ', ' réparé : ') + how + t('. Copy kept: ', '. Copie gardée : ') + path.basename(copy));
  }
  let folderQueue = Promise.resolve();
  function updateFolders(start, deleteCount, ...adds) {
    const step = () => new Promise(resolve => {
      let timer = null;
      const sub = vscode.workspace.onDidChangeWorkspaceFolders(() => { sub.dispose(); clearTimeout(timer); resolve(true); });
      timer = setTimeout(() => { sub.dispose(); resolve('late'); }, 2500);
      const at = start === 'end' ? (vscode.workspace.workspaceFolders || []).length : start;
      let ok = false;
      try { ok = vscode.workspace.updateWorkspaceFolders(at, deleteCount, ...adds); } catch { ok = false; }
      if (!ok) { sub.dispose(); clearTimeout(timer); resolve(false); }
    });
    const checked = async () => {
      const r = await step();
      if (r === 'late') return true; // the change was taken, the event came late: nothing is wrong with the file
      const file = vscode.workspace.workspaceFile;
      if (!r && file?.scheme === 'file') {
        // VS Code refuses to edit a workspace file it cannot read: say where the problem is instead of failing silently.
        // Read as VS Code does (comments and trailing commas allowed, `//` inside strings kept: file:///, https://).
        const text = await fs.readFile(file.fsPath, 'utf8').catch(() => null);
        let problem = '';
        try { if (text !== null) starter.parseJsonc(text); } catch (e) { problem = e.message; }
        if (problem) void offerWorkspaceRepair(file.fsPath, problem);
      }
      return !!r;
    };
    folderQueue = folderQueue.then(checked, checked);
    return folderQueue;
  }
  let syncQueue = Promise.resolve();
  function syncWorkspace(opts) { const run = () => syncWorkspaceNow(opts); syncQueue = syncQueue.then(run, run); return syncQueue; }
  async function syncWorkspaceNow({ create = false, added = [] } = {}) {
    if (!where || where.simple) return 'none';
    // enabled repositories whose folder is there, and the assets pack found (local or cloned, listed or not)
    const pack = await assetsPack().then(p => p.dir, () => null);
    const packDir = pack && await starter.exists(path.join(pack, 'docs', 'metadata.json')) ? pack : null;
    const wanted = [...new Set([...fleet.filter(r => r.enabled && (r.cloned || r.folder)).map(r => path.join(where.workspace, r.name)), ...(packDir ? [packDir] : [])])];
    const wantedKeys = new Set(wanted.map(keyOf));
    const previous = lastWanted;
    lastWanted = wantedKeys;
    const open = vscode.workspace.workspaceFile;
    if (open?.scheme === 'file' && keyOf(open.fsPath) === keyOf(where.workspaceFile)) {
      // The open workspace follows repos.txt and the disk, every time (not only what changed since the last look):
      // - every enabled repository whose folder is there is open (cloned outside VS Code, added by hand to repos.txt...)
      // - a repository of the workspace folder that is disabled, removed from repos.txt or deleted is closed
      // - folders elsewhere (outside the workspace folder) and the starter are the user's: never touched
      const folders = vscode.workspace.workspaceFolders || [];
      const root = keyOf(where.workspace);
      const managed = k => k !== keyOf(where.starter) && path.dirname(k) === root;
      const removeAt = folders.map((f, i) => ({ k: keyOf(f.uri.fsPath), i })).filter(x => managed(x.k) && !wantedKeys.has(x.k) && x.i > 0).map(x => x.i).sort((a, b) => b - a);
      const openKeys = new Set(folders.map(f => keyOf(f.uri.fsPath)));
      const add = wanted.filter(d => !openKeys.has(keyOf(d)));
      void previous;
      if (!removeAt.length && !add.length) return 'same';
      // removals from the last index, one at a time; the first folder is never removed (VS Code would restart the extensions)
      for (const i of removeAt) await updateFolders(i, 1);
      if (add.length) await updateFolders('end', 0, ...add.map(d => ({ uri: vscode.Uri.file(d) })));
      return 'live';
    }
    const current = await starter.readText(where.workspaceFile);
    if (current === null && !create) return 'none';
    const merged = starter.mergeWorkspace(where, current, fleet, added, packDir ? [packDir] : []);
    if (!merged) { let problem = ''; try { starter.parseJsonc(current); } catch (e) { problem = e.message; } void offerWorkspaceRepair(where.workspaceFile, problem || 'not JSON'); return 'unreadable'; }
    if (merged.text === current) return 'same';
    await withFileLock(where.workspaceFile, () => starter.writeAtomic(where.workspaceFile, merged.text));
    return 'written';
  }
  /**
   * A git repository of the workspace folder added to VS Code by hand joins repos.txt: the list and the workspace stay one
   * and the same (removed from repos.txt, it leaves the workspace; added to the workspace, it joins the list).
   */
  async function adoptFolders(dirs) {
    if (!where || where.simple) return;
    const text = (await starter.readText(where.repos)) || '';
    const known = new Set(starter.repos(text).map(r => r.name.toLowerCase()));
    const names = [];
    for (const d of dirs) {
      const k = keyOf(d);
      if (path.dirname(k) !== keyOf(where.workspace) || k === keyOf(where.starter)) continue;
      if (!await starter.exists(path.join(d, '.git'))) continue;
      const name = path.basename(d);
      if (!known.has(name.toLowerCase()) && /^[A-Za-z0-9._-]+$/.test(name)) names.push(name);
    }
    if (!names.length) return;
    await writeRepos(text => {
      let cur = text;
      for (const name of names) {
        if (!starter.repos(cur).some(r => r.name.toLowerCase() === name.toLowerCase())) cur = starter.edit.add(cur, name).text;
      }
      return { text: cur, changed: cur !== text };
    });
    await scanFleet();
    post({ type: 'toast', tone: 'info', text: t('Added to repos.txt: ', 'Ajouté à repos.txt : ') + names.join(', ') });
  }
  let syncTimer;
  const syncLater = (options) => { clearTimeout(syncTimer); syncTimer = setTimeout(() => syncWorkspace(options).catch(() => undefined), 500); };

  async function push(full = true) {
    if (full) { await locate(); await autoSeed(); }
    const state = await snapshot(full);
    if (full) syncLater();
    for (const v of views) v.postMessage(state).then(undefined, () => views.delete(v));
    changed.fire(state);
    return state;
  }
  const post = message => { for (const v of views) v.postMessage(message).then(undefined, () => views.delete(v)); };

  // ---- helpers ------------------------------------------------------------------------------------------------------

  const A1 = (_, flags = {}) => ({ _: [].concat(_ ?? []).filter(x => x !== undefined && x !== ''), flags, rest: [] });
  const needStarter = () => { if (!where) throw Error(t('No repos.txt found. Open the folder that holds it (or create one from the Home screen).', 'Aucun repos.txt trouvé. Ouvrez le dossier qui le contient (ou créez-en un depuis l’Accueil).')); return where; };
  const confirm = async (message, detail, button) => (await vscode.window.showWarningMessage(message, { modal: true, detail }, button)) === button;
  const repoDir = name => { starter.assertName(name); return path.join(needStarter().workspace, name); };
  const findRepo = name => fleet.find(r => r.name.toLowerCase() === String(name || '').toLowerCase());

  const placeOf = (host, org) => (host + '/' + org).toLowerCase();
  /** The origin of a clone: { url, host, org, repo }, or null. */
  async function addressOf(dir) {
    if (!await starter.exists(path.join(dir, '.git'))) return null;
    // as written first, then as git rewrites it (url.<base>.insteadOf, `gh:acme/labs`)
    for (const args of [['config', '--get', 'remote.origin.url'], ['remote', 'get-url', 'origin']]) {
      const url = (await runProcess(gitPath(), args, { cwd: dir, timeout: 15000 }).catch(() => '')).trim();
      const at = forge.parseRemote(url);
      if (at) return { ...at, url };
    }
    return null;
  }
  /**
   * Every forge the workspace knows, the one of the fleet first: CORRAL_HOST and CORRAL_ORG, then where the clones come
   * from, then the work accounts. A GitHub organization and a Codeberg one side by side are two of them.
   */
  async function knownForges() {
    const w = needStarter();
    const main = await forge.describe().catch(() => null);
    const all = new Map();
    const add = fw => { if (fw?.org && !all.has(placeOf(fw.host, fw.org))) all.set(placeOf(fw.host, fw.org), fw); };
    add(main);
    for (const n of [...fleet.map(x => x.name), ...strays]) { const o = await addressOf(path.join(w.workspace, n)); if (o) add(await forge.adapter(o.host, o.org).catch(() => null)); }
    for (const p of await workAccounts.list().catch(() => [])) if (p.target?.host && p.target.org) add(await forge.adapter(p.target.host, p.target.org).catch(() => null));
    return { main, all: [...all.values()] };
  }
  /** What a forge has, as { fw, rows } or { fw, error }: one that does not answer does not hide the others. */
  // away from the forge of the fleet, only what the account administers: a clone of somebody else's project lists nothing
  const listAll = (forges, main) => Promise.all(forges.map(fw => forge.listRepos(fw).then(rows => ({ fw, rows: fw === main ? rows : rows.filter(r => r.admin !== false) }), e => ({ fw, rows: [], error: e.message }))));
  const forgeName = (fw, main) => (main && placeOf(fw.host, fw.org) === placeOf(main.host, main.org) ? fw.label : fw.label + ' (' + fw.host + '/' + fw.org + ')');

  /** What the token of the forge needs to delete a repository. */
  const DELETE_RIGHT = (fw, source = '') => {
    if (fw.kind === 'gitlab') return t('Only an owner of the project can delete it, with a token of scope "api".', 'Seul un propriétaire du projet peut le supprimer, avec un jeton de portée « api ».');
    if (fw.kind !== 'github') return t('Only an owner can delete it, with a token that writes the repositories.', 'Seul un propriétaire peut le supprimer, avec un jeton qui écrit les dépôts.');
    if (source === 'GitHub CLI') return t('Corral uses the token of GitHub CLI, which may not delete. In a terminal: ', 'Corral utilise le jeton de GitHub CLI, qui n’a pas le droit de supprimer. Dans un terminal : ') + 'gh auth refresh -h ' + fw.host + ' -s delete_repo';
    // another token comes first: giving the right to GitHub CLI would change nothing
    const kept = /^(\S+) \((environment|corral\.env)\)$/.exec(source);
    return t('Corral uses the token of ', 'Corral utilise le jeton de ') + (kept ? kept[1] + ' (' + kept[2] + ')' : t('its own storage', 'son propre stockage')) + t(', which may not delete. Create one that can: ', ', qui n’a pas le droit de supprimer. Créez-en un qui l’a : ') + forge.tokenPage(fw, ['delete_repo'])
      + (kept ? t(' and put it in ', ' et mettez-le dans ') + kept[1] : t(' then `corral forge login` to paste it', ' puis `corral forge login` pour le coller')) + '.';
  };

  /**
   * The right to delete, asked for in a window and not only in the output: what is missing, the command, and a button
   * that runs it. Resolves to true once the token has the right.
   */
  async function askDeleteRight(fw, source = '', begun = false) {
    const cli = fw.kind === 'github' && source === 'GitHub CLI', command = 'gh auth refresh -h ' + fw.host + ' -s delete_repo';
    const page = fw.kind === 'github' && !cli ? forge.tokenPage(fw, ['delete_repo']) : '';
    const run = t('Give the right', 'Donner le droit'), copy = t('Copy the command', 'Copier la commande'), open = t('Open the page of the token', 'Ouvrir la page du jeton');
    const pick = await vscode.window.showWarningMessage(t('Not deleted: ', 'Pas supprimé : ') + fw.label + t(' refuses, the right to delete is missing', ' refuse, il manque le droit de supprimer'), { modal: true, detail: cli
      ? t('The token of GitHub CLI may not delete a repository. This command gives it the right, once:\n\n', 'Le jeton de GitHub CLI n’a pas le droit de supprimer un dépôt. Cette commande le lui donne, une fois pour toutes :\n\n') + command + (begun ? t('\n\nGitHub asks for your agreement in the browser. Then start the deletion again for what is left.', '\n\nGitHub demande votre accord dans le navigateur. Relancez ensuite la suppression pour ce qui reste.') : t('\n\nGitHub asks for your agreement in the browser; the deletion then goes on. Nothing is deleted yet.', '\n\nGitHub demande votre accord dans le navigateur ; la suppression continue ensuite. Rien n’est encore supprimé.'))
      : DELETE_RIGHT(fw, source) }, ...(cli ? [run, copy] : page ? [open] : []));
    if (pick === copy) { await vscode.env.clipboard.writeText(command); return false; }
    if (pick === open) { void vscode.env.openExternal(vscode.Uri.parse(page)); return false; }
    if (pick !== run) return false;
    const term = vscode.window.createTerminal({ name: 'GitHub CLI', shellPath: ghPath(), shellArgs: ['auth', 'refresh', '-h', fw.host, '-s', 'delete_repo'] }); term.show();
    await new Promise(resolve => { const sub = vscode.window.onDidCloseTerminal(x => { if (x === term) { sub.dispose(); resolve(); } }); context.subscriptions.push(sub); });
    return (await forge.mayDelete(fw).catch(() => null))?.ok === true;
  }

  const NO_ORG = () => Error(t('Set CORRAL_ORG in corral.env (Environment screen) so Corral knows where to clone from.', 'Définissez CORRAL_ORG dans corral.env (écran Environnement) pour savoir d’où cloner.'));
  async function forgeUrl(name) {
    const fw = await forge.describe();
    if (!fw.org) throw NO_ORG();
    return forge.cloneUrl(fw, name);
  }

  /** Read an optional dependency map; a missing file is normal, other I/O errors are not. */
  const readDependencyMap = file => fs.readFile(file, 'utf8').catch(e => { if (e.code === 'ENOENT') return null; throw e; });

  /** Write both inventory files under the repos.txt lock. Restore the first if the second write fails. */
  async function writeInventory(w, before, repos, depsBefore, depsAfter) {
    const file = path.join(w.starter, ecosystem.FILE);
    if (depsAfter !== depsBefore) await starter.writeAtomic(file, depsAfter);
    try {
      if (repos !== before) await starter.writeAtomic(w.repos, repos);
    } catch (e) {
      if (depsAfter !== depsBefore) {
        try {
          if (depsBefore === null) await fs.rm(file, { force: true });
          else await starter.writeAtomic(file, depsBefore);
        } catch (restore) { throw Error(e.message + '; cannot restore ' + ecosystem.FILE + ': ' + restore.message); }
      }
      throw e;
    }
  }

  /** Changes repos.txt and keeps an existing dependency map aligned, under the same lock. */
  async function writeRepos(fn) {
    const w = needStarter();
    return withFileLock(w.repos, async () => {
      const text = (await starter.readText(w.repos)) || '';
      const r = fn(text);
      const next = r.changed ? r.text : text;
      const deps = w.simple ? null : await readDependencyMap(path.join(w.starter, ecosystem.FILE));
      const synced = deps === null ? null : ecosystem.syncMembership(deps, text, next);
      await writeInventory(w, text, next, deps, synced?.text ?? deps);
      return r.changed || !!synced?.added.length || !!synced?.removed.length;
    });
  }

  /** Changes corral.env: `change` is the new text, or a function of the current text (read again under the lock). */
  async function writeEnv(change) {
    const w = needStarter();
    await withFileLock(w.env, async () => {
      const current = (await starter.readText(w.env)) ?? envText;
      const next = typeof change === 'function' ? change(current || '') : change;
      await starter.writeAtomic(w.env, next, 0o600);
      envText = next;
    });
  }

  async function envFacts() {
    const w = needStarter();
    return { starter: w.starter, login: forgeCache.value?.state === 'connected' ? forgeCache.value.login || '' : '' };
  }
  /** Writes what can be detected: a new corral.env, or the keys the current one does not set. */
  async function seedEnv() {
    const w = needStarter();
    const entries = await envseed.detect(await envFacts());
    const exists = await starter.exists(w.env);
    let added = exists ? envseed.missing(envText, entries) : entries;
    if (!added.length) return { created: false, entries: [] };
    await writeEnv(text => {
      if (!exists) return envseed.render(added);
      added = envseed.missing(text, entries); // read again under the lock
      return added.reduce((t2, e) => envfile.set(t2, e.key, e.value), text);
    });
    if (added.length) await locate();
    return { created: !exists && !!added.length, entries: added };
  }
  const seeded = new Set();
  /** Once per starter: a starter without corral.env gets one as soon as something can be detected. */
  async function autoSeed() {
    if (!where || seeded.has(where.starter)) return;
    seeded.add(where.starter);
    if (await starter.exists(where.env)) return;
    const r = await seedEnv().catch(() => null);
    if (r?.created) post({ type: 'toast', tone: 'ok', text: t('corral.env created with ', 'corral.env créé avec ') + r.entries.length + t(' detected value(s): ', ' valeur(s) détectée(s) : ') + r.entries.map(e => e.key).join(', ') });
  }

  /** Theme and style of the tab: the settings, then the organization's assets pack (read again at most every 10 s). */
  let lookCache = { at: 0, key: '', value: null };
  async function appearanceState() {
    const key = cfg().get('theme') + '|' + cfg().get('style');
    if (lookCache.value && lookCache.key === key && Date.now() - lookCache.at < 10000) return lookCache.value;
    const pack = cfg().get('style') === 'corral' ? null : await assetsPack().then(p => p.dir, () => null);
    lookCache = { at: Date.now(), key, value: await appearance({ theme: cfg().get('theme'), style: cfg().get('style'), pack }).catch(() => ({ theme: 'auto', style: 'corral', brand: null })) };
    return lookCache.value;
  }

  /** A new Corral file: every key, its explanation, and what is already known (the signed-in account as first admin). */
  function newFileText(kind) {
    const data = schemas.template(kind, fr() ? 'fr' : 'en');
    const login = forgeCache.value?.state === 'connected' ? forgeCache.value.login : '';
    if (kind === 'policy' && login && !data.roles.admin.length) data.roles.admin = [login];
    if (kind === 'organization' && where) { const org = settings().CORRAL_ORG; if (org && !data.name) data.name = org.split('/').pop(); }
    return JSON.stringify(data, null, 2) + '\n';
  }
  /** Where a Corral file lives: `scope` "starter" or the folder of a repository of the fleet. */
  async function configFile(scopeDir, file) {
    const kind = schemas.kindOfFile(file);
    if (!kind) throw Error(t('Not a Corral file: ', 'Pas un fichier Corral : ') + file);
    const root = scopeDir === 'starter' ? needStarter().starter : await repoOf(scopeDir);
    return { kind, file: await migration.safeDestination(root, schemas.SCHEMAS[kind].file === file ? file : 'corral.' + kind + '.json') };
  }

  /** The organization's name for documents: product.organization.json, else the pack, else CORRAL_ORG. */
  async function orgName() {
    const sheet = where ? await fs.readFile(path.join(where.starter, 'product.organization.json'), 'utf8').then(JSON.parse).catch(() => null) : null;
    return (typeof sheet?.name === 'string' && sheet.name.trim()) || '';
  }

  // ---- plugins ---------------------------------------------------------------------------------------------------------
  const inWorkspace = p => { const w = needStarter(); const full = path.resolve(w.workspace, String(p || '')); const rel = path.relative(w.workspace, full); if (rel.startsWith('..') || path.isAbsolute(rel)) throw Error(t('Outside the workspace: ', 'Hors de l’espace de travail : ') + p); return full; };
  /**
   * The library of plugins, outside the extension: the folder set in corral.pluginsFolder, else the clone of
   * corral.plugins in the workspace (CORRAL_PLUGINS_REPO), else the public repository (corral.pluginsRepository, by
   * default flipova/corral.plugins) cached in the storage of VS Code. The cache is fetched once, then only on request
   * (corral plugin library): a restart never downloads nor re-approves anything.
   */
  const libraryCache = () => path.join(context.globalStorageUri.fsPath, 'plugins-library');
  async function libraryDir() {
    const set = String(cfg().get('pluginsFolder') || '').trim();
    const candidates = [
      set && (path.basename(set) === 'plugins' ? set : path.join(set, 'plugins')),
      where && !where.simple && path.join(where.workspace, pluginsRepoName(), 'plugins'),
      path.join(libraryCache(), 'plugins'),
      plugins.defaultLibrary(),
    ].filter(Boolean);
    for (const d of candidates) if (await starter.exists(d)) return d;
    return null;
  }
  let libraryTried = false;
  /** Clones (or pulls) the public repository of plugins into the cache of this computer. */
  async function fetchLibrary({ quiet = false } = {}) {
    const url = String(cfg().get('pluginsRepository') || 'https://github.com/flipova/corral.plugins.git');
    const dir = libraryCache();
    if (await starter.exists(path.join(dir, '.git'))) await runProcess(gitPath(), ['-C', dir, 'pull', '--ff-only', '-q'], { timeout: 120000 });
    else { await fs.mkdir(path.dirname(dir), { recursive: true }); await runProcess(gitPath(), ['clone', '--depth', '1', '-q', '--', url, dir], { timeout: 120000 }); }
    if (!quiet) post({ type: 'toast', tone: 'ok', text: t('Library of plugins up to date: ', 'Bibliothèque de plugins à jour : ') + url });
    return dir;
  }
  async function pluginList() {
    let library = await libraryDir();
    // nothing on this computer yet: the public library is fetched once, in the background of this call
    if (!library && !libraryTried) { libraryTried = true; library = await fetchLibrary({ quiet: true }).then(d => path.join(d, 'plugins')).catch(() => null); }
    const autoUpdate = String(settings().CORRAL_PLUGINS_AUTO_UPDATE).toLowerCase() !== 'false';
    const list = await plugins.discover({ starter: where?.starter || null, corralVersion: CORRAL_VERSION, library, autoUpdate });
    terminals.record(list.some(p => p.state === 'enabled' && p.manifest.permissions?.includes('terminals')));
    // the new versions taken by themselves are written to corral.plugins.json, once, and said
    const updated = list.filter(p => p.updated);
    if (updated.length && where?.starter) {
      for (const p of updated) await plugins.setEnabled(where.starter, p, true);
      post({ type: 'toast', tone: 'ok', text: t('Plugins updated (same permissions, files as published): ', 'Plugins mis à jour (mêmes permissions, fichiers tels que publiés) : ') + updated.map(p => p.id + ' ' + p.updated.to).join(', ') });
      await record?.('Plugins updated: ' + updated.map(p => p.id + ' ' + (p.updated.from || '?') + ' -> ' + p.updated.to).join(', '));
    }
    return list;
  }
  async function findPlugin(id) { const p = (await pluginList()).find(x => x.id === id); if (!p) throw Error(t('Unknown plugin: ', 'Plugin inconnu : ') + id); return p; }
  /** ci/ci.yml of version 1 or 2 rewritten in version 3 (tracks), after the change is shown. */
  async function ciUpgradeRepo(repo) {
    starter.assertName(repo);
    const file = path.join(repoDir(repo), 'ci', 'ci.yml');
    const before = await fs.readFile(file, 'utf8');
    const ci = await import('./services/ci-contract.mjs');
    const text = ci.upgradeContract(before);
    if (text === before) return { written: false, same: true };
    const lines = textdiff.unified(before.replace(/\r\n/g, '\n'), text, 1).split('\n').slice(0, 40);
    if (!await confirm(t('Upgrade ci/ci.yml of ', 'Passer ci/ci.yml de ') + repo + t(' to version 3?', ' en version 3 ?'), lines.join('\n') + t('\n\nThe steps stay the same; the tracks become the parallel lanes of one track. Generate the pipeline after.', '\n\nLes étapes restent les mêmes ; les pistes deviennent les voies parallèles d’une piste. Générez le pipeline ensuite.'), t('Upgrade', 'Mettre à niveau'))) return { written: false };
    await fs.writeFile(file, text);
    await record?.('ci/ci.yml of ' + repo + ' upgraded to version 3');
    return { written: true };
  }
  /** The text of ci/ci.yml for an edited model (always version 3), and what the parser says of it. */
  async function ciRenderModel(repo, model) {
    starter.assertName(repo);
    if (!model || !Array.isArray(model.stages) || !model.stages.length) return { text: '', problems: ['model: { stages: [...] }'] };
    const ci = await import('./services/ci-contract.mjs');
    const top = { ...(model.top || {}) };
    // an editor that does not know them does not lose them
    if (!top.companions) top.companions = await conformity.companions(repoDir(repo));
    let text;
    try { text = ci.writeContract({}, { ...top, stages: model.stages, version: 3 }); } catch (e) { return { text: '', problems: [e.message] }; }
    try { ci.parseContract(text); return { text, problems: [] }; } catch (e) { return { text, problems: (e.problems || [e.message]).map(String) }; }
  }
  /** The forge of one cloned repository of the fleet: { remote: { host, org, repo }, fw } (from the origin of its clone). */
  async function forgeOf(repo) {
    starter.assertName(repo);
    const origin = (await runProcess(gitPath(), ['remote', 'get-url', 'origin'], { cwd: repoDir(repo), timeout: 15000 }).catch(() => '')).trim();
    const remote = forge.parseRemote(origin);
    if (!remote) throw Error(repo + t(': no usable origin (clone it first)', ' : pas d’origine utilisable (clonez-le d’abord)'));
    return { remote, fw: await forge.adapter(remote.host, remote.org) };
  }
  // Account profiles and organization calls are hosted here: tokens never cross plugin IPC.
  async function accountWhere(repo) {
    if (!repo) return forge.describe();
    const item = (await pluginFleet()).find(x => x.name === repo && x.cloned);
    if (!item) throw Error('Select a cloned repository of this ecosystem');
    return (await forgeOf(repo)).fw;
  }
  const accountPrompt = (prompt, value = '', password = false) => vscode.window.showInputBox({ title: 'Work accounts', prompt, value, password, ignoreFocusOut: true });
  async function workAccountById(id) {
    const p = (await workAccounts.list()).find(x => x.id === id);
    if (!p) throw Error('Unknown work account');
    return { p, fw: await forge.adapter(p.target.host, p.target.org) };
  }
  async function accountActor(fw, id) {
    const credential = id ? await workAccounts.credential(fw,id) : null;
    const c = await forge.client(fw, credential || undefined);
    const me = await c.call('/user');
    return { c, login: me.login || me.username || '', source: c.source };
  }
  async function accountGit(repo, id, operation, confirmAction) {
    const fw = await accountWhere(repo);
    const dir = repoDir(repo);
    const git = (args, opts={}) => runProcess(gitPath(),args,{cwd:dir,timeout:120000,...opts});
    const backupKey = 'corral.work-accounts.git-backup.' + require('node:crypto').createHash('sha256').update(dir).digest('hex');
    const fields = ['user.name','user.email','credential.https://'+fw.host+'/.username'];
    if (operation === 'restore') {
      const old = context.workspaceState.get(backupKey);
      if (!old) throw Error('No saved local Git identity');
      if (!await confirmAction('Restore the original local Git identity?', repo)) return false;
      for (const [k,v] of Object.entries(old)) {
        if (v === null) await git(['config','--local','--unset-all',k]).catch(()=>{});
        else await git(['config','--local','--replace-all',k,v]);
      }
      await context.workspaceState.update(backupKey,undefined);return true;
    }
    const a=await workAccounts.credential(fw,id);
    if(!a)throw Error('Choose a work account for this repository');
    const p=a.profile;
    if(operation==='identity'){
      if(!await confirmAction('Set repository-local Git identity?',repo+' · '+p.gitName+' <'+p.gitEmail+'> · '+p.login))return false;
      const previous={};for(const k of fields)previous[k]=await git(['config','--local','--get',k]).catch(()=>null);
      if(!context.workspaceState.get(backupKey))await context.workspaceState.update(backupKey,previous);
      try{for(const [k,v] of Object.entries({[fields[0]]:p.gitName,[fields[1]]:p.gitEmail,[fields[2]]:p.login}))await git(['config','--local','--replace-all',k,v]);}
      catch(e){throw Error('Git identity update incomplete; use Restore identity to recover the original values');}
      return true;
    }
    if(!['verify','fetch','push'].includes(operation))throw Error('Unknown Git operation');
    const remote=(await git(['remote','get-url',...(operation==='push'?['--push']:[]),'origin'])).trim();
    const parsed=forge.parseRemote(remote);
    if(!parsed||parsed.host.toLowerCase()!==fw.host.toLowerCase()||parsed.org!==fw.org)throw Error('Origin does not match the account namespace');
    // Match the exact repository and require HTTPS, including the resolved push URL.
    const expected=(await forgeOf(repo)).remote;
    if(parsed.repo!==expected.repo)throw Error('Push/fetch URL points at a different repository');
    const env=gitAuthEnv(commandEnvironment(),remote,p,a.token);
    if(!await confirmAction('Run '+operation+' as '+p.login+'?',repo+' · '+remote))return false;
    const branch=operation==='push'?(await git(['symbolic-ref','--short','HEAD'])).trim():'';
    if(operation==='push'&&!branch)throw Error('No current branch');
    const args=operation==='verify'?['ls-remote','--heads','origin']:operation==='fetch'?['fetch','--no-tags','--no-recurse-submodules','origin']:['push','--recurse-submodules=no',remote,'HEAD:refs/heads/'+branch];
    try{await git(args,{env});}catch(e){throw Error('Git '+operation+' failed for '+p.login+' (check repository access, HTTPS authentication and branch policy)');}
    return true;
  }
  async function orgScope(repo,names) {
    const fw=await accountWhere(repo);
    const candidates=(await pluginFleet()).filter(x=>x.cloned&&x.enabled!==false);
    const requested=Array.isArray(names)?names.map(String):names?String(names).split(','):repo?[repo]:[];
    const chosen=requested.length?candidates.filter(x=>requested.includes(x.name)):candidates;
    const matching=[], skipped=[];
    for(const item of chosen){
      try{const x=await forgeOf(item.name);if(x.fw.host===fw.host&&x.fw.org===fw.org&&x.fw.kind===fw.kind)matching.push(x.remote.repo);else skipped.push(item.name);}
      catch{skipped.push(item.name);}
    }
    return {fw,matching,skipped,requested:requested.length};
  }

  const terminals = require('./core/terminals.cjs').createTerminals({ vscode, state: context.globalState, t });
  /** What a plugin may ask Corral (each call is checked against the permissions the plugin declared). */
  let viewRuns = 0;
  function pluginHost(plugin, out, show) {
    const name = plugin.manifest.name;
    const SAFE = /^[\w@%+=:,./\\-]*$/;
    /** The program to run: gh and git as configured, otherwise looked up in the PATH (with PATHEXT on Windows). */
    const resolveProgram = program => {
      if (path.isAbsolute(program)) return program;
      if (program === 'gh') { const g = ghPath(); if (g && g !== 'gh') return g; }
      if (program === 'git') { const g = gitPath(); if (g && g !== 'git') return g; }
      if (process.platform !== 'win32') return program;
      const exts = (process.env.PATHEXT || '.EXE;.CMD;.BAT;.COM').split(';').filter(Boolean);
      for (const d of (process.env.PATH || process.env.Path || '').split(';').filter(Boolean))
        for (const e of ['.EXE', ...exts]) { const f = path.join(d, program + e); if (require('node:fs').existsSync(f)) return f; }
      return program;
    };
    return {
      out: ({ text, tone }) => out(String(text).slice(0, 4000), ['ok', 'info', 'warn', 'bad', 'dim'].includes(tone) ? tone : ''),
      // a view shown while the command still works on it: { kind: 'table' | 'graph' | 'pages', ... }; its final answer replaces it
      show: async ({ view }) => { if (!show || !['table', 'graph', 'pages'].includes(view?.kind)) return false; await show(view); return true; },
      fleet: pluginFleet,
      env: ({ key }) => (envfile.isSecret(key) ? null : settings()[key] ?? process.env[key] ?? null),
      pick: async ({ items, options }) => { const list = (Array.isArray(items) ? items : []).slice(0, 500).map(x => (typeof x === 'string' ? { label: x, id: x } : { label: String(x.label || x.id), description: x.description ? String(x.description) : undefined, id: x.id ?? x.label })); const r = await vscode.window.showQuickPick(list, { title: name + (options?.title ? ' · ' + options.title : ''), canPickMany: !!options?.many, ignoreFocusOut: true }); return r ? JSON.parse(JSON.stringify(r)) : null; },
      input: async ({ prompt, value, password }) => (await vscode.window.showInputBox({ title: name, prompt: String(prompt || ''), value: value ? String(value) : '', password: !!password, ignoreFocusOut: true })) ?? null,
      confirm: async ({ message, detail }) => (await vscode.window.showWarningMessage(name + ' · ' + String(message), { modal: true, detail: detail ? String(detail).slice(0, 4000) : undefined }, t('Continue', 'Continuer'))) === t('Continue', 'Continuer'),
      exec: ({ program, args = [], cwd, timeout = 60000, input }) => new Promise(resolve => {
        if (!/^[\w.+-]+$/.test(String(program)) && !path.isAbsolute(String(program))) throw Error('exec: a program name, without shell syntax');
        const list = [].concat(args).map(String);
        // gh and git are the ones VS Code and Corral already found (settings, usual install folders), not only the PATH
        const bin = resolveProgram(String(program));
        // only a .cmd or .bat needs the shell of Windows; an .exe (git, gh, node...) takes its arguments as they are
        const shell = process.platform === 'win32' && /\.(cmd|bat)$/i.test(bin);
        if (shell && !list.every(a => SAFE.test(a))) throw Error('exec: an argument holds shell characters (' + path.basename(bin) + ' is a Windows script)');
        const child = execFile(bin, list, { cwd: cwd ? inWorkspace(cwd) : (where?.workspace || os.homedir()), timeout: Math.min(+timeout || 60000, 10 * 60000), maxBuffer: 4 * 1024 * 1024, windowsHide: true, shell }, (e, stdout, stderr) => resolve({ code: e ? (typeof e.code === 'number' ? e.code : 127) : 0, stdout: String(stdout || '').slice(0, 200000), stderr: String(stderr || '').slice(0, 200000) }));
        // a value given on the standard input (a secret for gh secret set) never shows in the list of processes
        if (input !== undefined) child.stdin?.end(String(input)); else child.stdin?.end();
      }),
      // window: true opens the terminal in an editor moved to a floating window of its own (a log to watch beside the work)
      terminal: async ({ name: title, lines, window: floating }) => {
        const term = vscode.window.createTerminal({ name: String(title || name).slice(0, 60), ...(floating ? { location: vscode.TerminalLocation.Editor } : {}) });
        term.show();
        if (floating) await vscode.commands.executeCommand('workbench.action.moveEditorToNewWindow').then(() => {}, () => {});
        for (const l of [].concat(lines || []).slice(0, 50)) term.sendText(String(l));
        return true;
      },
      fetchJson: async ({ url }) => {
        const u = new URL(String(url));
        if (u.protocol !== 'https:') throw Error('fetchJson: https only');
        const res = await fetch(u, { signal: AbortSignal.timeout(15000), headers: { accept: 'application/json', 'user-agent': 'corral/' + CORRAL_VERSION } });
        if (!res.ok) throw Error('HTTP ' + res.status);
        const text = await res.text();
        if (text.length > 2 * 1024 * 1024) throw Error('fetchJson: answer too large');
        return JSON.parse(text);
      },
      ciContract: async ({ repo }) => {
        starter.assertName(String(repo));
        const file = path.join(repoDir(String(repo)), 'ci', 'ci.yml');
        const text = await fs.readFile(file, 'utf8').catch(() => null);
        const { STEPS } = await import('./services/ci/steps.mjs');
        const steps = STEPS.map(x => ({ id: x.id, stage: x.stage, label: x.label, blocking: !!x.blocking, optional: !!x.optional, proposeUse: x.proposeUse || '' }));
        const lib = await import('./services/ci-lib.mjs');
        const libs = lib.catalog().map(m => ({ id: m.id, title: m.title, description: m.description, step: m.step, inputs: m.inputs || {}, needs: m.needs || '', example: m.example || {}, forges: m.forges || [] }));
        if (text === null) return { repo, file: null, contract: null, steps, libs, problems: [] };
        const ci = await import('./services/ci-contract.mjs');
        // a contract with problems is still given when its tracks can be read: a view draws it and says what is wrong
        try { const c = ci.parseContract(text, { loose: true }); const { problems = [], text: _text, ...contract } = c; return { repo, file: path.relative(where.workspace, file), contract: JSON.parse(JSON.stringify(contract)), steps, libs, problems }; }
        catch (e) { return { repo, file: path.relative(where.workspace, file), contract: null, steps, libs, problems: e.problems || [e.message], legacy: e.legacy || null }; }
      },
      ciUpgrade: async ({ repo }) => ciUpgradeRepo(String(repo)),
      ciRender: async ({ repo, model }) => ciRenderModel(String(repo), model),
      ciWrite: async ({ repo, model }) => {
        const r = await ciRenderModel(String(repo), model);
        if (r.problems.length) return { written: false, problems: r.problems };
        const file = path.join(repoDir(String(repo)), 'ci', 'ci.yml');
        const before = await fs.readFile(file, 'utf8').catch(() => '');
        if (before.replace(/\r\n/g, '\n') === r.text) return { written: true, problems: [] };
        const lines = textdiff.unified(before.replace(/\r\n/g, '\n'), r.text, 1).split('\n').slice(0, 40);
        if (!await confirm(name + t(' wants to write ci/ci.yml of ', ' veut écrire ci/ci.yml de ') + repo, lines.join('\n') + (before && !/^version: 3$/m.test(before) ? t('\n\nThe file goes to version 3 (tracks).', '\n\nLe fichier passe en version 3 (pistes).') : '') + t('\n\nComments of the file are replaced by the standard header. Generate the pipeline after.', '\n\nLes commentaires du fichier sont remplacés par l’en-tête standard. Générez le pipeline ensuite.'), t('Write', 'Écrire'))) return { written: false, problems: [] };
        await fs.mkdir(path.dirname(file), { recursive: true });
        await fs.writeFile(file, r.text);
        await record?.('ci/ci.yml of ' + repo + ' written from the graph');
        return { written: true, problems: [] };
      },
      readFile: async ({ file }) => { const f = inWorkspace(file); const st = await fs.stat(f); if (st.size > 2 * 1024 * 1024) throw Error('readFile: file too large'); return fs.readFile(f, 'utf8'); },
      // a Markdown file as a page: its text, the images of its folder, when it was written
      readPage: async ({ file }) => documents.readPage(where.workspace, inWorkspace(file)),
      // the terminals of VS Code (core/terminals.cjs): from a phone, only once the computer agreed
      terminalList: async () => { await terminals.allowed(name); return terminals.list(); },
      terminalText: async ({ id }) => { await terminals.allowed(name); return terminals.text(id); },
      terminalScreen: async ({ id }) => { await terminals.allowed(name); return terminals.screen(id); },
      terminalType: async ({ id, text, enter }) => { await terminals.allowed(name); return terminals.type(id, text ?? '', enter); },
      terminalKey: async ({ id, key }) => { await terminals.allowed(name); return terminals.key(id, String(key)); },
      terminalCreate: async ({ name: title, cwd }) => { await terminals.allowed(name); return terminals.create({ name: title, cwd: cwd ? inWorkspace(cwd) : where?.workspace }); },
      terminalShow: async ({ id }) => { await terminals.allowed(name); return terminals.show(id); },
      terminalClose: async ({ id }) => { await terminals.allowed(name); return terminals.close(id); },
      terminalPhones: async () => terminals.phones(),
      terminalForget: async () => terminals.forget(),
      list: async ({ dir }) => (await fs.readdir(inWorkspace(dir), { withFileTypes: true })).map(e => e.name + (e.isDirectory() ? '/' : '')).map(n => n.replace(/\/$/, '')),
      writeFile: async ({ file, text }) => { const f = inWorkspace(file); if (!await confirm(name + t(' wants to write ', ' veut écrire ') + path.relative(where.workspace, f), String(text).slice(0, 600), t('Write', 'Écrire'))) return false; await fs.mkdir(path.dirname(f), { recursive: true }); await fs.writeFile(f, String(text)); return true; },
      codeUsage: async ({ keys, repos }) => codeUsage((Array.isArray(keys) ? keys : []).map(String).slice(0, 3000), Array.isArray(repos) ? repos.map(String) : repos && typeof repos === 'object' ? Object.fromEntries(Object.entries(repos).map(([r, l]) => [r, [].concat(l).map(String)])) : null),
      connector: async ({ id, action, args }) => connectorRun(String(id), String(action), args || {}, x => out(x, 'dim')),
      whereToGet: ({ kind, key }) => whereToGet(String(kind), String(key), { lang: lang(), host: forgeCache.value?.host }),
      offerLink: ({ url, label }) => { const u = String(url || ''); if (!/^https:\/\//.test(u)) return false; void vscode.window.showInformationMessage(name + ' · ' + String(label || u), t('Open', 'Ouvrir')).then(x => { if (x) void vscode.env.openExternal(vscode.Uri.parse(u)); }); return true; },
      fetchRaw: async ({ url, method = 'GET', headers = {}, body }) => {
        const u = new URL(String(url));
        if (u.protocol !== 'https:' && !(u.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(u.hostname))) throw Error('fetchRaw: https only (or http on localhost)');
        if (!/^(GET|POST|PUT|PATCH|DELETE|HEAD)$/.test(String(method))) throw Error('fetchRaw: unknown method');
        const res = await fetch(u, { method, headers: Object.fromEntries(Object.entries(headers || {}).map(([k, v]) => [String(k), String(v)])), body: body === undefined ? undefined : String(body), signal: AbortSignal.timeout(30000) });
        const text = (await res.text()).slice(0, 2 * 1024 * 1024);
        return { status: res.status, ok: res.ok, text };
      },
      secretGet: async ({ key }) => (await context.secrets.get('corral.plugin.' + plugin.id + '.' + String(key))) || null,
      secretSet: async ({ key, value }) => { const k = 'corral.plugin.' + plugin.id + '.' + String(key); if (value === null || value === undefined || value === '') await context.secrets.delete(k); else await context.secrets.store(k, String(value)); return true; },
      vaultResolve: async ({ repo, env, purpose }) => {
        if (!environments.ids().includes(env)) throw Error('vault.resolve: env ' + environments.ids().join(', '));
        starter.assertName(repo);
        const rows = vaultfile.resolve(await unlock(), repo, env);
        if (!rows.length) return [];
        if (!await confirm(name + t(' wants to read ', ' veut lire ') + rows.length + t(' value(s) of the vault ', ' valeur(s) du coffre ') + '(' + repo + ' · ' + env + ')', (purpose ? String(purpose).slice(0, 300) + '\n\n' : '') + rows.map(r => r.key + (r.secret ? ' (secret)' : '')).join(', '), t('Allow', 'Autoriser'))) throw Error(t('The user refused to give the values of the vault.', 'L’utilisateur a refusé de donner les valeurs du coffre.'));
        await record?.('Vault: ' + rows.length + ' entries of ' + repo + ' (' + env + ') given to the plugin ' + plugin.id);
        return rows.map(r => ({ key: r.key, value: r.value, secret: !!r.secret }));
      },
      vaultPlan: async ({ repo, env, purpose }) => {
        if (!environments.ids().includes(env)) throw Error('vault.plan: env ' + environments.ids().join(', '));
        starter.assertName(repo);
        const p = await vaultPlanOf(repo, env);
        // GitHub publication plugins receive CI-referenced values only, not the entire resolved vault.
        if (plugin.id === 'github-forge') p.entries = p.entries.filter(e => e.referenced);
        if (p.entries.length && !await confirm(name + t(' wants to read ', ' veut lire ') + p.entries.length + t(' value(s) of the vault ', ' valeur(s) du coffre ') + '(' + repo + ' · ' + env + ')', (purpose ? String(purpose).slice(0, 300) + '\n\n' : '') + p.entries.map(r => r.key + (r.secret ? ' (secret)' : '')).join(', '), t('Allow', 'Autoriser'))) throw Error(t('The user refused to give the values of the vault.', 'L’utilisateur a refusé de donner les valeurs du coffre.'));
        if (p.entries.length) await record?.('Vault: ' + p.entries.length + ' entries of ' + repo + ' (' + env + ') given to the plugin ' + plugin.id);
        return JSON.parse(JSON.stringify(p));
      },
      // where each entry of a repository goes on the forge, without any value: the plan of Publish, names only
      vaultTargets: async ({ repo, env }) => {
        if (!environments.ids().includes(env)) throw Error('vault.targets: env ' + environments.ids().join(', '));
        starter.assertName(repo);
        const p = await vaultPlanOf(repo, env);
        return { entries: p.entries.map(({ value, ...e }) => e), missing: p.missing, conflicts: p.conflicts, pins: p.pins, kind: p.kind, org: p.org };
      },
      // where a key goes, chosen by the person: names only, kept in corral.vault-places.json
      vaultPlace: async ({ repo, key, place, from }) => {
        const [r, k, p, f] = [repo, key, place, from].map(x => String(x || ''));
        const label = { '': t('where the pipelines read it', 'là où les pipelines la lisent'), both: t('one value for the repository and one per environment', 'une valeur pour le dépôt et une par environnement'), vault: t('in the vault only, never on the forge', 'dans le coffre seulement, jamais sur la forge'), repository: t('one value for the whole repository', 'une valeur pour tout le dépôt'), environment: t('one value per environment', 'une valeur par environnement'), organization: t('one value at the organization, for every repository that shares this key (at the repository while the plan of the forge does not allow it)', 'une valeur dans l’organisation, pour tous les dépôts qui partagent cette clé (au dépôt tant que le plan de la forge ne le permet pas)') }[p];
        if (label === undefined) throw Error('vault.place: ' + vaulttemplate.PLACES.join(', ') + ' or empty');
        const template = vaulttemplate.read(await starter.readText(templateFile()));
        if (vaulttemplate.governs(template)) {
          const shared = !template.repos[r]?.[k] && template.shared[k];
          if (!await confirm(k + ' · ' + r, (p ? label : t('unchanged place', 'place inchangée')) + (f ? t('\nValue of the repository: the one of ', '\nValeur du dépôt : celle de ') + f : '') + (shared ? t('\n\nA shared key: this holds for every repository that receives it.', '\n\nUne clé partagée : cela vaut pour tous les dépôts qui la reçoivent.') : '') + t('\n\nWritten in the template of the vault. Nothing is sent to the forge now.', '\n\nÉcrit dans le modèle du coffre. Rien n’est envoyé à la forge maintenant.'), t('Write', 'Écrire'))) return false;
          await setVaultPlace(r, k, { place: p, from: f }); return true;
        }
        if (!await confirm(k + ' · ' + r, label + (f ? t('\nValue of the repository: the one of ', '\nValeur du dépôt : celle de ') + f : '') + t('\n\nKept in corral.vault-places.json. Nothing is sent to the forge now.', '\n\nGardé dans corral.vault-places.json. Rien n’est envoyé à la forge maintenant.'), t('Keep this choice', 'Garder ce choix'))) return false;
        await setVaultPlace(r, k, { place: p, from: f }); return true;
      },
      // the exceptions of the template: keys set on the forge itself, never sent nor removed
      vaultKeep: async ({ keys, on, why }) => {
        const list = [].concat(keys || []).map(String).filter(k => /^[A-Za-z_*][A-Za-z0-9_*]*$/.test(k) && /[A-Za-z]{2}/.test(k)).slice(0, 200); if (!list.length) throw Error('vault.keep: names');
        if (!await confirm(on === false ? t('Take off the exceptions?', 'Retirer des exceptions ?') : t('Add to the exceptions?', 'Ajouter aux exceptions ?'), list.join(', ') + t('\n\nWritten in the template of the vault, for every repository. An exception is never sent, replaced nor deleted.', '\n\nÉcrit dans le modèle du coffre, pour tous les dépôts. Une exception n’est jamais envoyée, remplacée ni supprimée.'), t('Write', 'Écrire'))) return false;
        await editTemplate(x => { x.keep ||= { ...vaulttemplate.KEEP }; for (const k of list) if (on === false) delete x.keep[k]; else x.keep[k] ||= String(why || 'set on the forge itself').slice(0, 200); });
        await record?.('Vault template: exceptions ' + (on === false ? '- ' : '+ ') + list.join(', ')); return true;
      },
      // keys the template lacks, written with their place: { key, secret, place, envs, from, note }
      vaultExpect: async ({ repo, entries }) => {
        const r = String(repo || ''); starter.assertName(r);
        const list = (Array.isArray(entries) ? entries : []).slice(0, 200).map(e => ({ key: String(e?.key || ''), value: { envs: (Array.isArray(e.envs) && e.envs.length ? e.envs.map(String) : Object.keys(environments.onForge())).filter(x => environments.ids().includes(x)), secret: !!e.secret, place: vaulttemplate.PLACES.includes(e.place) && e.place !== 'organization' ? e.place : 'environment', ...(environments.ids().includes(e.from) ? { from: e.from } : {}), ...(e.note ? { note: String(e.note).slice(0, 300) } : {}) } })).filter(e => /^[A-Za-z_][A-Za-z0-9_]*$/.test(e.key));
        if (!list.length) throw Error('vault.expect: keys');
        if (!await confirm(t('Add to the template of the vault?', 'Ajouter au modèle du coffre ?'), r + '\n' + list.map(e => e.key + ' · ' + e.value.place).join('\n'), t('Write', 'Écrire'))) return false;
        await editTemplate(x => { const m = x.repos[r] ||= {}; for (const e of list) m[e.key] ||= e.value; });
        await record?.('Vault template: ' + r + ' + ' + list.map(e => e.key).join(', ')); return true;
      },
      // the places a template does not give yet, filled once from the pipelines, to be corrected by hand
      vaultDescribe: async () => {
        const payload = await unlock(), refs = {};
        const all = await pluginFleet(), unread = all.filter(x => !x.cloned).map(x => x.name);
        for (const r of all.filter(x => x.cloned)) {
          const texts = [];
          for (const wf of ['.github', '.gitea', '.forgejo']) for (const n of (await fs.readdir(path.join(r.dir, wf, 'workflows')).catch(() => [])).filter(x => /\.ya?ml$/.test(x))) texts.push(await fs.readFile(path.join(r.dir, wf, 'workflows', n), 'utf8').catch(() => ''));
          refs[r.name] = vaultplan.refsOf({ workflows: texts, dependabot: await fs.readFile(path.join(r.dir, '.github', 'dependabot.yml'), 'utf8').catch(() => '') });
        }
        const values = (repo, key) => Object.fromEntries(environments.ids().map(e => [e, vaultfile.resolve(payload, repo, e).find(x => x.key === key)?.value]).filter(([, v]) => v !== undefined));
        if (!await confirm(t('Write the place of each key in the template?', 'Écrire la place de chaque clé dans le modèle ?'), t('Once, from what the pipelines of the ', 'Une fois, d’après ce que lisent les pipelines des ') + Object.keys(refs).length + t(' cloned repositories read. Places already given are kept. Read the file afterwards: from then on it decides, for Publish too.', ' dépôts clonés. Les places déjà données sont gardées. Relisez ensuite le fichier : c’est lui qui décide, pour Publier aussi.') + (unread.length ? t('\n\nNot cloned, not read: ', '\n\nPas clonés, pas lus : ') + unread.join(', ') : ''), t('Write', 'Écrire'))) return { described: 0 };
        const n = await editTemplate(x => vaulttemplate.describe(x, refs, values, unread));
        await record?.('Vault template: place of ' + n + ' keys'); return { described: n };
      },
      // values from elsewhere compared with the vault: same, different or absent, never a value back
      vaultCompare: async ({ entries }) => {
        const list = (Array.isArray(entries) ? entries : []).slice(0, 2000).map(e => ({ ...(e.repo ? { repo: String(e.repo) } : { scope: String(e.scope || '') }), key: String(e.key || ''), env: String(e.env || ''), value: typeof e.value === 'string' ? e.value : String(e.value ?? '') }));
        for (const e of list) if (e.repo) starter.assertName(e.repo);
        return vaultfile.compareEntries(await unlock(), list);
      },
      // values that changed on their provider (a key rolled): replaced after a confirmation that names each key
      vaultUpdate: async ({ entries }) => {
        const list = (Array.isArray(entries) ? entries : []).slice(0, 500).map(e => ({ scope: String(e.scope || ''), key: String(e.key || ''), env: String(e.env || ''), value: typeof e.value === 'string' ? e.value : '', secret: e.secret === undefined ? undefined : !!e.secret }));
        const r = vaultfile.updateEntries(await unlock(), list);
        if (!r.updated.length) return { updated: [], same: r.same };
        const lines = r.updated.map(x => x.scope + ' · ' + x.key + ' · ' + x.env + (x.was === 'absent' ? t(' (new)', ' (nouvelle)') : t(' (replaced)', ' (remplacée)')));
        if (!await confirm(name + t(' wants to replace values of the vault', ' veut remplacer des valeurs du coffre') + ': ' + r.updated.length, lines.slice(0, 14).join('\n') + (lines.length > 14 ? '\n…' : '') + t('\n\nThe old values are kept in the backups of the vault.', '\n\nLes anciennes valeurs restent dans les sauvegardes du coffre.'), t('Replace', 'Remplacer'))) throw Error(t('The user refused.', 'L’utilisateur a refusé.'));
        await saveVault(r.payload);
        await record?.('Vault: ' + r.updated.length + ' value(s) replaced by the plugin ' + plugin.id + ': ' + r.updated.map(x => x.scope + '/' + x.key + '/' + x.env).join(', '));
        await push(false);
        return { updated: r.updated, same: r.same };
      },
      // the forge of a repository (GitHub, GitLab, Gitea, Forgejo), through Corral's own client: names of its CI keys, publishing from the vault, deleting, CI runs
      accountList: async ({repo}) => ({ profiles: await workAccounts.list(), target: await accountWhere(String(repo||'')).then(x=>({host:x.host,org:x.org,kind:x.kind,api:x.api})).catch(()=>null) }),
      accountAdd: async ({ repo }) => {
        const fw = await accountWhere(String(repo||''));
        if(!fw.org)throw Error('No organization/namespace configured');
        if(!await confirm(name+' · Add a work account?',fw.label+' · '+fw.api+' · '+fw.org,t('Continue','Continuer')))return false;
        const label=await accountPrompt('Account label');if(!label)return false;
        const gitName=await accountPrompt('Git commit author name');if(!gitName)return false;
        const gitEmail=await accountPrompt('Git commit author email');if(!gitEmail)return false;
        const token=await accountPrompt('Personal access token for '+fw.api,'',true);if(!token)return false;
        const p=await workAccounts.add(fw,{label,gitName,gitEmail},token);
        await record?.('Work account added: '+p.login+' · '+fw.host+'/'+fw.org);return p;
      },
      accountSelect: async ({ repo, id }) => {
        const fw=await accountWhere(String(repo||'')), p=id?(await workAccountById(String(id))).p:null;
        if(!await confirm(name+' · Switch forge account?',fw.host+'/'+fw.org+' · '+(p?.login||'Primary account'),t('Switch','Changer'))) return false;
        await workAccounts.select(fw,id?String(id):'');forge.forgetKeys?.(fw);forgeCache.at=0;organizationCache.clear();
        await record?.('Forge account switched: '+fw.host+'/'+fw.org+' · '+(p?.login||'primary'));return true;
      },
      accountRotate: async ({ id }) => {
        const {p,fw}=await workAccountById(String(id));if(!await confirm(name+' · Replace stored token?',p.login+' · '+fw.api,t('Replace','Remplacer')))return false;
        const token=await accountPrompt('New token for '+p.login+' on '+fw.api,'',true);if(!token)return false;
        const ok=await workAccounts.rotate(p.id,fw,token);organizationCache.clear();forgeCache.at=0;return ok;
      },
      accountRemove: async ({ id }) => {
        const {p}=await workAccountById(String(id));if(!await confirm(name+' · Forget work account?',p.login+' · '+p.target.host+'/'+p.target.org+' (local only; token is not revoked on the forge)',t('Remove','Retirer')))return false;
        await workAccounts.remove(p.id);forgeCache.at=0;organizationCache.clear();return true;
      },
      accountCheck: async ({ repo,id }) => {
        const fw=await accountWhere(String(repo||'')), {c,login,source}=await accountActor(fw,id?String(id):'');
        let permissions=null, warning='';
        if(repo){try{const remote=(await forgeOf(String(repo))).remote;const r=await c.send(organization.routes(fw).project(remote.repo)); permissions=r.permissions||null;}catch(e){warning=e.message;}}
        let quota=null;if(fw.kind==='github'){try{const q=await c.send('/rate_limit'); quota=q?.resources?.core||null;}catch(e){warning=[warning,e.message].filter(Boolean).join(' · ');}}
        return {login,source,host:fw.host,org:fw.org,permissions,quota,warning};
      },
      accountGit: async ({ repo,id,operation }) => accountGit(String(repo||''),String(id||''),String(operation||''),(message,detail)=>confirm(name+' · '+message,detail,t('Continue','Continuer'))),
      organizationOverview: async ({ repo,names,refresh }) => {
        const {fw,matching,skipped}=await orgScope(String(repo||''),names);
        const auth=await forge.token(fw);
        if(!auth)throw Error('Connect a forge account first');
        const key=require('node:crypto').createHash('sha256').update(JSON.stringify([where?.workspace,fw.api,fw.org,fw.kind,auth.token,matching,skipped])).digest('hex');
        const cached=organizationCache.get(key);
        if(!refresh&&cached&&Date.now()-cached.at<60000)return cached.value;
        const c=await forge.client(fw,auth);
        const result=await organization.overview(fw,c,matching);
        const value={...result,host:fw.host,org:fw.org,kind:fw.kind,source:c.source,skipped,partial:result.incomplete||!!skipped.length};
        organizationCache.set(key,{at:Date.now(),value});while(organizationCache.size>16)organizationCache.delete(organizationCache.keys().next().value);
        return value;
      },
      organizationTeam: async ({ repo,id }) => {const fw=await accountWhere(String(repo||''));return organization.teamOverview(fw,await forge.client(fw),String(id));},
      organizationChange: async ({ repo,change }) => {
        const fw=await accountWhere(String(repo||'')), c=await forge.client(fw);
        const actor=await c.call('/user');
        const op={action:String(change?.action||''),user:String(change?.user||''),role:String(change?.role||''),team:String(change?.team||'')};
        if(!await confirm(name+' · Change membership on '+fw.host+'?',fw.org+' · '+(actor.login||actor.username)+' · '+op.action+' '+op.user+' '+op.role+(op.team?' · team '+op.team:''),t('Apply','Appliquer')))return false;
        await organization.change(fw,c,op);organizationCache.clear();
        await record?.('Organization membership: '+fw.host+'/'+fw.org+' · '+op.action+' '+op.user+(op.team?' · team '+op.team:''));return true;
      },
      forgeInfo: async ({ repo }) => {
        const { remote, fw } = await forgeOf(String(repo));
        const reach = await orgReach(String(repo));
        const settings = fw.kind === 'gitlab' ? fw.web + '/' + remote.org + '/' + remote.repo + '/-/settings/ci_cd' : fw.kind === 'github' ? fw.web + '/' + remote.org + '/' + remote.repo + '/settings/secrets/actions' : fw.web + '/' + remote.org + '/' + remote.repo + '/settings/actions/secrets';
        return { kind: fw.kind, label: fw.label, host: remote.host, org: remote.org, repo: remote.repo, web: fw.web + '/' + remote.org + '/' + remote.repo, settings, environments: fw.forge.supports('environments') || ['gitea', 'forgejo'].includes(fw.kind), orgLevel: reach.allowed, orgWhy: reach.why || '', caps: [...fw.forge.caps] };
      },
      forgeKeys: async ({ repo, maxAge }) => { const { remote, fw } = await forgeOf(String(repo)); return { kind: fw.kind, label: fw.label, ...(await forge.ciKeys(remote, { maxAge: Math.min(Number(maxAge) || 0, 3600) })) }; },
      forgePublish: async ({ repo, env, keys, purpose }) => {
        if (!environments.ids().includes(env)) throw Error('forge.publish: env ' + environments.ids().join(', '));
        const only = [].concat(keys || []).map(String).filter(k => /^[A-Za-z_][A-Za-z0-9_]*$/.test(k));
        if (!only.length) return { sent: [], empty: [], failed: [] };
        const { remote, fw } = await forgeOf(String(repo));
        const planned = await vaultPlanOf(String(repo), env);
        const entries = planned.entries.filter(e => only.includes(e.key) && (fw.kind !== 'github' || e.referenced));
        // one place, two values: said, never settled by the order of the publications
        const undecided = planned.conflicts.filter(c => only.includes(c.key) && (fw.kind !== 'github' || c.referenced)).map(c => ({ key: c.key, why: t('two values for one place (', 'deux valeurs pour une seule place (') + placeLabel(fw, { level: 'repository' }) + t('): choose one in Vault and forge', ') : choisissez-en une dans Coffre et forge') }));
        const empty = only.filter(k => !entries.some(e => e.key === k) && !undecided.some(c => c.key === k));
        if (!entries.length) return { sent: [], empty, failed: undecided };
        if (!await confirm(name + t(' wants to send ', ' veut envoyer ') + entries.length + t(' value(s) of the vault to ', ' valeur(s) du coffre vers ') + fw.label + ' (' + remote.org + '/' + remote.repo + ' · ' + env + ')', (purpose ? String(purpose).slice(0, 300) + '\n\n' : '') + entries.map(e => e.key + ' → ' + placeLabel(fw, e, env) + (e.dependabot ? ' + Dependabot' : '')).join('\n') + t('\n\nThe values go straight from the vault to the forge: the plugin never sees them.', '\n\nLes valeurs vont directement du coffre à la forge : le plugin ne les voit jamais.'), t('Send', 'Envoyer'))) return { sent: [], empty, failed: entries.map(e => ({ key: e.key, why: t('not confirmed', 'non confirmé') })) };
        try {
          const sent = await forge.publish(remote, entries, env);
          await record?.('Vault: ' + entries.length + ' entries of ' + repo + ' (' + env + ') sent to ' + fw.label + ' for the plugin ' + plugin.id);
          await tidyPlaces(remote, fw, String(repo), entries.map(e => e.key)).catch(e => post({ type: 'toast', tone: 'warn', text: e.message }));
          return { sent: [...new Set(sent.map(r => r.key))], notes: sent.filter(r => r.note).map(r => r.key + ': ' + r.note), empty, failed: undecided };
        } catch (e) { return { sent: [], empty, failed: entries.map(x => ({ key: x.key, why: e.message })) }; }
      },
      forgeRemove: async ({ entries }) => {
        const list = (Array.isArray(entries) ? entries : []).slice(0, 200).map(e => ({ repo: String(e.repo || ''), level: String(e.level || ''), environment: String(e.environment || ''), key: String(e.key || ''), kind: e.kind === 'variable' ? 'variable' : 'secret' }));
        for (const e of list) starter.assertName(e.repo);
        const refused = list.filter(e => e.level === 'organization' || !['repository', 'environment', 'dependabot'].includes(e.level));
        const todo = list.filter(e => !refused.includes(e));
        if (!todo.length) return { removed: [], failed: refused.map(e => ({ ...e, why: t('the organization level is not deleted from here', 'le niveau organisation n’est pas supprimé d’ici') })) };
        const lines = todo.map(e => e.repo + ' · ' + e.key + ' · ' + (e.level === 'environment' ? t('environment ', 'environnement ') + e.environment : e.level));
        if (!await confirm(name + t(' wants to delete ', ' veut supprimer ') + todo.length + t(' secret(s) or variable(s) from the forge', ' secret(s) ou variable(s) de la forge'), lines.slice(0, 20).join('\n') + (lines.length > 20 ? '\n…' : '') + t('\n\nA deleted secret cannot be read back: the vault keeps its value when it has one.', '\n\nUn secret supprimé ne peut pas être relu : le coffre garde sa valeur s’il en a une.'), t('Delete', 'Supprimer'))) return { removed: [], failed: [] };
        const removed = [], failed = [...refused.map(e => ({ ...e, why: 'organization' }))];
        for (const e of todo) {
          try { const { remote } = await forgeOf(e.repo); await forge.ciRemove(remote, e); removed.push(e); } catch (err) { failed.push({ ...e, why: err.message }); }
        }
        if (removed.length) await record?.('Forge: ' + removed.length + ' CI key(s) deleted by the plugin ' + plugin.id + ': ' + removed.map(e => e.repo + '/' + e.key).join(', '));
        return { removed, failed };
      },
      // the template, the vault and the forge side by side, without any value (core/vaulttemplate.cjs)
      forgeCheck: async ({ repo, maxAge }) => {
        starter.assertName(repo); const v = await vaultReview(String(repo), { maxAge: Math.min(Number(maxAge) || 0, 3600) });
        if (!v) return { governed: false };
        return { governed: true, kind: v.fw.kind, label: v.fw.label, at: v.found.at, problems: v.found.problems || [], rows: v.rows, org: { allowed: v.governed.org, why: v.governed.reach.why || '' } };
      },
      /**
       * The forge brought to the template: one confirmation that names everything, then what is missing or different sent
       * from the vault, and what is out of place deleted. keys: these ones only. reset: all but the exceptions deleted first,
       * after the name of the repository is typed.
       */
      forgeApply: async ({ repo, keys, reset }) => {
        starter.assertName(repo); const v = await vaultReview(String(repo)); if (!v) throw Error(t('The template of the vault gives no place yet.', 'Le modèle du coffre ne donne encore aucune place.'));
        if (v.found.problems?.length) throw Error(t('The forge was not read completely, nothing is changed: ', 'La forge n’a pas été lue en entier, rien n’est changé : ') + v.found.problems.slice(0, 2).join('; '));
        const s = vaulttemplate.steps(v.rows, { keys: Array.isArray(keys) && keys.length ? keys.map(String) : null, reset: !!reset }), empty = { sent: [], removed: [], failed: [], fill: s.fill, choose: s.choose, describe: s.describe };
        if (!s.send.length && !s.remove.length) return { ...empty, nothing: true };
        const label = e => e.key + ' · ' + (e.level === 'dependabot' ? 'Dependabot' : placeLabel(v.fw, e)), changes = s.send.filter(e => v.rows.find(r => r.key === e.key).cells.find(c => c.level === e.level && c.environment === e.environment && c.state !== 'extra').state !== 'ok'), again = s.send.length - changes.length;
        // when only secrets already in place would be sent again, that is what is said
        const lost = s.remove.filter(e => e.lost), some = (list, n) => list.slice(0, n).map(e => '  ' + label(e) + (e.lost ? t('  (not in the vault: lost)', '  (absente du coffre : perdue)') : '')).join('\n') + (list.length > n ? '\n  … +' + (list.length - n) : '');
        const detail = [reset ? t('Everything but the exceptions is deleted, then sent again from the vault. A pipeline that starts meanwhile can fail.', 'Tout est supprimé sauf les exceptions, puis renvoyé depuis le coffre. Un pipeline qui démarre pendant ce temps peut échouer.') : '',
          reset ? t('Deleted: ', 'Supprimées : ') + s.remove.length + (lost.length ? '\n' + some(lost, 20) : '') : s.remove.length ? t('Deleted, out of place or not in the template:', 'Supprimées, mal placées ou absentes du modèle :') + '\n' + some([...lost, ...s.remove.filter(e => !e.lost)], 20) : '',
          reset ? t('Sent: ', 'Envoyées : ') + s.send.length : changes.length ? t('Sent, missing or different:', 'Envoyées, manquantes ou différentes :') + '\n' + some(changes, 20) : '',
          !reset && again ? again + t(' secret(s) already there, sent again: a forge does not let them be compared.', ' secret(s) déjà en place, renvoyé(s) : une forge ne permet pas de les comparer.') : '',
          s.fill.length ? t('Left alone, no value in the vault: ', 'Laissées telles quelles, sans valeur dans le coffre : ') + s.fill.join(', ') : '',
          s.choose.length ? t('Left alone, several values for one place: ', 'Laissées telles quelles, plusieurs valeurs pour une place : ') + s.choose.join(', ') : ''].filter(Boolean).join('\n\n');
        if (!await confirm((reset ? t('Rebuild the keys of ', 'Reconstruire les clés de ') : t('Bring to the template: ', 'Remettre au modèle : ')) + v.remote.org + '/' + v.remote.repo + ' ?', detail.slice(0, 3900), reset ? t('Continue', 'Continuer') : t('Apply', 'Appliquer'))) return { ...empty, refused: true };
        if (reset) { const typed = await vscode.window.showInputBox({ title: t('Rebuild the keys of ', 'Reconstruire les clés de ') + v.remote.repo, prompt: t('Type the name of the repository to confirm: ', 'Tapez le nom du dépôt pour confirmer : ') + v.remote.repo, ignoreFocusOut: true }); if (typed !== v.remote.repo) return { ...empty, refused: true }; }
        const sent = [], removed = [], failed = [], ref = e => ({ key: e.key, level: e.level, environment: e.environment, kind: e.kind });
        const wipe = async list => { for (const e of list) try { await forge.ciRemove(v.remote, e); removed.push(ref(e)); } catch (err) { if (err.status !== 404) failed.push({ ...ref(e), why: err.message }); else removed.push(ref(e)); } };
        if (reset) await wipe(s.remove);
        const plans = {}; for (const env of new Set(s.send.map(e => e.env))) plans[env] = vaulttemplate.plan({ ...v.governed, env }).entries;
        for (const [env, planned] of Object.entries(plans)) for (const e of planned) {
          const mine = s.send.filter(x => x.key === e.key && x.env === env && (x.level === e.level && (x.environment || '') === (e.environment || '') || (x.level === 'dependabot' && e.dependabot))); if (!mine.length) continue;
          // one at a time: a value the forge refuses does not hold back the others
          try { await forge.publish(v.remote, [e], env); sent.push(...mine.map(ref)); } catch (err) { failed.push(...mine.map(x => ({ ...ref(x), why: err.message }))); }
        }
        // a copy out of place goes only once its key is where it belongs
        if (!reset) await wipe(s.remove.filter(e => !failed.some(f => f.key === e.key)));
        await record?.('Vault template: ' + v.remote.org + '/' + v.remote.repo + (reset ? ' rebuilt' : ' aligned') + ', ' + sent.length + ' sent, ' + removed.length + ' deleted' + (failed.length ? ', ' + failed.length + ' failed' : ''));
        return { ...empty, sent, removed, failed };
      },
      forgeCall: async ({ repo, route, method, body }) => { const { remote } = await forgeOf(String(repo)); return forge.ciCall(remote, String(route || ''), { method: String(method || 'GET').toUpperCase(), body }); },
      // names only (never a value): every scope, its keys, their environments, what is still to fill
      vaultEnvironments: async () => environments.list(),
      vaultInventory: async () => vaultfile.inventory(await unlock()),
      // keys to fill, without values (a template): what already has a value is never touched
      vaultDeclare: async ({ entries }) => {
        const list = (Array.isArray(entries) ? entries : []).slice(0, 2000).map(e => ({ scope: String(e.scope || ''), key: String(e.key || ''), envs: Array.isArray(e.envs) ? e.envs.map(String) : [], secret: e.secret === undefined ? undefined : !!e.secret, note: e.note ? String(e.note) : '', url: e.url ? String(e.url) : '' }));
        const payload = await unlock();
        const r = vaultfile.declareEntries(payload, list);
        if (!r.added.length) return { added: [] };
        const sample = r.added.slice(0, 12).map(a => a.scope + ' · ' + a.key + ' (' + a.envs.join(', ') + ')').join('\n') + (r.added.length > 12 ? '\n…' : '');
        if (!await confirm(name + t(' wants to add ', ' veut ajouter ') + r.added.length + t(' key(s) to fill to the vault (no value: you fill them in)', ' clé(s) à remplir au coffre (sans valeur : vous les remplissez)'), sample, t('Add', 'Ajouter'))) throw Error(t('The user refused.', 'L’utilisateur a refusé.'));
        await saveVault(r.payload);
        await record?.('Vault: ' + r.added.length + ' key(s) to fill declared by the plugin ' + plugin.id);
        await push(false);
        return { added: r.added };
      },
      // values typed in a form of the plugin: written only where the vault has none, an empty one waits as "to fill"
      vaultFill: async ({ entries }) => {
        const list = (Array.isArray(entries) ? entries : []).slice(0, 500).map(e => ({ scope: String(e.scope || ''), key: String(e.key || ''), env: String(e.env || ''), value: typeof e.value === 'string' ? e.value : '', secret: e.secret === undefined ? undefined : !!e.secret, note: e.note ? String(e.note) : '', url: e.url ? String(e.url) : '', ...(e.from && typeof e.from === 'object' ? { from: { scope: String(e.from.scope || ''), key: String(e.from.key || ''), env: String(e.from.env || '') } } : {}) }));
        const r = vaultfile.fillEntries(await unlock(), list);
        if (!r.set.length && !r.pending.length) return { set: [], pending: [], kept: r.kept, copied: [], missing: r.missing };
        const from = x => r.copied.find(c => c.scope === x.scope && c.key === x.key && c.env === x.env)?.from;
        const lines = [...r.set.map(x => x.scope + ' · ' + x.key + ' · ' + x.env + (from(x) ? t(' (copied from ', ' (copiée de ') + from(x).key + ' · ' + from(x).scope + ' · ' + from(x).env + ')' : t(' (value)', ' (valeur)'))), ...r.pending.map(x => x.scope + ' · ' + x.key + ' · ' + x.env + t(' (to fill)', ' (à remplir)'))];
        if (!await confirm(name + t(' wants to write to the vault', ' veut écrire dans le coffre') + ': ' + r.set.length + t(' value(s), ', ' valeur(s), ') + r.pending.length + t(' key(s) to fill', ' clé(s) à remplir'), lines.slice(0, 14).join('\n') + (lines.length > 14 ? '\n…' : '') + (r.kept.length ? '\n\n' + r.kept.length + t(' value(s) already there are kept.', ' valeur(s) déjà présente(s) gardée(s).') : ''), t('Write', 'Écrire'))) throw Error(t('The user refused.', 'L’utilisateur a refusé.'));
        await saveVault(r.payload);
        await record?.('Vault: ' + r.set.length + ' value(s) and ' + r.pending.length + ' key(s) to fill written by the plugin ' + plugin.id);
        await push(false);
        return { set: r.set, pending: r.pending, kept: r.kept, copied: r.copied.map(c => ({ scope: c.scope, key: c.key, env: c.env, from: c.from })), missing: r.missing };
      },
      // no value on purpose: written in the vault, for every screen and plugin; on false, a value is expected again
      vaultUndefine: async ({ entries, on }) => {
        const list = (Array.isArray(entries) ? entries : []).slice(0, 500).map(e => ({ scope: String(e.scope || ''), key: String(e.key || ''), env: String(e.env || ''), secret: e.secret === undefined ? undefined : !!e.secret, note: e.note ? String(e.note) : '', url: e.url ? String(e.url) : '' }));
        const r = vaultfile.markNone(await unlock(), list, on !== false);
        if (!r.changed.length) return { changed: [], kept: r.kept };
        const lines = r.changed.map(x => x.scope + ' · ' + x.key + ' · ' + x.env);
        if (!await confirm(on === false ? t('Expect a value again?', 'Attendre de nouveau une valeur ?') : t('Leave without a value, on purpose?', 'Laisser sans valeur, volontairement ?'), lines.slice(0, 14).join('\n') + (lines.length > 14 ? '\n…' : '') + (on === false ? '' : t('\n\nNobody asks for it any more there: neither Vault and forge, nor a release. Written in the vault; a value given later takes this mark away.', '\n\nPlus personne ne la demande à cet endroit : ni Coffre et forge, ni une release. Écrit dans le coffre ; une valeur donnée plus tard retire cette marque.')), t('Write', 'Écrire'))) return { changed: [], kept: r.kept, refused: true };
        await saveVault(r.payload);
        await record?.('Vault: ' + lines.join(', ') + (on === false ? ' expected again' : ' left undefined') + ' (' + plugin.id + ')');
        await push(false);
        return { changed: r.changed, kept: r.kept };
      },
      vaultKeys: async ({ repo }) => { starter.assertName(repo); const payload = await unlock(); const keys = {}; for (const e of environments.ids()) for (const r of vaultfile.resolve(payload, repo, e)) (keys[r.key] ||= { secret: !!r.secret, envs: [] }).envs.push(e); return keys; },
      // the map of the ecosystem (repos.deps.txt checked against repos.txt): nodes, waves, links, forge addresses
      ecosystem: async () => {
        const w = needStarter();
        const deps = await starter.readText(path.join(w.starter, ecosystem.FILE));
        if (deps === null) throw Error(t('No repos.deps.txt yet: corral ecosystem writes a first one.', 'Pas encore de repos.deps.txt : corral ecosystem en écrit un premier.'));
        const env = settings();
        const m = ecosystem.model(deps, (await starter.readText(w.repos)) || '', { web: 'https://' + (env.CORRAL_HOST || 'github.com'), org: env.CORRAL_ORG || '' });
        const dirs = Object.fromEntries((await pluginFleet()).map(r => [r.name, { dir: r.dir, cloned: r.cloned }]));
        return { ...m, nodes: m.nodes.map(n => ({ ...n, dir: dirs[n.name]?.dir || null, cloned: !!dirs[n.name]?.cloned })) };
      },
      // the release state of a repository: latest version, commits since, the advised bump and the next versions
      releaseInfo: async ({ repo }) => repotools.releaseInfo(repoDir(String(repo)), { published: publishedCache.get(repoDir(String(repo))) }),
      run: async ({ line }) => { const lines = []; await executeNow(String(line), (x, tone) => { lines.push(x); out(x, tone); }); return lines; },
      storageGet: async ({ key }) => { const data = await fs.readFile(path.join(needStarter().out, 'state', 'plugins', plugin.id + '.json'), 'utf8').then(JSON.parse).catch(() => ({})); return data[key] ?? null; },
      storageSet: async ({ key, value }) => { const file = path.join(needStarter().out, 'state', 'plugins', plugin.id + '.json'); const data = await fs.readFile(file, 'utf8').then(JSON.parse).catch(() => ({})); data[key] = value; await fs.mkdir(path.dirname(file), { recursive: true }); await fs.writeFile(file, JSON.stringify(data, null, 2)); return true; },
    };
  }
  /** What the Plugins screen shows, in the language of VS Code when the manifest has it ("l10n": { "fr": { name, description, commands: { id: { title, description, args: { id: label } } } } }). */
  // a choice written `dev, staging, prod` in a manifest offers the environments of this vault
  const pluginView = p => {
    const l = (fr() ? p.manifest?.l10n?.fr : p.manifest?.l10n?.en) || {};
    const commands = (p.manifest?.contributes?.commands || []).map(c => { const lc = l.commands?.[c.id] || {}; return { ...c, title: lc.title || c.title, description: lc.description || c.description, args: (c.args || []).map(a => ({ ...a, label: lc.args?.[a.id] || a.label, ...(String(a.options) === 'dev,staging,prod' ? { options: environments.ids() } : {}) })) }; });
    const actions = p.state === 'enabled' ? (p.manifest?.contributes?.actions || []).map(a => ({ ...a, title: l.actions?.[a.id] || a.title, command: commands.find(c => c.id === a.command) || null })).filter(a => a.command) : [];
    return { actions, id: p.id, name: l.name || p.manifest?.name || p.id, version: p.manifest?.version || '', description: l.description || p.manifest?.description || '', author: p.manifest?.author || '', origin: p.origin, state: p.state, why: p.why || '', problems: p.problems, permissions: p.manifest?.permissions || [], commands, source: p.locked?.source || null, dir: p.dir };
  };
  async function postPlugins() { post({ type: 'plugins', items: (await pluginList()).map(pluginView), lock: !!where }); }
  const PERMISSION_TEXT = () => ({ process: t('run programs and open terminals', 'lancer des programmes et ouvrir des terminaux'), network: t('reach the network', 'accéder au réseau'), files: t('read and write files of the workspace', 'lire et écrire des fichiers de l’espace de travail'), corral: t('run corral commands', 'lancer des commandes corral'), connectors: t('use the connectors of the fleet', 'utiliser les connecteurs de la flotte'), vault: t('read values of the vault (asked each time)', 'lire des valeurs du coffre (demandé à chaque fois)'), forge: t('use the forge of the fleet: names of the CI secrets and variables, publishing from the vault and deleting (asked each time), CI runs', 'utiliser la forge de la flotte : noms des secrets et variables de la CI, publication depuis le coffre et suppression (demandé à chaque fois), exécutions de la CI'), secrets: t('keep its own secrets in VS Code', 'garder ses propres secrets dans VS Code'), accounts: t('manage authenticated work accounts and local Git identity (confirmed)', 'gérer les comptes de travail authentifiés et l’identité Git locale (confirmation)'), terminals: t('read the terminals open in VS Code, and type in them (from a phone: agreed on the computer first)', 'lire les terminaux ouverts dans VS Code, et y taper (depuis un téléphone : accord donné d’abord sur l’ordinateur)'), organization: t('read organization members and work; change memberships after confirmation', 'lire les membres et travaux de l’organisation ; modifier les adhésions après confirmation') });

  // ---- the public repository of the plugins (corral.plugins) -----------------------------------------------------------
  /** A repository of the forge, looked up by name when the forge is connected (exists: null when it cannot be checked). */
  async function forgeLookup(name) {
    const out = { exists: null, url: '', label: '', org: '', private: false };
    try {
      const fw = await forge.describe();
      out.label = fw.label; out.org = fw.org;
      if (forgeCache.value?.state === 'connected' && fw.org) {
        const hit = (await forge.listRepos(fw)).find(r => r.name.toLowerCase() === name.toLowerCase());
        out.exists = !!hit; out.url = hit?.url || ''; out.private = !!hit?.private;
      }
    } catch (e) { out.error = e.message; }
    return out;
  }
  const pluginsRepoName = () => settings().CORRAL_PLUGINS_REPO;
  /** The plugins to publish (built-in and of the starter, valid ones), the clone, the forge and what would change. */
  async function pluginsRepoState() {
    needStarter();
    const name = pluginsRepoName();
    await scanFleet();
    const row = fleet.find(r => r.name === name);
    const list = (await pluginList()).filter(p => p.state !== 'invalid' && p.manifest);
    const dir = repoDir(name);
    const plan = row?.cloned ? await plugins.publishPlan(list, dir) : null;
    const published = Object.fromEntries((plan?.previous?.plugins || []).map(x => [x.id, x.version]));
    return { name, listed: !!row, cloned: !!row?.cloned, forge: await forgeLookup(name), plugins: list.map(p => ({ id: p.id, version: p.manifest.version, origin: p.origin, published: published[p.id] || '' })), changes: plan ? plan.add.length + plan.update.length + plan.remove.length : null, stale: plan?.stale || [], updated: plan?.previous?.updated || '' };
  }

  // ---- where to get a key ---------------------------------------------------------------------------------------------
  const lang = () => (fr() ? 'fr' : 'en');
  /** The keys of corral.env with the place where to get each one (data/where-to-get.json). */
  function envRows() {
    const fw = forgeCache.value || {};
    const clean = new Map(envfile.cleanup(envText, { derived }).map(x => [x.key, x]));
    return envfile.state(envText, process.env, derived).map(r => {
      let get = whereToGet('env', r.key, { lang: lang() });
      if (get?.forge) get = whereToGet('forge', fw.kind || 'github', { host: fw.host, lang: lang() });
      const c = clean.get(r.key);
      return { ...r, get, ...(r.retired ? { retired: L10(r.retired) } : {}), ...(c ? { clean: c.kind, cleanWhy: L10(c.why) } : {}) };
    });
  }

  // ---- connectors ------------------------------------------------------------------------------------------------------
  const CONNECTORS = 'corral.connectors.json';
  async function connectorConfig() { return where ? await fs.readFile(path.join(where.starter, CONNECTORS), 'utf8').then(JSON.parse).catch(() => ({ connectors: {} })) : { connectors: {} }; }
  async function connectorSecrets(c) { const out = {}; for (const f of c.fields.filter(x => x.secret)) out[f.id] = (await context.secrets.get('corral.connector.' + c.id + '.' + f.id)) || ''; return out; }
  const L10 = x => (x && typeof x === 'object' ? (fr() ? x.fr : x.en) || x.en : x);
  async function postConnectors() {
    const conf = (await connectorConfig()).connectors || {};
    const items = [];
    for (const c of connectors.CATALOG) {
      const cfg = conf[c.id] || null;
      const sec = await connectorSecrets(c);
      items.push({ id: c.id, kind: c.kind, category: c.category, name: L10(c.name), hosting: c.hosting, url: c.url, about: L10(c.about), configured: c.kind === 'forge' ? forgeCache.value?.state === 'connected' : !!cfg, cfg: cfg || {}, secrets: Object.fromEntries(Object.entries(sec).map(([k, v]) => [k, !!v])),
        get: whereToGet('connectors', c.id, { lang: lang() }), links: Object.fromEntries(Object.keys(require('./core/sources.cjs').DATA.connectors || {}).filter(k => k.startsWith(c.id + '.')).map(k => [k.slice(c.id.length + 1), whereToGet('connectors', k, { lang: lang() })])), guide: c.guide ? (c.guide[lang()] || c.guide.en) : [], fields: c.fields.map(f => ({ ...f, label: L10(f.label), help: whereToGet('connectors', c.id + '.field.' + f.id, { lang: lang() }) })), actions: (c.actions || []).map(a => ({ ...a, label: L10(a.label), args: (a.args || []).map(x => ({ ...x, label: L10(x.label) })) })), forge: c.kind === 'forge' ? forgeCache.value : undefined });
    }
    post({ type: 'connectors', items, more: connectors.MORE, presets: connectors.S3_PRESETS, repos: fleet.filter(r => r.cloned).map(r => r.name) });
  }
  async function connectorRun(id, action, args, out) {
    const c = connectors.CATALOG.find(x => x.id === id);
    if (!c) throw Error('?');
    const cfg = (await connectorConfig()).connectors?.[id];
    if (!cfg) throw Error(L10(c.name) + t(': configure it first.', ' : configurez-le d’abord.'));
    const history = action === 'push-history' ? context.workspaceState.get('corral:activity', []).slice(0, 500).map(r => ({ at: new Date(r.at).toISOString(), text: path.basename(r.root || '') + ' ' + r.operation })) : [];
    return connectors.run(id, action, { cfg, secret: await connectorSecrets(c), outRoot: needStarter().out, args, history, workspace: path.basename(where.workspace), out });
  }

  // ---- the assistant -------------------------------------------------------------------------------------------------
  let aiThread = [];
  let aiView = [];
  let aiRunning = false;
  async function aiSettings() {
    const ai = where ? await fs.readFile(path.join(where.starter, 'corral.ai.json'), 'utf8').then(JSON.parse).catch(() => null) : null;
    return assistant.settings({ env: settings(), ai, secret: async provider => (await context.secrets.get('corral.ai.' + provider)) || '' });
  }
  async function skillRoots(repoDirSel) {
    const roots = [];
    if (where) roots.push({ dir: where.starter, scope: path.basename(where.starter) });
    await scanFleet();
    for (const r of fleet.filter(x => x.cloned)) roots.push({ dir: r.dir, scope: r.name });
    if (repoDirSel && !roots.some(r => r.dir === repoDirSel)) roots.push({ dir: repoDirSel, scope: path.basename(repoDirSel) });
    return roots;
  }
  async function aiState() {
    const s = await aiSettings();
    return { type: 'ai:state', keyGet: whereToGet('ai', s.provider, { lang: lang() }), provider: s.provider, label: s.label, model: s.model, models: s.models, hasKey: !!s.key, keySource: s.keySource, keyName: s.keyName, providers: Object.entries(assistant.PROVIDERS).map(([id, p]) => ({ id, label: p.label })), skills: (await skills.discover(await skillRoots(), cfg().get('skillFolders') || [])).map(x => ({ name: x.name, description: x.description, scope: x.scope, file: x.file })), view: aiView, running: aiRunning };
  }
  function systemPrompt({ repo, withContext, skillList }) {
    const lines = [
      t('You are the assistant of Corral, a VS Code extension that manages a fleet of git repositories (repos.txt), their configuration (corral.env), secrets (vault), conformity, branches, pipelines, releases and documents.', 'Tu es l’assistant de Corral, une extension VS Code qui gère une flotte de dépôts git (repos.txt), leur configuration (corral.env), leurs secrets (coffre), leur conformité, branches, pipelines, versions et documents.'),
      t('Answer in the language of the user. Act through the tools: run Corral commands rather than describing them; read files before stating what they contain. A command that changes something is confirmed by the user: say what you are about to do and why. Never ask for a secret value and never write one in a command.', 'Réponds dans la langue de l’utilisateur. Agis avec les outils : lance les commandes Corral plutôt que de les décrire ; lis les fichiers avant d’affirmer ce qu’ils contiennent. Une commande qui modifie quelque chose est confirmée par l’utilisateur : dis ce que tu vas faire et pourquoi. Ne demande jamais une valeur secrète et n’en écris jamais dans une commande.'),
    ];
    if (withContext && where) {
      lines.push('', '# Workspace', 'starter: ' + where.starter, 'workspace: ' + where.workspace, 'repositories (' + fleet.length + '): ' + fleet.map(r => r.name + (r.enabled ? '' : ' (disabled)') + (r.cloned ? ' [' + (r.branch || '?') + (r.changes ? ', ' + r.changes + ' changes' : '') + (r.behind ? ', behind ' + r.behind : '') + ']' : ' (not cloned)')).join('; '));
      if (repo) lines.push('current repository: ' + path.basename(repo));
      lines.push('', '# Corral commands (tool corral, without the word corral)', ...cli.COMMANDS.map(c => c.words.join(' ') + (c.use ? ' ' + c.use : '') + ': ' + c.en));
    }
    if (skillList.length) lines.push('', '# Skills (load one with use_skill before doing what it covers)', ...skillList.map(x => '- ' + x.name + ' (' + x.scope + '): ' + x.description));
    return lines.join('\n');
  }
  async function aiTools(repoDirSel, out) {
    const list = await skills.discover(await skillRoots(repoDirSel), cfg().get('skillFolders') || []);
    const repoOfName = name => { const r = fleet.find(x => x.name === name || x.dir === name); if (!r?.cloned) throw Error(t('Unknown or not cloned repository: ', 'Dépôt inconnu ou non cloné : ') + name); return r.dir; };
    return {
      list,
      tools: {
        corral: async ({ line }) => {
          const l = String(line || '').trim().replace(/^corral\s+/, '');
          if (!assistant.readOnly(l) && !await confirm(t('The assistant wants to run: corral ', 'L’assistant veut lancer : corral ') + l, t('Run it only if it is what you asked for.', 'Ne la lancez que si c’est ce que vous avez demandé.'), t('Run', 'Lancer'))) return t('The user refused this command.', 'L’utilisateur a refusé cette commande.');
          const lines = [];
          await executeNow(l, (x, tone) => { lines.push((tone === 'bad' ? '[error] ' : '') + x); out?.(x, tone); });
          return lines.join('\n') || '(no output)';
        },
        read_file: async ({ path: p }) => { const f = inWorkspace(p); const st = await fs.stat(f); if (st.size > 200 * 1024) throw Error('file larger than 200 KB'); return fs.readFile(f, 'utf8'); },
        list_files: async ({ repo, folder }) => (await runProcess(gitPath(), ['ls-files', '--', ...(folder ? [folder] : [])], { cwd: repoOfName(repo), timeout: 30000 })).split('\n').slice(0, 800).join('\n'),
        search: async ({ repo, text }) => (await runProcess(gitPath(), ['grep', '-n', '-I', '-F', '-e', String(text), '--'], { cwd: repoOfName(repo), timeout: 30000 }).catch(e => (/exit code 1|status 1/i.test(e.message) ? '' : Promise.reject(e)))).split('\n').slice(0, 300).join('\n') || '(nothing found)',
        use_skill: async ({ name }) => { const sk = list.find(x => x.name === name); if (!sk) throw Error('Unknown skill: ' + name); return fs.readFile(sk.file, 'utf8'); },
      },
    };
  }
  /** One question: attachments read now (text, at most 200 KB each), the turn run, the screen kept up to date. */
  async function aiSend({ text, attachments = [], repo, withContext = true }) {
    if (aiRunning) throw Error(t('The assistant is still answering.', 'L’assistant répond encore.'));
    aiRunning = true;
    try {
      const s = await aiSettings();
      await scanFleet();
      const parts = [String(text || '').trim()];
      for (const a of attachments.slice(0, 12)) {
        const file = path.isAbsolute(a.path) ? a.path : inWorkspace(a.path);
        const st = await fs.stat(file).catch(() => null);
        if (!st?.isFile()) continue;
        const shown = where && !path.relative(where.workspace, file).startsWith('..') ? path.relative(where.workspace, file) : path.basename(file);
        if (st.size > 200 * 1024) { parts.push(t('Attached (too large, not included): ', 'Joint (trop gros, non inclus) : ') + shown); continue; }
        const body = await fs.readFile(file, 'utf8');
        if (/\u0000/.test(body)) { parts.push(t('Attached (binary, not included): ', 'Joint (binaire, non inclus) : ') + shown); continue; }
        parts.push(t('Attached file ', 'Fichier joint ') + shown + ':\n```\n' + envfileRedact(body) + '\n```');
      }
      const user = { role: 'user', text: parts.filter(Boolean).join('\n\n') };
      aiView.push({ role: 'user', text: String(text || ''), attachments: attachments.map(a => path.basename(a.path)) });
      post({ type: 'ai:view', view: aiView, running: true });
      const { tools, list } = await aiTools(repo, null);
      const system = systemPrompt({ repo, withContext, skillList: list });
      const added = await assistant.turn({ settings: s, system, thread: [...aiThread, user], tools, on: e => {
        if (e.type === 'text') aiView.push({ role: 'assistant', text: e.text });
        if (e.type === 'call') aiView.push({ role: 'tool', id: e.id, name: e.name, args: e.args, state: 'running' });
        if (e.type === 'result') { const v = aiView.find(x => x.role === 'tool' && x.id === e.id); if (v) { v.state = /^Error:/.test(e.content) ? 'bad' : 'ok'; v.result = e.content; } }
        post({ type: 'ai:view', view: aiView, running: true });
      } });
      aiThread.push(user, ...added);
      if (aiThread.length > 80) aiThread = aiThread.slice(-80);
    } catch (e) {
      aiView.push({ role: 'error', text: e.message });
      throw e;
    } finally {
      aiRunning = false;
      post({ type: 'ai:view', view: aiView, running: false });
    }
  }
  /** Secrets and e-mails are masked before a file leaves for a provider. */
  function envfileRedact(text) { return String(text).replace(/\b(?:ghp|gho|ghs|github_pat|xox[baprs]|sk|pk)[-_][A-Za-z0-9_-]{16,}/g, '[redacted]').replace(/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g, '[redacted key]'); }

  // ---- vault session --------------------------------------------------------------------------------------------------

  function arm() {
    if (!session) return;
    clearTimeout(session.timer);
    const minutes = Math.max(1, Number(cfg().get('vault.lockMinutes')) || 15);
    session.timer = setTimeout(() => { session = null; push(false); }, minutes * 60000);
  }

  async function askPassphrase(prompt) {
    return vscode.window.showInputBox({ prompt, password: true, ignoreFocusOut: true, validateInput: v => (v ? null : t('Required.', 'Obligatoire.')) });
  }

  /** Opens the vault (known passphrase first, else asked). Returns the payload. */
  async function unlock(interactive = true) {
    const w = needStarter();
    if (session) { arm(); return session.payload; }
    if (!await starter.exists(w.vault)) throw Error(t('No vault yet: create it from the Vault screen (or `corral vault init`).', 'Pas encore de coffre : créez-le depuis l’écran Coffre (ou `corral vault init`).'));
    const known = await vaultfile.knownPassphrase();
    if (known) {
      try { session = { passphrase: known.passphrase, source: known.source, payload: await vaultfile.read(w.vault, known.passphrase) }; arm(); return session.payload; }
      catch (e) { if (e.code !== 'PASSPHRASE') throw e; }
    }
    if (!interactive) throw Error(t('The vault is locked.', 'Le coffre est verrouillé.'));
    const passphrase = await askPassphrase(t('Passphrase of corral.vault', 'Phrase de passe de corral.vault'));
    if (!passphrase) throw Object.assign(Error(t('Cancelled.', 'Annulé.')), { code: 'CANCELLED' });
    session = { passphrase, source: t('typed', 'saisie'), payload: await vaultfile.read(w.vault, passphrase) };
    arm();
    return session.payload;
  }

  async function saveVault(payload) {
    const w = needStarter();
    await withFileLock(w.vault, () => vaultfile.write(w.vault, session.passphrase, payload, path.join(w.out, 'backups', 'vault')));
    session.payload = payload;
    arm();
  }

  const scopeOf = args => (args.flags.shared ? 'shared' : args.flags.repo || null);
  /** The environments of --env (one, several, all); asked when it is not given: nothing goes into dev without a word. */
  const envsOf = async (value, title, picked = []) => {
    if (value === 'all') return vaultfile.ENVS;
    if (value) return [...new Set(String(value).split(',').map(x => x.trim()).filter(Boolean))];
    const items = environments.list().map(e => ({ label: e.id, description: e.forge ? t('on the forge: ', 'sur la forge : ') + e.forge : t('this computer', 'cet ordinateur'), picked: picked.includes(e.id) }));
    return ((await vscode.window.showQuickPick(items, { canPickMany: true, ignoreFocusOut: true, title, placeHolder: t('One or several environments', 'Un ou plusieurs environnements') })) || []).map(x => x.label);
  };

  // ---- the services (one per command; the screens call the same) ----------------------------------------------------

  /** `out(text, tone)` writes to whoever asked (a terminal or the panel). */
  const api = {
    async fleetStatus(_a, { out }) {
      await push();
      if (!where) return out(t('No repos.txt in this workspace.', 'Aucun repos.txt dans cet espace de travail.'), 'warn');
      out(t('Starter: ', 'Départ : ') + where.starter, 'dim');
      for (const r of fleet) {
        const state = !r.enabled ? t('disabled', 'désactivé') : !r.cloned ? t('not cloned', 'non cloné') : r.error ? r.error : (r.branch || '?') + (r.changes ? ' · ' + r.changes + t(' changed', ' modifiés') : '') + (r.ahead ? ' · ↑' + r.ahead : '') + (r.behind ? ' · ↓' + r.behind : '');
        out(r.name.padEnd(28) + ' ' + state, !r.enabled ? 'dim' : !r.cloned ? 'warn' : r.changes || r.behind ? 'info' : 'ok');
      }
      const missing = fleet.filter(r => r.enabled && !r.cloned).length;
      out(fleet.length + t(' repositories, ', ' dépôts, ') + missing + t(' to clone', ' à cloner'), 'dim');
      if (strays.length) out(t('Not in repos.txt: ', 'Absents de repos.txt : ') + strays.join(', '), 'warn');
    },
    async reposAdd(a, ctx) {
      const name = a._[0];
      starter.assertName(name);
      await writeRepos(text => starter.edit.add(text, name));
      ctx.out(t('Added to repos.txt: ', 'Ajouté à repos.txt : ') + name, 'ok');
      await record?.('Added ' + name + ' to repos.txt');
      if (!a.flags['no-clone']) await api.clone({ _: [name], flags: {} }, ctx);
      else await push();
    },
    async reposRemove(a, { out }) {
      const name = a._[0];
      if (!await confirm(t('Remove ', 'Retirer ') + name + t(' from repos.txt?', ' de repos.txt ?'), t('The folder and its history stay on disk.', 'Le dossier et son historique restent sur le disque.'), t('Remove', 'Retirer'))) return out(t('Nothing changed.', 'Rien n’a changé.'), 'dim');
      out((await writeRepos(text => starter.edit.remove(text, name))) ? t('Removed: ', 'Retiré : ') + name : t('Not listed: ', 'Absent de la liste : ') + name, 'ok');
      await push();
    },
    /**
     * Deletes repositories: their folder (to the trash of the computer), the repository on the forge, or both. In order,
     * for each: the history is archived and read again, the forge deletes, the folder leaves, repos.txt follows. A step
     * that fails leaves the next ones undone for that repository (core/removal.cjs).
     */
    async reposDelete(a, { out, token }) {
      const w = needStarter();
      const own = path.basename(w.starter).toLowerCase();
      const main = await forge.describe().catch(() => null);
      let scope = a.flags.local && a.flags.remote ? 'both' : a.flags.local ? 'local' : a.flags.remote ? 'remote' : '';
      // a name of the workspace, or a whole address: codeberg.org/acme/labs
      let asked = [...new Set(a._.map(n => String(n).trim().replace(/^https?:\/\//, '').replace(/\.git$/, '')).filter(Boolean))];
      if (!asked.length) {
        const { all } = await knownForges();
        const here = [...new Set([...fleet.map(r => r.name), ...strays])].filter(n => n.toLowerCase() !== own);
        const items = [], seen = new Set();
        for (const n of here) {
          const o = await addressOf(path.join(w.workspace, n));
          const on = o || (main?.org ? { host: main.host, org: main.org, repo: n } : null);
          if (on) seen.add(placeOf(on.host, on.org) + '/' + on.repo.toLowerCase());
          items.push({ id: n, label: n, description: [on ? on.host + '/' + on.org : '', await starter.exists(path.join(w.workspace, n)) ? t('on this computer', 'sur cet ordinateur') : '', fleet.some(r => r.name === n) ? 'repos.txt' : ''].filter(Boolean).join(' · ') });
        }
        for (const { fw, rows, error } of await listAll(all, main)) {
          if (error) out(forgeName(fw, main) + ' : ' + error, 'warn');
          for (const r of rows) if (!seen.has(placeOf(fw.host, fw.org) + '/' + r.name.toLowerCase()) && r.name.toLowerCase() !== own) items.push({ id: fw.host + '/' + fw.org + '/' + r.name, label: r.name, description: fw.host + '/' + fw.org + (r.archived ? t(' (archived)', ' (archivé)') : '') });
        }
        const picks = await vscode.window.showQuickPick(items.sort((x, y) => x.label.localeCompare(y.label)), { canPickMany: true, matchOnDescription: true, ignoreFocusOut: true, title: t('Repositories to delete', 'Dépôts à supprimer') + (all.length > 1 ? ' · ' + all.length + t(' forges or organizations', ' forges ou organisations') : ''), placeHolder: t('Nothing is deleted before a last confirmation.', 'Rien n’est supprimé avant une dernière confirmation.') });
        asked = (Array.isArray(picks) ? picks : []).map(p => p.id);
        if (!asked.length) return out(t('Nothing deleted.', 'Rien n’a été supprimé.'), 'dim');
      }

      // where each one lives: the origin of its clone says it; without a clone, the forge of the fleet
      const git = (cwd, args) => runProcess(gitPath(), args, { cwd, timeout: 15 * 60000, token });
      const online = scope !== 'local';
      const home = await addressOf(w.starter);
      const same = (x, y) => !!x && !!y && placeOf(x.host, x.org) === placeOf(y.host, y.org) && x.repo.toLowerCase() === y.repo.toLowerCase();
      const plan = [];
      for (const id of asked) {
        const parts = id.split('/').filter(Boolean);
        const n = parts[parts.length - 1];
        starter.assertName(n);
        const dir = path.join(w.workspace, n);
        const origin = n.toLowerCase() === own ? home : await addressOf(dir);
        const usual = origin || (main?.org ? { host: main.host, org: main.org, repo: n } : null);
        const far = parts.length > 1;
        const at = !far ? usual : /[.:]/.test(parts[0]) && parts.length > 2 ? { host: parts[0], org: parts.slice(1, -1).join('/'), repo: n } : { host: main?.host || 'github.com', org: parts.slice(0, -1).join('/'), repo: n };
        const mine = !far || same(at, usual);
        if ((mine && n.toLowerCase() === own) || same(at, home)) throw Error(n + t(' is the starter folder: it holds the list and the vault of the fleet, Corral never deletes it.', ' est le dossier de départ : il porte la liste et le coffre de la flotte, Corral ne le supprime jamais.'));
        const fw = at && (main && placeOf(at.host, at.org) === placeOf(main.host, main.org) ? main : await forge.adapter(at.host, at.org));
        // a folder of the same name that comes from elsewhere is another repository
        const local = scope === 'remote' || !mine ? { exists: false } : await removal.localFacts(dir, git);
        if (local.refused) throw Error(n + t(' is a link to another folder: delete it by hand.', ' est un lien vers un autre dossier : supprimez-le à la main.'));
        let remote = null;
        if (online && fw) {
          try { remote = await forge.repoFacts(fw, at.repo); } catch (e) {
            if (e.code === 'RENAMED') throw Error(n + t(' was renamed on ', ' a été renommé sur ') + forgeName(fw, main) + (e.to ? ' : ' + e.to : '') + t('. Use its present name.', '. Utilisez son nom actuel.'));
            if (scope === 'remote') throw e;
            out(n + ' : ' + e.message, 'warn');
          }
        }
        // the address git already uses for this clone, unless it carries a password
        const url = mine && origin && !/^https?:\/\/[^/]*@/.test(origin.url) ? origin.url : fw ? forge.cloneUrl(fw, at.repo) : '';
        plan.push({ n, dir, local, remote, fw, at, mine, url });
      }
      const names = plan.map(p => p.n);
      const places = [...new Map(plan.filter(p => p.remote).map(p => [placeOf(p.fw.host, p.fw.org), p.fw])).values()];
      const onThem = places.length === 1 ? t('on ', 'sur ') + forgeName(places[0], main) : t('on ', 'sur ') + places.length + t(' forges', ' forges');
      if (!scope) {
        const both = plan.some(p => p.local.exists) && plan.some(p => p.remote);
        if (both) {
          const pick = await vscode.window.showQuickPick([
            { id: 'both', label: '$(trash) ' + t('Here and ', 'Ici et ') + onThem, detail: t('The folder goes to the trash, the repository of the forge is deleted.', 'Le dossier va à la corbeille, le dépôt de la forge est supprimé.') },
            { id: 'local', label: '$(folder) ' + t('Only the folder of this computer', 'Seulement le dossier de cet ordinateur'), detail: t('The forge keeps the repository: it can be cloned again.', 'La forge garde le dépôt : il se clone à nouveau.') },
            { id: 'remote', label: '$(cloud) ' + t('Only ', 'Seulement ') + onThem, detail: t('The folder stays here, without an origin to publish to.', 'Le dossier reste ici, sans origin où publier.') },
          ], { ignoreFocusOut: true, title: t('Delete ', 'Supprimer ') + (names.length === 1 ? names[0] : names.length + t(' repositories', ' dépôts')) });
          if (!pick) return out(t('Nothing deleted.', 'Rien n’a été supprimé.'), 'dim');
          scope = pick.id;
        } else scope = plan.some(p => p.remote) ? 'remote' : 'local';
      }
      const [atHome, onForge] = [scope !== 'remote', scope !== 'local'];
      // a token that cannot delete is said now: nothing is asked, archived or moved for the repositories of its forge
      const locked = new Set();
      if (onForge) for (const fw of places) {
        const right = await forge.mayDelete(fw);
        if (right.ok !== false || await askDeleteRight(fw, right.source)) continue;
        locked.add(placeOf(fw.host, fw.org));
        out(forgeName(fw, main) + ' : ' + DELETE_RIGHT(fw, right.source), 'bad');
      }
      const todo = plan.filter(p => !(onForge && p.remote && locked.has(placeOf(p.fw.host, p.fw.org))) && ((atHome && p.local.exists) || (onForge && p.remote)));
      if (!todo.length && locked.size) return out(t('Nothing deleted.', 'Rien n’a été supprimé.'), 'dim');
      for (const p of plan) if (!todo.includes(p) && !(p.remote && locked.has(placeOf(p.fw.host, p.fw.org)))) out(p.n + t(' : nothing to delete there.', ' : rien à y supprimer.'), 'warn');
      if (!todo.length) return;
      const refused = onForge && todo.filter(p => p.remote && !p.remote.admin);
      if (refused.length) throw Error(refused.map(p => p.n).join(', ') + t(': your account is not an administrator of it on ', ' : votre compte n’en est pas administrateur sur ') + [...new Set(refused.map(p => forgeName(p.fw, main)))].join(', ') + '.');

      // said once, before anything goes away
      const few = l => l.slice(0, 3).join(', ') + (l.length > 3 ? '…' : '');
      const say = p => {
        const l = p.local, r = onForge ? p.remote : null, facts = [];
        if (r) facts.push(forgeName(p.fw, main) + (r.private ? t(', private', ', privé') : t(', public', ', public')) + (r.archived ? t(', archived', ', archivé') : '') + (r.pushed ? t(', last change ', ', dernier changement ') + String(r.pushed).slice(0, 10) : ''));
        if (r?.pulls) facts.push(r.pulls + t(' open pull request(s)', ' pull request(s) ouverte(s)'));
        if (r && (r.stars || r.forks)) facts.push(r.stars + t(' star(s), ', ' étoile(s), ') + r.forks + ' fork(s)');
        if (atHome && l.exists) {
          facts.push(l.git ? t('folder', 'dossier') : t('folder without git', 'dossier sans git'));
          if (l.files?.length) facts.push(l.files.length + t(' file(s) not committed (', ' fichier(s) non commités (') + few(l.files) + ')');
          if (l.unpushed?.length) facts.push(l.unpushed.length + t(' commit(s) that are only here', ' commit(s) seulement ici'));
          if (l.stashes) facts.push(l.stashes + t(' stash(es)', ' remise(s)'));
          if (l.worktrees?.length) facts.push(t('other working folders that stop working: ', 'autres dossiers de travail qui ne marcheront plus : ') + few(l.worktrees));
        }
        return '• ' + p.n + ' : ' + facts.join(' ; ');
      };
      const list = todo.map(p => p.n);
      const map = w.simple ? null : await readDependencyMap(path.join(w.starter, ecosystem.FILE));
      const needed = removal.dependents(map ? ecosystem.parse(map).rows : [], todo.filter(p => p.mine).map(p => p.n));
      // the same rule as taking it off the list: the map of the ecosystem says first that nobody needs it any more
      if (needed.length && onForge) throw Error(t('Still needed: ', 'Encore demandé : ') + needed.map(r => r.name + ' → ' + r.needs.join(', ')).join(' ; ') + t('. Update ', '. Mettez à jour ') + ecosystem.FILE + t(' first. Nothing was deleted.', ' d’abord. Rien n’a été supprimé.'));
      const archive = !a.flags['no-archive'];
      const folder = path.join(w.out, 'backups', 'repos');
      const detail = [
        todo.slice(0, 15).map(say).join('\n') + (todo.length > 15 ? '\n…' : ''),
        needed.length ? t('Still needed by: ', 'Encore demandés par : ') + needed.map(r => r.name + ' (' + r.needs.join(', ') + ')').join(' ; ') : '',
        archive ? t('Kept first: every branch and tag, in ', 'Gardé d’abord : toutes les branches et tous les tags, dans ') + folder : t('No archive is made.', 'Aucune archive n’est faite.'),
        onForge ? t('Lost with the forge: issues, pull requests, releases, wiki, secrets.', 'Perdu avec la forge : tickets, pull requests, versions publiées, wiki, secrets.') : '',
      ].filter(Boolean).join('\n\n');
      for (const p of todo) out(say(p), 'info');
      const what = scope === 'both' ? t('here and ', 'ici et ') + onThem : scope === 'local' ? t('on this computer', 'sur cet ordinateur') : onThem;
      if (!await confirm(t('Delete ', 'Supprimer ') + (list.length === 1 ? list[0] : list.length + t(' repositories', ' dépôts')) + ' ' + what + ' ?', detail, t('Continue', 'Continuer'))) return out(t('Nothing deleted.', 'Rien n’a été supprimé.'), 'dim');
      const word = removal.phrase(onForge && todo[0].remote ? todo[0].fw.org : '', list, t('delete', 'supprimer'));
      const typed = await vscode.window.showInputBox({ ignoreFocusOut: true, title: t('Last confirmation', 'Dernière confirmation'), prompt: t('Type this to delete: ', 'Tapez ceci pour supprimer : ') + word, validateInput: v => (!v || v.trim() === word ? null : t('Not the same text', 'Ce n’est pas le même texte')) });
      if ((typed || '').trim() !== word) return out(t('Nothing deleted.', 'Rien n’a été supprimé.'), 'dim');

      const done = [], closed = new Set(), ended = new Set();
      const stamp = new Date().toISOString().slice(0, 19).replace(/[T:]/g, '-');
      for (const p of todo) {
        if (token?.isCancellationRequested) break;
        const { n, local, remote, fw } = p;
        const place = fw ? placeOf(fw.host, fw.org) : '';
        if (onForge && remote && closed.has(place)) { out(n + t(': left as it is, the token may not delete on ', ' : laissé tel quel, le jeton ne peut pas supprimer sur ') + forgeName(fw, main), 'dim'); continue; }
        try {
          if (archive) {
            const file = path.join(folder, (p.mine ? '' : fw.host.replace(/[^\w.-]/g, '_') + '-' + fw.org.replace(/\//g, '-') + '-') + n + '-' + stamp + '.bundle');
            const kept = [];
            if (onForge && remote) {
              const r = await removal.archiveRemote(p.url, file, git);
              if (r.lfs) throw Error(t('its big files (Git LFS) do not fit in the archive: nothing deleted. Copy them, then use --no-archive.', 'ses gros fichiers (Git LFS) n’entrent pas dans l’archive : rien n’est supprimé. Copiez-les, puis utilisez --no-archive.'));
              if (r.file) kept.push(r.file);
            }
            // the clone has its own copy when it holds something the forge does not
            if (atHome && local.git && (!kept.length || local.unpushed.length || local.stashes)) kept.push(await removal.bundle(p.dir, file.replace(/\.bundle$/, '-local.bundle'), git));
            out(n + (kept.filter(Boolean).length ? t(': archived in ', ' : archivé dans ') + kept.filter(Boolean).join(', ') : t(': no commit to archive', ' : aucun commit à archiver')), 'dim');
          }
          if (onForge && remote) {
            await forge.deleteRepo(fw, p.at.repo);
            ended.add(p);
            out(n + t(': deleted on ', ' : supprimé sur ') + forgeName(fw, main), 'ok');
          }
          if (atHome && local.exists) {
            const at = (vscode.workspace.workspaceFolders || []).findIndex(f => keyOf(f.uri.fsPath) === keyOf(p.dir));
            if (at >= 0) await updateFolders(at, 1);
            const drop = useTrash => vscode.workspace.fs.delete(vscode.Uri.file(p.dir), { recursive: true, useTrash });
            let trashed = true;
            try { await drop(true); } catch (e) {
              // no trash on some computers (a server over SSH, a container): asked again, since this one cannot be undone
              if (!await starter.exists(p.dir)) throw e;
              trashed = false;
              if (!await confirm(t('No trash for ', 'Pas de corbeille pour ') + n, e.message + '\n\n' + t('Delete the folder for good? Files not committed are lost.', 'Supprimer définitivement le dossier ? Les fichiers non commités sont perdus.') + '\n' + p.dir, t('Delete for good', 'Supprimer définitivement'))) throw Error(t('the folder stays: ', 'le dossier reste : ') + p.dir);
              await drop(false);
            }
            out(n + (trashed ? t(': folder in the trash', ' : dossier dans la corbeille') : t(': folder deleted', ' : dossier supprimé')), 'ok');
          }
          done.push(p);
        } catch (e) {
          if (e.code === 'CANCELLED') break;
          out(n + ' : ' + e.message, 'bad');
          if (e.code !== 'NO_DELETE') continue;
          const source = (await forge.mayDelete(fw).catch(() => null))?.source;
          out(DELETE_RIGHT(fw, source), 'warn'); await askDeleteRight(fw, source, true);
          closed.add(place); // the next ones of this forge would be refused too
        }
      }
      // repos.txt follows what is left: a repository that still has its folder, or that can still be cloned, stays listed
      const gone = [];
      for (const p of done) if (p.mine && (onForge || (online && !p.remote)) && !await starter.exists(p.dir)) gone.push(p.n);
      if (gone.length) await writeRepos(text => { let cur = text, changed = false; for (const n of gone) { const r = starter.edit.remove(cur, n); if (r.changed) { cur = r.text; changed = true; } } return { text: cur, changed }; });
      if (done.length) {
        if (ended.size) post({ type: 'remote:gone', ids: [...ended].map(p => placeOf(p.at.host, p.at.org) + '/' + p.at.repo.toLowerCase()) });
        await record?.('Deleted: ' + done.map(p => p.n + (ended.has(p) ? ' (' + placeOf(p.at.host, p.at.org) + ')' : '')).join(', '));
        for (const fw of new Map([...ended].map(p => [placeOf(p.fw.host, p.fw.org), p.fw])).values()) out(forgeName(fw, main) + ' : ' + (fw.kind === 'github' ? t('most of them can be brought back for 90 days: ', 'la plupart peuvent être ramenés pendant 90 jours : ') + fw.web + '/organizations/' + fw.org + '/settings/deleted_repositories' : fw.kind === 'gitlab' ? t('GitLab may keep them a few days, marked for deletion, before they really go.', 'GitLab peut les garder quelques jours, marqués à supprimer, avant leur vraie disparition.') : t('this forge does not bring a deleted repository back: the archive is what is left.', 'cette forge ne ramène pas un dépôt supprimé : il reste l’archive.')), 'dim');
        if (archive) out(t('To read an archive again: git clone <file> <folder>', 'Pour rouvrir une archive : git clone <fichier> <dossier>'), 'dim');
      }
      out(done.length + '/' + todo.length + t(' deleted', ' supprimés'), done.length === todo.length ? 'ok' : 'warn');
      await push();
    },
    /**
     * One action on several repositories: enable, disable, remove (one confirmation, one write of repos.txt), or clone,
     * fetch, pull, check, add to the VS Code workspace (one after the other, a failure does not stop the others).
     */
    async reposBulk(a, ctx) {
      const { out } = ctx;
      const action = a._[0];
      const names = [...new Set(a._.slice(1))].filter(n => starter.REPO_NAME.test(n));
      if (!names.length) return out(t('No repository selected.', 'Aucun dépôt sélectionné.'), 'dim');
      if (action === 'delete') return api.reposDelete({ _: names, flags: {} }, ctx);
      if (['on', 'off', 'remove'].includes(action)) {
        if (action === 'remove' && !await confirm(t('Remove ', 'Retirer ') + names.length + t(' repositories from repos.txt?', ' dépôts de repos.txt ?'), names.join(', ') + '\n' + t('The folders and their history stay on disk.', 'Les dossiers et leur historique restent sur le disque.'), t('Remove', 'Retirer'))) return out(t('Nothing changed.', 'Rien n’a changé.'), 'dim');
        const changed = await writeRepos(text => {
          let cur = text; let any = false;
          for (const n of names) { const r = action === 'remove' ? starter.edit.remove(cur, n) : starter.edit.toggle(cur, n, action === 'on'); if (r.changed) { cur = r.text; any = true; } }
          return { text: cur, changed: any };
        });
        out((changed ? { on: t('Enabled: ', 'Activés : '), off: t('Disabled: ', 'Désactivés : '), remove: t('Removed: ', 'Retirés : ') }[action] + names.join(', ') : t('Nothing to change.', 'Rien à changer.')), 'ok');
        return void await push();
      }
      if (action === 'overwrite') return api.reposOverwrite({ _: names, flags: {} }, ctx);
      if (action === 'bots') return api.depsTidy({ _: names, flags: {}, rest: [] }, ctx);
      // prune: merged branches only (local, marked after a merge on the forge, and on the forge); one confirmation for all
      if (action === 'prune') {
        const plan = [];
        for (const n of names) {
          const r = findRepo(n); if (!r?.cloned) continue;
          await runProcess(gitPath(), ['fetch', '--prune', '--force', 'origin'], { cwd: r.dir, timeout: 120000 }).catch(() => '');
          const info = await repotools.branches(r.dir).catch(() => null); if (!info) continue;
          plan.push({ n, dir: r.dir, local: info.local.filter(b => (b.merged || b.toDelete) && !b.current && !b.isDefault).map(b => b.name), remote: info.remote.filter(x => x.remote === 'origin' && x.merged && x.name !== info.default).map(x => x.name), unmerged: info.remote.filter(x => x.remote === 'origin' && !x.merged && x.name !== info.default).map(x => x.name) });
        }
        const total = plan.reduce((k, p) => k + p.local.length + p.remote.length, 0);
        if (!total) { for (const p of plan) if (p.unmerged.length) out(p.n + t(': not merged on the forge, kept: ', ' : non fusionnées sur la forge, gardées : ') + p.unmerged.join(', '), 'warn'); return out(t('No merged branch to clean up.', 'Aucune branche fusionnée à nettoyer.'), 'ok'); }
        if (!await confirm(t('Delete ', 'Supprimer ') + total + t(' merged branch(es)?', ' branche(s) fusionnée(s) ?'), plan.filter(p => p.local.length + p.remote.length).map(p => p.n + ' : ' + [...p.local, ...p.remote.map(x => 'origin/' + x)].join(', ')).join('\n') + t('\n\nBranches not merged stay (Branches screen of each repository to decide).', '\n\nLes branches non fusionnées restent (écran Branches de chaque dépôt pour décider).'), t('Delete', 'Supprimer'))) return out(t('Cancelled.', 'Annulé.'), 'dim');
        for (const p of plan) {
          for (const b of p.local) await repotools.remove(p.dir, b, true).then(() => out(p.n + ' · ' + b, 'dim'), e => out(p.n + ' · ' + b + ' : ' + e.message, 'warn'));
          for (const b of p.remote) await repotools.removeRemote(p.dir, b, 'origin').then(() => out(p.n + ' · origin/' + b, 'dim'), e => out(p.n + ' · origin/' + b + ' : ' + e.message, 'warn'));
          if (p.unmerged.length) out(p.n + t(': not merged, kept: ', ' : non fusionnées, gardées : ') + p.unmerged.join(', '), 'warn');
        }
        await record?.('Cleaned up merged branches of ' + plan.length + ' repositories');
        return void await push();
      }
      const one = { clone: n => api.clone(A1(n), ctx), fetch: n => fleetGit(['fetch', '--prune', '--force'], A1([], { repo: n }), ctx), pull: n => fleetGit(['pull', '--ff-only', '--force'], A1([], { repo: n }), ctx), check: n => api.conform(A1([], { repo: n }), ctx), folder: async n => { const r = findRepo(n); if (r?.cloned && !(vscode.workspace.workspaceFolders || []).some(f => keyOf(f.uri.fsPath) === keyOf(r.dir))) await updateFolders('end', 0, { uri: vscode.Uri.file(r.dir) }); } }[action];
      if (!one) throw Error(t('Unknown action: ', 'Action inconnue : ') + action);
      let failed = 0;
      for (const n of names) {
        if (ctx.token?.isCancellationRequested) break;
        try { await one(n); } catch (e) { failed++; out(n + ' : ' + e.message, 'bad'); }
      }
      out(names.length - failed + '/' + names.length + t(' done', ' faits'), failed ? 'warn' : 'ok');
      await push();
    },
    /**
     * One side replaces the other on several repositories: read first (nothing is done to those already the same), one
     * confirmation that says for each what goes away, the replaced side kept in corral-backup/. The default branch of
     * origin is left alone unless it is asked for, and its replacement is typed.
     */
    async reposOverwrite(a, ctx) {
      const { out, token } = ctx, asked = [...new Set(a._)];
      const list = asked.length ? asked.map(n => findRepo(n) || { name: n }) : fleet.filter(r => r.enabled && r.cloned);
      let side = String(a.flags.with || '');
      if (side && !['origin', 'local'].includes(side)) throw Error('--with origin | local');
      const seen = [];
      for (const r of list) {
        if (token?.isCancellationRequested) return;
        if (!r.cloned) { out(r.name + t(': not cloned', ' : pas cloné'), 'warn'); continue; }
        try {
          const p = await engine().forcePreview(r.dir);
          if (!p.published && side !== 'local') out(r.name + ' · ' + p.branch + t(': not on origin', ' : absente d’origin'), 'warn');
          if (p.ahead || p.behind || p.files || !p.published) seen.push({ ...p, name: r.name, dir: r.dir });
        } catch (e) { out(r.name + ' : ' + e.message, 'warn'); }
      }
      if (!seen.length) return out(t('Every repository is already the same as origin.', 'Chaque dépôt est déjà identique à origin.'), 'ok');
      if (!side) {
        const pick = await vscode.window.showQuickPick([
          { label: t('Overwrite the local with origin', 'Écraser le local par origin'), detail: t('Each local branch becomes origin’s; local commits and changes are kept aside.', 'Chaque branche locale devient celle d’origin ; commits et modifications locaux sont gardés de côté.'), side: 'origin' },
          { label: t('Overwrite origin with the local', 'Écraser origin par le local'), detail: t('origin gets each local branch, for everyone (force-with-lease).', 'origin reçoit chaque branche locale, pour tout le monde (force-with-lease).'), side: 'local' },
        ], { title: seen.length + t(' repositories differ from origin', ' dépôts diffèrent d’origin'), ignoreFocusOut: true });
        if (!pick) return out(t('Nothing changed.', 'Rien n’a changé.'), 'dim');
        side = pick.side;
      }
      const local = side === 'local'; let main = !!a.flags['default-branch'];
      let todo = seen.filter(p => (local ? p.ahead || p.behind || !p.published : p.published));
      const defaults = todo.filter(p => p.isDefault);
      if (local && defaults.length && !main) {
        const pick = await vscode.window.showQuickPick([
          { label: t('Leave the default branches alone', 'Laisser les branches par défaut'), detail: defaults.map(p => p.name).join(', '), main: false },
          { label: t('Replace them too', 'Les remplacer aussi'), detail: t('Their shared history is replaced for everyone; a protected branch refuses.', 'Leur historique partagé est remplacé pour tout le monde ; une branche protégée refuse.'), main: true },
        ], { title: defaults.length + t(' repositories are on their default branch', ' dépôts sont sur leur branche par défaut'), ignoreFocusOut: true });
        if (!pick) return out(t('Nothing changed.', 'Rien n’a changé.'), 'dim');
        main = pick.main;
      }
      if (local && !main) todo = todo.filter(p => !p.isDefault);
      if (!todo.length) return out(t('Nothing to overwrite.', 'Rien à écraser.'), 'dim');
      const line = p => {
        const gone = local ? p.behind : p.ahead, real = local ? p.onlyThere : p.onlyHere;
        return p.name + ' · ' + p.branch + ' : ' + [gone ? gone + t(' commit(s) replaced', ' commit(s) remplacé(s)') + (real ? t(', ', ', dont ') + real + t(' with changes the other side lacks', ' avec des changements absents de l’autre côté') : t(', all their changes are on the other side', ', tous leurs changements sont de l’autre côté')) : '',
          !local && p.files ? p.files + t(' changed file(s) to a stash', ' fichier(s) modifié(s) dans une remise') : '', (local ? p.ahead : p.behind) ? (local ? p.ahead : p.behind) + t(' commit(s) arrive', ' commit(s) arrivent') : ''].filter(Boolean).join(' ; ');
      };
      for (const p of todo) out(line(p), (local ? p.onlyThere : p.onlyHere || p.files) ? 'warn' : 'dim');
      const title = (local ? t('Overwrite origin with the local on ', 'Écraser origin par le local sur ') : t('Overwrite the local with origin on ', 'Écraser le local par origin sur ')) + todo.length + t(' repositories?', ' dépôts ?');
      if (!await confirm(title, todo.map(line).join('\n') + '\n\n' + t('Kept: the replaced side of each, in its branch corral-backup/…', 'Gardé : le côté remplacé de chacun, dans sa branche corral-backup/…'), local ? t('Overwrite origin', 'Écraser origin') : t('Overwrite the local', 'Écraser le local'))) return out(t('Nothing changed.', 'Rien n’a changé.'), 'dim');
      if (local) {
        const word = t('overwrite', 'écraser');
        const typed = await vscode.window.showInputBox({ title, prompt: t('Type to confirm: ', 'Tapez pour confirmer : ') + word, ignoreFocusOut: true });
        if (String(typed || '').trim() !== word) return out(t('Nothing changed.', 'Rien n’a changé.'), 'dim');
      }
      let done = 0;
      for (const p of todo) {
        if (token?.isCancellationRequested) break;
        try {
          await authorize?.(p.dir, local ? (p.isDefault ? 'hotfix' : 'publish') : 'sync', [p.branch], (local ? 'Overwrite origin/' : 'Overwrite the local ') + p.branch);
          const r = local ? await engine().overwriteRemote(p.dir, { defaultBranch: main }) : await engine().overwriteLocal(p.dir);
          done++; out('✓ ' + p.name + (r.backup ? t(': kept in ', ' : gardé dans ') + r.backup : '') + (r.stashed ? t(' and a stash', ' et une remise') : ''), 'ok');
        } catch (e) { out('✗ ' + p.name + ' : ' + e.message, 'bad'); }
      }
      await record?.((local ? 'Overwrote origin with the local on ' : 'Overwrote the local with origin on ') + done + ' repositories');
      out(done + '/' + todo.length + t(' done', ' faits'), done < todo.length ? 'warn' : 'ok');
      await push();
    },
    async reposOn(a, { out }) { out((await writeRepos(x => starter.edit.toggle(x, a._[0], true))) ? t('Enabled: ', 'Activé : ') + a._[0] : t('Nothing to change.', 'Rien à changer.'), 'ok'); await push(); },
    async reposOff(a, { out }) { out((await writeRepos(x => starter.edit.toggle(x, a._[0], false))) ? t('Disabled: ', 'Désactivé : ') + a._[0] : t('Nothing to change.', 'Rien à changer.'), 'ok'); await push(); },
    async reposUp(a, { out }) { await writeRepos(x => starter.edit.move(x, a._[0], -1)); out(t('Moved up: ', 'Monté : ') + a._[0], 'dim'); await push(); },
    async reposDown(a, { out }) { await writeRepos(x => starter.edit.move(x, a._[0], 1)); out(t('Moved down: ', 'Descendu : ') + a._[0], 'dim'); await push(); },
    async reposEdit() { const w = needStarter(); await vscode.window.showTextDocument(vscode.Uri.file(w.repos)); },
    async reposStrays(_a, { out }) {
      await push();
      if (!strays.length) return out(t('Every clone of the workspace is listed.', 'Chaque clone de l’espace de travail est listé.'), 'ok');
      for (const s of strays) out(s + t('  (corral repos add ', '  (corral repos add ') + s + ')', 'warn');
    },
    async clone(a, { out, token }) {
      const w = needStarter();
      const name = a._[0];
      const dir = repoDir(name);
      if (await starter.exists(path.join(dir, '.git'))) return out(name + t(' is already cloned.', ' est déjà cloné.'), 'dim');
      if (await starter.exists(dir)) {
        await assertPlainFolder(dir);
        const fw = await forge.describe();
        if (!fw.org) throw NO_ORG();
        const url = forge.cloneUrl(fw, name);
        const git = (cwd, args, extra = {}) => runProcess(gitPath(), args, { cwd, timeout: 15 * 60000, token, ...extra });
        try {
          // Git access may work without a forge API token (SSH/credential helper).
          await git(w.workspace, ['ls-remote', '--', url]);
        } catch (e) {
          if (e.code === 'CANCELLED' || token?.isCancellationRequested) throw e;
          const remote = await forge.lookupRepo(fw, name);
          if (remote) throw e; // an existing repository could not be reached; never recreate it
          if (!await confirm(t('Create a private repository for this local folder?', 'Créer un dépôt privé pour ce dossier local ?'), url + '\n' + t('The existing files stay in place. The upload is reviewed separately.', 'Les fichiers existants restent en place. La publication sera confirmée séparément.'), t('Create', 'Créer'))) return false;
          await forge.createRepo(fw, name, { isPrivate: true, initialize: false });
          out(t('Created empty repository: ', 'Dépôt vide créé : ') + url, 'ok');
        }
        try {
          const result = await adoptFolder({
            dir, url, git, cancelled: () => !!token?.isCancellationRequested,
            review: async plan => {
              const summary = plan.changes.map(p => '  ' + p);
              // Write the complete list to the command output before showing the compact dialog.
              out(t('Files to publish: ', 'Fichiers à publier : ') + summary.length, 'head');
              for (const p of summary) out(p, 'dim');
              const detail = [
                url, t('Branch: ', 'Branche : ') + plan.branch,
                plan.hasHistory && plan.changes.length ? t('The existing default branch stays untouched; merge through a pull request.', 'La branche par défaut existante reste intacte ; fusionnez via une pull request.') : t('The local folder becomes a Git repository tracking origin.', 'Le dossier local devient un dépôt Git suivant origin.'),
                t('Remote-only files restored without overwriting local files: ', 'Fichiers distants seuls restaurés sans écraser les fichiers locaux : ') + plan.missing.length,
                t('Review the list and .gitignore. Do not publish secrets or private files. File names alone do not detect every secret.', 'Vérifiez la liste et .gitignore. Ne publiez pas de secrets ni de fichiers privés. Les noms seuls ne détectent pas tous les secrets.'),
                ...summary.slice(0, 25), ...(summary.length > 25 ? [t('Full list in output.', 'Liste complète dans la sortie.')] : [])
              ].join('\n');
              return confirm(t('Import and publish existing folder: ', 'Importer et publier le dossier existant : ') + name, detail, t('Import', 'Importer'));
            },
            log: branch => out(t('Publishing ', 'Publication de ') + branch, 'dim'),
          });
          if (result.cancelled) { out(t('Cancelled. Local folder unchanged.', 'Annulé. Dossier local inchangé.'), 'dim'); return false; }
          out(t('Local project attached: ', 'Projet local rattaché : ') + name + ' · ' + result.branch, 'ok');
          if (result.hasHistory && result.published) out(t('Open a pull request from ', 'Ouvrez une pull request depuis ') + result.branch + ' → ' + result.defaultBranch, 'info');
          await record?.('Adopted local folder ' + name);
          return true;
        } finally { await push(); }
      }
      const url = await forgeUrl(name);
      out(t('Cloning ', 'Clonage de ') + url + ' …', 'dim');
      await fs.mkdir(w.workspace, { recursive: true });
      await runProcess(gitPath(), ['clone', '--progress', '--', url, name], { cwd: w.workspace, timeout: 15 * 60000, token });
      out(t('Cloned: ', 'Cloné : ') + name, 'ok');
      await record?.('Cloned ' + name);
      await push();
      return true;
    },
    async bootstrap(_a, ctx) {
      needStarter();
      await scanFleet();
      const missing = fleet.filter(r => r.enabled && !r.cloned);
      if (!missing.length) ctx.out(t('Every enabled repository is cloned.', 'Chaque dépôt activé est cloné.'), 'ok');
      for (const r of missing) {
        if (ctx.token?.isCancellationRequested) break;
        try { await api.clone({ _: [r.name], flags: {} }, ctx); } catch (e) { ctx.out(r.name + ' : ' + e.message, 'bad'); }
      }
      await api.workspaceFile({}, ctx);
    },
    async workspaceFile(_a, { out }) {
      needStarter();
      await scanFleet();
      const r = await syncWorkspace({ create: true });
      if (r === 'unreadable') return out(t('The workspace file is not valid JSON: left as it is. ', 'Le fichier d’espace de travail n’est pas du JSON valide : laissé tel quel. ') + where.workspaceFile, 'warn');
      out((r === 'same' ? t('Workspace file up to date: ', 'Fichier d’espace de travail à jour : ') : r === 'live' ? t('Open workspace updated: ', 'Espace de travail ouvert mis à jour : ') : t('Workspace file written: ', 'Fichier d’espace de travail écrit : ')) + where.workspaceFile, r === 'same' ? 'dim' : 'ok');
    },
    async fleetFetch(a, ctx) { await fleetGit(['fetch', '--prune', '--force'], a, ctx); if (!a.flags.repo) lastFetch = Date.now(); },
    async fleetPull(a, ctx) { await fleetGit(['pull', '--ff-only', '--force'], a, ctx); },
    /** Every enabled clone back on its default branch (main), brought up to origin when it can go forward; a clone with local changes is left as it is. */
    async fleetMain(a, { out, token }) {
      needStarter();
      await scanFleet();
      const targets = fleet.filter(r => r.enabled && r.cloned && !r.error && (!a.flags.repo || r.name === a.flags.repo));
      const away = targets.filter(r => r.main && r.branch !== r.main);
      const dirty = away.filter(r => r.changes || r.conflict);
      const go = away.filter(r => !dirty.includes(r));
      if (!away.length) { out(t('Every clone is already on its default branch.', 'Chaque clone est déjà sur sa branche par défaut.'), 'ok'); }
      else if (go.length && !a.flags.yes && !await confirm(t('Switch ', 'Basculer ') + go.length + t(' clone(s) to their default branch?', ' clone(s) sur leur branche par défaut ?'), go.map(r => r.name + ' : ' + (r.branch || t('detached', 'détachée')) + ' → ' + r.main).join('\n') + (dirty.length ? t('\n\nLeft as they are (local changes): ', '\n\nLaissés tels quels (modifications locales) : ') + dirty.map(r => r.name).join(', ') : '') + t('\n\nThe other branches stay as they are.', '\n\nLes autres branches restent telles quelles.'), t('Switch', 'Basculer'))) return out(t('Nothing switched.', 'Rien n’a été basculé.'), 'dim');
      for (const r of dirty) out('▸ ' + r.name + t('  local changes on ', '  modifications locales sur ') + r.branch + t(': left as it is (commit or stash them first)', ' : laissé tel quel (validez-les ou mettez-les de côté d’abord)'), 'warn');
      await pool(go, 4, async r => {
        if (token?.isCancellationRequested) return;
        try {
          const hasLocal = (await runProcess(gitPath(), ['rev-parse', '--verify', '--quiet', 'refs/heads/' + r.main], { cwd: r.dir, timeout: 15000 }).catch(() => '')).trim();
          await runProcess(gitPath(), hasLocal ? ['switch', r.main] : ['switch', '--track', '-c', r.main, 'origin/' + r.main], { cwd: r.dir, timeout: 60000 });
          out('▸ ' + r.name + '  ' + (r.branch || '?') + ' → ' + r.main, 'ok');
        } catch (e) { out('▸ ' + r.name + '  ' + e.message.split('\n')[0], 'bad'); }
      });
      // on the default branch, forward to origin when nothing local is in the way (never a merge)
      await pool(targets.filter(r => !dirty.includes(r)), 4, r => runProcess(gitPath(), ['merge', '--ff-only', '--quiet', '@{u}'], { cwd: r.dir, timeout: 60000 }).catch(() => ''));
      await push();
    },
    async fleetExec(a, ctx) {
      const args = a.rest.length ? a.rest : a._;
      if (!args.length) throw Error(t('Give the git arguments after `--`, e.g. corral exec -- log -1', 'Donnez les arguments git après `--`, par ex. corral exec -- log -1'));
      const readOnly = ['status', 'log', 'branch', 'diff', 'show', 'remote', 'tag', 'describe', 'rev-parse', 'ls-files', 'grep', 'shortlog', 'fetch'].includes(args[0]);
      if (!readOnly && !await confirm(t('Run `git ', 'Lancer `git ') + args.join(' ') + t('` in every cloned repository?', '` dans chaque dépôt cloné ?'), t('This command may change the repositories.', 'Cette commande peut modifier les dépôts.'), t('Run', 'Lancer'))) return ctx.out(t('Nothing ran.', 'Rien n’a été lancé.'), 'dim');
      await fleetGit(args, a, ctx);
    },
    async branchList(a, { out }) {
      const name = a.flags.repo || a._[0]; if (!name) throw Error('--repo <name>');
      const b = await repotools.branches(repoDir(name));
      out(name + ' · ' + t('default: ', 'par défaut : ') + b.default, 'head');
      for (const x of b.local) out((x.current ? '* ' : '  ') + x.name.padEnd(30) + ' ' + (x.upstream ? x.upstream + (x.ahead ? ' ↑' + x.ahead : '') + (x.behind ? ' ↓' + x.behind : '') : t('not published', 'non publiée')) + (x.merged ? t(' · merged', ' · fusionnée') : '') + (x.aheadDefault !== undefined && !x.isDefault ? ' · +' + x.aheadDefault + '/−' + x.behindDefault + ' ' + b.default : ''), x.current ? 'ok' : 'info');
      for (const r of b.remote) out('  ' + r.ref.padEnd(30) + t(' (forge only)', ' (forge seulement)'), 'dim');
    },
    async branchNew(a, { out }) {
      const name = a.flags.repo; const branch = a._[0]; if (!name || !branch) throw Error('<name> --repo <name>');
      const dir = repoDir(name); await authorize?.(dir, 'start', [branch, a.flags.from], 'Create branch ' + branch);
      await repotools.create(dir, branch, a.flags.from || undefined); out(t('On ', 'Sur ') + branch, 'ok');
    },
    async branchSwitch(a, { out }) {
      const name = a.flags.repo; const branch = a._[0]; if (!name || !branch) throw Error('<name> --repo <name>');
      const dir = repoDir(name); const b = await repotools.branches(dir);
      await authorize?.(dir, 'switchBranch', [branch], 'Switch to ' + branch);
      await repotools.switchTo(dir, branch, { remoteOnly: !b.local.some(x => x.name === branch) && b.remote.some(x => x.name === branch) }); out(t('On ', 'Sur ') + branch, 'ok');
    },
    async branchDelete(a, ctx) { await handle(null, { type: 'branch:delete', dir: repoDir(a.flags.repo || ''), name: a._[0] }).catch(e => { throw e; }); ctx.out(t('Done.', 'Fait.'), 'dim'); },
    async branchPrune(a, ctx) { await handle(null, { type: 'branch:prune', dir: repoDir(a.flags.repo || '') }); ctx.out(t('Done.', 'Fait.'), 'dim'); },
    async releasePrepare(a, { out }) {
      const name = a.flags.repo || a._[0]; if (!name) throw Error('--repo <name>');
      const result = await prepareDelivery(repoDir(name), r => out(r.name + ' · ' + (r.detail || r.url || ''), r.ok ? 'ok' : 'warn'));
      if (!result?.ready) throw Error(result?.detail || 'Delivery cancelled.');
      out(result.detail, 'ok');
    },
    async releaseInfo(a, { out }) {
      const name = a.flags.repo || a._[0]; if (!name) throw Error('--repo <name>');
      const r = await repotools.releaseInfo(repoDir(name));
      out(name + ' · ' + (r.latest || t('no version yet', 'pas encore de version')) + ' · ' + r.commits + t(' commit(s) since', ' commit(s) depuis'), 'head');
      for (const [k, list] of Object.entries(r.groups)) out('  ' + k.padEnd(10) + ' ' + list.length + '  ' + list.slice(0, 3).map(c => c.subject).join(' · '), k === 'breaking' ? 'warn' : 'info');
      if (r.bump) out(t('Advised: ', 'Conseillé : ') + r.bump + ' → ' + r.next[r.bump], 'ok');
    },
    async docsList(a, { out }) {
      const name = a.flags.repo || a._[0]; if (!name) throw Error('--repo <name>');
      const list = await documents.listDocuments(repoDir(name));
      if (!list.versions.length) return out(t('No document yet: corral docs new --repo ', 'Aucun document : corral docs new --repo ') + name, 'dim');
      for (const v of list.versions) { out('documentation/' + v.version, 'head'); for (const d of v.docs) out('  ' + (d.ref || d.file).padEnd(16) + ' ' + d.title + (d.left ? ' · ' + d.left + t(' to fill', ' à remplir') : t(' · complete', ' · complet')), d.left ? 'warn' : 'ok'); }
    },
    async docsNew(a, { out }) {
      const name = a.flags.repo; if (!name) throw Error('--repo <name>');
      const dir = repoDir(name); const p = await assetsPack();
      const env = settings();
      const ref = String(a.flags.ref || (await documents.refFor(dir, { prefix: env.CORRAL_DOC_PREFIX || '', template: a.flags.template || 'blank', fallback: String(p.org || '').split('/').pop().slice(0, 3) })).ref).toUpperCase();
      const versionsNow = (await documents.listDocuments(dir)).versions;
      const made = await documents.createDocument({ repoDir: dir, pack: p.dir, key: String(a.flags.template || (p.status.templates.find(x => x.exists)?.key || 'blank')).padStart(a.flags.template === 'blank' ? 0 : 2, '0'), ref, title: a.flags.title || '', version: versionsNow.at(-1)?.version || 'v0.1', facts: await docFacts(dir) });
      out(t('Created: ', 'Créé : ') + made.file + ' · ' + made.left + t(' zone(s) to fill (Documents screen)', ' zone(s) à remplir (écran Documents)'), 'ok');
    },
    async docsFields(a, { out }) {
      const name = a.flags.repo; if (!name || !a.flags.ref) throw Error('--repo <name> --ref PREFIX-NNN');
      const dir = repoDir(name);
      const doc = (await documents.listDocuments(dir)).versions.flatMap(v => v.docs).filter(d => d.ref === String(a.flags.ref).toUpperCase()).at(-1);
      if (!doc) throw Error(t('Unknown document: ', 'Document inconnu : ') + a.flags.ref);
      const f = await documents.readFields(dir, 'documentation/' + doc.version + '/' + doc.file);
      out(f.title + ' · ' + f.total + t(' zone(s) to fill', ' zone(s) à remplir'), 'head');
      for (const z of f.zones) out('  ' + String(z.line).padStart(4) + '  ' + (z.section ? '[' + z.section + '] ' : '') + z.hint + (z.kind !== 'text' ? ' (' + z.kind + ')' : ''), 'info');
    },
    async docsPack(_a, { out }) {
      const p = await assetsPack();
      if (!p.dir) return out(t('No assets pack. Looked for <org>.assets next to the workspace and CORRAL_ASSETS. corral docs pack create', 'Pas de pack d’assets. Cherché : <org>.assets à côté de l’espace de travail et CORRAL_ASSETS. corral docs pack create'), 'warn');
      const st = p.status;
      out(p.dir, 'head');
      out(t('Templates: ', 'Modèles : ') + st.templates.filter(x => x.exists).length + '/' + st.templates.length + ' · ' + t('schemas: ', 'schémas : ') + st.schemas.filter(x => x.md).length + '/' + st.schemas.length, st.ok ? 'ok' : 'warn');
      for (const [k, ok] of Object.entries(st.images)) out('  ' + k.padEnd(10) + (ok ? t('present', 'présent') : t('missing', 'manquant')), ok ? 'ok' : 'warn');
      for (const pr of st.problems) out('  ' + pr, 'warn');
    },
    async docsPackCreate() { await createPack(); },
    async docsConsolidate(a, { out }) {
      const name = a.flags.repo; if (!name) throw Error('--repo <name>');
      const w = needStarter(); const p = await assetsPack();
      const r = await outputs.consolidate({ repoDir: repoDir(name), repo: name, outRoot: w.out, pack: p.dir, audience: a.flags.audience || 'internal', pdf: !!a.flags.pdf });
      out(r.dir, 'head');
      for (const f of r.files) out('  ' + f, 'ok');
      if (r.pdfError) out(r.pdfError, 'warn');
    },
    async outList(_a, { out }) {
      const w = needStarter();
      out(w.out, 'head');
      for (const k of await outputs.listOutputs(w.out)) out('  ' + k.kind.padEnd(10) + ' ' + k.entries.length + '  ' + k.about, k.entries.length ? 'info' : 'dim');
    },
    async initWorkspace() { await initWorkspace(); },
    async newWorkspace(a, ctx) { await newWorkspace(a, ctx); },
    async starterPublish(a, ctx) { await starterPublish(a, ctx); },
    /**
     * corral deps registry | git | publish: the packages of the organization from GitHub Packages (git URLs kept as
     * fallback), back to git, or the fields that publish a library there. Shown and confirmed before writing.
     */
    async deps(a, { out }) {
      const mode = a._[0];
      if (!['registry', 'git', 'publish'].includes(mode)) throw Error('corral deps registry | git | publish [--repo <name>]');
      const env = settings();
      const scope = a.flags.scope || env.CORRAL_PACKAGES_SCOPE || (env.CORRAL_ORG ? '@' + env.CORRAL_ORG : '');
      if (!/^@[\w.-]+$/.test(scope)) throw Error(t('Scope unknown: --scope @org (or CORRAL_ORG in corral.env).', 'Scope inconnu : --scope @org (ou CORRAL_ORG dans corral.env).'));
      await scanFleet();
      const fw = await forge.describe();
      const at = deps.placeOf(fw), registryName = fw.kind === 'github' ? 'GitHub Packages' : fw.label;
      const names = a.flags.repo ? [a.flags.repo] : fleet.filter(r => r.cloned).map(r => r.name);
      const versions = {};
      for (const r of fleet.filter(x => x.cloned)) { const pk = await deps.readJson(path.join(r.dir, 'package.json')).catch(() => null); if (pk?.name && pk.version) versions[r.name] = { name: pk.name, version: pk.version }; }
      const plans = [];
      for (const n of names) {
        const dir = repoDir(n); const file = path.join(dir, 'package.json');
        const text = await fs.readFile(file, 'utf8').catch(() => null); if (text === null) continue;
        const pkg = JSON.parse(text);
        if (mode === 'publish') {
          if (!pkg.name?.startsWith(scope + '/') || pkg.private) { out(n + t(': not a package of ', ' : pas un paquet de ') + scope + (pkg.private ? t(' (private: true)', ' (private: true)') : ''), 'dim'); continue; }
          const org = (env.CORRAL_ORG || scope.slice(1));
          const next = deps.publishConfig(pkg, { owner: org, repo: n, at });
          if (JSON.stringify(next) !== JSON.stringify(pkg)) plans.push({ n, file, text, next, lines: [...(at.publish ? ['publishConfig.registry = ' + at.publish] : []), 'repository = ' + next.repository.url] });
          continue;
        }
        const r = mode === 'registry' ? deps.toRegistry(pkg, { scope, at, versionOf: (_name, g) => versions[g.repo]?.version || null }) : deps.toGit(pkg);
        if (r.changed.length) plans.push({ n, file, text, next: r.pkg, lines: r.changed.map(c => c.name + ' : ' + c.from + ' → ' + c.to), npmrc: mode === 'registry' ? path.join(dir, '.npmrc') : null });
      }
      if (!plans.length) return out(t('Nothing to change.', 'Rien à changer.'), 'ok');
      if (!await confirm({ registry: t('Dependencies from ', 'Dépendances depuis ') + registryName, git: t('Dependencies back to git', 'Dépendances de retour sur git'), publish: t('Publication to ', 'Publication sur ') + registryName }[mode] + ' (' + plans.length + ')', plans.map(p => p.n + '\n  ' + p.lines.join('\n  ')).join('\n').slice(0, 3000) + (mode === 'registry' ? t('\n\n.npmrc gets the scope ', '\n\n.npmrc reçoit le scope ') + scope + t(' and reads the token from NODE_AUTH_TOKEN (never written). Run npm install after, then commit package.json, package-lock.json and .npmrc.', ' et lit le jeton dans NODE_AUTH_TOKEN (jamais écrit). Lancez npm install ensuite, puis commitez package.json, package-lock.json et .npmrc.') : ''), t('Write', 'Écrire'))) return out(t('Cancelled.', 'Annulé.'), 'dim');
      for (const p of plans) {
        await deps.writeJson(p.file, p.next, p.text);
        if (p.npmrc) await fs.writeFile(p.npmrc, deps.npmrcWith(await fs.readFile(p.npmrc, 'utf8').catch(() => ''), scope, at));
        out(p.n + ' : ' + p.lines.length + t(' change(s)', ' changement(s)'), 'ok');
      }
      await record?.('Dependencies ' + mode + ' in ' + plans.map(p => p.n).join(', '));
    },
    depsRegistry(a, ctx) { return api.deps({ ...a, _: ['registry'] }, ctx); },
    depsGit(a, ctx) { return api.deps({ ...a, _: ['git'] }, ctx); },
    depsPublish(a, ctx) { return api.deps({ ...a, _: ['publish'] }, ctx); },
    async depsBots(a, { out }) {
      await scanFleet();
      const fw = await forge.describe();
      if (fw.kind !== 'github') return out(t('Dependabot only exists on GitHub. On ', 'Dependabot n’existe que sur GitHub. Sur ') + fw.label + t(', Renovate does it: corral fix writes its renovate.json (Conformity, dependency updates).', ', c’est Renovate : corral fix écrit son renovate.json (Conformité, mises à jour des dépendances).'), 'warn');
      const env = settings();
      const scope = a.flags.scope || env.CORRAL_PACKAGES_SCOPE || (env.CORRAL_ORG ? '@' + env.CORRAL_ORG : '');
      const names = a.flags.repo ? [a.flags.repo] : fleet.filter(r => r.cloned).map(r => r.name);
      const plans = [];
      for (const n of names) {
        const dir = repoDir(n); const file = path.join(dir, '.github', 'dependabot.yml');
        if (!await starter.exists(path.join(dir, '.git'))) continue;
        const current = await fs.readFile(file, 'utf8').catch(() => '');
        let targets = dependabot.targetsOf(current);
        if (!targets.length) targets = (await conformity.ecosystems(dir)).map(e => ({ ecosystem: e, directory: '/' }));
        if (!targets.length) continue;
        const pkg = await deps.readJson(path.join(dir, 'package.json')).catch(() => ({}));
        const text = dependabot.render({ targets, ...dependabot.needsOf(pkg, scope) });
        if (text !== current) plans.push({ n, file, text, lines: targets.map(x => x.ecosystem + ' ' + x.directory) });
      }
      if (!plans.length) return out(t('Every dependabot.yml is up to date.', 'Tous les dependabot.yml sont à jour.'), 'ok');
      if (!await confirm(t('Dependabot without piling up', 'Dependabot sans accumulation') + ' (' + plans.length + ')', plans.map(p => p.n + ' : ' + p.lines.join(', ')).join('\n') + t('\n\nWeekly, minor and patch grouped, 3 open pull requests at most, 3 days of cooldown. Private packages need Dependabot secrets (named in the file).', '\n\nHebdomadaire, mineures et correctifs groupés, 3 pull requests ouvertes au plus, 3 jours d’attente. Les paquets privés demandent des secrets Dependabot (nommés dans le fichier).'), t('Write', 'Écrire'))) return out(t('Cancelled.', 'Annulé.'), 'dim');
      for (const p of plans) { await fs.mkdir(path.dirname(p.file), { recursive: true }); await fs.writeFile(p.file, p.text); out(p.n + ' : .github/dependabot.yml', 'ok'); }
      await record?.('Dependabot configuration in ' + plans.map(p => p.n).join(', '));
    },
    async depsTidy(a, { out }) {
      await scanFleet();
      const days = Number(a.flags.days || 7) || 7;
      const names = a.flags.repo ? [a.flags.repo] : a._.length ? a._ : fleet.filter(r => r.cloned).map(r => r.name);
      const fw = await forge.describe();
      const found = [];
      for (const n of names) {
        try { const remoteApi = await forge.repoApi(fw, n); const r = await bots.tidy(remoteApi, { days }); found.push({ n, remoteApi, plan: r.plan }); }
        catch (e) { out(n + ' : ' + e.message, 'bad'); }
      }
      const why = { superseded: t('superseded', 'remplacée'), failing: t('checks failing for more than ', 'échoue en CI depuis plus de ') + days + t(' days', ' jours') };
      const lines = [];
      for (const f of found) {
        for (const c of f.plan.close) lines.push(f.n + ' #' + c.number + ' ' + c.branch + ' : ' + t('close', 'fermer') + ' (' + why[c.reason] + ')');
        for (const b of f.plan.remove) lines.push(f.n + ' ' + b + ' : ' + t('delete the branch (merged or closed)', 'supprimer la branche (fusionnée ou fermée)'));
        for (const k of f.plan.keep.filter(k => k.reason === 'failing-recent')) out(f.n + ' #' + k.number + ' ' + k.branch + t(' : failing, kept (recent)', ' : en échec, gardée (récente)'), 'dim');
      }
      if (!lines.length) return out(t('Nothing to tidy: no superseded, stale failing or leftover bot branch.', 'Rien à ranger : aucune PR de bot remplacée, en échec ancien ou branche restante.'), 'ok');
      if (!await confirm(t('Tidy the update bots', 'Ranger les bots de mise à jour') + ' (' + lines.length + ')', lines.join('\n').slice(0, 3000) + t('\n\nA closed pull request comes back with the next version (or @dependabot reopen); nothing is re-run.', '\n\nUne PR fermée revient avec la version suivante (ou @dependabot reopen) ; rien n’est relancé.'), t('Tidy', 'Ranger'))) return out(t('Cancelled.', 'Annulé.'), 'dim');
      for (const f of found) {
        if (!f.plan.close.length && !f.plan.remove.length) continue;
        const r = await bots.tidy(f.remoteApi, { days, apply: true });
        out(f.n + ' : ' + r.done.closed.length + t(' closed, ', ' fermée(s), ') + r.done.removed.length + t(' branch(es) deleted', ' branche(s) supprimée(s)'), r.done.failed.length ? 'warn' : 'ok');
        for (const x of r.done.failed) out('  ' + x.what + ' : ' + x.error, 'bad');
      }
      await record?.('Update bots tidied in ' + found.map(f => f.n).join(', '));
    },
    async ciUpgrade(a, { out }) {
      const names = a.flags.repo ? [a.flags.repo] : a._.length ? a._ : (await scanFleet(), fleet.filter(r => r.cloned).map(r => r.name));
      for (const n of names) {
        if (!await starter.exists(path.join(repoDir(n), 'ci', 'ci.yml'))) continue;
        try { const r = await ciUpgradeRepo(n); out(n + ' : ' + (r.same ? t('already version 3', 'déjà en version 3') : r.written ? t('upgraded to version 3', 'passé en version 3') : t('not changed', 'non modifié')), r.written || r.same ? 'ok' : 'dim'); }
        catch (e) { out(n + ' : ' + e.message, 'bad'); }
      }
    },
    async pluginPublish(a, { out }) {
      const w = needStarter();
      const name = a.flags.repo || a._[0] || pluginsRepoName();
      starter.assertName(name);
      const look = await forgeLookup(name);
      if (look.exists === false) {
        if (!await confirm(t('The repository ', 'Le dépôt ') + name + t(' does not exist on ', ' n’existe pas sur ') + look.label + ' (' + look.org + ')', t('Create it as a public repository for the plugins, then add it to repos.txt and clone it?', 'Le créer comme dépôt public des plugins, puis l’ajouter à repos.txt et le cloner ?'), t('Create the repository', 'Créer le dépôt'))) return out(t('Cancelled.', 'Annulé.'), 'dim');
        const url = await forge.createRepo(await forge.describe(), name, { isPrivate: false, description: 'Plugins for Corral' });
        out(t('Created on the forge: ', 'Créé sur la forge : ') + url, 'ok');
      } else if (look.exists === null) out(t('Forge not connected: the repository is not checked on the forge (`corral forge login`).', 'Forge non connectée : le dépôt n’est pas vérifié sur la forge (`corral forge login`).'), 'warn');
      let target = repoDir(name);
      if (!await starter.exists(path.join(target, '.git'))) {
        if (!await confirm(name + t(' is not cloned. Add it to repos.txt and clone it?', ' n’est pas cloné. L’ajouter à repos.txt et le cloner ?'), t('It is then managed like the other repositories of the fleet: review, commit, versions.', 'Il est ensuite géré comme les autres dépôts de la flotte : relecture, commit, versions.'), t('Add and clone', 'Ajouter et cloner'))) return out(t('Cancelled.', 'Annulé.'), 'dim');
        await api.reposAdd({ _: [name], flags: {} }, { out, api });
        target = repoDir(name);
        if (!await starter.exists(path.join(target, '.git'))) throw Error(t('Clone failed: ', 'Le clonage a échoué : ') + name);
      }
      let list = (await pluginList()).filter(p => p.state !== 'invalid' && p.manifest);
      if (a.flags.only) { const only = String(a.flags.only).split(','); list = list.filter(p => only.includes(p.id)); }
      if (!list.length) return out(t('No plugin to publish.', 'Aucun plugin à publier.'), 'warn');
      let plan = await plugins.publishPlan(list, target);
      // a plugin whose files changed keeps a new version: the ones of the starter get their patch version raised
      if (plan.stale.length) {
        const mine = list.filter(p => plan.stale.includes(p.id) && p.origin === 'starter');
        const builtin = plan.stale.filter(id => !mine.some(p => p.id === id));
        if (builtin.length) out(t('Changed without a new version (built-in, raise it in corral/plugins/<id>/corral-plugin.json): ', 'Modifiés sans nouvelle version (intégrés, à monter dans corral/plugins/<id>/corral-plugin.json) : ') + builtin.join(', '), 'warn');
        if (mine.length && await confirm(t('Raise the version of ', 'Monter la version de ') + mine.map(p => p.id).join(', ') + ' ?', t('Their files changed since they were published with the same version. The patch version is raised in corral-plugin.json (approve them again after).', 'Leurs fichiers ont changé depuis leur publication avec la même version. La version de correctif est montée dans corral-plugin.json (à réapprouver ensuite).'), t('Raise', 'Monter'))) {
          for (const p of mine) {
            const file = path.join(p.dir, 'corral-plugin.json');
            const m = JSON.parse(await fs.readFile(file, 'utf8'));
            m.version = m.version.replace(/^(\d+)\.(\d+)\.(\d+).*$/, (_x, x, y, z) => x + '.' + y + '.' + (+z + 1));
            await fs.writeFile(file, JSON.stringify(m, null, 2) + '\n');
            out(p.id + ' → ' + m.version, 'ok');
          }
          list = (await pluginList()).filter(p => list.some(x => x.id === p.id));
          plan = await plugins.publishPlan(list, target);
        }
      }
      const versionsMoved = list.filter(p => (plan.previous?.plugins || []).find(x => x.id === p.id)?.version !== p.manifest.version);
      if (!plan.add.length && !plan.update.length && !plan.remove.length && !versionsMoved.length) return out(name + t(' already holds these plugins.', ' contient déjà ces plugins.'), 'ok');
      if (!await confirm(t('Write ', 'Écrire ') + list.length + t(' plugin(s) into ', ' plugin(s) dans ') + name + ' ?', list.map(p => '· ' + p.id + ' ' + p.manifest.version + (p.origin === 'library' ? t(' (library)', ' (bibliothèque)') : '')).join('\n') + '\n\n' + plan.add.length + t(' new, ', ' nouveaux, ') + plan.update.length + t(' changed, ', ' modifiés, ') + plan.remove.length + t(' removed, in plugins/<id>/ and catalog.json. The rest of the repository is not touched. Nothing is committed.', ' retirés, dans plugins/<id>/ et catalog.json. Le reste du dépôt n’est pas touché. Rien n’est commité.'), t('Write', 'Écrire'))) return out(t('Cancelled.', 'Annulé.'), 'dim');
      const catalog = await plugins.publishInto(list, target, plan, { corralVersion: CORRAL_VERSION });
      out(name + ' · ' + catalog.plugins.length + t(' plugin(s) in catalog.json', ' plugin(s) dans catalog.json'), 'ok');
      out(t('Review and commit from Changes of ', 'Relisez et commitez depuis Modifications de ') + name + t('; install one elsewhere with `corral plugin install <url>#plugins/<id>`.', ' ; installation ailleurs avec `corral plugin install <url>#plugins/<id>`.'), 'info');
      await record?.('Plugins written into ' + name + ': ' + list.map(p => p.id + '@' + p.manifest.version).join(', '));
      await push();
      await postPlugins();
      post({ type: 'plugins:repo', data: await pluginsRepoState().catch(() => null) });
    },
    async unlock(a, { out }) {
      const name = a.flags.repo || a._[0];
      if (!name) throw Error('--repo <name>');
      const lock = await staleGitLock(repoDir(name));
      if (!lock) return out(t('No git lock in ', 'Aucun verrou git dans ') + name + '.', 'ok');
      const seconds = Math.round(lock.age / 1000);
      if (!lock.stale) return out(t('A git command is probably running (lock ', 'Une commande git tourne probablement (verrou de ') + seconds + t(' s old). Wait a moment.', ' s). Patientez un instant.'), 'warn');
      if (!await confirm(t('Remove the git lock of ', 'Supprimer le verrou git de ') + name + ' ?', lock.path + ' · ' + seconds + ' s · ' + t('Only if no git program is running on this repository.', 'Seulement si aucun programme git ne tourne sur ce dépôt.'), t('Remove', 'Supprimer'))) return out(t('Cancelled.', 'Annulé.'), 'dim');
      await fs.rm(lock.path, { force: true });
      out(t('Lock removed: ', 'Verrou supprimé : ') + lock.path, 'ok');
    },
    async forgeStatus(_a, { out }) {
      forgeCache = { at: Date.now(), value: await forge.status() };
      const f = forgeCache.value;
      if (f.state === 'error') return out(f.error, 'bad');
      out(f.label + ' · ' + f.host + ' · ' + (f.org || t('no namespace (CORRAL_ORG)', 'pas d’espace de noms (CORRAL_ORG)')) + ' · ' + t('clone over ', 'clone en ') + f.protocol, 'head');
      if (f.state === 'connected') out(t('Connected as ', 'Connecté en tant que ') + (f.login || '?') + ' · ' + t('token from ', 'jeton : ') + f.source, 'ok');
      else if (f.state === 'unreachable') out(t('The API does not answer: ', 'L’API ne répond pas : ') + (f.error || f.host) + t(' (CORRAL_API_URL if it lives elsewhere).', ' (CORRAL_API_URL si elle est ailleurs).'), 'warn');
      else out(t('Not connected. `corral forge login` stores a token (hidden prompt).', 'Non connecté. `corral forge login` enregistre un jeton (saisie masquée).'), 'warn');
      await push(false);
    },
    async forgeLogin(_a, { out }) {
      const fw = await forge.describe();
      const choices = [
        { label: '$(key) ' + t('Enter a token', 'Saisir un jeton'), id: 'token', description: t('kept in VS Code secret storage', 'gardé dans le stockage secret de VS Code') },
        { label: '$(link-external) ' + t('Create a token on ', 'Créer un jeton sur ') + fw.label, id: 'page', description: forge.tokenPage(fw).replace(/^https:\/\//, '') },
        ...(fw.kind === 'github' ? [{ label: '$(github) ' + t('Sign in with GitHub CLI', 'Se connecter avec GitHub CLI'), id: 'gh', description: 'gh auth login' }] : []),
      ];
      const pick = await vscode.window.showQuickPick(choices, { title: fw.label + ' · ' + fw.host, placeHolder: t('How should Corral reach the forge?', 'Comment Corral accède-t-il à la forge ?') });
      if (!pick) return out(t('Cancelled.', 'Annulé.'), 'dim');
      if (pick.id === 'page') { await vscode.env.openExternal(vscode.Uri.parse(forge.tokenPage(fw))); out(t('Create the token, then run `corral forge login` again and paste it.', 'Créez le jeton, puis relancez `corral forge login` et collez-le.'), 'info'); return; }
      if (pick.id === 'gh') { ghSignIn(fw.host); out(t('Finish the sign-in in the terminal, then `corral forge`.', 'Terminez la connexion dans le terminal, puis `corral forge`.'), 'info'); return; }
      const value = await vscode.window.showInputBox({ prompt: t('Access token for ', 'Jeton d’accès pour ') + fw.label + ' (' + fw.host + ')', password: true, ignoreFocusOut: true, validateInput: v => (/\s/.test(v.trim()) ? t('A token has no spaces.', 'Un jeton ne contient pas d’espace.') : null) });
      if (!value?.trim()) return out(t('Cancelled.', 'Annulé.'), 'dim');
      await forge.storeToken(fw.host, value.trim());
      await record?.('Forge token stored for ' + fw.host);
      await api.forgeStatus({}, { out });
    },
    async forgeLogout(_a, { out }) {
      const fw = await forge.describe();
      if (!await confirm(t('Forget the stored token for ', 'Oublier le jeton enregistré pour ') + fw.host + ' ?', t('Tokens from the environment, corral.env or GitHub CLI are not touched.', 'Les jetons de l’environnement, de corral.env ou de GitHub CLI ne sont pas touchés.'), t('Forget', 'Oublier'))) return out(t('Cancelled.', 'Annulé.'), 'dim');
      await forge.forgetToken(fw.host);
      out(t('Stored token removed for ', 'Jeton enregistré supprimé pour ') + fw.host, 'ok');
      await api.forgeStatus({}, { out });
    },
    async reposRemote(a, { out }) {
      const w = needStarter();
      const { main, all } = await knownForges();
      if (!main?.org) throw NO_ORG();
      // what the workspace already has, each at its own address
      const known = new Set();
      for (const r of fleet) { const o = await addressOf(path.join(w.workspace, r.name)); known.add(o ? placeOf(o.host, o.org) + '/' + o.repo.toLowerCase() : placeOf(main.host, main.org) + '/' + r.name.toLowerCase()); }
      const groups = [];
      for (const { fw, rows, error } of await listAll(all, main)) {
        const first = fw === main;
        if (error && first) throw Error(error);
        const kept = rows.filter(r => !r.archived || a.flags.all);
        const missing = kept.filter(r => !known.has(placeOf(fw.host, fw.org) + '/' + r.name.toLowerCase()));
        out(fw.label + ' · ' + fw.host + '/' + fw.org + ' : ' + (error || kept.length + t(' repositories, ', ' dépôts, ') + missing.length + t(' not in repos.txt', ' absents de repos.txt')), error ? 'warn' : 'head');
        for (const r of missing) out(r.name.padEnd(32) + (r.private ? t('private', 'privé') : 'public') + (r.archived ? t(' · archived', ' · archivé') : ''), 'info');
        groups.push({ place: fw.host + '/' + fw.org, label: forgeName(fw, main), main: first, error: error || '', repos: missing });
      }
      post({ type: 'remote:repos', groups });
      if (groups[0]?.repos.length) out(t('Add one: corral repos add <name>', 'En ajouter un : corral repos add <nom>'), 'dim');
    },
    /** The repositories of the forge, ticked into repos.txt. */
    async reposPick(_a, { out }) {
      const w = needStarter();
      const fw = await forge.describe();
      if (!fw.org) throw NO_ORG();
      const listed = new Set(starter.repos((await starter.readText(w.repos)) || '').map(r => r.name.toLowerCase()));
      const own = path.basename(w.starter).toLowerCase();
      const rows = (await forge.listRepos(fw)).filter(r => !r.archived && !listed.has(r.name.toLowerCase()) && r.name.toLowerCase() !== own && starter.REPO_NAME.test(r.name));
      if (!rows.length) { out(t('No other repository in ', 'Aucun autre dépôt dans ') + fw.org + ' (' + fw.host + t('). Create one: corral init <name>', '). En créer un : corral init <nom>'), 'info'); return []; }
      const picks = await vscode.window.showQuickPick(rows.map(r => ({ label: r.name, description: r.private ? t('private', 'privé') : 'public', picked: true })), { canPickMany: true, ignoreFocusOut: true, title: t('Repositories of the fleet', 'Dépôts de la flotte') + ' · ' + fw.org, placeHolder: t('The ticked ones go into repos.txt; nothing is cloned yet.', 'Les dépôts cochés vont dans repos.txt ; rien n’est encore cloné.') });
      const names = (picks || []).map(p => p.label);
      if (!names.length) { out(t('Nothing added.', 'Rien n’a été ajouté.'), 'dim'); return []; }
      await writeRepos(text => { let cur = text, changed = false; for (const n of names) { const x = starter.edit.add(cur, n); if (x.changed) { cur = x.text; changed = true; } } return { text: cur, changed }; });
      out(names.length + t(' repositories added to repos.txt', ' dépôts ajoutés à repos.txt'), 'ok');
      await push();
      return names;
    },
    async initRepo(a, ctx) {
      needStarter();
      const name = a._[0];
      starter.assertName(name);
      const fw = await forge.describe();
      if (!fw.org) throw Error(t('Set CORRAL_ORG in corral.env first.', 'Définissez d’abord CORRAL_ORG dans corral.env.'));
      const org = fw.org;
      if (await starter.exists(repoDir(name))) {
        // Existing local source: use exactly the same adoption path as Add/Clone,
        // rather than auto-initialising a remote with an unrelated README.
        if (a.flags.public) throw Error(t('Import creates missing repositories privately. Change visibility on the forge after review.', 'L’import crée les dépôts manquants en privé. Modifiez la visibilité sur la forge après vérification.'));
        await assertPlainFolder(repoDir(name));
        await writeRepos(text => starter.edit.add(text, name));
        const adopted = await api.clone({ _: [name], flags: {} }, ctx);
        if (adopted) await api.conform({ _: [], flags: { repo: name } }, ctx);
        return;
      }
      if (!await confirm(t('Create ', 'Créer ') + org + '/' + name + t(' on ', ' sur ') + fw.label + (a.flags.public ? t(' (public)', ' (public)') : t(' (private)', ' (privé)')) + ' ?', fw.host + ' · ' + t('The repository is created on the forge, added to repos.txt, cloned, then its starter files are proposed.', 'Le dépôt est créé sur la forge, ajouté à repos.txt, cloné, puis ses fichiers de base sont proposés.'), t('Create', 'Créer'))) return ctx.out(t('Nothing created.', 'Rien n’a été créé.'), 'dim');
      const url = await forge.createRepo(fw, name, { isPrivate: !a.flags.public });
      ctx.out(t('Created on ', 'Créé sur ') + fw.label + ' : ' + url, 'ok');
      await writeRepos(text => starter.edit.add(text, name));
      await api.clone({ _: [name], flags: {} }, ctx);
      await api.conform({ _: [], flags: { repo: name, fix: true } }, ctx);
    },
    async setup(a, ctx) {
      needStarter();
      ctx.out(t('1. Clones and workspace file', '1. Clones et fichier d’espace de travail'), 'head');
      await api.bootstrap(a, ctx);
      ctx.out(t('2. Conformity', '2. Conformité'), 'head');
      if (a.flags.repo) await api.conform({ _: [], flags: { repo: a.flags.repo, fix: true } }, ctx);
      else await api.doctor(a, ctx);
      ctx.out(t('Next: fix what is missing from the Conformity screen, then set up the pipeline (CI).', 'Ensuite : corrigez ce qui manque depuis l’écran Conformité, puis mettez en place le pipeline (CI).'), 'dim');
    },
    async doctor(_a, { out }) {
      needStarter();
      await scanFleet();
      for (const r of fleet.filter(x => x.enabled)) {
        const rows = await conformity.check(r.dir, gitFor(r.dir));
        conformityCache.set(r.name, rows);
        const s = conformity.score(rows);
        const missing = rows.filter(x => x.ok === false).map(x => x.id);
        out(r.name.padEnd(28) + ' ' + s.ok + '/' + s.total + (missing.length ? '  ' + missing.join(' ') : ''), !r.cloned ? 'warn' : s.ok === s.total ? 'ok' : 'info');
      }
      const lines = ['# ' + t('Conformity of the fleet', 'Conformité de la flotte'), '', new Date().toISOString().slice(0, 16).replace('T', ' '), '', '| ' + t('Repository', 'Dépôt') + ' | ' + t('Score', 'Score') + ' | ' + t('Missing', 'Manque') + ' |', '|---|---|---|'];
      for (const [name, rows] of conformityCache) { const sc = conformity.score(rows); lines.push('| ' + name + ' | ' + sc.ok + '/' + sc.total + ' | ' + rows.filter(x => x.ok === false).map(x => x.id).join(', ') + ' |'); }
      const report = await outputs.writeReport(where.out, 'conformity-' + new Date().toISOString().slice(0, 10) + '.md', lines.join('\n') + '\n').catch(() => '');
      if (report) out(t('Report: ', 'Rapport : ') + report, 'dim');
      await push(false);
    },
    async conform(a, ctx) {
      const name = a.flags.repo || a._[0];
      if (!name) throw Error(t('Which repository? --repo <name>', 'Quel dépôt ? --repo <nom>'));
      const dir = repoDir(name);
      const rows = await conformity.check(dir, gitFor(dir));
      conformityCache.set(name, rows);
      const lang = fr() ? 'fr' : 'en';
      for (const c of conformity.CHECKS) {
        const r = rows.find(x => x.id === c.id);
        ctx.out((r.ok ? '✓ ' : r.ok === null ? '· ' : '✗ ') + c.title[lang] + (r.detail && !r.ok ? '  (' + r.detail + ')' : ''), r.ok ? 'ok' : r.ok === null ? 'dim' : 'bad');
      }
      await push(false);
      if (a.flags.fix) await api.fix({ repo: name, ids: rows.filter(r => r.ok === false).map(r => r.id) }, ctx);
    },
    /**
     * Writes what is missing in one repository, each file at its place under its name, without a preview per file:
     * nothing is committed (the changes show in Changes), an existing file is never overwritten (a .gitignore is
     * completed), a file that needs a value first (CORRAL_OWNER…) is left out and said so.
     */
    async fix({ repo, ids }, { out }) {
      const dir = repoDir(repo);
      let vaultDoc;
      if (ids.includes('environment')) { try { vaultDoc = vaultfile.environmentDoc(await unlock(), repo); } catch { vaultDoc = undefined; } }
      const kind = await gitFor(dir).forge().catch(() => 'github');
      const ctx = { repo, env: settings(), vaultDoc, holder: await holder(), forge: kind };
      const written = [], skipped = [];
      const write = async (rel, text, mode) => {
        const target = await migration.safeDestination(dir, rel);
        await fs.mkdir(path.dirname(target), { recursive: true });
        await starter.writeAtomic(target, text, mode);
        if (mode) await fs.chmod(target, mode).catch(() => undefined);
        written.push(rel);
      };
      for (const id of ids) {
        const check = conformity.CHECKS.find(c => c.id === id);
        if (check?.fix === 'clone') { skipped.push(repo + t(': clone it first', ' : clonez-le d’abord')); continue; }
        if (check?.fix === 'untrack') { skipped.push(t('tracked .env files: import them into the vault, then git rm --cached', 'fichiers .env suivis : importez-les dans le coffre, puis git rm --cached')); continue; }
        if (check?.fix === 'remove') {
          const extra = await conformity.legacyWorkflows(dir);
          if (!extra.length) continue;
          // a scheduled backup is not an old pipeline: nothing is deleted before the files are named
          if (!await confirm(repo + t(': delete these workflows?', ' : supprimer ces workflows ?'), extra.join('\n') + t('\n\nThey run beside the pipeline and ci/ci.yml does not name them. To keep one (a schedule, a build on demand), cancel and add it to ci/ci.yml:\n\ncompanions:\n  backup.yml: why it is not a step of the pipeline', '\n\nIls tournent à côté du pipeline et ci/ci.yml ne les nomme pas. Pour en garder un (une tâche planifiée, un build à la demande), annulez et ajoutez-le à ci/ci.yml :\n\ncompanions:\n  backup.yml: pourquoi ce n’est pas une étape du pipeline'), t('Delete', 'Supprimer'))) { skipped.push(extra.join(', ') + t(' (kept)', ' (gardé)')); continue; }
          for (const rel of extra) { await fs.rm(path.join(dir, ...rel.split('/')), { force: true }); written.push(rel + t(' (removed)', ' (supprimé)')); }
          continue;
        }
        if (id === 'contract') {
          const starterFiles = await migration.projectStarter(dir).catch(() => []);
          const contract = starterFiles.find(f => f.path === 'ci/ci.yml');
          if (contract) await write('ci/ci.yml', contract.content); else skipped.push('ci/ci.yml');
          continue;
        }
        if (id === 'pipeline') continue; // after the contract, below
        const p = await conformity.propose(dir, id, ctx);
        if (!p) continue;
        if (p.needs) { skipped.push(p.file + t(' (set ', ' (définissez ') + p.needs + t(' in corral.env first)', ' dans corral.env d’abord)')); continue; }
        await write(p.file, p.text, p.mode);
        if (p.note) out(p.note, 'info');
      }
      if (ids.includes('pipeline')) {
        try {
          const plan = await migration.workflowPlan(dir, kind);
          const files = plan.filter(f => !['current', 'modified', 'unmanaged'].includes(f.state));
          for (const f of files) await write(f.path, f.content);
          if (!files.length) skipped.push(t('pipeline: nothing to generate (hand-edited files are left as they are)', 'pipeline : rien à générer (les fichiers modifiés à la main sont laissés tels quels)'));
        } catch (e) { skipped.push(t('pipeline: ', 'pipeline : ') + e.message); }
      }
      for (const f of written) out(t('Written: ', 'Écrit : ') + f, 'ok');
      for (const f of skipped) out(t('Left out: ', 'Laissé : ') + f, 'warn');
      if (written.length) {
        await record?.('Conformity: wrote ' + written.length + ' file(s) in ' + repo);
        post({ type: 'toast', tone: 'ok', text: repo + ' · ' + written.length + t(' file(s) written, to commit from Changes', ' fichier(s) écrit(s), à commiter depuis Modifications') + (skipped.length ? ' · ' + skipped.length + t(' left out', ' laissé(s)') : '') });
      } else post({ type: 'toast', tone: skipped.length ? 'bad' : '', text: skipped.length ? skipped.join(' · ') : t('Nothing to write.', 'Rien à écrire.') });
      conformityCache.set(repo, await conformity.check(dir, gitFor(dir)));
      await push(false);
    },

    // corral.env
    async envState(_a, { out }) {
      const w = needStarter();
      out(w.env + (await starter.exists(w.env) ? '' : t(' (not created yet)', ' (pas encore créé)')), 'dim');
      for (const r of envfile.state(envText, process.env, derived).filter(x => x.set)) out(r.key.padEnd(26) + ' ' + (r.shown || '""') + '  ' + r.source, r.source === 'process' ? 'info' : 'ok');
      out(t('Unset keys: Environment screen, or `corral help env`.', 'Clés non définies : écran Environnement, ou `corral help env`.'), 'dim');
    },
    async envSet(a, { out }) {
      const key = a._[0];
      envfile.assertKey(key);
      let value = a._.slice(1).join(' ');
      if (envfile.isSecret(key)) {
        if (value) out(t('A secret value is never taken from the command line: it is asked instead.', 'Une valeur secrète n’est jamais prise sur la ligne de commande : elle est demandée.'), 'warn');
        value = await vscode.window.showInputBox({ prompt: key, password: true, ignoreFocusOut: true });
      } else if (!value) value = await vscode.window.showInputBox({ prompt: key, value: envfile.parse(envText)[key] || '', ignoreFocusOut: true });
      if (value === undefined) return out(t('Cancelled.', 'Annulé.'), 'dim');
      await writeEnv(text => envfile.set(text, key, value));
      out(t('Set in corral.env: ', 'Défini dans corral.env : ') + key, 'ok');
      await push(false);
    },
    async envUnset(a, { out }) {
      await writeEnv(text => envfile.unset(text, a._[0]));
      out(t('Removed from corral.env: ', 'Retiré de corral.env : ') + a._[0], 'ok');
      await push(false);
    },
    /**
     * corral env clean: takes out of corral.env what is there for nothing (core/envfile.cjs, cleanup). A value whose
     * place is another file or setting goes there first; the former corral.env is kept in the backups.
     */
    async envClean(_a, { out }) {
      const w = needStarter();
      const plan = envfile.cleanup(envText, { derived });
      if (!plan.length) return out(t('corral.env has nothing to clean: every key it sets is read, and says something of its own.', 'Rien à nettoyer dans corral.env : chaque clé définie est lue, et dit quelque chose qui lui est propre.'), 'ok');
      const file = envfile.parse(envText);
      const say = x => x.key + ' : ' + (x.kind === 'move' ? '→ ' + x.to : t(x.why.en, x.why.fr));
      for (const x of plan) out(say(x), 'info');
      if (!await confirm(t('Clean corral.env: ', 'Nettoyer corral.env : ') + plan.length + t(' key(s)?', ' clé(s) ?'), plan.slice(0, 25).map(say).join('\n') + (plan.length > 25 ? '\n…' : '') + t('\n\nThe values to move are written in their place first. The current file is kept in .corral/out/backups/env.', '\n\nLes valeurs à déplacer sont d’abord écrites à leur place. Le fichier actuel est gardé dans .corral/out/backups/env.'), t('Clean', 'Nettoyer'))) return out(t('Cancelled.', 'Annulé.'), 'dim');
      const done = new Set(plan.filter(x => x.kind !== 'move').map(x => x.key));
      const has = k => plan.some(x => x.key === k && x.kind === 'move');
      const json = async (name, change) => {
        const target = await migration.safeDestination(w.starter, name);
        const text = await fs.readFile(target, 'utf8').catch(e => { if (e.code === 'ENOENT') return '{}'; throw e; });
        const next = JSON.stringify(change(JSON.parse(text)), null, 2) + '\n';
        await fs.mkdir(path.dirname(target), { recursive: true });
        if (next !== text) await starter.writeAtomic(target, next);
      };
      const tryMove = async (keys, work) => { try { await work(); keys.forEach(k => done.add(k)); } catch (e) { out(keys.join(', ') + t(': left as it is, ', ' : laissée telle quelle, ') + e.message, 'warn'); } };
      const ai = ['CORRAL_AI_PROVIDER', 'CORRAL_AI_MODEL'].filter(has);
      if (ai.length) await tryMove(ai, () => json('corral.ai.json', data => {
        const provider = (file.CORRAL_AI_PROVIDER || Object.keys(data.selected || {})[0] || 'anthropic').toLowerCase();
        if (!assistant.PROVIDERS[provider]) throw Error(t('unknown provider ', 'fournisseur inconnu ') + provider);
        const model = file.CORRAL_AI_MODEL || data.selected?.[provider] || assistant.PROVIDERS[provider].model;
        return { ...data, models: { ...(data.models || {}), ...(model ? { [provider]: [...new Set([...(data.models?.[provider] || []), model])] } : {}) }, selected: { [provider]: model, ...Object.fromEntries(Object.entries(data.selected || {}).filter(([k]) => k !== provider)) } };
      }));
      if (has('CORRAL_LICENSE_HOLDER')) await tryMove(['CORRAL_LICENSE_HOLDER'], () => json('legal/profile.json', data => ({ ...data, entity: file.CORRAL_LICENSE_HOLDER })));
      // VS Code settings: these keys were not read any more, so a setting already chosen stays
      const inSettings = { hostedRunnerLabel: 'CORRAL_RUNNER_HOSTED', runnerLabels: 'CORRAL_RUNNER_LABELS', auditEndpoint: 'CORRAL_AUDIT_URL', docsLanguage: 'CORRAL_DOC_LANG' };
      const legacy = migration.readLegacySettings(envText, w.env);
      for (const [setting, key] of Object.entries(inSettings)) if (has(key)) await tryMove([key], async () => {
        const x = legacy.find(l => l.key === setting);
        if (!x) throw Error(t('its value is not valid for ', 'sa valeur n’est pas valable pour ') + 'corral.' + setting);
        if (cfg().inspect?.(setting)?.globalValue === undefined) await cfg().update(setting, x.value, vscode.ConfigurationTarget.Global);
      });
      const backup = path.join(w.out, 'backups', 'env', new Date().toISOString().replace(/[:.]/g, '-') + '.env');
      await fs.mkdir(path.dirname(backup), { recursive: true });
      await starter.writeAtomic(backup, envText, 0o600);
      await writeEnv(text => [...done].reduce((x, k) => envfile.unset(x, k), text));
      out(done.size + t(' key(s) taken out of corral.env; the former file: ', ' clé(s) retirée(s) de corral.env ; l’ancien fichier : ') + backup, 'ok');
      await record?.('corral.env cleaned: ' + done.size + ' key(s)');
      await push(false);
    },
    /** corral env scan: the keys the code reads, where, and whether the vault has them; then the keys of the vault found nowhere. */
    async envScan(a, { out }) {
      needStarter();
      const targets = (await pluginFleet()).filter(r => r.cloned && (a.flags.repo ? r.name === a.flags.repo : r.enabled));
      if (!targets.length) throw Error(a.flags.repo ? a.flags.repo + t(': not cloned', ' : pas cloné') : t('No cloned repository.', 'Aucun dépôt cloné.'));
      const inventory = session ? vaultfile.inventory(session.payload) : null;
      if (!inventory) out(t('The vault is locked: what it holds is not compared (corral vault unlocks it).', 'Le coffre est verrouillé : son contenu n’est pas comparé (corral vault l’ouvre).'), 'dim');
      const holds = (repo, key) => [repo, 'shared'].map(s => inventory?.find(x => x.scope === s)?.keys.find(k => k.key === key)).find(Boolean);
      const at = x => x.file + ':' + x.line;
      for (const r of targets) {
        const s = await envscan.scan(grep, r.dir);
        const own = inventory?.find(x => x.scope === r.name)?.keys.map(k => k.key) || [];
        const names = Object.keys(s.keys).sort();
        if (!names.length && !own.length) continue;
        out(r.name + ' · ' + names.length + t(' key(s) read by the code', ' clé(s) lue(s) par le code'), 'head');
        for (const k of names) {
          const v = holds(r.name, k);
          const envs = v ? environments.ids().filter(e => v.envs?.includes(e)).join(', ') || t('empty', 'vide') : t('not in the vault', 'absente du coffre');
          out('  ' + k.padEnd(34) + ' ' + at(s.keys[k][0]) + (s.keys[k].length > 1 ? ' (+' + (s.keys[k].length - 1) + ')' : '') + (inventory ? '  · ' + envs : ''), !inventory || v ? 'info' : 'warn');
        }
        for (const p of s.prefixes) out('  ' + p.prefix + '…' + t('  name built in ', '  nom construit dans ') + at(p), 'dim');
        if (s.computed.length) out(t('  names that cannot be known, read in ', '  noms impossibles à connaître, lus dans ') + s.computed.slice(0, 5).map(at).join(', '), 'dim');
        const rest = own.filter(k => !s.keys[k]);
        if (rest.length) {
          const u = await envscan.usage(grep, r.dir, rest);
          const plan = {}; for (const e of Object.keys(environments.onForge())) for (const x of (await vaultPlanOf(r.name, e).catch(() => ({ entries: [] }))).entries) if (x.referenced) plan[x.key] = true;
          const none = rest.filter(k => !u[k].length && !plan[k]);
          if (none.length) out(t('  in the vault, found neither in the code nor in the pipelines: ', '  dans le coffre, trouvées ni dans le code ni dans les pipelines : ') + none.join(', '), 'warn');
        }
      }
    },
    /** Fills corral.env with what nothing else holds (the owner, from the forge account); never overwrites. */
    async envDetect(_a, { out }) {
      const r = await seedEnv();
      if (!r.entries.length) return out(t('Nothing more to detect: corral.env already says what Corral can tell.', 'Rien de plus à détecter : corral.env dit déjà ce que Corral peut savoir.'), 'dim');
      out((r.created ? t('corral.env created: ', 'corral.env créé : ') : t('Added to corral.env: ', 'Ajouté à corral.env : ')) + r.entries.map(e => e.key + '=' + e.value).join(', '), 'ok');
      await push(false);
    },
    async theme(a, { out }) {
      const value = a._[0];
      if (!['auto', 'light', 'dark'].includes(value)) return out(t('Theme: ', 'Thème : ') + (cfg().get('theme') || 'auto') + t('  (auto | light | dark)', '  (auto | light | dark)'));
      await cfg().update('theme', value, vscode.ConfigurationTarget.Global);
      lookCache.at = 0; out(t('Theme: ', 'Thème : ') + value, 'ok'); await push(false);
    },
    async style(a, { out }) {
      const value = a._[0];
      if (!['organization', 'corral'].includes(value)) {
        const look = await appearanceState();
        return out(t('Style: ', 'Style : ') + look.style + (look.brand ? ' · ' + (look.brand.name || look.brand.source) : '') + '  (organization | corral)');
      }
      await cfg().update('style', value, vscode.ConfigurationTarget.Global);
      lookCache.at = 0; out(t('Style: ', 'Style : ') + value, 'ok'); await push(false);
    },
    async pluginList(_a, { out }) {
      const list = await pluginList();
      if (!list.length) return out(t('No plugin.', 'Aucun plugin.'), 'dim');
      for (const p of list) out(p.id.padEnd(16) + (p.manifest?.version || '').padEnd(9) + p.state.padEnd(12) + p.origin.padEnd(9) + (p.manifest?.name || '') + (p.problems.length ? '  · ' + p.problems.join(' · ') : ''), p.state === 'enabled' ? 'ok' : p.state === 'invalid' || p.state === 'approve' ? 'warn' : 'dim');
    },
    async pluginEnable(a, { out }) {
      const w = needStarter();
      const p = await findPlugin(a._[0]);
      if (p.state === 'invalid' || p.state === 'incompatible') throw Error(p.id + ' : ' + (p.problems.join(' · ') || t('needs another version of Corral: ', 'demande une autre version de Corral : ') + p.manifest.engines?.corral));
      const perms = (p.manifest.permissions || []).map(x => '· ' + (PERMISSION_TEXT()[x] || x)).join('\n') || t('· nothing beyond its own output', '· rien d’autre que sa propre sortie');
      if (!await confirm((p.state === 'approve' ? t('Approve the new files of ', 'Approuver les nouveaux fichiers de ') : t('Enable ', 'Activer ')) + p.manifest.name + ' ' + p.manifest.version + ' ?', t('It may:\n', 'Il pourra :\n') + perms + '\n\n' + t('A plugin is Node code that runs on this computer: enable only plugins you trust. The SHA-256 of its files is recorded in corral.plugins.json: if they change, it stops until approved again.', 'Un plugin est du code Node qui s’exécute sur cet ordinateur : n’activez que des plugins de confiance. Le SHA-256 de ses fichiers est noté dans corral.plugins.json : s’ils changent, il s’arrête jusqu’à une nouvelle approbation.'), p.state === 'approve' ? t('Approve', 'Approuver') : t('Enable', 'Activer'))) return out(t('Nothing changed.', 'Rien n’a changé.'), 'dim');
      await plugins.setEnabled(w.starter, p, true);
      await record?.('Enabled the plugin ' + p.id + ' ' + p.manifest.version);
      out(t('Enabled: ', 'Activé : ') + p.id + ' (' + p.integrity.slice(0, 19) + '…)', 'ok');
      await postPlugins();
    },
    async pluginRemove(a, { out }) {
      const w = needStarter();
      const p = await findPlugin(a._[0]);
      if (p.origin !== 'starter') throw Error(t('A plugin of the library cannot be removed: disable it.', 'Un plugin de la bibliothèque ne se retire pas : désactivez-le.'));
      if (!await confirm(t('Remove the plugin ', 'Retirer le plugin ') + p.manifest.name + ' ?', t('Its folder plugins/', 'Son dossier plugins/') + p.id + t(' goes to the backups of Corral (not deleted), and it leaves corral.plugins.json. Commit the change.', ' part dans les sauvegardes de Corral (pas supprimé), et il quitte corral.plugins.json. Commitez le changement.'), t('Remove', 'Retirer'))) return out(t('Nothing changed.', 'Rien n’a changé.'), 'dim');
      const to = await plugins.remove(w.starter, p, path.join(w.out, 'backups', 'plugins'));
      await record?.('Removed the plugin ' + p.id);
      out(t('Removed: ', 'Retiré : ') + p.id + t(' (copy in ', ' (copie dans ') + to + ')', 'ok');
      await postPlugins();
    },
    /** The map of the ecosystem (repos.deps.txt): checked against repos.txt, both put in release order with --fix, drawn and opened. */
    async ecosystem(a, { out }) {
      const w = needStarter();
      const file = path.join(w.starter, ecosystem.FILE);
      const { deps, repos } = await withFileLock(w.repos, async () => {
        const before = await readDependencyMap(file);
        const listed = (await starter.readText(w.repos)) || '';
        let deps = before ?? '# The ecosystem: one repository per line, in release order. [deps=a, b] [kind=library|service|app|site|tool|content|other]\n' + starter.repos(listed).map(r => r.name).join('\n') + '\n';
        let repos = listed;
        if (a.flags.fix) {
          const repair = ecosystem.addMissing(deps, repos);
          const checked = ecosystem.check(repair.text, repos);
          if (checked.problems.length) throw Error(checked.problems.join('\n'));
          deps = repair.text;
          if (checked.warnings.length) {
            const ordered = ecosystem.reorder(deps, repos);
            deps = ordered.deps; repos = ordered.repos;
          }
          if (repair.added.length) out(t('Added without dependencies: ', 'Ajoutés sans dépendances : ') + repair.added.join(', '), 'ok');
        }
        await writeInventory(w, listed, repos, before, deps);
        if (before === null) out(t('Written: ', 'Écrit : ') + ecosystem.FILE + t(' (review the dependencies)', ' (vérifiez les dépendances)'), 'ok');
        if (a.flags.fix) out(t('Both files are in release order.', 'Les deux fichiers sont dans l’ordre de release.'), 'ok');
        return { deps, repos };
      });
      if (a.flags.fix) await scanFleet();
      const env = settings();
      const m = ecosystem.model(deps, repos, { web: 'https://' + (env.CORRAL_HOST || 'github.com'), org: env.CORRAL_ORG || '' });
      for (const p of m.problems) out(p, 'bad');
      for (const x of m.warnings) out(x, 'warn');
      if (m.problems.length) return;
      const title = (m.nodes[0]?.url.split('/').slice(-2, -1)[0] || env.CORRAL_ORG || 'Fleet') + ' ecosystem';
      await starter.writeAtomic(path.join(w.starter, 'ECOSYSTEM.md'), ecosystem.markdown(m, { title }));
      await fs.mkdir(path.join(w.starter, 'ecosystem'), { recursive: true });
      const page = path.join(w.starter, 'ecosystem', 'index.html');
      await starter.writeAtomic(page, ecosystem.html(m, { title }));
      m.waves.forEach((wv, i) => out(t('Wave ', 'Vague ') + (i + 1) + ' : ' + wv.join(', '), 'info'));
      out(t('Map: ', 'Carte : ') + 'ECOSYSTEM.md, ecosystem/index.html', 'ok');
      if (!a.flags['no-open']) void vscode.env.openExternal(vscode.Uri.file(page));
    },
    async pluginLibrary(_a, { out }) {
      const dir = await fetchLibrary();
      out(t('Library of plugins: ', 'Bibliothèque de plugins : ') + dir + t(' (used when no corral.plugins folder is in the workspace or set in corral.pluginsFolder)', ' (utilisée quand aucun dossier corral.plugins n’est dans l’espace de travail ni réglé dans corral.pluginsFolder)'), 'ok');
      await postPlugins();
    },
    async pluginDisable(a, { out }) { const w = needStarter(); const p = await findPlugin(a._[0]); await plugins.setEnabled(w.starter, p, false); out(t('Disabled: ', 'Désactivé : ') + p.id, 'ok'); await postPlugins(); },
    async pluginRun(a, ctx) {
      const [id, command] = a._;
      const p = await findPlugin(id);
      const args = { ...a.flags };
      ctx.out('▸ ' + p.manifest.name + ' · ' + command, 'info');
      // a table or a graph opens in a window of its own (a tab that can be moved, pinned, put in the side bar), unless
      // corral.pluginWindows is false: then over the screen, as before. What the command shows while it works opens it at
      // once, and what follows lands in the same view (`run`), as long as nobody acted in it.
      const run = 'r' + (++viewRuns);
      let shown = 0, windowTitle = '';
      const windowed = v => v && ['table', 'graph', 'pages'].includes(v.kind) && openPluginView && (vscode.remote() || cfg().get('pluginWindows') !== false);
      const open = async (value, partial) => {
        const v = value.view, update = shown++ > 0;
        if (!windowed(v)) return post({ type: 'plugin:result', id, command, value, run, partial, update });
        const title = (fr() ? p.manifest?.l10n?.fr?.name : '') || p.manifest.name;
        const cmd = (p.manifest.contributes?.commands || []).find(c => c.id === command);
        const ctitle = (fr() ? p.manifest?.l10n?.fr?.commands?.[command]?.title : '') || cmd?.title || command;
        windowTitle ||= v.title || command;
        await openPluginView({ id, command, title: ctitle === title ? title : title + ' · ' + ctitle, value, run, partial, update, window: windowTitle });
        if (!update) post({ type: 'plugin:result', id, command, value: { ...value, view: undefined }, windowed: true, partial });
        else if (!partial) post({ type: 'plugin:done', id, command });
      };
      let value;
      try {
        value = await plugins.runCommand(p, command, args, pluginHost(p, (x, tone) => { ctx.out(x, tone); post({ type: 'plugin:progress', id, command, text: String(x).slice(0, 200), tone: tone || '' }); }, v => open({ view: v }, true)), { token: ctx.token, language: lang() });
      } catch (e) {
        // what was shown stays, no longer waiting
        if (shown) await open({ view: null }, false).catch(() => undefined);
        throw e;
      }
      if (value?.rows) for (const r of value.rows.slice(0, 200)) ctx.out('  ' + String(r.name).padEnd(28) + (r.status ? String(r.status).padEnd(18) : '') + (r.detail || ''), r.state === 'bad' ? 'bad' : r.state === 'warn' ? 'warn' : r.state === 'ok' ? 'ok' : 'dim');
      if (value?.view || !shown) await open(value || { view: undefined }, false);
      else await open({ view: null }, false);
      // a plugin that changed a repository says which one: its screens read it again
      if (value?.refresh && typeof value.refresh === 'string') { post({ type: 'repo:changed', dir: value.refresh }); await push(); }
      return value;
    },
    async pluginNew(a, { out }) {
      const w = needStarter();
      const id = a._[0] || await vscode.window.showInputBox({ prompt: t('Id of the plugin (lowercase, dashes)', 'Identifiant du plugin (minuscules, tirets)'), validateInput: v => (/^[a-z][a-z0-9-]{1,39}$/.test(v) ? null : 'a-z, 0-9, -') });
      if (!id) return;
      const dir = await plugins.scaffold(w.starter, { id, name: a.flags.name || id, description: a.flags.description || '' });
      out(t('Plugin written: ', 'Plugin écrit : ') + dir + t(' (enable it to run it)', ' (activez-le pour le lancer)'), 'ok');
      void vscode.window.showTextDocument(vscode.Uri.file(path.join(dir, 'index.cjs')));
      await postPlugins();
    },
    async pluginInstall(a, { out }) {
      const w = needStarter();
      let source = a._[0];
      if (!source) {
        const pick = await vscode.window.showQuickPick([{ label: '$(repo) ' + t('From a Git repository', 'Depuis un dépôt Git'), id: 'git' }, { label: '$(folder) ' + t('From a folder', 'Depuis un dossier'), id: 'folder' }], { title: t('Install a plugin', 'Installer un plugin') });
        if (!pick) return;
        if (pick.id === 'git') source = await vscode.window.showInputBox({ prompt: t('URL of the Git repository of the plugin', 'URL du dépôt Git du plugin'), placeHolder: 'https://github.com/org/corral-plugin-x.git' });
        else source = (await vscode.window.showOpenDialog({ canSelectFolders: true, canSelectFiles: false, openLabel: t('Install', 'Installer') }))?.[0]?.fsPath;
        if (!source) return;
      }
      // <url>#plugins/<id> (or --path): one plugin of a repository of plugins such as corral.plugins
      let sub = a.flags.path || '';
      const hash = /^(.*?)#([\w./-]+)$/.exec(source);
      if (hash) { source = hash[1]; sub = hash[2]; }
      if (sub && (sub.includes('..') || path.isAbsolute(sub))) throw Error('--path: a folder inside the repository');
      let from = source, tmp = null, commit = '';
      if (/^(https:\/\/|git@|ssh:\/\/)/.test(source)) {
        tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'corral-plugin-'));
        await runProcess(gitPath(), ['clone', '--depth', '1', '--', source, tmp], { timeout: 120000 });
        commit = (await runProcess(gitPath(), ['rev-parse', 'HEAD'], { cwd: tmp })).trim();
        from = tmp;
      }
      if (!sub && !await starter.exists(path.join(from, 'corral-plugin.json'))) {
        const catalog = await fs.readFile(path.join(from, plugins.CATALOG), 'utf8').then(JSON.parse).catch(() => null);
        if (catalog?.plugins?.length) {
          const pick = await vscode.window.showQuickPick(catalog.plugins.map(x => ({ label: x.name + ' ' + x.version, description: x.id, detail: x.description, id: x.path })), { title: t('Plugins of ', 'Plugins de ') + path.basename(source) });
          if (!pick) { if (tmp) await fs.rm(tmp, { recursive: true, force: true }); return; }
          sub = pick.id;
        }
      }
      if (sub) from = path.join(from, sub);
      try {
        const r = await plugins.installFolder(w.starter, from);
        await plugins.recordSource(w.starter, r.id, tmp ? { git: source, commit, ...(sub ? { path: sub } : {}) } : { folder: path.basename(source) });
        out(t('Installed: ', 'Installé : ') + r.id + t(' in plugins/ (to commit). Enable it to run it.', ' dans plugins/ (à commiter). Activez-le pour le lancer.'), 'ok');
      } finally { if (tmp) await fs.rm(tmp, { recursive: true, force: true }); }
      await postPlugins();
    },
    async ai(a, { out }) {
      const question = [...a._, ...a.rest].join(' ').trim();
      if (!question) return out(t('Ask a question: corral ai "…"', 'Posez une question : corral ai "…"'), 'dim');
      const before = aiView.length;
      await aiSend({ text: question, withContext: true });
      for (const v of aiView.slice(before + 1)) out(v.role === 'tool' ? '  ⚙ ' + v.name + ' ' + JSON.stringify(v.args).slice(0, 120) : v.text, v.role === 'tool' ? 'dim' : v.role === 'error' ? 'bad' : '');
    },
    async skillList(_a, { out }) {
      const list = await skills.discover(await skillRoots(), cfg().get('skillFolders') || []);
      if (!list.length) return out(t('No skill yet: corral skill new <name> --repo <repo>', 'Aucun skill pour l’instant : corral skill new <nom> --repo <dépôt>'), 'dim');
      for (const x of list) out(x.name.padEnd(24) + x.scope.padEnd(20) + x.description.slice(0, 90));
    },
    async skillNew(a, { out }) {
      const w = needStarter();
      const name = a._[0] || await vscode.window.showInputBox({ prompt: t('Name of the skill (lowercase, dashes)', 'Nom du skill (minuscules, tirets)'), validateInput: v => (/^[a-z0-9][a-z0-9-]{1,63}$/.test(v) ? null : 'a-z, 0-9, -') });
      if (!name) return;
      const description = a.flags.description || await vscode.window.showInputBox({ prompt: t('When should a model use it? (one sentence)', 'Quand un modèle doit-il l’utiliser ? (une phrase)') });
      if (!description) return;
      const dir = a.flags.repo ? repoDir(a.flags.repo) : w.starter;
      let place = a.flags.place;
      if (!place) {
        const pick = await vscode.window.showQuickPick([
          { label: '.claude/skills', description: t('suggested: read by Claude Code too', 'suggéré : lu aussi par Claude Code'), place: '.claude/skills' },
          { label: '.agents/skills', description: t('for other agents', 'pour d’autres agents'), place: '.agents/skills' },
          { label: 'skills', description: t('a visible folder at the root', 'un dossier visible à la racine'), place: 'skills' },
          { label: t('Another folder…', 'Un autre dossier…'), place: '' },
        ], { title: t('Where to keep the skill', 'Où garder le skill') });
        if (!pick) return;
        place = pick.place || await vscode.window.showInputBox({ prompt: t('Folder, relative to the repository (e.g. docs/ai/skills)', 'Dossier, relatif au dépôt (par exemple docs/ai/skills)'), validateInput: v => (skills.validPlace(v) ? null : t('A path inside the repository', 'Un chemin dans le dépôt')) });
        if (!place) return;
      }
      const file = await skills.create(dir, { name, description, place });
      if (!skills.PLACES.includes(place)) { const extra = cfg().get('skillFolders') || []; if (!extra.includes(place)) await cfg().update('skillFolders', [...extra, place], vscode.ConfigurationTarget.Workspace); }
      out(t('Skill written: ', 'Skill écrit : ') + file, 'ok');
      void vscode.window.showTextDocument(vscode.Uri.file(file));
      post(await aiState());
    },
    async envEdit() {
      const w = needStarter();
      if (!await starter.exists(w.env)) await writeEnv('# Corral configuration: one KEY=value per line (see the Environment screen)\n');
      await vscode.window.showTextDocument(vscode.Uri.file(w.env));
    },
    async envPath(_a, { out }) {
      const w = needStarter();
      out(t('starter    ', 'départ     ') + w.starter);
      out(t('workspace  ', 'clones     ') + w.workspace);
      out('repos.txt  ' + w.repos);
      out('corral.env ' + w.env);
      out(t('vault      ', 'coffre     ') + w.vault);
      out(t('outputs    ', 'sorties    ') + w.out);
    },

    // corral.vault
    async vaultList(_a, { out }) {
      const payload = await unlock();
      for (const s of vaultfile.inventory(payload)) {
        out(s.scope + '  (' + s.keys.length + ')', 'head');
        for (const k of s.keys) out('  ' + k.key.padEnd(30) + ' ' + k.envs.join('+').padEnd(18) + ' ' + (k.secret ? t('secret', 'secret') : t('plain', 'en clair')), k.secret ? 'info' : 'dim');
      }
      await push(false);
    },
    async vaultInit(_a, { out }) {
      const w = needStarter();
      if (await starter.exists(w.vault)) return out(t('A vault already exists: ', 'Un coffre existe déjà : ') + w.vault, 'warn');
      const one = await askPassphrase(t('New passphrase (12 characters or more; a sentence is better)', 'Nouvelle phrase de passe (12 caractères ou plus ; une phrase est préférable)'));
      if (!one) return out(t('Cancelled.', 'Annulé.'), 'dim');
      if (one.length < 12) throw Error(t('12 characters at least.', '12 caractères au moins.'));
      const two = await askPassphrase(t('The same passphrase again', 'La même phrase de passe, encore'));
      if (one !== two) throw Error(t('The two passphrases differ.', 'Les deux phrases de passe diffèrent.'));
      await withFileLock(w.vault, () => vaultfile.write(w.vault, one, vaultfile.empty()));
      session = { passphrase: one, source: t('typed', 'saisie'), payload: vaultfile.empty() };
      arm();
      out(t('Vault created: ', 'Coffre créé : ') + w.vault, 'ok');
      out(t('Keep the passphrase somewhere safe: without it the vault cannot be opened.', 'Gardez la phrase de passe en lieu sûr : sans elle, le coffre ne s’ouvre plus.'), 'warn');
      await push(false);
    },
    async vaultSet(a, { out }) {
      const key = a._[0];
      const scope = scopeOf(a) || await pickScope();
      if (!scope) return out(t('Cancelled.', 'Annulé.'), 'dim');
      if (a._.length > 1) out(t('The value is never taken from the command line: it is asked, hidden.', 'La valeur n’est jamais prise sur la ligne de commande : elle est demandée, masquée.'), 'warn');
      const envs = await envsOf(a.flags.env, key + ' · ' + scope);
      if (!envs.length) return out(t('Cancelled.', 'Annulé.'), 'dim');
      const payload = await unlock();
      const value = await vscode.window.showInputBox({ prompt: key + ' · ' + scope + ' · ' + envs.join(', '), password: !a.flags.plain, ignoreFocusOut: true, validateInput: v => (v ? null : t('Required.', 'Obligatoire.')) });
      if (!value) return out(t('Cancelled.', 'Annulé.'), 'dim');
      await saveVault(vaultfile.setEntry(payload, scope, key, envs, value, a.flags.plain ? false : undefined));
      out(t('Saved: ', 'Enregistré : ') + key + ' · ' + scope + ' · ' + envs.join(', '), 'ok');
      await record?.('Vault: set ' + key + ' in ' + scope);
      await push(false);
    },
    async vaultUnset(a, { out }) {
      const scope = scopeOf(a) || 'shared', key = a._[0];
      const payload = await unlock();
      const envs = a.flags.env && a.flags.env !== 'all' ? String(a.flags.env).split(',').map(x => x.trim()).filter(Boolean) : null;
      const r = vaultfile.unsetEntry(payload, scope, key, envs);
      if (!r.changed) return out(key + t(' is not in ', ' n’est pas dans ') + scope + (envs ? ' (' + envs.join(', ') + ')' : ''), 'warn');
      const where = envs ? r.removed.join(', ') : t('every environment', 'tous les environnements');
      const left = vaultfile.inventory(r.payload).find(s => s.scope === scope)?.keys.find(k => k.key === key);
      // the value of the shared scope comes back where the repository loses its own: said before, it changes what is run
      const shared = scope === 'shared' ? [] : (envs ? r.removed : environments.ids()).filter(e => vaultfile.get(r.payload, 'shared', key, e) !== undefined);
      const detail = [
        r.gone ? (envs ? t('This is its last environment: the key itself goes.', 'C’est son dernier environnement : la clé elle-même disparaît.') : t('The key goes entirely, with its values in every environment.', 'La clé disparaît entièrement, avec ses valeurs dans tous les environnements.'))
          : [left?.envs.length ? t('Kept in: ', 'Gardée en : ') + left.envs.join(', ') : '', left?.pending?.length ? t('Still to fill in: ', 'Toujours à remplir en : ') + left.pending.join(', ') : '', left?.none?.length ? t('Undefined on purpose in: ', 'Indéfinie volontairement en : ') + left.none.join(', ') : ''].filter(Boolean).join('\n'),
        shared.length ? t('The shared value then applies in: ', 'La valeur partagée s’applique alors en : ') + shared.join(', ') : '',
        t('The vault only: what is already published on the forge stays there. A backup of the vault is kept in .corral/out/backups/vault.', 'Dans le coffre seulement : ce qui est déjà publié sur la forge y reste. Une sauvegarde du coffre est gardée dans .corral/out/backups/vault.'),
      ].filter(Boolean).join('\n\n');
      if (!await confirm(t('Remove ', 'Retirer ') + key + ' (' + scope + ', ' + where + t(')?', ') ?'), detail, t('Remove', 'Retirer'))) return out(t('Nothing changed.', 'Rien n’a changé.'), 'dim');
      await saveVault(r.payload);
      out(t('Removed: ', 'Retiré : ') + key + ' · ' + scope + ' · ' + where, 'ok');
      await record?.('Vault: removed ' + key + ' from ' + scope + ' (' + (envs ? r.removed.join(', ') : 'every environment') + ')');
      await push(false);
    },
    /** No value on purpose, in one or several environments (--off: expected again). Reversible: nothing to confirm. */
    async vaultUndefined(a, { out }) {
      const scope = scopeOf(a) || 'shared', key = a._[0];
      const envs = await envsOf(a.flags.env, key + ' · ' + scope);
      if (!envs.length) return out(t('Cancelled.', 'Annulé.'), 'dim');
      const r = vaultfile.markNone(await unlock(), envs.map(env => ({ scope, key, env })), !a.flags.off);
      if (r.kept.length) out(key + t(' has a value in ', ' a une valeur en ') + r.kept.map(x => x.env).join(', ') + t(': delete it first', ' : supprimez-la d’abord'), 'warn');
      if (!r.changed.length) return out(t('Nothing changed.', 'Rien n’a changé.'), 'dim');
      await saveVault(r.payload);
      const where = r.changed.map(x => x.env).join(', ');
      out(key + ' · ' + scope + ' · ' + where + (a.flags.off ? t(': a value is expected again', ' : une valeur est de nouveau attendue') : t(': left undefined, nobody asks for it any more', ' : indéfinie, plus personne ne la demande')), 'ok');
      await record?.('Vault: ' + key + ' in ' + scope + ' (' + where + ') ' + (a.flags.off ? 'expected again' : 'left undefined'));
      await push(false);
    },
    async vaultGet(a, { out }) {
      const scope = scopeOf(a) || 'shared';
      const env = a.flags.env || 'dev';
      const value = vaultfile.get(await unlock(), scope, a._[0], env);
      if (value === undefined) return out(a._[0] + t(' has no value in ', ' n’a pas de valeur en ') + env + ' (' + scope + ')', 'warn');
      out(a._[0] + ' = ' + (a.flags.reveal ? value : envfile.mask(value)), a.flags.reveal ? 'warn' : 'ok');
    },
    async vaultResolve(a, { out }) {
      const repo = a.flags.repo || a._[0];
      if (!repo) throw Error('--repo <name>');
      const env = a.flags.env || 'dev';
      const rows = vaultfile.resolve(await unlock(), repo, env);
      out(repo + ' · ' + env + ' · ' + rows.length + t(' key(s)', ' clé(s)'), 'head');
      for (const r of rows) out('  ' + r.key.padEnd(30) + ' ' + (r.secret ? envfile.mask(r.value) : r.value).padEnd(18) + ' ' + r.origin, 'ok');
    },
    async vaultImport(a, { out, cwd }) {
      const file = await envFileOf(a._[0], cwd);
      if (!file) return out(t('Cancelled.', 'Annulé.'), 'dim');
      const text = await fs.readFile(file, 'utf8');
      const scope = scopeOf(a) || await pickScope();
      if (!scope) return out(t('Cancelled.', 'Annulé.'), 'dim');
      const envs = await envsOf(a.flags.env, path.basename(file) + ' → ' + scope, vaultfile.envsOfFile(file));
      if (!envs.length) return out(t('Cancelled.', 'Annulé.'), 'dim');
      await importInto(scope, envs, text, file, { keep: !!a.flags.keep }, out);
    },
    async vaultExport(a, { out }) {
      const repo = a.flags.repo || a._[0];
      if (!repo) throw Error('--repo <name>');
      const rows = vaultfile.resolve(await unlock(), repo, a.flags.env || 'dev');
      await vscode.env.clipboard.writeText(vaultfile.exportLines(rows) + '\n');
      out(rows.length + t(' line(s) copied to the clipboard (values included: paste them where you mean to).', ' ligne(s) copiée(s) dans le presse-papiers (valeurs comprises : collez-les à bon escient).'), 'warn');
    },
    async vaultRun(a, { out }) {
      const repo = a.flags.repo;
      const env = a.flags.env || 'dev';
      if (!repo || !a.rest.length) throw Error(t('Usage: corral vault run --env dev --repo <name> -- <command>', 'Usage : corral vault run --env dev --repo <nom> -- <commande>'));
      const rows = vaultfile.resolve(await unlock(), repo, env);
      const terminal = vscode.window.createTerminal({ name: repo + ' · ' + env, cwd: repoDir(repo), env: Object.fromEntries(rows.map(r => [r.key, r.value])), iconPath: new vscode.ThemeIcon('lock') });
      terminal.show();
      terminal.sendText(a.rest.map(x => (/^[\w./:=@+-]+$/.test(x) ? x : '"' + x.replace(/"/g, '\\"') + '"')).join(' '));
      out(t('Started in the terminal « ', 'Lancé dans le terminal « ') + repo + ' · ' + env + t(' » with ', ' » avec ') + rows.length + t(' key(s).', ' clé(s).'), 'ok');
    },
    async vaultDoc(a, { out }) {
      const repo = a.flags.repo || a._[0];
      if (!repo) throw Error('--repo <name>');
      await api.fix({ repo, ids: ['environment'] }, { out });
    },
    async vaultPublish(a, ctx) {
      const { out } = ctx;
      const repo = a.flags.repo || a._[0];
      if (!repo) throw Error('--repo <name>');
      const env = a.flags.env || 'prod';
      const dir = repoDir(repo);
      const origin = (await runProcess(gitPath(), ['remote', 'get-url', 'origin'], { cwd: dir, timeout: 15000 }).catch(() => '')).trim();
      const remote = forge.parseRemote(origin);
      if (!remote) throw Error(t('No usable origin in ', 'Pas d’origine utilisable dans ') + repo + t(' (clone it first).', ' (clonez-le d’abord).'));
      const fw = await forge.adapter(remote.host, remote.org);
      // Use the common rate-limited forge client instead of spawning gh for each key.
      // --only KEY[,KEY]: these keys alone
      const only = String(a.flags.only || '').split(',').map(x => x.trim()).filter(Boolean);
      let planned = await vaultPlanOf(repo, env);
      const asked = k => !only.length || only.includes(k);
      // one place, two values: chosen now and kept, instead of each publication replacing the other
      for (const c of planned.conflicts.filter(c => asked(c.key) && (fw.kind !== 'github' || c.referenced))) {
        const pick = await vscode.window.showQuickPick([...c.envs.map(e => ({ label: t('The value of ', 'La valeur de ') + e, from: e })), { label: t('Decide later: not sent there', 'Décider plus tard : pas envoyée là'), from: '' }], { title: c.key + ' · ' + placeLabel(fw, { level: 'repository' }), placeHolder: t('Jobs without an environment share one value, and the vault has two. Which one do they get? The choice is kept.', 'Les jobs sans environnement partagent une valeur, et le coffre en a deux. Laquelle reçoivent-ils ? Le choix est gardé.') });
        if (!pick) return out(t('Nothing sent.', 'Rien n’a été envoyé.'), 'dim');
        if (pick.from) await setVaultPlace(repo, c.key, { place: planned.pins[c.key]?.place || '', from: pick.from });
      }
      if (planned.conflicts.length) planned = await vaultPlanOf(repo, env);
      for (const c of planned.conflicts.filter(c => asked(c.key) && (fw.kind !== 'github' || c.referenced))) out(c.key + t(': two values for one place (', ' : deux valeurs pour une seule place (') + placeLabel(fw, { level: 'repository' }) + t('), not sent there', '), pas envoyée là'), 'warn');
      for (const h of planned.held.filter(h => asked(h.key) && h.from)) out(h.key + t(': the repository has the value of ', ' : le dépôt a la valeur de ') + h.from + t(', this one is not sent there', ', celle-ci n’y est pas envoyée'), 'dim');
      const entries = planned.entries.filter(e => (fw.kind !== 'github' || e.referenced) && asked(e.key));
      const missing = only.length ? planned.missing.filter(m => only.includes(m.key)) : planned.missing;
      for (const m of missing) out((planned.governed ? t('In the template, no value in the vault: ', 'Dans le modèle, sans valeur dans le coffre : ') : t('Read by the pipeline but not in the vault: ', 'Lu par le pipeline mais absent du coffre : ')) + m.key + (m.dependabot ? ' (Dependabot)' : '') + t(' (corral vault set)', ' (corral vault set)'), 'warn');
      // in the vault, named by no workflow: said, not dropped without a word
      const unread = fw.kind === 'github' ? planned.entries.filter(e => !e.referenced && (!only.length || only.includes(e.key))).map(e => e.key) : [];
      if (unread.length) out(unread.length + t(' key(s) of the vault read by no workflow, not sent: ', ' clé(s) du coffre lue(s) par aucun workflow, non envoyée(s) : ') + unread.join(', '), 'dim');
      if (!entries.length) return out(t('Nothing to publish for ', 'Rien à publier pour ') + repo + ' · ' + env, 'warn');
      const where = e => placeLabel(fw, e, env), rank = e => ['repository', 'environment', 'organization'].indexOf(e.level);
      entries.sort((a, b) => rank(a) - rank(b) || a.key.localeCompare(b.key));
      const picks = await vscode.window.showQuickPick(entries.flatMap((e, i) => [...(!i || entries[i - 1].level !== e.level ? [{ label: e.level === 'environment' ? t('One value per environment: ', 'Une valeur par environnement : ') + environments.forgeName(env) : e.level === 'organization' ? t('One value for several repositories', 'Une valeur pour plusieurs dépôts') : t('One value for the whole repository', 'Une valeur pour tout le dépôt'), kind: vscode.QuickPickItemKind?.Separator ?? -1 }] : []), { label: e.key, description: (e.secret ? t('secret', 'secret') : t('variable', 'variable')) + ' → ' + where(e) + (e.dependabot ? ' + Dependabot' : ''), detail: fr() ? WHY[e.why] || e.why : e.why, picked: true, e }]), { canPickMany: true, title: t('Publish to ', 'Publier sur ') + fw.label + ' : ' + remote.org + '/' + remote.repo + ' · ' + env, placeHolder: t('Values go straight to the forge API, never shown.', 'Les valeurs vont directement à l’API de la forge, sans être affichées.') });
      if (!picks?.length) return out(t('Nothing sent.', 'Rien n’a été envoyé.'), 'dim');
      let chosen = picks.filter(p => p.e).map(p => p.e);
      {
        const reach = await orgReach(repo), org = fw.kind === 'gitlab' ? t('Group (every project of the group reads it)', 'Groupe (tous les projets du groupe la lisent)') : fw.kind === 'github' ? t('Organization (this repository added to the selected ones)', 'Organisation (ce dépôt ajouté aux dépôts choisis)') : t('Organization (every repository reads it)', 'Organisation (tous les dépôts la lisent)');
        const levels = [{ label: t('Each key at its place (recommended)', 'Chaque clé à sa place (recommandé)'), id: 'plan' },
          ...(reach.allowed && !planned.governed ? [{ label: org, description: t('one value: the one of ', 'une seule valeur : celle de ') + env, id: 'organization' }] : [])];
        const lv = levels.length > 1 ? await vscode.window.showQuickPick(levels, { title: t('Where on ', 'Où sur ') + fw.label }) : levels[0];
        if (!lv) return out(t('Nothing sent.', 'Rien n’a été envoyé.'), 'dim');
        if (lv.id !== 'plan') chosen = [...new Map(chosen.map(e => [e.key, { ...e, level: lv.id, environment: '' }])).values()];
      }
      if (!await confirm(t('Send ', 'Envoyer ') + chosen.length + t(' entr(ies) to ', ' entrée(s) vers ') + fw.label + ' ?', remote.host + ' · ' + remote.org + '/' + remote.repo + '\n' + chosen.map(e => e.key + ' → ' + where(e) + (e.dependabot ? ' + Dependabot' : '')).join('\n'), t('Send', 'Envoyer'))) return out(t('Nothing sent.', 'Rien n’a été envoyé.'), 'dim');
      const sent = await forge.publish(remote, chosen, env);
      for (const r of sent) out((r.kind === 'secret' ? t('secret ', 'secret ') : t('variable ', 'variable ')) + r.key + t(' sent', ' envoyé') + ' · ' + r.scope + (r.note ? ' · ' + r.note : ''), r.note ? 'warn' : 'ok');
      await record?.('Vault: published ' + chosen.length + ' entries of ' + repo + ' (' + env + ')');
      if (chosen.some(e => e.level !== 'organization')) for (const e of await tidyPlaces(remote, fw, repo, chosen.map(e => e.key))) out(e.key + t(': former copy removed · ', ' : ancienne copie retirée · ') + placeLabel(fw, e), 'ok');
    },
    async vaultExportFile(a, { out, cwd = '' }) {
      const w = needStarter();
      const payload = await unlock();
      const stamp = new Date().toISOString().slice(0, 10);
      let file = a._[0] ? path.resolve(cwd, String(a._[0])) : (await vscode.window.showSaveDialog({ title: t('Export the vault', 'Exporter le coffre'), defaultUri: vscode.Uri.file(path.join(w.out, 'backups', 'corral-vault-' + stamp + '.corral-vault')), filters: { [t('Corral vault export', 'Export de coffre Corral')]: ['corral-vault'] } }))?.fsPath;
      if (!file) return out(t('Cancelled.', 'Annulé.'), 'dim');
      if (!file.endsWith('.corral-vault')) file += '.corral-vault';
      const rel = path.relative(w.workspace, file);
      if (!rel.startsWith('..') && !path.isAbsolute(rel) && fleet.some(r => r.cloned && !path.relative(r.dir, file).startsWith('..'))) throw Error(t('Not inside a repository: the file would risk being committed.', 'Pas dans un dépôt : le fichier risquerait d’être commité.'));
      const one = await askPassphrase(t('Password of the export (12 characters or more; it is not the passphrase of the vault)', 'Mot de passe de l’export (12 caractères ou plus ; ce n’est pas la phrase de passe du coffre)'));
      if (!one) return out(t('Cancelled.', 'Annulé.'), 'dim');
      if (one.length < 12) throw Error(t('12 characters at least.', '12 caractères au moins.'));
      const two = await askPassphrase(t('The same password again', 'Le même mot de passe, encore'));
      if (one !== two) throw Error(t('The two passwords differ.', 'Les deux mots de passe diffèrent.'));
      const sealed = await vaultfile.exportSealed(payload, one);
      await fs.mkdir(path.dirname(file), { recursive: true });
      await fs.writeFile(file, JSON.stringify(sealed, null, 2) + '\n', { mode: 0o600 });
      out(t('Exported: ', 'Exporté : ') + file + ' (' + sealed.keys + t(' key(s), ', ' clé(s), ') + sealed.scopes + t(' scope(s))', ' portée(s))'), 'ok');
      out(t('Give the password by another way than the file (a call, a password manager). Delete the file once imported.', 'Donnez le mot de passe par un autre moyen que le fichier (un appel, un gestionnaire de mots de passe). Supprimez le fichier une fois importé.'), 'warn');
      await record?.('Vault: exported to a protected file');
    },
    async vaultImportFile(a, { out, cwd = '' }) {
      const w = needStarter();
      const file = a._[0] ? path.resolve(cwd, String(a._[0])) : (await vscode.window.showOpenDialog({ title: t('Import a vault export', 'Importer un export de coffre'), canSelectMany: false, filters: { [t('Corral vault export', 'Export de coffre Corral')]: ['corral-vault', 'json'] } }))?.[0]?.fsPath;
      if (!file) return out(t('Cancelled.', 'Annulé.'), 'dim');
      const envelope = JSON.parse(await fs.readFile(file, 'utf8'));
      const password = await askPassphrase(t('Password of the export', 'Mot de passe de l’export'));
      if (!password) return out(t('Cancelled.', 'Annulé.'), 'dim');
      const incoming = await vaultfile.importSealed(envelope, password);
      const exists = await starter.exists(w.vault);
      let mode = a.flags.mode;
      if (exists && !mode) {
        const pick = await vscode.window.showQuickPick([
          { label: t('Merge, keep my values', 'Fusionner, garder mes valeurs'), description: t('a value already here stays; what is missing comes from the file', 'une valeur déjà ici reste ; ce qui manque vient du fichier'), mode: 'keep' },
          { label: t('Merge, take the values of the file', 'Fusionner, prendre les valeurs du fichier'), description: t('the file wins where both have a value', 'le fichier l’emporte où les deux ont une valeur'), mode: 'theirs' },
          { label: t('Replace the vault by the file', 'Remplacer le coffre par le fichier'), description: t('a backup of the current vault is kept', 'une sauvegarde du coffre actuel est gardée'), mode: 'replace' },
        ], { title: t('Import ', 'Importer ') + envelope.keys + t(' key(s) exported on ', ' clé(s) exportée(s) le ') + String(envelope.created || '').slice(0, 10) });
        if (!pick) return out(t('Cancelled.', 'Annulé.'), 'dim');
        mode = pick.mode;
      }
      if (!['keep', 'theirs', 'replace'].includes(mode || 'keep')) throw Error('--mode keep, theirs or replace');
      if (!exists) {
        // no vault on this computer: the export becomes it, under a passphrase chosen now
        const one = await askPassphrase(t('Passphrase of the new vault of this computer (12 characters or more)', 'Phrase de passe du nouveau coffre de cet ordinateur (12 caractères ou plus)'));
        if (!one || one.length < 12) throw Error(t('12 characters at least.', '12 caractères au moins.'));
        if (one !== await askPassphrase(t('The same passphrase again', 'La même phrase de passe, encore'))) throw Error(t('The two passphrases differ.', 'Les deux phrases de passe diffèrent.'));
        const payload = vaultfile.mergePayload(vaultfile.empty(), incoming, 'replace').payload;
        await withFileLock(w.vault, () => vaultfile.write(w.vault, one, payload));
        session = { passphrase: one, source: t('typed', 'saisie'), payload };
        arm();
        out(t('Vault created from the export: ', 'Coffre créé depuis l’export : ') + envelope.keys + t(' key(s).', ' clé(s).'), 'ok');
      } else {
        const r = vaultfile.mergePayload(await unlock(), incoming, mode || 'keep');
        if (mode === 'replace' && !await confirm(t('Replace the vault by the export?', 'Remplacer le coffre par l’export ?'), t('A backup of the current vault is kept in .corral/out/backups/vault.', 'Une sauvegarde du coffre actuel est gardée dans .corral/out/backups/vault.'), t('Replace', 'Remplacer'))) return out(t('Nothing changed.', 'Rien n’a changé.'), 'dim');
        await saveVault(r.payload);
        out(r.replacedAll ? t('Vault replaced by the export.', 'Coffre remplacé par l’export.') : t('Imported: ', 'Importé : ') + r.added + t(' value(s) added, ', ' valeur(s) ajoutée(s), ') + r.replaced + t(' replaced, ', ' remplacée(s), ') + r.kept + t(' kept.', ' gardée(s).'), 'ok');
      }
      out(t('Delete the export file now that it is imported.', 'Supprimez le fichier d’export maintenant qu’il est importé.'), 'warn');
      await record?.('Vault: imported a protected file (' + (mode || 'new') + ')');
      await push(false);
    },
    async vaultBackup(_a, { out }) {
      const w = needStarter();
      const file = await vaultfile.backup(w.vault, path.join(w.out, 'backups', 'vault'));
      out(t('Backup: ', 'Sauvegarde : ') + file, 'ok');
    },
    async vaultRekey(_a, { out }) {
      const payload = await unlock();
      const one = await askPassphrase(t('New passphrase (12 characters or more)', 'Nouvelle phrase de passe (12 caractères ou plus)'));
      if (!one) return out(t('Cancelled.', 'Annulé.'), 'dim');
      if (one.length < 12) throw Error(t('12 characters at least.', '12 caractères au moins.'));
      if (one !== await askPassphrase(t('The same passphrase again', 'La même phrase de passe, encore'))) throw Error(t('The two passphrases differ.', 'Les deux phrases de passe diffèrent.'));
      session.passphrase = one;
      await saveVault(payload);
      const known = await vaultfile.knownPassphrase();
      if (known?.source === '~/.corral/key') { await vaultfile.writeKeyFile(one); out(t('~/.corral/key updated too.', '~/.corral/key mis à jour aussi.'), 'dim'); }
      out(t('New passphrase in place (the previous vault is in the backups).', 'Nouvelle phrase de passe en place (l’ancien coffre est dans les sauvegardes).'), 'ok');
    },
    async vaultLock(_a, { out }) { if (session) clearTimeout(session.timer); session = null; out(t('Vault locked.', 'Coffre verrouillé.'), 'ok'); await push(false); },
    async vaultKeyStatus(_a, { out }) {
      out('CORRAL_VAULT_KEY  ' + (process.env.CORRAL_VAULT_KEY ? t('set', 'définie') : t('not set', 'non définie')), 'dim');
      out('~/.corral/key     ' + (await starter.exists(vaultfile.keyFile()) ? t('present', 'présent') : t('absent', 'absent')), 'dim');
      out(t('session           ', 'session           ') + (session ? t('unlocked (', 'déverrouillée (') + session.source + ')' : t('locked', 'verrouillée')), session ? 'ok' : 'dim');
    },
    async vaultKeySet(_a, { out }) {
      await unlock();
      if (!await confirm(t('Write the passphrase to ~/.corral/key?', 'Écrire la phrase de passe dans ~/.corral/key ?'), t('Anyone who can read your home folder can then open the vault. The CLI reads the same file.', 'Toute personne qui peut lire votre dossier personnel pourra ouvrir le coffre. La CLI lit le même fichier.'), t('Write', 'Écrire'))) return;
      out(t('Written: ', 'Écrit : ') + await vaultfile.writeKeyFile(session.passphrase), 'ok');
    },
    async vaultKeyUnset(_a, { out }) { await vaultfile.removeKeyFile(); out(t('~/.corral/key deleted.', '~/.corral/key supprimé.'), 'ok'); },

    // navigation
    async open(a, { out }) { const screen = a._[0] || 'home'; await openPanel(screen); out(t('Opened: ', 'Ouvert : ') + screen, 'dim'); },
    async selectRepo(a, { out }) {
      const r = findRepo(a._[0]);
      if (!r?.cloned) throw Error(t('Not a cloned repository of the fleet: ', 'Pas un dépôt cloné de la flotte : ') + a._[0]);
      await onSelectRepo(r.dir);
      out(t('Current repository: ', 'Dépôt courant : ') + r.name, 'ok');
    },

    // scripts (kept in the workspace state; each step is a corral command)
    async scriptList(_a, { out }) {
      const all = scripts();
      if (!Object.keys(all).length) return out(t('No script yet: corral script save <name> -- status; fetch', 'Aucun script : corral script save <nom> -- status; fetch'), 'dim');
      for (const [name, steps] of Object.entries(all)) out(name.padEnd(20) + ' ' + steps.join(' ; '), 'ok');
    },
    async scriptSave(a, { out }) {
      const name = a._[0];
      if (!/^[\w.-]{1,40}$/.test(name || '')) throw Error(t('Name: letters, digits, dot, dash.', 'Nom : lettres, chiffres, point, tiret.'));
      const steps = cli.splitScript(a.rest.join(' '));
      if (!steps.length) throw Error(t('Give the steps after `--`, separated by `;`.', 'Donnez les étapes après `--`, séparées par `;`.'));
      await context.workspaceState.update('corral:scripts', { ...scripts(), [name]: steps });
      out(t('Saved: ', 'Enregistré : ') + name + ' (' + steps.length + t(' step(s))', ' étape(s))'), 'ok');
      post({ type: 'scripts', scripts: scripts() });
    },
    async scriptRun(a, ctx) {
      const steps = scripts()[a._[0]];
      if (!steps) throw Error(t('Unknown script: ', 'Script inconnu : ') + a._[0]);
      for (const [i, step] of steps.entries()) {
        if (ctx.token?.isCancellationRequested) break;
        ctx.out('▸ ' + (i + 1) + '/' + steps.length + '  corral ' + step, 'head');
        if (/^script\s+run\b/.test(step)) { ctx.out(t('A script does not run another script.', 'Un script ne lance pas un autre script.'), 'warn'); continue; }
        if (!await cli.run(step, ctx)) throw Error(t('Unknown command, script stopped: ', 'Commande inconnue, script arrêté : ') + step);
      }
    },
    async scriptRemove(a, { out }) {
      const all = { ...scripts() };
      delete all[a._[0]];
      await context.workspaceState.update('corral:scripts', all);
      out(t('Deleted: ', 'Supprimé : ') + a._[0], 'ok');
      post({ type: 'scripts', scripts: all });
    },
    async history(_a, { out }) {
      const rows = context.workspaceState.get('corral:activity', []);
      if (!rows.length) return out(t('Nothing recorded yet.', 'Rien d’enregistré pour l’instant.'), 'dim');
      for (const r of rows.slice(0, 40)) out(new Date(r.at).toLocaleString() + '  ' + path.basename(r.root || '') + '  ' + r.operation, 'dim');
    },
    async clear() { post({ type: 'term:clear' }); },
  };

  const scripts = () => context.workspaceState.get('corral:scripts', {});

  async function holder() {
    if (!where) return '';
    try { return JSON.parse(await fs.readFile(path.join(where.starter, 'legal', 'profile.json'), 'utf8')).entity || ''; } catch { return ''; }
  }

  function gitFor(dir) {
    return {
      origin: () => runProcess(gitPath(), ['remote', 'get-url', 'origin'], { cwd: dir, timeout: 15000 }),
      tracked: async () => (await runProcess(gitPath(), ['ls-files', '-z'], { cwd: dir, timeout: 30000 })).split('\0').filter(Boolean),
      status: () => engine().status(dir),
      forge: async () => {
        const remote = forge.parseRemote((await runProcess(gitPath(), ['remote', 'get-url', 'origin'], { cwd: dir, timeout: 15000 }).catch(() => '')).trim());
        return remote ? (await forge.adapter(remote.host, remote.org)).kind : (await forge.describe()).kind;
      },
    };
  }

  async function fleetGit(args, a, { out, token }) {
    needStarter();
    await scanFleet();
    const targets = fleet.filter(r => r.enabled && r.cloned && (!a.flags.repo || r.name === a.flags.repo));
    if (!targets.length) return out(t('No cloned repository to run in.', 'Aucun dépôt cloné où lancer la commande.'), 'warn');
    await pool(targets, 4, async r => {
      if (token?.isCancellationRequested) return;
      try {
        const text = await runProcess(gitPath(), args, { cwd: r.dir, timeout: 5 * 60000, token });
        out('▸ ' + r.name + (text ? '' : '  ✓'), 'ok');
        for (const l of text.split(/\r?\n/).filter(Boolean).slice(0, 40)) out('  ' + l, 'dim');
      } catch (e) { out('▸ ' + r.name + '  ' + e.message.split('\n')[0], 'bad'); }
    });
    await push();
  }

  /** The .env file to import: the one given (from the folder of the terminal, then the starter), or chosen. */
  async function envFileOf(file, cwd) {
    if (file) {
      const places = [...new Set([cwd, where?.starter].filter(Boolean).map(d => path.resolve(d, file)))];
      for (const p of places) if (await starter.exists(p)) return p;
      throw Error(t('File not found: ', 'Fichier introuvable : ') + (places[0] || file));
    }
    return (await vscode.window.showOpenDialog({ canSelectMany: false, title: t('A .env file to import', 'Un fichier .env à importer') }))?.[0]?.fsPath || '';
  }
  async function importInto(scope, envs, text, file, options, out) {
    const r = vaultfile.importDotenv(await unlock(), scope, envs, text, envfile.parse, options);
    const said = () => {
      if (r.kept.length) out(t('Already there, kept: ', 'Déjà là, gardées : ') + r.kept.join(', '), 'dim');
      if (r.empty.length) out(t('Without a value in the file, left out: ', 'Sans valeur dans le fichier, laissées de côté : ') + r.empty.join(', '), 'warn');
    };
    if (!r.count) { out(r.kept.length ? t('Nothing to import.', 'Rien à importer.') : t('No key with a value to import from ', 'Aucune clé avec une valeur à importer de ') + path.basename(file), 'warn'); return said(); }
    await saveVault(r.payload);
    out(r.count + t(' key(s) imported into ', ' clé(s) importée(s) dans ') + scope + ' · ' + envs.join(', '), 'ok');
    said();
    out(t('The file is unchanged: delete it once the repository runs from the vault.', 'Le fichier est intact : supprimez-le une fois que le dépôt tourne avec le coffre.'), 'dim');
    await record?.('Vault: ' + r.count + ' key(s) imported into ' + scope + ' (' + envs.join(', ') + ')');
    await push(false);
  }
  // files read for the import form: their values stay here, the page only gets the names
  const imports = new Map();

  async function pickScope() {
    const items = [{ label: 'shared', description: t('every repository', 'tous les dépôts') }, ...fleet.map(r => ({ label: r.name }))];
    return (await vscode.window.showQuickPick(items, { title: t('Scope of the key', 'Portée de la clé') }))?.label;
  }

  // ---- the command line, for a terminal or the panel ------------------------------------------------------------------

  let running = null;
  const actQueue = createQueue();
  let busyCount = 0;
  /** Runs one line; `out(text, tone)` receives the lines. One command at a time. */
  const termQueue = createQueue();
  /** Commands run one after the other; the same line typed again while it waits or runs is not run twice. */
  function execute(line, out, from = null) {
    const id = (from ? from.cwd + '> ' + JSON.stringify(line) : String(line)).trim().replace(/^corral\s+/, '').replace(/\s+/g, ' ');
    if (termQueue.busy('term')) out(t('Queued after the running command: ', 'En attente de la commande en cours : ') + (from ? line.join(' ') : id), 'dim');
    return termQueue.run('term', () => executeNow(line, out, from), { id });
  }
  async function runFlowCommand(dir, line) {
    const tokens = cli.tokenize(String(line || '').trim());
    if (tokens[0] === 'corral') tokens.shift();
    const command = cli.match(tokens);
    if (!command || !command.use.includes('--repo') || tokens.some(t=>t==='--' || t==='--repo' || t.startsWith('--repo=')))
      throw Error('Choose a Corral command supporting --repo, without supplying --repo or raw arguments.');
    const name = path.basename(dir);
    if (await fs.realpath(repoDir(name)) !== await fs.realpath(dir)) throw Error('The selected repository is not in this Corral fleet.');
    const quoted = tokens.map(t=>JSON.stringify(t)).join(' ') + ' --repo ' + JSON.stringify(name);
    if (!require('./media/graph.js').readOnlyCommand(line) && !await confirm(t('Run Corral command?', 'Exécuter la commande Corral ?'), quoted, t('Run','Exécuter'))) return [{name:'Cancelled',ok:false}];
    const rows = []; let failed = false;
    await termQueue.run('term', async () => {
      const ctx = { api, out: (name,tone) => { if(tone==='bad') failed=true; if (rows.length<200) rows.push({name:String(name),ok:tone==='bad'?false:undefined}); }, language:fr()?'fr':'en' };
      await cli.run(quoted, ctx);
    });
    if(failed && !rows.some(r=>r.ok===false)) rows.push({name:'Command reported a failure in truncated output',ok:false});
    return rows.length ? rows : [{ name:'Command returned; review outcome before marking done.' }];
  }

  // what gives the values of the vault away: any program started in a terminal can type `corral`, so VS Code asks first
  const GIVES = { vaultGet: a => !!a.flags.reveal, vaultExport: () => true, vaultRun: () => true, vaultKeySet: () => true };
  const allowFromTerminal = (command, args) => !GIVES[command.api]?.(args) || confirm(t('A terminal asks for values of the vault. Allow it?', 'Un terminal demande des valeurs du coffre. Autoriser ?'),
    'corral ' + command.words.join(' ') + ' ' + [...args._, ...Object.entries(args.flags).map(([k, v]) => '--' + k + (v === true ? '' : ' ' + v)), ...(args.rest.length ? ['--', ...args.rest] : [])].join(' ') + '\n\n' + t('Accept only if you have just typed this command.', 'N’acceptez que si vous venez de taper cette commande.'), t('Allow', 'Autoriser'));
  /** true when the command went to its end without an error. `from`: { cwd, token } for a command typed in a terminal of VS Code. */
  async function executeNow(line, out, from) {
    if (from?.token.isCancellationRequested) return false;
    const source = new vscode.CancellationTokenSource();
    running = source;
    const letGo = from?.token.onCancellationRequested(() => source.cancel());
    let good = true;
    const say = (text, tone) => { if (tone === 'bad') good = false; out(text, tone); };
    const ctx = { api, out: say, token: source.token, language: fr() ? 'fr' : 'en', ...(from ? { cwd: from.cwd, allow: allowFromTerminal } : {}) };
    try {
      await cli.run(line, ctx);
      return good;
    } catch (e) {
      if (e.code === 'CANCELLED') out(t('Cancelled.', 'Annulé.'), 'dim');
      else out(e.message, 'bad');
      return false;
    } finally {
      letGo?.dispose();
      running = null;
      source.dispose();
    }
  }
  const cancel = () => running?.cancel();

  // ---- messages from the panel and the sidebar ------------------------------------------------------------------------

  const panelOut = (text, tone) => post({ type: 'term:out', text, tone });


  // ---- one repository: branches, releases, documents ------------------------------------------------------------------

  const publishedCache = new Map();
  const repotools = createRepoTools((dir, args) => runProcess(gitPath(), args, { cwd: dir, timeout: 120000 }));

  /** `dir` must be a clone of the fleet or a git repository inside an open folder: never an arbitrary path. */
  /**
   * The confirmation of a forced operation: what goes away, said with the commits and files concerned; to overwrite
   * origin, the name of the branch typed again. True when the user agreed.
   */
  async function confirmForce(dir, name, op) {
    const p = await engine().forcePreview(dir);
    const list = l => l.slice(0, 10).map(x => '  ' + x).join('\n') + (l.length > 10 ? '\n  …' : '');
    if (op === 'overwriteLocal') {
      if (!p.published) throw Error(p.branch + t(' is not on origin: nothing to take from it.', ' n’est pas sur origin : rien à en récupérer.'));
      if (!p.localOnly.length && !p.files && !p.remoteOnly.length) { void vscode.window.showInformationMessage(name + t(': already the same as origin.', ' : déjà identique à origin.')); return false; }
      const detail = [
        p.localOnly.length ? p.localOnly.length + t(' local commit(s) not on origin leave the branch:\n', ' commit(s) locaux absents d’origin quittent la branche :\n') + list(p.localOnly) : '',
        p.files ? p.files + t(' changed file(s) go to a stash (git stash pop to bring them back)', ' fichier(s) modifié(s) partent dans une remise (git stash pop pour les récupérer)') : '',
        p.remoteOnly.length ? p.remoteOnly.length + t(' commit(s) of origin arrive', ' commit(s) d’origin arrivent') : '',
        t('Kept: the current commit in the branch corral-backup/', 'Gardé : le commit actuel dans la branche corral-backup/') + p.branch + '.',
      ].filter(Boolean).join('\n\n');
      return confirm(t('Overwrite the local ', 'Écraser le local ') + p.branch + t(' of ', ' de ') + name + t(' with origin?', ' par origin ?'), detail, t('Overwrite the local', 'Écraser le local'));
    }
    if (p.isDefault) throw Error(t('Never forced on the default branch: its history is shared. Work on a branch, then a pull request.', 'Jamais forcé sur la branche par défaut : son historique est partagé. Travaillez sur une branche, puis une pull request.'));
    if (p.published && !p.remoteOnly.length && !p.localOnly.length) { void vscode.window.showInformationMessage(name + t(': origin is already the same.', ' : origin est déjà identique.')); return false; }
    const detail = [
      p.remoteOnly.length ? p.remoteOnly.length + t(' commit(s) of origin are replaced (for everyone who pulls the branch):\n', ' commit(s) d’origin sont remplacés (pour tous ceux qui récupèrent la branche) :\n') + list(p.remoteOnly) : t('origin has nothing that is not here.', 'origin n’a rien qui ne soit pas ici.'),
      p.localOnly.length ? p.localOnly.length + t(' local commit(s) are sent', ' commit(s) locaux sont envoyés') : '',
      p.files ? p.files + t(' changed file(s) are not part of it (commit them first to send them)', ' fichier(s) modifié(s) n’en font pas partie (commitez-les d’abord pour les envoyer)') : '',
      t('Refused if someone pushed to the branch meanwhile (force-with-lease). Kept: the replaced tip of origin in corral-backup/origin-', 'Refusé si quelqu’un a poussé sur la branche entre-temps (force-with-lease). Gardé : la pointe remplacée d’origin dans corral-backup/origin-') + p.branch + '.',
    ].filter(Boolean).join('\n\n');
    if (!await confirm(t('Overwrite origin/', 'Écraser origin/') + p.branch + t(' of ', ' de ') + name + t(' with the local branch?', ' par la branche locale ?'), detail, t('Continue', 'Continuer'))) return false;
    const typed = await vscode.window.showInputBox({ title: t('Overwrite origin/', 'Écraser origin/') + p.branch, prompt: t('Type the name of the branch to confirm: ', 'Tapez le nom de la branche pour confirmer : ') + p.branch, validateInput: v => (v === p.branch || !v ? null : t('Not the name of the branch', 'Ce n’est pas le nom de la branche')) });
    return typed === p.branch;
  }
  /** The entries of the vault for a repository and an environment, each with its level on GitHub (core/vaultplan.cjs). */
  async function vaultPlanOf(repo, env) {
    const payload = await unlock();
    // the template of the vault decides as soon as it gives places; the pipelines only without it
    const governed = await templateOf(repo, payload);
    if (governed) return { ...vaulttemplate.plan({ ...governed, env }), kind: governed.kind, pins: {}, org: governed.reach, sure: true, governed: true };
    const dir = repoDir(repo);
    const kind = await gitFor(dir).forge().catch(() => 'github');
    const workflows = [];
    for (const wf of kind === 'github' ? ['.github'] : kind === 'gitlab' ? [] : ['.' + kind, '.gitea', '.github']) {
      const names = (await fs.readdir(path.join(dir, wf, 'workflows')).catch(() => [])).filter(n => /\.ya?ml$/.test(n));
      for (const n of names) workflows.push(await fs.readFile(path.join(dir, wf, 'workflows', n), 'utf8').catch(() => ''));
      if (names.length) break;
    }
    // GitLab writes $NAME in its pipeline: what the contract reads says it
    if (kind === 'gitlab') workflows.push(await fs.readFile(path.join(dir, 'ci', 'ci.yml'), 'utf8').catch(() => ''));
    const dependabot = await fs.readFile(path.join(dir, '.github', 'dependabot.yml'), 'utf8').catch(() => '');
    const others = {};
    for (const e of environments.ids()) if (e !== env) others[e] = vaultfile.resolve(payload, repo, e);
    const places = await vaultPlaces(), pins = { ...places.shared, ...places.repos[repo] };
    // the organization is asked to the forge only when a key is meant for it
    const reach = Object.values(pins).some(p => p.place === 'organization') ? await orgReach(repo) : { allowed: false };
    const p = vaultplan.plan({ rows: vaultfile.resolve(payload, repo, env), others, refs: vaultplan.refsOf({ workflows, dependabot }), env, kind, pins, org: reach.allowed }), none = vaultfile.noneOf(payload, repo);
    return { ...p, missing: p.missing.filter(m => !none[m.key]?.includes(env)), kind, pins, org: reach, sure: vaultplan.namesAll(workflows) };
  }
  const templateFile = () => path.join(needStarter().starter, vaulttemplate.FILE);
  /** The template of the vault with what it governs of a repository, or null when it gives no place: { template, repo, rows, org, reach, kind }. */
  async function templateOf(repo, payload) {
    const template = vaulttemplate.read(await starter.readText(templateFile()));
    if (!vaulttemplate.governs(template)) return null;
    const kind = await gitFor(repoDir(repo)).forge().catch(() => 'github');
    const reach = vaulttemplate.expected(template, repo).some(e => e.place === 'organization') ? await orgReach(repo) : { allowed: false };
    return { template, repo, rows: Object.fromEntries(environments.ids().map(e => [e, vaultfile.resolve(payload, repo, e)])), none: vaultfile.noneOf(payload, repo), org: !!reach.allowed, reach, kind };
  }
  /** Changes the template: what is not touched keeps its order; the result is checked before it is written. */
  async function editTemplate(change) {
    return withFileLock(templateFile(), async () => {
      const text = await starter.readText(templateFile()), t = text ? JSON.parse(text) : { $plugin: 'vault-drift', $comment: 'The keys each repository needs, per environment, and where each one goes, without any value.', shared: {}, repos: {} };
      t.shared ||= {}; t.repos ||= {};
      const r = await change(t); if (r === false) return false;
      const next = JSON.stringify(t, null, 2) + '\n'; vaulttemplate.read(next);
      if (next !== text) await starter.writeAtomic(templateFile(), next);
      return r;
    });
  }
  /** The entry of a key for a repository in a template: its own first, then the shared one. */
  const entryIn = (t, repo, key) => t.repos[repo]?.[key] || t.shared[key];
  /** The template, the vault and the forge of one repository: { rows, problems, at, … } without any value; null when the template gives no place. */
  async function vaultReview(repo, { maxAge = 0 } = {}) {
    const governed = await templateOf(repo, await unlock()); if (!governed) return null;
    const { remote, fw } = await forgeOf(repo), found = await forge.ciKeys(remote, { maxAge });
    return { governed, remote, fw, found, rows: vaulttemplate.review({ ...governed, found: found.keys || [] }) };
  }
  /**
   * Whether the organization (group on GitLab) can hold keys for this repository: { allowed, why }. A user account has
   * none; on GitHub a private repository needs a paid plan. Kept ten minutes.
   */
  const reachCache = new Map();
  async function orgReach(repo) {
    const known = reachCache.get(repo);
    if (known && Date.now() - known.at < 600000) return known.value;
    const value = await (async () => {
      const remote = forge.parseRemote((await runProcess(gitPath(), ['remote', 'get-url', 'origin'], { cwd: repoDir(repo), timeout: 15000 }).catch(() => '')).trim());
      if (!remote) return { allowed: false, why: 'no origin' };
      const fw = await forge.adapter(remote.host, remote.org);
      return vaultplan.orgReach(await forge.repoInfo(fw, remote), fw.kind);
    })().catch(e => ({ allowed: false, why: e.message }));
    reachCache.set(repo, { at: Date.now(), value });
    return value;
  }
  /** The places chosen by hand (corral.vault-places.json): { shared: { <KEY>: … }, repos: { <repository>: { <KEY>: { place, from } } } }, names only. */
  const placesFile = () => path.join(needStarter().starter, schemas.SCHEMAS['vault-places'].file);
  async function vaultPlaces() {
    const text = await starter.readText(placesFile());
    const map = x => (x && typeof x === 'object' ? x : {});
    if (!text) return { shared: {}, repos: {} };
    try { const x = JSON.parse(text); return { ...x, shared: map(x.shared), repos: map(x.repos) }; } catch (e) { throw Error(schemas.SCHEMAS['vault-places'].file + ' : ' + e.message); }
  }
  /** Keeps the choice for one key; both empty, the key follows the pipelines again. */
  async function setVaultPlace(repo, key, { place = '', from = '' }) {
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key) || !['', ...vaulttemplate.PLACES].includes(place) || !['', ...environments.ids()].includes(from)) throw Error('vault place: ' + key + ' ' + place + ' ' + from);
    starter.assertName(repo);
    if (vaulttemplate.governs(vaulttemplate.read(await starter.readText(templateFile())))) {
      await editTemplate(t => { const e = entryIn(t, repo, key); if (!e) throw Error(key + ': not in ' + vaulttemplate.FILE); if (place) e.place = place; if (from) e.from = from; else if (place) delete e.from; });
      await record?.('Vault template: place of ' + key + ' (' + repo + '): ' + [place, from].filter(Boolean).join(', ')); return;
    }
    if (['both', 'vault'].includes(place)) throw Error('vault place: ' + place + ' needs a template that gives the places');
    await withFileLock(placesFile(), async () => {
      const all = await vaultPlaces(), mine = { ...all.repos[repo] }, shared = { ...all.shared };
      const sorted = o => Object.fromEntries(Object.entries(o).sort(([a], [b]) => a.localeCompare(b)));
      const choice = { ...(place ? { place } : {}), ...(from ? { from } : {}) };
      // the organization is one place for all the repositories: the choice is theirs, and the one of this repository goes
      if (place === 'organization') { shared[key] = choice; delete mine[key]; }
      else if (place || from) mine[key] = choice;
      // nothing chosen any more: the choice of this repository first, then the one of all
      else if (mine[key]) delete mine[key]; else delete shared[key];
      const repos = { ...all.repos, [repo]: sorted(mine) }; if (!Object.keys(mine).length) delete repos[repo];
      const { shared: _, ...rest } = all;
      await starter.writeAtomic(placesFile(), JSON.stringify({ ...rest, ...(Object.keys(shared).length ? { shared: sorted(shared) } : {}), repos }, null, 2) + '\n');
    });
    await record?.('Vault: place of ' + key + ' (' + repo + '): ' + ([place, from].filter(Boolean).join(', ') || 'where the pipelines read it'));
  }
  /** The place of an entry in the words of the forge: GitHub has environments, GitLab scopes, Gitea and Forgejo names. */
  function placeLabel(fw, e, env) {
    const at = e.environment || environments.forgeName(env) || '';
    if (e.level === 'organization') return fw.kind === 'gitlab' ? t('group', 'groupe') : t('organization', 'organisation');
    if (e.level === 'environment' && at) return fw.kind === 'github' ? t('environment ', 'environnement ') + at : fw.kind === 'gitlab' ? t('scope ', 'portée ') + at : t('named ', 'nommée ') + vaultplan.scopedKey(e.key || t('KEY', 'CLÉ'), at);
    return fw.kind === 'gitlab' ? t('every environment (scope *)', 'tous les environnements (portée *)') : t('repository', 'dépôt');
  }
  const WHY = { 'your choice': 'votre choix', 'the organization is out of reach: plan of the forge': 'l’organisation n’est pas possible ici : plan de la forge', 'this repository has a value of its own': 'ce dépôt a sa propre valeur', 'read by the checks and by the deliveries': 'lue par les vérifications et par les livraisons', 'read outside the environment jobs': 'lue par des jobs sans environnement', 'read by the deliveries': 'lue par les livraisons', 'differs between environments': 'valeur différente selon l’environnement', 'in one environment only': 'dans un seul environnement', 'same value in every environment': 'même valeur partout' };
  /** What a publication left behind, removed after a yes: the copies of a key that changed place. */
  async function tidyPlaces(remote, fw, repo, keys) {
    const plans = []; for (const e of Object.keys(environments.onForge())) plans.push(await vaultPlanOf(repo, e));
    const list = vaultplan.leftovers({ keys, found: (await forge.ciKeys(remote)).keys || [], plans, kind: fw.kind, sure: plans[0].sure });
    if (!list.length || !await confirm(t('Remove ', 'Retirer ') + list.length + t(' former cop(ies) from ', ' ancienne(s) copie(s) de ') + fw.label + ' ?', list.map(e => e.key + ' · ' + placeLabel(fw, e)).join('\n') + t('\n\nThese keys were just sent to their place. Left there, a copy hides the right value or misleads. The vault keeps the values.', '\n\nCes clés viennent d’être envoyées à leur place. Laissée là, une copie cache la bonne valeur ou induit en erreur. Le coffre garde les valeurs.'), t('Remove', 'Retirer'))) return [];
    const gone = []; for (const e of list) { await forge.ciRemove(remote, e); gone.push(e); }
    await record?.('Vault: ' + gone.length + ' former copies of ' + repo + ' removed from ' + fw.label);
    return gone;
  }
  async function repoOf(dir) {
    if (typeof dir !== 'string' || !dir) throw Error(t('Choose a repository first.', 'Choisissez d’abord un dépôt.'));
    const real = await fs.realpath(dir).catch(() => '');
    if (!real || !await starter.exists(path.join(real, '.git'))) throw Error(t('Not a git repository: ', 'Pas un dépôt git : ') + dir);
    const roots = [...fleet.map(r => r.dir), ...(vscode.workspace.workspaceFolders || []).filter(f => f.uri.scheme === 'file').map(f => f.uri.fsPath)];
    if (where && real === await fs.realpath(where.starter).catch(() => where.starter)) return real; // the starter: its own git operations
    for (const root of roots) {
      const base = await fs.realpath(root).catch(() => '');
      const rel = base && path.relative(base, real);
      if (base && (rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel)))) return real;
    }
    throw Error(t('This repository is outside the workspace.', 'Ce dépôt est hors de l’espace de travail.'));
  }

  /** What a new document knows by itself: organization, repository, owner, product sheet, recent history, forge pages. */
  async function docFacts(dir) {
    const fw = await forge.describe().catch(() => ({}));
    const sheet = await fs.readFile(path.join(dir, 'corral.product.json'), 'utf8').then(JSON.parse).catch(() => ({}));
    { const v = await require('./core/versioning.cjs').manifestVersion(dir, (await require('./core/versioning.cjs').truth(dir)).kind).catch(() => null); if (v?.version) sheet.version = v.version; }
    const owner = (await runProcess(gitPath(), ['config', 'user.name'], { cwd: dir }).catch(() => '')).trim();
    const log = (await runProcess(gitPath(), ['log', '-n', '15', '--format=%s'], { cwd: dir }).catch(() => '')).split('\n').filter(Boolean);
    const remote = forge.parseRemote((await runProcess(gitPath(), ['remote', 'get-url', 'origin'], { cwd: dir }).catch(() => '')).trim());
    const branch = (await runProcess(gitPath(), ['branch', '--show-current'], { cwd: dir }).catch(() => '')).trim();
    const latest = (await runProcess(gitPath(), ['describe', '--tags', '--abbrev=0'], { cwd: dir }).catch(() => '')).trim();
    const web = remote ? 'https://' + remote.host + '/' + remote.org + '/' + remote.repo : '';
    const extra = Object.fromEntries(Object.entries({ 'git.branch': branch, 'git.remote': remote ? remote.host + '/' + remote.org + '/' + remote.repo : '', 'repo.url': web, 'repo.issues': web && (fw.kind === 'gitlab' ? web + '/-/issues' : web + '/issues'), 'forge.name': fw.label || '', 'release.latest': latest }).filter(([, v]) => v));
    return { org: (remote?.org || fw.org || '').split('/').pop(), repo: path.basename(dir), owner: owner || sheet.owners?.[0] || '', 'product.name': sheet.name, sheet, log, extra };
  }

  async function postStarterFiles() {
    if (!where) return post({ type: 'starterFiles', rows: [], extra: [] });
    const rows = await config.scan(where.starter, 'starter', fr() ? 'fr' : 'en');
    const extra = [];
    for (const file of ['product.organization.json', 'legal/profile.json']) {
      const text = await starter.readText(path.join(where.starter, ...file.split('/')));
      let keys = [];
      try { if (text) keys = schemas.missingKeys(schemas.kindOfFile(file), JSON.parse(text), fr() ? 'fr' : 'en'); } catch { /* invalid JSON: shown when opened */ }
      extra.push({ file, exists: text !== null, keys });
    }
    post({ type: 'starterFiles', dir: where.starter, rows, extra });
  }

  async function assetsPack() {
    const env = settings();
    const fw = await forge.describe().catch(() => ({ org: env.CORRAL_ORG || '' }));
    const explicit = [process.env.CORRAL_ASSETS, env.CORRAL_ASSETS !== process.env.CORRAL_ASSETS && env.CORRAL_ASSETS, vscode.workspace.getConfiguration('corral').get('docsAssets')].filter(Boolean);
    const workspace = where ? where.workspace : (vscode.workspace.workspaceFolders?.[0]?.uri.fsPath || os.homedir());
    const dir = await documents.findPack({ explicit: explicit.map(p => (where && !path.isAbsolute(p) ? path.resolve(where.starter, p) : p)), workspace, org: fw.org || env.CORRAL_ORG || '' });
    return { dir, org: fw.org || env.CORRAL_ORG || '', workspace, status: await documents.packStatus(dir) };
  }

  async function postPack() {
    const p = await assetsPack();
    post({ type: 'pack', dir: p.dir, expected: p.org ? String(p.org).split('/').pop().toLowerCase() + '.assets' : 'assets', expectedLocal: p.org ? String(p.org).split('/').pop().toLowerCase() + '.local.assets' : 'docs.local.assets', status: p.status });
    return p;
  }

  /** Creates an assets pack the tool accepts: on the forge then cloned, or as a local folder; listed in repos.txt. */
  async function createPack() {
    const p = await assetsPack();
    if (p.dir && p.status.ok) return panelOut(t('An assets pack exists already: ', 'Un pack d’assets existe déjà : ') + p.dir, 'dim');
    const org = String(p.org || '').split('/').pop();
    const base = (org ? org.toLowerCase() : 'docs');
    const name = base + '.assets';
    const localName = base + '.local.assets';
    const pick = await vscode.window.showQuickPick([
      { id: 'forge', label: '$(cloud-upload) ' + t('Create it on the forge, then clone it', 'Le créer sur la forge, puis le cloner'), description: name, detail: t('Private repository, listed in repos.txt, files ready to commit.', 'Dépôt privé, listé dans repos.txt, fichiers prêts à commiter.') },
      { id: 'local', label: '$(folder) ' + t('Create a local folder only', 'Créer seulement un dossier local'), description: localName, detail: t('git init, listed in repos.txt; publish it later.', 'git init, listé dans repos.txt ; à publier plus tard.') },
      { id: 'link', label: '$(link) ' + t('Use an existing folder', 'Utiliser un dossier existant'), detail: t('Written as CORRAL_ASSETS in corral.env.', 'Écrit dans corral.env (CORRAL_ASSETS).') },
    ], { title: t('Assets pack of the documentation', 'Pack d’assets de la documentation'), placeHolder: t('Templates, schemas, logos and brand guidelines', 'Modèles, schémas, logos et charte') });
    if (!pick) return;
    if (pick.id === 'link') {
      const chosen = await vscode.window.showOpenDialog({ canSelectFolders: true, canSelectFiles: false, openLabel: t('Use this pack', 'Utiliser ce pack') });
      if (!chosen?.[0]) return;
      const dir = chosen[0].fsPath;
      const st = await documents.packStatus(dir);
      if (!st.metadata && !await confirm(t('No docs/metadata.json in this folder. Use it anyway?', 'Pas de docs/metadata.json dans ce dossier. L’utiliser quand même ?'), dir, t('Use', 'Utiliser'))) return;
      if (!where) throw Error(t('Set up the starter folder first, from the Home screen (corral.env lives in it).', 'Mettez d’abord en place le dossier de départ, depuis l’Accueil (corral.env y vit).'));
      await writeEnv(text => envfile.set(text, 'CORRAL_ASSETS', path.relative(where.starter, dir) || '.'));
      return void await postPack();
    }
    const w = needStarter();
    const dir = path.join(w.workspace, pick.id === 'local' ? localName : name);
    if (pick.id === 'forge') {
      if (!await starter.exists(path.join(dir, '.git'))) await api.initRepo({ _: [name], flags: {} }, { out: panelOut, api }).catch(e => { throw e; });
      if (!await starter.exists(path.join(dir, '.git'))) return;
    } else {
      if (await starter.exists(dir) && (await fs.readdir(dir)).length) throw Error(t('The folder exists and is not empty: ', 'Le dossier existe et n’est pas vide : ') + dir);
      await fs.mkdir(dir, { recursive: true });
      await runProcess(gitPath(), ['init', '-b', 'main'], { cwd: dir });
      await writeRepos(text => starter.edit.add(text, localName));
    }
    const files = await documents.scaffoldPack(dir, { org, local: pick.id === 'local' });
    panelOut(t('Assets pack written: ', 'Pack d’assets écrit : ') + dir + ' (' + files.length + t(' files, not committed)', ' fichiers, non commités)'), 'ok');
    panelOut(t('Neutral colors and generic logos for now: replace them in design/ and visuals/logos/ (see their README), then commit from Changes.', 'Couleurs neutres et logos génériques pour commencer : remplacez-les dans design/ et visuals/logos/ (voir leur README), puis commitez depuis Modifications.'), 'info');
    await record?.('Created the assets pack ' + path.basename(dir));
    await push();
    await postPack();
  }

  // ---- the Watch screen, and what a phone keeps for the hours without this computer (core/monitor.cjs, core/mobile.cjs) --
  const machine = () => ({ name: os.hostname(), system: os.type() + ' ' + os.release(), cpus: os.cpus().length, load: os.loadavg()[0], memory: [os.totalmem() - os.freemem(), os.totalmem()], uptime: os.uptime(), corral: CORRAL_VERSION });
  async function watchFleet(view, m) {
    const list = fleet.filter(r => r.enabled && r.cloned && (!m.repo || r.name === m.repo));
    if (!m.repo) await view.postMessage({ type: 'watch:machine', machine: machine() });
    const entries = await pool(list, 6, async r => { const at = await forgeOf(r.name).catch(() => null); return { repo: r.name, remote: at?.remote || null, client: async () => { if (!at) throw Error(t('no origin on a forge', 'pas d’origine sur une forge')); return forge.client(at.fw); } }; });
    const rows = await monitor.lookAll(entries, row => { void view.postMessage({ type: 'watch:row', row }); });
    if (!m.repo) await view.postMessage({ type: 'watch', rows, at: Date.now(), machine: machine() });
  }
  async function watchAct(view, m) {
    const a = Object.hasOwn(monitor.ACTIONS, m.action) && monitor.ACTIONS[m.action];
    if (!a) return;
    const { remote, fw } = await forgeOf(String(m.repo));
    const label = t(a.en, a.fr);
    if (!await confirm(label + ' · ' + m.repo + ' ?', String(m.title || '').slice(0, 300), label)) return;
    await authorize?.(repoDir(m.repo), a.policy, [m.action, String(m.id), String(m.sha || '')], label + ' ' + m.id);
    const client = await forge.client(fw);
    await monitor.act(remote, client, m);
    await record?.('Watch: ' + m.action + ' ' + m.repo + ' ' + m.id);
    await view.postMessage({ type: 'toast', tone: 'ok', text: m.repo + ' · ' + t('done', 'fait') });
    await view.postMessage({ type: 'watch:row', row: await monitor.look(m.repo, remote, client) });
  }
  /**
   * What a phone needs to act on the forges by itself: the addresses of the clones, the tokens of these forges, the
   * settings that say which forge is which, and the enabled plugins that may use the forge. Nothing of the vault.
   */
  async function offlinePack() {
    if (!where) await locate();
    if (!fleet.length) await scanFleet();
    const repos = {}, tokens = {}, types = {};
    for (const r of fleet.filter(x => x.cloned)) {
      const at = await forgeOf(r.name).catch(() => null);
      if (!at) continue;
      const { host, org, repo } = at.remote, key = (host + '/' + org).toLowerCase();
      repos[r.name] = { host, org, repo, enabled: !!r.enabled, branch: r.main || r.branch || '' };
      types[host] = at.fw.kind;
      if (!(key in tokens)) { const x = await forge.token(at.fw).catch(() => null); if (x?.token) tokens[key] = x.token; }
    }
    const env = settings();
    const list = [];
    for (const p of await pluginList().catch(() => [])) {
      if (p.state !== 'enabled' || !(p.manifest?.permissions || []).includes('forge')) continue;
      const files = {}; let size = 0;
      const walk = async dir => { for (const e of await fs.readdir(path.join(p.dir, dir), { withFileTypes: true })) { const f = dir ? dir + '/' + e.name : e.name; if (e.isDirectory()) { if (!['test', 'node_modules', '.git', 'docs'].includes(e.name)) await walk(f); } else if (/\.(cjs|js|json)$/.test(e.name)) { files[f] = await fs.readFile(path.join(p.dir, f), 'utf8'); size += files[f].length; } } };
      await walk('').catch(() => undefined);
      if (size && size < 1024 * 1024) list.push({ id: p.id, manifest: p.manifest, files });
    }
    // a policy needs the computer (roles, approvals): the phone then only reads
    const policy = (await Promise.all([where?.starter, where?.workspace, ...fleet.filter(r => r.cloned).map(r => r.dir)].filter(Boolean).map(d => starter.exists(path.join(d, 'corral.policy.json'))))).some(Boolean);
    return { at: Date.now(), version: CORRAL_VERSION, repos, tokens, types, policy, plugins: list, env: Object.fromEntries(['CORRAL_HOST', 'CORRAL_ORG', 'CORRAL_FORGE', 'CORRAL_API_URL', 'CORRAL_ENVIRONMENTS'].filter(k => env[k]).map(k => [k, env[k]])) };
  }

  /** Handles a message of the new screens. Returns true when it was one of them. */
  async function handle(webview, m) {
    if (typeof m?.type !== 'string' || !/^(fleet|watch|env|vault|conform|term|script|guide|gh|starter|open|forge|branch|release|doc|pack|out|config|plugin|ai|skill|connector|look|lang|mode|bots):/.test(m.type)) return false;
    if (webview) views.add(webview);
    const say = (text, tone) => post({ type: 'term:out', text, tone });
    const act = (fn, args = { _: [], flags: {}, rest: [] }) => {
      // the same action asked twice (double click, panel and sidebar) runs once; different actions run side by side
      const key = (fn.name || 'act') + ' ' + JSON.stringify(m) + ' ' + JSON.stringify(args);
      return actQueue.run(key, async () => {
        busyCount++;
        post({ type: 'busy', busy: true });
        try { await fn(args, { api, out: say, language: fr() ? 'fr' : 'en' }); }
        catch (e) { if (e.code !== 'CANCELLED') { post({ type: 'toast', tone: 'bad', text: e.message }); say(e.message, 'bad'); } }
        finally { busyCount--; post({ type: 'busy', busy: busyCount > 0 }); }
      }, { id: key });
    };
    const A = (_, flags = {}, rest = []) => ({ _: [].concat(_ ?? []).filter(x => x !== undefined && x !== ''), flags, rest });
    switch (m.type) {
      case 'fleet:refresh': await push(); break;
      case 'fleet:add': await act(api.reposAdd, A(m.name, { 'no-clone': !m.clone })); break;
      case 'fleet:remove': await act(api.reposRemove, A(m.name)); break;
      case 'fleet:delete': await act(api.reposDelete, A(m.name ? [m.name] : [])); break;
      case 'fleet:bulk': await act(api.reposBulk, A([m.action, ...(Array.isArray(m.names) ? m.names : [])])); break;
      case 'fleet:toggle': await act(m.enabled ? api.reposOn : api.reposOff, A(m.name)); break;
      case 'fleet:move': await act(m.step < 0 ? api.reposUp : api.reposDown, A(m.name)); break;
      case 'fleet:clone': await act(api.clone, A(m.name)); break;
      case 'fleet:overwrite': await act(api.reposOverwrite); break;
      case 'fleet:cloneAll': await act(api.bootstrap); break;
      case 'fleet:edit': await act(api.reposEdit); break;
      case 'fleet:workspace': await act(api.workspaceFile); break;
      case 'fleet:fetch': await act(api.fleetFetch, A([], m.name ? { repo: m.name } : {})); break;
      case 'fleet:pull': await act(api.fleetPull, A([], m.name ? { repo: m.name } : {})); break;
      case 'fleet:main': await act(api.fleetMain, A([], m.name ? { repo: m.name } : {})); break;
      case 'fleet:select': { const r = findRepo(m.name); if (r?.cloned) await onSelectRepo(r.dir, m.screen); break; }
      case 'fleet:reveal': { const r = findRepo(m.name); if (r) await vscode.commands.executeCommand('revealFileInOS', vscode.Uri.file(r.dir)); break; }
      case 'fleet:openWindow': { const r = findRepo(m.name); if (r) await vscode.commands.executeCommand('vscode.openFolder', vscode.Uri.file(r.dir), { forceNewWindow: true }); break; }
      case 'fleet:addFolder': { const r = findRepo(m.name); if (r && !(vscode.workspace.workspaceFolders || []).some(f => keyOf(f.uri.fsPath) === keyOf(r.dir))) await updateFolders('end', 0, { uri: vscode.Uri.file(r.dir) }); break; }
      case 'fleet:init': { const name = await vscode.window.showInputBox({ prompt: t('Name of the new repository', 'Nom du nouveau dépôt'), validateInput: v => (starter.REPO_NAME.test(v) ? null : t('Letters, digits, dot, dash, underscore.', 'Lettres, chiffres, point, tiret, tiret bas.')) }); if (name) await act(api.initRepo, A(name, { public: !!m.public })); break; }
      case 'starter:new': await act(api.newWorkspace); break;
      case 'starter:publish': await act(api.starterPublish); break;
      case 'fleet:pick': await act(api.reposPick); break;
      case 'starter:init': await act(initWorkspace); break;
      // ---- branches
      case 'branch:list': { const dir = await repoOf(m.dir); const [data, graph] = await Promise.all([repotools.branches(dir), repotools.graph(dir, m.count || 150)]); post({ type: 'branches', dir: m.dir, data, graph }); break; }
      case 'branch:fetch': await act(async () => { const dir = await repoOf(m.dir); await repotools.fetch(dir); say(t('Fetched: ', 'Fetch : ') + path.basename(dir), 'ok'); post({ type: 'repo:changed', dir: m.dir }); }); break;
      case 'branch:create': await act(async () => {
        const dir = await repoOf(m.dir);
        const name = String(m.name || '').trim();
        if (!name) throw Error(t('Name the branch.', 'Nommez la branche.'));
        await authorize?.(dir, 'start', [name, m.base], 'Create branch ' + name);
        await repotools.create(dir, name, m.base || undefined);
        say(t('Branch created and checked out: ', 'Branche créée et activée : ') + name, 'ok');
        await record?.('Created branch ' + name);
        post({ type: 'repo:changed', dir: m.dir });
      }); break;
      case 'branch:switch': await act(async () => { const dir = await repoOf(m.dir); await authorize?.(dir, 'switchBranch', [m.name], 'Switch to ' + m.name); await repotools.switchTo(dir, m.name, { remoteOnly: !!m.remoteOnly }); say(t('On ', 'Sur ') + m.name, 'ok'); post({ type: 'repo:changed', dir: m.dir }); }); break;
      case 'branch:publish': await act(async () => { const dir = await repoOf(m.dir); await authorize?.(dir, 'publish', [m.name], 'Publish ' + m.name); await repotools.publish(dir, m.name); say(t('Published: ', 'Publiée : ') + m.name, 'ok'); await record?.('Published branch ' + m.name); post({ type: 'repo:changed', dir: m.dir }); }); break;
      case 'branch:rename': await act(async () => {
        const dir = await repoOf(m.dir);
        const to = await vscode.window.showInputBox({ prompt: t('New name of ', 'Nouveau nom de ') + m.name, value: m.name, validateInput: v => (/^[\w./-]+$/.test(v) && !v.includes('..') ? null : t('Letters, digits, / . - _', 'Lettres, chiffres, / . - _')) });
        if (!to || to === m.name) return;
        await authorize?.(dir, 'renameBranch', [m.name, to], 'Rename ' + m.name);
        await repotools.rename(dir, m.name, to);
        say(t('Renamed: ', 'Renommée : ') + m.name + ' → ' + to + t(' (the published branch keeps its old name).', ' (la branche publiée garde son ancien nom).'), 'ok');
        post({ type: 'repo:changed', dir: m.dir });
      }); break;
      case 'branch:delete': await act(async () => {
        const dir = await repoOf(m.dir);
        const info = await repotools.branches(dir);
        const b = info.local.find(x => x.name === m.name);
        if (!b) throw Error(t('Unknown branch: ', 'Branche inconnue : ') + m.name);
        if (b.current || b.isDefault) throw Error(t('The current or default branch cannot be deleted.', 'La branche courante ou par défaut ne peut pas être supprimée.'));
        let force = false;
        if (b.merged) { if (!await confirm(t('Delete the branch ', 'Supprimer la branche ') + m.name + ' ?', t('Its work is merged into ', 'Son travail est fusionné dans ') + info.default + '.', t('Delete', 'Supprimer'))) return; }
        else {
          const lost = (await repotools.compare(dir, m.name, info.default)).ahead;
          if (!await confirm(t('Delete the unmerged branch ', 'Supprimer la branche non fusionnée ') + m.name + ' ?', lost.length + t(' commit(s) exist only there: ', ' commit(s) n’existent que là : ') + lost.slice(0, 5).map(c => c.sha + ' ' + c.subject).join(' · ') + (b.upstream ? t(' They stay on ', ' Ils restent sur ') + b.upstream + '.' : t(' They will be lost.', ' Ils seront perdus.')), t('Delete anyway', 'Supprimer quand même'))) return;
          force = true;
        }
        await authorize?.(dir, 'deleteBranch', [m.name, force], 'Delete branch ' + m.name);
        await repotools.remove(dir, m.name, force);
        say(t('Deleted: ', 'Supprimée : ') + m.name, 'ok');
        await record?.('Deleted branch ' + m.name);
        post({ type: 'repo:changed', dir: m.dir });
      }); break;
      case 'branch:deleteRemote': await act(async () => {
        const dir = await repoOf(m.dir);
        if (!await confirm(t('Delete ', 'Supprimer ') + (m.remote || 'origin') + '/' + m.name + t(' on the forge?', ' sur la forge ?'), t('Open pull requests from this branch are closed by the forge.', 'Les pull requests ouvertes depuis cette branche sont fermées par la forge.'), t('Delete', 'Supprimer'))) return;
        await authorize?.(dir, 'deleteRemoteBranch', [m.name], 'Delete remote branch ' + m.name);
        await repotools.removeRemote(dir, m.name, m.remote || 'origin');
        say(t('Deleted on the forge: ', 'Supprimée sur la forge : ') + m.name, 'ok');
        await record?.('Deleted remote branch ' + m.name);
        post({ type: 'repo:changed', dir: m.dir });
      }); break;
      case 'branch:compare': { const dir = await repoOf(m.dir); post({ type: 'branch:compared', dir: m.dir, data: await repotools.compare(dir, m.name, m.base) }); break; }
      case 'starter:git': await act(async () => {
        // the git operations of the starter folder, from the Repositories screen
        if (!where) throw Error(t('Open a starter first.', 'Ouvrez d’abord un départ.'));
        const dir = where.starter; const op = String(m.op || 'status');
        const was = await engine().status(dir).catch(() => ({}));
        if (op === 'fetch') { await repotools.fetch(dir); say(t('Starter fetched.', 'Départ : fetch fait.'), 'ok'); }
        else if (op === 'sync') { await engine().sync(dir); say(t('Starter synchronized.', 'Départ synchronisé.'), 'ok'); }
        else if (op === 'overwriteLocal' || op === 'overwriteRemote') {
          if (!await confirmForce(dir, t('the starter', 'le départ'), op)) return;
          const r = await engine()[op](dir);
          post({ type: 'toast', tone: 'ok', text: op === 'overwriteLocal' ? t('Starter: the local branch is now origin’s', 'Départ : la branche locale est maintenant celle d’origin') + (r.stashed ? t(' (changes in a stash)', ' (modifications dans une remise)') : '') + t('; kept in ', ' ; gardé dans ') + r.backup : t('Starter: origin now holds the local branch', 'Départ : origin a maintenant la branche locale') + (r.backup ? t('; replaced tip kept in ', ' ; pointe remplacée gardée dans ') + r.backup : '') });
        }
        else if (op === 'publish') {
          if (!await confirm(t('Publish the starter branch?', 'Publier la branche du départ ?'), t('Its commits go to origin.', 'Ses commits partent sur origin.'), t('Publish', 'Publier'))) return;
          await engine().publish(dir); say(t('Starter published.', 'Départ publié.'), 'ok');
        }
        const st = await engine().status(dir).catch(e => ({ error: e.message }));
        const news = { fetch: st.behind ? t('Starter: ', 'Départ : ') + st.behind + t(' commit(s) to receive (Synchronize)', ' commit(s) à récupérer (Synchroniser)') : t('Starter: nothing new on origin', 'Départ : rien de nouveau sur origin'),
          sync: t('Starter synchronized', 'Départ synchronisé') + (was.behind ? ' · ' + was.behind + t(' commit(s) received', ' commit(s) récupéré(s)') : t(', already up to date', ', déjà à jour')),
          publish: t('Starter published', 'Départ publié') + (was.ahead ? ' · ' + was.ahead + ' commit(s)' : '') }[op];
        if (news && !st.error) post({ type: 'toast', tone: 'ok', text: news });
        post({ type: 'starter:git', data: { branch: st.branch || '', ahead: st.ahead || 0, behind: st.behind || 0, changed: (st.files || []).length, conflict: !!st.conflict, error: st.error || '', upstream: st.upstream ?? null } });
      }); break;
      case 'bots:tidy': await act(async (_a, ctx) => api.depsTidy({ _: [path.basename(await repoOf(m.dir))], flags: {}, rest: [] }, ctx)); break;
      case 'branch:prune': await act(async () => {
        // the clean-up after merges: local branches merged or marked after a merge on the forge, and branches of the forge
        // merged into the default one (picked); the forge's unmerged branches are offered, not picked
        const dir = await repoOf(m.dir);
        await runProcess(gitPath(), ['fetch', '--prune', '--force', 'origin'], { cwd: dir, timeout: 120000 }).catch(() => '');
        const info = await repotools.branches(dir);
        const items = [
          ...info.local.filter(b => (b.merged || b.toDelete) && !b.current && !b.isDefault).map(b => ({ label: b.name, description: b.toDelete ? t('merged on the forge', 'fusionnée sur la forge') : t('merged', 'fusionnée'), detail: b.last.subject, picked: true, kind: 'local' })),
          ...info.remote.filter(r => r.remote === 'origin' && r.name !== info.default).map(r => ({ label: 'origin/' + r.name, description: r.merged ? t('on the forge, merged', 'sur la forge, fusionnée') : t('on the forge, NOT merged', 'sur la forge, NON fusionnée'), detail: r.last.subject, picked: !!r.merged, kind: 'remote', name: r.name })),
        ];
        if (!items.length) return say(t('Only ', 'Seulement ') + info.default + t(': nothing to clean up.', ' : rien à nettoyer.'), 'ok');
        const picks = await vscode.window.showQuickPick(items, { canPickMany: true, title: t('Clean up the branches (only ', 'Nettoyer les branches (seule ') + info.default + t(' stays)', ' reste)'), placeHolder: t('Picked: merged branches. Unmerged branches of the forge are lost if picked.', 'Cochées : les branches fusionnées. Une branche de la forge non fusionnée est perdue si vous la cochez.') });
        if (!picks?.length) return;
        if (picks.some(p => p.kind === 'remote' && !/merged$|fusionnée$/.test(p.description)) && !await confirm(t('Delete unmerged branches on the forge?', 'Supprimer des branches non fusionnées sur la forge ?'), picks.filter(p => p.kind === 'remote' && !/merged$|fusionnée$/.test(p.description)).map(p => p.label).join('\n'), t('Delete', 'Supprimer'))) return;
        await authorize?.(dir, 'deleteRemoteBranch', picks.map(p => p.label), 'Clean up ' + picks.length + ' branches');
        let n = 0;
        for (const p of picks) {
          try { if (p.kind === 'local') await repotools.remove(dir, p.label, true); else await repotools.removeRemote(dir, p.name, 'origin'); n++; }
          catch (e) { say(p.label + ' : ' + e.message, 'warn'); }
        }
        say(n + t(' branch(es) deleted.', ' branche(s) supprimée(s).'), 'ok');
        await record?.('Cleaned up ' + n + ' branches');
        post({ type: 'repo:changed', dir: m.dir });
      }); break;
      // ---- releases
      case 'release:info': {
        const dir = await repoOf(m.dir);
        const published = Array.isArray(m.published) ? m.published.filter(x => typeof x === 'string').slice(0, 500) : undefined;
        if (published) publishedCache.set(dir, published);
        post({ type: 'release:info', dir: m.dir, data: await repotools.releaseInfo(dir, { published: published || publishedCache.get(dir) }) });
        break;
      }
      case 'release:align': await act(async () => {
        const dir = await repoOf(m.dir);
        if (await require('./core/versioning.cjs').dropProductCopy(dir)) say(t('corral.product.json: the copy of the version is removed; the version comes from its source of truth.', 'corral.product.json : la copie de la version est retirée ; la version vient de sa source de vérité.'), 'ok');
        post({ type: 'release:info', dir: m.dir, data: await repotools.releaseInfo(dir, { published: publishedCache.get(dir) }) });
      }); break;
      case 'release:fetch': {
        const dir = await repoOf(m.dir);
        await actQueue.run('fetch-tags ' + dir, () => runProcess(gitPath(), ['fetch', '--tags', '--force', 'origin'], { cwd: dir, timeout: 120000 }));
        post({ type: 'release:info', dir: m.dir, data: await repotools.releaseInfo(dir, { published: publishedCache.get(dir) }) });
        post({ type: 'toast', tone: 'ok', text: t('Tags fetched.', 'Tags récupérés.') });
        break;
      }
      // ---- the output folder (.corral/out)
      case 'out:list': { const w = needStarter(); post({ type: 'outputs', root: w.out, kinds: await outputs.listOutputs(w.out) }); break; }
      case 'out:open': case 'out:reveal': {
        const w = needStarter();
        const real = path.resolve(String(m.path || ''));
        if (!real.startsWith(path.resolve(w.out) + path.sep)) throw Error(t('Outside the output folder.', 'Hors du dossier des sorties.'));
        const uri = vscode.Uri.file(real);
        if (m.type === 'out:reveal') await vscode.commands.executeCommand('revealFileInOS', uri);
        else if (/\.(html|pdf|png|svg)$/i.test(real)) await vscode.env.openExternal(uri);
        else await vscode.window.showTextDocument(uri, { preview: false });
        break;
      }
      case 'doc:consolidate': await act(async () => {
        const dir = await repoOf(m.dir);
        const w = needStarter();
        const p = await assetsPack();
        const r = await outputs.consolidate({ repoDir: dir, repo: path.basename(dir), outRoot: w.out, pack: p.dir, audience: m.audience || 'internal', pdf: !!m.pdf, lang: fr() ? 'fr' : 'en', org: await orgName() });
        say(t('Consolidated documentation: ', 'Documentation consolidée : ') + r.dir + ' · ' + r.documents + ' document(s)' + (r.left ? ' · ' + r.left + t(' zone(s) still to fill', ' zone(s) encore à remplir') : ''), 'ok');
        if (r.pdfError) say(r.pdfError, 'warn');
        await record?.('Consolidated the documentation of ' + path.basename(dir));
        post({ type: 'toast', tone: 'ok', text: t('Written in .corral/out/docs/', 'Écrite dans .corral/out/docs/') + path.basename(dir) });
        post({ type: 'outputs', root: w.out, kinds: await outputs.listOutputs(w.out) });
        if (m.open) void vscode.env.openExternal(vscode.Uri.file(r.main));
      }); break;
      // one document, dressed like the consolidated one, written in .corral/out/docs/<repo>/ and opened: no dialog to close
      case 'doc:export': await act(async () => {
        const dir = await repoOf(m.dir);
        const w = needStarter();
        const parts = String(m.file || '').split('/');
        if (parts.length !== 3 || parts[0] !== 'documentation') throw Error(t('Not a Corral document: ', 'Pas un document Corral : ') + m.file);
        const format = ['md', 'html', 'pdf'].includes(m.format) ? m.format : 'html';
        const audience = m.audience || 'internal';
        const ref = /^([A-Z][A-Z0-9]{1,7}-[A-Z0-9-]+?)(?:_|\.md$)/.exec(parts[2])?.[1] || 'document';
        const p = await assetsPack();
        const r = await outputs.consolidate({ repoDir: dir, repo: path.basename(dir), outRoot: w.out, pack: p.dir, audience, version: parts[1], files: [parts[2]], name: ref + '-' + audience, pdf: format === 'pdf', lang: fr() ? 'fr' : 'en', org: await orgName() });
        if (r.pdfError) throw Error(r.pdfError);
        const file = path.join(r.dir, ref + '-' + audience + '.' + format);
        post({ type: 'toast', tone: 'ok', text: t('Exported: ', 'Exporté : ') + path.relative(w.out, file) });
        post({ type: 'outputs', root: w.out, kinds: await outputs.listOutputs(w.out) });
        if (format === 'md') void vscode.window.showTextDocument(vscode.Uri.file(file), { preview: false });
        else void vscode.env.openExternal(vscode.Uri.file(file));
      }); break;
      // ---- the starter folder's own files
      case 'starter:files': await postStarterFiles(); break;
      case 'config:keys': {
        const { kind, file } = await configFile(m.dir, String(m.file || ''));
        const text = await starter.readText(file);
        let data = null; try { data = text ? JSON.parse(text) : null; } catch { /* reported by the scan */ }
        post({ type: 'configKeys', dir: m.dir, file: m.file, kind, about: fr() ? schemas.SCHEMAS[kind].fr : schemas.SCHEMAS[kind].en, keys: data ? schemas.missingKeys(kind, data, fr() ? 'fr' : 'en') : [] });
        break;
      }
      case 'config:fill': {
        const { kind, file } = await configFile(m.dir, String(m.file || ''));
        let added = [];
        await withFileLock(file, async () => {
          const r = schemas.fill(kind, await starter.readText(file), m.values && typeof m.values === 'object' ? m.values : {}, fr() ? 'fr' : 'en');
          added = r.added;
          if (added.length) await starter.writeAtomic(file, r.text);
        });
        post({ type: 'toast', tone: added.length ? 'ok' : 'info', text: added.length ? m.file + t(': added ', ' : ajouté ') + added.join(', ') : t('Nothing to add.', 'Rien à ajouter.') });
        if (added.length) await record?.('Filled ' + added.join(', ') + ' in ' + m.file);
        if (m.dir === 'starter') await postStarterFiles(); else post({ type: 'configsChanged', dir: m.dir });
        break;
      }
      case 'starter:edit': {
        const w = needStarter();
        const name = String(m.name || '');
        const kind = name.slice(7, -5);
        if (!config.pattern.test(name) || !config.SCOPES.starter.includes(kind)) throw Error(t('Not a starter file: ', 'Pas un fichier du dossier de départ : ') + name);
        const file = path.join(w.starter, name);
        if (!await starter.exists(file)) { await fs.writeFile(file, newFileText(kind), { flag: 'wx' }); await record?.('Created ' + name + ' in the starter'); }
        await require('./core/form-editor.cjs').openForm(vscode.Uri.file(file));
        await postStarterFiles();
        break;
      }
      case 'starter:open': { const w = needStarter(); const file = path.join(w.starter, ...String(m.file || '').split('/')); if (!['product.organization.json', 'legal/profile.json'].includes(m.file)) throw Error('?'); if (await starter.exists(file)) await require('./core/form-editor.cjs').openForm(vscode.Uri.file(file)); else { await fs.mkdir(path.dirname(file), { recursive: true }); await fs.writeFile(file, newFileText(m.file === 'legal/profile.json' ? 'legal' : 'organization'), { flag: 'wx' }); await require('./core/form-editor.cjs').openForm(vscode.Uri.file(file)); } await postStarterFiles(); break; }
      // ---- assets pack
      case 'pack:status': await postPack(); break;
      case 'pack:create': await act(createPack); break;
      case 'pack:open': { const p = await assetsPack(); if (p.dir) await vscode.commands.executeCommand('revealInExplorer', vscode.Uri.file(path.join(p.dir, 'docs', 'metadata.json'))).then(undefined, () => vscode.window.showTextDocument(vscode.Uri.file(path.join(p.dir, 'docs', 'metadata.json')))); break; }
      // ---- documents
      case 'doc:list': {
        const dir = await repoOf(m.dir);
        const p = await assetsPack();
        const env = settings();
        const prefix = env.CORRAL_DOC_PREFIX || (String(p.org || '').split('/').pop().slice(0, 3).toUpperCase() || 'DOC');
        const refs = await documents.refsFor(dir, p.status.templates.filter(x => x.exists).map(x => x.key), { prefix: env.CORRAL_DOC_PREFIX || '', fallback: prefix });
        post({ type: 'docs', dir: m.dir, data: await documents.listDocuments(dir), nextRef: refs.blank, refs, prefixSet: !!env.CORRAL_DOC_PREFIX, pack: { dir: p.dir, ok: p.status.ok, templates: p.status.templates, schemas: p.status.schemas.map(x => ({ id: x.id, title: x.title })), problems: p.status.problems, images: p.status.images } });
        break;
      }
      case 'doc:create': await act(async () => {
        const dir = await repoOf(m.dir);
        const p = await assetsPack();
        const made = await documents.createDocument({ repoDir: dir, pack: p.dir, key: m.key || 'blank', ref: String(m.ref || '').trim().toUpperCase(), title: String(m.title || '').trim(), version: m.version || 'v0.1', facts: await docFacts(dir) });
        const rel = made.file.split(path.sep).join('/');
        say(t('Document created: ', 'Document créé : ') + rel + ' · ' + made.left + t(' zone(s) to fill', ' zone(s) à remplir'), 'ok');
        if (made.unknown.length) say(t('Automatic zones without a value (left in place): ', 'Zones automatiques sans valeur (laissées) : ') + made.unknown.join(', '), 'warn');
        await record?.('Created document ' + path.basename(rel));
        post({ type: 'doc:created', dir: m.dir, file: rel });
      }); break;
      // ---- the document editor (what you see is what is exported)
      case 'doc:source': { const dir = await repoOf(m.dir); post({ type: 'doc:source', dir: m.dir, data: await documents.readSource(dir, m.file) }); break; }
      // A document already committed in the latest version is not rewritten in place without asking: the edits can
      // start the next version (every document copied, the edits applied to the copy), like a release. Each save is
      // traced in documentation/vX.Y/CHANGES.md with the diff of the changed blocks.
      case 'doc:save': await act(async () => {
        const dir = await repoOf(m.dir);
        const parts = String(m.file || '').split('/');
        const version = parts[1];
        const before = await documents.readSource(dir, m.file);
        const changes = m.changes || {};
        const tracked = await runProcess(gitPath(), ['ls-files', '--error-unmatch', '--', m.file], { cwd: dir, timeout: 15000 }).then(() => true, () => false);
        const clean = tracked && !(await runProcess(gitPath(), ['status', '--porcelain', '--', m.file], { cwd: dir, timeout: 15000 }).catch(() => 'x')).trim();
        const latest = (await documents.listDocuments(dir)).versions.at(-1)?.version === version;
        let target = m.file, from = '';
        if (clean && latest && m.where !== 'same') {
          const next = await documents.nextVersionOf(dir, version);
          const nextChoice = t('Start ', 'Commencer la ') + next + t(' with these edits', ' avec ces modifications');
          const pick = await vscode.window.showWarningMessage(t('This document is committed in ', 'Ce document est commité dans ') + version + t('. Where do the edits go?', '. Où vont les modifications ?'), { modal: true, detail: t('A new version copies every document of ', 'Une nouvelle version copie chaque document de ') + version + t(' (dates and version refreshed), then applies your edits to the copy; ', ' (dates et version rafraîchies), puis applique vos modifications à la copie ; ') + version + t(' stays as it was. The changes are traced in CHANGES.md of the version.', ' reste tel quel. Les modifications sont tracées dans CHANGES.md de la version.') }, nextChoice, t('Keep in ', 'Garder dans ') + version);
          if (!pick) return;
          if (pick === nextChoice) {
            const r = await documents.newVersion(dir, version);
            target = 'documentation/' + r.version + '/' + (r.renamed[parts[2]] || parts[2]);
            from = version;
          }
        }
        const r = await documents.saveBlocks(dir, target, target === m.file ? m.revision : '', changes);
        const author = (await runProcess(gitPath(), ['config', 'user.name'], { cwd: dir, timeout: 10000 }).catch(() => '')).trim();
        const meta = await documents.listDocuments(dir).then(x => x.versions.flatMap(v => v.docs).find(d => 'documentation/' + d.version + '/' + d.file === target));
        await documents.recordChanges(dir, target.split('/')[1], { ref: meta?.ref || parts[2], title: meta?.title || '', file: target, author, from, changes: Object.entries(changes).filter(([, c]) => typeof c.body === 'string').map(([id, c]) => { const b = before.blocks.find(x => x.id === id); return { id, title: b?.title || b?.caption || id, before: b?.body || '', after: c.body }; }) });
        if (target !== m.file) {
          post({ type: 'toast', tone: 'ok', text: t('New version ', 'Nouvelle version ') + target.split('/')[1] + t(': the edits are in the copy.', ' : les modifications sont dans la copie.') });
          post({ type: 'doc:switched', dir: m.dir, file: target });
          post({ type: 'repo:changed', dir: m.dir });
        } else post({ type: 'doc:saved', dir: m.dir, file: m.file, changed: r.changed });
        post({ type: 'doc:source', dir: m.dir, data: await documents.readSource(dir, target) });
        post({ type: 'doc:fields', dir: m.dir, data: await documents.readFields(dir, target) });
      }); break;
      case 'doc:block': await act(async () => {
        const dir = await repoOf(m.dir);
        if (m.remove) { if (!await confirm(t('Remove this block?', 'Retirer ce bloc ?'), m.remove, t('Remove', 'Retirer'))) return; await documents.dropBlock(dir, m.file, m.remove); }
        else if (m.kind === 'library') {
          const p = await assetsPack();
          if (!p.dir) throw Error(t('No assets pack: the schemas come from it.', 'Pas de pack d’assets : les schémas en viennent.'));
          const schema = await vscode.window.showQuickPick(p.status.schemas.map(x => ({ label: x.title, description: x.id, id: x.id })), { title: t('Schema of the pack', 'Schéma du pack') });
          if (!schema) return;
          await documents.insertSchema(dir, m.file, p.dir, schema.id, m.after);
        } else await documents.addBlock(dir, m.file, m.after, { kind: m.kind === 'schema' ? 'schema' : 'section', title: m.title || '' });
        post({ type: 'doc:source', dir: m.dir, data: await documents.readSource(dir, m.file) });
      }); break;
      case 'doc:image': await act(async () => {
        const dir = await repoOf(m.dir);
        const picked = await vscode.window.showOpenDialog({ canSelectMany: false, filters: { Images: ['png', 'jpg', 'jpeg', 'gif', 'svg', 'webp'] }, openLabel: t('Insert', 'Insérer') });
        if (!picked?.[0]) return;
        const r = await documents.addImage(dir, m.file, picked[0].fsPath);
        post({ type: 'doc:image', dir: m.dir, file: m.file, token: m.token, rel: r.rel, data: r.data, alt: path.basename(picked[0].fsPath).replace(/\.[^.]+$/, '') });
      }); break;
      case 'doc:fields': { const dir = await repoOf(m.dir); post({ type: 'doc:fields', dir: m.dir, data: await documents.readFields(dir, m.file) }); break; }
      case 'doc:fill': await act(async () => {
        const dir = await repoOf(m.dir);
        const r = await documents.fillZones(dir, m.file, m.revision, m.values || {});
        say(r.filled + t(' zone(s) filled · ', ' zone(s) remplie(s) · ') + r.left + t(' left', ' restante(s)'), r.left ? 'info' : 'ok');
        post({ type: 'doc:fields', dir: m.dir, data: await documents.readFields(dir, m.file) });
      }); break;
      case 'doc:auto': await act(async () => {
        const dir = await repoOf(m.dir);
        const F = await import('./services/docs-fields.mjs');
        const facts = await docFacts(dir);
        const values = F.autoValues({ org: facts.org, repo: facts.repo, owner: facts.owner, sheet: facts.sheet, log: facts.log, facts: facts.extra });
        delete values['doc.status']; delete values['doc.title'];
        if (m.status) values['doc.status'] = m.status;
        const r = await documents.refreshAuto(dir, m.file, values);
        say(r.changed + t(' automatic zone(s) updated', ' zone(s) automatique(s) mise(s) à jour') + (r.unknown.length ? ' · ' + t('unknown: ', 'inconnues : ') + r.unknown.join(', ') : ''), 'ok');
        post({ type: 'doc:fields', dir: m.dir, data: await documents.readFields(dir, m.file) });
      }); break;
      case 'doc:open': { const dir = await repoOf(m.dir); const uri = vscode.Uri.file(documents.docPath(dir, m.file)); await vscode.window.showTextDocument(uri, { preview: false }); if (m.preview) await vscode.commands.executeCommand('markdown.showPreviewToSide', uri); break; }
      case 'doc:version': await act(async () => {
        const dir = await repoOf(m.dir);
        if (!await confirm(t('Start a new version from ', 'Commencer une nouvelle version depuis ') + m.from + ' ?', t('Every document is copied to the next version (dates and version refreshed). The current version is kept.', 'Chaque document est copié dans la version suivante (dates et version rafraîchies). La version actuelle est conservée.'), t('Create', 'Créer'))) return;
        const r = await documents.newVersion(dir, m.from);
        say(t('Version ', 'Version ') + r.version + ' · ' + r.copied.length + t(' document(s)', ' document(s)'), 'ok');
        post({ type: 'repo:changed', dir: m.dir });
      }); break;
      case 'doc:schema': await act(async () => {
        const dir = await repoOf(m.dir);
        const p = await assetsPack();
        if (!p.dir) throw Error(t('No assets pack: the schemas come from it.', 'Pas de pack d’assets : les schémas en viennent.'));
        const schema = m.schema ? { id: m.schema } : await vscode.window.showQuickPick(p.status.schemas.map(x => ({ label: x.title, description: x.id, id: x.id })), { title: t('Insert a schema', 'Insérer un schéma') });
        if (!schema) return;
        const list = await documents.blocks(dir, m.file);
        const after = m.after ? { id: m.after } : await vscode.window.showQuickPick(list.map(b => ({ label: b.title, description: b.id, id: b.id })), { title: t('Insert after', 'Insérer après') });
        if (!after) return;
        const r = await documents.insertSchema(dir, m.file, p.dir, schema.id, after.id);
        say(t('Schema inserted: ', 'Schéma inséré : ') + r.caption + ' (' + r.id + ')', 'ok');
        post({ type: 'doc:fields', dir: m.dir, data: await documents.readFields(dir, m.file) });
      }); break;
      case 'doc:remove': await act(async () => {
        const dir = await repoOf(m.dir);
        if (!await confirm(t('Remove ', 'Retirer ') + path.basename(m.file) + ' ?', t('The file is moved to the Corral backups, not deleted.', 'Le fichier est déplacé dans les sauvegardes Corral, pas supprimé.'), t('Remove', 'Retirer'))) return;
        const r = await documents.removeDocument(dir, m.file, path.join(where ? where.out : path.join(dir, '..', '.corral'), 'backups', 'docs', path.basename(dir)));
        say(t('Moved to ', 'Déplacé dans ') + r.backup, 'ok');
        post({ type: 'repo:changed', dir: m.dir });
      }); break;
      case 'forge:login': await act(api.forgeLogin); break;
      case 'forge:logout': await act(api.forgeLogout); break;
      case 'forge:check': forgeCache.at = 0; await push(false); break;
      case 'fleet:remote': await act(api.reposRemote); break;
      case 'gh:login': { ghSignIn((await forge.describe().catch(() => null))?.host || 'github.com'); forgeCache.at = 0; break; }
      case 'gh:install': await vscode.env.openExternal(vscode.Uri.parse('https://cli.github.com/')); break;
      case 'gh:check': forgeCache.at = 0; await push(false); break;
      case 'env:state': post({ type: 'env', rows: where ? envRows() : [], exists: !!where && await starter.exists(where.env) }); break;
      case 'env:set': {
        if (m.value !== undefined && !envfile.isSecret(m.key)) { await act(async () => { await writeEnv(text => envfile.set(text, m.key, String(m.value))); }); }
        else await act(api.envSet, A(m.key));
        post({ type: 'env', rows: envRows(), exists: true });
        await push(false);
        break;
      }
      case 'env:unset': await act(api.envUnset, A(m.key)); post({ type: 'env', rows: envRows(), exists: true }); break;
      case 'env:edit': await act(api.envEdit); break;
      case 'watch:list': await watchFleet(webview, m); break;
      case 'watch:act': await watchAct(webview, m).catch(e => webview.postMessage({ type: 'toast', tone: 'bad', text: m.repo + ' · ' + e.message })).finally(() => webview.postMessage({ type: 'watch:done', key: m.key })); break;
      case 'plugin:list': await postPlugins(); break;
      case 'plugin:repo': post({ type: 'plugins:repo', data: await pluginsRepoState().catch(e => ({ error: e.message })) }); break;
      case 'plugin:publish': await act(api.pluginPublish, A([])); break;
      case 'connector:list': await scanFleet(); await postConnectors(); break;
      case 'connector:save': await act(async () => {
        const w = needStarter();
        const c = connectors.CATALOG.find(x => x.id === m.id && x.kind !== 'forge');
        if (!c) throw Error('?');
        const v = m.values || {};
        const conf = await connectorConfig();
        conf.$doc ||= t('Connectors of the fleet: where Corral sends documents, reports, messages and history. No secret here: passwords and tokens stay in VS Code.', 'Connecteurs de la flotte : où Corral envoie documents, rapports, messages et historique. Aucun secret ici : mots de passe et jetons restent dans VS Code.');
        conf.connectors ||= {};
        conf.connectors[c.id] = Object.fromEntries(c.fields.filter(f => !f.secret).map(f => [f.id, String(v[f.id] ?? f.value ?? '').trim().slice(0, 300)]));
        for (const f of c.fields.filter(x => x.secret)) if (typeof v[f.id] === 'string' && v[f.id]) await context.secrets.store('corral.connector.' + c.id + '.' + f.id, v[f.id]);
        await fs.writeFile(path.join(w.starter, CONNECTORS), JSON.stringify(conf, null, 2) + '\n');
        post({ type: 'toast', tone: 'ok', text: L10(c.name) + t(': saved (corral.connectors.json, to commit; secrets in VS Code)', ' : enregistré (corral.connectors.json, à commiter ; secrets dans VS Code)') });
        await postConnectors();
      }); break;
      case 'connector:remove': await act(async () => {
        const w = needStarter();
        const c = connectors.CATALOG.find(x => x.id === m.id);
        if (!c || !await confirm(t('Forget the settings of ', 'Oublier les réglages de ') + L10(c.name) + ' ?', t('The secrets stored in VS Code are removed too.', 'Les secrets gardés par VS Code sont retirés aussi.'), t('Forget', 'Oublier'))) return;
        const conf = await connectorConfig(); delete conf.connectors?.[c.id];
        await fs.writeFile(path.join(w.starter, CONNECTORS), JSON.stringify(conf, null, 2) + '\n');
        for (const f of c.fields.filter(x => x.secret)) await context.secrets.delete('corral.connector.' + c.id + '.' + f.id);
        await postConnectors();
      }); break;
      case 'connector:run': await act(async () => {
        const summary = await connectorRun(m.id, m.action, m.args || {}, x => panelOut(x, 'dim'));
        post({ type: 'toast', tone: 'ok', text: (L10(connectors.CATALOG.find(x => x.id === m.id)?.name) || m.id) + ' : ' + summary });
        await record?.('Connector ' + m.id + ' · ' + m.action);
      }); break;
      case 'ai:state': post(await aiState()); break;
      case 'ai:send': aiSend({ text: m.text, attachments: Array.isArray(m.attachments) ? m.attachments.filter(x => typeof x?.path === 'string') : [], repo: m.repo ? await repoOf(m.repo).catch(() => null) : null, withContext: m.context !== false }).catch(e => post({ type: 'toast', tone: 'bad', text: e.message })); break;
      case 'ai:reset': if (!aiRunning) { aiThread = []; aiView = []; } post(await aiState()); break;
      case 'ai:key': { const s = await aiSettings(); const key = await vscode.window.showInputBox({ title: s.label, prompt: t('API key (kept by VS Code, never in a file)', 'Clé d’API (gardée par VS Code, jamais dans un fichier)'), password: true, ignoreFocusOut: true }); if (key) { await context.secrets.store('corral.ai.' + s.provider, key.trim()); post({ type: 'toast', tone: 'ok', text: t('Key stored for ', 'Clé enregistrée pour ') + s.label }); } post(await aiState()); break; }
      case 'ai:model': await act(async () => {
        const w = needStarter();
        const file = path.join(w.starter, 'corral.ai.json');
        const data = await fs.readFile(file, 'utf8').then(JSON.parse).catch(() => schemas.template('ai', fr() ? 'fr' : 'en'));
        const provider = String(m.provider || ''); const model = String(m.model || '').trim() || assistant.PROVIDERS[provider]?.model || '';
        if (!assistant.PROVIDERS[provider] || !/^[\w./:@-]{1,120}$/.test(model)) throw Error(t('Choose a provider and a model.', 'Choisissez un fournisseur et un modèle.'));
        data.models = { ...(data.models || {}) }; data.models[provider] = [...new Set([...(data.models[provider] || []), model])];
        data.selected = { [provider]: model, ...Object.fromEntries(Object.entries(data.selected || {}).filter(([k]) => k !== provider)) };
        await fs.writeFile(file, JSON.stringify(data, null, 2) + '\n');
        // corral.ai.json is the one place: a former key of corral.env would win over the choice just made
        if (envfile.parse(envText).CORRAL_AI_PROVIDER || envfile.parse(envText).CORRAL_AI_MODEL) await writeEnv(x => envfile.unset(envfile.unset(x, 'CORRAL_AI_PROVIDER'), 'CORRAL_AI_MODEL'));
        post(await aiState());
      }); break;
      case 'ai:attach': { const files = await vscode.window.showOpenDialog({ canSelectMany: true, openLabel: t('Attach', 'Joindre'), defaultUri: where ? vscode.Uri.file(where.workspace) : undefined }); if (files?.length) post({ type: 'ai:attached', files: files.filter(f => f.scheme === 'file').map(f => ({ path: f.fsPath, name: path.basename(f.fsPath) })) }); break; }
      case 'ai:reference': {
        await scanFleet();
        const r = m.repo ? fleet.find(x => x.dir === m.repo) : null;
        const repoPick = r || (await vscode.window.showQuickPick(fleet.filter(x => x.cloned).map(x => ({ label: x.name, r: x })), { title: t('Reference: repository', 'Référence : dépôt') }))?.r;
        if (!repoPick) break;
        const files = (await runProcess(gitPath(), ['ls-files'], { cwd: repoPick.dir, timeout: 30000 })).split('\n').filter(Boolean).slice(0, 5000);
        const picked = await vscode.window.showQuickPick(files.map(f => ({ label: f })), { title: t('Reference: files of ', 'Référence : fichiers de ') + repoPick.name, canPickMany: true, matchOnDescription: true });
        if (picked?.length) post({ type: 'ai:attached', files: picked.map(p => ({ path: path.join(repoPick.dir, p.label), name: repoPick.name + '/' + p.label })) });
        break;
      }
      case 'skill:new': await act(api.skillNew, A([], { ...(m.repo ? { repo: m.repo } : {}), ...(m.place ? { place: m.place } : {}) })); break;
      case 'skill:open': { const list = await skills.discover(await skillRoots(), cfg().get('skillFolders') || []); const sk = list.find(x => x.file === m.file); if (sk) void vscode.window.showTextDocument(vscode.Uri.file(sk.file)); break; }
      // a view of a plugin follows a terminal: what it writes comes by itself (terminal null: it no longer looks)
      case 'plugin:watch': {
        if (m.terminal === null) { terminals.watch(webview, '', null); break; }
        const p = await findPlugin(m.id);
        if (p.state !== 'enabled' || !p.manifest.permissions?.includes('terminals')) throw Error(t('This plugin may not use the terminals.', 'Ce plugin ne peut pas utiliser les terminaux.'));
        await terminals.allowed(p.manifest.name);
        terminals.watch(webview, p.id, m.terminal);
        break;
      }
      // a file named by a page of a plugin (a link, or the page itself): opened in the editor, or on the phone
      case 'plugin:file': { const f = inWorkspace(m.file); if (!(await fs.stat(f).catch(() => null))?.isFile()) throw Error(t('No such file: ', 'Fichier introuvable : ') + path.relative(where.workspace, f)); await vscode.window.showTextDocument(vscode.Uri.file(f), { preview: false }); break; }
      case 'plugin:enable': await act(api.pluginEnable, A(m.id)); break;
      case 'plugin:disable': await act(api.pluginDisable, A(m.id)); break;
      case 'plugin:remove': await act(api.pluginRemove, A(m.id)); break;
      case 'plugin:new': await act(api.pluginNew, A([])); break;
      case 'plugin:install': await act(api.pluginInstall, A([])); break;
      case 'plugin:library': await act(api.pluginLibrary, A([])); break;
      // a view of a plugin calls its plugin back (graph editor): no echo in the terminal, the answer goes to the view
      case 'plugin:call': {
        const p = await findPlugin(m.id);
        const args = Object.fromEntries(Object.entries(m.args && typeof m.args === 'object' ? m.args : {}).map(([k, v]) => [k, typeof v === 'string' ? v : JSON.stringify(v)]));
        // the answer goes to the view that asked (its own window, or the panel), not to every view of the same plugin
        const reply = x => webview.postMessage(x).then(undefined, () => undefined);
        try { const value = await plugins.runCommand(p, String(m.command), args, pluginHost(p, (x, tone) => { if (tone === 'bad' || tone === 'warn') say(x, tone); reply({ type: 'plugin:progress', id: p.id, command: m.command, text: String(x).slice(0, 200), tone: tone || '' }); }, async v => { reply({ type: 'plugin:result', id: p.id, command: m.command, callId: m.callId, value: { view: v }, quiet: true, partial: true }); }), { language: lang() }); reply({ type: 'plugin:result', id: p.id, command: m.command, callId: m.callId, value, quiet: true });
          if (value?.refreshFleet === true || typeof value?.refresh === 'string') {
            // The action's view is already answered. Refresh the host independently and only notify real fleet paths.
            try {
              if (typeof value.refresh === 'string') {
                const known = (await pluginFleet()).find(r => r.cloned && keyOf(r.dir) === keyOf(value.refresh));
                if (known) post({ type: 'repo:changed', dir: known.dir });
              }
              await push();
            } catch (e) { reply({ type: 'toast', tone: 'warn', text: t('Git operation finished, refresh failed: ', 'Opération terminée, actualisation impossible : ') + e.message }); }
          }
        }
        catch (e) { reply({ type: 'toast', tone: 'bad', text: p.manifest.name + ' · ' + e.message }); reply({ type: 'plugin:result', id: p.id, command: m.command, callId: m.callId, value: null, error: e.message, quiet: true }); }
        break;
      }
      case 'plugin:run': await act(api.pluginRun, A([m.id, m.command], m.args && typeof m.args === 'object' ? Object.fromEntries(Object.entries(m.args).map(([k, v]) => [k, String(v)])) : {})); post({ type: 'plugin:done', id: m.id, command: m.command }); break;
      case 'plugin:open': { const p = await findPlugin(m.id); if (p.origin === 'library') void vscode.commands.executeCommand('revealFileInOS', vscode.Uri.file(p.dir)); else void vscode.window.showTextDocument(vscode.Uri.file(path.join(p.dir, 'corral-plugin.json'))); break; }
      case 'open:workspaceFile': { const f = inWorkspace(String(m.file || '')); void vscode.window.showTextDocument(vscode.Uri.file(f)); break; }
      case 'lang:set': {
        const v = ['auto', 'en', 'fr'].includes(m.lang) ? m.lang : 'auto';
        // a value of the workspace or of a folder wins over the user one: the choice goes to every level that has one
        const seen = cfg().inspect('language') || {};
        await cfg().update('language', v, vscode.ConfigurationTarget.Global);
        if (seen.workspaceValue !== undefined) await cfg().update('language', v === 'auto' ? undefined : v, vscode.ConfigurationTarget.Workspace);
        if (seen.workspaceFolderValue !== undefined) for (const f of vscode.workspace.workspaceFolders || []) await vscode.workspace.getConfiguration('corral', f.uri).update('language', undefined, vscode.ConfigurationTarget.WorkspaceFolder).catch(() => undefined);
        void vscode.window.showInformationMessage(t('Corral is now in English. The command palette and the menus of VS Code keep the language of VS Code (Configure Display Language).', 'Corral est maintenant en français. La palette de commandes et les menus de VS Code gardent la langue de VS Code (Configure Display Language).'));
        break;
      }
      case 'mode:set': {
        const next = m.mode === 'simple' ? 'simple' : 'full';
        await cfg().update('mode', next, vscode.ConfigurationTarget.Global);
        await push();
        if (next === 'full' && !where) post({ type: 'toast', tone: 'info', text: t('Full mode: set up a starter folder (repos.txt) to manage a fleet.', 'Mode complet : mettez en place un dossier de départ (repos.txt) pour gérer une flotte.') });
        break;
      }
      case 'open:url': { const u = String(m.url || ''); if (/^https:\/\/[^\s]+$/.test(u)) void vscode.env.openExternal(vscode.Uri.parse(u)); break; }
      case 'open:theme': await act(api.theme, A(m.theme)); break;
      case 'open:style': await act(api.style, A(m.style)); break;
      case 'look:catalog': { const pk = await assetsPack().then(p => p.dir, () => null); post({ type: 'look:catalog', data: pk ? await require('./core/appearance.cjs').catalog(pk) : null }); break; }
      case 'look:save': await act(async () => {
        const pk = (await assetsPack()).dir;
        if (!pk) throw Error(t('No assets pack: create one from Documents, Templates and brand.', 'Pas de pack d’assets : créez-en un depuis Documents, Modèles et charte.'));
        const cat = await require('./core/appearance.cjs').catalog(pk);
        const v = m.values || {};
        const ref = (x, list) => (typeof x === 'string' && (x === '' || list.includes(x)) ? x : '');
        const color = x => (typeof x === 'string' && (/^#[0-9a-f]{6}$/i.test(x) || (x.startsWith('token:') && cat.colors.some(c => 'token:' + c.id === x))) ? x : '');
        const data = {
          $doc: t('Style of Corral for this organization, written by the Style screen: references to the themes, color tokens, fonts and logos of this pack.', 'Style de Corral pour cette organisation, écrit par l’écran Style : des références aux thèmes, jetons de couleur, polices et logos de ce pack.'),
          ...(typeof v.name === 'string' && v.name.trim() && v.name.trim() !== cat.brand ? { name: v.name.trim().slice(0, 60) } : {}),
          theme: { light: ref(v.themeLight, cat.themes.map(x => x.id)) || 'light', dark: ref(v.themeDark, cat.themes.map(x => x.id)) || 'dark' },
          ...(color(v.accentLight) || color(v.accentDark) ? { accent: { ...(color(v.accentLight) ? { light: color(v.accentLight) } : {}), ...(color(v.accentDark) ? { dark: color(v.accentDark) } : {}) } } : {}),
          ...(ref(v.font, cat.fonts.map(f => f.ref)) ? { font: v.font } : {}),
          ...(ref(v.logo, cat.logos.map(l => l.path)) ? { logo: v.logo } : {}),
          radius: Math.max(0, Math.min(16, Math.round(Number.isFinite(+v.radius) ? +v.radius : 6))),
          density: v.density === 'compact' ? 'compact' : 'comfortable',
        };
        const file = path.join(pk, 'corral', 'theme.json');
        await fs.mkdir(path.dirname(file), { recursive: true });
        await fs.writeFile(file, JSON.stringify(data, null, 2) + '\n');
        lookCache.at = 0;
        post({ type: 'toast', tone: 'ok', text: t('Style saved in the pack: ', 'Style enregistré dans le pack : ') + path.basename(pk) + '/corral/theme.json' + t(' (to commit)', ' (à commiter)') });
        await push(false);
        post({ type: 'look:catalog', data: { ...await require('./core/appearance.cjs').catalog(pk), saved: new Date().toISOString() } });
      }); break;
      case 'env:clean': await act(api.envClean); post({ type: 'env', rows: envRows(), exists: true }); break;
      case 'env:detect': await act(api.envDetect); post({ type: 'env', rows: envRows(), exists: true }); break;
      case 'env:init': await openPanel('env'); break;
      case 'vault:open': case 'vault:unlock': await act(async () => { await unlock(); }); await push(false); break;
      case 'vault:lock': await act(api.vaultLock); break;
      case 'vault:init': await act(api.vaultInit); break;
      case 'vault:set': await act(api.vaultSet, A(m.key, { ...(m.scope === 'shared' ? { shared: true } : { repo: m.scope }), env: m.env || 'all', ...(m.plain ? { plain: true } : {}) })); break;
      case 'vault:undefined': await act(api.vaultUndefined, A(m.key, { env: m.env, ...(m.scope === 'shared' ? { shared: true } : { repo: m.scope }), ...(m.on === false ? { off: true } : {}) })); break;
      case 'vault:unset': await act(api.vaultUnset, A(m.key, { ...(m.scope === 'shared' ? { shared: true } : { repo: m.scope }), ...(m.env ? { env: m.env } : {}) })); break;
      case 'vault:reveal': await act(async () => {
        const value = vaultfile.get(await unlock(), m.scope, m.key, m.env);
        post({ type: 'vault:value', scope: m.scope, key: m.key, env: m.env, value: value ?? null });
        setTimeout(() => post({ type: 'vault:value', scope: m.scope, key: m.key, env: m.env, value: undefined }), 20000);
      }); break;
      case 'vault:copy': await act(async () => {
        const value = vaultfile.get(await unlock(), m.scope, m.key, m.env);
        if (value === undefined) throw Error(t('No value in this environment.', 'Pas de valeur dans cet environnement.'));
        await vscode.env.clipboard.writeText(value);
        post({ type: 'toast', tone: 'ok', text: t('Copied (clear the clipboard when done).', 'Copié (videz le presse-papiers ensuite).') });
      }); break;
      case 'vault:secret': await act(async () => { await saveVault(vaultfile.setSecret(await unlock(), m.scope, m.key, m.secret)); await push(false); }); break;
      case 'vault:import': await act(async () => {
        await unlock();
        const file = await envFileOf();
        if (!file) return;
        const text = await fs.readFile(file, 'utf8'), rows = Object.entries(envfile.parse(text)).filter(([k]) => /^[A-Za-z_][A-Za-z0-9_]*$/.test(k));
        if (!rows.some(([, v]) => v)) throw Error(t('No key with a value in ', 'Aucune clé avec une valeur dans ') + path.basename(file));
        imports.clear(); imports.set(m.ask, { file, text });
        post({ type: 'vault:importPlan', ask: m.ask, file: path.basename(file), scope: m.scope || 'shared', envs: vaultfile.envsOfFile(file), keys: rows.map(([key, value]) => ({ key, empty: !value, secret: vaultfile.looksSecret(key, value) })) });
      }); break;
      case 'vault:importCancel': imports.delete(m.ask); break;
      case 'vault:importApply': await act(async () => {
        const plan = imports.get(m.ask);
        if (!plan) throw Error(t('This import is over: choose the file again.', 'Cet import est terminé : choisissez de nouveau le fichier.'));
        const only = Object.fromEntries(Object.entries(m.keys || {}).map(([k, x]) => [k, { envs: (x.envs || []).filter(e => environments.ids().includes(e)), secret: x.secret === undefined ? undefined : !!x.secret }]).filter(([, x]) => x.envs.length));
        const envs = environments.ids().filter(e => Object.values(only).some(x => x.envs.includes(e)));
        await importInto(String(m.scope), envs, plan.text, plan.file, { keep: !!m.keep, only }, (text, tone) => { say(text, tone); if (tone === 'ok') post({ type: 'toast', tone, text }); });
        imports.delete(m.ask);
      }); break;
      case 'vault:export': await act(api.vaultExport, A([], { repo: m.repo, env: m.env })); break;
      case 'vault:resolve': await act(async () => { const rows = vaultfile.resolve(await unlock(), m.repo, m.env || 'dev'); post({ type: 'vault:resolved', repo: m.repo, env: m.env, rows: rows.map(r => ({ key: r.key, origin: r.origin, secret: r.secret, shown: r.secret ? envfile.mask(r.value) : r.value })) }); }); break;
      case 'vault:doc': await act(api.vaultDoc, A(m.repo)); break;
      case 'vault:publish': await act(api.vaultPublish, A([], { repo: m.repo, env: m.env })); break;
      case 'vault:run': { const cmd = await vscode.window.showInputBox({ prompt: t('Command to run in ', 'Commande à lancer dans ') + m.repo + ' (' + m.env + ')', value: 'npm start' }); if (cmd) await act(api.vaultRun, A([], { repo: m.repo, env: m.env }, cli.tokenize(cmd))); break; }
      case 'vault:backup': await act(api.vaultBackup); break;
      case 'vault:exportFile': await act(api.vaultExportFile, A()); break;
      case 'vault:importFile': await act(api.vaultImportFile, A()); break;
      case 'vault:rekey': await act(api.vaultRekey); break;
      case 'vault:keySet': await act(api.vaultKeySet); await push(false); break;
      case 'vault:keyUnset': await act(api.vaultKeyUnset); await push(false); break;
      case 'conform:check': await act(api.conform, A([], { repo: m.repo })); post({ type: 'conformity', repo: m.repo, rows: conformityCache.get(m.repo) || [] }); break;
      case 'conform:all': await act(api.doctor); post({ type: 'conformity:all', results: Object.fromEntries(conformityCache) }); break;
      case 'conform:get': post({ type: 'conformity:all', results: Object.fromEntries(conformityCache) }); break;
      case 'conform:fix': await act(async (_a, ctx) => api.fix({ repo: m.repo, ids: m.ids || [] }, ctx)); post({ type: 'conformity', repo: m.repo, rows: conformityCache.get(m.repo) || [] }); break;
      case 'term:run': await execute(String(m.line || ''), panelOut); post({ type: 'term:done' }); break;
      case 'term:cancel': cancel(); break;
      case 'term:complete': post({ type: 'term:completions', line: m.line, items: cli.complete(String(m.line || ''), fleet.map(r => r.name)) }); break;
      case 'term:help': post({ type: 'term:commands', commands: cli.COMMANDS.map(c => ({ words: c.words, use: c.use, screen: c.screen, text: fr() ? c.fr : c.en })) }); break;
      case 'term:open': await openTerminal(); break;
      case 'script:list': post({ type: 'scripts', scripts: scripts() }); break;
      case 'script:save': await execute('script save ' + JSON.stringify(m.name) + ' -- ' + (m.steps || []).join(' ; '), panelOut); break;
      case 'script:run': await execute('script run ' + JSON.stringify(m.name), panelOut); post({ type: 'term:done' }); break;
      case 'script:remove': await execute('script rm ' + JSON.stringify(m.name), panelOut); break;
      case 'guide:state': await push(false); break;
      case 'guide:history': post({ type: 'history', rows: context.workspaceState.get('corral:activity', []).slice(0, 100).map(r => ({ at: r.at, repo: path.basename(r.root || ''), operation: r.operation })) }); break;
      case 'open:screen': await openPanel(m.screen); break;
      case 'open:folder': await vscode.commands.executeCommand('vscode.openFolder'); break;
      case 'open:detach': await vscode.commands.executeCommand('corral.detach'); break;
      case 'open:attach': await vscode.commands.executeCommand('corral.attach'); break;
      default: return false;
    }
    return true;
  }

  let forcedStarter = '';
  /**
   * Sets up a workspace from nothing, as the CLI expects it:
   *   <destination>/                the workspace (the clones go here)
   *   <destination>/<starter>/      the starter repository, cloned from its URL (repos.txt, corral.env…)
   *   <destination>/<org>.code-workspace
   * then optionally clones the fleet, and opens the generated workspace.
   */
  async function initWorkspace() {
    const url = (await vscode.window.showInputBox({
      title: t('New Corral workspace (1/3)', 'Nouvel espace de travail Corral (1/3)'),
      prompt: t('URL of the starter repository (the one with repos.txt)', 'URL du dépôt de départ (celui qui contient repos.txt)'),
      placeHolder: 'https://github.com/<org>/corral.git',
      ignoreFocusOut: true,
      validateInput: v => (/^(https:\/\/[^\s]+|[\w.-]+@[\w.-]+:[^\s]+|ssh:\/\/[^\s]+)$/.test(v.trim()) ? null : t('An https or ssh git URL', 'Une URL git https ou ssh')),
    }))?.trim();
    if (!url) return;
    const name = (url.replace(/\.git$/, '').split(/[/:]/).pop() || 'starter').replace(/[^\w.-]/g, '');
    const picked = await vscode.window.showOpenDialog({ canSelectFolders: true, canSelectFiles: false, canSelectMany: false, title: t('Folder of the workspace (2/3): the starter and the clones go inside', 'Dossier de l’espace de travail (2/3) : le dossier de départ et les clones vont dedans'), openLabel: t('Use this folder', 'Utiliser ce dossier') });
    if (!picked?.[0]) return;
    const ws = picked[0].fsPath;
    const dir = path.join(ws, name);
    if (await starter.exists(dir)) throw Error(t('A folder named ', 'Un dossier nommé ') + name + t(' already exists here.', ' existe déjà ici.'));
    panelOut(t('Cloning the starter ', 'Clonage du dossier de départ ') + url + ' …', 'dim');
    await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: 'Corral', cancellable: true }, async (progress, token) => {
      progress.report({ message: t('Cloning ', 'Clonage de ') + name + '…' });
      await runProcess(gitPath(), ['clone', '--progress', '--', url, name], { cwd: ws, timeout: 15 * 60000, token });
    });
    if (!await starter.exists(path.join(dir, starter.FILES.repos))) {
      if (await confirm(t('This repository has no repos.txt. Create it?', 'Ce dépôt n’a pas de repos.txt. Le créer ?'), dir, t('Create', 'Créer'))) await fs.writeFile(path.join(dir, starter.FILES.repos), '# One repository per line, "# name" to disable it\n');
      else return;
    }
    forcedStarter = dir;
    await locate();
    await scanFleet();
    await openNewWorkspace(t('New Corral workspace (3/3)', 'Nouvel espace de travail Corral (3/3)'), 'Initialized a workspace from ' + name);
  }

  /** The end of both setups: clone what repos.txt lists, write the workspace file, open it. */
  async function openNewWorkspace(last, note) {
    const missing = fleet.filter(r => r.enabled && !r.cloned).length;
    const next = await vscode.window.showQuickPick([
      ...(missing ? [{ id: 'clone', label: '$(repo-clone) ' + t('Clone the ', 'Cloner les ') + missing + t(' repositories, then open the workspace', ' dépôts, puis ouvrir l’espace de travail'), detail: t('They go next to the starter, in ', 'Ils vont à côté du dossier de départ, dans ') + where.workspace }] : []),
      { id: 'open', label: '$(window) ' + t('Open the workspace now', 'Ouvrir l’espace de travail maintenant'), detail: t('Clone later from Repositories.', 'Cloner plus tard depuis Dépôts.') },
    ], { title: last, ignoreFocusOut: true });
    if (!next) { await push(); return; }
    if (next.id === 'clone' && missing) {
      await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: 'Corral', cancellable: true }, async (progress, token) => {
        let n = 0;
        for (const r of fleet.filter(x => x.enabled && !x.cloned)) {
          if (token.isCancellationRequested) break;
          progress.report({ message: r.name + ' (' + (++n) + '/' + missing + ')', increment: 100 / missing });
          try { await api.clone({ _: [r.name], flags: {} }, { out: panelOut, token }); } catch (e) { panelOut(r.name + ' : ' + e.message, 'bad'); }
        }
      });
    }
    await api.workspaceFile({}, { out: panelOut });
    await record?.(note);
    // the workspace already open here is this one: nothing to open again
    if (vscode.workspace.workspaceFile && keyOf(vscode.workspace.workspaceFile.fsPath) === keyOf(where.workspaceFile)) return push();
    await vscode.commands.executeCommand('vscode.openFolder', vscode.Uri.file(where.workspaceFile), { forceNewWindow: !!(vscode.workspace.workspaceFolders || []).length });
  }

  /**
   * A workspace from nothing: no starter folder here, none on a forge. Everything is asked first and written after one
   * confirmation; the folder works alone (local), then goes to the forge as a private repository when asked. Each step
   * can be left and taken up again from the home screen: Corral reads the state of the folder, not of this function.
   */
  async function newWorkspace(_a, { out }) {
    const step = n => t('New workspace from scratch', 'Nouvel espace de travail, de zéro') + ' (' + n + '/5)';
    // 1. the folder of the workspace
    const open = (vscode.workspace.workspaceFolders || []).filter(f => f.uri.scheme === 'file');
    let folder = '';
    if (open.length) {
      const pick = await vscode.window.showQuickPick([...open.map(f => ({ label: '$(folder) ' + path.basename(f.uri.fsPath), description: f.uri.fsPath, dir: f.uri.fsPath })), { label: '$(folder-opened) ' + t('Another folder…', 'Un autre dossier…'), dir: '' }], { title: step(1), placeHolder: t('The folder of the workspace: the starter folder and the clones go inside.', 'Le dossier de l’espace de travail : le dossier de départ et les clones vont dedans.'), ignoreFocusOut: true });
      if (!pick) return out(t('Cancelled.', 'Annulé.'), 'dim');
      folder = pick.dir;
    }
    if (!folder) folder = (await vscode.window.showOpenDialog({ canSelectFolders: true, canSelectFiles: false, canSelectMany: false, title: step(1) + ' : ' + t('folder of the workspace (the starter folder and the clones go inside)', 'dossier de l’espace de travail (le dossier de départ et les clones vont dedans)'), openLabel: t('Use this folder', 'Utiliser ce dossier') }))?.[0]?.fsPath || '';
    if (!folder) return out(t('Cancelled.', 'Annulé.'), 'dim');
    const origin = d => runProcess(gitPath(), ['remote', 'get-url', 'origin'], { cwd: d, timeout: 15000 }).then(x => x.trim());
    let seen = await newstarter.inspect(folder, origin);
    const useFull = () => cfg().update('mode', 'full', vscode.ConfigurationTarget.Global);
    if (seen.starter) {
      out(t('A starter folder is already here: ', 'Un dossier de départ est déjà là : ') + seen.starter, 'ok');
      await useFull(); forcedStarter = seen.starter; await locate(); await scanFleet();
      return openNewWorkspace(t('This workspace', 'Cet espace de travail'), 'Opened an existing starter folder');
    }
    let ws = folder, dir = '';
    if (seen.isRepo) {
      const pick = await vscode.window.showQuickPick([
        { id: 'beside', label: '$(folder) ' + t('Create the starter folder beside it', 'Créer le dossier de départ à côté'), detail: t('This repository becomes one of the fleet. Workspace: ', 'Ce dépôt devient l’un de ceux de la flotte. Espace de travail : ') + path.dirname(folder) },
        { id: 'here', label: '$(repo) ' + t('This repository is the starter folder', 'Ce dépôt est le dossier de départ'), detail: t('repos.txt is added to it; the clones go beside it.', 'repos.txt y est ajouté ; les clones vont à côté.') },
      ], { title: step(1), placeHolder: path.basename(folder) + t(' is a git repository.', ' est un dépôt git.'), ignoreFocusOut: true });
      if (!pick) return out(t('Cancelled.', 'Annulé.'), 'dim');
      ws = path.dirname(folder);
      if (pick.id === 'here') dir = folder;
      seen = await newstarter.inspect(ws, origin);
      if (seen.starter) throw Error(t('A starter folder is already beside it: ', 'Un dossier de départ est déjà à côté : ') + seen.starter);
    }
    const own = dir ? forge.parseRemote(await origin(dir).catch(() => '')) : null; // a starter with a remote says its forge
    const guess = own || seen.guess;

    // 2. the forge
    const kinds = await vscode.window.showQuickPick([
      ...(guess ? [{ id: 'guess', label: '$(check) ' + guess.host + ' · ' + guess.org, description: own ? t('the remote of this repository', 'le remote de ce dépôt') : t('found in ', 'trouvé dans ') + guess.count + t(' clone(s) here', ' clone(s) ici') }] : []),
      ...newstarter.FORGES.map(f => ({ id: f.id, label: f.label, description: f.host || t('your own server', 'votre propre serveur') })),
      { id: 'none', label: t('No forge for now', 'Pas de forge pour l’instant'), description: t('everything stays on this computer; can be set later', 'tout reste sur cet ordinateur ; réglable plus tard') },
    ], { title: step(2), placeHolder: t('Where do the repositories live?', 'Où vivent les dépôts ?'), ignoreFocusOut: true });
    if (!kinds) return out(t('Cancelled.', 'Annulé.'), 'dim');
    const chosen = newstarter.FORGES.find(f => f.id === kinds.id);
    let host = kinds.id === 'guess' ? guess.host : chosen?.host || '', kind = chosen?.forge || '', org = kinds.id === 'guess' ? guess.org : '';
    if (kinds.id === 'guess' && !newstarter.KNOWN_HOSTS.has(host)) {
      kind = (cfg().get('forgeTypes') || {})[host] || (await vscode.window.showQuickPick([['github', 'GitHub Enterprise'], ['gitlab', 'GitLab'], ['gitea', 'Gitea'], ['forgejo', 'Forgejo']].map(([id, label]) => ({ id, label })), { title: step(2), placeHolder: t('Which software runs on ', 'Quel logiciel tourne sur ') + host + ' ?', ignoreFocusOut: true }))?.id || '';
      if (!kind) return out(t('Cancelled.', 'Annulé.'), 'dim');
    }
    if (chosen && !host) {
      host = newstarter.cleanHost(await vscode.window.showInputBox({ title: step(2), prompt: t('Address of your ', 'Adresse de votre ') + chosen.label, placeHolder: 'git.example.org', ignoreFocusOut: true, validateInput: v => (newstarter.cleanHost(v) ? null : t('A host name, such as git.example.org', 'Un nom d’hôte, par exemple git.example.org')) }));
      if (!host) return out(t('Cancelled.', 'Annulé.'), 'dim');
    }

    // 3. the organization
    if (host && !org) {
      org = (await vscode.window.showInputBox({ title: step(3), prompt: t('Organization, group or account that owns the repositories on ', 'Organisation, groupe ou compte qui possède les dépôts sur ') + host, placeHolder: 'acme', ignoreFocusOut: true, validateInput: v => (newstarter.ORG.test(v.trim()) ? null : t('The name as in the address: ', 'Le nom tel qu’il est dans l’adresse : ') + host + '/<…>') }))?.trim() || '';
      if (!org) return out(t('Cancelled.', 'Annulé.'), 'dim');
    }

    // 4. the starter folder and the clones already here
    if (!dir) {
      const taken = new Set((await fs.readdir(ws).catch(() => [])).map(n => n.toLowerCase()));
      const name = (await vscode.window.showInputBox({ title: step(4), prompt: t('Name of the starter folder (and of its repository on the forge)', 'Nom du dossier de départ (et de son dépôt sur la forge)'), value: taken.has('starter') ? 'corral-starter' : 'starter', ignoreFocusOut: true, validateInput: v => (!starter.REPO_NAME.test(v.trim()) ? t('Letters, digits, dot, dash, underscore.', 'Lettres, chiffres, point, tiret, tiret bas.') : taken.has(v.trim().toLowerCase()) ? t('This name is already taken in ', 'Ce nom est déjà pris dans ') + ws : null) }))?.trim();
      if (!name) return out(t('Cancelled.', 'Annulé.'), 'dim');
      dir = path.join(ws, name);
    }
    const here = seen.clones.filter(c => path.join(ws, c.name) !== dir);
    let repos = [];
    if (here.length) {
      const picks = await vscode.window.showQuickPick(here.map(c => ({ label: c.name, description: c.remote ? c.remote.host + '/' + c.remote.org : t('no remote', 'sans remote'), picked: !org || (c.remote?.host === host && c.remote?.org.toLowerCase() === org.toLowerCase()) })), { canPickMany: true, title: step(4), placeHolder: t('Clones already here: the ticked ones join the fleet.', 'Clones déjà présents : les dépôts cochés rejoignent la flotte.'), ignoreFocusOut: true });
      if (!picks) return out(t('Cancelled.', 'Annulé.'), 'dim');
      repos = picks.map(p => p.label);
    }
    const isNew = !await starter.exists(path.join(dir, '.git'));
    if (!await confirm(t('Create the starter folder ', 'Créer le dossier de départ ') + path.basename(dir) + ' ?', [dir, t('Forge: ', 'Forge : ') + (host ? host + '/' + org : t('none for now', 'aucune pour l’instant')), t('Repositories: ', 'Dépôts : ') + (repos.join(', ') || t('none yet', 'aucun pour l’instant')), '', t('Written: repos.txt, corral.env, README.md, .gitignore', 'Écrits : repos.txt, corral.env, README.md, .gitignore') + (isNew ? t(', and a git repository. ', ', et un dépôt git. ') : '. ') + t('An existing file is kept. Nothing is sent.', 'Un fichier existant est gardé. Rien n’est envoyé.')].join('\n'), t('Create', 'Créer'))) return out(t('Nothing created.', 'Rien n’a été créé.'), 'dim');
    // a starter that has a remote says its forge and organization by itself: not written a second time
    await newstarter.create(dir, { host: own ? '' : host, forge: kind, org: own ? '' : org, repos, fr: fr() });
    if (isNew) await runProcess(gitPath(), ['init', '-q'], { cwd: dir, timeout: 30000 }).then(() => runProcess(gitPath(), ['symbolic-ref', 'HEAD', 'refs/heads/main'], { cwd: dir, timeout: 15000 }));
    await useFull();
    forcedStarter = dir;
    await locate(); await scanFleet();
    out(t('Starter folder created: ', 'Dossier de départ créé : ') + dir, 'ok');
    await record?.('Created the starter folder ' + path.basename(dir));

    // 5. the forge: the starter folder there, then its repositories. Neither blocks the end of the setup.
    if (host) {
      const next = own ? { id: 'connect' } : await vscode.window.showQuickPick([
        { id: 'publish', label: '$(cloud-upload) ' + t('Put the starter folder on ', 'Mettre le dossier de départ sur ') + host, detail: t('A private repository ', 'Un dépôt privé ') + org + '/' + path.basename(dir) + t(', so that the team and your other computers find it.', ', pour que l’équipe et vos autres ordinateurs le retrouvent.') },
        { id: 'connect', label: '$(list-unordered) ' + t('Only choose the repositories of ', 'Seulement choisir les dépôts de ') + org, detail: t('The starter folder stays on this computer.', 'Le dossier de départ reste sur cet ordinateur.') },
        { id: 'later', label: t('Later', 'Plus tard'), detail: t('From the home screen, step by step.', 'Depuis l’accueil, étape par étape.') },
      ], { title: step(5), ignoreFocusOut: true });
      if (next && next.id !== 'later') {
        try {
          if (next.id === 'publish') await starterPublish({}, { out }); else await connectedForge(out);
          await api.reposPick({}, { out });
        } catch (e) {
          out(e.message, 'bad');
          void vscode.window.showWarningMessage(t('The starter folder is ready on this computer; the forge step did not finish: ', 'Le dossier de départ est prêt sur cet ordinateur ; l’étape de la forge n’a pas abouti : ') + e.message + t(' Take it up again from the home screen.', ' Reprenez-la depuis l’accueil.'));
        }
        await locate(); await scanFleet();
      }
    }
    await openNewWorkspace(step(5), 'Set up a workspace from scratch');
  }

  /** The forge with a token that works: asks to sign in when there is none, and says so when it is left. */
  async function connectedForge(out) {
    const fw = await forge.describe();
    if (!fw.org) throw NO_ORG();
    let st = await forge.status();
    if (st.state !== 'connected') {
      await api.forgeLogin({}, { out });
      st = await forge.status();
      forgeCache = { at: Date.now(), value: st };
    }
    if (st.state !== 'connected') throw Error(t('Not connected to ', 'Non connecté à ') + fw.host + (st.error ? ' (' + st.error + ')' : '') + '.');
    return fw;
  }

  /**
   * The starter folder on the forge: a private repository created empty, a first commit, a push. Refused when a
   * repository of that name already has content (it is someone's starter: set up from its URL), and when corral.env or
   * the vault would be sent.
   */
  async function starterPublish(_a, { out }) {
    const w = needStarter();
    if (w.simple) throw Error(t('The simple mode has no starter folder.', 'Le mode simple n’a pas de dossier de départ.'));
    const dir = w.starter, name = path.basename(dir);
    starter.assertName(name);
    const git = (...args) => runProcess(gitPath(), args, { cwd: dir, env: commandEnvironment(), timeout: 5 * 60000 });
    const quiet = (...args) => git(...args).then(x => x.trim(), () => '');
    if (!await starter.exists(path.join(dir, '.git'))) { await git('init', '-q'); await git('symbolic-ref', 'HEAD', 'refs/heads/main'); }
    const origin = await quiet('remote', 'get-url', 'origin');
    if (origin && await quiet('rev-parse', '--abbrev-ref', '@{upstream}')) return out(t('The starter folder is already on its forge: ', 'Le dossier de départ est déjà sur sa forge : ') + origin, 'ok');
    const at = path.join(dir, '.gitignore'), before = await starter.readText(at), next = newstarter.ignore(before);
    if (next !== (before || '')) await starter.writeAtomic(at, next);
    const kept = (await git('ls-files', '--', 'corral.env', 'corral.vault', '.corral')).trim();
    if (kept) throw Error(t('git already follows files that must stay on this computer: ', 'git suit déjà des fichiers qui doivent rester sur cet ordinateur : ') + kept.split(/\r?\n/).join(', ') + t('. Take them out first: git rm --cached <file>', '. Retirez-les d’abord : git rm --cached <fichier>'));

    let url = origin;
    if (!origin) {
      const fw = await connectedForge(out);
      url = forge.cloneUrl(fw, name);
      const there = await forge.lookupRepo(fw, name);
      const pending = (await git('ls-files', '--others', '--modified', '--exclude-standard')).trim().split(/\r?\n/).filter(Boolean);
      if (there) {
        const refs = await git('ls-remote', '--', url).then(x => x.trim(), e => { throw Error(url + ' : ' + e.message); });
        if (refs) throw Error(fw.org + '/' + name + t(' already exists on the forge and has content. If it is your starter repository, set the workspace up from its URL; otherwise rename this folder.', ' existe déjà sur la forge et a du contenu. Si c’est votre dépôt de départ, mettez l’espace de travail en place depuis son URL ; sinon renommez ce dossier.'));
      }
      if (!await confirm(t('Put the starter folder on ', 'Mettre le dossier de départ sur ') + fw.label + ' ?', url + ' · ' + (there ? t('existing empty repository', 'dépôt vide existant') : t('new private repository', 'nouveau dépôt privé')) + '\n\n' + t('Files sent: ', 'Fichiers envoyés : ') + (pending.slice(0, 20).join(', ') + (pending.length > 20 ? '…' : '') || t('the commits already made', 'les commits déjà faits')) + '\n' + t('Kept on this computer: ', 'Gardés sur cet ordinateur : ') + 'corral.env, corral.vault, .corral/', t('Create and send', 'Créer et envoyer'))) return out(t('Nothing sent.', 'Rien n’a été envoyé.'), 'dim');
      if (!there) { await forge.createRepo(fw, name, { isPrivate: true, initialize: false, description: t('Starter folder of the fleet (Corral)', 'Dossier de départ de la flotte (Corral)') }); out(t('Private repository created: ', 'Dépôt privé créé : ') + fw.org + '/' + name, 'ok'); }
      await git('remote', 'add', 'origin', url);
      originCache.at = 0;
    }
    if (!await quiet('rev-parse', '--verify', 'HEAD')) {
      for (const [key, ask] of [['user.name', t('Your name, for the commits of this folder', 'Votre nom, pour les commits de ce dossier')], ['user.email', t('Your email, for the commits of this folder', 'Votre e-mail, pour les commits de ce dossier')]]) {
        if (await quiet('config', key)) continue;
        const v = (await vscode.window.showInputBox({ prompt: ask, ignoreFocusOut: true, validateInput: x => (x.trim() ? null : t('Required.', 'Obligatoire.')) }))?.trim();
        if (!v) throw Error(t('git needs a name and an email to commit.', 'git a besoin d’un nom et d’un e-mail pour commiter.'));
        await git('config', key, v);
      }
      await git('add', '-A');
      await git('commit', '-q', '-m', 'chore: starter folder of the fleet');
    }
    try { await git('push', '-u', 'origin', 'HEAD'); } catch (e) {
      throw Error(t('The repository is there, but git could not send the folder: ', 'Le dépôt est là, mais git n’a pas pu envoyer le dossier : ') + e.message + t('\nSign git in to the forge (credential manager, or CORRAL_GIT_PROTOCOL=ssh), then: corral starter publish', '\nConnectez git à la forge (gestionnaire d’identifiants, ou CORRAL_GIT_PROTOCOL=ssh), puis : corral starter publish'));
    }
    out(t('Starter folder on the forge: ', 'Dossier de départ sur la forge : ') + url, 'ok');
    await record?.('Starter folder published: ' + url);
    await locate();
    // the remote now says the organization and the host: they leave corral.env (one place per setting)
    const same = new Set(envfile.cleanup(envText, { derived }).filter(x => x.kind === 'same' && ['CORRAL_ORG', 'CORRAL_HOST', 'CORRAL_FORGE'].includes(x.key)).map(x => x.key));
    if (same.size) await writeEnv(text => [...same].reduce((cur, k) => envfile.unset(cur, k), text));
    await push();
  }

  // ---- the « Corral » terminal of VS Code ---------------------------------------------------------------------------

  const TONES = { ok: '\x1b[32m', bad: '\x1b[31m', warn: '\x1b[33m', info: '\x1b[36m', dim: '\x1b[90m', head: '\x1b[1;34m' };
  function pseudoterminal() {
    const write = new vscode.EventEmitter();
    const close = new vscode.EventEmitter();
    let line = '', cursor = 0, history = context.globalState.get('corral:termHistory', []), at = history.length, busy = false;
    const prompt = () => write.fire('\x1b[38;2;142;152;255mcorral\x1b[0m \x1b[90m›\x1b[0m ');
    const redraw = () => { write.fire('\r\x1b[2K'); prompt(); write.fire(line); if (cursor < line.length) write.fire('\x1b[' + (line.length - cursor) + 'D'); };
    const out = (text, tone) => write.fire((tone ? TONES[tone] || '' : '') + String(text).replace(/\n/g, '\r\n') + (tone ? '\x1b[0m' : '') + '\r\n');
    return {
      onDidWrite: write.event,
      onDidClose: close.event,
      open() {
        out('Corral · ' + t('type a command, `help` for the list, Tab to complete, Ctrl+C to cancel.', 'tapez une commande, `help` pour la liste, Tab pour compléter, Ctrl+C pour annuler.'), 'dim');
        prompt();
      },
      close() { cancel(); },
      async handleInput(data) {
        if (data === '\x03') { if (busy) cancel(); else { line = ''; cursor = 0; write.fire('^C\r\n'); prompt(); } return; }
        if (busy) return;
        if (data === '\r') {
          write.fire('\r\n');
          const text = line.trim();
          line = ''; cursor = 0;
          if (text) {
            history = [...history.filter(h => h !== text), text].slice(-200);
            at = history.length;
            await context.globalState.update('corral:termHistory', history);
            if (text === 'exit') { close.fire(); return; }
            if (text === 'clear') { write.fire('\x1b[2J\x1b[H'); prompt(); return; }
            busy = true;
            await execute(text, out);
            busy = false;
          }
          prompt();
          return;
        }
        if (data === '\x7f') { if (cursor > 0) { line = line.slice(0, cursor - 1) + line.slice(cursor); cursor--; redraw(); } return; }
        if (data === '\t') {
          const items = cli.complete(line.slice(0, cursor), fleet.map(r => r.name));
          if (items.length === 1) { const words = line.slice(0, cursor).split(/\s+/); words[words.length - 1] = items[0]; line = words.join(' ') + ' ' + line.slice(cursor); cursor = words.join(' ').length + 1; redraw(); }
          else if (items.length) { write.fire('\r\n'); out(items.join('  '), 'dim'); redraw(); }
          return;
        }
        if (data === '\x1b[A') { if (at > 0) { line = history[--at]; cursor = line.length; redraw(); } return; }
        if (data === '\x1b[B') { at = Math.min(history.length, at + 1); line = history[at] || ''; cursor = line.length; redraw(); return; }
        if (data === '\x1b[D') { if (cursor > 0) { cursor--; write.fire(data); } return; }
        if (data === '\x1b[C') { if (cursor < line.length) { cursor++; write.fire(data); } return; }
        if (/^[\x20-\x7e\u00a0-\uffff]+$/.test(data)) { line = line.slice(0, cursor) + data + line.slice(cursor); cursor += data.length; redraw(); }
      },
    };
  }

  async function openTerminal() {
    const terminal = vscode.window.createTerminal({ name: 'Corral', pty: pseudoterminal(), iconPath: vscode.Uri.joinPath(context.extensionUri, 'media', 'corral.svg') });
    terminal.show();
    return terminal;
  }

  // keep the fleet in step with the files
  const watch = vscode.workspace.createFileSystemWatcher('**/{repos.txt,corral.env,corral.vault}');
  let timer;
  const later = () => { clearTimeout(timer); timer = setTimeout(() => push().catch(() => undefined), 400); };
  watch.onDidChange(later); watch.onDidCreate(later); watch.onDidDelete(later);
  const folders = vscode.workspace.onDidChangeWorkspaceFolders(e => {
    later();
    // Folders opened in another window go into the workspace file too (the open Corral workspace is written by VS Code).
    const added = (e.added || []).filter(f => f.uri.scheme === 'file').map(f => f.uri.fsPath);
    if (added.length) setTimeout(() => adoptFolders(added).then(() => syncWorkspace({ added })).catch(() => undefined), 600);
  });
  const starterWatch = vscode.workspace.createFileSystemWatcher('**/{corral.*.json,product.organization.json,profile.json}');
  let starterTimer;
  const starterLater = uri => { if (!where || !uri?.fsPath?.startsWith(where.starter)) return; clearTimeout(starterTimer); starterTimer = setTimeout(() => postStarterFiles().catch(() => undefined), 300); };
  starterWatch.onDidChange(starterLater); starterWatch.onDidCreate(starterLater); starterWatch.onDidDelete(starterLater);

  return {
    updateFolders,
    confirmForce,
    handle, offlinePack, push, snapshot, execute, runFlowCommand, cancel, openTerminal, pseudoterminal, api, initWorkspace, newWorkspace: () => newWorkspace({}, { out: panelOut }),
    onDidChange: changed.event,
    attach: v => views.add(v), detach: v => views.delete(v),
    /** The plugins that are enabled, as the Plugins screen shows them (side bar). */
    enabledPlugins: async () => (await pluginList()).filter(p => p.state === 'enabled').map(pluginView),
    /** Runs a command of a plugin from the side bar; one that asks for values opens the Plugins screen instead. */
    async runPlugin(id, command) {
      const p = await findPlugin(id);
      const c = (p.manifest.contributes?.commands || []).find(x => x.id === command);
      if ((c?.args || []).some(a => a.required)) { await openPanel?.('plugins'); return; }
      const out = (text, tone) => post({ type: 'term:out', text, tone });
      try { await api.pluginRun({ _: [id, command], flags: {}, rest: [] }, { api, out, language: fr() ? 'fr' : 'en' }); }
      catch (e) { if (e.code !== 'CANCELLED') vscode.window.showErrorMessage(p.manifest.name + ' · ' + e.message); }
      finally { post({ type: 'plugin:done', id, command }); }
    },
    where: () => where,
    /** The repositories of repos.txt with their folder, for the synchronization (core/syncer.cjs). */
    repos: () => (where ? [...fleet.map(r => ({ name: r.name, enabled: r.enabled, dir: r.dir, cloned: r.cloned })), ...strays.map(name => ({ name, enabled: false, dir: path.join(where.workspace, name), cloned: true }))] : []),
    postPlugins,
    /** Whether only its members read a repository: true, false, or null when the forge does not say. */
    async isPrivate(dir) { const at = await addressOf(dir); if (!at) return null; const info = await forge.adapter(at.host, at.org).then(fw => forge.repoInfo(fw, at)).catch(() => null); return info ? info.visibility !== 'public' : null; },
    /** What a phone takes over with the workspace: who commits, and the settings that are not of this computer. */
    async about() {
      const id = async k => (await runProcess(gitPath(), ['config', '--get', k], { cwd: where.starter, timeout: 15000 }).catch(() => '')).trim();
      return { name: await id('user.name'), email: await id('user.email'), settings: Object.fromEntries(['language', 'theme', 'style', 'mode', 'forgeTypes', 'docsLanguage', 'runnerLabels', 'hostedRunnerLabel', 'fetchMinutes', 'vault.lockMinutes', 'pluginsRepository'].map(k => [k, cfg().get(k)]).filter(([, v]) => v !== undefined && v !== '')) };
    },
    /** The forges of the fleet: which one a host is, its token, publishing to its CI (core/fleetforge.cjs). */
    fleet: forge,
    dispose() { terminals.dispose(); watch.dispose(); starterWatch.dispose(); folders.dispose(); changed.dispose(); if (session) clearTimeout(session.timer); session = null; },
  };
}

module.exports = { createHost, runProcess, pool };
