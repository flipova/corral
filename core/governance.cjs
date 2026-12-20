'use strict';

function editableRuleset(rule) {
  return rule?.source_type === 'Repository' && rule.target === 'branch' && Number.isSafeInteger(rule.id);
}

async function updateRuleset(api, snapshot, change) {
  if (!editableRuleset(snapshot)) throw Error('Select a repository-owned branch ruleset.');
  const route = '/rulesets/' + snapshot.id;
  const current = await api(route);
  if (!editableRuleset(current) || JSON.stringify(current) !== JSON.stringify(snapshot)) {
    throw Error('The ruleset changed. Reload it before applying this update.');
  }
  let body;
  if (change.kind === 'reviews') {
    if (!Number.isInteger(change.count) || change.count < 0 || change.count > 6) throw Error('Invalid review count.');
    if (!Array.isArray(current.rules) || !current.rules.some(rule => rule.type === 'pull_request')) {
      throw Error('This ruleset has no pull request rule.');
    }
    body = { rules: current.rules.map(rule => rule.type === 'pull_request' ? {
      ...rule, parameters: { ...rule.parameters, required_approving_review_count: change.count },
    } : rule) };
  } else if (['add-team-exception', 'remove-team-exception'].includes(change.kind)) {
    if (!Number.isSafeInteger(change.team) || change.team < 1 || !Array.isArray(current.bypass_actors)) {
      throw Error('Could not verify the team and exception list.');
    }
    const actors = current.bypass_actors;
    const matches = actor => actor.actor_type === 'Team' && actor.actor_id === change.team;
    if (change.kind === 'remove-team-exception') body = { bypass_actors: actors.filter(actor => !matches(actor)) };
    else if (!actors.some(matches)) body = { bypass_actors: [...actors, {
      actor_type: 'Team', actor_id: change.team, bypass_mode: 'pull_request',
    }] };
    else return false;
  } else throw Error('Unsupported ruleset change.');
  await api(route, { method: 'PUT', body });
  return true;
}

module.exports = { editableRuleset, updateRuleset };
