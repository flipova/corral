'use strict';
// The sub-workflows that install (node-install, npm-update-scoped) run for real here, on a small project, with a stand-in
// for npm: what is put back, what is installed, what is asked for each release channel.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const posix = process.platform === 'win32' ? { skip: 'bash scripts of Linux runners' } : {};
/** The script of a step of a composite action, as the runner receives it. */
function scripts(text) {
  const out = [];
  const lines = text.split('\n');
  for (let i = 0; i < lines.length; i++) {
    if (!/^ {6}run: \|$/.test(lines[i])) continue;
    const body = [];
    while (i + 1 < lines.length && (!lines[i + 1].trim() || lines[i + 1].startsWith('        '))) body.push(lines[++i].slice(8));
    out.push(body.join('\n'));
  }
  return out;
}
const NPM = `#!/usr/bin/env node
const fs=require('fs');const a=process.argv.slice(2);const log=l=>fs.appendFileSync(process.env.FAKE_LOG,l+'\\n');
const put=(n,v)=>{fs.mkdirSync('node_modules/'+n,{recursive:true});fs.writeFileSync('node_modules/'+n+'/package.json',JSON.stringify({name:n,version:v}))};
if(a[0]==='view'){const t=JSON.parse(process.env.FAKE_TAGS||'{}')[a[1]];if(!t){console.error('npm error code E403');process.exit(1)}console.log(JSON.stringify(process.env.FAKE_NPM12?[t]:t));process.exit(0)}
log(a.filter(x=>!x.startsWith('--no-')).join(' '));
if(a[0]==='run')process.exit(0);
const p=JSON.parse(fs.readFileSync('package.json'));const lock=JSON.parse(fs.readFileSync('package-lock.json'));
const specs=a.slice(1).filter(x=>!x.startsWith('-'));
if((process.env.FAKE_REFUSE||'').split(' ').some(n=>n&&specs.some(s=>s.startsWith(n+'@'))))process.exit(1);
if(a[0]==='ci'){fs.rmSync('node_modules',{recursive:true,force:true});if(Object.keys(p.dependencies).some(n=>!lock.v[n])){console.error('npm error code EUSAGE');process.exit(1)}}
for(const s of specs){const i=s.lastIndexOf('@');p.dependencies[s.slice(0,i)]='^'+s.slice(i+1);lock.v[s.slice(0,i)]=s.slice(i+1)}
for(const n in p.dependencies)if(!lock.v[n])lock.v[n]='1.0.0';
fs.writeFileSync('package.json',JSON.stringify(p));fs.writeFileSync('package-lock.json',JSON.stringify(lock));
for(const n in p.dependencies)put(n,lock.v[n]);
`;
async function setup() {
  const { renderLib } = await import('../services/ci-lib.mjs');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'corral-kept-'));
  const work = path.join(root, '_work', 'app', 'app');
  for (const d of [work, path.join(root, 'bin'), path.join(root, 'tmp')]) fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(root, 'bin', 'npm'), NPM, { mode: 0o755 });
  const [store, install] = scripts(renderLib('node-install'));
  const [update] = scripts(renderLib('npm-update-scoped'));
  const files = { log: path.join(root, 'log'), env: path.join(root, 'env'), out: path.join(root, 'out') };
  const commit = (deps, versions, message = 'work') => {
    fs.rmSync(path.join(work, 'node_modules'), { recursive: true, force: true });
    fs.writeFileSync(path.join(work, 'package.json'), JSON.stringify({ name: 'app', dependencies: deps, scripts: { postinstall: 'x' } }));
    fs.writeFileSync(path.join(work, 'package-lock.json'), JSON.stringify({ v: versions }));
    for (const args of [['init', '-q'], ['add', 'package.json', 'package-lock.json'], ['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--allow-empty', '-m', message]]) spawnSync('git', args, { cwd: work });
  };
  const run = (script, extra = {}) => {
    for (const f of Object.values(files)) fs.writeFileSync(f, '', { flag: f === files.env ? 'a' : 'w' });
    const kept = Object.fromEntries(fs.readFileSync(files.env, 'utf8').split('\n').filter(l => l.includes('=')).map(l => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]));
    const clean = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(GITHUB_|CI_|CORRAL_|RUNNER_|UPD_|NPM_CONFIG_)/i.test(k)));
    const r = spawnSync('bash', ['-e', '-c', script], { cwd: work, encoding: 'utf8', env: { ...clean, PATH: path.join(root, 'bin') + ':' + process.env.PATH, RUNNER_TEMP: path.join(root, 'tmp'), RUNNER_WORKSPACE: path.dirname(work), RUNNER_OS: 'Linux', RUNNER_ARCH: 'X64', GITHUB_WORKSPACE: work, GITHUB_REPOSITORY: 'org/app', GITHUB_ENV: files.env, GITHUB_OUTPUT: files.out, FAKE_LOG: files.log, HOSTED: 'false', LOCK: 'abc', WHERE: '.', NI_SYNC_LOCK: 'true', NI_SCOPE: '', NI_TOKEN: '', NI_FALLBACK: 'true', ...kept, ...extra } });
    return { code: r.status, text: r.stdout + r.stderr, npm: fs.readFileSync(files.log, 'utf8').trim().split('\n').filter(Boolean) };
  };
  const version = n => { try { return JSON.parse(fs.readFileSync(path.join(work, 'node_modules', n, 'package.json'))).version; } catch { return null; } };
  return { root, work, commit, version, files, install: extra => { run(store, extra); return run(install, extra); }, update: extra => run(update, extra), done: () => fs.rmSync(root, { recursive: true, force: true }) };
}

