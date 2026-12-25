'use strict';
/**
 * The public version of Corral: the extension folder of the starter repository (`corral/`) and its release workflow,
 * read from the last commit (never the working tree, so nothing unsaved or ignored leaks), with the internal-only
 * parts removed. Two uses:
 *  - `exportTree` + `writeNew`: a new folder (scripts/export-public.mjs, the release workflow);
 *  - `exportTree` + `syncInto`: the clone of the public repository, then managed like any repository of the fleet.
 *    `.corral-public.json` lists what was exported: on the next sync, a file that left the export is removed, and a
 *    file the public repository owns (its site, its own documents) is never touched.
 *  - `compare` + `applySide`: the two repositories brought level, whichever is ahead. The public one moves on its own (its
 *    pull requests, the version its release writes): exporting over it would undo that work. For each file, the last
 *    content both histories hold says which side changed since; both did: a three-way merge, or a conflict that is said.
 */
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { createHash } = require('node:crypto');
const { execFile, spawn } = require('node:child_process');

const SOURCE_FILES = new Set([
  '.vscodeignore', 'LICENSE', 'README.md', 'package.json', 'package.nls.json', 'package.nls.fr.json', 'extension.cjs', 'host.cjs', 'sidebar.cjs', 'scripts/export-public.mjs', 'scripts/icon-font.cjs', 'scripts/json-schemas.cjs', 'scripts/build-site.cjs', 'scripts/translate-badges.cjs',
]);
const SOURCE_TREE = /^(ci|core|data|docs|documentation|media|plugins|services|test)\/(?:[\w.-]+\/)*[\w.-]+\.(?:cjs|mjs|js|json|ya?ml|css|svg|md|png|woff|xml|xsd)$/;
// the public repository has one workflow, release.yml, generated from its ci/ci.yml: no workflow of the starter goes there
const WORKFLOW = null;
const MANIFEST = '.corral-public.json';
const INTERNAL = [/^data\/ci-lib\/strix\//, /(^|\/)[^/]*-internal[^/]*$/i];

const { compareVersions } = require('./repotools.cjs');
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

// ---- the two repositories level ------------------------------------------------------------------------------------

/** Files that differ on purpose between the two sides, or that carry the version: compared by content, not by object. */
const TRANSFORMED = new Set(['services/ci/steps.mjs', 'package.json']);
const exportable = file => (SOURCE_FILES.has(file) || SOURCE_TREE.test(file)) && !INTERNAL.some(r => r.test(file)) && !(file !== '.vscodeignore' && file.split('/').some(x => x.startsWith('.')));
const versionIn = text => /"version"\s*:\s*"([^"]*)"/.exec(String(text))?.[1] || '';
const withVersion = (text, v) => String(text).replace(/("version"\s*:\s*")[^"]*(")/, (_, a, b) => a + v + b);

/** The files of a commit under `prefix`: Map(path → object). */
async function treeOf(cwd, ref, pre) {
  const out = new Map();
  for (const r of (await run(cwd, ['ls-tree', '-r', '-z', ref])).split('\0').filter(Boolean)) {
    const tab = r.indexOf('\t'); const name = r.slice(tab + 1); const [mode, type, object] = r.slice(0, tab).split(' ');
    if (type === 'blob' && ['100644', '100755'].includes(mode) && name.startsWith(pre) && exportable(name.slice(pre.length))) out.set(name.slice(pre.length), object);
  }
  return out;
}

/** What each file has been: Map(path → [{ object ('' when absent), at }], the newest first). */
async function historyOf(cwd, ref, pre) {
  const out = new Map(); let at = 0;
  const log = await run(cwd, ['-c', 'core.quotePath=false', 'log', '-m', '--raw', '--no-abbrev', '--no-renames', '--format=@%ct', ref, '--', pre || '.']);
  for (const line of log.split('\n')) {
    if (line[0] === '@') { at = Number(line.slice(1)); continue; }
    const m = /^:\d+ \d+ (\w+) (\w+) \w\t(.*)$/.exec(line);
    if (!m || !m[3].startsWith(pre)) continue;
    const file = m[3].slice(pre.length);
    if (!exportable(file)) continue;
    if (!out.has(file)) out.set(file, []);
    out.get(file).push({ object: /^0+$/.test(m[2]) ? '' : m[2], at });
  }
  return out;
}

/** The contents of many objects in one git process: Map(object → Buffer). */
function readObjects(cwd, objects) {
  const list = [...new Set(objects)].filter(Boolean);
  if (!list.length) return Promise.resolve(new Map());
  return new Promise((resolve, reject) => {
    const child = spawn('git', ['cat-file', '--batch'], { cwd, windowsHide: true });
    const chunks = [];
    child.on('error', reject);
    child.stdin.on('error', () => {});
    child.stdout.on('data', d => chunks.push(d));
    child.on('close', () => {
      const all = Buffer.concat(chunks), out = new Map(); let i = 0;
      while (i < all.length) {
        const end = all.indexOf(10, i); if (end < 0) break;
        const [object, type, size] = all.subarray(i, end).toString().split(' ');
        if (type !== 'blob') return reject(Error('Object not readable in ' + cwd + ': ' + object));
        out.set(object, all.subarray(end + 1, end + 1 + Number(size))); i = end + 2 + Number(size);
      }
      resolve(out);
    });
    child.stdin.end(list.join('\n') + '\n');
  });
}

/** git merge-file on three contents: the merged content, or null when the same lines changed on both sides. */
async function mergeThree(ours, base, theirs) {
  if ([ours, base, theirs].some(x => x.includes(0))) return null;
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'corral-merge-'));
  try {
    const names = ['ours', 'base', 'theirs'];
    await Promise.all([ours, base, theirs].map((x, i) => fs.writeFile(path.join(dir, names[i]), x)));
    return await run(dir, ['merge-file', '-p', ...names], 'buffer').catch(() => null);
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
}

/**
 * Where the extension folder of the starter and the public repository stand, from commits only:
 * { toSource, toPublic: Map(file → Buffer, or null to delete), merged: [file], conflicts: [{ file, why }],
 *   sourceVersion, publicVersion, version (the highest of the two), commit, publicCommit }.
 * `prefer` ('public' or 'source') settles the conflicts.
 */
async function compare(source, target, { prefer = '' } = {}) {
  const pre = source.prefix ? source.prefix.replace(/\/$/, '') + '/' : '';
  const sRef = source.ref || 'HEAD', pRef = target.ref || 'HEAD';
  const [sTree, pTree, commit, publicCommit] = await Promise.all([treeOf(source.dir, sRef, pre), treeOf(target.dir, pRef, ''), run(source.dir, ['rev-parse', '--short', sRef]), run(target.dir, ['rev-parse', '--short', pRef])]);
  const out = { toSource: new Map(), toPublic: new Map(), merged: [], conflicts: [], sourceVersion: '', publicVersion: '', version: '', commit: commit.trim(), publicCommit: publicCommit.trim() };
  if (!sTree.has('package.json') || !pTree.has('package.json')) throw Error('package.json is missing on one side.');
  const files = [...new Set([...sTree.keys(), ...pTree.keys()])].filter(f => TRANSFORMED.has(f) || sTree.get(f) !== pTree.get(f)).sort();
  const [sHist, pHist] = await Promise.all([historyOf(source.dir, sRef, pre), historyOf(target.dir, pRef, '')]);
  const wanted = (tree, hist) => files.flatMap(f => [tree.get(f), ...(hist.get(f) || []).map(x => x.object)]);
  const [sBlobs, pBlobs] = await Promise.all([readObjects(source.dir, wanted(sTree, sHist)), readObjects(target.dir, wanted(pTree, pHist))]);
  out.sourceVersion = versionIn(sBlobs.get(sTree.get('package.json'))); out.publicVersion = versionIn(pBlobs.get(pTree.get('package.json')));
  out.version = compareVersions(out.publicVersion, out.sourceVersion) >= 0 ? out.publicVersion : out.sourceVersion;
  for (const file of files) {
    // what is compared: the public content (internal lines out), every package.json at the same version
    const seen = b => (b === undefined ? null : file === 'package.json' ? Buffer.from(withVersion(b, out.version)) : Buffer.from(scrub(file, b)));
    const key = b => (b === null ? '' : createHash('sha1').update(b).digest('hex'));
    const sRaw = sBlobs.get(sTree.get(file)), pRaw = pBlobs.get(pTree.get(file));
    const s = seen(sRaw), p = seen(pRaw), sKey = key(s), pKey = key(p);
    const give = (map, content, raw) => { if (content === null ? raw !== undefined : raw === undefined || Buffer.compare(content, raw)) map.set(file, content); };
    // the internal lines stay in the source: the public content is merged into its full file
    const intoSource = async content => (content === null || file !== 'services/ci/steps.mjs' || sRaw === undefined || !Buffer.compare(s, sRaw) ? content : mergeThree(sRaw, s, content));
    const fromPublic = async () => { const c = await intoSource(p); if (p !== null && c === null) return false; give(out.toSource, c, sRaw); return true; };
    if (sKey === pKey) { if (file === 'package.json') { give(out.toSource, s, sRaw); give(out.toPublic, p, pRaw); } continue; }
    const past = (blobs, hist) => (hist.get(file) || []).map(x => ({ key: key(seen(x.object ? blobs.get(x.object) : undefined)), at: x.at, content: seen(x.object ? blobs.get(x.object) : undefined) }));
    const sPast = past(sBlobs, sHist), pPast = past(pBlobs, pHist);
    // a side that never had the file: it is new on the other one
    const publicMoved = pPast.some(x => x.key === sKey) || (s === null && !sPast.length);
    const sourceMoved = sPast.some(x => x.key === pKey) || (p === null && !pPast.length);
    let side = publicMoved && sourceMoved ? ((pPast[0]?.at || 0) >= (sPast[0]?.at || 0) ? 'public' : 'source') : publicMoved ? 'public' : sourceMoved ? 'source' : '';
    if (!side) {
      const base = s && p ? pPast.find(x => x.content && sPast.some(y => y.key === x.key)) : null;
      const both = base ? await mergeThree(s, base.content, p) : null;
      if (both) {
        const c = await intoSource(both);
        if (c) { give(out.toSource, c, sRaw); give(out.toPublic, both, pRaw); out.merged.push(file); continue; }
      }
      side = prefer;
      if (!side) { out.conflicts.push({ file, why: !s ? 'removed from the source, changed in the public one' : !p ? 'removed from the public one, changed in the source' : 'changed on both sides' }); continue; }
    }
    if (side === 'source') give(out.toPublic, s, pRaw);
    else if (!await fromPublic()) out.conflicts.push({ file, why: 'its internal lines cannot be merged by themselves' });
  }
  return out;
}

/**
 * Writes one side of a comparison into the working tree at `dir`/`prefix`. Refused, before anything is written, when one
 * of these files has local changes or when the working tree is not at the commit compared. Nothing is committed.
 */
async function applySide(dir, prefix, changes, { ref = 'HEAD', manifest = null } = {}) {
  if (!changes.size) return [];
  const pre = prefix ? prefix.replace(/\/$/, '') + '/' : '';
  const names = [...changes.keys()].map(f => pre + f);
  const [head, at] = await Promise.all(['HEAD', ref].map(x => run(dir, ['rev-parse', x])));
  if (head !== at) throw Object.assign(Error('Not on ' + ref + ': ' + dir), { code: 'BRANCH' });
  const status = (await run(dir, ['--no-optional-locks', 'status', '--porcelain', '-z', '--untracked-files=all'])).split('\0').filter(Boolean).map(x => x.slice(3));
  const dirty = names.filter(n => status.includes(n));
  if (dirty.length) throw Object.assign(Error('Local changes in ' + dirty.slice(0, 5).join(', ')), { code: 'DIRTY', dirty });
  const root = await fs.realpath(dir);
  for (const [file, content] of changes) {
    const dest = path.join(dir, ...(pre + file).split('/'));
    if (content === null) { await fs.rm(dest, { force: true }); continue; }
    await fs.mkdir(path.dirname(dest), { recursive: true });
    if (path.relative(root, await fs.realpath(path.dirname(dest))).startsWith('..') || (await fs.lstat(dest).catch(() => null))?.isSymbolicLink()) throw Error('Link outside the repository: ' + file);
    await fs.writeFile(dest, content);
  }
  if (manifest) {
    const all = new Set([...(await treeOf(dir, 'HEAD', '')).keys()]);
    for (const [f, c] of changes) if (c === null) all.delete(f); else all.add(f);
    await fs.writeFile(path.join(dir, MANIFEST), JSON.stringify({ about: 'Files written by Corral (public export). Others belong to this repository.', version: manifest.version, commit: manifest.commit, files: [...all].sort() }, null, 2) + '\n');
  }
  return names;
}

module.exports = { compare, applySide, exportTree, writeNew, plan, syncInto, MANIFEST, SOURCE_TREE, SOURCE_FILES, WORKFLOW };
