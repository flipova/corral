'use strict';
/**
 * Branches, history graph and release facts of one repository, read with git only (works on every forge).
 * `git(dir, args)` runs git and returns its stdout. Writes are explicit (create, switch, rename, delete) and never
 * force anything: an unmerged branch is deleted only when the caller asks for it after showing what would be lost.
 */
const SEP = '\x1f';
const REF = /^(?!.*\.\.)(?!.*\/\/)(?!\/)(?!.*\/$)(?!.*\.lock$)(?!.*@\{)[A-Za-z0-9._\/-]{1,200}$/;
const assertRef = name => { if (!REF.test(String(name)) || String(name).startsWith('-')) throw Error('Invalid branch name: ' + name); return String(name); };

function parseTrack(track) {
  if (!track) return { ahead: 0, behind: 0, gone: false };
  if (/gone/.test(track)) return { ahead: 0, behind: 0, gone: true };
  return { ahead: Number(/ahead (\d+)/.exec(track)?.[1] || 0), behind: Number(/behind (\d+)/.exec(track)?.[1] || 0), gone: false };
}

/** Conventional-commit type of a subject ("feat(api)!: x" → { type: 'feat', breaking: true }). */
function commitType(subject, body = '') {
  const m = /^(\w+)(?:\([^)]*\))?(!)?:\s/.exec(subject);
  const breaking = !!m?.[2] || /BREAKING[ -]CHANGE/.test(body);
  const type = m ? m[1].toLowerCase() : 'other';
  if (type === 'hotfix') return { type: 'fix', breaking };
  return { type: ['feat', 'fix', 'perf', 'refactor', 'docs', 'test', 'build', 'ci', 'chore', 'style', 'revert'].includes(type) ? type : 'other', breaking };
}

const { splitTag } = require('./project.cjs');
const fsp = require('node:fs/promises');
const nodePath = require('node:path');
/** A release tag: { major, minor, patch, pre, prefix } where prefix is the series ('v', '', 'app@', 'api/v'…). */
const parseVersion = tag => splitTag(tag);
const formatVersion = v => v.prefix + v.major + '.' + v.minor + '.' + v.patch + (v.pre ? '-' + v.pre : '');
/** Compares the versions alone, whatever their series. */
function compareVersions(a, b) {
  const x = parseVersion(a), y = parseVersion(b);
  if (!x || !y) return 0;
  return x.major - y.major || x.minor - y.minor || x.patch - y.patch || (x.pre === y.pre ? 0 : !x.pre ? 1 : !y.pre ? -1 : x.pre.localeCompare(y.pre, 'en', { numeric: true }));
}
/** The next versions from `tag`: patch, minor, major, and the next prerelease of each channel. */
function nextVersions(tag, prefix) {
  const found = parseVersion(tag);
  const v = { ...(found || { major: 0, minor: 0, patch: 0, pre: '', prefix: 'v' }), ...(prefix !== undefined ? { prefix } : {}) };
  const base = { ...v, pre: '' };
  const out = {
    patch: formatVersion(v.pre ? base : { ...base, patch: v.patch + 1 }),
    minor: formatVersion({ ...base, minor: v.minor + 1, patch: 0 }),
    major: formatVersion({ ...base, major: v.major + 1, minor: 0, patch: 0 }),
  };
  for (const channel of ['alpha', 'beta', 'rc']) {
    const same = v.pre.startsWith(channel + '.') ? Number(v.pre.split('.')[1]) + 1 : null;
    out[channel] = same !== null && !Number.isNaN(same) ? formatVersion({ ...v, pre: channel + '.' + same }) : formatVersion({ ...(v.pre ? base : { ...base, minor: v.minor + 1, patch: 0 }), pre: channel + '.1' });
  }
  if (v.pre) out.stable = formatVersion(base);
  return out;
}

/**
 * The series of this repository among its version tags, so that the version shown, the next ones and the releases agree.
 * Order: `tagPrefix` of corral.release.json; else `<package name>@` when such tags exist; else the series of the most
 * recent version tag; else `v`. Plain `v1.2.0` / `1.2.0` tags count in a named series too (the history before a switch).
 */
