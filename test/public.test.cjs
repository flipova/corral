'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const P = require('../core/public.cjs');

const env = { ...process.env, GIT_AUTHOR_NAME: 'T', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 'T', GIT_COMMITTER_EMAIL: 't@t', GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' };
const sh = (dir, ...a) => execFileSync('git', a, { cwd: dir, env, encoding: 'utf8' });
const put = async (root, file, text) => { await fs.mkdir(path.dirname(path.join(root, file)), { recursive: true }); await fs.writeFile(path.join(root, file), text); };

test('the public version comes from the last commit, without internal parts, and syncs into the public clone', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'corral-public-'));
  const starter = path.join(tmp, 'starter');
  await fs.mkdir(starter); sh(starter, 'init', '-q', '-b', 'main');
  for (const f of P.SOURCE_FILES) if (f !== 'scripts/icon-font.cjs') await put(starter, 'corral/' + f, f === 'package.json' ? '{"name":"corral","version":"3.0.0"}' : f);
  await put(starter, 'corral/core/a.cjs', 'a');
  await put(starter, 'corral/media/shot.png', Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 1, 2, 255]));
  await put(starter, 'corral/documentation/v3.0/CRL-001_Guide_v3.0.md', '# Guide');
  await put(starter, 'corral/data/ci-lib/strix/x.yml', 'internal');
  await put(starter, 'corral/docs/notes-internal.md', 'internal');
  await put(starter, 'corral/services/ci/steps.mjs', "export const STEPS = [\n  { id: 'pentest', x: 1 },\n  { id: 'build' },\n];\n");
  await put(starter, '.github/workflows/corral-release.yml', 'name: release');
  await put(starter, 'repos.txt', 'api');
  sh(starter, 'add', '.'); sh(starter, 'commit', '-qm', 'one');
  await put(starter, 'corral/core/uncommitted.cjs', 'not yet');
  const e = await P.exportTree(starter, 'corral');
  assert.equal(e.version, '3.0.0');
  assert.ok(e.files.has('core/a.cjs') && !e.files.has('.github/workflows/corral-release.yml') && e.files.has('documentation/v3.0/CRL-001_Guide_v3.0.md'));
  assert.ok(!e.files.has('core/uncommitted.cjs'), 'only what is committed');
  assert.ok(!e.files.has('repos.txt') && !e.files.has('data/ci-lib/strix/x.yml') && !e.files.has('docs/notes-internal.md'));
  assert.deepEqual([...e.files.get('media/shot.png')], [0x89, 0x50, 0x4e, 0x47, 0, 1, 2, 255], 'binary files stay intact');

  const pub = path.join(tmp, 'corral');
  await fs.mkdir(pub); sh(pub, 'init', '-q', '-b', 'main');
  await put(pub, 'website/docusaurus.config.ts', 'owned by the public repository');
  let r = await P.syncInto(pub, e);
  assert.ok(r.add.includes('core/a.cjs'));
  assert.equal(await fs.readFile(path.join(pub, 'website/docusaurus.config.ts'), 'utf8'), 'owned by the public repository');
  const manifest = JSON.parse(await fs.readFile(path.join(pub, P.MANIFEST), 'utf8'));
  assert.equal(manifest.version, '3.0.0'); assert.ok(manifest.files.includes('core/a.cjs'));
  await fs.rm(path.join(starter, 'corral/core/a.cjs')); await put(starter, 'corral/core/b.cjs', 'b');
  sh(starter, 'add', '-A'); sh(starter, 'commit', '-qm', 'two');
  r = await P.syncInto(pub, await P.exportTree(starter, 'corral'));
  assert.deepEqual(r.remove, ['core/a.cjs']); assert.ok(r.add.includes('core/b.cjs'));
  assert.equal(await fs.stat(path.join(pub, 'core/a.cjs')).catch(() => null), null);
  assert.ok(await fs.stat(path.join(pub, 'website/docusaurus.config.ts')));
  const again = await P.syncInto(pub, await P.exportTree(starter, 'corral'));
  assert.equal(again.add.length + again.update.length + again.remove.length, 0);
  await assert.rejects(P.syncInto(path.join(tmp, 'none'), e), /Not a git clone/);
  await fs.rm(tmp, { recursive: true, force: true });
});

