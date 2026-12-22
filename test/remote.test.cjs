const test = require('node:test');
const assert = require('node:assert/strict');
const { connect, parseOrigin } = require('../core/remote.cjs');

const reply = value => new Response(JSON.stringify(value));

test('parses nested GitLab groups and rejects credentials in origin', () => {
  assert.deepEqual(parseOrigin('git@gitlab.example.net:group/subgroup/project.git'), {
    host: 'gitlab.example.net', org: 'group/subgroup', repo: 'project',
  });
  assert.throws(() => parseOrigin('https://user:token@example.net/team/project')); // pragma: allowlist secret (test data)
  assert.throws(() => parseOrigin('file:///team/project'));
});

test('scopes GitLab reads and pipeline dispatch to the origin and binds token to its host', async () => {
  const calls = [];
  const forge = await connect('https://forge.example.net/group/sub/project.git', {
    types: { 'forge.example.net': 'gitlab' },
    tokenFor: async host => {
      assert.equal(host, 'forge.example.net');
      return 'fixture-token';
    },
    request: async (url, init) => {
      calls.push({ url, init });
      return url.pathname.endsWith('/issues') ? reply([{
        title: 'Test issue', iid: 42, state: 'opened', web_url: 'https://forge.example.net/group/sub/project/-/issues/42',
      }]) : reply({});
    },
  });
  assert.equal((await forge.issues())[0].number, 42);
  await forge.dispatch('feature/preview');
  assert.match(calls[0].url.pathname, /\/api\/v4\/projects\/group%2Fsub%2Fproject\/issues$/i);
  assert.equal(calls[0].init.headers['PRIVATE-TOKEN'], 'fixture-token');
  assert.equal(calls[0].init.redirect, 'error');
  assert.equal(calls[1].init.method, 'POST');
  assert.deepEqual(JSON.parse(calls[1].init.body), { ref: 'feature/preview', variables: [] });
});

for (const host of ['gitea.example.net', 'codeberg.org']) {
  test('normalizes pull requests and excludes links on other hosts for ' + host, async () => {
    const forge = await connect('https://' + host + '/team/project.git', {
      request: async url => {
        assert.equal(url.pathname, '/api/v1/repos/team/project/pulls');
        return reply([{ title: 'Fixture', number: 12, html_url: 'https://elsewhere.example/pull/12' }]);
      },
    });
    assert.equal(forge.id, host === 'codeberg.org' ? 'forgejo' : 'gitea');
    assert.deepEqual((await forge.pullRequests())[0], { title: 'Fixture', number: 12, status: undefined, url: undefined });
  });
}

test('opens a GitLab merge request against the actual remote default branch', async () => {
  const calls = [];
  const forge = await connect('https://gitlab.example.net/group/project.git', {
    request: async (url, init) => {
      calls.push({ url, init });
      if (url.pathname.endsWith('/merge_requests') && init.method === 'POST') {
        return reply({ iid: 42, web_url: 'https://gitlab.example.net/group/project/-/merge_requests/42' });
      }
      return url.pathname.endsWith('/merge_requests') ? reply([]) : reply({ default_branch: 'trunk' });
    },
  });
  assert.equal(await forge.openReview('feat/example', 'Example change'),
    'https://gitlab.example.net/group/project/-/merge_requests/42');
  assert.equal(calls[1].url.searchParams.get('target_branch'), 'trunk');
  assert.deepEqual(JSON.parse(calls[2].init.body), {
    source_branch: 'feat/example', target_branch: 'trunk', title: 'Example change',
  });
});

test('scopes GitLab project administration and translates label colors', async () => {
  const calls = [];
  const forge = await connect('https://gitlab.example.net/group/project.git', {
    request: async (url, init) => { calls.push({ url, init }); return reply({}); },
  });
  await forge.updateDescription('Example project');
  await forge.createLabel('Enhancement', '0052cc');
  assert.match(calls[0].url.pathname, /projects\/group%2Fproject$/);
  assert.equal(calls[0].init.method, 'PUT');
  assert.deepEqual(JSON.parse(calls[0].init.body), { description: 'Example project' });
  assert.match(calls[1].url.pathname, /projects\/group%2Fproject\/labels$/);
  assert.equal(JSON.parse(calls[1].init.body).color, '#0052cc');
});

