'use strict';
/**
 * Where each entry of the vault goes on GitHub, without mixing the levels:
 *  - environment (staging, production): read only by the jobs that declare `environment:` (the deliveries);
 *  - repository: read by every job, the checks and installs included (a token the pipeline needs to install, to read
 *    other repositories, to route runners): a key the workflows read outside an environment job goes there;
 *  - organization (group on GitLab): shared by several repositories; asked for explicitly, and offered only where GitHub allows it
 *    (organization secrets and variables reach private repositories on paid plans only);
 *  - Gitea and Forgejo have no environments: the value of one is the key with its name after it (NPM_TOKEN__STAGING), which
 *    their pipeline reads first; `scopedKey` and `unscoped` go from one form to the other;
 *  - Dependabot: a separate store, read by Dependabot only (its updates and the checks of its pull requests); a secret
 *    named in .github/dependabot.yml goes there as well, and so do the tokens the checks install with.
 * The place of a key comes from who reads it, not from its values nor from the environment being published, so that it
 * stays the same from one publication to the next. A choice of the person comes first (corral.vault-places.json, `pins`).
 * Two values for a place that holds one (staging and production, read by the checks) are a conflict: nothing is sent
 * there before the choice, instead of each publication replacing the value of the other.
 * `refsOf` reads the workflows and dependabot.yml; `plan` decides from the entries of the vault and those references.
 */

const environments = require('./environments.cjs');