test('a release file not committed yet is named, and the working tree can be exported without ignored files', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'corral-public-w-'));
  const starter = path.join(tmp, 'starter');
  await fs.mkdir(starter); sh(starter, 'init', '-q', '-b', 'main');
  for (const f of P.SOURCE_FILES) if (!['scripts/icon-font.cjs', 'package.nls.json'].includes(f)) await put(starter, 'corral/' + f, f === 'package.json' ? '{"name":"corral","version":"3.1.0"}' : f);
  await put(starter, '.gitignore', 'corral.env\n');
  sh(starter, 'add', '.'); sh(starter, 'commit', '-qm', 'one');
  await put(starter, 'corral/package.nls.json', '{}');
  await put(starter, 'corral/core/new.cjs', 'new');
  await put(starter, 'corral/corral.env', 'SECRET=1');
  await fs.appendFile(path.join(starter, '.gitignore'), 'corral/core/ignored.cjs\n');
  await put(starter, 'corral/core/ignored.cjs', 'ignored');
  await assert.rejects(P.exportTree(starter, 'corral'), e => e.code === 'UNCOMMITTED' && e.missing.includes('corral/package.nls.json') && e.present.includes('corral/package.nls.json'));
  const w = await P.exportTree(starter, 'corral', { working: true });
  assert.ok(w.files.has('package.nls.json') && w.files.has('core/new.cjs'));
  assert.ok(!w.files.has('core/ignored.cjs'), 'ignored files stay out');
  assert.match(w.commit, /\+working$/);
  await fs.rm(tmp, { recursive: true, force: true });
});

/** A starter and a public clone (with its origin) level at 3.0.0. */
async function pair(t) {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'corral-align-'));
  t.after(() => fs.rm(tmp, { recursive: true, force: true }));
  const starter = path.join(tmp, 'starter'), pub = path.join(tmp, 'corral'), origin = path.join(tmp, 'origin.git');
  sh(tmp, 'init', '-q', '--bare', '-b', 'main', origin);
  await fs.mkdir(starter); sh(starter, 'init', '-q', '-b', 'main');
  for (const f of P.SOURCE_FILES) await put(starter, 'corral/' + f, f === 'package.json' ? '{\n  "name": "corral",\n  "version": "3.0.0",\n  "main": "a"\n}\n' : f + '\n');
  await put(starter, 'corral/core/a.cjs', '1\n2\n3\n4\n5\n6\n7\n');
  await put(starter, 'corral/core/old.cjs', 'old\n');
  await put(starter, 'corral/data/ci-lib/strix/x.yml', 'internal');
  await put(starter, 'corral/services/ci/steps.mjs', "export const STEPS = [\n  { id: 'pentest', x: 1 },\n  { id: 'build' },\n  { id: 'test' },\n  { id: 'lint' },\n  { id: 'docs' },\n];\n");
  sh(starter, 'add', '.'); sh(starter, 'commit', '-qm', 'one');
  sh(tmp, 'clone', '-q', origin, pub); sh(pub, 'switch', '-qc', 'main');
  await P.syncInto(pub, await P.exportTree(starter, 'corral'));
  await put(pub, 'website/site.ts', 'its own');
  sh(pub, 'add', '.'); sh(pub, 'commit', '-qm', 'one'); sh(pub, 'push', '-qu', 'origin', 'main');
  const commit = (dir, m) => { sh(dir, 'add', '-A'); sh(dir, 'commit', '-qm', m); };
  const read = (dir, f) => fs.readFile(path.join(dir, f), 'utf8');
  const compare = o => P.compare({ dir: starter, prefix: 'corral' }, { dir: pub, ref: 'refs/heads/main' }, o);
  return { starter, pub, commit, read, compare };
}

test('the public repository is ahead: its work and its version come back to the starter, nothing is overwritten', async t => {
  const { starter, pub, commit, read, compare } = await pair(t);
  let c = await compare();
  assert.equal(c.toSource.size + c.toPublic.size + c.conflicts.length, 0, 'level');
  await put(pub, 'core/a.cjs', '1\n2\n3\n4\n5\n6\nseven\n'); await put(pub, 'core/new.cjs', 'new\n'); await fs.rm(path.join(pub, 'core/old.cjs'));
  await put(pub, 'services/ci/steps.mjs', (await read(pub, 'services/ci/steps.mjs')).replace("{ id: 'docs' }", "{ id: 'docs', y: 2 }"));
  commit(pub, 'pull request');
  await put(pub, 'package.json', (await read(pub, 'package.json')).replace('3.0.0', '3.0.1')); commit(pub, 'chore(release): v3.0.1');
  c = await compare();
  assert.deepEqual([c.toPublic.size, c.conflicts.length, c.version], [0, 0, '3.0.1']);
  assert.deepEqual([...c.toSource.keys()], ['core/a.cjs', 'core/new.cjs', 'core/old.cjs', 'package.json', 'services/ci/steps.mjs']);
  await P.applySide(starter, 'corral', c.toSource);
  const steps = await read(starter, 'corral/services/ci/steps.mjs');
  assert.match(steps, /y: 2/);
  assert.match(await read(starter, 'corral/package.json'), /3\.0\.1/);
  assert.equal(await fs.stat(path.join(starter, 'corral/core/old.cjs')).catch(() => null), null);
  assert.equal(await fs.stat(path.join(starter, 'corral/website')).catch(() => null), null);
  await assert.rejects(P.applySide(starter, 'corral', c.toSource), e => e.code === 'DIRTY');
  commit(starter, 'aligned'); c = await compare();
  assert.equal(c.toSource.size + c.toPublic.size + c.conflicts.length, 0);
});

