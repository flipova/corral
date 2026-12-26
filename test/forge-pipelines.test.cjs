'use strict';
/** The pipeline and the sub-workflows on every forge: nothing of github.com left in the others, valid files, and the parts written for them run. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { spawn, spawnSync, execFileSync } = require('node:child_process');
const vaultplan = require('../core/vaultplan.cjs');
const deps = require('../core/deps.cjs');
const { connect } = require('../core/remote.cjs');
const { createFleetForge } = require('../core/fleetforge.cjs');

const KINDS = ['node', 'python', 'rust', 'go', 'docker', 'generic'];
const CONTRACT = `version: 3
kind: node
environments: { alpha: staging, rc: staging, latest: production }
runtimes: [22, 24]
dependencies: { branch: deps }
env: { FOO: bar }
tracks:
  main:
    steps:
      install: { use: ci/lib/node-install }
      lint: { run: npm run lint, fix: npm run lint -- --fix }
      test: { run: npm test, env: { T: "\${{ secrets.T }}" } }
      build: { run: npm run build }
      protect: { use: ci/lib/protect-js }
      sast: { use: ci/lib/semgrep }
      deliver: { use: ci/lib/npm-publish }
      docs: { use: ci/lib/docs-site }
  mobile:
    steps:
      install: { use: ci/lib/node-install }
      deliver: { use: ci/lib/expo-eas-build, with: { token: "\${{ secrets.EXPO_TOKEN }}", platform: "\${{ vars.PLATFORM || 'all' }}" } }
`;
const load = async () => ({ m: await import('../services/pipeline-model.mjs'), c: await import('../services/ci-contract.mjs'), l: await import('../services/ci-lib.mjs') });
/** The scripts of a file: every block scalar, with its indent taken away. */
function scripts(text) {
  const out = [], lines = text.split('\n');
  for (let i = 0; i < lines.length; i++) {
    if (!/(?:^\s*run: \||^\s*- \|)$/.test(lines[i])) continue;
    const pad = /^ */.exec(lines[i + 1])[0];
    const block = [];
    while (i + 1 < lines.length && (lines[i + 1].startsWith(pad) || !lines[i + 1].trim())) block.push(lines[++i].slice(pad.length));
    out.push(block.join('\n').replace(/\$\{\{.*?\}\}/g, 'X'));
  }
  return out;
}
const valid = (text, what) => { for (const s of scripts(text)) { const r = spawnSync('bash', ['-n'], { input: s, encoding: 'utf8' }); assert.equal(r.status, 0, what + ': ' + r.stderr + '\n' + s.slice(0, 400)); } };
const step = (text, name) => { const at = text.indexOf('- name: ' + name + '\n'); assert.ok(at > 0, name); return scripts(text.slice(at))[0]; };

test('Gitea and Forgejo: the pipeline has nothing only github.com has', async () => {
  const { m, c } = await load();
  const full = c.parseContract(CONTRACT);
  for (const forge of ['gitea', 'forgejo']) for (const [kind, contract] of [...KINDS.map(k => [k, null]), ['node', full]]) {
    const text = m.PIPELINES[forge].render(kind, contract, { host: 'codeberg.org' });
    for (const line of text.split('\n')) assert.doesNotMatch(line, /\bgh (api|pr|release|run|workflow)\b|\bjq\b|^\s*permissions:|^ {4}(environment|continue-on-error):|ghcr\.io|--provenance|deploy-pages|\.github\/|uses: (?!https:\/\/|\.\/)/, forge + ' ' + kind);
    valid(text, forge + ' ' + kind);
    assert.equal(m.PIPELINES[forge].inspect(text, kind, contract, { host: 'codeberg.org' }).state, 'current');
  }
  assert.match(m.PIPELINES.forgejo.render('docker', null, { host: 'codeberg.org' }), /REGISTRY: \$\{\{ vars\.CORRAL_REGISTRY \|\| 'codeberg\.org' \}\}/);
  assert.equal(m.PIPELINES.forgejo.file, '.forgejo/workflows/release.yml');
  // the value of an environment is NAME__STAGING, the name alone when it has none
  const text = m.PIPELINES.gitea.render('node', full, { host: 'git.example.org' });
  assert.match(text, /NPM_TOKEN: \$\{\{ \(secrets\[format\('NPM_TOKEN__\{0\}', contains\(github\.ref_name, '-alpha'\) && 'STAGING'.*'PRODUCTION'\)\] \|\| secrets\.NPM_TOKEN\) \}\}/);
});

