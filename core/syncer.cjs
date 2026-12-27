'use strict';
/**
 * The synchronization of a workspace between a computer and a phone that has its own Corral: which repositories, by
 * which way, when, and what waits for a choice. core/sync.cjs does the git part.
 *
 *  - Direct: the phone speaks to the computer (`link`, over https, with its token): it takes the state of each
 *    repository in, then gives its own. Also `corral.env`, key by key, and `corral.vault`, whole and still encrypted.
 *  - Through the forge, when turned on: each device leaves its state in refs of the repository (private repositories
 *    only), and takes the one of the others when it can. Never corral.env nor corral.vault.
 *  - By hand, or by itself every N minutes while Corral is open.
 */
const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const { createSync, ID } = require('./sync.cjs');
const envfile = require('./envfile.cjs');
const { sensitive } = require('./adopt.cjs');

const KEY = 'corral:sync', BASE = 'corral:sync:base';
/** Of this device alone: where its folders and its programs are. */
const LOCAL = ['CORRAL_WORKSPACE', 'CORRAL_OUT', 'CORRAL_ASSETS', 'CORRAL_CHROME', 'CORRAL_VAULT_KEY'];
const STARTER = '@starter';
const sha = x => crypto.createHash('sha256').update(x).digest('hex');
const readText = f => fs.readFile(f, 'utf8').catch(e => { if (e.code === 'ENOENT') return ''; throw e; });

/** corral.env of two devices and what they last had in common: what each one must write, and the keys that disagree. */
function mergeEnv(base, mine, theirs, prefer = {}) {
  const toMe = {}, toThem = {}, conflicts = [], next = {};
  for (const k of new Set([...Object.keys(base), ...Object.keys(mine), ...Object.keys(theirs)])) {
    if (LOCAL.includes(k)) continue;
    const b = base[k], m = mine[k], t = theirs[k];
    let v;
    if (m === t) v = m;
    else if (m === b) v = t;
    else if (t === b) v = m;
    else if (prefer[k]) v = prefer[k] === 'mine' ? m : t;
    else { conflicts.push(k); if (b !== undefined) next[k] = b; continue; }
    if (v !== undefined) next[k] = v;
    if (v !== m) toMe[k] = v ?? null;
    if (v !== t) toThem[k] = v ?? null;
  }
  return { toMe, toThem, conflicts, next };
}

/**
 * deps: { state, secrets, where() → layout or null, repos() → [{ name, enabled, dir, cloned }], git(), id(), name(), tell(message),
 *   refresh(), isPrivate(name) → true, false or null, link (core/link.cjs) or null, lockVault(), t(en, fr) }
 */
