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

test('vault: keys to fill are declared without values and never overwrite one', () => {
  const vf = require('../core/vaultfile.cjs');
  let p = vf.setEntry(vf.empty(), 'app', 'SUPABASE_URL', ['prod'], 'https://x.supabase.co', false);
  const r = vf.declareEntries(p, [
    { scope: 'app', key: 'SUPABASE_URL', envs: ['staging', 'prod'], secret: false, note: 'Project settings, API', url: 'https://supabase.com/dashboard' },
    { scope: 'shared', key: 'CLOUDFLARE_API_TOKEN', envs: ['staging', 'prod'] },
    { scope: 'shared', key: 'CLOUDFLARE_API_TOKEN', envs: ['staging'] },
  ]);
  assert.deepEqual(r.added.map(a => a.scope + ':' + a.key + ':' + a.envs.join('+')), ['app:SUPABASE_URL:staging', 'shared:CLOUDFLARE_API_TOKEN:staging+prod']);
  assert.equal(vf.get(r.payload, 'app', 'SUPABASE_URL', 'prod'), 'https://x.supabase.co');
  assert.deepEqual(vf.resolve(r.payload, 'app', 'staging').map(x => x.key), []);
  const inv = vf.inventory(r.payload);
  const k = inv.find(s => s.scope === 'app').keys[0];
  assert.deepEqual([k.envs, k.pending, k.note], [['prod'], ['staging'], 'Project settings, API']);
  assert.equal(inv.find(s => s.scope === 'shared').keys[0].secret, true);
  // filling one environment removes it from what is pending
  p = vf.setEntry(r.payload, 'app', 'SUPABASE_URL', ['staging'], 'https://s.supabase.co');
  assert.equal(vf.inventory(p).find(s => s.scope === 'app').keys[0].pending, undefined);
  assert.equal(vf.declareEntries(p, [{ scope: 'app', key: 'SUPABASE_URL', envs: ['staging', 'prod'] }]).added.length, 0);
  assert.throws(() => vf.declareEntries(p, [{ scope: 'shared', key: 'bad-key' }]), /Invalid key/);
});

test('vault: values from a form go where the vault has none; empty ones wait as to fill', () => {
  const vf = require('../core/vaultfile.cjs');
  const p = vf.setEntry(vf.empty(), 'app', 'URL', ['prod'], 'https://prod', false);
  const r = vf.fillEntries(p, [
    { scope: 'app', key: 'URL', env: 'prod', value: 'https://other' },
    { scope: 'app', key: 'URL', env: 'staging', value: 'https://staging' },
    { scope: 'app', key: 'URL', env: 'dev', value: '' },
    { scope: 'shared', key: 'TOKEN', env: 'prod', value: 's3cret', secret: true },
  ]);
  assert.deepEqual([r.set.length, r.pending.length, r.kept.length], [2, 1, 1]);
  assert.equal(vf.get(r.payload, 'app', 'URL', 'prod'), 'https://prod');
  assert.equal(vf.get(r.payload, 'app', 'URL', 'staging'), 'https://staging');
  const k = vf.inventory(r.payload).find(s => s.scope === 'app').keys[0];
  assert.deepEqual([k.envs, k.pending], [['staging', 'prod'], ['dev']]);
  assert.equal(vf.inventory(r.payload).find(s => s.scope === 'shared').keys[0].secret, true);
});

test('vault: a transport file is sealed by its own password and merges without losing values', async () => {
  const vf = require('../core/vaultfile.cjs');
  let mine = vf.setEntry(vf.empty(), 'app', 'URL', ['prod'], 'https://mine', false);
  let theirs = vf.setEntry(vf.empty(), 'app', 'URL', ['prod', 'staging'], 'https://theirs', false);
  theirs = vf.setEntry(theirs, 'shared', 'TOKEN', ['prod'], 'tok-123');
  const sealed = await vf.exportSealed(theirs, 'a long transport password');
  const text = JSON.stringify(sealed);
  assert.equal(sealed.kind, 'corral-vault-transport');
  assert.doesNotMatch(text, /tok-123|TOKEN|https:\/\/theirs/);
  await assert.rejects(vf.exportSealed(theirs, 'short'), /12 characters/);
  await assert.rejects(vf.importSealed(sealed, 'a wrong password here'), /Wrong export password/);
  const back = await vf.importSealed(JSON.parse(text), 'a long transport password');
  const keep = vf.mergePayload(mine, back, 'keep');
  assert.equal(vf.get(keep.payload, 'app', 'URL', 'prod'), 'https://mine');
  assert.equal(vf.get(keep.payload, 'app', 'URL', 'staging'), 'https://theirs');
  assert.equal(vf.get(keep.payload, 'shared', 'TOKEN', 'prod'), 'tok-123');
  assert.deepEqual([keep.added, keep.replaced, keep.kept], [2, 0, 1]);
  const win = vf.mergePayload(mine, back, 'theirs');
  assert.equal(vf.get(win.payload, 'app', 'URL', 'prod'), 'https://theirs');
  const all = vf.mergePayload(mine, back, 'replace');
  assert.equal(all.payload.exported, undefined);
  assert.equal(vf.get(all.payload, 'shared', 'TOKEN', 'prod'), 'tok-123');
});

test('vault: a value copied from another entry is read inside the vault, and a missing source waits as to fill', () => {
  const vf = require('../core/vaultfile.cjs');
  const p = vf.setEntry(vf.empty(), 'shared', 'TOKEN', ['prod'], 's3cret', true);
  const r = vf.fillEntries(p, [
    { scope: 'app', key: 'TOKEN', env: 'prod', from: { scope: 'shared', key: 'TOKEN', env: 'prod' } },
    { scope: 'app', key: 'TOKEN', env: 'dev', from: { scope: 'shared', key: 'TOKEN', env: 'dev' } },
  ]);
  assert.equal(vf.get(r.payload, 'app', 'TOKEN', 'prod'), 's3cret');
  assert.deepEqual([r.set.length, r.pending.length, r.copied.length, r.missing.length], [1, 1, 1, 1]);
  assert.ok(!JSON.stringify(r.copied).includes('s3cret'));
});

test('vault: values from elsewhere are compared without any value back, and replaced only where they changed', () => {
  const vf = require('../core/vaultfile.cjs');
  let p = vf.setEntry(vf.empty(), 'shared', 'TOKEN', ['prod'], 'old', true);
  p = vf.setEntry(p, 'app', 'URL', ['prod'], 'https://a', false);
  const c = vf.compareEntries(p, [{ repo: 'app', key: 'TOKEN', env: 'prod', value: 'old' }, { scope: 'app', key: 'URL', env: 'prod', value: 'https://b' }, { scope: 'app', key: 'URL', env: 'dev', value: 'x' }]);
  assert.deepEqual(c.map(x => x.state), ['same', 'different', 'absent']);
  assert.ok(!JSON.stringify(c).includes('https://a'));
  const u = vf.updateEntries(p, [{ scope: 'shared', key: 'TOKEN', env: 'prod', value: 'new' }, { scope: 'app', key: 'URL', env: 'prod', value: 'https://a' }]);
  assert.deepEqual([u.updated.length, u.same.length], [1, 1]);
  assert.equal(vf.get(u.payload, 'shared', 'TOKEN', 'prod'), 'new');
});