test('GitHub: github.com is unchanged by its host, an Enterprise Server has its own registry and gh its host', async () => {
  const { m, l } = await load();
  for (const host of ['github.com', 'github.com-work', 'ssh.github.com']) assert.equal(m.PIPELINES.github.render('docker', null, { host }), m.PIPELINES.github.render('docker'));
  const text = m.PIPELINES.github.render('docker', null, { host: 'git.corp.example' });
  assert.match(text, /GH_HOST: git\.corp\.example/);
  assert.match(text, /containers\.git\.corp\.example/);
  assert.doesNotMatch(text, /ghcr\.io/);
  assert.equal(l.renderLib('node-install', 'github', { host: 'github.com' }), l.renderLib('node-install'));
  assert.match(l.renderLib('node-install', 'github', { host: 'git.corp.example' }), /npm\.git\.corp\.example/);
});

test('GitLab: the whole contract is honoured', async () => {
  const { m, c } = await load();
  for (const kind of KINDS) valid(m.PIPELINES.gitlab.render(kind), 'gitlab ' + kind);
  const text = m.PIPELINES.gitlab.render('node', c.parseContract(CONTRACT));
  valid(text, 'gitlab');
  assert.doesNotMatch(text, /\$\{\{/, 'no GitHub expression is left');
  assert.match(text, /if: \$CI_COMMIT_TAG =~ \/-rc\/\n\s+variables:\n\s+CORRAL_ENVIRONMENT: staging/);
  assert.match(text, /environment:\n {4}name: \$CORRAL_ENVIRONMENT/);
  assert.match(text, /- NODE: \["22", "24"\]/);
  assert.match(text, /MERGE_REQUEST_TARGET_BRANCH_NAME == "deps"\n\s+allow_failure: true/);
  assert.match(text, /!reference \[\.lib-npm-publish, script\]/, 'the delivery of the contract, not the one of the kind');
  assert.match(text, /export INPUT_PLATFORM="\$\{PLATFORM:-all\}"/);
  assert.match(text, /export INPUT_TOKEN="\$\{EXPO_TOKEN\}"/);
  assert.match(text, /\npages:\n[\s\S]*needs: \[docs, deliver-main, deliver-mobile\]/);
  assert.match(text, /\nrelease:\n[\s\S]*needs: \[deliver-main, deliver-mobile\]/);
  // a job never says a key twice
  for (const job of text.split(/\n(?=[a-z][\w-]*:\n)/)) { const keys = [...job.matchAll(/^ {2}([a-z_]+):/gm)].map(x => x[1]); assert.equal(new Set(keys).size, keys.length, job.slice(0, 200)); }
  assert.throws(() => m.PIPELINES.gitlab.render('generic', c.parseContract('version: 3\nkind: generic\ntracks:\n  main:\n    steps:\n      deliver: { use: ci/lib/expo-web, with: { token: "${{ toJSON(vars) }}" } }\n')), /no equivalent on GitLab/);
});

test('every sub-workflow exists on every forge, or names the one that does the work', async () => {
  const { l } = await load();
  for (const meta of l.catalog()) for (const forge of ['github', 'gitlab', 'gitea', 'forgejo']) {
    if (['codeql', 'dependency-review'].includes(meta.id) && forge !== 'github') { assert.throws(() => l.renderLib(meta.id, forge), /ci\/lib\/(semgrep|trivy) does the same work here/); continue; }
    const text = l.renderLib(meta.id, forge);
    valid(text, meta.id + ' ' + forge);
    assert.equal(l.inspectLib(text, meta.id, forge).state, 'current');
    if (forge === 'gitlab') assert.doesNotMatch(text, /\$\{\{|::add-mask::/, meta.id);
    if (['gitea', 'forgejo'].includes(forge)) assert.doesNotMatch(text, /ghcr\.io|npm\.pkg\.github\.com|^\s*(?:- )?uses: (?!https:\/\/|\.\/)|api\.github\.com/m, meta.id);
  }
});

test('a sub-workflow translated for GitLab: inputs, steps in their own shell, the environment for the next ones', async t => {
  const { l } = await load();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'corral-gl-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.mkdirSync(path.join(dir, 'site'));
  const run = (id, env, after = '') => spawnSync('bash', ['-eo', 'pipefail', '-c', scripts(l.renderLib(id, 'gitlab'))[0] + '\n' + after], { cwd: dir, encoding: 'utf8', env: { PATH: process.env.PATH, HOME: dir, ...env } });
  const ok = run('docs-site', { INPUT_DIRECTORY: 'site', INPUT_INSTALL: 'true', INPUT_BUILD: 'mkdir build && echo hi > build/index.html' });
  assert.equal(ok.status, 0, ok.stdout + ok.stderr);
  assert.equal(fs.readFileSync(path.join(dir, 'public', 'index.html'), 'utf8'), 'hi\n');
  const bad = run('docs-site', { INPUT_DIRECTORY: 'site', INPUT_INSTALL: 'true', INPUT_BUILD: 'exit 3' });
  assert.equal(bad.status, 3, 'the failure of a step is the failure of the job');
  // git-auth gives its git configuration to the steps after it
  const auth = run('git-auth', { INPUT_TOKEN: 'tok', CI_SERVER_HOST: 'gitlab.example.org' }, 'git config --global --get-regexp insteadof');
  assert.equal(auth.status, 0, auth.stdout + auth.stderr);
  assert.match(auth.stdout, /oauth2:tok@gitlab\.example\.org/);
  const none = run('git-auth', { CI_SERVER_HOST: 'gitlab.example.org' });
  assert.equal(none.status, 1);
  assert.match(none.stdout, /ERROR: no token/);
});

/** A forge that records what it is asked. */
async function fakeForge(t, reply) {
  const calls = [];
  const server = http.createServer((q, r) => { const parts = []; q.on('data', d => parts.push(d)).on('end', () => { const body = Buffer.concat(parts).toString(); calls.push({ method: q.method, url: q.url, body, auth: q.headers.authorization || q.headers['job-token'] }); const [status, data] = reply(q.method, q.url, body); r.writeHead(status, { 'content-type': 'application/json' }); r.end(JSON.stringify(data)); }); });
  await new Promise(ok => server.listen(0, '127.0.0.1', ok));
  t.after(() => server.close());
  return { calls, url: 'http://127.0.0.1:' + server.address().port };
}
const bash = (script, cwd, env) => new Promise(done => { const p = spawn('bash', ['-eo', 'pipefail', '-c', script], { cwd, env: { PATH: process.env.PATH, HOME: cwd, ...env } }); let out = ''; p.stdout.on('data', d => { out += d; }); p.stderr.on('data', d => { out += d; }); p.on('close', code => done({ code, out })); });

test('Gitea and Forgejo: the release, with its notes and its files, through the API of the forge', async t => {
  const { m } = await load();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'corral-gt-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.mkdirSync(path.join(dir, 'release-assets')); fs.writeFileSync(path.join(dir, 'release-assets', 'app.zip'), 'zip');
  const forge = await fakeForge(t, (method, url) => url.includes('/releases/tags/') ? [404, {}] : url.includes('/compare/') ? [200, { commits: [{ commit: { message: 'feat: one\n\nmore' } }, { commit: { message: 'chore(release): v1' } }] }]
    : method === 'GET' ? [200, [{ tag_name: 'v1.0.0' }]] : [201, { id: 7, html_url: 'https://x/r', assets: [] }]);
  const text = m.PIPELINES.forgejo.render('generic', null, { host: 'codeberg.org' });
  const r = await bash(step(text, 'release'), dir, { GITHUB_SERVER_URL: forge.url, GITHUB_REPOSITORY: 'acme/app', GITHUB_REF_NAME: 'v1.1.0-rc.1', TOKEN: 'tok', RUNNER_TEMP: dir });
  assert.equal(r.code, 0, r.out);
  const made = JSON.parse(forge.calls.find(c => c.method === 'POST' && c.url === '/api/v1/repos/acme/app/releases').body);
  assert.equal(made.prerelease, true);
  assert.match(made.body, /- feat: one\n\nCompared with \[v1\.0\.0\]/);
  assert.deepEqual(forge.calls.filter(c => c.url.includes('/assets?')).map(c => c.url.split('name=')[1]), ['app.zip', 'SHA256SUMS']);
  assert.ok(forge.calls.every(c => c.auth === 'token tok'));
});

test('GitLab: the release links the files of the delivery', async t => {
  const { m } = await load();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'corral-glr-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const git = (...a) => execFileSync('git', a, { cwd: dir, env: { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.test', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.test', GIT_CONFIG_GLOBAL: '/dev/null' } });
  git('init', '-q'); git('commit', '-q', '--allow-empty', '-m', 'feat: one'); git('tag', 'v1.0.0'); git('commit', '-q', '--allow-empty', '-m', 'fix: two'); git('tag', 'v1.0.1');
  fs.mkdirSync(path.join(dir, 'release-assets')); fs.writeFileSync(path.join(dir, 'release-assets', 'app.zip'), 'zip');
  const forge = await fakeForge(t, () => [201, {}]);
  const text = m.PIPELINES.gitlab.render('generic');
  const r = await bash(scripts(text.slice(text.indexOf('\nrelease:\n')))[0], dir, { CI_API_V4_URL: forge.url, CI_PROJECT_ID: '5', CI_PROJECT_URL: 'https://gitlab.com/acme/app', CI_COMMIT_TAG: 'v1.0.1', CI_JOB_TOKEN: 'jt' });
  assert.equal(r.code, 0, r.out);
  const made = JSON.parse(forge.calls.at(-1).body);
  assert.match(made.description, /- fix: two/); assert.doesNotMatch(made.description, /feat: one/);
  assert.deepEqual(made.assets.links.map(x => x.name), ['app.zip', 'SHA256SUMS']);
});

test('the vault on Gitea and Forgejo: the value of an environment is KEY__STAGING, sent, read and deleted so', async () => {
  const { m, c } = await load();
  const refs = vaultplan.refsOf({ workflows: [m.PIPELINES.forgejo.render('node', c.parseContract(CONTRACT), { host: 'codeberg.org' })] });
  assert.deepEqual([refs.NPM_TOKEN.inEnvJob, refs.NPM_TOKEN.outsideEnvJob], [true, false]);
  assert.equal(refs.T.outsideEnvJob, true);
  assert.ok(!Object.keys(refs).some(k => k.includes('__')));
  const calls = [];
  const fleet = createFleetForge({ env: () => ({ CORRAL_HOST: 'codeberg.org', CORRAL_TOKEN: 'tok' }), processEnv: {}, starterOrigin: async () => '',
    request: async (url, o) => { calls.push([o.method, new URL(url).pathname, o.body]); const list = /secrets\?/.test(url) ? [{ name: 'NPM_TOKEN__STAGING' }, { name: 'OTHER' }] : []; return { ok: true, status: 200, text: async () => JSON.stringify(o.method === 'GET' ? list : {}) }; } });
  const remote = { host: 'codeberg.org', org: 'acme', repo: 'app' };
  const [sent] = await fleet.publish(remote, [{ key: 'NPM_TOKEN', value: 'v', secret: true, level: 'environment' }], 'staging');
  assert.deepEqual([sent.key, sent.scope], ['NPM_TOKEN', 'staging']);
  assert.equal(calls.at(-1)[1], '/api/v1/repos/acme/app/actions/secrets/NPM_TOKEN__STAGING');
  const { keys } = await fleet.ciKeys(remote);
  assert.deepEqual(keys.filter(k => k.level === 'environment').map(k => [k.key, k.environment]), [['NPM_TOKEN', 'staging']]);
  await fleet.ciRemove(remote, { level: 'environment', environment: 'staging', key: 'NPM_TOKEN', kind: 'secret' });
  assert.deepEqual(calls.at(-1).slice(0, 2), ['DELETE', '/api/v1/repos/acme/app/actions/secrets/NPM_TOKEN__STAGING']);
});

test('the packages of the organization come from the registry of the forge', () => {
  const at = deps.placeOf({ kind: 'forgejo', host: 'codeberg.org', org: 'acme' });
  assert.equal(at.registry, 'https://codeberg.org/api/packages/acme/npm/');
  assert.deepEqual(deps.toRegistry({ dependencies: { '@acme/lib': 'git+https://codeberg.org/acme/lib.git#v1' } }, { scope: '@acme', at, versionOf: () => '1.2.0' }).pkg.dependencies, { '@acme/lib': '^1.2.0' });
  assert.match(deps.npmrcWith('', '@acme', at), /^@acme:registry=https:\/\/codeberg\.org\/api\/packages\/acme\/npm\/\n\/\/codeberg\.org\/api\/packages\/acme\/npm\/:_authToken=\$\{NODE_AUTH_TOKEN\}\n$/);
  assert.equal(deps.placeOf({ kind: 'gitlab', host: 'gitlab.com' }).publish, null);
  assert.equal(deps.placeOf().registry, 'https://npm.pkg.github.com');
});

test('the merge request of a delivery, with the fields of a pull request', async () => {
  const mr = { iid: 4, web_url: 'https://gitlab.com/g/app/-/merge_requests/4', state: 'opened', sha: 'abc', source_branch: 'fix/a', target_branch: 'main', source_project_id: 1, target_project_id: 1, detailed_merge_status: 'not_approved' };
  const calls = [];
  const forge = await connect('https://gitlab.com/g/app.git', { tokenFor: async () => 't', request: async (url, o) => { calls.push([o.method, String(url)]); return { ok: true, status: 200, text: async () => JSON.stringify(/statuses/.test(url) ? [{ id: 1, name: 'verify', status: 'running' }] : /merge_requests\?/.test(url) ? [mr] : mr) }; } });
  const d = forge.delivery('fix/a', 'main');
  assert.equal((await d.list('open'))[0].number, 4);
  const seen = await d.view(4);
  assert.deepEqual([seen.state, seen.reviewDecision, seen.isCrossRepository, seen.statusCheckRollup[0].status], ['OPEN', 'REVIEW_REQUIRED', false, 'IN_PROGRESS']);
});

test('Gitea and Forgejo: a tag on the very files of a verified pull request is not verified again', async t => {
  const { m } = await load();
  const script = step(m.PIPELINES.gitea.render('generic', null, { host: 'git.example.org' }), 'already verified by its pull request');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'corral-prior-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  for (const [name, tree, run, wanted] of [['same files', 'tree', { path: 'release.yml@refs/pull/3/head', head_sha: 'head' }, true], ['Forgejo’s words', 'tree', { workflow_id: 'release.yml', commit_sha: 'head' }, true], ['other files', 'other', { path: 'release.yml', head_sha: 'head' }, false], ['another workflow', 'tree', { path: 'lint.yml', head_sha: 'head' }, false]]) {
    const forge = await fakeForge(t, (_m, url) => url.includes('/git/commits/tagged') ? [200, { commit: { tree: { sha: 'tree' } } }] : url.includes('/git/commits/head') ? [200, { commit: { tree: { sha: tree } } }]
      : url.includes('/commits/tagged/pull') ? [200, { number: 3, merged: true, head: { sha: 'head' } }] : url.includes('/actions/runs?') ? [200, { workflow_runs: [run] }] : [404, {}]);
    const out = path.join(dir, 'out'); fs.writeFileSync(out, '');
    const r = await bash(script, dir, { GITHUB_SERVER_URL: forge.url, GITHUB_REPOSITORY: 'acme/app', GITHUB_SHA: 'tagged', GITHUB_OUTPUT: out, TOKEN: 'tok' });
    assert.equal(r.code, 0, r.out);
    assert.equal(fs.readFileSync(out, 'utf8'), 'verified=' + wanted + '\n', name);
  }
});