test('node-install: the environment is put back when nothing changed, updated when something did', posix, async () => {
  const p = await setup();
  try {
    p.commit({ a: '^1.0.0' }, { a: '1.0.0' });
    let r = p.install();
    assert.equal(r.code, 0, r.text); assert.deepEqual(r.npm, ['ci']);
    fs.writeFileSync(path.join(p.work, 'node_modules', 'a', 'built.txt'), 'x');
    p.commit({ a: '^1.0.0' }, { a: '1.0.0' });
    r = p.install();
    assert.equal(r.code, 0, r.text);
    assert.deepEqual(r.npm, ['run preinstall --if-present', 'run postinstall --if-present', 'run prepare --if-present'], 'npm installs nothing; the scripts of the project itself still run');
    assert.equal(p.version('a'), '1.0.0');
    assert.ok(!fs.existsSync(path.join(p.work, 'node_modules', 'a', 'built.txt')), 'what a job does to its copy never reaches the kept one');
    p.commit({ a: '^1.0.0', b: '^2.0.0' }, { a: '1.0.0', b: '2.0.0' });
    r = p.install();
    assert.deepEqual(r.npm, ['install --prefer-offline'], 'the last environment, then only what changed');
    assert.equal(p.version('b'), '2.0.0');
    // a delivery never starts from an environment that is only close
    p.commit({ a: '^1.0.0', b: '^2.0.0' }, { a: '1.0.0', b: '2.0.1' });
    r = p.install({ GITHUB_REF_TYPE: 'tag', GITHUB_REF_NAME: 'v1.0.0' });
    assert.deepEqual(r.npm, ['ci']);
    p.commit({ a: '^1.0.0', b: '^2.0.0' }, { a: '1.0.0', b: '2.0.1' }, 'try [fresh install]');
    assert.deepEqual(p.install().npm, ['ci']);
  } finally { p.done(); }
});

test('node-install: a broken archive and a lock behind package.json do not stop the install', posix, async () => {
  const p = await setup();
  try {
    p.commit({ a: '^1.0.0' }, { a: '1.0.0' }); p.install();
    const kept = spawnSync('find', [path.join(p.root, '_work', '_corral-env'), '-name', '*.tar.*'], { encoding: 'utf8' }).stdout.trim().split('\n');
    assert.equal(kept.length, 1); fs.writeFileSync(kept[0], 'broken');
    p.commit({ a: '^1.0.0' }, { a: '1.0.0' });
    let r = p.install();
    assert.equal(r.code, 0, r.text); assert.deepEqual(r.npm, ['ci']); assert.equal(p.version('a'), '1.0.0');
    p.commit({ c: '^1.0.0' }, {}, '[fresh install]');
    r = p.install();
    assert.equal(r.code, 0, r.text); assert.deepEqual(r.npm, ['ci', 'install']); assert.match(r.text, /out of step/);
    p.commit({ c: '^1.0.0' }, {}, '[fresh install]');
    assert.equal(p.install({ NI_SYNC_LOCK: 'false' }).code, 1);
  } finally { p.done(); }
});

const TAGS = JSON.stringify({ '@o/lib': { latest: '1.4.0', rc: '1.5.0-rc.2', beta: '1.6.0-beta.1', alpha: '1.3.0-alpha.9' }, '@o/api': { latest: '2.0.0', rc: '1.9.0-rc.4' }, '@o/new': { rc: '0.1.0-rc.1' } });
test('npm-update-scoped: each release channel takes its versions, a package can keep its own', posix, async () => {
  const p = await setup();
  const at = (extra, n = '@o/lib') => { p.commit({ '@o/lib': '^1.0.0', '@o/api': '^1.0.0', other: '1.0.0' }, { '@o/lib': '1.0.0', '@o/api': '1.0.0', other: '1.0.0' }); p.install(); const r = p.update({ UPD_PATTERN: '^@o/', FAKE_TAGS: TAGS, ...extra }); assert.equal(r.code, 0, r.text); return p.version(n); };
  const tag = v => ({ GITHUB_REF_TYPE: 'tag', GITHUB_REF_NAME: '@o/app@' + v });
  try {
    assert.equal(at({}), '1.4.0', 'a branch: stable');
    assert.equal(at(tag('1.0.0')), '1.4.0');
    assert.equal(at(tag('1.0.0-rc.1')), '1.5.0-rc.2');
    assert.equal(at(tag('1.0.0-beta.1')), '1.6.0-beta.1');
    assert.equal(at(tag('1.0.0-alpha.1')), '1.6.0-beta.1', 'an old alpha never wins over a newer beta');
    assert.equal(at(tag('1.0.0-rc.1'), '@o/api'), '2.0.0', 'an old rc never replaces the stable version');
    assert.equal(at({ UPD_TAGS: '@o/api=rc' }, '@o/api'), '1.9.0-rc.4', 'a tag of its own, exactly, as before');
    assert.equal(at({ UPD_TAGS: '@o/api=rc @o/api:latest=keep' }, '@o/api'), '1.0.0');
    assert.equal(at({ ...tag('1.0.0-rc.1'), UPD_TAGS: '@o/*=latest\n:rc=beta+' }), '1.6.0-beta.1', 'the last rule that matches');
    assert.equal(at({ GITHUB_BASE_REF: 'dev', UPD_BRANCHES: 'dev=beta' }), '1.6.0-beta.1');
    assert.equal(at({ ...tag('1.0.0-rc.1'), UPD_CHANNEL: 'latest' }), '1.4.0');
    assert.equal(at({ UPD_TAG: '1.2.3' }), '1.2.3');
    assert.equal(at({ FAKE_NPM12: '1' }), '1.4.0', 'npm 12 answers with a list of one');
    assert.equal(at({ UPD_KEEP: 'true' }), '1.0.0');
  } finally { p.done(); }
});