function chooseSeries(tags, { declared, packageName } = {}) {
  if (typeof declared === 'string' && (declared === '' || splitTag(declared + '0.0.0'))) return declared;
  const versions = tags.filter(t => parseVersion(t.name));
  const prefixes = new Set(versions.map(t => parseVersion(t.name).prefix));
  if (packageName) for (const p of [packageName + '@', packageName + '-v', packageName + '/v']) if (prefixes.has(p)) return p;
  const recent = [...versions].sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')) || compareVersions(b.name, a.name))[0];
  return recent ? parseVersion(recent.name).prefix : (packageName && packageName.startsWith('@') ? packageName + '@' : 'v');
}
const inSeries = (prefix, series) => prefix === series || ((prefix === 'v' || prefix === '') && !/^v?$/.test(series));

async function readJson(file) {
  try { return JSON.parse(await fsp.readFile(file, 'utf8')); } catch { return null; }
}

/** Lanes of a history graph: rows [{ sha, lane, parents, edges: [{ to, lane, toLane }] }] and the number of lanes. */
function layoutGraph(commits) {
  const row = new Map(commits.map((c, i) => [c.sha, i]));
  const lanes = [];
  const out = [];
  let width = 0;
  for (const c of commits) {
    let lane = lanes.indexOf(c.sha);
    if (lane === -1) { lane = lanes.indexOf(null); if (lane === -1) { lane = lanes.length; lanes.push(null); } }
    for (let i = 0; i < lanes.length; i++) if (i !== lane && lanes[i] === c.sha) lanes[i] = null; // other children converge here
    lanes[lane] = null;
    const edges = [];
    c.parents.forEach((p, k) => {
      let at = lanes.indexOf(p);
      if (at === -1) {
        if (k === 0) at = lane;
        else { at = lanes.indexOf(null); if (at === -1) { at = lanes.length; lanes.push(null); } }
        lanes[at] = p;
      }
      edges.push({ to: p, lane: at, toRow: row.has(p) ? row.get(p) : commits.length });
    });
    width = Math.max(width, lanes.length, lane + 1);
    out.push({ ...c, lane, edges });
    while (lanes.length && lanes[lanes.length - 1] === null) lanes.pop();
  }
  for (const r of out) for (const e of r.edges) e.toLane = e.toRow < out.length ? out[e.toRow].lane : e.lane;
  return { rows: out, width };
}

