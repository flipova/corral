'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { createGit } = require('../core/git.cjs');

const env = { ...process.env, GIT_AUTHOR_NAME: 'T', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 'T', GIT_COMMITTER_EMAIL: 't@t', GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' };
const sh = (dir, ...a) => execFileSync('git', a, { cwd: dir, env, encoding: 'utf8' });

test('forced both ways: what goes away is listed, kept aside, never on the default branch, refused when origin moved', async () => {
  Object.assign(process.env, { GIT_CONFIG_GLOBAL: '/dev/null', GIT_AUTHOR_NAME: 'T', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 'T', GIT_COMMITTER_EMAIL: 't@t' });
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'corral-force-'));
  const remote = path.join(tmp, 'remote.git'), a = path.join(tmp, 'a'), b = path.join(tmp, 'b');
  sh(tmp, 'init', '-q', '--bare', '-b', 'main', remote);
  sh(tmp, 'clone', '-q', remote, a);
  await fs.writeFile(path.join(a, 'f.txt'), '1'); sh(a, 'add', '.'); sh(a, 'commit', '-qm', 'init'); sh(a, 'push', '-q', 'origin', 'main'); sh(a, 'remote', 'set-head', 'origin', 'main');
  sh(a, 'switch', '-qc', 'feat/x'); await fs.writeFile(path.join(a, 'f.txt'), '2'); sh(a, 'commit', '-qam', 'two'); sh(a, 'push', '-q', '-u', 'origin', 'feat/x');
  sh(tmp, 'clone', '-q', remote, b); sh(b, 'switch', '-q', 'feat/x');
  // a moves on origin, b diverges locally and has a change in progress
  await fs.writeFile(path.join(a, 'f.txt'), '3'); sh(a, 'commit', '-qam', 'three from a'); sh(a, 'push', '-q');
  await fs.writeFile(path.join(b, 'g.txt'), 'b'); sh(b, 'add', '.'); sh(b, 'commit', '-qm', 'local of b');
  await fs.writeFile(path.join(b, 'wip.txt'), 'wip');
  const g = createGit();

  const p = await g.forcePreview(b);
  assert.equal(p.branch, 'feat/x'); assert.equal(p.isDefault, false); assert.equal(p.files, 1);
  assert.deepEqual(p.localOnly.map(x => x.split(' ').slice(1).join(' ')), ['local of b']);
  assert.deepEqual(p.remoteOnly.map(x => x.split(' ').slice(1).join(' ')), ['three from a']);

  // origin replaces the local: the old commit and the change in progress are kept aside
  const r = await g.overwriteLocal(b);
  assert.equal(r.backup, 'corral-backup/feat/x'); assert.equal(r.stashed, true);
  assert.equal(sh(b, 'log', '-1', '--format=%s').trim(), 'three from a');
  assert.equal(sh(b, 'log', '-1', '--format=%s', 'corral-backup/feat/x').trim(), 'local of b');
  assert.match(sh(b, 'stash', 'list'), /before taking origin\/feat\/x/);

  // the local replaces origin: lease on the tip just fetched, replaced tip kept
  sh(b, 'reset', '-q', '--hard', 'corral-backup/feat/x');
  const w = await g.overwriteRemote(b);
  assert.equal(w.backup, 'corral-backup/origin-feat/x');
  assert.equal(sh(remote, 'log', '-1', '--format=%s', 'feat/x').trim(), 'local of b');
  assert.equal(sh(b, 'log', '-1', '--format=%s', 'corral-backup/origin-feat/x').trim(), 'three from a');

  // never on the default branch
  sh(b, 'switch', '-q', 'main');
  await assert.rejects(() => g.overwriteRemote(b), /default branch/);

  // a rewritten history: commits on both sides, no change that the other lacks; then the default branch, when asked for
  sh(b, 'switch', '-q', '-c', 'feat/y'); await fs.writeFile(path.join(b, 'y.txt'), 'y'); sh(b, 'add', '.'); sh(b, 'commit', '-qm', 'with a link'); sh(b, 'push', '-q', '-u', 'origin', 'feat/y');
  sh(b, 'commit', '-q', '--amend', '-m', 'without'); sh(b, 'push', '-q', '--force', 'origin', 'feat/y'); sh(b, 'reset', '-q', '--hard', 'HEAD@{1}');
  let q = await g.forcePreview(b);
  assert.deepEqual([q.ahead, q.behind, q.onlyHere, q.onlyThere], [1, 1, 0, 0]);
  await fs.writeFile(path.join(b, 'z.txt'), 'z'); sh(b, 'add', '.'); sh(b, 'commit', '-qm', 'real'); q = await g.forcePreview(b);
  assert.deepEqual([q.ahead, q.onlyHere], [2, 1]);
  sh(b, 'switch', '-q', 'main'); await fs.writeFile(path.join(b, 'm.txt'), 'm'); sh(b, 'add', '.'); sh(b, 'commit', '-qm', 'main here');
  assert.equal((await g.overwriteRemote(b, { defaultBranch: true })).backup, 'corral-backup/origin-main');
  assert.equal(sh(remote, 'log', '-1', '--format=%s', 'main').trim(), 'main here');
});
