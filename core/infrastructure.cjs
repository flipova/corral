'use strict';

const RULESET = 'Corral default branch protection';

function branchName(value) {
  if (typeof value !== 'string' || !value || value.startsWith('-') || /[\s\x00-\x1f*?\[\]~^:\\]/.test(value)) {
    throw Error('The forge did not return a valid default branch.');
  }
  return value;
}

async function githubProtection(api, expectedBranch) {
  const repository = await api('');
  const branch = branchName(repository.default_branch);
  const scope = '/rules/branches/' + encodeURIComponent(branch);
  if (!expectedBranch) {
    const rules = await api(scope);
    return { branch, rules: rules.map(rule => rule.type) };
  }
  if (branch !== expectedBranch) throw Error('The default branch changed. Review the protection again.');
  const rules = await api(scope);
  if (['deletion', 'non_fast_forward'].every(type => rules.some(rule => rule.type === type))) {
    return { branch, changed: false };
  }
  const sets = await api('/rulesets?per_page=100', { paginate: true });
  if (sets.some(set => set.name === RULESET)) {
    throw Error('A Corral ruleset already exists with different settings. Review it in the forge.');
  }
  await api('/rulesets', { body: {
    name: RULESET, target: 'branch', enforcement: 'active', bypass_actors: [],
    conditions: { ref_name: { include: ['refs/heads/' + branch], exclude: [] } },
    rules: [{ type: 'deletion' }, { type: 'non_fast_forward' }],
  } });
  return { branch, changed: true };
}

const CHANNELS = ['main', 'master', 'staging', 'dev', 'alpha', 'beta', 'rc'];

async function protectGithubChannels(api, expectedBranch, reviews) {
  if (!Number.isInteger(reviews) || reviews < 0 || reviews > 6) throw Error('Choose between zero and six required reviews.');
  const branch = branchName((await api('')).default_branch);
  if (branch !== expectedBranch) throw Error('The default branch changed. Review the protection again.');
  const names = ['Corral branch and channel reviews', 'Corral release tag protection'];
  const sets = await api('/rulesets?per_page=100', { paginate: true });
  for (const set of sets.filter(set => names.includes(set.name))) {
    // Existing rules may have been customized by an administrator. Keep them intact.
    if (set.enforcement !== 'active') throw Error('An existing Corral ruleset is inactive. Review it in GitHub.');
  }
  const created = [];
  if (!sets.some(set => set.name === names[0])) {
    await api('/rulesets', { body: {
      name: names[0], target: 'branch', enforcement: 'active', bypass_actors: [],
      conditions: { ref_name: { include: [...new Set([branch, ...CHANNELS])].map(name => 'refs/heads/' + name), exclude: [] } },
      rules: [
        { type: 'deletion' }, { type: 'non_fast_forward' },
        { type: 'pull_request', parameters: {
          allowed_merge_methods: ['merge', 'squash', 'rebase'],
          dismiss_stale_reviews_on_push: true, require_code_owner_review: false,
          require_last_push_approval: false, required_approving_review_count: reviews,
          required_review_thread_resolution: true,
        } },
      ],
    } });
    created.push(names[0]);
  }
  if (!sets.some(set => set.name === names[1])) {
    await api('/rulesets', { body: {
      name: names[1], target: 'tag', enforcement: 'active', bypass_actors: [],
      conditions: { ref_name: { include: ['refs/tags/v*', 'refs/tags/@**'], exclude: [] } },
      rules: [
        { type: 'deletion' }, { type: 'non_fast_forward' },
        { type: 'update', parameters: { update_allows_fetch_and_merge: false } },
      ],
    } });
    created.push(names[1]);
  }
  return created;
}

const RUNS_ON = 'CORRAL_RUNS_ON';

async function runnerRouting(api, ghSet, value) {
  if (value !== undefined) {
    if (ghSet) await ghSet(RUNS_ON, value);
    else {
      const route = '/actions/variables/' + RUNS_ON;
      try {
        await api(route, { method: 'PUT', body: { value } });
      } catch (error) {
        if (error.status !== 404) throw error;
        await api(route, { method: 'POST', body: { value } });
      }
    }
    return value;
  }
  try {
    return (await api('/actions/variables/' + RUNS_ON)).value;
  } catch (error) {
    if (error.status === 404) return null;
    throw error;
  }
}

function adoptRunnerRouting(text) {
  const expression = "${{ fromJSON(vars.CORRAL_RUNS_ON || '\"ubuntu-latest\"') }}";
  return text.replace(/^( {4}runs-on:[ \t]*)ubuntu-latest([ \t]*(?:#.*)?)(\r?)$/gm, '$1' + expression + '$2$3');
}

function runnerLabels(labels) {
  const values = [...new Set(labels.split(',').map(label => label.trim()).filter(Boolean))];
  if (!values.length || values.length > 10 || values.some(label => !/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,62}$/.test(label))) {
    throw Error('Enter up to ten runner labels, separated by commas.');
  }
  return values;
}

function routingValue(mode, labels) {
  if (mode === 'Hosted') {
    const label = labels.trim();
    if (!/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,62}$/.test(label) || label.toLowerCase() === 'self-hosted') {
      throw Error('Enter one hosted runner label.');
    }
    return JSON.stringify(label);
  }
  if (mode !== 'Self-hosted') throw Error('Unsupported runner mode.');
  return JSON.stringify([...new Set(['self-hosted', ...runnerLabels(labels)])]);
}

async function githubRunnerChange(api, id, action, labels) {
  if (!Number.isSafeInteger(id) || id < 1) throw Error('Invalid runner ID.');
  const route = '/actions/runners/' + id;
  const runner = await api(route);
  if (runner?.id !== id) throw Error('The runner is no longer available on this repository.');
  if (action === 'add-labels') return api(route + '/labels', { body: { labels: runnerLabels(labels) } });
  if (action === 'remove') {
    if (runner.busy) throw Error('Wait for the runner to finish its current job.');
    return api(route, { method: 'DELETE' });
  }
  throw Error('Unsupported runner change.');
}

module.exports = { CHANNELS, githubProtection, protectGithubChannels, runnerRouting, routingValue, branchName, adoptRunnerRouting, githubRunnerChange, runnerLabels };
