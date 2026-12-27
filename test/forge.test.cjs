'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { createFleetForge, parseRemote } = require('../core/fleetforge.cjs');
const sealedbox = require('../core/sealedbox.cjs');
const conformity = require('../core/conformity.cjs');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');

/** A fake forge: `routes` maps "METHOD /path" (query stripped) to a status and a body; every call is recorded. */
function fakeFetch(routes) {
  const calls = [];
  const request = async (url, init) => {
    const key = init.method + ' ' + url.pathname;
    calls.push({ key, query: url.search, headers: init.headers, body: init.body ? JSON.parse(init.body) : undefined });
    const hit = typeof routes === 'function' ? routes(key, init, calls) : routes[key];
    const [status, body] = hit || [404, { message: 'Not Found' }];
    return { ok: status < 400, status, text: async () => (body === undefined ? '' : JSON.stringify(body)) };
  };
  return { request, calls };
}
const secretsStore = () => { const m = new Map(); return { get: async k => m.get(k), store: async (k, v) => { m.set(k, v); }, delete: async k => { m.delete(k); }, m }; };
const make = (env, extra = {}) => createFleetForge({ env: () => env, processEnv: {}, starterOrigin: async () => extra.origin || '', secrets: extra.secrets || secretsStore(), forgeTypes: () => extra.types || {}, gh: extra.gh, request: extra.request });

test('sealed boxes match libsodium (vector made by this code, opened by libsodium crypto_box_seal_open)', () => {
  const rsk = new Uint8Array(32).map((_, i) => i + 1);
  const esk = new Uint8Array(32).map((_, i) => 200 - i);
  assert.equal(Buffer.from(sealedbox.publicOf(rsk)).toString('base64'), 'B6N8vBQgk8i3VdwbEOhstCY3StFqqFPtC9/AsrhtHHw='); // pragma: allowlist secret (test data)
  assert.equal(sealedbox.seal('corral', 'B6N8vBQgk8i3VdwbEOhstCY3StFqqFPtC9/AsrhtHHw=', esk).toString('base64'), 'ja/P7q6QRe6aeNeKmfzzLneB5EHrBzCWw0K44tzDthIU7Yi8GibUBIRkJb0826sG8Ly/Q+a+'); // pragma: allowlist secret (test data)
  // RFC 7693 appendix A: BLAKE2b-512("abc")
  assert.match(Buffer.from(sealedbox.blake2b(Buffer.from('abc'), 64)).toString('hex'), /^ba80a53f981c4d0d6a2797b69f12f6e94c212f14685ac4b74b12bb6fdbffa2d17d87c5392aab792dc252d5de4533cc9518d38aa8dbf1925ab92386edd4009923$/);
  // RFC 8439 2.5.2: Poly1305
  const tag = sealedbox.poly1305(Buffer.from('85d6be7857556d337f4452fe42d506a80103808afb0db2fd4abff6af4149f51b', 'hex'), Buffer.from('Cryptographic Forum Research Group'));
  assert.equal(Buffer.from(tag).toString('hex'), 'a8061dc1305136c6c22b8baf0c0127a9'); // pragma: allowlist secret (test data)
  assert.equal(sealedbox.seal('x', crypto.randomBytes(32)).length, 32 + 16 + 1);
});

