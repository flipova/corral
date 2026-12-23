'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

test('a repair that passes is committed on corral/fix/<branch> and proposed, with only the files the fix changed', async () => {
  const { repairScript } = await import('../services/ci-contract.mjs');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'corral-repair-'));
  const git = (cwd, ...a) => execFileSync('git', a, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  git(tmp, 'init', '-q', '--bare', 'remote.git');
  const w = path.join(tmp, 'w');
  git(tmp, 'clone', '-q', 'remote.git', 'w');
  fs.writeFileSync(path.join(w, 'package.json'), '{"v":1}\n');
  git(w, 'add', '.'); git(w, '-c', 'user.name=a', '-c', 'user.email=a@b', 'commit', '-qm', 'base'); git(w, 'push', '-q', 'origin', 'HEAD:main');
  fs.writeFileSync(path.join(w, 'notes.log'), 'left by another step\n'); // untracked before the fix: not part of the repair
  const bin = path.join(tmp, 'bin'); fs.mkdirSync(bin);
  fs.writeFileSync(path.join(bin, 'gh'), '#!/bin/sh\necho "$*" >> "$GH_LOG"\n[ "$1 $2" = "pr view" ] && exit 1\necho https://github.com/o/r/pull/1\n', { mode: 0o755 });
  const script = repairScript('audit', 'grep -q 2 package.json', 'echo \'{"v":2}\' > package.json', false);
  const env = { ...process.env, PATH: bin + path.delimiter + process.env.PATH, GITHUB_ACTIONS: 'true', GITHUB_EVENT_NAME: 'push', GITHUB_REF: 'refs/heads/main', GITHUB_REF_NAME: 'main', GITHUB_SHA: 'abcdef123', GITHUB_ACTOR: 'someone', GITHUB_REPOSITORY: 'o/r', GITHUB_SERVER_URL: 'https://github.com', GITHUB_STEP_SUMMARY: path.join(tmp, 'summary.md'), GH_TOKEN: 'x', GH_LOG: path.join(tmp, 'gh.log') };
  const out = execFileSync('bash', ['-e', '-c', script], { cwd: w, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  assert.match(out, /repair proposed: https:\/\/github.com\/o\/r\/pull\/1/);
  const files = git(path.join(tmp, 'remote.git'), 'show', '--name-only', '--format=%s', 'corral/fix/main').trim().split('\n');
  assert.equal(files[0], 'fix(audit): applied by the pipeline');
  assert.deepEqual(files.slice(1).filter(Boolean), ['package.json']);
  assert.match(fs.readFileSync(env.GH_LOG, 'utf8'), /pr create --base main --head corral\/fix\/main/);

  // on a tag: nothing is pushed, the log says to apply it by hand
  git(w, 'reset', '-q', '--hard', 'HEAD~1');
  const out2 = execFileSync('bash', ['-e', '-c', script], { cwd: w, env: { ...env, GITHUB_REF: 'refs/tags/v1.0.0', GITHUB_REF_NAME: 'v1.0.0' }, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  assert.match(out2, /repaired in the runner only \(on a tag\)/);
});