function createSyncer(deps) {
  const { t } = deps, sync = createSync({ gitPath: deps.git });
  const kept = () => ({ auto: 0, forge: false, last: 0, repos: {}, files: {}, ...deps.state.get(KEY, {}) });
  const keep = patch => deps.state.update(KEY, { ...kept(), ...patch });
  let running = null, step = '', reachable = null, remote = null, timer = null;

  const dirOf = name => { const w = deps.where(); if (!w) throw Error(t('No workspace here yet.', 'Pas encore d’espace de travail ici.')); if (name === STARTER) return w.starter; const r = deps.repos().find(x => x.name === name); if (!/^[A-Za-z0-9._-]+$/.test(name) || /^\.+$/.test(name)) throw Error(name); return r?.dir || path.join(w.workspace, name); };
  const isRepo = dir => fs.access(path.join(dir, '.git')).then(() => true, () => false);
  /** The repositories of this device: the starter folder first, it says which ones there are. */
  async function local() { const w = deps.where(); if (!w) return []; const list = [{ name: STARTER, label: path.basename(w.starter), dir: w.starter }, ...deps.repos().filter(r => r.cloned).map(r => ({ name: r.name, label: r.name, dir: r.dir }))]; return (await Promise.all(list.map(async r => ((await isRepo(r.dir)) ? r : null)))).filter(Boolean); }
  const say = (name, text) => { step = text ? (name ? name + ' · ' : '') + text : ''; post(); };
  const post = () => deps.tell(state());
  const explain = e => (e.message === 'CHANGED' ? t('changed during the synchronization: it will be done next time', 'modifié pendant la synchronisation : ce sera fait la prochaine fois') : /^IN_THE_WAY /.test(e.message) ? t('ignored files are in the way: ', 'des fichiers ignorés gênent : ') + e.message.slice(11) : e.message);

  function note(name, patch) { const s = kept(); return keep({ repos: { ...s.repos, [name]: { ...s.repos[name], ...patch } } }); }
  /** One state of another device taken in, and what it leaves to choose. */
  async function takeIn(r, peer, peerName, options) {
    const report = await sync.integrate(r.dir, peer, options);
    await note(r.name, { label: r.label, at: Date.now(), error: '', work: report.work, conflicts: report.conflicts.map(c => ({ ...c, peer, peerName, forge: !!options })) });
    return report;
  }

  async function direct(names) {
    const link = deps.link, me = { id: deps.id(), name: deps.name() };
    remote = await link.list(); reachable = true;
    const here = await local(); let changed = false;
    for (const r of here.filter(x => (!names || names.includes(x.name)) && remote.repos.some(y => y.name === x.name))) {
      say(r.label, t('from the computer', 'depuis l’ordinateur'));
      try {
        const pack = await link.pack(r.name, await sync.have(r.dir));
        try { await sync.unpack(r.dir, remote.id, pack); } finally { await pack.done(); }
        const report = await takeIn(r, remote.id, remote.name); changed ||= report.changed;
        say(r.label, t('to the computer', 'vers l’ordinateur'));
        const mine = await sync.pack(r.dir, pack.have);
        try { const back = await link.take(r.name, me, mine); if (back.conflicts?.length && !report.conflicts.length) await note(r.name, { error: t('changed on the computer meanwhile: synchronize again', 'modifié entre-temps sur l’ordinateur : synchronisez de nouveau') }); } finally { if (mine.file) await fs.rm(path.dirname(mine.file), { recursive: true, force: true }); }
      } catch (e) { if (e.offline) throw e; await note(r.name, { label: r.label, error: explain(e) }); }
    }
    if (!names) changed = await files() || changed;
    if (changed) await deps.refresh();
  }

  /** corral.env and corral.vault, with the computer. `prefer`: { env: { KEY: mine|theirs }, vault: mine|theirs } */
  async function files(prefer = {}) {
    const w = deps.where(), link = deps.link; let changed = false;
    say('corral.env', t('settings', 'réglages'));
    const base = JSON.parse(await deps.secrets.get(BASE) || '{}'), theirs = await link.files(), text = await readText(w.env);
    const m = mergeEnv(base.env || {}, envfile.parse(text), theirs.env, prefer.env);
    if (Object.keys(m.toMe).length) { await writeEnv(m.toMe); changed = true; }
    if (Object.keys(m.toThem).length) await link.putFiles({ env: m.toThem });
    const mine = await fs.readFile(w.vault).catch(() => null), hash = mine ? sha(mine) : ''; let vault = base.vault || '', wait = false;
    if (hash === theirs.vault) vault = hash;
    else if ((hash === vault || !hash || prefer.vault === 'theirs') && theirs.vault) { const data = await link.vault(); if (sha(data) !== theirs.vault) throw Error('corral.vault: ' + t('changed meanwhile', 'modifié entre-temps')); await writeVault(data, hash); vault = theirs.vault; changed = true; }
    else if (theirs.vault === vault || !theirs.vault || prefer.vault === 'mine') { await link.putFiles({ vault: mine.toString('base64'), was: theirs.vault }); vault = hash; }
    else wait = true;
    await deps.secrets.store(BASE, JSON.stringify({ env: m.next, vault }));
    await keep({ files: { at: Date.now(), env: m.conflicts, vault: wait } });
    return changed;
  }
  /** Writes keys in corral.env (null: removed), the rest of the file untouched. */
  async function writeEnv(keys) {
    const w = deps.where(); let text = await readText(w.env); await copyOf(w.env);
    for (const [k, v] of Object.entries(keys)) { if (LOCAL.includes(k) || !/^[A-Z][A-Z0-9_]*$/.test(k)) continue; text = v === null ? envfile.unset(text, k) : envfile.set(text, k, String(v)); }
    await atomic(w.env, text);
  }
  async function writeVault(data, was) {
    const w = deps.where(), now = await fs.readFile(w.vault).then(sha, () => '');
    if (now !== was) throw Error('corral.vault: ' + t('changed meanwhile', 'modifié entre-temps'));
    await copyOf(w.vault); await atomic(w.vault, data); await deps.lockVault?.(); // what is open in memory is the former one
  }
  const atomic = async (file, data) => { const tmp = file + '.' + process.pid + '.tmp'; await fs.writeFile(tmp, data, { mode: 0o600 }); await fs.rename(tmp, file); };
  async function copyOf(file) {
    if (!await fs.access(file).then(() => true, () => false)) return;
    const dir = path.join(deps.where().out, 'backups', 'sync'), name = path.basename(file); await fs.mkdir(dir, { recursive: true });
    await fs.copyFile(file, path.join(dir, name + '.' + new Date().toISOString().replace(/[:.]/g, '-')));
    for (const old of (await fs.readdir(dir)).filter(f => f.startsWith(name + '.')).sort().slice(0, -10)) await fs.rm(path.join(dir, old), { force: true });
  }

  async function throughForge(names) {
    let changed = false;
    for (const r of (await local()).filter(x => !names || names.includes(x.name))) {
      say(r.label, t('through the forge', 'par la forge'));
      try {
        const why = await notForge(r); if (why) { await note(r.name, { label: r.label, skipped: why }); continue; }
        const peers = await sync.viaForge(r.dir, deps.id()); await note(r.name, { label: r.label, skipped: '', at: Date.now(), error: '' });
        const waits = [];
        for (const p of peers) { const rep = await takeIn(r, p, kept().peers?.[p] || p.split('-')[0], sync.fromForge(p)); changed ||= rep.changed; waits.push(...kept().repos[r.name].conflicts); }
        if (peers.length) { await note(r.name, { conflicts: waits }); await sync.viaForge(r.dir, deps.id()); }
      } catch (e) { await note(r.name, { label: r.label, error: explain(e) }); }
    }
    if (changed) await deps.refresh();
  }
  /** Why a repository does not go through the forge, or ''. What is not committed would be readable by whoever reads it. */
  async function notForge(r) {
    if (!await sync.origin(r.dir)) return t('no origin', 'pas d’origine');
    const open = await deps.isPrivate(r);
    if (open !== true) return open === false ? t('public repository: its work in progress would be readable by everyone', 'dépôt public : son travail en cours serait lisible par tous') : t('its visibility could not be read', 'sa visibilité n’a pas pu être lue');
    const loose = (await require('./sync.cjs').loose(deps.git(), r.dir)).filter(sensitive);
    return loose.length ? t('possible secrets, not ignored by git: ', 'secrets possibles, non ignorés par git : ') + loose.slice(0, 4).join(', ') : '';
  }

  /** One synchronization at a time. `by`: hand or time. */
  function run({ by = 'hand', names } = {}) {
    running ||= (async () => {
      let error = '';
      try {
        if (!deps.where()) throw Error(t('No workspace here yet.', 'Pas encore d’espace de travail ici.'));
        const s = kept(); let done = false;
        if (deps.link?.ready()) { try { await direct(names); done = true; } catch (e) { if (!e.offline) throw e; reachable = false; if (!s.forge) error = by === 'hand' ? e.message : ''; } }
        if (!done && s.forge) { await throughForge(names); done = true; }
        if (!done && !deps.link?.ready() && !s.forge) error = t('Turn on a way first: through the forge, or a phone with its own Corral.', 'Activez d’abord un moyen : par la forge, ou un téléphone qui a son propre Corral.');
        if (done) await keep({ last: Date.now() });
      } catch (e) { error = e.message; }
      await keep({ error }); step = ''; running = null; post();
      return !error;
    })();
    post();
    return running;
  }
  async function resolve({ name, choice }) {
    if (running) await running;
    const s = kept();
    if (name === 'corral.env' || name === 'corral.vault') { await files(name === 'corral.env' ? { env: Object.fromEntries((s.files.env || []).map(k => [k, choice.keys?.[k] || choice.how])) } : { vault: choice.how }); await deps.refresh(); say(''); return; }
    const c = (s.repos[name]?.conflicts || []).find(x => x.kind === choice.kind && x.branch === choice.branch); if (!c) throw Error(t('Nothing to choose any more: synchronize again.', 'Plus rien à choisir : synchronisez de nouveau.'));
    await sync.resolve(dirOf(name), c.peer, { ...choice, name: c.peerName }, c.forge ? sync.fromForge(c.peer) : undefined)
      .catch(e => { throw e.files ? Error(/^IN_THE_WAY/.test(e.message) ? explain(e) : t('Both changed the same lines: ', 'Les deux ont modifié les mêmes lignes : ') + e.files.join(', ') + '. ' + t('Keep them apart, then merge from Branches.', 'Gardez-les à part, puis fusionnez depuis Branches.')) : Error(explain(e)); });
    await note(name, { conflicts: s.repos[name].conflicts.filter(x => x !== c) });
    await deps.refresh(); await run({ names: [name] }); // the other device receives the choice, and the work that waited behind a branch
  }
  /** Repositories of the computer that are not here yet, with their size: [{ name, size }]. */
  const missing = () => (remote?.repos || []).filter(r => r.name !== STARTER && !deps.repos().some(x => x.name === r.name && x.cloned));
  async function fetch(names) {
    if (running) await running;
    running = (async () => {
      let error = '';
      for (const name of names) {
        const it = missing().find(r => r.name === name); if (!it) continue;
        say(name, t('copying', 'copie'));
        try { const pack = await deps.link.pack(name, [], true); try { await sync.clone(dirOf(name), remote.id, pack, { origin: it.origin, branch: it.branch }); } finally { await pack.done(); } await note(name, { label: name, at: Date.now(), error: '', conflicts: [] }); } catch (e) { if (e.offline) { error = e.message; break; } await note(name, { label: name, error: explain(e) }); }
        await deps.refresh();
      }
      await keep({ error }); step = ''; running = null; post();
    })();
    post(); return running;
  }

  function schedule() { clearInterval(timer); const { auto } = kept(); if (auto > 0) { timer = setInterval(() => { if (!running) void run({ by: 'time' }); }, auto * 60000); timer.unref?.(); } }
  function state() {
    const s = kept();
    return { type: 'sync:state', auto: s.auto, forge: s.forge, last: s.last, error: s.error || '', running: !!running, step, direct: deps.link?.ready() ? { name: deps.link.name(), reachable } : null, update: deps.link && remote?.version && remote.version !== deps.version ? remote.version : '',
      repos: Object.entries(s.repos).map(([name, r]) => ({ name, ...r })).sort((a, b) => (b.name === STARTER) - (a.name === STARTER) || a.name.localeCompare(b.name)), files: s.files, missing: missing() };
  }
  async function handle(m) {
    if (m.type === 'sync:run') void run();
    if (m.type === 'sync:set') { await keep({ ...('auto' in m ? { auto: Math.min(1440, Math.max(0, Number(m.auto) || 0)) } : {}), ...('forge' in m ? { forge: !!m.forge } : {}) }); schedule(); }
    if (m.type === 'sync:resolve') await resolve(m);
    if (m.type === 'sync:fetch') void fetch([].concat(m.names || []).map(String));
    if (m.type === 'sync:look' && deps.link?.ready()) { try { remote = await deps.link.list(); reachable = true; } catch (e) { reachable = false; if (!e.offline) throw e; } }
    if (m.type === 'sync:leave') { let n = 0; for (const r of await local()) if (await sync.origin(r.dir)) n += await sync.leaveForge(r.dir).catch(() => 0); await keep({ forge: false }); deps.tell({ type: 'toast', tone: 'ok', text: n + t(' reference(s) removed from the forge', ' référence(s) retirée(s) de la forge') }); }
    post();
  }

  // ---- what the computer answers to a phone (core/mobile.cjs, only for a phone allowed to hold the workspace) -------------
  const serve = {
    async list() { const out = []; for (const r of await local()) { const size = Number(/size-pack: (\d+)/.exec(await sync.text(r.dir, ['count-objects', '-v']))?.[1] || 0) + Number(/^size: (\d+)/m.exec(await sync.text(r.dir, ['count-objects', '-v']))?.[1] || 0); out.push({ name: r.name, label: r.label, origin: await sync.origin(r.dir), branch: await sync.text(r.dir, ['branch', '--show-current']), size: size * 1024 }); } return { id: deps.id(), name: deps.name(), version: deps.version, repos: out }; },
    async pack(name, have, all) { const r = (await local()).find(x => x.name === name); if (!r) throw Error(name + ': ' + t('not cloned here', 'pas cloné ici')); return { ...(await sync.pack(r.dir, have, { all })), have: await sync.have(r.dir) }; },
    async take(name, peer, pack) {
      const r = (await local()).find(x => x.name === name); if (!r || !ID.test(peer.id)) throw Error(String(name));
      await keep({ peers: { ...kept().peers, [peer.id]: String(peer.name).slice(0, 40) } });
      await sync.unpack(r.dir, peer.id, pack); const report = await sync.integrate(r.dir, peer.id).catch(e => { throw Error(explain(e)); });
      if (report.changed) await deps.refresh();
      return report;
    },
    async files() { const w = deps.where(); const env = envfile.parse(await readText(w.env)); for (const k of LOCAL) delete env[k]; return { env, vault: await fs.readFile(w.vault).then(sha, () => ''), about: await deps.about?.() }; },
    vault: () => fs.readFile(deps.where().vault),
    async putFiles({ env, vault, was }) { if (env) await writeEnv(env); if (typeof vault === 'string') await writeVault(Buffer.from(vault, 'base64'), String(was || '')); await deps.refresh(); },
  };
  schedule();
  return { run, handle, state, serve, sync, dispose: () => clearInterval(timer) };
}
module.exports = { createSyncer, mergeEnv, STARTER, LOCAL };