test('the forge is found from corral.env, the starter origin, the host and the settings', async () => {
  assert.deepEqual(parseRemote('git@gitlab.example.com:team/sub/app.git'), { host: 'gitlab.example.com', org: 'team/sub', repo: 'app' });
  assert.deepEqual(parseRemote('https://codeberg.org/flipova/app'), { host: 'codeberg.org', org: 'flipova', repo: 'app' });
  let w = await make({}).describe();
  assert.equal(w.kind, 'github'); assert.equal(w.host, 'github.com'); assert.equal(w.org, ''); assert.equal(w.protocol, 'https');
  w = await make({}, { origin: 'git@gitlab.com:flipova/starter.git' }).describe();
  assert.equal(w.kind, 'gitlab'); assert.equal(w.org, 'flipova'); assert.equal(w.api, 'https://gitlab.com/api/v4');
  w = await make({ CORRAL_HOST: 'codeberg.org', CORRAL_ORG: 'flipova', CORRAL_GIT_PROTOCOL: 'ssh' }).describe();
  assert.equal(w.kind, 'forgejo'); assert.equal(w.label, 'Forgejo');
  assert.equal(make({}).cloneUrl(w, 'app'), 'git@codeberg.org:flipova/app.git');
  w = await make({ CORRAL_HOST: 'git.example.org', CORRAL_ORG: 'o' }, { types: { 'git.example.org': 'gitlab' } }).describe();
  assert.equal(w.kind, 'gitlab');
  w = await make({ CORRAL_HOST: 'git.example.org', CORRAL_ORG: 'o', CORRAL_API_URL: 'https://api.example.org/v1/' }).describe();
  assert.equal(w.kind, 'gitea'); assert.equal(w.api, 'https://api.example.org/v1');
  assert.equal(make({}).cloneUrl(w, 'app'), 'https://git.example.org/o/app.git');
  assert.throws(() => make({}).cloneUrl({ ...w, org: '' }, 'app'), e => e.code === 'NO_ORG');
});

test('tokens: environment, corral.env, secret storage, then GitHub CLI; never in a URL', async () => {
  const secrets = secretsStore();
  const f = createFleetForge({ env: () => ({ CORRAL_HOST: 'gitlab.com', GITLAB_TOKEN: 'from-file' }), processEnv: { CORRAL_TOKEN: 'from-env' }, starterOrigin: async () => '', secrets, forgeTypes: () => ({}) });
  const w = await f.describe();
  assert.deepEqual(await f.token(w), { token: 'from-env', source: 'CORRAL_TOKEN (environment)' });
  const g = make({ CORRAL_HOST: 'gitlab.com', GITLAB_TOKEN: 'from-file' }, { secrets });
  assert.equal((await g.token(await g.describe())).source, 'GITLAB_TOKEN (corral.env)');
  await secrets.store('corral:forge-token:gitlab.com', 'stored');
  const h = make({ CORRAL_HOST: 'gitlab.com' }, { secrets });
  assert.equal((await h.token(await h.describe())).token, 'stored');
  const gh = make({}, { gh: async args => (args[0] === 'auth' ? 'gho_x\n' : '') });
  assert.deepEqual(await gh.token(await gh.describe()), { token: 'gho_x', source: 'GitHub CLI' });
  assert.equal(await make({ CORRAL_HOST: 'gitlab.com' }).token(await make({ CORRAL_HOST: 'gitlab.com' }).describe()), null);
});

test('status: connected as whom, or what is missing', async () => {
  const gl = fakeFetch({ 'GET /api/v4/user': [200, { username: 'ana' }] });
  const s = await make({ CORRAL_HOST: 'gitlab.com', CORRAL_ORG: 'flipova', GITLAB_TOKEN: 't' }, { request: gl.request }).status();
  assert.equal(s.state, 'connected'); assert.equal(s.login, 'ana'); assert.equal(s.label, 'GitLab');
  assert.equal(gl.calls[0].headers['PRIVATE-TOKEN'], 't');
  const bad = fakeFetch({ 'GET /api/v1/user': [401, { message: 'token is required' }] });
  assert.equal((await make({ CORRAL_HOST: 'codeberg.org', FORGEJO_TOKEN: 'x' }, { request: bad.request }).status()).state, 'login');
  assert.equal((await make({ CORRAL_HOST: 'codeberg.org' }).status()).state, 'login');
  const down = { request: async () => { throw Error('ENOTFOUND'); } };
  assert.equal((await make({ CORRAL_HOST: 'git.example.org', GITEA_TOKEN: 'x' }, down).status()).state, 'unreachable');
});