test('npm-update-scoped: nothing is installed for what is up to date; a refused package does not hold back the others', posix, async () => {
  const p = await setup();
  try {
    const deps = { '@o/lib': '^1.4.0', '@o/api': '^2.0.0' };
    p.commit(deps, { '@o/lib': '1.4.0', '@o/api': '2.0.0' }); p.install();
    assert.deepEqual(p.update({ UPD_PATTERN: '^@o/', FAKE_TAGS: TAGS }).npm, []);
    p.commit(deps, { '@o/lib': '1.0.0', '@o/api': '1.0.0' }); p.install();
    const bot = p.update({ UPD_PATTERN: '^@o/', FAKE_TAGS: TAGS, GITHUB_HEAD_REF: 'dependabot/npm_and_yarn/ws-7.5.16' });
    assert.deepEqual(bot.npm, [], 'the pull request of an update bot is checked with its own lock'); assert.match(bot.text, /update bot/);
    let r = p.update({ UPD_PATTERN: '^@o/', FAKE_TAGS: TAGS });
    assert.deepEqual(r.npm, ['install --save-prod @o/api@2.0.0 @o/lib@1.4.0'], 'one install for all');
    p.commit(deps, { '@o/lib': '1.0.0', '@o/api': '1.0.0' }); p.install();
    r = p.update({ UPD_PATTERN: '^@o/', FAKE_TAGS: TAGS });
    assert.deepEqual(r.npm, [], 'the same update as last time is put back, not installed again');
    assert.equal(p.version('@o/api'), '2.0.0');
    p.commit(deps, { '@o/lib': '1.0.0', '@o/api': '1.0.0' }, 'x'); p.install();
    r = p.update({ UPD_PATTERN: '^@o/', FAKE_TAGS: JSON.stringify({ ...JSON.parse(TAGS), '@o/api': { latest: '3.0.0' } }), FAKE_REFUSE: '@o/api' });
    assert.equal(r.code, 0); assert.equal(p.version('@o/lib'), '1.4.0'); assert.equal(p.version('@o/api'), '1.0.0'); assert.match(r.text, /not updated \(conflict\).*@o\/api/);
    p.commit(deps, { '@o/lib': '1.0.0', '@o/api': '1.0.0' }, 'x'); p.install();
    r = p.update({ UPD_PATTERN: '^@o/', FAKE_TAGS: '{}' });
    assert.deepEqual(r.npm, [], 'a registry that refuses costs no install'); assert.match(r.text, /refused the token/);
  } finally { p.done(); }
});

test('the pipeline updates once, protects without a stray extension, and leaves the npm cache of your runner where it is', async () => {
  const { parseContract } = await import('../services/ci-contract.mjs');
  const { renderPipeline, renderGitlabPipeline } = await import('../services/pipeline-model.mjs');
  const { renderLib, catalog } = await import('../services/ci-lib.mjs');
  const c = parseContract('version: 3\nkind: node\ntracks:\n  main:\n    steps:\n      install:\n        use: ci/lib/node-install\n      update:\n        use: ci/lib/npm-update-scoped\n      test:\n        run: npm test\n      deliver:\n        skip: nothing\n');
  const verify = renderPipeline('node', c).split('\n  deliver:\n')[0];
  assert.equal(verify.match(/- name: update$/gm).length, 1);
  assert.match(verify, /cache: \$\{\{ runner\.environment != 'self-hosted' && 'npm' \|\| '' \}\}/);
  assert.equal(renderGitlabPipeline('node', c).split('\ndeliver:')[0].match(/\.lib-npm-update-scoped, script/g).length, 1);
  for (const forge of ['github', 'gitlab']) assert.doesNotMatch(renderLib('protect-js', forge), /\.protected/);
  for (const m of catalog()) for (const f of m.forges) assert.doesNotMatch(renderLib(m.id, f), /#@include/);
});
