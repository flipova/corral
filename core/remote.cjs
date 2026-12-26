'use strict';

const { CHANNELS, branchName } = require('./infrastructure.cjs');
const { splitTag } = require('./project.cjs');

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

async function connect(origin, { types = {}, apiUrl = '', tokenFor = async () => undefined, request = fetch } = {}) {
  const { host, org, repo } = parseOrigin(origin);
  const { createForge } = await import('../services/forge.mjs');
  const type = Object.hasOwn(types, host) ? types[host] : undefined;
  const forge = createForge({ host, org, explicit: type, apiUrl });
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
      // a log is served from the storage of the forge
      redirect: options.text && forge.id !== 'gitlab' ? 'follow' : 'error',
      signal: AbortSignal.timeout(20000),
    });
    if (!response.ok) {
      const text = await Promise.resolve(response.text?.()).catch(() => '');
      let detail = '';
      try { const j = JSON.parse(text); detail = j.message || j.error || ''; if (typeof detail !== 'string') detail = JSON.stringify(detail); } catch { /* not JSON */ }
      throw Object.assign(Error(forge.label + ' returned HTTP ' + response.status + ' for ' + repo + '.' + (detail ? ' ' + String(detail).slice(0, 200) : '')), { status: response.status, detail });
    }
    if (response.status === 204 || response.status === 205) return null;
    const body = await response.text();
    if (options.text) return body;
    return body ? JSON.parse(body) : null;
  };
  const call = (path, options) => forge.call(send, base + path, options);
  /** GitHub-shaped calls with a plain body and pages, as the GitHub client of the engine: every forge answers through its adapter. */
  const repositoryApi = async (route = '', { method, body, paginate } = {}) => {
    const init = { ...(method || body ? { method: method || 'POST' } : {}), ...(body ? { body: JSON.stringify(body) } : {}) };
    if (!paginate) return call(route, init);
    const all = [];
    for (let page = 1; page <= 20; page++) {
      const rows = await call(route + (route.includes('?') ? '&' : '?') + 'page=' + page, init);
      all.push(...rows);
      if (rows.length < 50) break;
    }
    return all;
  };
  const gitea = forge.id === 'gitea' || forge.id === 'forgejo';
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
      databaseId: run.id, displayTitle: run.display_title || run.name || 'Pipeline #' + run.id,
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
    routingApi: async (route, options = {}) => {
      if (forge.id === 'gitlab') throw Error('This forge uses runner tags configured in its pipeline.');
      if (route !== '/actions/variables/CORRAL_RUNS_ON') throw Error('Invalid runner variable.');
      const { body, method } = options;
      // Gitea and Forgejo give the value of a variable in `data`
      if (!method) return send(base + route).then(variable => ({ ...variable, value: variable?.value ?? variable?.data }));
      if (method !== 'PUT' || forge.id !== 'github') return send(base + route, { ...options, ...(body ? { body: JSON.stringify(body) } : {}) });
      // GitHub Enterprise: a variable is changed (PATCH) or created on the collection
      const value = JSON.stringify({ name: 'CORRAL_RUNS_ON', value: body.value });
      try { return await send(base + route, { method: 'PATCH', body: value }); } catch (error) {
        if (error.status !== 404) throw error;
        return send(base + '/actions/variables', { method: 'POST', body: value });
      }
    },
    host, org, repo, repositoryApi,
    protectChannels: async (expected, reviews) => {
      const branch = branchName((await call('')).default_branch);
      if (branch !== expected) throw Error('The default branch changed. Review the protection again.');
      const created = [];
      const branches = [...new Set([branch, ...CHANNELS])];
      const tags = ['v*', '@*'];
      if (gitea) {
        const rules = new Set((await call('/branch_protections')).map(rule => rule.rule_name || rule.branch_name));
        for (const name of branches.filter(name => !rules.has(name))) {
          await send(base + '/branch_protections', { method: 'POST', body: JSON.stringify({
            branch_name: name, rule_name: name, enable_push: false, enable_force_push: false, required_approvals: reviews, dismiss_stale_approvals: true,
          }) });
          created.push(name);
        }
        const covered = new Set((await call('/protected-tags')).map(tag => tag.name_pattern || tag.name));
        for (const name of tags.filter(name => !covered.has(name))) {
          await call('/protected-tags', { method: 'POST', body: JSON.stringify({ name }) });
          created.push('tag ' + name);
        }
        return { created, notes: [] };
      }
      if (forge.id !== 'gitlab') throw Error('Use the rulesets of GitHub.');
      const project = '/projects/' + encodeURIComponent(org + '/' + repo);
      const rules = new Set((await send(project + '/protected_branches?per_page=100')).map(rule => rule.name));
      for (const name of branches.filter(name => !rules.has(name))) {
        await send(project + '/protected_branches', { method: 'POST', body: JSON.stringify({ name, allow_force_push: false, push_access_level: 0, merge_access_level: 40 }) });
        created.push(name);
      }
      const covered = new Set((await send(project + '/protected_tags?per_page=100')).map(tag => tag.name));
      for (const name of tags.filter(name => !covered.has(name))) {
        await send(project + '/protected_tags', { method: 'POST', body: JSON.stringify({ name, create_access_level: 40 }) });
        created.push('tag ' + name);
      }
      // the number of approvals is a paid feature of GitLab: asked for, and said when the plan refuses it
      const notes = [];
      if (reviews > 0) {
        await send(project + '/approval_rules', { method: 'POST', body: JSON.stringify({ name: 'Corral reviews', approvals_required: reviews, rule_type: 'any_approver' }) })
          .then(() => created.push(reviews + ' approvals'), error => notes.push('Required approvals not set: ' + (error.status === 403 || error.status === 404 ? 'the plan of this GitLab has no approval rules' : error.message)));
      }
      return { created, notes };
    },
    /** The release of a tag that exists: reused, or created (a draft where the forge has drafts). */
    release: async (tag, notes, { mustExist = false } = {}) => {
      const parts = splitTag(tag);
      if (!parts) throw Error('Use a release tag: SemVer, with an optional prefix (v1.2.0, app@1.2.0).');
      const found = await call('/releases/tags/' + encodeURIComponent(tag)).catch(error => { if (error.status === 404 || error.status === 403) return null; throw error; });
      if (found) return { url: urlOf(found.html_url), created: false, draft: Boolean(found.draft) };
      const drafts = gitea ? (await list('/releases?per_page=50')).find(item => item.tag_name === tag) : null;
      if (drafts) return { url: urlOf(drafts.html_url), created: false, draft: Boolean(drafts.draft) };
      if (mustExist && !(await repositoryApi('/tags?per_page=50', { paginate: true })).some(item => item.name === tag)) throw Error('The tag does not exist on origin.');
      const target = (await call('')).default_branch;
      const made = await call('/releases', { method: 'POST', body: JSON.stringify({ tag_name: tag, name: tag, body: notes, draft: forge.id !== 'gitlab', prerelease: Boolean(parts.pre), ...(mustExist ? {} : { target_commitish: target }) }) });
      return { url: urlOf(made.html_url), created: true, draft: Boolean(made.draft) };
    },
    publishRelease: async tag => {
      const draft = (await list('/releases?per_page=50')).find(item => item.tag_name === tag && item.draft);
      if (!draft) throw Error('Choose an existing draft release.');
      await call('/releases/' + draft.id, { method: 'PATCH', body: JSON.stringify({ draft: false }) });
    },
    workflowDirs: forge.id === 'github' ? ['.github/workflows'] : ['.' + forge.id + '/workflows', '.gitea/workflows', '.github/workflows'],
    /** The pull requests of one branch, with the fields `gh` gives (prepareDelivery in core/git.cjs). */
    delivery: (branch, base_) => {
      const project = '/projects/' + encodeURIComponent(org + '/' + repo);
      const checks = async sha => ((await call('/commits/' + sha + '/check-runs?per_page=100'))?.check_runs || [])
        .map(c => ({ status: String(c.status).toUpperCase(), conclusion: String(c.conclusion || '').toUpperCase() }));
      const DETAILED = { mergeable: 'CLEAN', conflict: 'DIRTY', broken_status: 'DIRTY', need_rebase: 'BEHIND', draft_status: 'DRAFT' };
      const shape = r => forge.id === 'gitlab' ? {
        number: r.iid, url: urlOf(r.web_url), state: { opened: 'OPEN', merged: 'MERGED' }[r.state] || 'CLOSED', headRefOid: r.sha,
        headRefName: r.source_branch, baseRefName: r.target_branch, isCrossRepository: r.source_project_id !== r.target_project_id,
        mergeStateStatus: DETAILED[r.detailed_merge_status] || (r.detailed_merge_status ? 'UNKNOWN' : r.merge_status === 'can_be_merged' ? 'CLEAN' : r.merge_status === 'cannot_be_merged' ? 'DIRTY' : 'UNKNOWN'),
        reviewDecision: r.detailed_merge_status === 'not_approved' ? 'REVIEW_REQUIRED' : r.detailed_merge_status === 'requested_changes' ? 'CHANGES_REQUESTED' : '',
      } : {
        number: r.number, url: urlOf(r.html_url), state: r.merged || r.merged_at ? 'MERGED' : String(r.state).toUpperCase(), headRefOid: r.head?.sha,
        headRefName: r.head?.ref, baseRefName: r.base?.ref, isCrossRepository: !!r.head?.repo && !!r.base?.repo && r.head.repo.full_name !== r.base.repo.full_name,
        mergeStateStatus: r.draft ? 'DRAFT' : r.mergeable_state === 'dirty' ? 'DIRTY' : r.mergeable_state === 'behind' ? 'BEHIND' : r.mergeable && !['blocked', 'unstable'].includes(r.mergeable_state) ? 'CLEAN' : 'UNKNOWN',
        reviewDecision: '',
      };
      return {
        list: async state => {
          const rows = forge.id === 'gitlab'
            ? await send(project + '/merge_requests?per_page=50&state=' + (state === 'merged' ? 'merged' : 'opened') + '&source_branch=' + encodeURIComponent(branch) + '&target_branch=' + encodeURIComponent(base_))
            : await list('/pulls?state=' + (state === 'merged' ? 'closed' : 'open') + '&per_page=50' + (forge.id === 'github' ? '&head=' + encodeURIComponent(org + ':' + branch) : ''));
          return rows.map(shape).filter(p => p.headRefName === branch && p.baseRefName === base_ && p.state === (state === 'merged' ? 'MERGED' : 'OPEN'));
        },
        create: title => call('/pulls', { method: 'POST', body: JSON.stringify({ head: branch, base: base_, title }) }),
        view: async number => {
          const pr = shape(forge.id === 'gitlab' ? await send(project + '/merge_requests/' + number) : await call('/pulls/' + number));
          return { ...pr, statusCheckRollup: await checks(pr.headRefOid) };
        },
        merge: (number, sha) => call('/pulls/' + number + '/merge', { method: 'PUT', body: JSON.stringify({ merge_method: 'merge', sha }) }),
      };
    },
    /** The log of the jobs that failed in a run, as text. */
    pipelineLog: async id => {
      const jobs = (await call('/actions/runs/' + id + '/jobs?per_page=50')).jobs.filter(job => job.conclusion === 'failure');
      const parts = [];
      for (const job of jobs.slice(0, 5)) {
        const route = forge.id === 'gitlab' ? '/projects/' + encodeURIComponent(org + '/' + repo) + '/jobs/' + job.id + '/trace' : base + '/actions/jobs/' + job.id + '/logs';
        parts.push('=== ' + job.name + '\n' + await send(route, { text: true }));
      }
      return parts.join('\n\n') || 'No failed job in this run.';
    },
    /** What protects the repository and who works on it: the “collaboration” view. */
    collaboration: async () => {
      const branches = await repositoryApi('/branches?per_page=50').then(rows => rows.filter(b => b.protected).map(b => ({ name: b.name, detail: 'Protected branch' })), error => [{ name: 'Branches', detail: error.message }]);
      const tags = forge.id === 'github' ? [] : await call('/protected-tags').then(rows => rows.map(t => ({ name: t.name_pattern || t.name, detail: 'Protected tags' })), () => []);
      const people = await list('/collaborators?per_page=50').then(rows => rows.map(p => ({ name: p.login, detail: 'Collaborator' })), error => [{ name: 'Collaborators', detail: error.message }]);
      return [...branches, ...tags, ...people];
    },
    workflows: async () => list('/actions/workflows?per_page=50', 'workflows'),
    runnerToken: async () => {
      const made = await call('/actions/runners/registration-token', { method: 'POST', body: '{}' });
      if (!made?.token) throw Error(forge.label + ' did not return a registration token.');
      return made.token;
    },
    /** Forgejo 15 and later: { uuid, token }, null on an older one (a registration token then). */
    registerForgejoRunner: async name => {
      try { return await call('/actions/runners', { method: 'POST', body: JSON.stringify({ name, description: 'Installed by Corral' }) }); }
      catch (error) { if (error.status === 404 || error.status === 405) return null; throw error; }
    },
    removeRunner: id => {
      if (!Number.isSafeInteger(id) || id < 1) throw Error('Invalid runner ID.');
      return call('/actions/runners/' + id, { method: 'DELETE' });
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
    openReview: async (head, title, into) => {
      const repository = await call('');
      const base = into || repository?.default_branch;
      if (!base || base === head) throw Error('Choose a source branch different from the destination.');
      const query = new URLSearchParams({ state: 'open', head, base, per_page: '30' });
      const open = await list('/pulls?' + query);
      const existing = open.find(item => (item.head?.ref ?? item.source_branch) === head
        && (item.base?.ref ?? item.target_branch) === base);
      if (existing) return urlOf(existing.html_url);
      const review = await call('/pulls', {
        method: 'POST', body: JSON.stringify({ head, base, title }),
      });
      return urlOf(review.html_url);
    },
    createIssue: (title, body) => call('/issues', { method: 'POST', body: JSON.stringify({ title, body }) }),
    dispatch: (ref, workflow = 'release.yml') => call('/actions/workflows/' + encodeURIComponent(workflow) + '/dispatches', { method: 'POST', body: JSON.stringify({ ref }) }),
  };
}

module.exports = { parseOrigin, connect };