test('creating a repository: organization, then the user, on each forge', async () => {
  const gh = fakeFetch({ 'POST /orgs/ana/repos': [404, { message: 'Not Found' }], 'GET /user': [200, { login: 'ana' }], 'POST /user/repos': [201, {}] });
  const f = make({ CORRAL_ORG: 'ana', GITHUB_TOKEN: 't' }, { request: gh.request });
  assert.equal(await f.createRepo(await f.describe(), 'app'), 'https://github.com/ana/app');
  assert.deepEqual(gh.calls.map(c => c.key), ['POST /orgs/ana/repos', 'GET /user', 'POST /user/repos']);
  assert.deepEqual(gh.calls[2].body, { name: 'app', private: true, description: '', auto_init: true });
  assert.equal(gh.calls[0].headers.Authorization, 'Bearer t');

  const gl = fakeFetch({ 'GET /api/v4/groups/flipova': [200, { id: 7 }], 'POST /api/v4/projects': [201, { path: 'app', name: 'app', web_url: 'x', visibility: 'private' }] });
  const g = make({ CORRAL_HOST: 'gitlab.com', CORRAL_ORG: 'flipova', GITLAB_TOKEN: 't' }, { request: gl.request });
  await g.createRepo(await g.describe(), 'app', { isPrivate: false });
  assert.equal(gl.calls[1].body.namespace_id, 7); assert.equal(gl.calls[1].body.visibility, 'public');

  const fj = fakeFetch({ 'POST /api/v1/orgs/flipova/repos': [201, {}] });
  const j = make({ CORRAL_HOST: 'codeberg.org', CORRAL_ORG: 'flipova', FORGEJO_TOKEN: 't' }, { request: fj.request });
  await j.createRepo(await j.describe(), 'app');
  assert.equal(fj.calls[0].headers.Authorization, 'token t');
});

test('publishing the vault: GitHub sealed secrets and environments, GitLab scoped variables, Gitea secrets', async () => {
  const kp = crypto.generateKeyPairSync('x25519');
  const pk = Buffer.from(kp.publicKey.export({ format: 'jwk' }).x, 'base64url').toString('base64');
  const rows = [{ key: 'API_KEY', value: 's3cret-value', secret: true }, { key: 'API_URL', value: 'https://api', secret: false }];

  const gh = fakeFetch({
    'PUT /repos/flipova/app/environments/production': [200, {}],
    'GET /repos/flipova/app/environments/production/secrets/public-key': [200, { key: pk, key_id: 'k1' }],
    'PUT /repos/flipova/app/environments/production/secrets/API_KEY': [201, undefined],
    'POST /repos/flipova/app/environments/production/variables': [409, { message: 'Already exists' }],
    'PATCH /repos/flipova/app/environments/production/variables/API_URL': [204, undefined],
  });
  const f = make({ GITHUB_TOKEN: 't' }, { request: gh.request });
  const out = await f.publish({ host: 'github.com', org: 'flipova', repo: 'app' }, rows, 'prod');
  assert.deepEqual(out.map(r => r.kind + ':' + r.scope), ['secret:production', 'variable:production']);
  const sent = gh.calls.find(c => c.key.endsWith('/secrets/API_KEY')).body;
  assert.equal(sent.key_id, 'k1');
  assert.ok(!JSON.stringify(gh.calls).includes('s3cret-value'), 'the secret value never travels in clear to GitHub');
  assert.equal(Buffer.from(sent.encrypted_value, 'base64').length, 32 + 16 + 's3cret-value'.length);

  let tries = 0;
  const gl = fakeFetch(key => {
    if (key === 'POST /api/v4/projects/flipova%2Fapp/variables') return ++tries === 1 ? [400, { message: { value: ['is invalid'] } }] : [400, { message: { key: ['(API_KEY) has already been taken'] } }];
    if (key.startsWith('PUT /api/v4/projects/flipova%2Fapp/variables/')) return [200, {}];
    return undefined;
  });
  const g = make({ CORRAL_HOST: 'gitlab.com', GITLAB_TOKEN: 't' }, { request: gl.request });
  const res = await g.publish({ host: 'gitlab.com', org: 'flipova', repo: 'app' }, [rows[0]], 'staging');
  assert.equal(res[0].scope, 'staging'); assert.match(res[0].note, /not masked/);
  const put = gl.calls.find(c => c.key.startsWith('PUT'));
  assert.equal(put.body.masked, false); assert.equal(put.query, '?filter%5Benvironment_scope%5D=staging');
  assert.equal((await g.publish({ host: 'gitlab.com', org: 'flipova', repo: 'app' }, [{ ...rows[0], level: 'repository' }], 'staging'))[0].scope, '*', 'one value for every environment');
  const og = fakeFetch(key => (/^POST \/api\/v4\/groups\/flipova\/variables$|^PUT \/api\/v1\/orgs\/flipova\/actions\/secrets\/API_KEY$/.test(key) ? [201, {}] : undefined)), org = [{ ...rows[0], level: 'organization' }];
  assert.equal((await make({ CORRAL_HOST: 'gitlab.com', GITLAB_TOKEN: 't' }, { request: og.request }).publish({ host: 'gitlab.com', org: 'flipova', repo: 'app' }, org, 'prod'))[0].scope, 'group');
  assert.equal((await make({ CORRAL_HOST: 'git.example.org', CORRAL_FORGE: 'gitea', CORRAL_TOKEN: 'x' }, { request: og.request }).publish({ host: 'git.example.org', org: 'flipova', repo: 'app' }, org, 'prod'))[0].scope, 'organization');
  assert.deepEqual(og.calls.map(c => c.key), ['POST /api/v4/groups/flipova/variables', 'PUT /api/v1/orgs/flipova/actions/secrets/API_KEY'], 'the group on GitLab, the organization on Gitea');

  const gt = fakeFetch({ 'PUT /api/v1/repos/flipova/app/actions/secrets/API_KEY': [201, undefined], 'POST /api/v1/repos/flipova/app/actions/variables/API_URL': [201, undefined] });
  const t = make({ CORRAL_HOST: 'git.example.org', GITEA_TOKEN: 't' }, { request: gt.request });
  const r3 = await t.publish({ host: 'git.example.org', org: 'flipova', repo: 'app' }, rows, 'prod');
  assert.deepEqual(gt.calls[0].body, { data: 's3cret-value' });
  assert.match(r3[0].note, /no deployment environments/);
});

