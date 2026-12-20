const test = require('node:test');
const assert = require('node:assert/strict');
const { nextVersion, semverTag } = require('../core/project.cjs');

test('continues a release series and promotes it without another bump', () => {
  assert.equal(nextVersion('v1.2.3', 'patch', 'alpha'), '1.2.4-alpha.1');
  assert.equal(nextVersion('v1.2.4-alpha.1', 'promote', 'alpha'), '1.2.4-alpha.2');
  assert.equal(nextVersion('v1.2.4-alpha.2', 'promote', 'beta'), '1.2.4-beta.1');
  assert.equal(nextVersion('v1.2.4-rc.3', 'promote'), '1.2.4');
  assert.throws(() => nextVersion('v1.2.4-rc.3', 'promote', 'alpha'), /later channel/);
  assert.throws(() => nextVersion('v1.2.4', 'promote'), /later channel/);
});

test('rejects invalid tag forms and preserves large version components', () => {
  assert.equal(semverTag.test('v1.02.3'), false);
  assert.equal(semverTag.test('v1.2.3-rc.01'), false);
  assert.equal(semverTag.test('v1.2.3-rc..1'), false);
  assert.equal(nextVersion('1.2.9007199254740991', 'patch'), '1.2.9007199254740992');
});

test('configuration inventory finds historical JSON files without following a symlink outside the repository', async t => {
  const fs = require('node:fs/promises');
  const os = require('node:os');
  const path = require('node:path');
  const { inventory } = require('../core/project.cjs');
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'corral-project-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const root = path.join(dir, 'repo');
  await fs.mkdir(root);
  await fs.writeFile(path.join(root, 'corral.custom.json'), '{}');
  await fs.writeFile(path.join(dir, 'private.json'), '{}');
  await fs.symlink(path.join(dir, 'private.json'), path.join(root, 'corral.external.json'));
  const files = await inventory(root);
  assert.equal(files.find(file => file.name === 'corral.custom.json').exists, true);
  assert.equal(files.find(file => file.name === 'corral.external.json').exists, false);
});
