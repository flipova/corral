const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { checkPolicies } = require('../core/policy.cjs');

test('honors policy deny, GitHub rank ceilings and separately approved operations', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'corral-policy-'));
  t.after(() => fs.rm(root, { force: true, recursive: true }));
  const file = path.join(root, 'corral.policy.json');
  const provider = { identity: async () => 'maintainer', githubPermission: async () => 'write' };
  const doc = { roles: { admin: ['maintainer'] }, github: true, approvals: { required: 1 } };
  await fs.writeFile(file, JSON.stringify({ ...doc, deny: ['git push'] }));
  await assert.rejects(checkPolicies([root], 'publish', provider), /policy denies/);
  await assert.rejects(checkPolicies([root], 'publishRelease', provider), /requires the admin role/);
  await checkPolicies([root], 'save', provider);
  await assert.rejects(checkPolicies([root], 'publishRelease', {
    ...provider, githubPermission: async () => 'admin',
  }), /requires separate approval/);
  await fs.writeFile(file, 'invalid');
  await assert.rejects(checkPolicies([root], 'save', provider), /Invalid JSON/);
});