test('listing the namespace on the forge, with the user fallback', async () => {
  const gh = fakeFetch({ 'GET /orgs/ana/repos': [404, {}], 'GET /users/ana/repos': [200, [{ name: 'a', private: true, html_url: 'u' }, { name: 'b', archived: true }]] });
  const f = make({ CORRAL_ORG: 'ana', GITHUB_TOKEN: 't' }, { request: gh.request });
  assert.deepEqual((await f.listRepos(await f.describe())).map(r => r.name + (r.archived ? '*' : '')), ['a', 'b*']);
});

test('conformity follows the conventions of the forge', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'corral-forge-'));
  await fs.mkdir(path.join(dir, '.git'));
  await fs.writeFile(path.join(dir, '.gitlab-ci.yml'), '# corral-pipeline v3 kind:app sha256:00\n');
  await fs.writeFile(path.join(dir, 'renovate.json'), '{}');
  await fs.mkdir(path.join(dir, '.gitlab'));
  await fs.writeFile(path.join(dir, '.gitlab', 'CODEOWNERS'), '* @flipova\n');
  const git = kind => ({ origin: async () => 'x', tracked: async () => [], status: async () => ({ files: [], ahead: 0, behind: 0 }), forge: async () => kind });
  const byId = rows => Object.fromEntries(rows.map(r => [r.id, r.ok]));
  const gl = byId(await conformity.check(dir, git('gitlab')));
  assert.equal(gl.pipeline, true); assert.equal(gl.dependabot, true); assert.equal(gl.codeowners, true);
  assert.equal(byId(await conformity.check(dir, git('github'))).pipeline, false);
  const renovate = await conformity.propose(dir, 'dependabot', { forge: 'forgejo', env: {} });
  assert.equal(renovate.file, 'renovate.json'); assert.ok(renovate.note);
  assert.equal((await conformity.propose(dir, 'dependabot', { forge: 'github', env: {} })).file, '.github/dependabot.yml');
  assert.equal((await conformity.propose(dir, 'codeowners', { forge: 'gitea', env: { CORRAL_OWNER: '@o' } })).file, '.gitea/CODEOWNERS');
  const hook = await conformity.propose(dir, 'guard', { env: {} });
  assert.match(hook.text, /PRIVATE KEY/); assert.match(hook.text, /\.env\.example\) ;;/);
  await fs.rm(dir, { recursive: true, force: true });
});

