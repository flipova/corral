/**
 * Brings the dependencies whose name matches a pattern (default ^@flipova/) to the version published for the release
 * channel of the run, right after the install: no more hand edits of package.json to take a new release of a library.
 *
 * The channel of the run: the one of the version tag being released (-alpha, -beta, -rc, else latest); on a branch or a
 * pull request, UPD_BRANCHES ("main=latest dev=beta feat/*=alpha", the base branch for a pull request), else latest.
 * UPD_CHANNEL forces it (alpha, beta, rc, latest), "off" ignores channels.
 *
 * What a package takes, the last matching rule of UPD_TAGS winning, else UPD_TAG:
 *   channel             the highest version published for the channel of the run or a more stable one (the default)
 *   rc+  beta+  alpha+  the same, from a channel of your choice whatever the run
 *   rc, latest, next…   that dist-tag, exactly
 *   1.4.2, ^1.4         that version or range
 *   keep                the version of the lock file
 * A rule is <package>[:<channel>]=<what>; <package> may hold * and be left out:
 *   @flipova/backend=rc   @flipova/backend:latest=latest   :alpha=alpha+   @flipova/*:beta=beta+
 *
 * Nothing is installed for a package already at its version: the registry is only asked for its dist-tags. Kept as they are
 * when UPD_KEEP is true or when the last commit message (the title of a pull request) holds [keep versions], and on
 * the pull request of an update bot. Never
 * blocks: on a refusal package.json and the lock are put back and the installed versions stay.
 */
const { execFile, execFileSync, spawnSync } = require('node:child_process');
const fs = require('node:fs');

const env = process.env;
const RANKS = ['alpha', 'beta', 'rc', 'latest'];
const log = (s) => process.stdout.write(`${s}\n`);
const summary = (s) => env.GITHUB_STEP_SUMMARY && fs.appendFileSync(env.GITHUB_STEP_SUMMARY, `${s}\n`);
const warn = (s) => log(env.GITHUB_ACTIONS ? `::warning::${s}` : `WARNING: ${s}`);
const read = (f) => (fs.existsSync(f) ? fs.readFileSync(f) : null);
const glob = (p) => new RegExp(`^${p.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*')}$`);

