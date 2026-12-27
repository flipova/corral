'use strict';
// Import a plain folder without ever checking out over existing files or replacing
// an origin. Stage/commit in a temporary clone; only install its .git after review.
const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');

const split = value => value.split('\0').filter(Boolean);
const lstat = async p => fs.lstat(p).catch(e => { if (e.code === 'ENOENT') return null; throw e; });
const FAIL = (code, message) => Object.assign(Error(message), { code });
const sensitive = p => /(^|\/)(?:\.env(?:\.(?!example$|sample$|template$)[^/]+)?|corral\.env|corral\.vault|id_(?:rsa|ed25519|ecdsa)|[^/]+\.(?:pem|p12|pfx|key))$/i.test(p);
async function assertPlainFolder(dir) {
  const stat = await lstat(dir);
  if (!stat?.isDirectory() || stat.isSymbolicLink()) throw FAIL('NOT_FOLDER', 'The local path must be a real directory, not a file or symbolic link.');
  if (await lstat(path.join(dir, '.git'))) throw FAIL('ALREADY_GIT', 'The folder already has Git metadata. Use its existing repository instead.');
}
// Check every ancestor before asking Git to write a missing remote file. Never
// traverse a symlink or remove a local file/directory to resolve a path clash.
async function absent(dir, file) {
  const parts = file.split('/');
  if (parts.some(p => !p || p === '.' || p === '..' || p.toLowerCase() === '.git' || p.includes('\\'))) throw FAIL('PATH_CONFLICT', 'Unsafe path in remote tree: ' + file);
  let p = dir;
  for (let i = 0; i < parts.length; i++) {
    p = path.join(p, parts[i]);
    const stat = await lstat(p);
    if (!stat) return true;
    if (i < parts.length - 1 && (!stat.isDirectory() || stat.isSymbolicLink())) throw FAIL('PATH_CONFLICT', 'Local path conflicts with remote tree: ' + file);
    if (i === parts.length - 1 && stat.isDirectory()) throw FAIL('PATH_CONFLICT', 'Local directory conflicts with remote file: ' + file);
  }
  return false;
}
async function adoptFolder({ dir, url, git, review, cancelled = () => false, log = () => {} }) {
  await assertPlainFolder(dir);
  const temp = await fs.mkdtemp(path.join(path.dirname(dir), '.corral-adopt-'));
  const metadata = path.join(temp, '.git');
  const g = (args, options) => git(dir, ['--git-dir=' + metadata, '--work-tree=' + dir, ...args], options);
  const check = () => { if (cancelled()) throw FAIL('CANCELLED', 'Cancelled.'); };
  let installed = false, branch, base, pushed = false;
  try {
    check();
    await git(path.dirname(dir), ['clone', '--no-checkout', '--', url, temp]);
    branch = (await g(['symbolic-ref', '--short', 'HEAD'])).trim();
    base = await g(['rev-parse', '--verify', 'HEAD']).catch(e => {
      if (e.exitCode === 128 || e.code === 128) return '';
      throw e;
    });
    if (!base && (await g(['for-each-ref', '--format=%(refname)', 'refs/remotes/origin', 'refs/tags'])).trim())
      throw FAIL('NO_DEFAULT', 'Remote has history but no default branch. Configure its default branch first.');
    if (base) await g(['read-tree', 'HEAD']);
    const remoteFiles = split(await g(['ls-files', '-z']));
    const missing = [];
    for (const file of remoteFiles) if (await absent(dir, file)) missing.push(file);
    // Keep remote-only files in the index, rather than importing their absence as deletions.
    await g(['add', '--ignore-removal', '--', '.']);
    const changes = split(await g(['diff', '--cached', '--name-only', '-z']));
    const deletions = split(await g(['diff', '--cached', '--no-renames', '--diff-filter=D', '--name-only', '-z']));
    if (deletions.length) throw FAIL('PATH_CONFLICT', 'Import would remove remote files: ' + deletions.join(', '));
    const danger = changes.filter(sensitive);
    if (danger.length) throw FAIL('SECRET_FILES', 'Potential secret files would be published: ' + danger.join(', ') + '. Add them to .gitignore or remove them from the import first.');
    const gitlinks = split(await g(['ls-files', '--stage', '-z'])).filter(row => row.startsWith('160000 '));
    if (gitlinks.length) throw FAIL('NESTED_REPO', 'Nested Git repositories/submodules require manual import: ' + gitlinks.map(row => row.slice(row.indexOf('\t') + 1)).join(', '));
    const defaultBranch = branch;
    if (base && changes.length) branch = 'corral/import-' + new Date().toISOString().slice(0, 10) + '-' + crypto.randomBytes(4).toString('hex');
    check();
    if (!await review({ branch, defaultBranch, hasHistory: !!base, changes, missing, url })) return { cancelled: true };
    check();
    if (base && changes.length) {
      await g(['update-ref', 'refs/heads/' + branch, base]);
      await g(['symbolic-ref', 'HEAD', 'refs/heads/' + branch]);
    }
    // checkout-index without --force refuses existing paths. Only restore the
    // previously absent remote files; neither local source nor ignored files change.
    if (missing.length) await g(['checkout-index', '-z', '--stdin'], { input: missing.join('\0') + '\0' });
    if (changes.length || !base) await g(['commit', '-m', 'chore: import existing local project', ...(changes.length ? [] : ['--allow-empty'])]);
    // Do not install metadata if another process initialised the directory while reviewing.
    check();
    await assertPlainFolder(dir);
    await fs.rename(metadata, path.join(dir, '.git'));
    installed = true;
    if (changes.length || !base) {
      log(branch);
      // A regular push, with upstream tracking; never force. On failure the
      // local commit and origin remain, so Source Control can retry the push.
      await git(dir, ['push', '--set-upstream', 'origin', 'HEAD:refs/heads/' + branch]);
      pushed = true;
    }
    return { branch, defaultBranch, published: pushed, hasHistory: !!base, changes: changes.length };
  } catch (e) {
    if (installed) {
      e.message += '\nLocal repository and commits were preserved (' + branch + '). Retry Publish Branch from Source Control.';
      e.adopted = true;
    }
    throw e;
  } finally {
    await fs.rm(temp, { recursive: true, force: true });
  }
}
module.exports = { adoptFolder, assertPlainFolder, sensitive };
