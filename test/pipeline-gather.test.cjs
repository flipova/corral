'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');

const load = async () => ({ ...(await import('../services/ci-contract.mjs')), ...(await import('../services/pipeline-model.mjs')) });
const jobsOf = (text) => {
  const out = {};
  let job = '';
  for (const l of text.split('\njobs:\n')[1].split('\n')) {
    const m = /^ {2}([a-z][\w-]*):$/.exec(l);
    if (m) { job = m[1]; out[job] = []; } else if (job) out[job].push(l);
  }
  return Object.fromEntries(Object.entries(out).map(([k, v]) => [k, v.join('\n')]));
};
const ONE = 'version: 3\ngather: true\nruntimes: [22]\ntracks:\n  main:\n    steps:\n      install: { run: npm ci }\n      test: { run: npm test }\n      sast: { use: ci/lib/semgrep }\n      deliver: { skip: nothing }\n';

test('gathered: one job checks a pull request, and nothing is lost', async () => {
  const { parseContract, renderPipeline } = await load();
  const contract = parseContract(ONE);
  assert.equal(contract.gather, true);
  const plain = renderPipeline('node', { ...contract, gather: false }), text = renderPipeline('node', contract);
  assert.deepEqual(Object.keys(jobsOf(plain)), ['release', 'integrity', 'verify', 'security', 'deliver', 'summary']);
  const jobs = jobsOf(text);
  assert.deepEqual(Object.keys(jobs), ['release', 'verify', 'deliver', 'summary']);
  const names = (t) => [...t.matchAll(/^ {6}- (?:name|uses): (.*)$/gm)].map((m) => m[1]).filter((x) => !x.startsWith('actions/checkout')).sort();
  assert.deepEqual(names(text), names(plain));
  assert.ok(!/integrity\.|needs: .*(integrity|security)/.test(text), 'no job names one that is gone');
  assert.match(jobs.summary, /if: always\(\) && startsWith\(github\.ref, 'refs\/tags\/'\)/);
});

test('gathered: a tag its pull request verified runs none of the checks, and is still delivered', async () => {
  const { parseContract, renderPipeline } = await load();
  const { verify, deliver } = jobsOf(renderPipeline('node', parseContract(ONE)));
  const steps = verify.split(/\n(?= {6}- )/).slice(1);
  const of = (name) => steps.find((s) => s.includes(name));
  for (const name of ['name: install', 'name: test', 'ci/lib/semgrep']) assert.match(of(name), /steps\.prior\.outputs\.verified != 'true'/);
  for (const name of ['this file is the Corral model', 'was generated from']) assert.ok(!/ {8}if: /.test(of(name)));
  assert.match(of('ci/lib/semgrep'), /dependabot\[bot\]/);
  assert.match(verify, /verified: \$\{\{ steps\.prior\.outputs\.verified \}\}/);
  assert.match(deliver, /needs\.verify\.result == 'success'/);
});

test('gathered: tracks one after the other share a job and its setup; lanes side by side keep theirs', async () => {
  const { parseContract, renderPipeline } = await load();
  const track = (n) => `  ${n}:\n    steps:\n      install: { run: npm ci }\n      test: { run: npm run test:${n} }\n      deliver: { skip: nothing }\n`;
  const jobs = jobsOf(renderPipeline('node', parseContract(`version: 3\ngather: true\nruntimes: [22]\ntracks:\n${track('web')}${track('api')}`)));
  assert.deepEqual(Object.keys(jobs).filter((x) => x.startsWith('verify')), ['verify-web']);
  assert.match(jobs['verify-web'], /name: "?api · test/);
  const lane = (n) => `      ${n}:\n        steps:\n          test: { run: ${n} }\n`;
  const lanes = `version: 3\ngather: true\nruntimes: [22]\ntracks:\n${track('web')}${track('mobile')}    parallel:\n${lane('ios')}${lane('android')}`;
  const side = jobsOf(renderPipeline('node', parseContract(lanes)));
  assert.deepEqual(Object.keys(side).filter((x) => x.startsWith('verify')), ['verify-web', 'verify-mobile']);
  assert.match(side['verify-mobile'], /needs\.verify-web\.outputs\.verified != 'true'/);
});

test('gathered: several versions of the runtime keep one job each, and the key is kept by a rewrite', async () => {
  const { parseContract, renderPipeline, writeContract, keepTop } = await load();
  const c = parseContract(ONE.replace('[22]', '[22, 24]'));
  assert.ok(Object.keys(jobsOf(renderPipeline('node', c))).includes('integrity'));
  assert.match(writeContract(c.steps, keepTop(c)), /^gather: true$/m);
  assert.throws(() => parseContract(ONE.replace('gather: true', 'gather: maybe')));
});
test('the clean checkout of the security steps does not use the token of the dependencies', async () => {
  const model = await import('../services/pipeline-model.mjs'), { parseContract } = await import('../services/ci-contract.mjs');
  const ci = (install) => `version: 3\ngather: true\nkind: node\nruntimes: [22]\ntracks:\n  main:\n    steps:\n${install}      install:\n        run: npm ci\n      sast:\n        use: ci/lib/semgrep\n      deliver:\n        skip: nothing\n`;
  const last = (text) => { const at = text.lastIndexOf('uses: actions/checkout@', text.indexOf('./ci/lib/semgrep')); return text.slice(at, at + 500).split('- name:')[0]; };
  const plain = model.renderPipeline('node', parseContract(ci(''))), authed = model.renderPipeline('node', parseContract(ci('      access:\n        use: ci/lib/git-auth\n        with:\n          token: ${{ secrets.ORG_READ_TOKEN }}\n')));
  assert.match(last(authed), /GIT_CONFIG_COUNT: "0"[\s\S]*GIT_CONFIG_GLOBAL: \$\{\{ runner\.temp \}\}/);
  assert.doesNotMatch(plain, /GIT_CONFIG_COUNT/);
});
