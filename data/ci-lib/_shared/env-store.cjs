/**
 * The installed environment of a project (its node_modules folders), kept from one pipeline to the next.
 *   env-store.cjs restore [--exact]     puts back the environment of this lock file (prints "exact"), or, without --exact,
 *                                       the last one of the same project to update from (prints "near"); else "none"
 *   env-store.cjs save                  keeps the installed environment for this lock file
 *   env-store.cjs restore-as <name>     the environment kept under a name, package.json and its lock included ("exact" | "none")
 *   env-store.cjs save-as <name>
 * The key is the content: package-lock.json, the dependencies of package.json, .npmrc, the major version of Node.js, the
 * system. Two pipelines with the same key have the same installation. An archive is written aside, then renamed: a
 * pipeline that stops half-way, or two at once, never leave a broken one. Any problem means "none": the project is
 * installed as if nothing had been kept.
 */
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { spawnSync } = require('node:child_process');

const env = process.env;
const store = env.CORRAL_ENV_STORE;
const say = (s) => process.stderr.write(`${s}\n`);
const answer = (s) => process.stdout.write(`${s}\n`);
const sha = (...parts) => createHash('sha256').update(parts.join('\0')).digest('hex').slice(0, 24);
const read = (f) => { try { return fs.readFileSync(f, 'utf8').replace(/\r\n/g, '\n'); } catch { return ''; } };

const where = path.relative(env.GITHUB_WORKSPACE || env.CI_PROJECT_DIR || process.cwd(), process.cwd()) || '.';
const libc = process.report?.getReport?.()?.header?.glibcVersionRuntime ? 'glibc' : 'other';
const platform = [process.platform, process.arch, libc, `node${process.versions.node.split('.')[0]}`].join('-');
const project = (env.GITHUB_REPOSITORY || env.CI_PROJECT_PATH || path.basename(process.cwd())).replace(/[^\w.-]+/g, '__');
const home = store ? path.join(store, project, `${platform}-${sha(where)}`) : '';
const KEEP = Math.max(1, Number(env.CORRAL_ENV_KEEP) || 4);
const DAYS = 30;

/** The key of the installation described by the files of the working folder. */
function keyOf() {
  let deps = '';
  try {
    const p = JSON.parse(read('package.json'));
    deps = JSON.stringify([p.dependencies, p.devDependencies, p.optionalDependencies, p.peerDependencies, p.overrides, p.workspaces, p.allowScripts]);
  } catch { /* an unreadable package.json: npm says so better than this script */ }
  return sha(platform, read('package-lock.json') || read('npm-shrinkwrap.json'), deps, read('.npmrc'), env.NODE_ENV || '');
}

/** The node_modules folders of the project and of its workspaces (never the ones inside another node_modules). */
function modules(dir = '.', depth = 4, out = []) {
  let entries = [];
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return out; }
  for (const e of entries) {
    if (!e.isDirectory() || e.name === '.git') continue;
    const rel = path.join(dir, e.name);
    if (e.name === 'node_modules') out.push(rel);
    else if (depth > 0) modules(rel, depth - 1, out);
  }
  return out;
}
const zstd = spawnSync('zstd', ['--version']).status === 0;
const EXT = zstd ? '.tar.zst' : '.tar.gz';
const tar = (args) => spawnSync('tar', ['-I', args[0].startsWith('-x') ? (zstd ? 'zstd -d' : 'gzip') : zstd ? 'zstd -T0 -3' : 'gzip -1', ...args], { stdio: ['ignore', 'ignore', 'inherit'] }).status === 0;
const clean = () => { for (const m of modules()) fs.rmSync(m, { recursive: true, force: true }); };

function unpack(file) {
  clean();
  if (tar(['-xf', file])) { const now = new Date(); try { fs.utimesSync(file, now, now); } catch { /* read-only store */ } return true; }
  clean();
  fs.rmSync(file, { force: true });
  return false;
}
function pack(name, extra = []) {
  const found = modules();
  if (!found.length) return false;
  fs.mkdirSync(home, { recursive: true });
  const target = path.join(home, name + EXT);
  if (fs.existsSync(target)) return true;
  const aside = path.join(home, `.${name}.${process.pid}.${Date.now()}`);
  if (!tar(['-cf', aside, ...found, ...extra.filter((f) => fs.existsSync(f))])) { fs.rmSync(aside, { force: true }); return false; }
  fs.renameSync(aside, target);
  prune();
  return true;
}
const list = (dir) => { try { return fs.readdirSync(dir).filter((f) => /\.tar\.(zst|gz)$/.test(f) && !f.startsWith('.')).map((f) => ({ f: path.join(dir, f), at: fs.statSync(path.join(dir, f)).mtimeMs })).sort((a, b) => b.at - a.at); } catch { return []; } };
/** The last ones used stay; the projects not built for a month, and the leftovers of a stopped pipeline, go. */
function prune() {
  for (const { f } of list(home).slice(KEEP)) fs.rmSync(f, { force: true });
  const old = Date.now() - DAYS * 86400000;
  for (const p of fs.readdirSync(store)) {
    let folders = [];
    try { folders = fs.readdirSync(path.join(store, p)); } catch { continue; }
    for (const s of folders) {
      const dir = path.join(store, p, s);
      const kept = list(dir);
      if (kept.length && kept[0].at < old) fs.rmSync(dir, { recursive: true, force: true });
      else for (const f of fs.readdirSync(dir).filter((x) => x.startsWith('.'))) { try { if (fs.statSync(path.join(dir, f)).mtimeMs < Date.now() - 7200000) fs.rmSync(path.join(dir, f), { force: true }); } catch { /* gone already */ } }
    }
  }
}

function main() {
  const [command, arg] = process.argv.slice(2);
  if (!store) return answer('none');
  const at = Date.now();
  const took = () => `${((Date.now() - at) / 1000).toFixed(1)} s`;
  const named = (n) => `as-${sha(String(n))}`;
  if (command === 'save') { if (pack(keyOf())) say(`environment kept (${took()}, ${platform})`); return undefined; }
  if (command === 'save-as') { if (pack(named(arg), ['package.json', 'package-lock.json'])) say(`updated environment kept (${took()})`); return undefined; }
  const exact = path.join(home, (command === 'restore-as' ? named(arg) : keyOf()) + EXT);
  if (fs.existsSync(exact) && unpack(exact)) { say(`environment put back from the store in ${took()}: same lock file, same Node.js, nothing to install`); return answer('exact'); }
  if (command === 'restore' && arg !== '--exact') {
    // "as-" archives hold package.json too: never a starting point, they would replace the files of the commit
    const near = list(home).find((x) => !path.basename(x.f).startsWith('as-') && x.f.endsWith(EXT));
    if (near && unpack(near.f)) { say(`last environment of the project put back in ${took()}: only what changed is installed`); return answer('near'); }
  }
  return answer('none');
}
try { main(); } catch (e) { say(`environment store left aside: ${e.message}`); answer('none'); }
