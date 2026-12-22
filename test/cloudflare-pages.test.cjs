const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { workflowPlan } = require('../core/migration.cjs');

const cloudflare = 'cloudflare-pages';

test('workflow generation carries the Pages option into both forge formats', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'corral-pages-plan-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  await fs.mkdir(path.join(root, 'ci'));
  await fs.writeFile(path.join(root, 'ci/ci.yml'), [
    'version: 3', 'tracks:', '  main:', '    steps:', '      build: { run: npm run build }', '      deliver:', '        use: ci/lib/cloudflare-pages', '        with:',
    '          create-project: "true"', '          project-name: site', '          account-id: account', '',
  ].join('\n'));
  for (const [forge, input] of [['github', /create-project: ['"]?true/], ['gitlab', /INPUT_CREATE_PROJECT=['"]?true/]]) {
    const [pipeline, library] = await workflowPlan(root, forge);
    assert.match(pipeline.content, input);
    assert.match(library.content, /^# corral-ci-lib cloudflare-pages v2 sha256:/);
    assert.match(library.path, /ci\/lib\/cloudflare-pages\//);
    if (forge === 'gitlab') {
      const delivery = pipeline.content.split('\ndeliver:\n')[1];
      assert.match(delivery, /image: node:22/);
      assert.match(delivery, /npm run build[\s\S]*!reference \[.lib-cloudflare-pages, script\]/);
    }
  }
});

test('Pages runs only the requested operations and verifies the account before creation', {
  skip: process.platform === 'win32' ? 'Requires Bash' : false,
}, async t => {
  const { renderLib } = await import('../services/ci-lib.mjs');
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'corral-pages-shell-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  await fs.mkdir(path.join(root, 'dist'));
  await fs.writeFile(path.join(root, 'npx'), `#!/usr/bin/env node
const fs = require('node:fs');
const args = process.argv.slice(2);
const operation = args.slice(2, 5).join(' ');
fs.appendFileSync('calls', JSON.stringify(args) + '\\n');
if (operation === 'pages project list') {
  if (process.env.SCENARIO === 'list-fails') process.exit(1);
  const created = fs.existsSync('created');
  console.log(JSON.stringify(created || process.env.SCENARIO === 'exists' ? [{ 'Project Name': 'site' }] : []));
}
if (operation === 'pages project create') {
  if (process.env.SCENARIO === 'create-fails') process.exit(1);
  fs.writeFileSync('created', '');
  if (process.env.SCENARIO === 'concurrent') process.exit(1);
}
`, { mode: 0o700 });
  const scenarios = [
    { name: 'default deployment', operations: ['deploy'] },
    { name: 'requires account for creation', creation: true, missingAccount: true, operations: [], fails: true },
    { name: 'new project', creation: true, operations: ['list', 'create', 'deploy'] },
    { name: 'existing project', creation: true, mode: 'exists', operations: ['list', 'deploy'] },
    { name: 'concurrent creation', creation: true, mode: 'concurrent', operations: ['list', 'create', 'list', 'deploy'] },
    { name: 'creation failure', creation: true, mode: 'create-fails', operations: ['list', 'create', 'list'], fails: true },
    { name: 'lookup failure', creation: true, mode: 'list-fails', operations: ['list'], fails: true },
  ];
  for (const forge of ['github', 'gitlab']) {
    const variant = renderLib(cloudflare, forge);
    const marker = forge === 'github' ? '      run: |\n' : '    - |\n';
    const offset = variant.indexOf(marker);
    assert.notEqual(offset, -1);
    const width = forge === 'github' ? 8 : 6;
    const script = variant.slice(offset + marker.length).split('\n').map(line => line.slice(width)).join('\n');
    for (const scenario of scenarios) {
      await t.test(forge + ' ' + scenario.name, async () => {
        for (const name of ['created', 'calls']) await fs.rm(path.join(root, name), { force: true });
        const account = scenario.missingAccount ? '' : 'fixture-account';
        const create = scenario.creation ? 'true' : 'false';
        const env = {
          PATH: root + path.delimiter + path.dirname(process.execPath) + path.delimiter + process.env.PATH,
          SCENARIO: scenario.mode || '', CLOUDFLARE_API_TOKEN: 'fixture-token', CLOUDFLARE_ACCOUNT_ID: account,
          RELEASE_CHANNEL: 'beta', GITHUB_SHA: 'fixture-commit', CI_COMMIT_SHA: 'fixture-commit',
          CP_DIR: 'dist', CP_PROJECT: 'site', CP_VERSION: '4.158.0', CP_PRODUCTION_BRANCH: 'main', CP_CREATE: create,
          INPUT_DIRECTORY: 'dist', INPUT_PROJECT_NAME: 'site', INPUT_CREATE_PROJECT: create,
        };
        const child = spawnSync('bash', ['-c', script], { cwd: root, env, encoding: 'utf8' });
        assert.equal(child.status === 0, !scenario.fails, child.stderr || child.stdout);
        const log = await fs.readFile(path.join(root, 'calls'), 'utf8').catch(error => {
          if (error.code === 'ENOENT') return '';
          throw error;
        });
        const calls = log.trim().split('\n').filter(Boolean).map(line => JSON.parse(line));
        assert.deepEqual(calls.map(args => args[3] === 'project' ? args[4] : args[3]), scenario.operations);
        for (const call of calls) {
          if (call[4] === 'create') assert.deepEqual(call.slice(5), ['site', '--production-branch', 'main']);
          if (call[3] === 'deploy') assert.equal(call[call.indexOf('--branch') + 1], 'beta');
        }
      });
    }
  }
});
