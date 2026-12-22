'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { createQueue, withFileLock, retryGitLock, staleGitLock } = require('../core/queue.cjs');
const { createGit } = require('../core/git.cjs');

const sleep = ms => new Promise(r => setTimeout(r, ms));

test('a second task waits its turn instead of failing, and an identical one runs once', async () => {
  const q = createQueue();
  const order = [];
  let runs = 0;
  const slow = name => async () => { runs++; order.push('start ' + name); await sleep(20); order.push('end ' + name); return name; };
  const a = q.run('repo', slow('a'), { id: 'sync' });
  const b = q.run('repo', slow('b'), { id: 'sync' });
  const c = q.run('repo', slow('c'), { id: 'publish' });
  const d = q.run('other', slow('d'));
  assert.equal(a, b);
  assert.deepEqual(await Promise.all([a, b, c, d]), ['a', 'a', 'c', 'd']);
  assert.equal(runs, 3);
  assert.ok(order.indexOf('end a') < order.indexOf('start c'));
  assert.ok(order.indexOf('start d') < order.indexOf('end a'), 'other keys run side by side');
  const failing = q.run('repo', async () => { throw Error('boom'); });
  await assert.rejects(failing, /boom/);
  assert.equal(await q.run('repo', async () => 'after'), 'after');
  assert.equal(q.busy('repo'), false);
});

test('the git engine queues operations on one repository', async () => {
  const calls = [];
  const git = createGit({ run: async (bin, dir, args) => { calls.push(args[0]); await sleep(10); return ''; } });
  await Promise.all([git.initialize('/tmp/x'), git.initialize('/tmp/x')]);
  assert.ok(calls.length >= 2);
});

test('file lock: exclusive between writers, taken over when stale', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'corral-lock-'));
  const file = path.join(dir, 'repos.txt');
  const order = [];
  await Promise.all([1, 2, 3].map(n => withFileLock(file, async () => { order.push('in' + n); await sleep(15); order.push('out' + n); })));
  for (let i = 0; i < order.length; i += 2) assert.equal(order[i].slice(2), order[i + 1].slice(3));
  await fs.writeFile(file + '.lock', JSON.stringify({ pid: 999999 }));
  assert.equal(await withFileLock(file, async () => 'dead owner'), 'dead owner');
  await fs.writeFile(file + '.lock', JSON.stringify({ pid: process.pid }));
  await assert.rejects(withFileLock(file, async () => 1, { waitMs: 150 }), e => e.code === 'LOCKED');
  const old = new Date(Date.now() - 600000);
  await fs.utimes(file + '.lock', old, old);
  assert.equal(await withFileLock(file, async () => 'stale'), 'stale');
  await fs.rm(dir, { recursive: true, force: true });
});

test('git index.lock: retried, then reported; stale locks are found', async () => {
  let n = 0;
  const flaky = async () => { if (++n < 3) throw Object.assign(Error("fatal: Unable to create '/r/.git/index.lock': File exists."), {}); return 'ok'; };
  assert.equal(await retryGitLock(flaky), 'ok');
  await assert.rejects(retryGitLock(async () => { throw Error("Unable to create '/r/.git/index.lock': File exists."); }, { waitMs: 100 }), e => e.code === 'GIT_LOCKED');
  await assert.rejects(retryGitLock(async () => { throw Error('other'); }), /other/);
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'corral-gitlock-'));
  await fs.mkdir(path.join(dir, '.git'));
  assert.equal(await staleGitLock(dir), null);
  await fs.writeFile(path.join(dir, '.git', 'index.lock'), '');
  assert.equal((await staleGitLock(dir)).stale, false);
  const old = new Date(Date.now() - 120000);
  await fs.utimes(path.join(dir, '.git', 'index.lock'), old, old);
  assert.equal((await staleGitLock(dir)).stale, true);
  await fs.rm(dir, { recursive: true, force: true });
});
