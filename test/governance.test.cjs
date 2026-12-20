const test = require('node:test');
const assert = require('node:assert/strict');
const { updateRuleset } = require('../core/governance.cjs');

test('edits only the requested ruleset fields and refuses a stale snapshot', async () => {
  const snapshot = {
    id: 8, source_type: 'Repository', target: 'branch', enforcement: 'active',
    rules: [{ type: 'pull_request', parameters: { required_approving_review_count: 1, require_code_owner_review: true } }],
    bypass_actors: [{ actor_type: 'Team', actor_id: 7, bypass_mode: 'always' }],
  };
  let unchanged = true;
  const writes = [];
  const api = async (_route, options) => {
    if (options) writes.push(options.body);
    else return unchanged ? snapshot : { ...snapshot, enforcement: 'disabled' };
  };
  assert.equal(await updateRuleset(api, snapshot, { kind: 'reviews', count: 2 }), true);
  assert.deepEqual(writes[0], { rules: [{ type: 'pull_request', parameters: {
    required_approving_review_count: 2, require_code_owner_review: true,
  } }] });
  await updateRuleset(api, snapshot, { kind: 'add-team-exception', team: 9 });
  assert.equal(writes[1].bypass_actors[1].bypass_mode, 'pull_request');
  unchanged = false;
  await assert.rejects(updateRuleset(api, snapshot, { kind: 'reviews', count: 6 }), /changed/);
  assert.equal(writes.length, 2);
});
