const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { confirmApprovals } = require('../core/approvals.cjs');

test('approvals are operation-bound, fresh, distinct, independent and consumed once', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'corral-approval-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const state = new Map();
  const issues = [];
  const comments = [];
  const author = 'developer';
  const now = Date.parse('2026-02-01T10:00:00Z');
  const options = {
    origin: 'sample/repo', login: author, operation: 'publishRelease', parameters: ['v1.2.0'],
    detail: 'Publish release v1.2.0', claimsDir: root, now, bindingKey: 'fixture-key',
    confirm: async () => true,
    issueUrl: number => 'https://github.com/sample/repo/issues/' + number,
    policies: [{ required: 2, ttlMinutes: 10, isAdmin: async user => /^admin[12]$/i.test(user) }],
    state: { get: key => state.get(key), update: async (key, value) => state.set(key, value) },
    api: async (route, options) => {
      if (route === '/issues') {
        const issue = { number: issues.length + 1, body: options.body.body,
          user: { login: author }, state: 'open', html_url: 'https://github.com/sample/repo/issues/' + (issues.length + 1) };
        issues.push(issue);
        return issue;
      }
      return route.includes('/comments') ? comments : issues[Number(route.split('/')[2]) - 1];
    },
  };
  assert.equal((await confirmApprovals(options)).approved, false);
  assert.equal((await confirmApprovals({ ...options, parameters: ['v1.2.1'] })).approved, false);
  assert.equal(issues.length, 2);
  assert.doesNotMatch(issues[0].body, /v1[.]2[.]1/);
  const marker = issues[0].body.split('\n').at(-1);
  const timestamp = new Date(now).toISOString();
  const comment = (login, body = marker, time = timestamp) => ({
    user: { login, type: 'User' }, body, created_at: time, updated_at: time,
  });
  comments.push(comment(author), comment('reviewer'), comment('admin1'), comment('ADMIN1'));
  comments.push(comment('admin2', marker, '2026-02-01T09:59:59Z'));
  assert.equal((await confirmApprovals(options)).approved, false);
  comments.push(comment('admin2'));
  const outcomes = await Promise.allSettled([confirmApprovals(options), confirmApprovals(options)]);
  assert.equal(outcomes.filter(outcome => outcome.status === 'fulfilled' && outcome.value.approved).length, 1);
  assert.equal((await confirmApprovals(options)).approved, false);
  assert.equal(issues.length, 3);
});