test('publishing the vault to GitHub by level: repository, environment and Dependabot never mixed', async () => {
  const kp = crypto.generateKeyPairSync('x25519');
  const pk = Buffer.from(kp.publicKey.export({ format: 'jwk' }).x, 'base64url').toString('base64');
  const rows = [
    { key: 'ORG_READ_TOKEN', value: 'tok-value', secret: true, level: 'repository', dependabot: true },
    { key: 'CF_TOKEN', value: 'cf-value', secret: true, level: 'environment' },
    { key: 'CORRAL_RUNS_ON', value: 'ubuntu-latest', secret: false, level: 'repository' },
  ];
  const gh = fakeFetch({
    'GET /repos/flipova/app/actions/secrets/public-key': [200, { key: pk, key_id: 'r1' }],
    'PUT /repos/flipova/app/actions/secrets/ORG_READ_TOKEN': [201, undefined],
    'GET /repos/flipova/app/dependabot/secrets/public-key': [200, { key: pk, key_id: 'd1' }],
    'PUT /repos/flipova/app/dependabot/secrets/ORG_READ_TOKEN': [201, undefined],
    'PUT /repos/flipova/app/environments/production': [200, {}],
    'GET /repos/flipova/app/environments/production/secrets/public-key': [200, { key: pk, key_id: 'e1' }],
    'PUT /repos/flipova/app/environments/production/secrets/CF_TOKEN': [201, undefined],
    'POST /repos/flipova/app/actions/variables': [201, {}],
  });
  const f = make({ GITHUB_TOKEN: 't' }, { request: gh.request });
  const out = await f.publish({ host: 'github.com', org: 'flipova', repo: 'app' }, rows, 'prod');
  assert.deepEqual(out.map(r => r.key + ':' + r.scope), ['ORG_READ_TOKEN:repository', 'ORG_READ_TOKEN:Dependabot', 'CF_TOKEN:production', 'CORRAL_RUNS_ON:repository']);
  assert.equal(gh.calls.find(c => c.key === 'PUT /repos/flipova/app/dependabot/secrets/ORG_READ_TOKEN').body.key_id, 'd1');
  assert.ok(!JSON.stringify(gh.calls).includes('tok-value'));
});

