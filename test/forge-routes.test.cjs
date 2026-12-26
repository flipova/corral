'use strict';
/**
 * Every request Corral makes, on every forge: each one must become a route that exists in the API that the forge publishes
 * (test/fixtures/forge-routes.json: method and path of the official OpenAPI documents), or a readable “not available on”.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const SPEC = require('./fixtures/forge-routes.json');

const R = '/repos/acme/app';
const post = body => ({ method: 'POST', body: JSON.stringify(body) });
const put = body => ({ method: 'PUT', body: JSON.stringify(body) });
const patch = body => ({ method: 'PATCH', body: JSON.stringify(body) });
/** what is asked, in GitHub's words; then the forges that cannot do it, and say so */
const CALLS = [
  ['/user'], ['/orgs/acme'], ['/orgs/acme/repos?per_page=100&page=1'], [R], [R, patch({ description: 'x' })],
  [R + '/issues?state=open&per_page=30'], [R + '/issues', post({ title: 't', body: 'b', labels: ['bug'] })],
  [R + '/issues/3/comments', post({ body: 'x' })],
  [R + '/pulls?state=open&per_page=30'], [R + '/pulls', post({ head: 'a', base: 'main', title: 't' })], [R + '/pulls/3'],
  [R + '/pulls/3', patch({ state: 'closed' })], [R + '/pulls/3/files'], [R + '/pulls/3/commits'],
  [R + '/pulls/3/merge', put({ merge_method: 'squash' })], [R + '/pulls/3/reviews', post({ event: 'APPROVE' })],
  [R + '/branches?per_page=100'], [R + '/branches/main'], [R + '/branches/main/protection'],
  [R + '/branches/main/protection', put({ required_pull_request_reviews: { required_approving_review_count: 1 } })],
  [R + '/git/ref/heads/main'], [R + '/git/refs/heads/old', { method: 'DELETE' }], [R + '/git/ref/tags/v1.0.0'],
  [R + '/git/refs', post({ ref: 'refs/tags/v1.0.1', sha: 'abc' })],
  [R + '/compare/main...dev'], [R + '/commits/abc1234'], [R + '/commits/abc1234/status'], [R + '/commits/abc1234/check-runs'],
  [R + '/contents/ci/ci.yml?ref=main'], [R + '/contents/x.txt', put({ message: 'm', content: 'eA==', branch: 'main' })],
  [R + '/releases?per_page=15'], [R + '/releases/tags/v1.0.0'], [R + '/releases', post({ tag_name: 'v1.0.0', name: 'v1.0.0' })],
  [R + '/actions/runs?per_page=15&branch=main&status=in_progress'], [R + '/actions/runs/7'], [R + '/actions/runs/7/jobs'],
  [R + '/actions/workflows?per_page=100'], [R + '/actions/workflows/release.yml/runs?per_page=20'],
  [R + '/actions/workflows/release.yml/dispatches', post({ ref: 'main', inputs: { release: 'patch' } })],
  [R + '/actions/runs/7/rerun', post({})], [R + '/actions/runs/7/rerun-failed-jobs', post({})],
  [R + '/actions/runs/7/cancel', post({}), ['gitea']], [R + '/actions/runs/7', { method: 'DELETE' }],
  [R + '/actions/workflows/release.yml/disable', { method: 'PUT' }, ['forgejo']],
  [R + '/actions/runners?per_page=50'], [R + '/actions/runners/5', { method: 'DELETE' }],
  [R + '/actions/runners/registration-token', post({})], ['/orgs/acme/actions/runners?per_page=100'],
  ['/orgs/acme/actions/runners/registration-token', post({})],
  [R + '/actions/variables?per_page=30'], [R + '/actions/variables', post({ name: 'A', value: 'b' })],
  [R + '/actions/variables/A'], [R + '/actions/variables/A', patch({ value: 'c' })], [R + '/actions/variables/A', { method: 'DELETE' }],
  ['/orgs/acme/actions/variables'], ['/orgs/acme/actions/variables/A'],
  [R + '/collaborators?per_page=50'], [R + '/collaborators/ann', put({ permission: 'push' })],
  [R + '/labels'], [R + '/labels', post({ name: 'bug', color: 'ff0000' })], [R + '/milestones'],
  [R + '/topics'], [R + '/topics', put({ names: ['x'] })], [R + '/hooks'], [R + '/protected-tags'], [R + '/protected-tags', post({ name: 'v*' })],
  [R + '/rulesets', {}, ['gitea', 'forgejo', 'gitlab']], [R + '/dependabot/alerts', {}, ['gitea', 'forgejo', 'gitlab']],
];
/** An answer good enough for the adapter to go on. */
function answer(method, path) {
  if (method !== 'GET') return { id: 1, iid: 1, state: 'opened', commit: { id: 'abc', sha: 'abc' } };
  if (/\/(projects|merge_requests|issues|branches|tags|releases|labels|milestones|hooks|statuses|environments|protected_tags|tag_protections|pipelines|repos|commits|files|variables)(\?|$)/.test(path) || /\/(runners|members\/all|users|collaborators)(\?|$)/.test(path)) return [{ id: 2, name: 'bug', username: 'ann', commit: { id: 'abc', sha: 'abc' } }];
  if (/\/jobs(\?|$)/.test(path)) return Object.assign([{ id: 9, name: 'verify', status: 'failure' }], { jobs: [{ id: 9, name: 'verify', status: 'failure' }] });
  return { id: 1, path: 'acme', commit: { id: 'abc', sha: 'abc' }, commits: [], statuses: [], changes: [], workflow_runs: [], variables: [], topics: [], content: '' };
}
const known = (spec, method, path) => {
  const route = method + ' ' + path.split('?')[0];
  return spec.some(r => new RegExp('^' + r.replace(/[.*+?^$()|[\]\\]/g, '\\$&').replace(/\{\}/g, '[^/]+') + '$').test(route));
};

for (const id of ['gitea', 'forgejo', 'gitlab']) test(`${id} ${SPEC[id].version}: every request is a route of its API`, async () => {
  const { createForge } = await import('../services/forge.mjs');
  const forge = createForge({ host: 'git.example.org', org: 'acme', explicit: id });
  const wrong = [];
  for (const [path, init = {}, refused = []] of CALLS) {
    const asked = (init.method || 'GET') + ' ' + path;
    let sent = 0;
    const send = async (to, o = {}) => {
      sent++;
      const method = (o.method || 'GET').toUpperCase();
      // GitLab names a project or a file by its encoded path: one segment
      if (!known(SPEC[id].routes, method, to.replace(/\/contents\/[^?]+/, '/contents/f').replace(/\/compare\/[^?]+/, '/compare/x').replace(/\/contents$/, '/contents'))) wrong.push(`${asked} -> ${method} ${to}`);
      return answer(method, to);
    };
    const e = await forge.call(send, path, init).then(() => null, x => x);
    if (refused.includes(id)) assert.equal(e?.unsupported, true, asked + ' must say it is not available');
    else { assert.equal(e, null, asked + ': ' + e?.message); assert.ok(sent, asked + ' sent nothing'); }
  }
  assert.deepEqual(wrong, []);
});
