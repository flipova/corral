'use strict';

const { branchName } = require('./infrastructure.cjs');

function parseOrigin(origin) {
  const scp = /^git@([a-z0-9.-]+):([^?#]+)$/i.exec(origin);
  const url = new URL(scp ? 'ssh://git@' + scp[1] + '/' + scp[2] : origin);
  if (!['https:', 'ssh:'].includes(url.protocol) || url.password || url.search || url.hash ||
      (url.username && (url.protocol !== 'ssh:' || url.username !== 'git'))) {
    throw Error('Use an HTTPS or Git SSH origin without embedded credentials.');
  }
  const parts = url.pathname.replace(/^\//, '').replace(/\/$/, '').replace(/\.git$/, '').split('/');
  if (parts.length < 2 || parts.some(part => !/^(?!\.{1,2}$)[a-zA-Z0-9_.-]+$/.test(part))) {
    throw Error('Origin must include an owner and repository.');
  }
  const repo = parts.pop();
  return { host: url.protocol === 'ssh:' ? url.hostname : url.host, org: parts.join('/'), repo };
}

async function connect(origin, { types = {}, tokenFor = async () => undefined, request = fetch } = {}) {
  const { host, org, repo } = parseOrigin(origin);
  const { createForge } = await import('../services/forge.mjs');
  const type = Object.hasOwn(types, host) ? types[host] : undefined;
  const forge = createForge({ host, org, explicit: type });
  if (forge.id !== 'gitlab' && org.includes('/')) throw Error('Nested groups require a GitLab forge.');
  const token = await tokenFor(host);
  const api = new URL(forge.api);
  const base = '/repos/' + org + '/' + repo;
  const send = async (route, options = {}) => {
    const url = new URL(api.href + route);
    if (url.origin !== api.origin || !url.pathname.startsWith(api.pathname + '/')) {
      throw Error('Invalid API path for ' + host);
    }
    const response = await request(url, {
      method: options.method || 'GET',
      body: options.body,
      headers: {
        Accept: forge.accept,
        ...forge.extraHeaders,
        ...(token ? forge.auth(token) : {}),
        ...(options.body ? { 'Content-Type': 'application/json' } : {}),
      },
      redirect: 'error',
      signal: AbortSignal.timeout(20000),
    });
    if (!response.ok) throw Object.assign(
      Error(forge.label + ' returned HTTP ' + response.status + ' for ' + repo + '.'), { status: response.status });
    if (response.status === 204 || response.status === 205) return null;
    const body = await response.text();
    return body ? JSON.parse(body) : null;
  };
  const call = (path, options) => forge.call(send, base + path, options);
  const list = (path, field) => call(path).then(value => {
    const records = field && !Array.isArray(value) ? value?.[field] : value;
    if (!Array.isArray(records)) throw Error('Unexpected response from ' + forge.label + '.');
    return records;
  });
  const urlOf = value => {
    try {
      const url = new URL(value, forge.web);
      return value && url.origin === new URL(forge.web).origin && !url.username && !url.password ? url.href : undefined;
    } catch { return undefined; }
  };
  const summary = record => ({ title: record.title, number: record.number, status: record.state, url: urlOf(record.html_url) });
  return {
    id: forge.id,
    label: forge.label,
    identity: async () => (await forge.call(send, '/user')).login,
    issues: async () => (await list('/issues?state=open&per_page=30'))
      .filter(record => !record.pull_request).map(summary),
    pullRequests: async () => (await list('/pulls?state=open&per_page=30')).map(summary),
    releases: async () => (await list('/releases?per_page=15')).map(r => ({
      name: r.name, tagName: r.tag_name, isDraft: Boolean(r.draft), url: urlOf(r.html_url),
    })),
    pipelines: async () => (await list('/actions/runs?per_page=15', 'workflow_runs')).map(run => ({
      displayTitle: run.display_title || run.name || 'Pipeline #' + run.id,
      status: run.status, conclusion: run.conclusion, url: urlOf(run.html_url),
    })),
    runners: async () => (await list('/actions/runners?per_page=50', 'runners')).map(runner => ({
      name: runner.name, status: runner.status, id: runner.id, labels: (runner.labels || []).map(label => typeof label === 'string' ? label : label.name), paused: Boolean(runner.paused),
      detail: [runner.os, ...(runner.labels || []).map(label => label.name)].filter(Boolean).join(' · '),
    })),
    approvalApi: async (route, options = {}) => {
      if (route === '/issues' && options.body) {
        return call('/issues', { method: 'POST', body: JSON.stringify(options.body) });
      }
      const match = /^\/issues\/([1-9]\d*)(\/comments\?per_page=100)?$/.exec(route);
      if (!match) throw Error('Invalid approval route.');
      const gitlab = forge.id === 'gitlab';
      const repository = gitlab ? '/projects/' + encodeURIComponent(org + '/' + repo) : base;
      const issuePath = repository + '/issues/' + match[1];
      if (!match[2]) {
        const issue = await send(issuePath);
        if (!gitlab) return issue;
        return { state: issue.state === 'opened' ? 'open' : issue.state, body: issue.description, user: { login: issue.author?.username } };
      }
      const comments = [];
      for (let page = 1; page <= 50; page++) {
        const query = gitlab ? '?per_page=100&page=' : '?limit=50&page=';
        const records = await send(issuePath + (gitlab ? '/notes' : '/comments') + query + page);
        if (!Array.isArray(records)) throw Error('Unexpected approval comments response.');
        comments.push(...records.filter(comment => !comment.system).map(comment => ({
          ...comment,
          user: {
            login: gitlab ? comment.author?.username : comment.user?.login,
            type: (gitlab ? comment.author?.bot : comment.user?.type === 'Bot') ? 'Bot' : 'User',
          },
        })));
        if (records.length < (gitlab ? 100 : 50)) return comments;
      }
      throw Error('The approval issue has too many comments to verify.');
    },
    approvalUrl: number => forge.repoUrl(repo, (forge.id === 'gitlab' ? '-/issues/' : 'issues/') + number),
    projectProtection: async expected => {
      const branch = branchName((await call('')).default_branch);
      if (expected && expected !== branch) throw Error('The default branch changed. Review the protection again.');
      const encoded = encodeURIComponent(branch);
      if (forge.id === 'gitlab') {
        const collection = '/projects/' + encodeURIComponent(org + '/' + repo) + '/protected_branches';
        const protection = await send(collection + '/' + encoded).catch(error => {
          if (error.status === 404) return null;
          throw error;
        });
        if (!expected) return { branch, rules: protection ? ['Protected', protection.allow_force_push ? 'Force push allowed' : 'Force push disabled'] : [] };
        if (protection?.allow_force_push === false) return { branch, changed: false };
        if (protection) await send(collection + '/' + encoded, {
          method: 'PATCH', body: JSON.stringify({ allow_force_push: false }),
        });
        else {
          const info = await call('/branches/' + encoded);
          if (info.protected) throw Error('This branch is already covered by another protection. Review the rule in GitLab.');
          await send(collection, {
            method: 'POST', body: JSON.stringify({ name: branch, allow_force_push: false, push_access_level: 0, merge_access_level: 40 }),
          });
        }
        return { branch, changed: true };
      }
      if (!['gitea', 'forgejo'].includes(forge.id)) throw Error('Use the forge settings for branch protection.');
      const info = await call('/branches/' + encoded);
      if (!expected) return { branch, rules: info.protected ? ['Protected'] : [] };
      if (info.protected) throw Error('An existing rule covers this branch. Review it in the forge.');
      await call('/branch_protections', { method: 'POST', body: JSON.stringify({
        branch_name: branch, rule_name: branch, enable_push: false, enable_force_push: false, enable_deletion: false,
      }) });
      return { branch, changed: true };
    },
    routingApi: (route, options) => {
      if (!['gitea', 'forgejo'].includes(forge.id)) throw Error('This forge uses runner tags configured in its pipeline.');
      if (route !== '/actions/variables/CORRAL_RUNS_ON') throw Error('Invalid runner variable.');
      return send(base + route, options);
    },
    gitlabSharedRunnerRouting: async enabled => {
      if (forge.id !== 'gitlab') throw Error('Shared runner routing requires GitLab.');
      const resource = '/projects/' + encodeURIComponent(org + '/' + repo);
      if (enabled === undefined) {
        const project = await send(resource);
        if (typeof project.shared_runners_enabled !== 'boolean') throw Error('GitLab did not report shared runner routing.');
        return project.shared_runners_enabled;
      }
      if (typeof enabled !== 'boolean') throw Error('Invalid shared runner routing value.');
      await send(resource, { method: 'PUT', body: JSON.stringify({ shared_runners_enabled: enabled }) });
      return enabled;
    },
    gitlabProjectRunners: async () => {
      if (forge.id !== 'gitlab') throw Error('Project runner eligibility requires GitLab.');
      const resource = '/projects/' + encodeURIComponent(org + '/' + repo) + '/runners';
      const runners = [];
      for (let page = 1; page <= 50; page++) {
        const batch = await send(resource + '?per_page=100&page=' + page);
        if (!Array.isArray(batch)) throw Error('Unexpected GitLab runner response.');
        runners.push(...batch.filter(runner => runner.runner_type === 'project_type' && runner.paused === false)
          .map(runner => ({ status: runner.status, labels: ['self-hosted'] })));
        if (batch.length < 100) return runners;
      }
      throw Error('Too many GitLab runners to verify the repository status.');
    },
    setGitlabRunnerPaused: async (id, paused) => {
      if (forge.id !== 'gitlab' || !Number.isSafeInteger(id) || id < 1 || typeof paused !== 'boolean') {
        throw Error('Invalid GitLab runner.');
      }
      const project = await call('');
      if (!Number.isSafeInteger(project.id) || project.id < 1) throw Error('GitLab did not return a project ID.');
      const resource = '/runners/' + id;
      const runner = await send(resource);
      if (runner.runner_type !== 'project_type' || !Array.isArray(runner.projects) ||
          runner.projects.length !== 1 || runner.projects[0].id !== project.id) {
        throw Error('Only runners assigned exclusively to this GitLab project can be changed here.');
      }
      if (runner.paused !== paused) await send(resource, { method: 'PUT', body: JSON.stringify({ paused }) });
    },
    repositorySettings: () => call(''),
    collaborators: () => list('/collaborators?per_page=50'),
    updateDescription: description => call('', { method: 'PATCH', body: JSON.stringify({ description }) }),
    createLabel: (name, color) => call('/labels', { method: 'POST', body: JSON.stringify({ name, color }) }),
    setCollaborator: (login, access) => {
      if (!/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,99}$/.test(login) || !['read', 'write'].includes(access)) {
        throw Error('Invalid collaborator or access level.');
      }
      const permission = forge.id === 'gitlab' || forge.id === 'github'
        ? (access === 'read' ? 'pull' : 'push') : access;
      return call('/collaborators/' + encodeURIComponent(login), {
        method: 'PUT', body: JSON.stringify({ permission }),
      });
    },
    openReview: async (head, title) => {
      const repository = await call('');
      if (!repository?.default_branch || repository.default_branch === head) {
        throw Error('Create and publish a work branch before opening a review.');
      }
      const query = new URLSearchParams({ state: 'open', head, base: repository.default_branch, per_page: '30' });
      const open = await list('/pulls?' + query);
      const existing = open.find(item => (item.head?.ref ?? item.source_branch) === head
        && (item.base?.ref ?? item.target_branch) === repository.default_branch);
      if (existing) return urlOf(existing.html_url);
      const review = await call('/pulls', {
        method: 'POST', body: JSON.stringify({ head, base: repository.default_branch, title }),
      });
      return urlOf(review.html_url);
    },
    createIssue: (title, body) => call('/issues', { method: 'POST', body: JSON.stringify({ title, body }) }),
    dispatch: ref => call('/actions/workflows/1/dispatches', { method: 'POST', body: JSON.stringify({ ref }) }),
  };
}

module.exports = { parseOrigin, connect };