test('CI keys and deletion, whatever the forge: GitHub levels, GitLab scopes, Gitea arrays; the organization never deleted', async () => {
  const seen = [];
  const answer = (routes) => async (url, init) => {
    const u = new URL(url); const key = (init.method || 'GET') + ' ' + u.pathname;
    seen.push(key + u.search);
    const hit = Object.entries(routes).find(([k]) => key === k);
    return { ok: !!hit, status: hit ? 200 : 404, text: async () => (hit ? JSON.stringify(hit[1]) : '{"message":"Not Found"}') };
  };
  const gh = make({ CORRAL_TOKEN: 'x' }, { request: answer({
    'GET /repos/o/r/environments': { environments: [{ name: 'staging' }] },
    'GET /repos/o/r/actions/secrets': { secrets: [{ name: 'TOKEN', updated_at: '2026-01-01' }] },
    'GET /repos/o/r/environments/staging/secrets': { secrets: [{ name: 'TOKEN' }] },
    'GET /repos/o/r/actions/variables': { variables: [{ name: 'MODE', value: 'a' }] },
  }) });
  const k = await gh.ciKeys({ host: 'github.com', org: 'o', repo: 'r' });
  assert.deepEqual(k.keys.map(x => [x.level, x.environment, x.key, x.kind, x.value]).sort(), [['environment', 'staging', 'TOKEN', 'secret', undefined], ['repository', '', 'MODE', 'variable', 'a'], ['repository', '', 'TOKEN', 'secret', undefined]]);
  assert.deepEqual(k.problems, []);
  await assert.rejects(gh.ciRemove({ host: 'github.com', org: 'o', repo: 'r' }, { level: 'organization', key: 'TOKEN' }), /organization/);
  const gl = make({ CORRAL_HOST: 'gitlab.com', CORRAL_TOKEN: 'x' }, { request: answer({ 'GET /api/v4/projects/o%2Fr/variables': [{ key: 'TOKEN', masked: true, environment_scope: 'production' }, { key: 'MODE', value: 'b', environment_scope: '*' }], 'DELETE /api/v4/projects/o%2Fr/variables/TOKEN': {} }) });
  const g = await gl.ciKeys({ host: 'gitlab.com', org: 'o', repo: 'r' });
  assert.deepEqual(g.keys.map(x => [x.level, x.environment, x.key, x.kind]), [['environment', 'production', 'TOKEN', 'secret'], ['repository', '', 'MODE', 'variable']]);
  await gl.ciRemove({ host: 'gitlab.com', org: 'o', repo: 'r' }, { level: 'environment', environment: 'production', key: 'TOKEN' });
  assert.ok(seen.includes('DELETE /api/v4/projects/o%2Fr/variables/TOKEN?filter%5Benvironment_scope%5D=production'));
  const gt = make({ CORRAL_HOST: 'git.example.org', CORRAL_FORGE: 'gitea', CORRAL_TOKEN: 'x' }, { request: answer({ 'GET /api/v1/repos/o/r/actions/secrets': [{ name: 'TOKEN', created_at: '2026-02-02' }], 'GET /api/v1/repos/o/r/actions/variables': [{ name: 'MODE', data: 'c' }] }) });
  const t = await gt.ciKeys({ host: 'git.example.org', org: 'o', repo: 'r' });
  assert.deepEqual(t.keys.map(x => [x.level, x.key, x.kind, x.value]), [['repository', 'TOKEN', 'secret', undefined], ['repository', 'MODE', 'variable', 'c']]);
  await assert.rejects(gt.ciCall({ host: 'git.example.org', org: 'o', repo: 'r' }, '/collaborators'), /Not a CI route/);
});

test('adoption creates empty remotes on GitHub, GitLab and Forgejo, and inspects a repo safely', async () => {
  for (const [host, token, endpoint, orgGet] of [
    ['github.com', 'GITHUB_TOKEN', '/orgs/flipova/repos', null],
    ['gitlab.com', 'GITLAB_TOKEN', '/api/v4/projects', '/api/v4/groups/flipova'],
    ['codeberg.org', 'FORGEJO_TOKEN', '/api/v1/orgs/flipova/repos', null],
  ]) {
    const fake = fakeFetch({ ['POST ' + endpoint]: [201, { name: 'app' }], ...(orgGet ? { ['GET ' + orgGet]: [200, { id: 7 }] } : {}) });
    const f = make({ CORRAL_HOST: host, CORRAL_ORG: 'flipova', [token]: 'test' }, { request: fake.request });
    await f.createRepo(await f.describe(), 'app', { initialize: false });
    const body = fake.calls.find(c => c.key === 'POST ' + endpoint).body;
    assert.equal(orgGet ? body.initialize_with_readme : body.auto_init, false);
  }
  const fake = fakeFetch({ 'GET /repos/flipova/app': [404, { message: 'not found' }], 'GET /repos/flipova/denied': [403, { message: 'denied' }] });
  const f = make({ CORRAL_ORG: 'flipova', GITHUB_TOKEN: 'test' }, { request: fake.request });
  const w = await f.describe();
  assert.equal(await f.lookupRepo(w, 'app'), null);
  await assert.rejects(f.lookupRepo(w, 'denied'), e => e.status === 403);
});
