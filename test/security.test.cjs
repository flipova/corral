const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { scanTrackedFiles } = require('../core/security.cjs');

test('reports filenames and credential categories without including credential values', async t => {
  const temporary = await fs.mkdtemp(path.join(os.tmpdir(), 'corral-security-'));
  t.after(() => fs.rm(temporary, { recursive: true, force: true }));
  const root = path.join(temporary, 'repo');
  await fs.mkdir(root);
  const marker = 'ghp_' + 'X'.repeat(30);
  await fs.writeFile(path.join(root, 'config.env'), 'API_TOKEN=' + marker);
  await fs.writeFile(path.join(root, 'notes'), 'user@example.org and http://app.internal');
  await fs.writeFile(path.join(temporary, 'outside'), marker);
  await fs.symlink(path.join(temporary, 'outside'), path.join(root, 'linked'));
  const report = await scanTrackedFiles(root, ['config.env', 'notes', 'linked']);
  assert.deepEqual(report, {
    findings: [{ name: 'config.env', detail: 'token', ok: false }], checked: 2, skipped: 1,
  });
  assert.doesNotMatch(JSON.stringify(report), new RegExp(marker));
});
