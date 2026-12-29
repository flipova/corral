'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { legacyWorkflows } = require('../core/conformity.cjs');
test('every workflow besides the generated pipeline is found', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'legacy-'));
  const wf = path.join(dir, '.github', 'workflows');
  fs.mkdirSync(wf, { recursive: true });
  fs.writeFileSync(path.join(wf, 'tests.yml'), 'name: tests\njobs:\n  # corral:block lint\n  lint: {}\n  # corral:end lint\n');
  fs.writeFileSync(path.join(wf, 'release.yml'), '# corral-pipeline v4 kind:node\njobs: {}\n');
  fs.writeFileSync(path.join(wf, 'other.yml'), 'name: other\n');
  assert.deepStrictEqual((await legacyWorkflows(dir)).sort(), ['.github/workflows/other.yml', '.github/workflows/tests.yml']);
});

const C = require('../core/conformity.cjs');
/** A repository with these files. */
function repo(files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'conform-')); fs.mkdirSync(path.join(dir, '.git'));
  for (const [f, text] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), text); }
  return dir;
}
const contract = companions => 'version: 3\n' + companions + 'tracks:\n  main:\n    steps:\n      test:\n        run: npm test\n      deliver:\n        skip: nothing to deliver\n';
const row = async dir => (await C.check(dir, { origin: async () => 'x', tracked: async () => [], status: async () => null, forge: async () => 'github' })).find(r => r.id === 'legacy-ci');

test('a workflow the contract names is kept, another one is not, a missing one is said', async () => {
  const files = { '.github/workflows/release.yml': '# corral-pipeline v4\n', '.github/workflows/backup.yml': 'name: backup\n', '.github/workflows/old.yml': 'name: old\n' };
  const dir = repo({ ...files, 'ci/ci.yml': contract('companions:\n  backup.yml: the nightly backup, on a schedule\n  gone.yml: a build on demand, no release\n') });
  assert.deepStrictEqual(await legacyWorkflows(dir), ['.github/workflows/old.yml']);
  const r = await row(dir); assert.equal(r.ok, false); assert.match(r.detail, /old\.yml, gone\.yml .*missing/);
  assert.equal((await row(repo({ ...files, '.github/workflows/old.yml': '# corral-pipeline v4\n', 'ci/ci.yml': contract('companions:\n  backup.yml: the nightly backup, on a schedule\n') }))).ok, true);
  assert.equal((await legacyWorkflows(repo({ ...files, 'ci/ci.yml': 'companions:\n not yaml: [' }))).length, 2, 'an unreadable contract keeps nothing by itself');
});

test('companions: a file and a reason, kept when the contract is written again', async () => {
  const ci = await import('../services/ci-contract.mjs');
  const c = ci.parseContract(contract('companions:\n  backup.yml: the nightly backup, on a schedule\n'));
  assert.deepStrictEqual(c.companions, { 'backup.yml': 'the nightly backup, on a schedule' });
  assert.deepStrictEqual(ci.parseContract(ci.writeContract(c.steps, ci.keepTop(c))).companions, c.companions);
  for (const bad of ['companions: [a.yml]\n', 'companions:\n  release.yml: the pipeline itself, twice\n', 'companions:\n  ../x.yml: somewhere else entirely\n', 'companions:\n  a.yml: short\n'])
    assert.throws(() => ci.parseContract(contract(bad)), /companions/);
});

test('.gitignore: the example file stays followed, whatever the order it was written in', async () => {
  const text = async before => (await C.propose(repo({ '.gitignore': before }), 'gitignore', { repo: 'x', env: {} })).text;
  assert.match(await text('.env\n!.env.example\n'), /\.env\.\*\n!\.env\.example\n$/);
  assert.match(await text('.env\n!.env.example\n\n.env.*\n'), /\.env\.\*\n[^]*!\.env\.example\n$/, 'written by an older Corral');
  assert.match(await text('dist/\n'), /\.env\n\.env\.\*\n!\.env\.example\n$/);
});

test('LICENSE: the one the project declares, never a name left to fill', async () => {
  const of = (files, env = {}) => C.propose(repo(files), 'license', { repo: 'x', env, holder: 'Your company name' });
  assert.match((await of({ 'package.json': '{"license":"MIT"}' }, { CORRAL_ORG: 'flipova' })).text, /^MIT License\n\nCopyright \(c\) \d+ flipova\n/);
  assert.match((await of({}, { CORRAL_LICENSE_HOLDER: 'Flipova' })).text, /^Copyright \(c\) \d+ Flipova\. All rights/);
  assert.equal(await of({ 'package.json': '{"license":"Apache-2.0"}' }), null);
});