const REF = /\b(secrets|vars)\.([A-Z][A-Z0-9_]*)/g;
/** Every key of every expression: one may read several (`vars.A || vars.B`). */
const refsIn = text => [...String(text).matchAll(/\$\{\{([^}]*)/g)].flatMap(m => [...m[1].matchAll(REF)]);
// an `if:` is an expression without ${{ }}
const IF = /^\s*(?:- )?if:\s*(?!.*\$\{\{)(.+)$/;
/** The settings of the pipeline itself: optional, set on the forge when wanted, so never said to be missing from the vault. */
const OPTIONAL = /^(CORRAL_(RUNS_ON|TRAIN_RUNS_ON|PAGES_BRANCH|REGISTRY|KEEP_VERSIONS|UPDATE_TAGS|REVERIFY_TAGS|APPLY_FIXES)|REGISTRY_(USER|TOKEN))$/;

// `(secrets[format('X__{0}', …)] || secrets.X)` and `(secrets.X__STAGING || secrets.X)` are one reference: X
const plainRefs = line => line.replace(/\b(?:secrets|vars)(?:\[format\('+[A-Z][A-Z0-9_]*__\{0\}'+,[^\]]*\]|\.[A-Z][A-Z0-9_]*__[A-Z0-9_]+) \|\| /g, '');
const scopedKey = (key, environment) => (environment ? key + environments.suffix(environment) : key);
/** { key, environment } of a name as it is kept on Gitea and Forgejo. */
const unscoped = name => { const environment = Object.values(environments.onForge()).find(e => name.length > environments.suffix(e).length && name.endsWith(environments.suffix(e))); return environment ? { key: name.slice(0, -environments.suffix(environment).length), environment } : { key: name, environment: '' }; };
/**
 * The lines of a job, each with `early`: what the forge reads to choose the machine and to start the job, before its
 * environment is open. A key of the environment is empty there (`runs-on: ${{ fromJSON(vars.RUNS_ON) }}`).
 */
const EARLY = /^ {4}(runs-on|if|strategy|concurrency|environment|timeout-minutes|continue-on-error|name):/;
function placed(lines) { let early = false; return lines.map(text => { if (/^ {4}[\w-]+:/.test(text)) early = EARLY.test(text); return { text, early }; }); }

/** The secrets a workflow installs the dependencies with: the token of ci/lib/git-auth, `packages-token` of the installs. */
function installKeys(text) {
  const keys = new Set(); let auth = -1;
  for (const line of String(text || '').split(/\r?\n/)) {
    if (!line.trim()) continue;
    const indent = line.search(/\S/);
    if (/^\s*(?:- )?uses:.*\/git-auth\b/.test(line)) auth = line.indexOf('uses:'); else if (auth >= 0 && indent < auth) auth = -1;
    if (/^\s*packages-token:/.test(line) || (auth >= 0 && /^\s*token:/.test(line))) for (const m of refsIn(plainRefs(line))) if (m[1] === 'secrets' && m[2] !== 'GITHUB_TOKEN') keys.add(m[2]);
  }
  return [...keys];
}

/** The secrets and variables the workflows read: { name: { kind, inEnvJob, outsideEnvJob } }, and those of dependabot.yml. */
function refsOf({ workflows = [], dependabot = '' } = {}) {
  const used = {}, ends = Object.values(environments.onForge()).map(environments.suffix), own = new RegExp('\\b(?:secrets|vars)\\.[A-Z][A-Z0-9_]*?(?:' + ends.join('|') + ')\\b');
  for (const text of workflows) {
    const lines = String(text || '').split(/\r?\n/);
    // jobs: two-space keys under `jobs:`; a job reads its environment from an `environment:` line of its own block
    let inJobs = false, job = null;
    const jobs = [];
    for (const line of lines) {
      if (/^jobs:\s*$/.test(line)) { inJobs = true; continue; }
      if (inJobs && /^\S/.test(line)) inJobs = false;
      const head = inJobs && /^ {2}([\w-]+):\s*$/.exec(line);
      if (head) { job = { lines: [], env: false }; jobs.push(job); continue; }
      if (job && inJobs) { job.lines.push(line); if (/^ {4}environment:/.test(line) || /\b(?:secrets|vars)\[format\('+[A-Z][A-Z0-9_]*__\{0\}/.test(line) || own.test(line)) job.env = true; continue; }
      jobs.push({ lines: [line], env: false });
    }
    for (const j of jobs) for (const l of placed(j.lines)) for (const m of [...refsIn(plainRefs(l.text)), ...(IF.exec(l.text)?.[1] || '').matchAll(REF)]) {
      const u = used[m[2]] ||= { kind: m[1] === 'secrets' ? 'secret' : 'variable', inEnvJob: false, outsideEnvJob: false, dependabot: false };
      if (j.env && !l.early) u.inEnvJob = true; else u.outsideEnvJob = true;
    }
  }
  // the checks of a pull request of Dependabot read its store only: what they install with goes there too, never more (a new
  // version of a dependency runs in these jobs: a key of a delivery has no place there)
  if (String(dependabot).trim()) for (const text of workflows.filter(x => /^\s{2,}pull_request\b/m.test(String(x || ''))))
    for (const key of installKeys(text)) if (used[key]) used[key].dependabot = true;
  for (const m of refsIn(dependabot || '')) {
    const u = used[m[2]] ||= { kind: 'secret', inEnvJob: false, outsideEnvJob: false, dependabot: false };
    u.dependabot = true;
  }
  delete used.GITHUB_TOKEN;
  return used;
}

/** Whether the workflows name every key they take; not with `secrets: inherit`, toJSON(secrets) or a computed name. */
const namesAll = workflows => workflows.some(x => String(x || '').trim()) && !workflows.some(x => /^\s*secrets:\s*inherit\b/m.test(x) || /toJSON\(\s*(?:secrets|vars)\s*\)/i.test(x) || /\b(?:secrets|vars)\[(?!\s*'|format\('+[A-Za-z_]\w*?__\{0\}')/.test(x));

/**
 * Where one key goes: { mode: repository | environment | both | organization, from, why }. `values`: { staging, prod… }
 * those that exist, one per environment of the forge; `from`: the environment whose value the one place gets, '' when any
 * does (the same), null when it must be chosen. `org`: the organization reaches this repository; `shared`: the value is
 * the one every repository shares.
 */
function placeOf({ values = {}, ref, kind = 'github', pin = {}, org = false, shared = true }) {
  const has = Object.keys(environments.onForge()).filter(e => values[e] !== undefined), differ = new Set(has.map(e => values[e])).size > 1;
  let mode, why;
  // the choice waits at the repository, and moves by itself the day the organization can be used
  if (pin.place === 'organization') { mode = org && shared ? 'organization' : 'repository'; why = org && shared ? 'your choice' : shared ? 'the organization is out of reach: plan of the forge' : 'this repository has a value of its own'; }
  else if (['repository', 'environment'].includes(pin.place)) { mode = pin.place; why = 'your choice'; }
  // GitLab names its variables like any other of the shell: who reads them cannot be told, the values decide
  else if (kind !== 'gitlab' && ref?.outsideEnvJob) { mode = ref.inEnvJob && differ ? 'both' : 'repository'; why = mode === 'both' ? 'read by the checks and by the deliveries' : 'read outside the environment jobs'; }
  else if (kind !== 'gitlab' && ref?.inEnvJob) { mode = 'environment'; why = 'read by the deliveries'; }
  else if (differ) { mode = 'environment'; why = 'differs between environments'; }
  else if (has.length === 1) { mode = 'environment'; why = 'in one environment only'; }
  else { mode = 'repository'; why = has.length ? 'same value in every environment' : 'dev'; }
  const from = mode === 'environment' ? '' : pin.from && (values[pin.from] !== undefined || pin.from === 'dev') ? pin.from : differ ? null : '';
  return { mode, from, why };
}

/**
 * rows: the resolved entries for `env` ({ key, value, secret, origin }); others: { env: rows } of the other
 * environments; refs: refsOf(); kind: the forge; pins: { KEY: { place, from } }, the choices of the person.
 * Returns { entries: [{ key, secret, value, level, environment, dependabot, why }], missing: [{ key, kind, dependabot }],
 *   conflicts: [{ key, secret, referenced, envs }] (two values for the one place of the repository), held: [{ key, from }] (the
 *   repository has the value of another environment) }. A key read by the checks and by the deliveries with a value per
 * environment has two entries.
 */
function plan({ rows = [], others = {}, refs = {}, env = 'prod', kind = 'github', pins = {}, org = false } = {}) {
  const environment = environments.onForge()[env] || '';
  const valueIn = (e, r) => (e === env ? r.value : (others[e] || []).find(x => x.key === r.key)?.value);
  const entries = [], conflicts = [], held = [];
  for (const r of rows) {
    const ref = refs[r.key], secret = !!r.secret || ref?.kind === 'secret';
    const values = Object.fromEntries(Object.keys(environments.onForge()).map(e => [e, valueIn(e, r)]).filter(([, v]) => v !== undefined));
    const { mode, from, why } = placeOf({ values, ref, kind, pin: pins[r.key], org, shared: r.origin !== 'repo' });
    const push = level => entries.push({ key: r.key, secret, value: r.value, origin: r.origin, referenced: !!ref, level, environment: level === 'environment' ? environment : '', dependabot: level === (mode === 'both' ? 'repository' : mode) && !!ref?.dependabot && secret, why });
    if (['environment', 'both'].includes(mode) && environment) push('environment');
    if (mode === 'environment') { if (!environment) held.push({ key: r.key, from: '' }); continue; }
    if (from === null) conflicts.push({ key: r.key, secret, referenced: !!ref, envs: Object.keys(values) });
    // the value of development only when nothing else is there, or on purpose
    else if (from === env || (!from && (environment || !Object.keys(values).length || Object.values(values).includes(r.value)))) push(mode === 'organization' ? 'organization' : 'repository');
    else held.push({ key: r.key, from: from || Object.keys(values).join(', ') });
  }
  const have = new Set(rows.map(r => r.key));
  const missing = Object.entries(refs).filter(([k]) => !have.has(k) && !OPTIONAL.test(k)).map(([key, u]) => ({ key, kind: u.kind, dependabot: u.dependabot }));
  return { entries, missing, conflicts, held };
}

/**
 * The copies left behind by a key that changed place, once every place it goes to has it: no job reads them, or they
 * hide the right value. found: the keys of the forge (ciKeys); plans: those of every environment of the forge; `sure`: the
 * workflows name every key they take. Never the organization, never a key whose place is still to choose.
 */
function leftovers({ keys, found = [], plans = [], kind = 'github', sure = false }) {
  const id = x => [x.level, x.environment || ''].join(':'), out = [];
  for (const key of new Set(keys)) {
    if (plans.some(p => p.conflicts.some(c => c.key === key))) continue;
    const mine = plans.flatMap(p => p.entries).filter(e => e.key === key); if (!mine.length) continue;
    const want = new Set(mine.map(id)), nature = mine[0].secret ? 'secret' : 'variable', here = found.filter(f => f.key === key && f.kind === nature && ['repository', 'environment', 'organization'].includes(f.level));
    if (![...want].every(w => here.some(f => id(f) === w))) continue;
    for (const f of here) {
      if (want.has(id(f)) || f.level === 'organization') continue;
      // the repository copy may still serve a job nobody can see; an environment copy only hides the value just sent
      if (f.level === 'repository' ? kind !== 'gitlab' && sure && mine.every(e => e.referenced) : Object.values(environments.onForge()).includes(f.environment)) out.push({ key, level: f.level, environment: f.environment || '', kind: nature });
    }
  }
  return out;
}

/** Whether organization secrets and variables can reach this repository: public repository, or a paid plan. */
function orgLevelAllowed({ visibility, plan: orgPlan } = {}) {
  if (visibility === 'public') return true;
  return !!orgPlan && orgPlan !== 'free';
}

/** The same for any forge, and why not: { allowed, why }. info: repoInfo (visibility, plan, owner: user | organization | ''). */
function orgReach(info = {}, kind = 'github') {
  if (info.owner === 'user') return { allowed: false, why: 'a user account has no organization' };
  if (kind !== 'github' || orgLevelAllowed(info)) return { allowed: true, why: '' };
  return { allowed: false, why: info.plan ? 'private repository on the free plan' : 'private repository, and the plan is not readable with this account' };
}

module.exports = { orgReach, scopedKey, unscoped, refsOf, namesAll, placeOf, plan, leftovers, orgLevelAllowed };
