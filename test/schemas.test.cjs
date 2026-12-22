'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const S = require('../core/schemas.cjs');
const config = require('../core/config.cjs');

test('a new Corral file has every key, explained in $doc, and passes its check', async () => {
  for (const kind of ['work', 'licenses', 'ecosystems', 'ai', 'release', 'product']) {
    const data = S.template(kind, 'fr');
    assert.ok(data.$doc && data.$doc[''], kind + ' explains itself');
    assert.deepEqual(await config.inspect(kind, data), [], kind);
    assert.deepEqual(S.missingKeys(kind, data).filter(k => !k.optional), [], kind + ' lacks nothing');
  }
  const policy = S.template('policy');
  assert.ok(['default', 'roles', 'github', 'approvals', 'deny', 'require', 'remote'].every(k => Object.hasOwn(policy, k)));
  assert.equal(policy.audit, undefined, 'an optional key without a neutral value is only explained');
  assert.match(policy.$doc.audit, /Optional, example/);
  policy.roles.admin = ['ana'];
  assert.deepEqual(await config.inspect('policy', policy), []);
});

test('missing keys are found and filled with their explanation, existing values kept', () => {
  const text = JSON.stringify({ $doc: { '': 'x' }, types: ['feat'], requireIssue: true });
  const missing = S.missingKeys('work', JSON.parse(text), 'fr');
  assert.ok(missing.find(k => k.key === 'autoLabel').doc.includes('Étiqueter'));
  assert.equal(missing.find(k => k.key === 'types'), undefined);
  const r = S.fill('work', text, { autoLabel: false, types: ['x'], reviewers: ['bob'] }, 'fr');
  const out = JSON.parse(r.text);
  assert.deepEqual(r.added, ['autoLabel', 'reviewers']);
  assert.deepEqual(out.types, ['feat'], 'never overwritten');
  assert.equal(out.autoLabel, false); assert.ok(out.$doc.autoLabel);
  assert.throws(() => S.fill('work', text, { autoLabel: 'yes' }), /true or false/);
  assert.throws(() => S.fill('work', text, { nope: 1 }), /Unknown key/);
  const eco = S.missingKeys('ecosystems', { $doc: {}, nim: { markers: ['x.nimble'], commands: { test: 'nimble test' } } });
  assert.deepEqual(eco.map(k => k.entry + '.' + k.key), ['nim.label', 'nim.setup', 'nim.purl', 'nim.deliverable']);
  assert.ok(JSON.parse(S.fill('ecosystems', JSON.stringify({ nim: { markers: [], commands: {} } }), { 'nim.label': 'Nim' }).text).nim.label === 'Nim');
});

test('$doc is never read as data, and the editor schemas are up to date', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'corral-doc-'));
  await fs.writeFile(path.join(dir, 'corral.ecosystems.json'), JSON.stringify(S.template('ecosystems')));
  const { loadDeclared } = await import('../services/ecosystem.mjs');
  assert.deepEqual(loadDeclared(dir), ['zig']);
  const rows = await config.scan(dir, 'starter');
  assert.deepEqual(Object.keys(rows.find(r => r.kind === 'ecosystems').data), ['zig']);
  await fs.rm(dir, { recursive: true, force: true });
  execFileSync(process.execPath, [path.join(__dirname, '..', 'scripts', 'json-schemas.cjs'), '--check']);
});