test('updates a GitLab member when adding that member reports a conflict', async () => {
  const calls = [];
  const forge = await connect('https://gitlab.example.net/group/project.git', {
    request: async (url, init) => {
      calls.push({ url, init });
      if (url.pathname.endsWith('/users')) return reply([{ id: 8 }]);
      if (init.method === 'POST') return new Response(null, { status: 409 });
      return reply({});
    },
  });
  await forge.setCollaborator('teammate', 'write');
  assert.match(calls[2].url.pathname, /projects\/group%2Fproject\/members\/8$/);
  assert.equal(calls[2].init.method, 'PUT');
  assert.equal(JSON.parse(calls[2].init.body).access_level, 30);
});

test('normalizes GitLab approval issue authors and non-system notes', async () => {
  const forge = await connect('https://gitlab.example.net/group/project.git', {
    request: async url => url.pathname.endsWith('/notes') ? reply([
      { body: 'automatic', system: true },
      { body: 'Corral approval', author: { username: 'admin' } },
    ]) : reply({ state: 'opened', description: 'request', author: { username: 'requester' } }),
  });
  assert.equal((await forge.approvalApi('/issues/1')).user.login, 'requester');
  assert.deepEqual((await forge.approvalApi('/issues/1/comments?per_page=100')).map(note => note.user),
    [{ login: 'admin', type: 'User' }]);
  assert.equal(forge.approvalUrl(1), 'https://gitlab.example.net/group/project/-/issues/1');
});

test('tightens an existing GitLab rule without replacing its push and merge permissions', async () => {
  const calls = [];
  const forge = await connect('https://gitlab.example.net/group/project.git', {
    request: async (url, init) => {
      calls.push({ url, init });
      return url.pathname.includes('/protected_branches/') ? reply({ allow_force_push: true }) : reply({ default_branch: 'trunk' });
    },
  });
  await forge.projectProtection('trunk');
  const write = calls.at(-1);
  assert.match(write.url.pathname, /projects\/group%2Fproject\/protected_branches\/trunk$/);
  assert.equal(write.init.method, 'PATCH');
  assert.deepEqual(JSON.parse(write.init.body), { allow_force_push: false });
});

test('pauses only GitLab runners assigned exclusively to the selected project', async () => {
  let projects = [{ id: 28 }, { id: 30 }];
  const writes = [];
  const forge = await connect('https://gitlab.example.net/group/project.git', {
    request: async (url, init) => {
      if (init.method === 'PUT') writes.push(JSON.parse(init.body));
      return url.pathname.endsWith('/runners/8') ? reply({ runner_type: 'project_type', projects, paused: false }) : reply({ id: 28 });
    },
  });
  await assert.rejects(forge.setGitlabRunnerPaused(8, true), /assigned exclusively/);
  assert.deepEqual(writes, []);
  projects = [{ id: 28 }];
  await forge.setGitlabRunnerPaused(8, true);
  assert.deepEqual(writes, [{ paused: true }]);
});

test('GitLab fallback considers only unpaused project runners and toggles only shared runner access', async () => {
  const calls = [];
  const forge = await connect('https://gitlab.example.net/group/project.git', {
    request: async (url, init) => {
      calls.push({ url, init });
      return url.pathname.endsWith('/runners') ? reply([
        { runner_type: 'instance_type', paused: false, status: 'online' },
        { runner_type: 'project_type', paused: true, status: 'online' },
        { runner_type: 'project_type', paused: false, status: 'offline' },
      ]) : reply({ shared_runners_enabled: false });
    },
  });
  assert.equal(await forge.gitlabSharedRunnerRouting(), false);
  assert.deepEqual(await forge.gitlabProjectRunners(), [{ status: 'offline', labels: ['self-hosted'] }]);
  await forge.gitlabSharedRunnerRouting(true);
  assert.equal(calls.at(-1).init.method, 'PUT');
  assert.deepEqual(JSON.parse(calls.at(-1).init.body), { shared_runners_enabled: true });
});
