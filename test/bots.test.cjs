'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { plan, dependencyOf, checkState, tidy } = require('../core/bots.cjs');
const { render, targetsOf, needsOf } = require('../core/dependabot.cjs');

const day = 86400000, now = Date.parse('2026-12-22T12:00:00Z');
const at = d => new Date(now - d * day).toISOString();

test('the dependency of a bot branch', () => {
  assert.strictEqual(dependencyOf('dependabot/npm_and_yarn/types/node-26.6.12'), 'npm_and_yarn/types/node');
  assert.strictEqual(dependencyOf('dependabot/npm_and_yarn/vite-7.3.8'), 'npm_and_yarn/vite');
  assert.strictEqual(dependencyOf('dependabot/npm_and_yarn/minor-and-patch-1a2b3c'), 'npm_and_yarn/minor-and-patch-1a2b3c');
});

test('check state ignores the Dependabot updater run', () => {
  assert.strictEqual(checkState([{ name: 'Dependabot', conclusion: 'failure' }]), 'none');
  assert.strictEqual(checkState([{ name: 'verify', conclusion: 'failure' }, { name: 'x', conclusion: 'success' }]), 'failure');
  assert.strictEqual(checkState([{ name: 'verify', status: 'in_progress' }]), 'pending');
  assert.strictEqual(checkState([{ name: 'verify', status: 'completed', conclusion: 'success' }]), 'success');
});

test('superseded and stale failing pull requests close, recent failures stay, leftover branches go', () => {
  const reviews = [
    { number: 1, branch: 'dependabot/npm_and_yarn/vite-7.3.7', created: at(20), state: 'success' },
    { number: 2, branch: 'dependabot/npm_and_yarn/vite-7.3.8', created: at(2), state: 'success' },
    { number: 3, branch: 'dependabot/npm_and_yarn/vitest-5.1.2', created: at(12), updated: at(12), state: 'failure' },
    { number: 4, branch: 'dependabot/npm_and_yarn/esbuild-0.28.2', created: at(2), updated: at(2), state: 'failure' },
    { number: 5, branch: 'feat/x', created: at(30), state: 'failure' },
  ];
  const branches = ['main', 'feat/x', ...reviews.slice(0, 4).map(r => r.branch), 'dependabot/npm_and_yarn/wrangler-4.173.1'];
  const p = plan({ reviews, branches, now, days: 7 });
  assert.deepStrictEqual(p.close.map(c => [c.number, c.reason]), [[1, 'superseded'], [3, 'failing']]);
  assert.deepStrictEqual(p.keep.map(k => [k.number, k.reason]), [[2, 'success'], [4, 'failing-recent']]);
  assert.deepStrictEqual(p.remove.sort(), ['dependabot/npm_and_yarn/vite-7.3.7', 'dependabot/npm_and_yarn/vitest-5.1.2', 'dependabot/npm_and_yarn/wrangler-4.173.1'].sort());
});

test('tidy applies through the forge routes and reports failures', async () => {
  const calls = [];
  const api = {
    botReviews: async () => [{ number: 3, branch: 'dependabot/npm_and_yarn/vitest-5.1.2', sha: 'a', created: at(12), updated: at(12) }],
    checkRuns: async () => [{ name: 'verify', conclusion: 'failure' }],
    branchNames: async () => ['main', 'dependabot/npm_and_yarn/vitest-5.1.2', 'dependabot/npm_and_yarn/old-1.0.0'],
    closeReview: async (n, c) => calls.push(['close', n, !!c]),
    deleteBranch: async b => { if (b.includes('old')) throw Error('403'); calls.push(['delete', b]); },
  };
  const r = await tidy(api, { apply: true, now });
  assert.deepStrictEqual(calls, [['close', 3, true], ['delete', 'dependabot/npm_and_yarn/vitest-5.1.2']]);
  assert.deepStrictEqual(r.done.failed.map(f => f.what), ['dependabot/npm_and_yarn/old-1.0.0']);
});

test('dependabot.yml groups updates and declares the private registries', () => {
  const text = render({ targets: targetsOf('updates:\n  - package-ecosystem: npm\n    directory: /\n  - package-ecosystem: "npm"\n    directory: "/website"\n  - package-ecosystem: github-actions\n    directory: /\n'), ...needsOf({ dependencies: { '@flipova/frontend': '^1.1.0', '@flipova/foundation': '^3.3.3' }, corral: { gitFallback: { '@flipova/frontend': 'github:flipova/flipova.frontend.git#main' } } }, '@flipova') });
  assert.match(text, /directory: "\/website"/);
  assert.doesNotMatch(text, /github-actions/);
  assert.match(text, /update-types: \["minor", "patch"\]/);
  assert.match(text, /token: \$\{\{ secrets\.CORRAL_PACKAGES_TOKEN \}\}/);
  assert.match(text, /registries: \[github-packages, github-git\]/);
  assert.strictEqual((text.match(/package-ecosystem/g) || []).length, 2);
  const plain = render({ targets: [{ ecosystem: 'npm', directory: '/' }], ...needsOf({ dependencies: { vite: '^7' } }, '@flipova') });
  assert.doesNotMatch(plain, /registries/);
  require('node:assert').ok(require('node:child_process').execFileSync('python3', ['-c', 'import yaml,sys;yaml.safe_load(sys.stdin)'], { input: text }) !== null);
});

test('vitest and its plugins come in one pull request, before the minor-and-patch group', () => {
  const text = require('../core/dependabot.cjs').render();
  const at = text.indexOf('patterns: ["vitest", "@vitest/*"]');
  assert.ok(at > 0 && at < text.indexOf('minor-and-patch:'));
});
