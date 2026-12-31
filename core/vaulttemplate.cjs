'use strict';
/**
 * The template of the vault (corral.vault-template.json) says everything about a key but its value: who needs it, in which
 * environments, and where it goes on the forge. The vault holds the values. The forge gets exactly that: what is missing
 * or different is sent, what the template does not name is removed, the exceptions are left alone. Nothing is guessed.
 *
 *   place       repository | environment | both | organization | vault (kept in the vault, never on the forge)
 *   from        the environment whose value the repository gets, when they differ
 *   dependabot  true: Dependabot gets it too; or the list of the repositories where it does
 *   repos       of a shared key: the repositories that receive it (all of them without it)
 *   optional    nothing to say when it has no value
 *   keep        at the top: the exceptions, { "NAME or NAME_*": "why" }, never sent nor removed
 *
 * A template that gives no place at all governs nothing: the plan goes by the pipelines, as before (core/vaultplan.cjs).
 */
const environments = require('./environments.cjs');

const FILE = 'corral.vault-template.json';
const PLACES = ['repository', 'environment', 'both', 'organization', 'vault'];
/** Settings of the pipelines set on the forge itself: the exceptions of a template that lists none. */
const KEEP = {
  CORRAL_RUNS_ON: 'the machines of the pipelines, written by the CI runners plugin', CORRAL_TRAIN_RUNS_ON: 'the machine of the trainings',
  CORRAL_KEEP_VERSIONS: 'setting of the pipelines', CORRAL_REVERIFY_TAGS: 'setting of the pipelines', CORRAL_UPDATE_TAGS: 'setting of the pipelines', CORRAL_APPLY_FIXES: 'setting of the pipelines',
  CORRAL_PAGES_BRANCH: 'setting of the pipelines', CORRAL_REGISTRY: 'setting of the pipelines', REGISTRY_USER: 'registry of the pipelines', REGISTRY_TOKEN: 'registry of the pipelines', '*_VERSION': 'version of a tool (NODE_VERSION, PYTHON_VERSION…)',
};
const object = x => !!x && typeof x === 'object' && !Array.isArray(x);
const map = x => (object(x) ? x : {});

/** The template read from its text: null without one; an error names the line at fault. */
function read(text) {
  if (!text) return null;
  let t; try { t = JSON.parse(text); } catch (e) { throw Error(FILE + ': ' + e.message); }
  const out = { ...t, shared: map(t.shared), repos: map(t.repos), keep: t.keep === undefined ? null : map(t.keep) };
  const faults = check(out); if (faults.length) throw Error(FILE + ': ' + faults.slice(0, 5).join('; '));
  return out;
}
function check(t) {
  const out = [], all = [...Object.entries(map(t.shared)).map(([k, e]) => ['shared', k, e]), ...Object.entries(map(t.repos)).flatMap(([r, m]) => Object.entries(map(m)).map(([k, e]) => [r, k, e]))];
  for (const [scope, key, e] of all) {
    const at = scope + ' · ' + key;
    if (!object(e)) { out.push(at + ': an object is expected'); continue; }
    if (e.place !== undefined && !PLACES.includes(e.place)) out.push(at + ': place is one of ' + PLACES.join(', '));
    if (e.place === 'organization' && scope !== 'shared') out.push(at + ': the organization is for the shared keys');
    if (e.from !== undefined && !environments.ids().includes(e.from)) out.push(at + ': from is one of ' + environments.ids().join(', '));
    if (e.repos !== undefined && (scope !== 'shared' || !Array.isArray(e.repos))) out.push(at + ': repos is a list, for a shared key');
  }
  return out;
}
/** Whether the template says where the keys go. */
const governs = t => !!t && [t.shared, ...Object.values(t.repos)].some(m => Object.values(m).some(e => e?.place));