/** What the author wrote: the last commit message and, for a pull request (checked out as a merge), its title. */
function message() {
  let text = '';
  try { text = execFileSync('git', ['log', '-1', '--format=%B'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }); } catch { /* no git */ }
  try { text += `\n${JSON.parse(fs.readFileSync(env.GITHUB_EVENT_PATH, 'utf8')).pull_request.title}`; } catch { /* not a pull request */ }
  return text;
}
const channelOf = (version) => /-(alpha|beta|rc)\b/.exec(version)?.[1] || 'latest';
function runChannel() {
  const forced = String(env.UPD_CHANNEL || 'auto').trim();
  if (forced === 'off') return 'latest';
  if (RANKS.includes(forced)) return forced;
  const tag = env.GITHUB_REF_TYPE === 'tag' ? env.GITHUB_REF_NAME : env.CI_COMMIT_TAG;
  if (tag) return channelOf(tag);
  const branch = env.GITHUB_BASE_REF || env.GITHUB_REF_NAME || env.CI_MERGE_REQUEST_TARGET_BRANCH_NAME || env.CI_COMMIT_REF_NAME || '';
  for (const rule of String(env.UPD_BRANCHES || '').split(/[\s,]+/).filter((x) => x.includes('='))) {
    const [b, c] = [rule.slice(0, rule.lastIndexOf('=')), rule.slice(rule.lastIndexOf('=') + 1)];
    if (glob(b).test(branch) && RANKS.includes(c)) return c;
  }
  return 'latest';
}
/** Semantic order; undefined versions first. */
function compare(a, b) {
  const p = (v) => { const [core, pre] = String(v).split('+')[0].split(/-(.*)/); return [core.split('.').map(Number), pre ? pre.split('.') : null]; };
  const [[x, xp], [y, yp]] = [p(a), p(b)];
  for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) - (y[i] || 0);
  if (!xp || !yp) return xp ? -1 : yp ? 1 : 0;
  for (let i = 0; i < Math.max(xp.length, yp.length); i++) {
    if (xp[i] === undefined) return -1;
    if (yp[i] === undefined) return 1;
    if (xp[i] === yp[i]) continue;
    const [n, m] = [/^\d+$/.test(xp[i]), /^\d+$/.test(yp[i])];
    if (n && m) return Number(xp[i]) - Number(yp[i]);
    if (n !== m) return n ? -1 : 1;
    return xp[i] < yp[i] ? -1 : 1;
  }
  return 0;
}
function rulesOf(text) {
  return String(text || '').split(/[\s,]+/).filter((x) => x.includes('=')).map((x) => {
    const at = x.lastIndexOf('=');
    const m = /^(.*?)(?::(alpha|beta|rc|latest))?$/.exec(x.slice(0, at));
    return { name: glob(m[1] || '*'), channel: m[2] || '', what: x.slice(at + 1) };
  }).filter((r) => r.what);
}
const wantOf = (name, channel, rules) => rules.filter((r) => r.name.test(name) && (!r.channel || r.channel === channel)).pop()?.what || env.UPD_TAG || 'channel';
/** The version asked for among the dist-tags; a version or a range is given back as it is; null: nothing published for it. */
function pick(want, channel, tags) {
  const from = want === 'channel' ? channel : /^(alpha|beta|rc|latest)\+$/.exec(want)?.[1];
  if (from) return RANKS.slice(RANKS.indexOf(from)).map((t) => tags[t]).filter(Boolean).sort(compare).pop() || null;
  if (/^[\^~<>=]?\s*\d/.test(want)) return want;
  return tags[want] || null;
}
const tagsOf = (name) => new Promise((resolve) => execFile('npm', ['view', name, 'dist-tags', '--json'], { encoding: 'utf8', timeout: 60000 }, (e, out, err) => {
  if (e) return resolve({ refused: /E401|E403|403 Forbidden|401 Unauthorized/.test(err + out) ? 'token' : 'registry' });
  try { return resolve({ tags: [].concat(JSON.parse(out))[0] || {} }); } catch { return resolve({ refused: 'registry' }); }
}));
/** The installed version of a package. */
const installed = (n) => { try { return JSON.parse(fs.readFileSync(`node_modules/${n}/package.json`, 'utf8')).version; } catch { return ''; } };
const kept = (...args) => { if (!env.CORRAL_ENV_STORE || !env.CORRAL_ENV_TOOL) return 'none'; const r = spawnSync('node', [env.CORRAL_ENV_TOOL, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] }); return String(r.stdout).trim(); };

