'use strict';
// The migrations step of ci/lib/supabase-deploy, run as the runner does, with a fake CLI (npx) and a fake Management API:
// a runner without IPv6 goes through the session pooler, and a refusal of the API is said instead of "IPv6 is not supported".
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const REF = 'abcdefghijklmnopqrst';
const text = fs.readFileSync(path.join(__dirname, '..', 'data', 'ci-lib', 'supabase-deploy', 'action.yml'), 'utf8').replace(/\r\n/g, '\n');
const step = text.slice(text.indexOf('- name: Apply the migrations'), text.indexOf('- name: Deploy the Edge Functions'));
const script = step.slice(step.indexOf('run: |\n') + 7).split('\n').map((l) => l.replace(/^ {8}/, '')).join('\n');
const skip = process.platform === 'win32' ? 'the step runs in bash on Linux' : false;

function run(t, { ipv6 = false, failure = '', api = null, pooler = '' }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'corral-supabase-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.writeFileSync(path.join(dir, 'npx'), `#!/usr/bin/env bash
echo "$* PGPASSWORD=\${PGPASSWORD:-}" >> "${dir}/calls"
case "$*" in
  *--remote=postgresql://*) echo pushed ;;
  *) ${failure ? `echo "${failure}" >&2; exit 1` : ipv6 ? 'echo pushed' : 'echo "IPv6 is not supported on your current network" >&2; exit 1'} ;;
esac
`, { mode: 0o755 });
  fs.writeFileSync(path.join(dir, 'api.cjs'), `const answers = ${JSON.stringify([].concat(api || []))};
globalThis.setTimeout = ((real) => (f, ms) => real(f, ms === 3000 ? 0 : ms))(setTimeout);
globalThis.fetch = async () => { const a = answers.length > 1 ? answers.shift() : answers[0]; return new Response(JSON.stringify(a.body ?? {}), { status: a.status ?? 200 }); };`);
  const r = spawnSync('bash', ['--noprofile', '--norc', '-eo', 'pipefail', '-c', script], { encoding: 'utf8', env: {
    ...process.env, PATH: dir + path.delimiter + process.env.PATH, NODE_OPTIONS: `--require ${dir}/api.cjs`, PGPASSWORD: '',
    SB_VERSION: '3.0.0', SB_REF: REF, SB_INCLUDE_ALL: 'false', SB_DRY_RUN: 'true', SB_POOLER_URL: pooler, SUPABASE_ACCESS_TOKEN: 'token', SUPABASE_DB_PASSWORD: 'p@ss',
  } });
  const calls = fs.existsSync(path.join(dir, 'calls')) ? fs.readFileSync(path.join(dir, 'calls'), 'utf8').trim().split('\n') : [];
  return { code: r.status, out: r.stdout + r.stderr, calls };
}
const primary = (url) => ({ body: [{ database_type: 'READ_REPLICA', connection_string: 'x' }, { database_type: 'PRIMARY', connection_string: url }] });
const POOLER = `postgresql://postgres.${REF}:[YOUR-PASSWORD]@aws-0-eu-west-3.pooler.supabase.com:6543/postgres`;
const TARGET = `--remote=postgresql://postgres.${REF}@aws-0-eu-west-3.pooler.supabase.com:5432/postgres?sslmode=require --yes --dry-run PGPASSWORD=p@ss`;

test('supabase-deploy: with IPv6, the project is reached as before', { skip }, (t) => {
  const r = run(t, { ipv6: true });
  assert.equal(r.code, 0, r.out);
  assert.deepEqual(r.calls, [`--yes supabase@3.0.0 db push --remote=${REF} --yes --dry-run PGPASSWORD=`]);
});

test('supabase-deploy: without IPv6, the session pooler, the password never an argument', { skip }, (t) => {
  const r = run(t, { api: [{ status: 503 }, primary(POOLER)] });
  assert.equal(r.code, 0, r.out);
  assert.equal(r.calls.length, 2);
  assert.ok(r.calls[1].endsWith(TARGET), r.calls[1]);
});

test('supabase-deploy: a refusal of the Management API is named', { skip }, (t) => {
  for (const [status, said] of [[401, /SUPABASE_ACCESS_TOKEN is refused/], [403, /database_pooling_config_read/], [404, /not visible to SUPABASE_ACCESS_TOKEN/]]) {
    const r = run(t, { api: { status } });
    assert.equal(r.code, 1);
    assert.match(r.out, said);
    assert.match(r.out, /::error::.*SUPABASE_POOLER_URL/);
    assert.equal(r.calls.length, 1);
  }
});

test('supabase-deploy: any other failure is not tried again', { skip }, (t) => {
  const r = run(t, { failure: 'syntax error in migration', api: primary(POOLER) });
  assert.equal(r.code, 1);
  assert.equal(r.calls.length, 1);
});

test('supabase-deploy: a pooler URL given is used, never the one of another project or host', { skip }, (t) => {
  const r = run(t, { pooler: POOLER.replace('[YOUR-PASSWORD]', 'typed') });
  assert.equal(r.code, 0, r.out);
  assert.equal(r.calls.length, 1);
  assert.ok(r.calls[0].endsWith(TARGET) && !/typed/.test(r.out + r.calls[0]));
  for (const bad of [POOLER.replace(REF, 'zzzzzzzzzzzzzzzzzzzz'), `postgresql://postgres.${REF}@db.example.com:5432/postgres`, 'nonsense']) {
    const x = run(t, { pooler: bad });
    assert.equal(x.code, 1);
    assert.equal(x.calls.length, 0);
  }
});
