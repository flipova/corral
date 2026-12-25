'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { createGit } = require('../core/git.cjs');
const conformity = require('../core/conformity.cjs');
const { commitType } = require('../core/repotools.cjs');

const env = { GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', GIT_AUTHOR_NAME: 'T', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 'T', GIT_COMMITTER_EMAIL: 't@t' };
const sh = (dir, ...a) => execFileSync('git', a, { cwd: dir, env: { ...process.env, ...env }, encoding: 'utf8' }).trim();

async function setup(t) {
  Object.assign(process.env, env);
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'corral-hotfix-'));
  t.after(() => fs.rm(tmp, { recursive: true, force: true }));
  const origin = path.join(tmp, 'origin.git'), dir = path.join(tmp, 'a'), other = path.join(tmp, 'b');
  sh(tmp, 'init', '-q', '--bare', '-b', 'main', origin); sh(tmp, 'clone', '-q', origin, dir); sh(dir, 'switch', '-qc', 'main');
  await fs.writeFile(path.join(dir, 'f.txt'), '1\n'); await fs.writeFile(path.join(dir, 'g.txt'), '1\n');
  sh(dir, 'add', '.'); sh(dir, 'commit', '-qm', 'init'); sh(dir, 'push', '-qu', 'origin', 'main'); sh(dir, 'remote', 'set-head', 'origin', 'main');
  sh(tmp, 'clone', '-q', origin, other);
  // the guard hook of Corral refuses the commits on the default branch
  const hook = await conformity.propose(dir, 'guard', { env: {}, forge: 'github' });
  await fs.writeFile(path.join(dir, hook.file), hook.text, { mode: 0o755 });
  return { origin, dir, other, git: createGit() };
}

test('hotfix: from a work branch, only the picked file lands on the tip of origin, then the branch is taken back', async t => {
  const { origin, dir, other, git } = await setup(t);
  await fs.writeFile(path.join(other, 'h.txt'), 'h'); sh(other, 'add', '.'); sh(other, 'commit', '-qm', 'meanwhile'); sh(other, 'push', '-q');
  sh(dir, 'switch', '-qc', 'feat/x'); await fs.writeFile(path.join(dir, 'x.txt'), 'x'); sh(dir, 'add', '.'); sh(dir, 'commit', '-qm', 'feat: waiting');
  await fs.writeFile(path.join(dir, 'f.txt'), 'fixed\n'); await fs.writeFile(path.join(dir, 'g.txt'), 'in progress\n');
  const r = await git.hotfix(dir, 'hotfix: urgent', ['f.txt']);
  assert.equal(r.base, 'main'); assert.equal(r.branch, 'feat/x');
  assert.deepEqual(sh(origin, 'log', '--format=%s', 'main').split('\n'), ['hotfix: urgent', 'meanwhile', 'init']);
  assert.equal(sh(origin, 'show', '--name-only', '--format=', 'main'), 'f.txt');
  assert.equal(await fs.readFile(path.join(dir, 'g.txt'), 'utf8'), 'in progress\n');
  assert.deepEqual(r.files.map(f => f.path), ['g.txt']);
});

test('hotfix: refused by the forge, nothing is published and the changes are back', async t => {
  const { origin, dir, git } = await setup(t);
  await fs.writeFile(path.join(origin, 'hooks/pre-receive'), '#!/bin/sh\necho "GH013: Repository rule violations found" >&2\nexit 1\n', { mode: 0o755 });
  await fs.writeFile(path.join(dir, 'f.txt'), 'fixed\n');
  await assert.rejects(git.hotfix(dir, 'hotfix: urgent', ['f.txt']), /may not bypass its protection[^]*still here/);
  assert.equal(sh(dir, 'rev-parse', 'HEAD'), sh(origin, 'rev-parse', 'main'));
  assert.equal(await fs.readFile(path.join(dir, 'f.txt'), 'utf8'), 'fixed\n');
});

test('hotfix: local commits of the default branch and credentials never leave with it', async t => {
  const { origin, dir, git } = await setup(t);
  const tip = sh(origin, 'rev-parse', 'main');
  await fs.writeFile(path.join(dir, 'f.txt'), 'token = "ghp_' + 'aB3dE6gH9jK2mN5pQ8sT1vW4yZ7bC0eF3hI6' + '"\n');
  await assert.rejects(git.hotfix(dir, 'hotfix: x', ['f.txt']), /credentials/);
  await fs.writeFile(path.join(dir, 'f.txt'), 'fixed\n');
  await fs.writeFile(path.join(dir, 'g.txt'), '2\n'); sh(dir, 'commit', '-q', '--no-verify', '-m', 'local', 'g.txt');
  await assert.rejects(git.hotfix(dir, 'hotfix: x', ['f.txt']), /local commits/);
  assert.equal(sh(origin, 'rev-parse', 'main'), tip);
});

test('hotfix: releases as a fix', () => assert.deepEqual(commitType('hotfix(api): x'), { type: 'fix', breaking: false }));