async function main() {
  if (String(env.UPD_KEEP).toLowerCase() === 'true') return log('versions kept (keep: true / CORRAL_KEEP_VERSIONS)');
  if (/\[keep[ -]versions\]/i.test(message())) return log('versions kept ([keep versions])');
  // a pull request of an update bot is checked with the lock it proposes: nothing else moves with it
  if (/^(dependabot|renovate)\//.test(env.GITHUB_HEAD_REF || env.CI_MERGE_REQUEST_SOURCE_BRANCH_NAME || '')) return log('versions kept (pull request of an update bot)');
  let re;
  try { re = new RegExp(env.UPD_PATTERN || '^@flipova/'); } catch { return warn(`pattern is not a regular expression: ${env.UPD_PATTERN}`); }
  const channel = runChannel();
  const rules = rulesOf(env.UPD_TAGS);
  const pkg = JSON.parse(fs.readFileSync('package.json', 'utf8'));
  const found = [];
  const gitDeps = [];
  for (const [field, flag] of [['dependencies', '--save-prod'], ['devDependencies', '--save-dev'], ['optionalDependencies', '--save-optional']])
    for (const [name, range] of Object.entries(pkg[field] || {})) {
      if (!re.test(name) || name === pkg.name || /^(file:|link:|workspace:)/.test(String(range))) continue;
      // a git URL (git+https://…#main): npm update takes the last commit of its branch; a registry range: the channel
      if (/^(git\+|git:|github:|https?:)/.test(String(range))) gitDeps.push(name);
      else found.push({ name, field, flag, range: String(range), want: wantOf(name, channel, rules), before: installed(name) });
    }
  if (!found.length && !gitDeps.length) return log(`no dependency matches ${re}`);
  log(`channel of this run: ${channel}`);
  const refused = [];
  const todo = [];
  await Promise.all(found.map(async (p) => {
    if (p.want === 'keep') return log(`${p.name}: ${p.before} (kept)`);
    if (/^\d+\.\d+\.\d+/.test(p.want)) { if (p.want !== p.before) todo.push({ ...p, target: p.want }); return undefined; }
    const r = await tagsOf(p.name);
    if (r.refused) { refused.push({ ...p, why: r.refused }); return undefined; }
    const target = pick(p.want, channel, r.tags);
    if (!target) return warn(`${p.name}: nothing published under ${p.want} (${Object.entries(r.tags).map(([k, v]) => `${k} ${v}`).join(', ') || 'no dist-tag'}): ${p.before || 'the lock'} kept`);
    if (target === p.before) return log(`${p.name}: ${p.before}, up to date (${p.want})`);
    todo.push({ ...p, target });
    return undefined;
  }));
  todo.sort((a, b) => a.name.localeCompare(b.name));
  const files = () => ({ pkg: read('package.json'), lock: read('package-lock.json') });
  const back = (s) => { fs.writeFileSync('package.json', s.pkg); if (s.lock) fs.writeFileSync('package-lock.json', s.lock); };
  const npm = (args) => { log(`npm ${args.join(' ')}`); const r = spawnSync('npm', [...args, '--no-audit', '--no-fund'], { encoding: 'utf8' }); process.stdout.write(r.stdout || ''); process.stderr.write(r.stderr || ''); return r; };
  let touched = false; // an install was refused half-way: node_modules is brought back in step with the lock
  if (todo.length) {
    const start = files();
    const id = `update ${todo.map((p) => `${p.name}@${p.target}`).join(' ')} ${require('node:crypto').createHash('sha256').update(start.pkg).update(start.lock || '').digest('hex')}`;
    if (!todo.every((p) => /^\d+\.\d+\.\d+/.test(p.target)) || kept('restore-as', id) !== 'exact') {
      // together first (one resolution of the tree), then one by one when npm refuses: one package never holds back the others
      const group = (flag) => todo.filter((p) => p.flag === flag);
      let ok = true;
      for (const flag of ['--save-prod', '--save-dev', '--save-optional']) if (ok && group(flag).length) ok = npm(['install', flag, ...group(flag).map((p) => `${p.name}@${p.target}`)]).status === 0;
      if (!ok) {
        back(start); touched = true;
        for (const p of todo) {
          const s = files();
          const r = npm(['install', p.flag, `${p.name}@${p.target}`]);
          if (r.status !== 0) { back(s); refused.push({ ...p, why: /E401|E403|403 Forbidden/.test(String(r.stderr) + String(r.stdout)) ? 'token' : 'conflict' }); } else touched = false;
        }
      }
      if (!refused.some((r) => todo.some((p) => p.name === r.name)) && todo.every((p) => /^\d+\.\d+\.\d+/.test(p.target))) kept('save-as', id);
    }
  }
  if (gitDeps.length) {
    const s = files();
    if (npm(['update', ...gitDeps]).status !== 0) { back(s); touched = true; refused.push(...gitDeps.map((name) => ({ name, why: 'conflict' }))); }
  }
  if (touched) spawnSync('npm', ['install', '--no-audit', '--no-fund', '--prefer-offline'], { stdio: 'inherit' });
  if (refused.length) {
    warn(`not updated (${[...new Set(refused.map((r) => r.why))].join(', ')}), installed version kept: ${refused.map((r) => `${r.name} ${installed(r.name)}`).join(', ')}`);
    if (refused.some((r) => r.why === 'token')) warn('the registry refused the token (403): give the workflow a token that reads the packages of the organization (secret CORRAL_PACKAGES_TOKEN with read:packages, shared in the vault), or let each package grant this repository read access (package settings, Manage Actions access)');
  }
  const changed = found.map((p) => ({ ...p, after: installed(p.name) })).filter((p) => p.after !== p.before);
  if (!changed.length) return log(`${found.length + gitDeps.length - refused.length} of ${found.length + gitDeps.length} package(s) matching ${re} checked: no change`);
  summary(`### Dependencies updated (${re}, channel ${channel})\n`);
  for (const p of changed) { log(`${p.name}: ${p.before || '·'} -> ${p.after} (${p.want})`); summary(`- \`${p.name}\` ${p.before || '·'} → ${p.after} (${p.want})`); }
  return undefined;
}
main().catch((e) => warn(`dependency update skipped: ${e.message}`));
