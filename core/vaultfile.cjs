'use strict';
/**
 * corral.vault: the encrypted env and secrets of every repository, the very file the `corral` CLI reads and writes.
 *
 *   envelope (JSON)  { v: 1, alg: 'aes-256-gcm', kdf: 'scrypt', salt, iv, tag, data }   (base64 fields)
 *   payload          { v: 2, shared: { KEY: entry }, repos: { <repo>: { KEY: entry } } }
 *   entry            { secret: boolean, dev?: string, staging?: string, prod?: string (core/environments.cjs), value?: string,
 *                      pending?: env[], none?: env[], note?: string, url?: string }
 *
 * `pending` lists the environments where the key is expected but has no value yet (declared from a template, see
 * declareEntries): never resolved, never published, shown as "to fill" with `note` and `url` (where to find it).
 * `none` lists those left without a value on purpose (markNone): never asked for, shown as "undefined".
 *
 * A repository's own entry always wins over a shared one. `value` (an older form) applies to every environment.
 * The passphrase comes from CORRAL_VAULT_KEY, then ~/.corral/key, then the caller (a hidden prompt). Values are never
 * written anywhere else, never logged; saving is atomic and keeps the previous file as a backup.
 */
const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { promisify } = require('node:util');
const { writeAtomic } = require('./starter.cjs');

const scrypt = promisify(crypto.scrypt);
const environments = require('./environments.cjs');
const RESERVED = new Set(['secret', 'value', 'pending', 'none', 'note', 'url']);
/** Takes environments off one of the lists of an entry (pending, none). */
const dropFrom = (entry, list, envs) => { if (Array.isArray(entry[list])) { entry[list] = entry[list].filter(e => !envs.includes(e)); if (!entry[list].length) delete entry[list]; } };
const KEY = /^[A-Za-z_][A-Za-z0-9_]{0,127}$/;
const BACKUPS = 10;

async function seal(payload, passphrase) {
  const salt = crypto.randomBytes(16);
  const iv = crypto.randomBytes(12);
  const key = await scrypt(String(passphrase), salt, 32);
  try {
    const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
    const data = Buffer.concat([cipher.update(JSON.stringify(payload), 'utf8'), cipher.final()]);
    return { v: 1, alg: 'aes-256-gcm', kdf: 'scrypt', salt: salt.toString('base64'), iv: iv.toString('base64'), tag: cipher.getAuthTag().toString('base64'), data: data.toString('base64') };
  } finally { key.fill(0); }
}

async function unseal(envelope, passphrase) {
  if (envelope?.v !== 1 || envelope.alg !== 'aes-256-gcm' || envelope.kdf !== 'scrypt') throw Error('This is not a Corral vault (unknown format).');
  const b = name => Buffer.from(String(envelope[name] || ''), 'base64');
  const key = await scrypt(String(passphrase), b('salt'), 32);
  try {
    const d = crypto.createDecipheriv('aes-256-gcm', key, b('iv'), { authTagLength: 16 });
    d.setAuthTag(b('tag'));
    const plain = Buffer.concat([d.update(b('data')), d.final()]);
    const payload = JSON.parse(plain.toString('utf8'));
    plain.fill(0);
    return normalize(payload);
  } catch {
    throw Object.assign(Error('Wrong passphrase, or the vault is damaged.'), { code: 'PASSPHRASE' });
  } finally { key.fill(0); }
}

function normalize(payload) {
  const p = payload && typeof payload === 'object' ? payload : {};
  return { v: 2, shared: p.shared && typeof p.shared === 'object' ? p.shared : {}, repos: p.repos && typeof p.repos === 'object' ? p.repos : {} };
}

const empty = () => ({ v: 2, shared: {}, repos: {} });

// --- passphrase ------------------------------------------------------------------------------------------------------

const keyFile = (home = os.homedir()) => path.join(home, '.corral', 'key');

