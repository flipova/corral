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
  assert.deepEqual(p.entries.filter(e => e.referenced).map(e => e.key).sort(), ['CLOUDFLARE_API_TOKEN', 'CORRAL_PACKAGES_TOKEN', 'EXPO_PUBLIC_SUPABASE_URL', 'ORG_READ_TOKEN']);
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

test('a variable read in an if: is seen; the settings of the pipeline itself are never said to be missing', () => {
  const wf = "jobs:\n  a:\n    steps:\n      - if: startsWith(github.ref, 'refs/tags/') && vars.CORRAL_REVERIFY_TAGS != 'true'\n        run: x\n      - run: echo vars.NOT_READ\n        if: vars.FEATURE == 'on'\n";
  const refs = refsOf({ workflows: [wf] });
  assert.deepEqual(Object.keys(refs).sort(), ['CORRAL_REVERIFY_TAGS', 'FEATURE']);
  assert.deepEqual(plan({ rows: [], refs, env: 'prod' }).missing.map(m => m.key), ['FEATURE']);
});

function mock({ picks = [], confirm = true, plan: pl, keys = {} } = {}) {
  const calls = [];
  const queue = [...picks];
  const storage = new Map();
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
    vault: { plan: async () => pl, keys: async () => keys, resolve: async () => [], targets: async () => ({ entries: pl?.entries || [], missing: pl?.missing || [] }) },
    storage: { get: async key => storage.get(key), set: async (key, value) => storage.set(key, value) },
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

test('remote and clean: inventory is filtered, clean previews and deletes only the selected stale entry', async () => {
  const c = mock({ keys: { ORG_READ_TOKEN: { secret: true, envs: ['prod'] }, NEW_KEY: { secret: false, envs: ['dev'] } }, plan: { entries: [], missing: [] } });
  const result = await plugin.remote({ repo: 'flipova.app' }, c);
  const rows = result.view.rows;
  assert.strictEqual(result.view.selectionScope, 'visible');
  assert.ok(rows.some(x => x.cells.name === 'ORG_READ_TOKEN' && x.facets.state.includes('published')));
  assert.ok(rows.some(x => x.cells.name === 'NEW_KEY' && x.facets.state.includes('missing')));
  const stale = rows.filter(x => x.cells.name === 'OLD_DEPLOY_KEY');
  assert.strictEqual(stale.length, 2);
  assert.ok(stale.every(x => x.facets.state.includes('extra')));
  const preview = await plugin.clean({ repo: 'flipova.app' }, c);
  assert.deepStrictEqual(preview.view.filter, { state: 'extra' });
  assert.strictEqual(c.calls.filter(x => x[2] === 'delete').length, 0);
  const chosen = preview.view.rows.find(x => x.cells.name === 'OLD_DEPLOY_KEY' && x.cells.kind === 'secret');
  assert.ok(chosen);
  await plugin['delete-selected']({ repo: 'flipova.app', ids: chosen.id }, c);
  assert.deepStrictEqual(c.calls.filter(x => x[2] === 'delete').map(x => x.slice(1).join(' ')), ['secret delete OLD_DEPLOY_KEY --repo flipova/flipova.app --env production']);
});
