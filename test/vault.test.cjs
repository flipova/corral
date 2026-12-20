const test = require('node:test');
const assert = require('node:assert/strict');
const { createCipheriv, randomBytes, scryptSync } = require('node:crypto');
const { decodeVault, environmentEntries, getEnvironment, importEnvironment } = require('../core/vault.cjs');

function sealFixture(payload, password) {
  const salt = randomBytes(16);
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', scryptSync(password, salt, 32), iv);
  const data = Buffer.concat([cipher.update(JSON.stringify(payload)), cipher.final()]);
  return JSON.stringify({
    v: 1, alg: 'aes-256-gcm', kdf: 'scrypt',
    salt: salt.toString('base64'), iv: iv.toString('base64'),
    data: data.toString('base64'), tag: cipher.getAuthTag().toString('base64'),
  });
}

test('reads authenticated legacy vaults and rejects an incorrect passphrase', async () => {
  const payload = { v: 2, shared: { EXAMPLE: { prod: 'fixture', secret: true } }, repos: {} };
  const encrypted = sealFixture(payload, 'test-passphrase');
  assert.deepEqual(await decodeVault(encrypted, 'test-passphrase'), payload);
  await assert.rejects(decodeVault(encrypted, 'wrong-passphrase'), /Could not open/);
});

test('imports shared and project entries per environment without overwriting existing entries', async () => {
  const payload = {
    v: 2,
    shared: { TOKEN: { prod: 'shared', secret: true }, LEGACY: { value: 'all-environments' } },
    repos: { project: { TOKEN: { prod: 'override', secret: true }, DEV: { dev: 'development' } } },
  };
  const memory = new Map();
  const storage = { get: key => memory.get(key), store: (key, value) => memory.set(key, value) };
  const chosen = environmentEntries(payload, 'project', 'prod');
  assert.equal(chosen.get('TOKEN').value, 'override');
  assert.equal(chosen.has('DEV'), false);
  assert.equal(chosen.get('LEGACY').value, 'all-environments');
  assert.equal(await importEnvironment(storage, '/repo', 'prod', chosen), 2);
  assert.equal(await importEnvironment(storage, '/repo', 'prod', new Map([['TOKEN', { value: 'other' }]])), 0);
  assert.equal((await getEnvironment(storage, '/repo', 'prod')).get('TOKEN').value, 'override');
  assert.equal((await getEnvironment(storage, '/repo', 'dev')).size, 0);
});
