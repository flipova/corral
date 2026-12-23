'use strict';
const test = require('node:test');
// the plugins live in the library (corral.plugins), beside Corral: CORRAL_PLUGINS_DIR, or a clone next to it
const LIB = require('../core/plugins.cjs').defaultLibrary();
if (!LIB) { test('plugins of the library', { skip: 'no corral.plugins clone beside Corral (CORRAL_PLUGINS_DIR)' }, () => {}); return; }
const assert = require('node:assert');
const plugin = require(LIB + '/github-forge/index.cjs');
const { refsOf, plan, orgLevelAllowed } = require('../core/vaultplan.cjs');

const WF = `on: push
jobs:
  verify:
    runs-on: x
    steps:
      - uses: ./ci/lib/node-install
        with:
          packages-token: "\${{ secrets.CORRAL_PACKAGES_TOKEN || github.token }}"
          token: \${{ secrets.ORG_READ_TOKEN }}
      - run: echo \${{ vars.CORRAL_RUNS_ON }} \${{ secrets.GITHUB_TOKEN }}
  deliver:
    environment: \${{ 'production' }}
    steps:
      - run: deploy \${{ secrets.CLOUDFLARE_API_TOKEN }} \${{ vars.EXPO_PUBLIC_SUPABASE_URL }}
`;
const DB = 'registries:\n  gp:\n    token: ${{ secrets.CORRAL_PACKAGES_TOKEN }}\n';

test('levels: what the checks read goes to the repository, what deliveries read to the environment, Dependabot apart', () => {
  const refs = refsOf({ workflows: [WF], dependabot: DB });
  assert.deepStrictEqual(Object.keys(refs).sort(), ['CLOUDFLARE_API_TOKEN', 'CORRAL_PACKAGES_TOKEN', 'CORRAL_RUNS_ON', 'EXPO_PUBLIC_SUPABASE_URL', 'ORG_READ_TOKEN']);
  const rows = [
    { key: 'ORG_READ_TOKEN', value: 'a', secret: true }, { key: 'CORRAL_PACKAGES_TOKEN', value: 'b', secret: true },
    { key: 'CLOUDFLARE_API_TOKEN', value: 'c', secret: true }, { key: 'EXPO_PUBLIC_SUPABASE_URL', value: 'https://p', secret: false },
    { key: 'SENTRY_DSN', value: 'same', secret: false }, { key: 'FEATURE', value: 'prod', secret: false },
  ];
  const others = { staging: [{ key: 'SENTRY_DSN', value: 'same' }, { key: 'FEATURE', value: 'staging' }] };
  const p = plan({ rows, others, refs, env: 'prod' });
  const by = Object.fromEntries(p.entries.map(e => [e.key, [e.level, e.environment, e.dependabot]]));
  assert.deepStrictEqual(by, {
    ORG_READ_TOKEN: ['repository', '', false], CORRAL_PACKAGES_TOKEN: ['repository', '', true],
    CLOUDFLARE_API_TOKEN: ['environment', 'production', false], EXPO_PUBLIC_SUPABASE_URL: ['environment', 'production', false],
    SENTRY_DSN: ['repository', '', false], FEATURE: ['environment', 'production', false],
  });
  assert.deepStrictEqual(plan({ rows: [], refs, env: 'prod' }).missing.map(m => m.key).sort(), ['CLOUDFLARE_API_TOKEN', 'CORRAL_PACKAGES_TOKEN', 'EXPO_PUBLIC_SUPABASE_URL', 'ORG_READ_TOKEN']);
  assert.ok(plan({ rows, others, refs, env: 'dev' }).entries.every(e => e.level === 'repository'));
  assert.strictEqual(orgLevelAllowed({ visibility: 'private', plan: 'free' }), false);
  assert.strictEqual(orgLevelAllowed({ visibility: 'private', plan: '' }), false);
  assert.strictEqual(orgLevelAllowed({ visibility: 'public' }), true);
  assert.strictEqual(orgLevelAllowed({ visibility: 'private', plan: 'team' }), true);
});

