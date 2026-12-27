'use strict';
/**
 * Deleting repositories: their folder on this computer, the repository on the forge, or both. This file finds out what
 * would be lost and keeps a full copy of the history; the host asks, then deletes (host.cjs, reposDelete).
 *
 *  - what goes away is looked at before anything is asked: files not committed, commits no remote has, stashes, open pull
 *    requests, the repositories of the fleet that need this one;
 *  - the history is kept first, as one git bundle that `git clone <file>` opens. It is read again before anything is
 *    deleted: no readable copy, no deletion;
 *  - the folder goes to the trash of the computer, never straight away.
 */
const fs = require('node:fs/promises');
const path = require('node:path');

const SCOPES = ['both', 'local', 'remote'];
const lines = text => String(text || '').split('\n').map(x => x.trimEnd()).filter(Boolean);
const missing = p => fs.lstat(p).then(s => s, e => { if (e.code === 'ENOENT') return null; throw e; });

/** What a folder holds that exists nowhere else. `git(cwd, args)` → stdout. */
async function localFacts(dir, git) {
  const at = await missing(dir);
  if (!at) return { exists: false };
  if (at.isSymbolicLink() || !at.isDirectory()) return { exists: true, refused: 'link' };
  if (!await missing(path.join(dir, '.git'))) return { exists: true, git: false, files: [], unpushed: [], stashes: 0 };
  const files = lines(await git(dir, ['status', '--porcelain', '--untracked-files=all'])).map(x => x.slice(3));
  const unpushed = lines(await git(dir, ['log', '--branches', '--tags', 'HEAD', '--not', '--remotes', '--format=%h %s', '-n', '200']).catch(() => ''));
  const stashes = lines(await git(dir, ['stash', 'list']).catch(() => '')).length;
  // the other working folders of this clone stop working with it
  const worktrees = lines(await git(dir, ['worktree', 'list', '--porcelain']).catch(() => '')).filter(x => x.startsWith('worktree ')).slice(1).map(x => x.slice(9));
  return { exists: true, git: true, files, unpushed, stashes, worktrees };
}

/** One bundle of every branch, tag and stash of `repo` (a clone or a mirror); '' when it has no commit. Read again before it counts. */
async function bundle(repo, file, git) {
  if (!lines(await git(repo, ['for-each-ref', '--count=1'])).length) return '';
  await fs.mkdir(path.dirname(file), { recursive: true });
  await git(repo, ['bundle', 'create', file, '--all']);
  await git(repo, ['bundle', 'verify', file]);
  return file;
}

/** Git keeps the big files of LFS apart: a bundle has their names, not their content. */
async function usesLfs(repo, git) {
  const refs = lines(await git(repo, ['for-each-ref', '--format=%(objectname)', 'refs/heads', 'refs/remotes']).catch(() => ''));
  for (const sha of [...new Set(refs)].slice(0, 50)) if (await git(repo, ['grep', '-q', 'filter=lfs', sha, '--', '.gitattributes', '**/.gitattributes']).then(() => true, () => false)) return true;
  return false;
}

/** The history of the repository of the forge, fetched whole beside the bundle, then only the bundle stays. */
async function archiveRemote(url, file, git) {
  const mirror = file + '.tmp';
  await fs.rm(mirror, { recursive: true, force: true });
  await fs.mkdir(path.dirname(file), { recursive: true });
  try {
    await git(path.dirname(file), ['clone', '--mirror', '--quiet', url, mirror]);
    return { file: await bundle(mirror, file, git), lfs: await usesLfs(mirror, git) };
  } finally { await fs.rm(mirror, { recursive: true, force: true }); }
}

/** The word to type again: the whole name of one repository, or how many there are. */
const phrase = (org, names, word) => (names.length === 1 ? (org ? org + '/' : '') + names[0] : word + ' ' + names.length);

/** The repositories of the fleet that need one of `names` without leaving with it: [{ name, needs: [name] }]. */
function dependents(rows, names) {
  const gone = new Set(names.map(n => n.toLowerCase()));
  return (rows || []).filter(r => !gone.has(r.name.toLowerCase())).map(r => ({ name: r.name, needs: (r.deps || []).filter(d => gone.has(d.toLowerCase())) })).filter(r => r.needs.length);
}

module.exports = { SCOPES, localFacts, bundle, archiveRemote, usesLfs, phrase, dependents };