function createRepoTools(git) {
  const run = (dir, ...args) => git(dir, args);
  const lines = text => String(text || '').split('\n').filter(Boolean);

  async function defaultBranch(dir) {
    const ref = await run(dir, 'symbolic-ref', '--short', 'refs/remotes/origin/HEAD').catch(() => '');
    if (ref.startsWith('origin/')) return ref.slice(7);
    const locals = lines(await run(dir, 'for-each-ref', '--format=%(refname:short)', 'refs/heads').catch(() => ''));
    return ['main', 'master', 'trunk', 'develop'].find(b => locals.includes(b)) || locals[0] || 'main';
  }

  /** Local and remote branches, with tracking, position against the default branch, last commit, merged or not. */
  async function branches(dir) {
    const fmt = ['%(refname)', '%(refname:short)', '%(upstream:short)', '%(upstream:track)', '%(objectname:short)', '%(committerdate:iso-strict)', '%(authorname)', '%(subject)', '%(HEAD)'].join(SEP);
    const rows = lines(await run(dir, 'for-each-ref', '--sort=-committerdate', '--format=' + fmt, 'refs/heads', 'refs/remotes'));
    const def = await defaultBranch(dir);
    const merged = new Set(lines(await run(dir, 'branch', '--format=%(refname:short)', '--merged', def).catch(() => '')));
    const mergedRemote = new Set(lines(await run(dir, 'branch', '-r', '--format=%(refname:short)', '--merged', def).catch(() => '')));
    // branches marked to delete after a merge on the forge (git config branch.<name>.corralDelete true)
    const marked = new Set(lines(await run(dir, 'config', '--get-regexp', '^branch\\..*\\.corraldelete$').catch(() => '')).filter(l => / true$/.test(l)).map(l => l.replace(/^branch\./, '').replace(/\.corraldelete true$/, '')));
    const local = [], remote = [];
    let current = '';
    for (const r of rows) {
      const [ref, short, upstream, track, sha, date, author, subject, head] = r.split(SEP);
      if (ref.endsWith('/HEAD')) continue;
      const last = { sha, date, author, subject };
      if (ref.startsWith('refs/heads/')) {
        if (head === '*') current = short;
        local.push({ name: short, upstream, ...parseTrack(track), last, current: head === '*', merged: merged.has(short) && short !== def, isDefault: short === def, toDelete: marked.has(short) });
      } else {
        const name = short.replace(/^[^/]+\//, '');
        remote.push({ name, ref: short, remote: short.split('/')[0], last, merged: mergedRemote.has(short) && name !== def });
      }
    }
    const names = new Set(local.map(b => b.name));
    for (const b of local.slice(0, 40)) {
      if (b.isDefault) { b.aheadDefault = 0; b.behindDefault = 0; continue; }
      const counts = await run(dir, 'rev-list', '--left-right', '--count', def + '...' + b.name).catch(() => '');
      const m = /(\d+)\s+(\d+)/.exec(counts);
      if (m) { b.behindDefault = +m[1]; b.aheadDefault = +m[2]; }
    }
    return { current, default: def, local, remote: remote.filter(r => !names.has(r.name) || r.remote !== 'origin'), detached: !current };
  }

  /** The last `count` commits of every branch, laid out in lanes. */
  async function graph(dir, count = 150) {
    const fmt = ['%H', '%h', '%P', '%D', '%s', '%an', '%aI'].join(SEP);
    const raw = lines(await run(dir, 'log', '--exclude=refs/corral/*', '--all', '--date-order', '-n', String(Math.min(400, count)), '--format=' + fmt).catch(() => ''));
    const commits = raw.map(r => {
      const [sha, short, parents, refs, subject, author, date] = r.split(SEP);
      return { sha, short, parents: parents ? parents.split(' ') : [], refs: refs ? refs.split(', ').map(x => x.replace(/^HEAD -> /, 'HEAD → ')) : [], subject, author, date };
    });
    return layoutGraph(commits);
  }

  async function compare(dir, name, base) {
    assertRef(name); assertRef(base);
    const fmt = '%h' + SEP + '%s' + SEP + '%an' + SEP + '%aI';
    const parse = text => lines(text).map(l => { const [sha, subject, author, date] = l.split(SEP); return { sha, subject, author, date }; });
    const ahead = parse(await run(dir, 'log', '--format=' + fmt, '-n', '200', base + '..' + name));
    const behind = parse(await run(dir, 'log', '--format=' + fmt, '-n', '200', name + '..' + base));
    const stat = lines(await run(dir, 'diff', '--numstat', base + '...' + name).catch(() => '')).map(l => { const [add, del, file] = l.split('\t'); return { file, add: add === '-' ? 0 : +add, del: del === '-' ? 0 : +del }; });
    return { name, base, ahead, behind, files: stat };
  }

  const create = (dir, name, base) => run(dir, 'switch', '-c', assertRef(name), ...(base ? [assertRef(base)] : []));
  async function switchTo(dir, name, { remoteOnly } = {}) {
    assertRef(name);
    return remoteOnly ? run(dir, 'switch', '--track', 'origin/' + name) : run(dir, 'switch', name);
  }
  const rename = (dir, from, to) => run(dir, 'branch', '-m', assertRef(from), assertRef(to));
  const remove = (dir, name, force = false) => run(dir, 'branch', force ? '-D' : '-d', assertRef(name));
  const removeRemote = (dir, name, remoteName = 'origin') => run(dir, 'push', assertRef(remoteName), '--delete', assertRef(name));
  const publish = (dir, name) => run(dir, 'push', '-u', 'origin', assertRef(name));
  const fetch = dir => run(dir, 'fetch', '--prune', '--force', 'origin');

  /** Facts for the Releases screen: latest version tag, tags, commits since it grouped by type, the advised bump. */
  /**
   * Versions of the repository, with every source compared: local tags, tags of origin not fetched yet, the series
   * declared or used, and the version written in the manifest. `published` (tag names of releases on the forge) is
   * optional: without it, nothing is said about releases.
   */
  async function releaseInfo(dir, { published } = {}) {
    const local = lines(await run(dir, 'for-each-ref', '--sort=-creatordate', '--count=200', '--format=%(refname:short)' + SEP + '%(creatordate:iso-strict)' + SEP + '%(objectname:short)', 'refs/tags').catch(() => ''))
      .map(l => { const [name, date, sha] = l.split(SEP); return { name, date, sha }; });
    const known = new Set(local.map(t => t.name));
    // The forge may hold tags this clone has not fetched: they still count (offline, the local tags are enough).
    // `onForge` on each tag when the forge answered (a tag of the clone only was never pushed), absent offline
    const listed = await run(dir, 'ls-remote', '--tags', '--refs', 'origin').then(x => x, () => null);
    const forge = listed === null ? null : new Set(lines(listed).map(l => l.split('\t')[1]?.replace(/^refs\/tags\//, '')).filter(Boolean));
    const remote = [...(forge || [])].filter(name => !known.has(name))
      .map(name => ({ name, date: '', sha: '', remoteOnly: true }));
    const pkg = await readJson(nodePath.join(dir, 'package.json'));
    const release = await readJson(nodePath.join(dir, 'corral.release.json'));
    const series = chooseSeries([...local, ...remote], { declared: release?.tagPrefix, packageName: typeof pkg?.name === 'string' ? pkg.name : '' });
    const releasedOn = published ? new Set(published) : null;
    const tags = [...local, ...remote].map(t => {
      const v = parseVersion(t.name);
      return { ...t, version: !!v, series: v ? inSeries(v.prefix, series) : false, released: releasedOn ? releasedOn.has(t.name) : undefined, ...(forge ? { onForge: forge.has(t.name) } : {}) };
    });
    const versions = tags.filter(t => t.series).sort((a, b) => compareVersions(b.name, a.name) || (parseVersion(b.name).prefix === series) - (parseVersion(a.name).prefix === series));
    const latest = versions[0]?.name || '';
    const stable = versions.find(t => !parseVersion(t.name).pre)?.name || '';
    const latestLocal = versions.find(t => !t.remoteOnly)?.name || '';
    const range = latestLocal ? latestLocal + '..HEAD' : 'HEAD';
    const fmt = '%h' + SEP + '%s' + SEP + '%an' + SEP + '%aI' + SEP + '%b' + '\x1e';
    const raw = String(await run(dir, 'log', '--no-merges', '-n', '500', '--format=' + fmt, range).catch(() => '')).split('\x1e').map(s => s.trim()).filter(Boolean);
    const commits = raw.map(r => { const [sha, subject, author, date, body] = r.split(SEP); return { sha, subject, author, date, ...commitType(subject, body) }; });
    const groups = {};
    for (const c of commits) (groups[c.breaking ? 'breaking' : c.type] ||= []).push(c);
    // a new version of a model (`chore(model): …`) is numbered on its own: it calls for no release of the project
    const own = commits.filter(c => !/^\w+\(model\)!?:/.test(c.subject));
    const bump = own.some(c => c.breaking) ? 'major' : own.some(c => c.type === 'feat') ? 'minor' : own.length ? 'patch' : '';
    // What disagrees, said once, with the way out.
    const warnings = [];
    if (remote.some(t => t.series)) warnings.push({ id: 'unfetched', tags: remote.filter(t => t.series).map(t => t.name) });
    if (latestLocal !== latest) warnings.push({ id: 'behind', latest, local: latestLocal });
    const vTruth = await require('./versioning.cjs').truth(dir, { latestTag: latest, latestVersion: latest ? parseVersion(latest).version : '' }).catch(() => null);
    const manifest = vTruth?.manifest || null;
    if (manifest && latest && parseVersion('v' + manifest.version) && compareVersions('v' + manifest.version, latest) !== 0) warnings.push({ id: 'manifest', ...manifest, tag: latest, ahead: compareVersions('v' + manifest.version, latest) > 0, next: series + manifest.version });
    if (releasedOn && latest && !releasedOn.has(latest)) warnings.push({ id: 'unreleased', tag: latest });
    const other = [...new Set(tags.filter(t => t.version && !t.series).map(t => parseVersion(t.name).prefix))];
    for (const i of vTruth?.issues || []) warnings.push({ id: i.id, ...i });
    return { truth: vTruth && { kind: vTruth.kind, source: vTruth.source, version: vTruth.version }, latest, stable, series, other, tags, commits: commits.length, groups, bump, next: nextVersions(latest, series), manifest, warnings, head: (await run(dir, 'rev-parse', '--short', 'HEAD').catch(() => '')).trim() };
  }

  return { defaultBranch, branches, graph, compare, create, switchTo, rename, remove, removeRemote, publish, fetch, releaseInfo };
}

module.exports = { createRepoTools, layoutGraph, nextVersions, parseVersion, compareVersions, chooseSeries, commitType, assertRef };
