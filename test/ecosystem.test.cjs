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
  assert.match(md, /```mermaid\n%%\{init: [^\n]+\}%%\nflowchart LR/);
  assert.match(md, /click r_flipova_app href "https:\/\/github.com\/flipova\/flipova.app" "[^"]*" _blank/); // each card opens its repository
  assert.doesNotMatch(md, /"theme"/); // the viewer's own theme draws the text
  assert.match(md, /subgraph w1\["Wave 1"\]/);
  assert.match(md, /r_foundation --> r_flipova_frontend/);
  assert.doesNotMatch(md, /r_foundation --> r_flipova_app/); // implied through flipova.frontend: in the table, not drawn
  assert.match(md, /1\. <a href="https:\/\/github.com\/flipova\/foundation" target="_blank" rel="noopener">foundation<\/a>/);
  const html = eco.html(m);
  assert.match(html, /target="_blank"/);
  assert.match(html, /noopener/);
  assert.doesNotMatch(html.split('<script>')[1], /<\/script>[\s\S]*<script>/);
});

test('ecosystem: the links of the map never run under a card, and implied ones are not drawn', () => {
  const deps = 'forge: https://github.com/flipova\na\nb\nc [deps=a]\nd [deps=a]\nx [deps=a, b, c, d]\ny [deps=a, b, c, d]\nz [deps=b]\nlonely\n';
  const repos = 'a\nb\nc\nd\nx\ny\nz\nlonely\n';
  const m = eco.model(deps, repos);
  const g = eco.layout(m);
  // x and y need the same ones and nothing needs them: one frame; a is implied through c and d
  assert.equal(g.frames.length, 1);
  assert.equal(g.implied, 2);
  const inside = (px, py) => g.cards.some((c) => px > c.x + 1 && px < c.x + g.W - 1 && py > c.y + 1 && py < c.y + g.H - 1);
  for (const l of g.links) {
    // walk the path: every point of every straight stretch stays outside the cards
    let x = 0; let y = 0;
    for (const [, cmd, args] of l.d.matchAll(/([MHVQ])([^MHVQ]*)/g)) {
      const n = args.trim().split(/[ ,]+/).map(Number);
      const to = cmd === 'M' ? [n[0], n[1]] : cmd === 'H' ? [n[0], y] : cmd === 'V' ? [x, n[0]] : [n[2], n[3]];
      if (cmd !== 'M') for (let t = 0; t <= 1; t += 0.05) assert.ok(!inside(x + (to[0] - x) * t, y + (to[1] - y) * t), `${l.from} -> ${l.to} runs under a card`);
      [x, y] = to;
    }
  }
});

test('ecosystem: add missing repositories without guessing dependencies or rewriting existing rows', () => {
  const before = '# map\r\nforge: https://github.com/acme\r\na [kind=library] [note=keep]\r\n# keep this too\r\nb [deps=a]\r\n';
  const repos = 'a\nb\nnew-app\n# disabled-app\n';
  const r = eco.addMissing(before, repos);
  assert.deepEqual(r.added, ['new-app', 'disabled-app']);
  assert.equal(r.text, before + 'new-app\r\ndisabled-app\r\n');
  assert.deepEqual(eco.check(r.text, repos).problems, []);
  assert.deepEqual(eco.addMissing(r.text, repos), { text: r.text, added: [] });
  assert.equal(eco.addMissing('a', 'a\nb\n').text, 'a\nb\n');
  assert.throws(() => eco.addMissing('a [typo=bad]\n', repos), /unknown attribute/);
});

test('ecosystem: membership edits keep disabled entries, remove only explicit rows, and protect dependencies', () => {
  const map = 'a [kind=library]\nb [deps=a]\n# keep\nc [note=keep]\nstale\n';
  const before = 'a\nb\nc\n';
  const next = 'a\n# b\nnew\n';
  const r = eco.syncMembership(map, before, next);
  assert.deepEqual(r.added, ['new']);
  assert.deepEqual(r.removed, ['c']);
  assert.equal(r.text, 'a [kind=library]\nb [deps=a]\n# keep\nstale\nnew\n');
  assert.throws(() => eco.syncMembership(map, before, 'b\nc\n'), /b depends on a/);
  const batch = eco.syncMembership(map, before, 'c\n');
  assert.equal(batch.text, '# keep\nc [note=keep]\nstale\n');
  assert.match(eco.check(r.text, next).problems.join(), /stale is in/);
});
