'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { createRepoTools, nextVersions, layoutGraph, commitType, assertRef } = require('../core/repotools.cjs');

const env = { ...process.env, GIT_AUTHOR_NAME: 'T', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 'T', GIT_COMMITTER_EMAIL: 't@t', GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' };
const sh = (dir, ...args) => execFileSync('git', args, { cwd: dir, env, encoding: 'utf8' });
const tools = createRepoTools(async (dir, args) => sh(dir, ...args));

async function repo() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'corral-repo-'));
  sh(dir, 'init', '-q', '-b', 'main');
  const commit = async (file, msg) => { await fs.writeFile(path.join(dir, file), msg); sh(dir, 'add', file); sh(dir, 'commit', '-qm', msg); };
  await commit('a', 'chore: start');
  sh(dir, 'tag', 'v1.2.0');
  sh(dir, 'switch', '-qc', 'feat/search');
  await commit('b', 'feat(search): add search');
  sh(dir, 'switch', '-q', 'main');
  await commit('c', 'fix: crash on start');
  sh(dir, 'merge', '-q', '--no-ff', '-m', 'Merge feat/search', 'feat/search');
  sh(dir, 'switch', '-qc', 'fix/old');
  await commit('d', 'fix: old thing');
  sh(dir, 'switch', '-q', 'main');
  return dir;
}

test('branches: current, default, merged, position against the default branch', async () => {
  const dir = await repo();
  const b = await tools.branches(dir);
  assert.equal(b.current, 'main'); assert.equal(b.default, 'main');
  const byName = Object.fromEntries(b.local.map(x => [x.name, x]));
  assert.equal(byName['feat/search'].merged, true);
  assert.equal(byName['fix/old'].merged, false);
  assert.equal(byName['fix/old'].aheadDefault, 1);
  assert.equal(byName.main.isDefault, true);
  const c = await tools.compare(dir, 'fix/old', 'main');
  assert.equal(c.ahead.length, 1); assert.equal(c.files[0].file, 'd');
  await tools.create(dir, 'feat/new', 'main');
  assert.equal((await tools.branches(dir)).current, 'feat/new');
  await tools.switchTo(dir, 'main');
  await tools.rename(dir, 'feat/new', 'feat/renamed');
  await tools.remove(dir, 'feat/renamed');
  await assert.rejects(tools.remove(dir, 'fix/old'), /not fully merged/);
  await tools.remove(dir, 'fix/old', true);
  assert.throws(() => assertRef('--force'));
  assert.throws(() => assertRef('a..b'));
  await fs.rm(dir, { recursive: true, force: true });
});

test('graph: merges get their own lane and join back', async () => {
  const dir = await repo();
  const g = await tools.graph(dir);
  assert.equal(g.rows.length, 5);
  assert.ok(g.width >= 2);
  const merge = g.rows.find(r => r.parents.length === 2);
  assert.equal(merge.edges.length, 2);
  assert.notEqual(merge.edges[0].lane, merge.edges[1].lane);
  const root = g.rows[g.rows.length - 1];
  assert.equal(root.parents.length, 0);
  const lin = layoutGraph([{ sha: 'c', parents: ['b'] }, { sha: 'b', parents: ['a'] }, { sha: 'a', parents: [] }]);
  assert.equal(lin.width, 1);
  await fs.rm(dir, { recursive: true, force: true });
});

test('release facts: commits since the latest tag, grouped, with the advised bump', async () => {
  const dir = await repo();
  const r = await tools.releaseInfo(dir);
  assert.equal(r.latest, 'v1.2.0');
  assert.equal(r.bump, 'minor');
  assert.equal(r.groups.feat.length, 1); assert.equal(r.groups.fix.length, 1);
  assert.equal(r.next.minor, 'v1.3.0'); assert.equal(r.next.patch, 'v1.2.1'); assert.equal(r.next.major, 'v2.0.0');
  assert.equal(nextVersions('v2.0.0-beta.2').beta, 'v2.0.0-beta.3');
  assert.equal(nextVersions('v2.0.0-beta.2').stable, 'v2.0.0');
  assert.equal(nextVersions('1.4.0').rc, '1.5.0-rc.1');
  assert.deepEqual(commitType('feat(api)!: drop v1'), { type: 'feat', breaking: true });
  assert.deepEqual(commitType('update readme'), { type: 'other', breaking: false });
  await fs.rm(dir, { recursive: true, force: true });
});

