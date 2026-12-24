'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

test('a PR-verified tag gates later deliveries and Pages on direct dependencies only', async () => {
  const { parseContract } = await import('../services/ci-contract.mjs');
  const { renderPipeline } = await import('../services/pipeline-model.mjs');
  const contract = parseContract(`version: 3
kind: node
tracks:
  main:
    steps:
      deliver:
        run: npm publish
      docs:
        run: npm run docs
  github-packages:
    steps:
      deliver:
        run: npm publish
`);
  const workflow = renderPipeline('node', contract);
  for (const [job, dependencies] of [
    ['deliver-github-packages', ['deliver-main']],
    ['pages', ['docs', 'deliver-github-packages']],
  ]) {
    const block = workflow.split('  ' + job + ':\n')[1].split(/\n  \S/)[0];
    const condition = block.match(/^    if: (.+)$/m)[1];
    const passed = dependencies.map(id => "needs." + id + ".result == 'success'");
    assert.equal(condition, "${{ !cancelled() && startsWith(github.ref, 'refs/tags/') && " + passed.join(' && ') + " }}");
  }
});
