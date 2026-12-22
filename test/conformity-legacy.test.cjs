'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { legacyWorkflows } = require('../core/conformity.cjs');
test('every workflow besides the generated pipeline is found', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'legacy-'));
  const wf = path.join(dir, '.github', 'workflows');
  fs.mkdirSync(wf, { recursive: true });
  fs.writeFileSync(path.join(wf, 'tests.yml'), 'name: tests\njobs:\n  # corral:block lint\n  lint: {}\n  # corral:end lint\n');
  fs.writeFileSync(path.join(wf, 'release.yml'), '# corral-pipeline v4 kind:node\njobs: {}\n');
  fs.writeFileSync(path.join(wf, 'other.yml'), 'name: other\n');
  assert.deepStrictEqual((await legacyWorkflows(dir)).sort(), ['.github/workflows/other.yml', '.github/workflows/tests.yml']);
});
