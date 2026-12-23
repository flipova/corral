const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { manifestPlan, workflowPlan } = require('../core/migration.cjs');

async function fixture(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'corral-migration-'));
  t.after(() => fs.rm(root, { force: true, recursive: true }));
  return root;
}

test('generates workflows from a historical multistage contract for both formats', async t => {
  const root = await fixture(t);
  const { writeContract } = await import('../services/ci-contract.mjs');
  const contract = writeContract({}, { stages: [
    { name: 'first', steps: { test: { run: 'npm test' }, deliver: { skip: 'no delivery' } } },
    { name: 'second', steps: { build: { run: 'npm run build' }, deliver: { skip: 'no delivery' } } },
  ] });
  await fs.mkdir(path.join(root, 'ci'));
  await fs.writeFile(path.join(root, 'ci', 'ci.yml'), contract);
  await fs.writeFile(path.join(root, 'package.json'), '{}');
  for (const forge of ['github', 'gitlab']) {
    const [workflow] = await workflowPlan(root, forge);
    assert.equal(workflow.state, 'missing');
    assert.match(workflow.content, /corral-pipeline .* ci:[a-f0-9]+/);
    assert.match(workflow.content, /npm test/);
    assert.match(workflow.content, /npm run build/);
    assert.match(workflow.content, /verify[-_]second/);
    await fs.mkdir(path.dirname(path.join(root, workflow.path)), { recursive: true });
    await fs.writeFile(path.join(root, workflow.path), workflow.content + '# Edited by hand\n');
    assert.equal((await workflowPlan(root, forge))[0].state, 'modified');
  }
});

test('plans workspace version changes while preserving existing manifest formatting', async t => {
  const root = await fixture(t);
  const json = '{\r\n\t"name": "sample",\r\n\t"version": "1.0.0"\r\n}\r\n';
  await fs.writeFile(path.join(root, 'package.json'), json);
  const result = await manifestPlan(root, 'v1.1.0-rc.1');
  assert.equal(result.declared, '1.0.0');
  assert.equal(result.changes[0].content, json.replace('1.0.0', '1.1.0-rc.1'));
  assert.equal(await fs.readFile(path.join(root, 'package.json'), 'utf8'), json);
});

test('allows new project destinations and rejects traversal and symlink ancestors', async t => {
  const root = await fixture(t);
  const { safeDestination } = require('../core/migration.cjs');
  assert.equal(await safeDestination(root, '.github/workflows/release.yml'),
    path.join(await fs.realpath(root), '.github/workflows/release.yml'));
  await assert.rejects(safeDestination(root, '../elsewhere'), /Invalid project path/);
  await fs.symlink(os.tmpdir(), path.join(root, '.github'));
  await assert.rejects(safeDestination(root, '.github/workflows/release.yml'), /Unsafe project path/);
});

test('exports historical documents by audience and redacts private links from public copies', async t => {
  const root = await fixture(t);
  const { exportDocument } = require('../core/migration.cjs');
  const source = [
    '<!-- corral:section:start id="public" -->',
    '# Public text',
    'See http://docs.internal/page',
    '<!-- corral:section:end id="public" -->',
    '<!-- corral:section:start id="team" audience="team" -->',
    'Team-only text',
    '<!-- corral:section:end id="team" -->',
  ].join('\n');
  await fs.writeFile(path.join(root, 'DOCS.md'), source);
  const publicCopy = await exportDocument(root, 'DOCS.md', 'public');
  assert.match(publicCopy, /Public text/);
  assert.match(publicCopy, /\[internal-url\]/);
  assert.doesNotMatch(publicCopy, /Team-only text|corral:section/);
  assert.match(await exportDocument(root, 'DOCS.md', 'team'), /Team-only text/);
  await fs.writeFile(path.join(root, 'DOCS.md'), source.replace('audience="team"', 'audience="tem"'));
  await assert.rejects(exportDocument(root, 'DOCS.md', 'public'), /invalid Corral document/);
});

test('imports supported legacy settings without returning credentials', () => {
  const { readLegacySettings } = require('../core/migration.cjs');
  const config = ['CORRAL_WORKSPACE="../repos"', 'CORRAL_HOST=example.org', 'CORRAL_FORGE=gitlab',
    'CORRAL_TOKEN=fixture-token', 'CORRAL_API_URL=https://other.example.org'].join('\n');
  assert.deepEqual(readLegacySettings(config, '/some/starter/corral.env'), [
    { key: 'workspaceRoot', value: path.resolve('/some/repos') },
    { key: 'forgeTypes', host: 'example.org', value: 'gitlab' },
  ]);
});

test('proposes missing starter files without replacing project configuration', async t => {
  const root = await fixture(t);
  const { projectStarter } = require('../core/migration.cjs');
  await fs.writeFile(path.join(root, 'README.md'), 'Existing text');
  const files = await projectStarter(root);
  assert.deepEqual(files.map(file => file.path), ['ci/ci.yml', '.gitignore']);
  const { parseContract } = await import('../services/ci-contract.mjs');
  assert.doesNotThrow(() => parseContract(files[0].content));
  assert.equal(await fs.readFile(path.join(root, 'README.md'), 'utf8'), 'Existing text');
});

test('runner routing (CORRAL_RUNS_ON) is part of every generated workflow', async t => {
  const root = await fixture(t);
  await fs.mkdir(path.join(root, 'ci'));
  await fs.writeFile(path.join(root, 'ci/ci.yml'), 'version: 3\ntracks:\n  main:\n    steps:\n      test: { run: npm test }\n      deliver: { skip: nothing }\n');
  const [plain] = await workflowPlan(root, 'github');
  const [routed] = await workflowPlan(root, 'github', { routeRunners: true });
  assert.match(plain.content, /vars[.]CORRAL_RUNS_ON/);
  assert.equal(plain.content, routed.content);
  assert.match(routed.content, /vars[.]CORRAL_RUNS_ON/);
  await fs.mkdir(path.dirname(path.join(root, routed.path)), { recursive: true });
  await fs.writeFile(path.join(root, routed.path), routed.content);
  assert.equal((await workflowPlan(root, 'github', { routeRunners: true }))[0].state, 'current');
  assert.notEqual((await workflowPlan(root, 'github'))[0].state, 'modified');
});