/** Where a passphrase can be found without asking: { source, passphrase } or null. */
async function knownPassphrase(env = process.env, home = os.homedir()) {
  if (env.CORRAL_VAULT_KEY) return { source: 'CORRAL_VAULT_KEY', passphrase: env.CORRAL_VAULT_KEY };
  try {
    const text = (await fs.readFile(keyFile(home), 'utf8')).trim();
    if (text) return { source: '~/.corral/key', passphrase: text };
  } catch { /* no key file */ }
  return null;
}

async function writeKeyFile(passphrase, home = os.homedir()) {
  const file = keyFile(home);
  await fs.mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
  await writeAtomic(file, String(passphrase) + '\n', 0o600);
  return file;
}

async function removeKeyFile(home = os.homedir()) { await fs.rm(keyFile(home), { force: true }); }

// --- file --------------------------------------------------------------------------------------------------------------

async function read(file, passphrase) {
  const text = await fs.readFile(file, 'utf8');
  let envelope;
  try { envelope = JSON.parse(text); } catch { throw Error('This is not a Corral vault (unreadable JSON).'); }
  return unseal(envelope, passphrase);
}

/** Saves atomically; the previous file goes to `backupDir` first (the last BACKUPS are kept). */
async function write(file, passphrase, payload, backupDir) {
  if (backupDir) await backup(file, backupDir).catch(() => undefined);
  const envelope = await seal(normalize(payload), passphrase);
  await writeAtomic(file, JSON.stringify(envelope, null, 2) + '\n', 0o600);
}

async function backup(file, dir) {
  await fs.access(file);
  await fs.mkdir(dir, { recursive: true });
  const target = path.join(dir, 'corral.vault.' + new Date().toISOString().replace(/[:.]/g, '-') + '.bak');
  await fs.copyFile(file, target);
  const all = (await fs.readdir(dir)).filter(n => /^corral\.vault\..*\.bak$/.test(n)).sort();
  for (const old of all.slice(0, Math.max(0, all.length - BACKUPS))) await fs.rm(path.join(dir, old), { force: true });
  return target;
}

// --- payload -----------------------------------------------------------------------------------------------------------

function assertKey(key) { if (!KEY.test(String(key))) throw Error('Invalid key name: letters, digits and underscores.'); }
function assertEnv(env) { if (!environments.ids().includes(env)) throw Error('Unknown environment: ' + env + ' (' + environments.ids().join(', ') + '; CORRAL_ENVIRONMENTS in corral.env).'); }
const bucket = (payload, scope, create) => {
  if (scope === 'shared') return payload.shared;
  if (!payload.repos[scope] && create) payload.repos[scope] = {};
  return payload.repos[scope];
};
/** Every environment an entry has a value for, those off the list included: carrying or merging a vault loses none. */
const envsIn = entry => [...new Set([...environments.ids(), ...Object.keys(entry || {}).filter(e => !RESERVED.has(e) && typeof entry[e] === 'string')])];
const valueOf = (entry, env) => (entry ? (typeof entry[env] === 'string' ? entry[env] : typeof entry.value === 'string' ? entry.value : undefined) : undefined);

/** Sets KEY for the environments given (a new entry is secret unless said otherwise). Returns a copy. */
function setEntry(payload, scope, key, envs, value, secret) {
  assertKey(key);
  for (const e of envs) assertEnv(e);
  if (typeof value !== 'string' || value === '') throw Error('A value is required.');
  const next = structuredClone(normalize(payload));
  const b = bucket(next, scope, true);
  const entry = b[key] || { secret: secret ?? true };
  if (typeof entry.value === 'string') { for (const e of environments.ids()) if (entry[e] === undefined) entry[e] = entry.value; delete entry.value; }
  for (const e of envs) entry[e] = value;
  dropFrom(entry, 'pending', envs); dropFrom(entry, 'none', envs);
  if (typeof secret === 'boolean') entry.secret = secret;
  b[key] = entry;
  return next;
}