function mock({ picks = [], confirm = true, plan: pl, keys = {} } = {}) {
  const calls = [];
  const queue = [...picks];
  return {
    calls,
    fleet: async () => [{ name: 'flipova.app', dir: '/w/flipova.app', cloned: true }],
    exec: async (program, args, opts) => {
      calls.push([program, ...args, ...(opts?.input !== undefined ? ['<stdin:' + opts.input + '>'] : [])]);
      if (program === 'git') return { code: 0, stdout: 'https://github.com/flipova/flipova.app.git\n' };
      if (args[0] === 'api' && args[1] === 'repos/flipova/flipova.app') return { code: 0, stdout: '{"visibility":"private"}' };
      if (args[0] === 'api' && args[1] === 'orgs/flipova') return { code: 0, stdout: '{"plan":{"name":"free"}}' };
      if (args[0] === 'api' && /environments$/.test(args[1])) return { code: 0, stdout: '["production"]' };
      if (args[1] === 'list' && args.includes('--env')) return { code: 0, stdout: '[{"name":"OLD_DEPLOY_KEY","updatedAt":"2026-01-01"}]' };
      if (args[0] === 'secret' && args[1] === 'list' && !args.includes('--app')) return { code: 0, stdout: '[{"name":"ORG_READ_TOKEN","updatedAt":"2026-12-01"}]' };
      if (args[1] === 'list') return { code: 0, stdout: '[]' };
      if (args[0] === 'api' && /organization-/.test(args[1])) return { code: 0, stdout: '[]' };
      return { code: 0, stdout: '' };
    },
    vault: { plan: async () => pl, keys: async () => keys, resolve: async () => [] },
    pick: async (items) => { const want = queue.shift(); if (Array.isArray(want)) return items.filter(i => want.includes(i.id ?? i)); return items.find(i => (i.id ?? i) === want) || null; },
    confirm: async () => confirm,
    input: async () => null,
    out: () => {},
  };
}

test('publish: secrets on the standard input, each at its level, Dependabot too; no organization on a free private repository', async () => {
  const pl = { missing: [], entries: [
    { key: 'ORG_READ_TOKEN', value: 'tok', secret: true, level: 'repository', environment: '', dependabot: true, why: '' },
    { key: 'CLOUDFLARE_API_TOKEN', value: 'cf', secret: true, level: 'environment', environment: 'production', dependabot: false, why: '' },
    { key: 'EXPO_PUBLIC_SUPABASE_URL', value: 'https://p', secret: false, level: 'environment', environment: 'production', dependabot: false, why: '' }] };
  const c = mock({ picks: [['ORG_READ_TOKEN', 'CLOUDFLARE_API_TOKEN', 'EXPO_PUBLIC_SUPABASE_URL'], 'plan'], plan: pl });
  let offered;
  const pick = c.pick; c.pick = async (items, o) => { if (o?.title === 'Where on GitHub') offered = items.map(i => i.id); return pick(items, o); };
  const r = await plugin.publish({ repo: 'flipova.app', env: 'prod' }, c);
  assert.deepStrictEqual(offered, ['plan', 'repository', 'environment']);
  const gh = c.calls.filter(x => x[0] === 'gh' && /set$/.test(x[2])).map(x => x.slice(1).join(' '));
  assert.deepStrictEqual(gh, [
    'secret set ORG_READ_TOKEN --repo flipova/flipova.app <stdin:tok>',
    'secret set ORG_READ_TOKEN --repo flipova/flipova.app --app dependabot <stdin:tok>',
    'secret set CLOUDFLARE_API_TOKEN --repo flipova/flipova.app --env production <stdin:cf>',
    'variable set EXPO_PUBLIC_SUPABASE_URL --repo flipova/flipova.app --env production --body https://p',
  ]);
  assert.ok(r.rows.every(x => x.state === 'ok'));
});

test('remote and clean: compared with the vault and the pipeline, stale ones deleted after the choice', async () => {
  const c = mock({ keys: { ORG_READ_TOKEN: { secret: true, envs: ['prod'] }, NEW_KEY: { secret: false, envs: ['dev'] } }, plan: { entries: [], missing: [] } });
  const r = await plugin.remote({ repo: 'flipova.app' }, c);
  assert.deepStrictEqual(r.rows.map(x => [x.name, x.status]), [['ORG_READ_TOKEN', 'in the vault'], ['OLD_DEPLOY_KEY', 'not in the vault'], ['OLD_DEPLOY_KEY', 'not in the vault'], ['NEW_KEY', 'not on GitHub']]);
  const d = mock({ keys: { ORG_READ_TOKEN: { secret: true, envs: ['prod'] } }, plan: { entries: [], missing: [] }, picks: [['0']] });
  const cr = await plugin.clean({ repo: 'flipova.app' }, d);
  assert.deepStrictEqual(d.calls.filter(x => x[2] === 'delete').map(x => x.slice(1).join(' ')), ['secret delete OLD_DEPLOY_KEY --repo flipova/flipova.app --env production']);
  assert.strictEqual(cr.rows[0].status, 'deleted');
});
