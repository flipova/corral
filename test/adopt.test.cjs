'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { adoptFolder } = require('../core/adopt.cjs');
const env = { ...process.env, GIT_AUTHOR_NAME: 'Corral Tests', GIT_AUTHOR_EMAIL: 'test@example.invalid', GIT_COMMITTER_NAME: 'Corral Tests', GIT_COMMITTER_EMAIL: 'test@example.invalid', GIT_CONFIG_GLOBAL: os.devNull, GIT_CONFIG_NOSYSTEM: '1' };
function git(cwd, args, { input } = {}) {
  return new Promise((resolve, reject) => {
    const child = execFile('git', args, { cwd, env }, (e, stdout, stderr) => {
      if (e) { e.message = stderr || e.message; reject(e); } else resolve(stdout.trimEnd());
    });
    child.stdin.on('error', () => {});
    child.stdin.end(input);
  });
}
async function fixture(t, populated = false) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'corral-adopt-test-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const dir = path.join(root, 'local'), url = path.join(root, 'forge.git');
  await fs.mkdir(dir);
  await git(root, ['init', '--bare', '--initial-branch=main', url]);
  if (populated) {
    const seed = path.join(root, 'seed');
    await git(root, ['clone', url, seed]);
    await fs.writeFile(path.join(seed, 'README.md'), 'remote original');
    await fs.mkdir(path.join(seed, 'docs'));
    await fs.writeFile(path.join(seed, 'docs', 'remote-only.md'), 'remote only');
    await git(seed, ['add', '.']);
    await git(seed, ['commit', '-m', 'seed']);
    await git(seed, ['push', '-u', 'origin', 'main']);
  }
  return { root, dir, url, git, review: async () => true };
}
test('empty forge: initialise, publish and track without moving local files; ignores respected', async t => {
  const f = await fixture(t);
  await fs.writeFile(path.join(f.dir, 'README.md'), 'original local');
  await fs.writeFile(path.join(f.dir, '.gitignore'), '.env\nnode_modules/\n');
  await fs.writeFile(path.join(f.dir, '.env'), 'private local');
  await fs.mkdir(path.join(f.dir, 'node_modules'));
  await fs.writeFile(path.join(f.dir, 'node_modules', 'x'), 'dependency');
  const r = await adoptFolder(f);
  assert.equal(r.branch, 'main');
  assert.equal(r.published, true);
  assert.equal(await git(f.dir, ['rev-parse', '--abbrev-ref', '@{u}']), 'origin/main');
  assert.equal(await git(f.dir, ['status', '--porcelain']), '');
  assert.equal(await git(f.dir, ['show', 'origin/main:README.md']), 'original local');
  assert.equal(await fs.readFile(path.join(f.dir, '.env'), 'utf8'), 'private local');
  assert.equal(await git(f.dir, ['ls-files']), '.gitignore\nREADME.md');
});
test('existing forge: preserve main and remote files, push a tracked import branch', async t => {
  const f = await fixture(t, true);
  const old = await git(f.root, ['--git-dir=' + f.url, 'rev-parse', 'main']);
  await fs.writeFile(path.join(f.dir, 'README.md'), 'my version');
  await fs.writeFile(path.join(f.dir, 'app.js'), 'local code');
  const r = await adoptFolder(f);
  assert.match(r.branch, /^corral\/import-/);
  assert.equal(await git(f.root, ['--git-dir=' + f.url, 'rev-parse', 'main']), old);
  assert.equal(await git(f.dir, ['rev-parse', 'HEAD^']), old);
  assert.equal(await git(f.dir, ['rev-parse', '--abbrev-ref', '@{u}']), 'origin/' + r.branch);
  assert.equal(await fs.readFile(path.join(f.dir, 'README.md'), 'utf8'), 'my version');
  assert.equal(await fs.readFile(path.join(f.dir, 'docs', 'remote-only.md'), 'utf8'), 'remote only');
  assert.equal(await git(f.dir, ['status', '--porcelain']), '');
  assert.equal(await git(f.dir, ['show', 'HEAD:docs/remote-only.md']), 'remote only');
});
test('matching contents attach to the default branch without an unnecessary commit', async t => {
  const f = await fixture(t, true);
  await fs.writeFile(path.join(f.dir, 'README.md'), 'remote original');
  const r = await adoptFolder(f);
  assert.equal(r.published, false);
  assert.equal(r.branch, 'main');
  assert.equal(await git(f.dir, ['rev-parse', '--abbrev-ref', '@{u}']), 'origin/main');
  assert.equal(await git(f.dir, ['status', '--porcelain']), '');
});
test('cancel before applying: source and remote unchanged, no .git or temporary clone', async t => {
  const f = await fixture(t, true);
  await fs.writeFile(path.join(f.dir, 'app.js'), 'only local');
  const r = await adoptFolder({ ...f, review: async plan => { assert.deepEqual(plan.changes, ['app.js']); return false; } });
  assert.equal(r.cancelled, true);
  assert.deepEqual(await fs.readdir(f.dir), ['app.js']);
  assert.ok(!(await fs.readdir(f.root)).some(n => n.startsWith('.corral-adopt-')));
  assert.equal(await git(f.root, ['--git-dir=' + f.url, 'for-each-ref', '--format=%(refname)', 'refs/heads']), 'refs/heads/main');
});
test('obvious unignored secrets block publication and leave the folder untouched', async t => {
  const f = await fixture(t);
  await fs.writeFile(path.join(f.dir, '.env.production'), 'not for publication');
  await assert.rejects(adoptFolder(f), { code: 'SECRET_FILES' });
  assert.deepEqual(await fs.readdir(f.dir), ['.env.production']);
  assert.equal(await git(f.root, ['--git-dir=' + f.url, 'for-each-ref']), '');
});
test('local file blocking a remote directory is never overwritten', async t => {
  const f = await fixture(t, true);
  await fs.writeFile(path.join(f.dir, 'docs'), 'do not overwrite');
  await assert.rejects(adoptFolder(f), { code: 'PATH_CONFLICT' });
  assert.equal(await fs.readFile(path.join(f.dir, 'docs'), 'utf8'), 'do not overwrite');
  assert.deepEqual(await fs.readdir(f.dir), ['docs']);
});
test('existing Git metadata is refused, rather than replaced', async t => {
  const f = await fixture(t);
  await git(f.dir, ['init']);
  await assert.rejects(adoptFolder(f), { code: 'ALREADY_GIT' });
});
test('a failed push leaves an attached repository and its local commit', async t => {
  const f = await fixture(t);
  await fs.writeFile(path.join(f.dir, 'app.js'), 'my code');
  const failPush = (cwd, args, opts) => args[0] === 'push' ? Promise.reject(Error('permission denied')) : git(cwd, args, opts);
  await assert.rejects(adoptFolder({ ...f, git: failPush }), e => e.adopted && /Retry Publish/.test(e.message));
  assert.equal(await git(f.dir, ['show', 'HEAD:app.js']), 'my code');
  assert.equal(await git(f.dir, ['remote', 'get-url', 'origin']), f.url);
});
