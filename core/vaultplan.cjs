'use strict';
/**
 * Where each entry of the vault goes on GitHub, without mixing the levels:
 *  - environment (staging, production): read only by the jobs that declare `environment:` (the deliveries);
 *  - repository: read by every job, the checks and installs included (a token the pipeline needs to install, to read
 *    other repositories, to route runners): a key the workflows read outside an environment job goes there;
 *  - organization: shared by several repositories; asked for explicitly, and offered only where GitHub allows it
 *    (organization secrets and variables reach private repositories on paid plans only);
 *  - Gitea and Forgejo have no environments: the value of one is the key with its name after it (NPM_TOKEN__STAGING), which
 *    their pipeline reads first; `scopedKey` and `unscoped` go from one form to the other;
 *  - Dependabot: a separate store, read by Dependabot only (its updates and the checks of its pull requests); a secret
 *    named in .github/dependabot.yml goes there as well.
 * `refsOf` reads the workflows and dependabot.yml; `plan` decides from the entries of the vault and those references.
 */

const REF = /\$\{\{[^}]*?\b(secrets|vars)\.([A-Z][A-Z0-9_]*)/g;
// an `if:` is an expression without ${{ }}
const IF = /^\s*(?:- )?if:\s*(?!.*\$\{\{)(.+)$/;
/** The settings of the pipeline itself: optional, set on the forge when wanted, so never said to be missing from the vault. */
const OPTIONAL = /^(CORRAL_(RUNS_ON|PAGES_BRANCH|REGISTRY|KEEP_VERSIONS|UPDATE_TAGS|REVERIFY_TAGS|APPLY_FIXES)|REGISTRY_(USER|TOKEN))$/;

// `(secrets[format('X__{0}', …)] || secrets.X)` and `(secrets.X__STAGING || secrets.X)` are one reference: X
const plainRefs = line => line.replace(/\b(?:secrets|vars)(?:\[format\('+[A-Z][A-Z0-9_]*__\{0\}'+,[^\]]*\]|\.[A-Z][A-Z0-9_]*__[A-Z0-9_]+) \|\| /g, '');
const SCOPED = /^([A-Z][A-Z0-9_]*?)__(STAGING|PRODUCTION)$/;
const scopedKey = (key, environment) => (environment ? key + '__' + environment.toUpperCase().replace(/[^A-Z0-9]+/g, '_') : key);
/** { key, environment } of a name as it is kept on Gitea and Forgejo. */
const unscoped = name => { const m = SCOPED.exec(name); return m ? { key: m[1], environment: m[2].toLowerCase() } : { key: name, environment: '' }; };

/** The secrets and variables the workflows read: { name: { kind, inEnvJob, outsideEnvJob } }, and those of dependabot.yml. */
function refsOf({ workflows = [], dependabot = '' } = {}) {
  const used = {};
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
      if (job && inJobs) { job.lines.push(line); if (/^ {4}environment:/.test(line) || /\b(?:secrets|vars)(?:\[format\('+[A-Z][A-Z0-9_]*__\{0\}|\.[A-Z][A-Z0-9_]*__(?:STAGING|PRODUCTION)\b)/.test(line)) job.env = true; continue; }
      jobs.push({ lines: [line], env: false });
    }
    for (const j of jobs) for (const l of j.lines) for (const m of [...plainRefs(l).matchAll(REF), ...(IF.exec(l)?.[1] || '').matchAll(/\b(secrets|vars)\.([A-Z][A-Z0-9_]*)/g)]) {
      const u = used[m[2]] ||= { kind: m[1] === 'secrets' ? 'secret' : 'variable', inEnvJob: false, outsideEnvJob: false, dependabot: false };
      if (j.env) u.inEnvJob = true; else u.outsideEnvJob = true;
    }
  }
  for (const m of String(dependabot || '').matchAll(REF)) {
    const u = used[m[2]] ||= { kind: 'secret', inEnvJob: false, outsideEnvJob: false, dependabot: false };
    u.dependabot = true;
  }
  delete used.GITHUB_TOKEN;
  return used;
}

const ENV_OF = { staging: 'staging', prod: 'production' };

/**
 * rows: the resolved entries for `env` ({ key, value, secret, origin }); others: { env: rows } of the other
 * environments (to see whether a value changes from one to the other); refs: refsOf().
 * Returns { entries: [{ key, secret, value, level, environment, dependabot, why }], missing: [{ key, kind, dependabot }] }.
 */
function plan({ rows = [], others = {}, refs = {}, env = 'prod' } = {}) {
  const environment = ENV_OF[env] || '';
  const valueIn = (e, key) => (others[e] || []).find(r => r.key === key)?.value;
  const entries = rows.map(r => {
    const ref = refs[r.key];
    const same = Object.keys(others).every(e => valueIn(e, r.key) === undefined || valueIn(e, r.key) === r.value);
    let level, why;
    if (!environment) { level = 'repository'; why = 'dev'; }
    else if (ref?.outsideEnvJob) { level = 'repository'; why = 'read outside the environment jobs'; }
    else if (ref?.inEnvJob) { level = 'environment'; why = 'read by the deliveries'; }
    else if (same) { level = 'repository'; why = 'same value in every environment'; }
    else { level = 'environment'; why = 'differs between environments'; }
    return { key: r.key, secret: !!r.secret || ref?.kind === 'secret', value: r.value, origin: r.origin, referenced: !!ref, level, environment: level === 'environment' ? environment : '', dependabot: !!ref?.dependabot && (!!r.secret || ref?.kind === 'secret'), why };
  });
  const have = new Set(rows.map(r => r.key));
  const missing = Object.entries(refs).filter(([k]) => !have.has(k) && !OPTIONAL.test(k)).map(([key, u]) => ({ key, kind: u.kind, dependabot: u.dependabot }));
  return { entries, missing };
}

/** Whether organization secrets and variables can reach this repository: public repository, or a paid plan. */
function orgLevelAllowed({ visibility, plan: orgPlan } = {}) {
  if (visibility === 'public') return true;
  return !!orgPlan && orgPlan !== 'free';
}

module.exports = { scopedKey, unscoped, refsOf, plan, orgLevelAllowed, ENV_OF };
