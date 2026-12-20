const test = require('node:test');
const assert = require('node:assert/strict');
const { githubProtection, runnerRouting, routingValue, adoptRunnerRouting } = require('../core/infrastructure.cjs');

test('adds protection to the actual default branch without modifying existing rulesets', async () => {
  const calls = [];
  let rules = [{ type: 'pull_request' }];
  const api = async (route, options) => {
    calls.push({ route, options });
    if (!route) return { default_branch: 'trunk' };
    if (route === '/rules/branches/trunk') return rules;
    if (route.startsWith('/rulesets?')) return [{ name: 'Team rules' }];
    if (route === '/rulesets') return { id: 8 };
    throw Error('unexpected route');
  };
  assert.deepEqual(await githubProtection(api), { branch: 'trunk', rules: ['pull_request'] });
  await assert.rejects(githubProtection(api, 'main'), /default branch changed/);
  assert.equal((await githubProtection(api, 'trunk')).changed, true);
  assert.deepEqual(calls.at(-1), {
    route: '/rulesets',
    options: { body: {
      name: 'Corral default branch protection', target: 'branch', enforcement: 'active', bypass_actors: [],
      conditions: { ref_name: { include: ['refs/heads/trunk'], exclude: [] } },
      rules: [{ type: 'deletion' }, { type: 'non_fast_forward' }],
    } },
  });
  rules = [{ type: 'deletion' }, { type: 'non_fast_forward' }];
  assert.equal((await githubProtection(api, 'trunk')).changed, false);
  assert.equal(calls.filter(call => call.route === '/rulesets').length, 1);
});

test('sets runner routing without masking an authorization error or changing unrelated workflow lines', async () => {
  const value = routingValue('Self-hosted', 'corral, linux, corral');
  assert.equal(value, '["self-hosted","corral","linux"]');
  assert.equal(routingValue('Hosted', 'ubuntu-latest'), '"ubuntu-latest"');
  assert.throws(() => routingValue('Self-hosted', 'invalid label'), /runner labels/);
  const calls = [];
  const api = async (route, options) => {
    calls.push({ route, options });
    if (options.method === 'PUT') throw Object.assign(Error('Missing'), { status: 404 });
  };
  await runnerRouting(api, null, value);
  assert.deepEqual(calls.map(call => call.options.method), ['PUT', 'POST']);
  await assert.rejects(runnerRouting(async () => { throw Object.assign(Error('Forbidden'), { status: 403 }); }, null, value), /Forbidden/);
  const original = 'jobs:\r\n  linux:\r\n    runs-on: ubuntu-latest # example\r\n      run: |\r\n        runs-on: ubuntu-latest\r\n  windows:\r\n    runs-on: windows-latest\r\n';
  const adopted = adoptRunnerRouting(original);
  assert.match(adopted, /CORRAL_RUNS_ON.*# example\r\n/);
  assert.match(adopted, /        runs-on: ubuntu-latest\r\n/);
  assert.match(adopted, /    runs-on: windows-latest\r\n/);
});

test('runner label writes are additive and a busy runner cannot be removed', async () => {
  const { githubRunnerChange } = require('../core/infrastructure.cjs');
  const writes = [];
  let busy = true;
  const api = async (route, options) => {
    if (!options) return { id: 8, busy };
    writes.push({ route, options });
  };
  await githubRunnerChange(api, 8, 'add-labels', 'linux, corral');
  assert.deepEqual(writes, [{ route: '/actions/runners/8/labels', options: { body: { labels: ['linux', 'corral'] } } }]);
  await assert.rejects(githubRunnerChange(api, 8, 'remove'), /current job/);
  busy = false;
  await githubRunnerChange(api, 8, 'remove');
  assert.deepEqual(writes.at(-1), { route: '/actions/runners/8', options: { method: 'DELETE' } });
});

test('adds GitHub review and tag rulesets on the selected release channels', async () => {
  const { protectGithubChannels } = require('../core/infrastructure.cjs');
  const sets = [];
  const api = async (route, options) => {
    if (!route) return { default_branch: 'trunk' };
    if (route.startsWith('/rulesets?')) return sets;
    sets.push({ ...options.body, id: sets.length + 1 });
  };
  assert.equal((await protectGithubChannels(api, 'trunk', 2)).length, 2);
  assert.ok(sets[0].conditions.ref_name.include.includes('refs/heads/trunk'));
  assert.ok(sets[0].conditions.ref_name.include.includes('refs/heads/alpha'));
  assert.equal(sets[0].rules.at(-1).parameters.required_approving_review_count, 2);
  assert.equal(sets[1].target, 'tag');
  assert.ok(sets[1].rules.some(rule => rule.type === 'update'));
  assert.deepEqual(await protectGithubChannels(api, 'trunk', 1), []);
  assert.equal(sets[0].rules.at(-1).parameters.required_approving_review_count, 2);
});