test('both sides moved: each gets the other, different lines are merged, the same lines are a conflict to settle', async t => {
  const { starter, pub, commit, read, compare } = await pair(t);
  await put(starter, 'corral/core/a.cjs', 'one\n2\n3\n4\n5\n6\n7\n'); await put(starter, 'corral/core/mine.cjs', 'mine\n'); await put(starter, 'corral/README.md', 'source\n');
  commit(starter, 'source work');
  await put(pub, 'core/a.cjs', '1\n2\n3\n4\n5\n6\nseven\n'); await put(pub, 'README.md', 'public\n'); await put(pub, 'package.json', (await read(pub, 'package.json')).replace('3.0.0', '3.1.0'));
  commit(pub, 'public work');
  let c = await compare();
  assert.deepEqual(c.merged, ['core/a.cjs']); assert.deepEqual(c.conflicts.map(x => x.file), ['README.md']);
  assert.deepEqual([...c.toPublic.keys()], ['core/a.cjs', 'core/mine.cjs']); assert.deepEqual([...c.toSource.keys()], ['core/a.cjs', 'package.json']);
  c = await compare({ prefer: 'public' });
  assert.equal(String(c.toSource.get('README.md')), 'public\n');
  await P.applySide(starter, 'corral', c.toSource);
  sh(pub, 'switch', '-qc', 'feat/x'); await put(pub, 'z', 'z'); commit(pub, 'elsewhere');
  await assert.rejects(P.applySide(pub, '', c.toPublic, { ref: 'refs/heads/main' }), e => e.code === 'BRANCH');
  sh(pub, 'switch', '-q', 'main');
  await P.applySide(pub, '', c.toPublic, { ref: 'refs/heads/main', manifest: c });
  assert.equal(await read(pub, 'core/a.cjs'), 'one\n2\n3\n4\n5\n6\nseven\n');
  const m = JSON.parse(await read(pub, P.MANIFEST));
  assert.equal(m.version, '3.1.0'); assert.ok(m.files.includes('core/mine.cjs') && !m.files.includes('website/site.ts'));
  commit(pub, 'aligned'); commit(starter, 'aligned'); c = await compare();
  assert.equal(c.toSource.size + c.toPublic.size + c.conflicts.length, 0);
});

test('a version put back by the public repository counts as its change, not as one of the source', async t => {
  const { pub, commit, compare } = await pair(t);
  const before = await fs.readFile(path.join(pub, 'core/a.cjs'));
  await put(pub, 'core/a.cjs', 'x\n'); commit(pub, 'try'); await fs.writeFile(path.join(pub, 'core/a.cjs'), before); commit(pub, 'put back');
  const c = await compare();
  assert.equal(c.toSource.size + c.toPublic.size, 0);
});

test('a release brings the public work back by itself: pushed when nothing is in conflict, a pull request otherwise', async t => {
  const { starter, pub, commit, read } = await pair(t);
  const { align } = await import('../scripts/align-source.mjs');
  const bare = path.join(path.dirname(starter), 'source.git');
  sh(path.dirname(starter), 'clone', '-q', '--bare', starter, bare);
  const show = (ref, f) => execFileSync('git', ['show', ref + ':' + f], { cwd: bare, encoding: 'utf8' });
  const pulls = [];
  const run = o => align({ url: bare, from: pub, openPull: async p => { pulls.push(p); return 'https://pull/1'; }, ...o });
  assert.equal((await run()).state, 'level');
  await put(pub, 'core/new.cjs', 'new\n'); await put(pub, 'package.json', (await read(pub, 'package.json')).replace('3.0.0', '3.1.0')); commit(pub, 'v3.1.0');
  let r = await run();
  assert.deepEqual([r.state, r.files, r.version], ['pushed', 2, '3.1.0']);
  assert.match(show('main', 'corral/package.json'), /3\.1\.0/); assert.equal(show('main', 'corral/core/new.cjs'), 'new\n');
  assert.equal((await run()).state, 'level', 'a second run has nothing to do');
  await put(pub, 'core/new.cjs', 'newer\n'); commit(pub, 'more');
  r = await run({ mode: 'pr' });
  assert.deepEqual([r.state, r.pull, pulls[0].base, pulls[0].head], ['pull', 'https://pull/1', 'main', 'corral/public-3.1.0']);
  assert.equal(show('main', 'corral/core/new.cjs'), 'new\n', 'the branch waits for the merge');
});
