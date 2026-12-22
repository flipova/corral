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

test('save, commit on a work branch created from the message, quick push, then clean up after a merge on the forge', async () => {
  process.env.GIT_CONFIG_GLOBAL = '/dev/null';
  Object.assign(process.env, { GIT_AUTHOR_NAME: 'T', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 'T', GIT_COMMITTER_EMAIL: 't@t' });
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'corral-flow-'));
  const remote = path.join(tmp, 'remote.git'), dir = path.join(tmp, 'work');
  sh(tmp, 'init', '-q', '--bare', '-b', 'main', remote);
  sh(tmp, 'clone', '-q', remote, dir);
  await fs.writeFile(path.join(dir, 'a.txt'), 'a');
  sh(dir, 'add', '.'); sh(dir, 'commit', '-qm', 'init'); sh(dir, 'push', '-q', 'origin', 'main'); sh(dir, 'remote', 'set-head', 'origin', 'main');
  const g = createGit();
  await fs.writeFile(path.join(dir, 'b.txt'), 'b');
  let s = await g.stage(dir, []);
  assert.ok(s.files.some(f => f.path === 'b.txt' && f.code[0] === 'A'), 'saved in the index');
  s = await g.save(dir, 'feat(search): Filtres de recherche', []);
  assert.equal(s.branch, 'feat/filtres-de-recherche', 'a work branch is created from the message, main is untouched');
  assert.equal(sh(dir, 'log', '-1', '--format=%s', 'main').trim(), 'init');
  await fs.writeFile(path.join(dir, 'c.txt'), 'c');
  s = await g.quickPush(dir, 'fix: c', ['c.txt']);
  assert.equal(s.upstream, 'origin/feat/filtres-de-recherche');
  assert.equal(s.ahead, 0);
  // the forge merges and deletes the branch
  const other = path.join(tmp, 'other');
  sh(tmp, 'clone', '-q', remote, other);
  sh(other, 'merge', '-q', '--no-ff', 'origin/feat/filtres-de-recherche', '-m', 'Merge');
  sh(other, 'push', '-q', 'origin', 'main', ':feat/filtres-de-recherche');
  const r = await g.afterMerge(dir);
  assert.deepEqual(r.marked, ['feat/filtres-de-recherche']);
  assert.equal(r.status.branch, 'main');
  assert.equal(sh(dir, 'config', '--get', 'branch.feat/filtres-de-recherche.corralDelete').trim(), 'true');
  await g.deleteMarked(dir, 'feat/filtres-de-recherche');
  assert.ok(!sh(dir, 'branch', '--format=%(refname:short)').includes('feat/'));
  await fs.rm(tmp, { recursive: true, force: true });
});