test('versions follow the series of the repository (package@version), plain tags included, others set apart', async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'corral-series-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  sh(dir, 'init', '-q', '-b', 'main');
  const commit = async (msg, extra = {}) => { await fs.writeFile(path.join(dir, 'package.json'), JSON.stringify({ name: '@org/site', version: '0.2.1', ...extra })); await fs.writeFile(path.join(dir, 'f'), msg); sh(dir, 'add', '-A'); sh(dir, 'commit', '-qm', msg); };
  await commit('chore: start'); sh(dir, 'tag', 'v0.1.0-alpha.1');
  await commit('feat: a'); sh(dir, 'tag', '@org/site@0.2.0-alpha.1');
  await commit('fix: b'); sh(dir, 'tag', '@org/site@0.2.1'); sh(dir, 'tag', 'archive/alpha-f1665bc'); sh(dir, 'tag', 'tools@3.0.0');
  await commit('fix: c');
  const r = await tools.releaseInfo(dir, { published: ['@org/site@0.2.0-alpha.1'] });
  assert.equal(r.series, '@org/site@');
  assert.equal(r.latest, '@org/site@0.2.1');
  assert.equal(r.next.patch, '@org/site@0.2.2');
  assert.equal(r.commits, 1);
  const byName = Object.fromEntries(r.tags.map(x => [x.name, x]));
  assert.equal(byName['v0.1.0-alpha.1'].series, true);
  assert.equal(byName['archive/alpha-f1665bc'].version, false);
  assert.equal(byName['tools@3.0.0'].series, false);
  assert.deepEqual(r.other, ['tools@']);
  assert.ok(r.warnings.some(w => w.id === 'unreleased' && w.tag === '@org/site@0.2.1'));
  assert.ok(!r.warnings.some(w => w.id === 'manifest'));
});

test('one source of truth for the version: the manifest, else the tag; a copy in corral.product.json is reported', async t => {
  const V = require('../core/versioning.cjs');
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'corral-truth-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  await fs.writeFile(path.join(dir, 'package.json'), JSON.stringify({ name: 'x', version: '1.4.0' }));
  await fs.writeFile(path.join(dir, 'corral.product.json'), JSON.stringify({ name: 'X', version: '0.1.0' }));
  let r = await V.truth(dir, { latestTag: 'v1.3.0', latestVersion: '1.3.0' });
  assert.equal(r.kind, 'node'); assert.equal(r.source, 'package.json'); assert.equal(r.version, '1.4.0');
  assert.deepEqual(r.issues.map(i => i.id), ['product-copy']);
  assert.equal(await V.dropProductCopy(dir), true);
  assert.deepEqual(JSON.parse(await fs.readFile(path.join(dir, 'corral.product.json'), 'utf8')), { name: 'X' });
  await fs.rm(path.join(dir, 'package.json'));
  await fs.writeFile(path.join(dir, 'corral.release.json'), JSON.stringify({ kind: 'generic' }));
  r = await V.truth(dir, { latestTag: 'v2.0.0', latestVersion: '2.0.0' });
  assert.equal(r.source, 'tag'); assert.equal(r.version, '2.0.0');
  await fs.writeFile(path.join(dir, 'corral.product.json'), JSON.stringify({ version: '0.3.0' }));
  r = await V.truth(dir);
  assert.equal(r.source, 'corral.product.json', 'a generic project with no tag yet starts from its product sheet');
  await fs.writeFile(path.join(dir, 'Cargo.toml'), '[package]\nname = "x"\nversion = "0.9.1"\n');
  await fs.rm(path.join(dir, 'corral.release.json'));
  r = await V.truth(dir);
  assert.equal(r.kind, 'rust'); assert.equal(r.version, '0.9.1');
});
