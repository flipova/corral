'use strict';
/**
 * The public version of Corral: the extension folder of the starter repository (`corral/`) and its release workflow,
 * read from the last commit (never the working tree, so nothing unsaved or ignored leaks), with the internal-only
 * parts removed. Two uses:
 *  - `exportTree` + `writeNew`: a new folder (scripts/export-public.mjs, the release workflow);
 *  - `exportTree` + `syncInto`: the clone of the public repository, then managed like any repository of the fleet.
 *    `.corral-public.json` lists what was exported: on the next sync, a file that left the export is removed, and a
 *    file the public repository owns (its site, its own documents) is never touched.
 */
const fs = require('node:fs/promises');
const path = require('node:path');
const { execFile } = require('node:child_process');

const SOURCE_FILES = new Set([
  '.vscodeignore', 'LICENSE', 'README.md', 'package.json', 'package.nls.json', 'package.nls.fr.json', 'extension.cjs', 'host.cjs', 'sidebar.cjs', 'scripts/export-public.mjs', 'scripts/icon-font.cjs', 'scripts/json-schemas.cjs', 'scripts/build-site.cjs', 'scripts/translate-badges.cjs',
]);
const SOURCE_TREE = /^(ci|core|data|docs|documentation|media|plugins|services|test)\/(?:[\w.-]+\/)*[\w.-]+\.(?:cjs|mjs|js|json|ya?ml|css|svg|md|png|woff|xml|xsd)$/;
// the public repository has one workflow, release.yml, generated from its ci/ci.yml: no workflow of the starter goes there
const WORKFLOW = null;
const MANIFEST = '.corral-public.json';
const INTERNAL = [/^data\/ci-lib\/strix\//, /(^|\/)[^/]*-internal[^/]*$/i];

const run = (cwd, args, encoding = 'utf8') => new Promise((resolve, reject) => execFile('git', args, { cwd, encoding, maxBuffer: 256 * 1024 * 1024, windowsHide: true }, (e, out, err) => (e ? reject(Object.assign(e, { stderr: err })) : resolve(out))));

/** Removes what stays internal from a file's content. */
function scrub(file, content) {
  if (file === 'services/ci/steps.mjs') return Buffer.from(String(content).replace(/^\s*\{ id: 'pentest',.*\r?\n/m, '\n'));
  return content;
}

/**
 * The public files from HEAD of the git repository at `root`, the extension living in `prefix` (e.g. "corral").
 * Returns { files: Map(path → Buffer), version, commit }.
 */
async function exportTree(root, prefix = 'corral', { working = false } = {}) {
  const pre = prefix ? prefix.replace(/\/$/, '') + '/' : '';
  // HEAD (default): what is committed. working: the files of the working tree git does not ignore (tracked or new),
  // for a starter whose last changes are not committed yet; ignored files (secrets, outputs) never leave.
  const listing = working
    ? (await run(root, ['ls-files', '-z', '--cached', '--others', '--exclude-standard', '--', pre || '.'])).split('\0').filter(Boolean).map(name => ({ name }))
    : (await run(root, ['ls-tree', '-r', '-z', 'HEAD'])).split('\0').filter(Boolean).map(record => { const tab = record.indexOf('\t'); const [mode, type, object] = record.slice(0, tab).split(' '); return { name: record.slice(tab + 1), mode, type, object }; });
  const objects = new Map();
  for (const e of listing) {
    const name = e.name;
    const local = name === WORKFLOW ? name : pre && name.startsWith(pre) ? name.slice(pre.length) : !pre ? name : '';
    if (!local) continue;
    if (local !== WORKFLOW && !SOURCE_FILES.has(local) && !SOURCE_TREE.test(local)) continue;
    if (local.split('/').some(x => x.startsWith('.')) && ![WORKFLOW, '.vscodeignore'].includes(local)) continue;
    if (INTERNAL.some(r => r.test(local))) continue;
    if (working) { const st = await fs.lstat(path.join(root, name)).catch(() => null); if (!st) continue; if (!st.isFile()) throw Error('Expected a regular source file: ' + local); objects.set(local, name); continue; }
    if (e.type !== 'blob' || !['100644', '100755'].includes(e.mode)) throw Error('Expected a regular source file: ' + local);
    objects.set(local, e.object);
  }
  const missing = [...SOURCE_FILES].filter(f => f !== 'scripts/icon-font.cjs' && !objects.has(f));
  if (missing.length) {
    const present = [];
    for (const f of missing) if (await fs.stat(path.join(root, pre + f)).catch(() => null)) present.push(pre + f);
    throw Object.assign(Error((working ? 'Missing release file: ' : 'Not in the last commit: ') + missing.map(f => pre + f).join(', ') + (present.length && !working ? ' (they exist in the working tree: commit them, or export the working tree)' : '')), { code: 'UNCOMMITTED', missing: missing.map(f => pre + f), present });
  }
  const files = new Map();
  for (const [file, object] of objects) files.set(file, scrub(file, working ? await fs.readFile(path.join(root, object)) : await run(root, ['cat-file', 'blob', object], 'buffer')));
  const version = JSON.parse(files.get('package.json').toString('utf8')).version;
  const commit = (await run(root, ['rev-parse', '--short', 'HEAD'])).trim() + (working ? '+working' : '');
  return { files, version, commit };
}

/** Writes the export into a folder that must not exist yet. */
async function writeNew(output, files) {
  await fs.mkdir(output);
  try {
    for (const [file, content] of files) {
      const target = path.join(output, ...file.split('/'));
      await fs.mkdir(path.dirname(target), { recursive: true });
      await fs.writeFile(target, content, { flag: 'wx' });
    }
  } catch (e) { await fs.rm(output, { recursive: true, force: true }); throw e; }
}

/** What a sync would change in `target`: { add, update, remove, same } (relative paths). */
async function plan(target, files) {
  const previous = await fs.readFile(path.join(target, MANIFEST), 'utf8').then(JSON.parse).catch(() => ({ files: [] }));
  const out = { add: [], update: [], remove: [], same: [] };
  for (const [file, content] of files) {
    const current = await fs.readFile(path.join(target, ...file.split('/'))).catch(() => null);
    if (current === null) out.add.push(file);
    else if (Buffer.compare(current, content)) out.update.push(file);
    else out.same.push(file);
  }
  for (const file of previous.files || []) if (!files.has(file) && file !== MANIFEST) out.remove.push(file);
  return out;
}

/** Brings the clone `target` to the export. Never touches .git, nor files it did not export. */
async function syncInto(target, exported) {
  if (!await fs.stat(path.join(target, '.git')).catch(() => null)) throw Error('Not a git clone: ' + target);
  const p = await plan(target, exported.files);
  for (const file of [...p.add, ...p.update]) {
    if (file.split('/')[0] === '.git') continue;
    const dest = path.join(target, ...file.split('/'));
    await fs.mkdir(path.dirname(dest), { recursive: true });
    await fs.writeFile(dest, exported.files.get(file));
  }
  for (const file of p.remove) {
    if (file.split('/')[0] === '.git') continue;
    await fs.rm(path.join(target, ...file.split('/')), { force: true });
    let dir = path.dirname(path.join(target, ...file.split('/')));
    while (dir.startsWith(target + path.sep) && !(await fs.readdir(dir).catch(() => ['x'])).length) { await fs.rmdir(dir).catch(() => undefined); dir = path.dirname(dir); }
  }
  await fs.writeFile(path.join(target, MANIFEST), JSON.stringify({ about: 'Files written by Corral (public export). Others belong to this repository.', version: exported.version, commit: exported.commit, files: [...exported.files.keys()].sort() }, null, 2) + '\n');
  return p;
}

module.exports = { exportTree, writeNew, plan, syncInto, MANIFEST, SOURCE_TREE, SOURCE_FILES, WORKFLOW };
