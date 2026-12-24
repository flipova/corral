'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

test('Run workflow with a new version: the next tag of the series, then the pipeline on the tag', async () => {
  const base = fs.readFileSync(path.join(__dirname, '..', 'data', 'pipeline', 'base.yml'), 'utf8').replace(/\r\n/g, '\n');
  assert.match(base, /options: \["checks only", "patch", "minor", "major", "next"\]/);
  assert.match(base, /gh workflow run release\.yml --ref "\$TAG"/);
  assert.match(base, /integrity:\n {4}name: model integrity\n {4}if: \$\{\{ !\(github\.event_name == 'workflow_dispatch'/);
  const script = /node - <<'JS'\n([\s\S]*?)\n {10}JS\n/.exec(base)[1].split('\n').map(l => l.replace(/^ {10}/, '')).join('\n').replace(/\\\\/g, '\\');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tags-'));
  const git = (...a) => execFileSync('git', a, { cwd: dir, encoding: 'utf8' });
  git('init', '-q'); git('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--allow-empty', '-m', 'x');
  for (const t of ['v0.1.0-alpha.1', '@o/r@1.0.0', '@o/r@1.1.0-rc.1']) git('tag', t);
  fs.writeFileSync(path.join(dir, 's.js'), script);
  const run = (BUMP, CHANNEL, EXACT = '') => { const out = path.join(dir, 'out'); fs.writeFileSync(out, ''); execFileSync('node', ['s.js'], { cwd: dir, env: { ...process.env, BUMP, CHANNEL, EXACT, REPO: 'r', OWNER: 'o', GITHUB_OUTPUT: out } }); return /tag=(.*)/.exec(fs.readFileSync(out, 'utf8'))[1]; };
  assert.strictEqual(run('next', 'rc'), '@o/r@1.1.0-rc.2');
  assert.strictEqual(run('next', 'latest'), '@o/r@1.1.0');
  assert.strictEqual(run('minor', 'latest'), '@o/r@1.2.0');
  assert.strictEqual(run('major', 'beta'), '@o/r@2.0.0-beta.1');
  assert.strictEqual(run('patch', 'latest', '3.0.0'), '@o/r@3.0.0');
  assert.throws(() => run('patch', 'latest', '1.0.0'));
});
