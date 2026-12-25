'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { workflowPlan } = require('../core/migration.cjs');
const load = async () => ({ ...await import('../services/ci-contract.mjs'), ...await import('../services/ci-docs.mjs'), ...await import('../services/pipeline-model.mjs') });
const TEXT = `version: 3
kind: node
environments:
  rc: staging
  latest: production
tracks:
  # the site
  web:
    steps:
      # packages of the organization
      install:
        use: ci/lib/node-install
        with:
          packages-token: "\${{ secrets.PACKS }}"
      test:
        run: |
          npm test
          # not a comment of the contract
          npm run more
      protect:
        use: ci/lib/protect-js
      sast:
        use: ci/lib/semgrep
      pentest:
        use: ci/lib/own-scan
        with:
          mode: deep
      deliver:
        run: ./ship.sh
        env:
          URL: "\${{ vars.SITE }}"
  mobile:
    steps:
      test:
        run: npm test
      deliver:
        skip: each lane
    parallel:
      android:
        steps:
          build:
            run: a
      ios:
        steps:
          build:
            run: b
`;

test('the jobs of the document are the jobs GitHub runs, in the same order', async () => {
  const L = await load();
  const c = L.parseContract(TEXT);
  const jobs = L.pipelineJobs(c);
  assert.deepEqual(jobs.map(j => j.id), ['integrity', 'verify_web', 'verify_mobile_android', 'verify_mobile_ios', 'security', 'deliver_web', 'deliver_mobile_android', 'deliver_mobile_ios']);
  // what each job waits for, read in the generated workflow (a lane is a matrix there: one job for the track)
  const yaml = L.renderPipeline('node', c);
  const needs = id => { const m = new RegExp(`^  ${id}:\\n(?:    .*\\n|\\n)*?    needs: (.*)$`, 'm').exec(yaml); return m[1].replace(/[[\]\s]/g, '').split(',').filter(x => x !== 'integrity').sort(); };
  const norm = list => [...new Set(list.map(x => x.replace(/_(android|ios)$/, '').replace(/_/g, '-')))].filter(x => x !== 'integrity').sort();
  for (const j of jobs.filter(x => x.id !== 'integrity')) assert.deepEqual(norm(j.needs), needs(norm([j.id])[0]), j.id);
  const steps = id => jobs.find(j => j.id === id).steps.map(([k]) => k);
  assert.deepEqual(steps('security'), ['sast', 'pentest']); assert.deepEqual(steps('deliver_web'), ['protect', 'deliver']); assert.deepEqual(steps('verify_mobile_ios'), ['test', 'build']);
});

test('CI.md: a general part, the contract of the repository, its graph last', async () => {
  const L = await load();
  const c = L.parseContract(TEXT);
  const md = L.renderCiDocs(c, { repo: 'shop', own: { 'own-scan': { mode: 'how deep' } } });
  const at = x => { const i = md.indexOf(x); assert.ok(i >= 0, x); return i; };
  assert.ok(at('## Part 1 ·') < at('## Part 2 · The pipeline of shop') && at('## Part 2 ·') < at('## Part 3 · The graph'));
  assert.match(md.slice(at('## Part 3')), /```mermaid\nflowchart TB[\s\S]+```/);
  at('packages of the organization'); at('| `PACKS` | secret | verify · web: install |'); at('| `SITE` | variable | deliver · web: deliver |');
  at('| `X.Y.Z-rc.N` | `staging` |'); at('| `mode` | `deep` | how deep |'); at('Lane `android`');
  assert.doesNotMatch(L.commentsOf(TEXT)['tracks.web.steps.test'] || '', /not a comment/);
  assert.equal(L.commentsOf(TEXT)['tracks.web'], 'the site');
  assert.equal(md, L.renderCiDocs(L.parseContract(TEXT), { repo: 'shop', own: { 'own-scan': { mode: 'how deep' } } }), 'nothing that changes by itself');
  // no HTML tag born from a <name> of a text
  assert.doesNotMatch(md.replace(/```[\s\S]*?```/g, '').replace(/`[^`]*`/g, ''), /<(?!\/?(details|summary|code)>|!--)/);
});

test('a contract with an unknown step is still shown, and never generated from', async () => {
  const L = await load();
  const text = TEXT.replace('pentest:', 'fuzzing:');
  assert.throws(() => L.parseContract(text), /unknown step “fuzzing”/);
  const c = L.parseContract(text, { loose: true });
  assert.equal(c.problems.length, 1); assert.equal(c.stages.length, 2);
  assert.ok(L.pipelineJobs(c).find(j => j.id === 'verify_web').steps.some(([k]) => k === 'fuzzing'));
  assert.match(L.pipelineMermaid(c), /fuzzing/);
  assert.throws(() => L.parseContract('version: 3\ntracks: nothing\n', { loose: true }));
  assert.equal(L.parseContract(TEXT).problems, undefined);
});

test('the document is written with the pipeline; a sub-workflow of the project itself is used as it is', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'corral-docs-'));
  const put = (f, x) => { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), x); };
  try {
    put('ci/ci.yml', TEXT); put('package.json', '{}');
    await assert.rejects(workflowPlan(dir, 'github'), /own-scan: neither in the registry/);
    put('ci/lib/own-scan/action.yml', 'name: own\ninputs:\n  mode:\n    description: how deep\nruns:\n  using: composite\n  steps: []\n');
    let plan = await workflowPlan(dir, 'github');
    const state = f => plan.find(x => x.path === f).state;
    assert.equal(state('ci/lib/own-scan/action.yml'), 'unmanaged'); assert.equal(state('ci/CI.md'), 'missing');
    for (const f of plan) if (f.state === 'missing') put(f.path, f.content);
    assert.match(fs.readFileSync(path.join(dir, 'ci/CI.md'), 'utf8'), /how deep/);
    plan = await workflowPlan(dir, 'github');
    assert.deepEqual([...new Set(plan.map(f => f.state))].sort(), ['current', 'unmanaged']);
    put('ci/CI.md', '# mine\n'); plan = await workflowPlan(dir, 'github'); assert.equal(state('ci/CI.md'), 'unmanaged', 'a document written by hand is never replaced');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
