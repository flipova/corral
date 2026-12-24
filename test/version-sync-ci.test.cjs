'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const bundle = fs.readFileSync(path.join(__dirname, '..', 'data', 'pipeline', 'version-sync.js'), 'utf8');

test('the version-sync bundled into the pipeline follows its sources (node scripts/build-version-sync.mjs)', async () => {
  const { sourcesHash } = await import('../scripts/build-version-sync.mjs');
  assert.equal(/sources:([0-9a-f]+)/.exec(bundle.split('\n')[0])?.[1], sourcesHash(), 'a source changed: node scripts/build-version-sync.mjs');
});

test('the new version job writes the version into the manifests of any kind, then commits and tags that commit', async () => {
  const pm = await import('../services/pipeline-model.mjs');
  const text = pm.renderPipeline('node');
  const b64 = /Buffer\.from\(process\.argv\[2\], 'base64'\)\)" "\$vs" '([A-Za-z0-9+/=]+)'/.exec(text)?.[1];
  assert.ok(b64, 'the script is in the workflow');
  assert.match(text, /git commit -q -a -m "chore\(release\): \$TAG \[skip ci\]"/);
  assert.match(text, /git tag "\$TAG" "\$sha"/);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vs-'));
  try {
    const script = path.join(dir, '..', path.basename(dir) + '.mjs');
    fs.writeFileSync(script, Buffer.from(b64, 'base64'));
    const run = (files, version) => {
      for (const [f, t] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), t); }
      return execFileSync(process.execPath, [script], { cwd: dir, env: { ...process.env, VERSION: version, GITHUB_OUTPUT: '' }, encoding: 'utf8' });
    };
    run({ 'package.json': JSON.stringify({ name: 'a', version: '1.0.0', workspaces: ['packages/*'] }, null, 2) + '\n', 'packages/b/package.json': JSON.stringify({ name: 'b', version: '1.0.0', dependencies: { a: '^1.0.0' } }, null, 2) + '\n' }, '1.2.0-rc.1');
    assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')).version, '1.2.0-rc.1');
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir, 'packages/b/package.json'), 'utf8')), { name: 'b', version: '1.2.0-rc.1', dependencies: { a: '^1.2.0-rc.1' } });
    for (const f of fs.readdirSync(dir)) fs.rmSync(path.join(dir, f), { recursive: true });
    run({ 'Cargo.toml': '[package]\nname = "c"\nversion = "0.1.0"\n' }, '0.2.0');
    assert.match(fs.readFileSync(path.join(dir, 'Cargo.toml'), 'utf8'), /version = "0\.2\.0"/);
    fs.rmSync(path.join(dir, 'Cargo.toml'));
    run({ 'pyproject.toml': '[project]\nname = "p"\nversion = "1.0.0"\n' }, '1.1.0-rc.2');
    assert.match(fs.readFileSync(path.join(dir, 'pyproject.toml'), 'utf8'), /version = "1\.1\.0rc2"/);
    fs.rmSync(script);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
