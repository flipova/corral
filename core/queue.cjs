'use strict';
/**
 * No "already running" errors when a corral command is started twice (two clicks, the panel and the terminal, the
 * sidebar and a scheduled refresh, or the CLI next to the extension):
 *
 *  - `createQueue().run(key, task, { id })`: tasks of one key (a repository, a file) wait their turn instead of
 *    failing; a task whose `id` is already running or waiting for that key is not started again, the caller gets the
 *    promise of the first one;
 *  - `withFileLock(file, task)`: the same between processes (the extension and the CLI) for files both write
 *    (repos.txt, corral.env, corral.vault): a `<file>.lock` created exclusively, waited for, and taken over when
 *    the process that holds it is gone or when it is older than `staleMs`;
 *  - `retryGitLock(task)`: git refuses to run while another git holds `.git/index.lock` (VS Code's own Git extension
 *    refreshes often): such a failure is retried for a few seconds before it is reported.
 */
const fs = require('node:fs/promises');
const path = require('node:path');

function createQueue() {
  const tails = new Map();   // key → promise of the last task
  const pending = new Map(); // key → Map(id → promise)
  function run(key, task, { id } = {}) {
    const byId = pending.get(key) || new Map();
    if (id !== undefined && byId.has(id)) return byId.get(id);
    const previous = tails.get(key) || Promise.resolve();
    let tail;
    const result = previous.catch(() => undefined).then(() => task()).finally(() => {
      if (tails.get(key) === tail) tails.delete(key);
      if (id !== undefined && byId.get(id) === result) byId.delete(id);
      if (!byId.size) pending.delete(key);
    });
    tail = result.catch(() => undefined);
    tails.set(key, tail);
    if (id !== undefined) { byId.set(id, result); pending.set(key, byId); }
    return result;
  }
  const busy = key => tails.has(key);
  return { run, busy };
}

const sleep = ms => new Promise(r => setTimeout(r, ms));
const alive = pid => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };

/** Runs `task` holding `<file>.lock`. Waits up to `waitMs`; a lock left by a dead process or older than `staleMs` is taken over. */
async function withFileLock(file, task, { waitMs = 15000, staleMs = 120000 } = {}) {
  const lock = file + '.lock';
  const started = Date.now();
  await fs.mkdir(path.dirname(lock), { recursive: true });
  for (let attempt = 0; ; attempt++) {
    try {
      const handle = await fs.open(lock, 'wx', 0o600);
      await handle.writeFile(JSON.stringify({ pid: process.pid, at: new Date().toISOString(), by: 'corral-vscode' }));
      await handle.close();
      break;
    } catch (e) {
      if (e.code !== 'EEXIST') throw e;
      const info = await fs.readFile(lock, 'utf8').then(JSON.parse).catch(() => ({}));
      const stat = await fs.stat(lock).catch(() => null);
      const stale = !stat || Date.now() - stat.mtimeMs > staleMs || (Number.isInteger(info.pid) && !alive(info.pid));
      if (stale) { await fs.rm(lock, { force: true }); continue; }
      if (Date.now() - started > waitMs) throw Object.assign(Error(path.basename(file) + ' is being written by another corral process (pid ' + (info.pid || '?') + '). Try again in a moment.'), { code: 'LOCKED' });
      await sleep(Math.min(100 * 2 ** attempt, 800));
    }
  }
  try { return await task(); } finally { await fs.rm(lock, { force: true }); }
}

const GIT_LOCK = /index\.lock'?:? File exists|Unable to create '.*\.lock'|another git process seems to be running/i;

/** Retries a git task refused because of `.git/index.lock`, for up to `waitMs`. */
async function retryGitLock(task, { waitMs = 6000 } = {}) {
  const started = Date.now();
  for (let attempt = 0; ; attempt++) {
    try { return await task(); } catch (e) {
      if (!GIT_LOCK.test(String(e.stderr || e.message)) || Date.now() - started > waitMs) {
        if (GIT_LOCK.test(String(e.stderr || e.message))) e.code = e.code || 'GIT_LOCKED';
        throw e;
      }
      await sleep(Math.min(150 * 2 ** attempt, 1000));
    }
  }
}

/** A git `index.lock` (or other ref lock) left behind: its path and age, or null. */
async function staleGitLock(dir, minAgeMs = 60000) {
  const lock = path.join(dir, '.git', 'index.lock');
  const stat = await fs.stat(lock).catch(() => null);
  if (!stat) return null;
  const age = Date.now() - stat.mtimeMs;
  return { path: lock, age, stale: age >= minAgeMs };
}

module.exports = { createQueue, withFileLock, retryGitLock, staleGitLock, GIT_LOCK };
