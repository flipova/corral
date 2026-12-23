'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const eco = require('../core/ecosystem.cjs');

const REPOS = '# the fleet\nflipova.app\nfoundation\n#flipova.old\nflipova.frontend\nflipova.quiz\n';
const DEPS = 'forge: https://github.com/flipova\nflipova.app [deps=flipova.frontend, foundation] [kind=app]\nfoundation [kind=library]\nflipova.frontend [deps=foundation]\nflipova.quiz\nflipova.old\n';

test('ecosystem: the release order goes wave by wave, the unlinked repositories last', () => {
  const { rows } = eco.parse(DEPS);
  const r = eco.releaseOrder(rows);
  assert.deepEqual(r.order, ['foundation', 'flipova.frontend', 'flipova.app', 'flipova.quiz', 'flipova.old']);
  assert.deepEqual([r.wave.foundation, r.wave['flipova.frontend'], r.wave['flipova.app']], [0, 1, 2]);
});

test('ecosystem: checked against repos.txt, cycles and unknown names refused, the order asked', () => {
  const ok = eco.check(DEPS, REPOS);
  assert.deepEqual(ok.problems, []);
  assert.equal(ok.warnings.length, 2);
  assert.match(eco.check(DEPS.replace('flipova.quiz\n', ''), REPOS).problems.join(), /flipova.quiz is in repos.txt but not in repos.deps.txt/);
  assert.match(eco.check(DEPS + 'extra\n', REPOS).problems.join(), /extra is in repos.deps.txt but not in repos.txt/);
  assert.match(eco.check(DEPS.replace('[deps=foundation]', '[deps=nowhere]'), REPOS).problems.join(), /depends on nowhere/);
  assert.match(eco.check(DEPS.replace('foundation [kind=library]', 'foundation [deps=flipova.app]'), REPOS).problems.join(), /cycle/);
  assert.match(eco.check('foundation [colour=red]\n', 'foundation\n').problems.join(), /unknown attribute/);
});

test('ecosystem: --fix puts both files in release order and keeps comments and disabled states', () => {
  const r = eco.reorder(DEPS, REPOS);
  assert.equal(r.repos, '# the fleet\nfoundation\nflipova.frontend\nflipova.app\nflipova.quiz\n#flipova.old\n');
  assert.match(r.deps, /^forge: https:\/\/github.com\/flipova\nfoundation\s+\[kind=library\]\nflipova.frontend\s+\[deps=foundation\]\n/);
  const after = eco.check(r.deps, r.repos);
  assert.deepEqual([after.problems, after.warnings], [[], []]);
});

test('ecosystem: the map links every repository to its forge, opened in a new tab', () => {
  const r = eco.reorder(DEPS, REPOS);
  const m = eco.model(r.deps, r.repos, { web: 'https://example.org', org: 'other' });
  const app = m.nodes.find((n) => n.name === 'flipova.app');
  assert.equal(app.url, 'https://github.com/flipova/flipova.app');
  assert.equal(m.nodes.find((n) => n.name === 'flipova.old').enabled, false);
  assert.deepEqual(m.waves, [['foundation'], ['flipova.frontend'], ['flipova.app']]);
  const md = eco.markdown(m);
  assert.match(md, /```mermaid\nflowchart LR/);
  assert.match(md, /click flipova_app "https:\/\/github.com\/flipova\/flipova.app" _blank/);
  assert.match(md, /1\. \[foundation\]\(https:\/\/github.com\/flipova\/foundation\)/);
  const html = eco.html(m);
  assert.match(html, /target='_blank'/);
  assert.match(html, /noopener/);
  assert.doesNotMatch(html.split('<script>')[1], /<\/script>[\s\S]*<script>/);
});