/** The keys of one repository: [{ key, scope, secret, envs, place ('' when it is not said), from, optional, dependabot, note, url }]. */
function expected(t, repo) {
  const found = new Map(), all = environments.ids();
  const add = (scope, key, e) => found.set(key, { key, scope, secret: !!e.secret, envs: (Array.isArray(e.envs) && e.envs.length ? e.envs : all).filter(x => all.includes(x)), place: e.place || '', from: e.from || '', optional: !!e.optional, dependabot: Array.isArray(e.dependabot) ? e.dependabot.includes(repo) : !!e.dependabot, note: e.note || '', url: e.url || '' });
  for (const [key, e] of Object.entries(t.shared)) if (!Array.isArray(e.repos) || e.repos.includes(repo)) add('shared', key, e);
  for (const [key, e] of Object.entries(map(t.repos[repo]))) add(repo, key, e);
  return [...found.values()].sort((a, b) => a.key.localeCompare(b.key));
}
/** The exception a key falls under: { rule, why }, or null. */
function keptBy(t, key) {
  for (const [rule, why] of Object.entries(t.keep || KEEP)) if (new RegExp('^' + rule.split('*').map(x => x.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*') + '$').test(key)) return { rule, why: typeof why === 'string' ? why : why?.note || '' };
  return null;
}

/**
 * The places of one key: [{ level, environment, env, value, state }]. values: { env: value }, those the vault has. state
 * is '' when there is a value to put there; otherwise `empty` (the vault has none), or `choose` (one place, several values
 * and no `from`). none: the environments left undefined on purpose in the vault; a place that waits for one of them is no
 * place at all, so nothing is asked there, and a copy the forge still has is out of place.
 */
function placesOf(e, values, { org = false, none = [] } = {}) {
  const forge = environments.onForge(), out = [], mine = Object.keys(forge).filter(x => e.envs.includes(x) && values[x] !== undefined);
  let place = e.place, one = { state: '' };
  const off = x => none.includes(x) && values[x] === undefined, wanted = Object.keys(forge).filter(x => e.envs.includes(x));
  if (place === 'organization' && !org) place = 'repository';
  if (!PLACES.includes(place) || place === 'vault') return out;
  if (e.from) one = values[e.from] === undefined ? { state: 'empty', env: e.from } : { env: e.from, value: values[e.from], state: '' };
  else if (new Set(mine.map(x => values[x])).size > 1) one = { state: 'choose', env: '' };
  else one = mine.length ? { env: mine.at(-1), value: values[mine.at(-1)], state: '' } : { state: 'empty', env: '' };
  const nowhere = one.state === 'empty' && (e.from ? off(e.from) : wanted.length > 0 && wanted.every(off));
  if (place !== 'environment' && !nowhere) out.push({ level: place === 'organization' ? 'organization' : 'repository', environment: '', ...one });
  if (['environment', 'both'].includes(place)) for (const env of Object.keys(forge)) if (e.envs.includes(env) && !off(env)) out.push({ level: 'environment', environment: forge[env], env, value: values[env], state: values[env] === undefined ? 'empty' : '' });
  if (e.dependabot && e.secret && !nowhere) out.push({ level: 'dependabot', environment: '', ...one });
  return out;
}
const valuesOf = (key, byEnv) => Object.fromEntries(Object.entries(byEnv).map(([env, rows]) => [env, rows.find(r => r.key === key)?.value]).filter(([, v]) => v !== undefined && v !== ''));

/** What publishing `env` sends, in the shape of vaultplan.plan: this is what Publish follows. rows: { env: resolved entries }. */
function plan({ template, repo, rows, env, org = false, none = {} }) {
  const entries = [], missing = [], conflicts = [], held = [];
  for (const e of expected(template, repo)) {
    const values = valuesOf(e.key, rows), places = placesOf(e, values, { org, none: none[e.key] }), kind = e.secret ? 'secret' : 'variable';
    const base = { key: e.key, secret: e.secret, origin: e.scope === 'shared' ? 'shared' : 'repo', referenced: true, why: 'the template' };
    const dep = places.find(p => p.level === 'dependabot' && !p.state), one = places.find(p => ['repository', 'organization'].includes(p.level));
    for (const p of places.filter(x => x.level !== 'dependabot')) {
      // the one place is sent with its environment; the same value everywhere, with any of them
      const mine = p.level === 'environment' ? p.env === env : e.from ? p.env === env : values[env] !== undefined && !!environments.onForge()[env];
      if (p.state === 'choose') conflicts.push({ key: e.key, secret: e.secret, referenced: true, envs: Object.keys(values) });
      else if (!p.state && mine) entries.push({ ...base, value: p.value, level: p.level, environment: p.environment, dependabot: !!dep && (one ? p === one : p.env === dep.env) });
      else if (!p.state && p.level !== 'environment' && values[env] !== undefined) held.push({ key: e.key, from: p.env });
      else if (p.state === 'empty' && !e.optional && (p.env === env || !p.env) && !missing.some(m => m.key === e.key)) missing.push({ key: e.key, kind, dependabot: e.dependabot });
    }
  }
  return { entries, missing, conflicts, held };
}

const at = x => [x.level, x.environment || ''].join(':');
/**
 * The template, the vault and the forge side by side. found: the keys of the forge (ciKeys). One row per key:
 * { key, kind, expected, scope, place, from, optional, note, url, kept, inVault, cells: [{ level, environment, env, state,
 *   updated }] }. The states of a cell: ok, different (a variable), missing, empty (no value in the vault; `there` when the forge
 * has one), choose, extra (not at a place of this key, or a key the template does not name), kept (an exception).
 */
function review({ template, repo, rows, found = [], org = false, none = {} }) {
  const out = [], seen = new Set();
  const id = f => [f.key, f.kind, at(f)].join('|');
  const inVault = key => Object.values(rows).some(list => list.some(r => r.key === key && r.value !== undefined && r.value !== ''));
  for (const e of expected(template, repo)) {
    const kind = e.secret ? 'secret' : 'variable', cells = [];
    for (const p of placesOf(e, valuesOf(e.key, rows), { org, none: none[e.key] })) {
      const here = found.find(f => f.key === e.key && f.kind === (p.level === 'dependabot' ? 'secret' : kind) && at(f) === at(p));
      if (here) seen.add(id(here));
      const state = p.state === 'choose' ? 'choose' : p.state === 'empty' ? 'empty' : !here ? 'missing' : kind === 'variable' && String(here.value ?? '') !== String(p.value) ? 'different' : 'ok';
      cells.push({ level: p.level, environment: p.environment, env: p.env || '', state, there: !!here, updated: here?.updated || '', kind });
    }
    for (const f of found.filter(x => x.key === e.key && !seen.has(id(x)))) {
      seen.add(id(f));
      // the organization is shared by every repository: never this one's to tidy
      if (f.level !== 'organization') cells.push({ level: f.level, environment: f.environment || '', env: '', state: 'extra', there: true, updated: f.updated || '', kind: f.kind });
    }
    if (e.place === 'vault' && !cells.length) continue;
    out.push({ key: e.key, kind, expected: true, scope: e.scope, place: e.place, from: e.from, optional: e.optional, note: e.note, url: e.url, dependabot: e.dependabot, kept: null, inVault: inVault(e.key), cells });
  }
  const others = new Map();
  for (const f of found) if (!seen.has(id(f)) && f.level !== 'organization') { const k = f.key; if (!others.has(k)) others.set(k, []); others.get(k).push(f); }
  for (const [key, list] of others) {
    const kept = keptBy(template, key);
    out.push({ key, kind: list[0].kind, expected: false, scope: '', place: '', from: '', optional: false, note: '', url: '', dependabot: false, kept, inVault: inVault(key), cells: list.map(f => ({ level: f.level, environment: f.environment || '', env: '', state: kept ? 'kept' : 'extra', there: true, updated: f.updated || '', kind: f.kind })) });
  }
  return out;
}

/**
 * What brings the forge back to the template: { send: [{ key, level, environment, env }], remove: [{ key, level, environment, kind,
 * lost }], fill: [keys the vault has no value for], choose, describe }. keys: these ones only. reset: everything that is not an
 * exception goes, then comes back from the vault. A secret cannot be compared: it is always sent again. A copy at another
 * place stays while a place of its key has no value to take over; `lost`: the vault has no copy of what is deleted.
 */
function steps(rows, { keys = null, reset = false } = {}) {
  const send = [], remove = [], fill = [], choose = [], describe = [];
  for (const r of rows.filter(x => (!keys || keys.includes(x.key)) && !x.kept)) {
    if (r.expected && !r.place) { describe.push(r.key); continue; }
    const wait = r.cells.some(c => c.state === 'choose' || (c.state === 'empty' && (!r.optional || c.there)));
    if (r.cells.some(c => c.state === 'choose')) choose.push(r.key);
    else if (r.cells.some(c => c.state === 'empty') && (!r.optional || r.cells.some(c => c.state === 'empty' && c.there))) fill.push(r.key);
    for (const c of r.cells) {
      const ref = { key: r.key, level: c.level, environment: c.environment, kind: c.kind };
      if (c.state === 'extra') { if (!r.expected || !wait) remove.push({ ...ref, lost: !r.inVault }); continue; }
      if (['choose', 'empty'].includes(c.state)) continue;
      if (reset || r.kind === 'secret' || c.state !== 'ok') send.push({ ...ref, env: c.env });
      if (reset && c.there && c.level !== 'organization') remove.push({ ...ref, lost: false });
    }
  }
  return { send, remove, fill, choose, describe };
}

/**
 * Fills the places a template does not give yet, from the pipelines: once, to be read and corrected; afterwards the template
 * decides. refs: { repo: refsOf() }; values: (repo, key) => { env: value }; unread: the repositories whose pipelines could
 * not be read, which go on receiving the shared keys. Returns the number of keys described.
 */
function describe(t, refs, values = () => ({}), unread = []) {
  let n = 0; const repos = Object.keys(refs), forge = Object.keys(environments.onForge());
  const place = (e, uses, vals) => {
    const out = uses.some(u => u.outsideEnvJob), inside = uses.some(u => u.inEnvJob), differ = new Set(forge.map(x => vals[x]).filter(v => v !== undefined)).size > 1;
    e.place = !uses.length ? 'vault' : out && inside && differ ? 'both' : out ? 'repository' : 'environment';
    const envs = (e.envs || forge).filter(x => forge.includes(x));
    if (['repository', 'both'].includes(e.place) && (differ || envs.length > 1)) e.from = e.place === 'both' ? envs[0] : envs.at(-1);
    n++;
  };
  for (const [key, e] of Object.entries(t.shared)) if (!e.place) {
    const readers = repos.filter(r => refs[r][key] && !t.repos[r]?.[key]), dep = readers.filter(r => refs[r][key].dependabot);
    place(e, readers.map(r => refs[r][key]), readers.length ? values(readers[0], key) : {});
    if (readers.length) e.repos = [...readers, ...unread].sort(); if (dep.length && e.secret) e.dependabot = dep.length === readers.length ? true : dep;
  }
  for (const [repo, m] of Object.entries(t.repos)) for (const [key, e] of Object.entries(m)) if (!e.place && refs[repo]) {
    const u = refs[repo][key]; place(e, u ? [u] : [], values(repo, key)); if (u?.dependabot && e.secret) e.dependabot = true;
  }
  if (!t.keep) t.keep = { ...KEEP };
  return n;
}

module.exports = { FILE, PLACES, KEEP, read, check, governs, expected, keptBy, placesOf, plan, review, steps, describe };