/**
 * Declares keys to fill, from a template: for each { scope, key, envs, secret, note, url }, the environments that have
 * no value yet become `pending`, but those left undefined on purpose (`none`). A value already there is never touched; the secret flag is only set on a new entry;
 * note and url are written when given. Returns { payload, added: [{ scope, key, envs }] }.
 */
function declareEntries(payload, list) {
  const next = structuredClone(normalize(payload));
  const added = [];
  for (const d of list || []) {
    assertKey(d.key);
    const envs = (d.envs?.length ? d.envs : environments.ids()).filter(e => { assertEnv(e); return true; });
    if (d.scope !== 'shared') assertScope(d.scope);
    const b = bucket(next, d.scope, true);
    const fresh = !b[d.key];
    const entry = b[d.key] || { secret: d.secret ?? true };
    const missing = envs.filter(e => valueOf(entry, e) === undefined && !(entry.pending || []).includes(e) && !(entry.none || []).includes(e));
    if (missing.length) { entry.pending = [...new Set([...(entry.pending || []), ...missing])].sort((x, y) => environments.ids().indexOf(x) - environments.ids().indexOf(y)); added.push({ scope: d.scope, key: d.key, envs: missing }); }
    if (typeof d.note === 'string' && d.note) entry.note = d.note.slice(0, 300);
    if (typeof d.url === 'string' && /^https:\/\//.test(d.url)) entry.url = d.url;
    if (fresh && !missing.length) continue;
    b[d.key] = entry;
  }
  return { payload: next, added };
}
/**
 * Values given before they go into the vault (a template filled in a form): for each { scope, key, env, value, secret,
 * note, url }, a value is written only where the environment has none yet; an empty value declares the key to fill
 * (declareEntries). Returns { payload, set, pending, kept } (names and environments only).
 */
function fillEntries(payload, list) {
  let next = normalize(payload);
  const set = [], pending = [], kept = [], copied = [], missing = [];
  for (let d of list || []) {
    assertKey(d.key); assertEnv(d.env);
    if (d.scope !== 'shared') assertScope(d.scope);
    const has = valueOf(bucket(next, d.scope, false)?.[d.key], d.env) !== undefined;
    if (has) { kept.push({ scope: d.scope, key: d.key, env: d.env }); continue; }
    // a value copied from another entry of the vault (scope, env, key): read here, never handed to the caller
    if (d.from && typeof d.from === 'object') {
      if (d.from.scope !== 'shared') assertScope(d.from.scope);
      const v = valueOf(bucket(next, d.from.scope, false)?.[d.from.key], d.from.env);
      if (v === undefined) { missing.push({ scope: d.scope, key: d.key, env: d.env, from: { scope: d.from.scope, key: d.from.key, env: d.from.env } }); d = { ...d, value: '' }; }
      else { d = { ...d, value: v }; copied.push({ scope: d.scope, key: d.key, env: d.env, from: { scope: d.from.scope, key: d.from.key, env: d.from.env } }); }
    }
    if (typeof d.value === 'string' && d.value !== '') {
      const fresh = !bucket(next, d.scope, false)?.[d.key];
      next = setEntry(next, d.scope, d.key, [d.env], d.value, fresh ? (d.secret ?? true) : undefined);
      const e = bucket(next, d.scope, false)[d.key];
      if (d.note && !e.note) e.note = String(d.note).slice(0, 300);
      if (d.url && /^https:\/\//.test(d.url) && !e.url) e.url = d.url;
      set.push({ scope: d.scope, key: d.key, env: d.env });
    } else {
      const r = declareEntries(next, [{ scope: d.scope, key: d.key, envs: [d.env], secret: d.secret, note: d.note, url: d.url }]);
      next = r.payload;
      if (r.added.length) pending.push({ scope: d.scope, key: d.key, env: d.env });
    }
  }
  return { payload: next, set, pending, kept, copied, missing };
}
const assertScope = s => { if (!/^[A-Za-z0-9._-]{1,100}$/.test(String(s))) throw Error('Invalid scope: shared or a repository name.'); };

/**
 * Compares values given from elsewhere (a forge variable, a key read on a provider) with the vault, without giving any
 * value back: each { scope | repo, key, env, value } → 'same', 'different' or 'absent'. With repo, what that repository
 * sees (shared, then its own); with scope, that entry only.
 */
function compareEntries(payload, list) {
  return (list || []).map(d => {
    assertKey(d.key); assertEnv(d.env);
    let v;
    if (d.repo) v = resolve(payload, d.repo, d.env).find(r => r.key === d.key)?.value;
    else { if (d.scope !== 'shared') assertScope(d.scope); v = valueOf(bucket(normalize(payload), d.scope, false)?.[d.key], d.env); }
    return { ...(d.repo ? { repo: d.repo } : { scope: d.scope }), key: d.key, env: d.env, state: v === undefined ? 'absent' : v === String(d.value ?? '') ? 'same' : 'different' };
  });
}

/** Replaces values (a key rolled on its provider): { scope, key, env, value } each; a value equal to the one kept is left. */
function updateEntries(payload, list) {
  let next = normalize(payload);
  const updated = [], same = [];
  for (const d of list || []) {
    assertKey(d.key); assertEnv(d.env);
    if (d.scope !== 'shared') assertScope(d.scope);
    if (typeof d.value !== 'string' || d.value === '') throw Error('A value is required.');
    const cur = valueOf(bucket(next, d.scope, false)?.[d.key], d.env);
    if (cur === d.value) { same.push({ scope: d.scope, key: d.key, env: d.env }); continue; }
    const fresh = !bucket(next, d.scope, false)?.[d.key];
    next = setEntry(next, d.scope, d.key, [d.env], d.value, fresh ? (d.secret ?? true) : undefined);
    updated.push({ scope: d.scope, key: d.key, env: d.env, was: cur === undefined ? 'absent' : 'different' });
  }
  return { payload: next, updated, same };
}

/**
 * Removes KEY in one or several environments, or entirely (envs null). The other environments keep their value, or stay
 * to fill; the key goes with the last of them. Returns { payload, changed, removed: [environments], gone: the key itself }.
 */
function unsetEntry(payload, scope, key, envs) {
  const next = structuredClone(normalize(payload));
  const b = bucket(next, scope, false), entry = b?.[key];
  if (!entry) return { payload: next, changed: false, removed: [], gone: false };
  const removed = [];
  if (envs?.length) {
    const list = [...new Set([].concat(envs))]; list.forEach(assertEnv);
    if (typeof entry.value === 'string') { for (const e of environments.ids()) if (entry[e] === undefined) entry[e] = entry.value; delete entry.value; }
    for (const e of list) {
      if (typeof entry[e] !== 'string' && !entry.pending?.includes(e) && !entry.none?.includes(e)) continue;
      delete entry[e]; removed.push(e);
      dropFrom(entry, 'pending', [e]); dropFrom(entry, 'none', [e]);
    }
    if (!removed.length) return { payload: next, changed: false, removed, gone: false };
  }
  const gone = !envs?.length || !entry.pending?.length && !entry.none?.length && !Object.keys(entry).some(e => !RESERVED.has(e) && typeof entry[e] === 'string');
  if (gone) delete b[key];
  if (scope !== 'shared' && !Object.keys(b).length) delete next.repos[scope];
  return { payload: next, changed: true, removed, gone };
}

/**
 * Leaves keys undefined on purpose: { scope, key, env, secret, note, url } each. Nobody asks for a value there any more
 * (the screens, Publish, the plugins, a release). It says that there is none, so a value already there is left as it is
 * (`kept`), and a value given later takes the mark away. on false: a value is expected again, to fill.
 * Returns { payload, changed: [{ scope, key, env }], kept }.
 */
function markNone(payload, list, on = true) {
  const next = structuredClone(normalize(payload)), changed = [], kept = [], order = l => [...new Set(l)].sort((x, y) => environments.ids().indexOf(x) - environments.ids().indexOf(y));
  for (const d of list || []) {
    assertKey(d.key); assertEnv(d.env); if (d.scope !== 'shared') assertScope(d.scope);
    const ref = { scope: d.scope, key: d.key, env: d.env }, had = bucket(next, d.scope, false)?.[d.key], is = !!had?.none?.includes(d.env);
    if (valueOf(had, d.env) !== undefined) { kept.push(ref); continue; }
    if (is === on) continue;
    const entry = had || (bucket(next, d.scope, true)[d.key] = { secret: d.secret ?? true, ...(d.note ? { note: String(d.note).slice(0, 300) } : {}), ...(/^https:\/\//.test(d.url || '') ? { url: d.url } : {}) });
    dropFrom(entry, on ? 'pending' : 'none', [d.env]);
    const into = on ? 'none' : 'pending'; entry[into] = order([...(entry[into] || []), d.env]);
    changed.push(ref);
  }
  return { payload: next, changed, kept };
}
/** What a repository leaves undefined on purpose, in the shared scope or in its own: { KEY: [environments] }. */
function noneOf(payload, repo) {
  const p = normalize(payload), out = {};
  for (const entries of [p.shared, p.repos[repo]]) for (const [key, entry] of Object.entries(entries || {})) if (entry?.none?.length) out[key] = [...new Set([...(out[key] || []), ...entry.none])];
  return out;
}

function setSecret(payload, scope, key, secret) {
  const next = structuredClone(normalize(payload));
  const entry = bucket(next, scope, false)?.[key];
  if (!entry) throw Error(key + ' is not in ' + scope + '.');
  entry.secret = !!secret;
  return next;
}

/** Names only (never values): every scope, its keys, their environments and the secret flag. */
function inventory(payload) {
  const p = normalize(payload);
  const scopes = [['shared', p.shared], ...Object.entries(p.repos).sort(([a], [b]) => a.localeCompare(b))];
  return scopes.map(([scope, entries]) => ({
    scope,
    keys: Object.entries(entries || {}).sort(([a], [b]) => a.localeCompare(b)).map(([key, entry]) => ({
      key, secret: entry?.secret !== false,
      envs: environments.ids().filter(e => valueOf(entry, e) !== undefined),
      ...(entry?.pending?.length ? { pending: entry.pending.filter(e => environments.ids().includes(e) && valueOf(entry, e) === undefined) } : {}),
      ...(entry?.none?.length ? { none: entry.none.filter(e => environments.ids().includes(e) && valueOf(entry, e) === undefined) } : {}),
      ...(entry?.note ? { note: entry.note } : {}),
      ...(entry?.url ? { url: entry.url } : {}),
    })),
  }));
}

/** What a repository sees in one environment: shared first, then its own entries (which win). */
function resolve(payload, repo, env) {
  assertEnv(env);
  const p = normalize(payload);
  const out = new Map();
  for (const [origin, entries] of [['shared', p.shared], ['repo', p.repos[repo]]])
    for (const [key, entry] of Object.entries(entries || {})) {
      const value = valueOf(entry, env);
      if (KEY.test(key) && value !== undefined) out.set(key, { key, value, secret: entry.secret !== false, origin });
    }
  return [...out.values()].sort((a, b) => a.key.localeCompare(b.key));
}

function get(payload, scope, key, env) {
  assertEnv(env);
  return valueOf(bucket(normalize(payload), scope, false)?.[key], env);
}

const looksSecret = (key, value = '') => /TOKEN|SECRET|PASSWORD|PRIVATE|_KEY$|CREDENTIAL/i.test(key) || /^(sk|pk|rk|ghp|gho|github_pat|xox[abp])[-_]/.test(value) || value.length >= 32 && /^[A-Za-z0-9+/=_-]+$/.test(value);

/**
 * Imports a .env text into one scope, in one or several environments. `keep`: a value already there stays; otherwise it
 * is replaced. `only`: { KEY: { envs, secret } }, the choice key by key (a key left out is not imported).
 * Returns { payload, count, kept: ['KEY (env)'], empty: [keys without a value in the file] }.
 */
function importDotenv(payload, scope, envs, text, parse, { keep = false, only = null } = {}) {
  let next = normalize(payload);
  let count = 0;
  const kept = [], empty = [];
  for (const [key, value] of Object.entries(parse(text))) {
    if (!KEY.test(key) || (only && !Object.hasOwn(only, key))) continue;
    if (value === '') { empty.push(key); continue; }
    const entry = bucket(next, scope, false)?.[key];
    const wanted = only ? only[key].envs : [].concat(envs);
    const to = keep ? wanted.filter(e => (valueOf(entry, e) === undefined ? true : (kept.push(key + ' (' + e + ')'), false))) : wanted;
    if (!to.length) continue;
    next = setEntry(next, scope, key, to, value, only && typeof only[key].secret === 'boolean' ? only[key].secret : entry?.secret ?? looksSecret(key, value));
    count++;
  }
  return { payload: next, count, kept, empty };
}

/** The environments the name of a file speaks of: .env.production, keys.prod.env. [] when it says nothing. */
function envsOfFile(file) {
  const words = String(file).toLowerCase().split(/[\\/]/).pop().split(/[^a-z0-9-]+/).filter(Boolean);
  const other = { dev: ['development', 'local'], staging: ['stage', 'preprod'], prod: ['production'] };
  return environments.list().filter(e => [e.id, String(e.forge || '').toLowerCase(), ...(other[e.id] || [])].some(n => n && words.includes(n))).map(e => e.id);
}

const shellQuote = v => "'" + String(v).replace(/'/g, "'\\''") + "'";
const exportLines = rows => rows.map(r => 'export ' + r.key + '=' + shellQuote(r.value)).join('\n');
const dotenvLines = rows => rows.map(r => r.key + '=' + (/^[A-Za-z0-9_./:@+-]*$/.test(r.value) ? r.value : '"' + r.value.replace(/\\/g, '\\\\').replace(/"/g, '\\"') + '"')).join('\n');

/** The ENVIRONMENT.md the CLI generates: names only, where they live, which are secret. */
function environmentDoc(payload, repo) {
  const p = normalize(payload);
  const rows = new Map();
  for (const [origin, entries] of [['shared', p.shared], ['this repo', p.repos[repo]]])
    for (const [key, entry] of Object.entries(entries || {}))
      rows.set(key, { origin, envs: environments.ids().filter(e => valueOf(entry, e) !== undefined || (entry.pending || []).includes(e) || (entry.none || []).includes(e)), secret: entry.secret !== false });
  const lines = [
    '# Environment', '',
    'The values live in the encrypted Corral vault (`corral.vault`), never in this repository.',
    'Run with them: `corral vault run --env dev --repo ' + repo + ' -- <command>`.', '',
    'Environments: ' + environments.ids().join(', ') + '. A key scoped to *this repo* wins over a *shared* one of the same name.', '',
    '| Key | Scope | Environments | Kind |', '|---|---|---|---|',
    ...[...rows.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([k, r]) => '| `' + k + '` | ' + r.origin + ' | ' + r.envs.join(', ') + ' | ' + (r.secret ? '**secret**' : 'plain') + ' |'),
  ];
  if (!rows.size) lines.push('| none yet | | | |');
  return lines.join('\n') + '\n';
}

// --- transport: the vault in a file of its own, under a password chosen for the trip ---------------------------------

const TRANSPORT = 'corral-vault-transport';

/** The whole vault sealed with a password of its own (scrypt, AES-256-GCM, authenticated): a file to carry. */
async function exportSealed(payload, password, { created = new Date().toISOString() } = {}) {
  if (String(password || '').length < 12) throw Error('The export password needs 12 characters or more.');
  const p = normalize(payload);
  const counts = { scopes: 1 + Object.keys(p.repos).length, keys: Object.keys(p.shared).length + Object.values(p.repos).reduce((a, r) => a + Object.keys(r || {}).length, 0) };
  // what is outside the seal says only what the file is; names and values are inside
  return { kind: TRANSPORT, created, ...counts, ...await seal({ ...p, exported: created }, password) };
}

/** Opens a transport file. Throws on a wrong password or a damaged file (the seal is authenticated). */
async function importSealed(envelope, password) {
  if (envelope?.kind !== TRANSPORT) throw Error('This is not a Corral vault export.');
  try { return await unseal(envelope, password); }
  catch (e) { throw Object.assign(Error('Wrong export password, or the file is damaged.'), { code: 'PASSPHRASE' }); }
}

/**
 * The vault with the entries of another one. mode: keep (a value already here stays), theirs (the file wins), replace
 * (the file becomes the vault). Returns { payload, added, replaced, kept } (counts of values).
 */
function mergePayload(base, incoming, mode = 'keep') {
  if (mode === 'replace') { const n = normalize(incoming); delete n.exported; return { payload: n, added: 0, replaced: 0, kept: 0, replacedAll: true }; }
  const next = structuredClone(normalize(base));
  const inc = normalize(incoming);
  let added = 0, replaced = 0, kept = 0;
  const scopes = [['shared', inc.shared], ...Object.entries(inc.repos)];
  for (const [scope, entries] of scopes) {
    for (const [key, entry] of Object.entries(entries || {})) {
      if (!KEY.test(key) || !entry || typeof entry !== 'object') continue;
      const b = bucket(next, scope, true);
      const mine = b[key] || { secret: entry.secret !== false };
      for (const e of envsIn(entry)) {
        const theirs = valueOf(entry, e);
        if (theirs === undefined) continue;
        const has = valueOf(mine, e);
        if (has === undefined) { mine[e] = theirs; added++; }
        else if (mode === 'theirs' && has !== theirs) { mine[e] = theirs; replaced++; }
        else kept++;
      }
      if (typeof mine.value === 'string') { for (const e of environments.ids()) if (mine[e] === undefined) mine[e] = mine.value; delete mine.value; }
      const open = list => [...new Set(list)].filter(e => environments.ids().includes(e) && valueOf(mine, e) === undefined);
      const none = open([...(mine.none || []), ...(entry.none || []).filter(e => mode === 'theirs' || !(mine.pending || []).includes(e))]);
      if (none.length) mine.none = none; else delete mine.none;
      const pend = open([...(mine.pending || []), ...(entry.pending || [])]).filter(e => !none.includes(e));
      if (pend.length) mine.pending = pend; else delete mine.pending;
      if (entry.note && !mine.note) mine.note = entry.note;
      if (entry.url && !mine.url) mine.url = entry.url;
      b[key] = mine;
    }
  }
  return { payload: next, added, replaced, kept };
}

module.exports = {
  TRANSPORT, exportSealed, importSealed, mergePayload,
  get ENVS() { return environments.ids(); }, KEY, seal, unseal, empty, normalize, read, write, backup, keyFile, knownPassphrase, writeKeyFile, removeKeyFile,
  setEntry, declareEntries, fillEntries, compareEntries, updateEntries, unsetEntry, markNone, noneOf, setSecret, inventory, resolve, get, importDotenv, envsOfFile, exportLines, dotenvLines, environmentDoc, looksSecret,
};
