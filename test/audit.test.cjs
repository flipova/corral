const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { createAudit, auditLocation } = require('../core/audit.cjs');

test('audit delivery is explicit and checkpoints only accepted batches', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'corral-audit-'));
  t.after(() => fs.rm(root, { force: true, recursive: true }));
  const requests = [];
  let ok = false;
  const audit = createAudit(root, async (url, init) => {
    requests.push({ url, init });
    return new Response(null, { status: ok ? 204 : 503 });
  });
  const url = 'https://audit.example.com/records';
  await audit.record('github.com/example/project', 'Test operation');
  assert.equal(requests.length, 0);
  await assert.rejects(audit.publish(url, 'fixture-token'), /HTTP 503/);
  ok = true;
  assert.equal(await audit.publish(url, 'fixture-token'), 1);
  assert.equal(await audit.publish(url), 0);
  assert.equal(requests.length, 2);
  assert.equal(requests[0].init.redirect, 'error');
  assert.equal(requests[0].init.headers['Idempotency-Key'], requests[1].init.headers['Idempotency-Key']);
  assert.doesNotMatch(requests[1].init.body, /fixture-token/);
  assert.throws(() => auditLocation('https://user:token@audit.example.com')); // pragma: allowlist secret (test data)
});

test('imports only matching records from a verified legacy chain and deduplicates replay', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'corral-legacy-audit-'));
  t.after(() => fs.rm(root, { force: true, recursive: true }));
  const { createHash } = require('node:crypto');
  const { parseLegacyAudit } = require('../core/audit.cjs');
  let previous = 'genesis';
  const row = value => {
    const body = { ts: '2026-03-01T10:00:00Z', ...value, prev: previous };
    const hash = createHash('sha256').update(previous + JSON.stringify(body)).digest('hex');
    previous = hash;
    return JSON.stringify({ ...body, hash });
  };
  const first = row({ repos: ['sample'], cmd: 'git commit', who: 'developer', decision: 'allowed', args: ['secret'] });
  const result = row({ cmd: 'result', of: previous, exit: 0 });
  const other = row({ repos: ['other'], cmd: 'git pull' });
  const files = [['audit-1.jsonl', first], ['audit.jsonl', result + '\n' + other]];
  const plan = parseLegacyAudit(files, 'github.com/acme/sample');
  assert.equal(plan.rows.length, 2);
  assert.equal(plan.truncated, false);
  assert.doesNotMatch(JSON.stringify(plan), /secret|git pull/);
  assert.throws(() => parseLegacyAudit([['audit.jsonl', first.replace('git commit', 'git push')]], 'sample'), /Broken/);
  assert.equal(parseLegacyAudit(files.slice(1), 'sample').truncated, true);
  const audit = createAudit(root);
  assert.equal(await audit.importLegacy(plan.rows), 2);
  assert.equal(await audit.importLegacy(plan.rows), 0);
});
