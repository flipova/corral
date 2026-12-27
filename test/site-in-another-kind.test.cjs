'use strict';
// A site in a Python project (flipova.ml and its interface): a track with node-install, built again where it is delivered.
const test = require('node:test');
const assert = require('node:assert/strict');
const CI = `version: 3
gather: true
kind: python
runtimes: ["3.12"]
tracks:
  main:
    steps:
      install:
        run: pip install .
      test:
        run: pytest
      deliver:
        skip: nothing
  web:
    steps:
      install:
        use: ci/lib/node-install
        with:
          working-directory: web
      build:
        run: npm --prefix web run build
      deliver:
        use: ci/lib/cloudflare-workers
        with:
          working-directory: web
`;
test('GitHub: Node.js is set up beside Python, and the delivery installs and builds before it publishes', async () => {
  const model = await import('../services/pipeline-model.mjs'), { parseContract } = await import('../services/ci-contract.mjs');
  const text = model.renderPipeline('python', parseContract(CI)), job = text.slice(text.indexOf('\n  deliver-web:'));
  const order = ['actions/setup-node', './ci/lib/node-install', 'npm --prefix web run build', './ci/lib/cloudflare-workers'].map(x => job.indexOf(x));
  assert.ok(order.every(x => x > 0), String(order)); assert.deepEqual([...order].sort((a, b) => a - b), order);
  const verify = text.slice(text.indexOf('\n  verify-main:'), text.indexOf('\n  deliver-main:'));
  assert.match(verify, /setup-python[\s\S]*setup-node[\s\S]*web · install/);
  assert.doesNotMatch(model.renderPipeline('python', parseContract(CI.slice(0, CI.indexOf('  web:')))), /setup-node/);
});
test('GitLab: the jobs of the site run in the image of Node.js', async () => {
  const model = await import('../services/pipeline-model.mjs'), { parseContract } = await import('../services/ci-contract.mjs');
  const text = model.renderGitlabPipeline('python', parseContract(CI));
  assert.match(text, /image: "?node:22-bookworm/); assert.match(text, /image: "?python:/);
});
