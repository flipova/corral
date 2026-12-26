/**
 * The git forge behind corral: GitHub, GitLab, Gitea / Forgejo, one interface.
 *
 * The commands speak ONE dialect (the GitHub REST shape: `/repos/<org>/<repo>/pulls`…).
 * An adapter turns that into the forge's own API and the answer back into the common shape:
 *   - github  : identity (the dialect is GitHub's)
 *   - gitea   : Gitea / Forgejo expose a GitHub-compatible API; a few routes are translated
 *   - gitlab  : the v4 API, translated route by route (see GITLAB_ROUTES)
 * What a forge cannot do is declared in `caps`; calling it anyway fails with a readable
 * "not available on <forge>" error (status 403, which the commands already treat as
 * "feature unavailable") instead of a mysterious 404.
 *
 * This module imports nothing from the rest of corral: it is a pure function of
 * { host, org } and an injected `send`, which makes it testable against a mock server.
 */
const enc = encodeURIComponent;
/** An Error carrying the HTTP status the commands look at (404 = not there, 403 = not available). */
const httpError = (message, status) => Object.assign(new Error(message), { status });
const b64 = (s) => Buffer.from(s, 'utf8').toString('base64');
/** Error raised when a forge lacks a feature. `status` 403: callers already read it as "unavailable". */
export class ForgeUnsupported extends Error {
    status = 403;
    unsupported = true;
    constructor(forge, what, hint) {
        super(`not available on ${forge}: ${what}${hint ? `, ${hint}` : ''}`);
        this.name = 'ForgeUnsupported';
    }
}
/** Features, by forge. Names are used by `corral forge` and by `requireCap`. */
export const CAPABILITIES = {
    rulesets: 'repository rulesets',
    branchProtection: 'branch protection',
    pullRequests: 'pull / merge requests',
    releases: 'releases',
    contents: 'files through the API (commit without a clone)',
    refUpdate: 'moving a branch through the API',
    gitData: 'low-level git data API (trees, commits, annotated tags)',
    ciRuns: 'CI runs (list, dispatch)',
    ciVariables: 'CI variables',
    workflows: 'GitHub-Actions-style workflow files',
    securityAlerts: 'dependency / code / secret alerts',
    dependencyUpdates: 'automated dependency updates (Dependabot)',
    autolinks: 'issue-tracker autolinks',
    pages: 'static site hosting',
    environments: 'deployment environments',
    teams: 'teams / group permissions',
    webhooks: 'webhooks',
    billing: 'usage billing',
    runners: 'self-hosted runners',
};
const ALL = Object.keys(CAPABILITIES);
const without = (...names) => new Set(ALL.filter((c) => !names.includes(c)));
const stateMap = { opened: 'open', closed: 'closed', merged: 'closed', locked: 'closed' };
// ============================================================================ the common shape
/**
 * What every forge is, whatever its API: how to reach it (`web`, `api`, `auth`), what it can do (`caps`), where it keeps its files
 * (`metaDir`, `workflowsDir`), and `call`, the translation of the GitHub-shaped request the commands speak into its own.
 */
export class Forge {
    host;
    org;
    runnerLabel = 'self-hosted';
    web;
    /** API base; the only mutable field (CORRAL_API_URL overrides it). */
    api;
    constructor(host, org, api) {
        this.host = host;
        this.org = org;
        this.web = `https://${host}`;
        this.api = api;
    }
    supports(cap) { return this.caps.has(cap); }
    /** Web URL of a repository (or of a path inside it). */
    repoUrl(repo, sub = '') { return `${this.web}/${this.org}/${repo}${sub ? `/${sub}` : ''}`; }
    issuesUrl(repo) { return this.repoUrl(repo, this.id === 'gitlab' ? '-/issues' : 'issues'); }
    cloneUrl(repo) { return `${this.web}/${this.org}/${repo}.git`; }
    /** Throws a readable error when the forge lacks the capability. */
    require(cap, hint) {
        if (!this.caps.has(cap))
            throw new ForgeUnsupported(this.label, CAPABILITIES[cap] ?? cap, hint);
    }
}
// ============================================================================ GitHub
export class GitHubForge extends Forge {
    id = 'github';
    label = 'GitHub';
    accept = 'application/vnd.github+json';
    extraHeaders = { 'X-GitHub-Api-Version': '2022-11-28' };
    caps = new Set(ALL);
    metaDir = '.github';
    workflowsDir = '.github/workflows';
    registry;
    tokenEnv = ['GITHUB_TOKEN', 'GH_TOKEN'];
    cli = 'gh';
    constructor(host, org) {
        super(host, org, host === 'github.com' ? 'https://api.github.com' : `https://${host}/api/v3`);
        this.registry = host === 'github.com' ? 'ghcr.io' : host;
    }
    auth(t) { return { Authorization: `Bearer ${t}` }; }
    call(send, path, init) { return send(path, init); }
}
// ============================================================================ Gitea / Forgejo
/** A status of Gitea / Forgejo Actions, in GitHub's two words. */
const GT_DONE = { success: 'success', failure: 'failure', error: 'failure', cancelled: 'cancelled', canceled: 'cancelled', skipped: 'skipped', warning: 'success' };
const gtState = (status) => (status in GT_DONE ? { status: 'completed', conclusion: GT_DONE[status] } : { status: ['running', 'in_progress'].includes(status) ? 'in_progress' : status === 'completed' ? 'completed' : 'queued', conclusion: null });
/** A Forgejo run (its own shape) or a Gitea one (GitHub's, a few fields apart), as a GitHub run. */
const gtRun = (x) => {
    const path = x.path ?? x.workflow_id ?? '';
    const file = String(path).split('@')[0].split('/').pop();
    const own = x.commit_sha !== undefined || x.prettyref !== undefined;
    const state = own || !x.conclusion ? gtState(x.status) : { status: x.status, conclusion: GT_DONE[x.conclusion] ?? x.conclusion };
    // a date that never happened is written 1970 or 0001
    const date = (d) => (d && !/^(1970|0001)/.test(d) ? d : null);
    return {
        ...(own ? {} : x),
        id: x.id, name: file.replace(/\.ya?ml$/, '') || 'pipeline', path, display_title: x.display_title ?? x.title ?? '',
        ...state,
        event: x.event ?? x.trigger_event, head_branch: x.head_branch ?? x.prettyref, head_sha: x.head_sha ?? x.commit_sha,
        run_number: x.run_number ?? x.index_in_repo, html_url: x.html_url ?? x.url,
        created_at: date(x.created_at ?? x.created ?? x.started_at), run_started_at: date(x.run_started_at ?? x.started_at ?? x.started),
        updated_at: date(x.updated_at ?? x.updated ?? x.completed_at) ?? date(x.created ?? x.started_at),
        triggering_actor: { login: (x.triggering_actor ?? x.trigger_actor ?? x.trigger_user ?? x.actor)?.login },
    };
};
const gtJob = (x) => ({ ...x, ...(x.conclusion ? { status: x.status, conclusion: GT_DONE[x.conclusion] ?? x.conclusion } : gtState(x.status)), steps: (x.steps ?? []).map((t) => ({ ...t, ...(t.conclusion ? {} : gtState(t.status)) })) });
const gtRunner = (x) => ({ ...x, status: x.status === 'offline' ? 'offline' : 'online', busy: x.busy ?? x.status === 'active', paused: Boolean(x.disabled), labels: (x.labels ?? []).map((l) => (typeof l === 'string' ? { name: l } : l)) });
/** The statuses of a commit as GitHub check runs: what a pull request waits for, on the forges without check runs. */
const checksOf = (list) => (list ?? []).map((x) => {
    const st = x.status ?? x.state;
    const done = { success: 'success', failure: 'failure', failed: 'failure', error: 'failure', canceled: 'cancelled', skipped: 'skipped', manual: 'neutral', warning: 'neutral' }[st];
    return { id: x.id, name: x.context ?? x.name, status: done ? 'completed' : st === 'running' ? 'in_progress' : 'queued', conclusion: done ?? null, html_url: x.target_url ?? null, started_at: x.created_at ?? null, completed_at: x.updated_at ?? x.finished_at ?? null };
});
export class GiteaForge extends Forge {
    id;
    label;
    accept = 'application/json';
    extraHeaders = {};
    caps = without('rulesets', 'refUpdate', 'gitData', 'securityAlerts', 'dependencyUpdates', 'autolinks', 'pages', 'environments', 'billing');
    metaDir = '.gitea';
    workflowsDir;
    registry;
    tokenEnv = ['GITEA_TOKEN', 'FORGEJO_TOKEN'];
    cli = 'tea';
    constructor(host, org, kind = 'gitea') {
        super(host, org, `https://${host}/api/v1`);
        this.id = kind;
        this.label = kind === 'forgejo' ? 'Forgejo' : 'Gitea';
        this.workflowsDir = kind === 'forgejo' ? '.forgejo/workflows' : '.gitea/workflows';
        this.registry = host;
    }
    auth(t) { return { Authorization: `token ${t}` }; }
    async call(send, path, init = {}) {
        const unsupported = (what, hint) => { throw new ForgeUnsupported(this.label, what, hint); };
        const method = (init.method ?? 'GET').toUpperCase();
        const [pathname, query = ''] = path.split('?');
        const body = init.body ? JSON.parse(init.body) : undefined;
        const J = (o) => JSON.stringify(o);
        const forgejo = this.id === 'forgejo';
        // a page has at most 50 entries, asked with `limit`: GitHub's `per_page` is not read
        const q = new URLSearchParams(query);
        if (q.has('per_page')) {
            q.set('limit', String(Math.min(50, Number(q.get('per_page')) || 30)));
            q.delete('per_page');
        }
        const qs = queryString(q);
        path = pathname + qs;
        const repo = pathname.match(/^(\/repos\/.+?\/[^/]+)(\/.*)?$/);
        const base = repo?.[1];
        const tail = repo?.[2] ?? '';
        // refs: GitHub's git/ref → branches / tags
        let m;
        if ((m = tail.match(/^\/git\/refs?\/heads\/(.+)$/))) {
            if (method === 'GET') {
                const b = await send(`${base}/branches/${enc(m[1])}`, {});
                return { ref: `refs/heads/${m[1]}`, object: { sha: b.commit?.id ?? b.commit?.sha, type: 'commit' } };
            }
            if (method === 'DELETE')
                return send(`${base}/branches/${enc(m[1])}`, { method: 'DELETE' });
            unsupported('moving a branch through the API', 'push it with git');
        }
        if ((m = tail.match(/^\/git\/refs?\/tags\/(.+)$/))) {
            if (method === 'GET') {
                const t = await send(`${base}/tags/${enc(m[1])}`, {});
                return { ref: `refs/tags/${m[1]}`, object: { sha: t.id ?? t.commit?.sha, type: t.id ? 'tag' : 'commit' } };
            }
            if (method === 'DELETE')
                return send(`${base}/tags/${enc(m[1])}`, { method: 'DELETE' });
        }
        if (tail === '/git/refs' && method === 'POST') {
            const ref = body.ref.replace(/^refs\//, '');
            if (ref.startsWith('heads/'))
                return send(`${base}/branches`, { method: 'POST', body: JSON.stringify({ new_branch_name: ref.slice(6), old_ref_name: body.sha }) });
            if (ref.startsWith('tags/'))
                return send(`${base}/tags`, { method: 'POST', body: JSON.stringify({ tag_name: ref.slice(5), target: body.sha }) });
        }
        // contents: create is POST, update is PUT with the sha
        if (/^\/contents\//.test(tail) && method === 'PUT' && body && !body.sha)
            return send(path, { ...init, method: 'POST' });
        // reviews: Gitea's event is APPROVED; merging: Gitea names the method `Do`
        if (/^\/pulls\/\d+\/reviews$/.test(tail) && method === 'POST' && body?.event === 'APPROVE')
            return send(pathname, { method: 'POST', body: J({ ...body, event: 'APPROVED' }) });
        if (/^\/pulls\/\d+\/merge$/.test(tail) && method === 'PUT') {
            const merge = () => send(pathname, { method: 'POST', body: JSON.stringify({ Do: body?.merge_method ?? 'merge', MergeTitleField: body?.commit_title, MergeMessageField: body?.commit_message, ...(body?.sha ? { head_commit_id: body.sha } : {}) }) });
            // the forge checks for conflicts after each push, and answers “try again later” meanwhile
            for (let n = 0;; n++) {
                try {
                    await merge();
                    break;
                }
                catch (e) {
                    if (e.status !== 405 || n >= 4 || !/again later/i.test(`${e.detail ?? ''} ${e.message}`))
                        throw e;
                    await new Promise((ok) => setTimeout(ok, 700));
                }
            }
            return { merged: true, message: 'merged' };
        }
        // protected tags: Gitea's tag protections (`v*` cannot be pushed over or deleted)
        if (tail === '/protected-tags') {
            if (method === 'GET')
                return (await send(`${base}/tag_protections`, {}) ?? []).map((x) => ({ name: x.name_pattern }));
            // somebody must be allowed to make these tags: whoever protects them, unless named
            const users = body?.users ?? [(await send('/user', {})).login];
            return send(`${base}/tag_protections`, { method: 'POST', body: J({ name_pattern: body?.name, whitelist_usernames: users }) });
        }
        // Actions variables: Gitea names the variable in the path, and stores the value in `data`
        let v;
        if ((v = pathname.match(/^(\/(?:repos\/.+?\/[^/]+|orgs\/[^/]+))\/actions\/variables(?:\/(.+))?$/))) {
            const norm = (x) => (x && typeof x === 'object' ? { name: x.name, value: x.data ?? x.value } : x);
            if (method === 'POST' && !v[2])
                return send(`${v[1]}/actions/variables/${enc(body.name)}`, { method: 'POST', body: JSON.stringify({ value: body.value }) });
            if (method === 'PATCH' && v[2])
                return send(`${v[1]}/actions/variables/${v[2]}`, { method: 'PUT', body: JSON.stringify({ value: body.value }) });
            if (method === 'GET') {
                const r = await send(path, init);
                return Array.isArray(r) ? { total_count: r.length, variables: r.map(norm) } : norm(r);
            }
        }
        // Gitea creates a registration token (POST), as GitHub does; Forgejo, and Gitea before 1.24, read it
        if (/\/actions\/runners\/registration-token$/.test(pathname)) {
            if (forgejo)
                return send(pathname, { method: 'GET' });
            return send(pathname, { method: 'POST' }).catch((e) => {
                if (![404, 405].includes(e.status))
                    throw e;
                return send(pathname, { method: 'GET' });
            });
        }
        // Forgejo registers a runner by itself (15 and later): { id, uuid, token }, written in the configuration of the runner
        if (/\/actions\/runners$/.test(pathname) && method === 'POST') {
            if (!forgejo)
                throw new ForgeUnsupported(this.label, 'registering a runner by its name', 'use a registration token');
            return send(pathname, { method: 'POST', body: J({ name: body?.name, description: body?.description ?? '', ephemeral: Boolean(body?.ephemeral) }) });
        }
        if (/\/actions\/runners$/.test(pathname) && method === 'GET') {
            const r = await send(path, {});
            const list = Array.isArray(r) ? r : r?.runners ?? [];
            return { total_count: r?.total_count ?? list.length, runners: list.map(gtRunner) };
        }
        // ---- runs, jobs, workflows
        const listed = (r) => ({ total_count: r?.total_count ?? 0, workflow_runs: (r?.workflow_runs ?? []).map(gtRun) });
        if (tail === '/actions/runs' || (m = tail.match(/^\/actions\/workflows\/([^/]+)\/runs$/))) {
            const workflow = tail === '/actions/runs' ? '' : decodeURIComponent(m[1]);
            const o = new URLSearchParams(q);
            const status = o.get('status');
            if (forgejo) {
                if (workflow)
                    o.set('workflow_id', workflow);
                if (o.has('branch')) {
                    const b = o.get('branch');
                    o.set('ref', /^refs\//.test(b) ? b : `refs/heads/${b}`);
                    o.delete('branch');
                }
                if (status)
                    o.set('status', { in_progress: 'running', queued: 'waiting', pending: 'waiting' }[status] ?? status);
                if (status === 'completed')
                    o.delete('status');
                o.delete('created');
                return send(`${base}/actions/runs${queryString(o)}`, {}).then(listed, async (e) => {
                    // before Forgejo 12 the runs are only visible through their tasks
                    if (e.status !== 404)
                        throw e;
                    return listed(await send(`${base}/actions/tasks${queryString(pick(q, ['page', 'limit']))}`, {}));
                });
            }
            return listed(await send(`${base}/actions/${workflow ? `workflows/${enc(workflow)}/` : ''}runs${queryString(o)}`, {}));
        }
        if ((m = tail.match(/^\/actions\/runs\/(\d+)$/)) && method === 'GET')
            return gtRun(await send(path, {}));
        if ((m = tail.match(/^\/actions\/runs\/(\d+)\/jobs$/))) {
            const r = await send(path, {});
            const jobs = Array.isArray(r) ? r : r?.jobs ?? r?.entries ?? [];
            return { total_count: r?.total_count ?? jobs.length, jobs: jobs.map(gtJob) };
        }
        if ((m = tail.match(/^\/actions\/runs\/(\d+)\/(rerun|rerun-failed-jobs|cancel)$/)) && method === 'POST') {
            if (m[2] === 'cancel' && !forgejo)
                unsupported('cancelling a run through the API', `open it: ${this.web}${base.replace('/repos', '')}/actions`);
            if (m[2] === 'rerun-failed-jobs' && forgejo) {
                // a job started again takes with it the jobs that need it
                const { jobs } = await this.call(send, `${base}/actions/runs/${m[1]}/jobs`);
                const failed = jobs.filter((j) => ['failure', 'cancelled'].includes(j.conclusion));
                for (const j of failed.filter((x) => !(x.needs ?? []).some((n) => failed.some((y) => y.name === n))))
                    await send(`${base}/actions/jobs/${j.id}/rerun`, { method: 'POST' });
                return null;
            }
            return send(pathname, { method: 'POST' });
        }
        if (tail === '/actions/workflows' && method === 'GET' && forgejo) {
            // no route for them: the files of the first folder that exists, as the forge does
            for (const dir of ['.forgejo/workflows', '.gitea/workflows', '.github/workflows']) {
                const files = await send(`${base}/contents/${dir}`, {}).catch((e) => { if (e.status !== 404)
                    throw e; return null; });
                if (Array.isArray(files)) {
                    const workflows = files.filter((f) => /\.ya?ml$/.test(f.name)).map((f) => ({ id: f.name, name: f.name.replace(/\.ya?ml$/, ''), path: f.path, state: 'active', html_url: f.html_url }));
                    return { total_count: workflows.length, workflows };
                }
            }
            return { total_count: 0, workflows: [] };
        }
        if (/^\/actions\/workflows\/[^/]+\/(enable|disable)$/.test(tail) && forgejo)
            unsupported('enabling or disabling a workflow through the API', 'do it on the Actions page of the repository');
        if ((m = tail.match(/^\/actions\/workflows\/([^/]+)\/dispatches$/)) && method === 'POST')
            return send(pathname, { method: 'POST', body: J({ ref: body.ref, inputs: Object.fromEntries(Object.entries(body.inputs ?? {}).map(([k, x]) => [k, String(x)])) }) });
        if ((m = tail.match(/^\/compare\/(.+?)\.\.\.(.+)$/))) {
            const count = async (x, y) => send(`${base}/compare/${x}...${y}`, {});
            const fwd = await count(m[1], m[2]);
            const behind = (await count(m[2], m[1]).catch(() => null))?.total_commits ?? 0;
            const ahead = fwd.total_commits ?? 0;
            return { ...fwd, status: ahead && behind ? 'diverged' : ahead ? 'ahead' : behind ? 'behind' : 'identical', ahead_by: ahead, behind_by: behind };
        }
        if ((m = tail.match(/^\/commits\/([^/]+)$/)))
            return send(`${base}/git/commits/${m[1]}`, {});
        // ---- what a pull request waits for
        if ((m = tail.match(/^\/commits\/([^/]+)\/check-runs$/))) {
            const checks = checksOf((await send(`${base}/commits/${m[1]}/status`, {}))?.statuses);
            return { total_count: checks.length, check_runs: checks };
        }
        // ---- an issue: its labels are named by GitHub, numbered here
        if (tail === '/issues' && method === 'GET' && !q.has('type'))
            return send(`${base}/issues${queryString(new URLSearchParams([...q, ['type', 'issues']]))}`, {});
        if (tail === '/issues' && method === 'POST' && body?.labels?.some((l) => typeof l === 'string')) {
            const known = await send(`${base}/labels?limit=50`, {});
            return send(pathname, { method: 'POST', body: J({ ...body, labels: body.labels.map((l) => (typeof l === 'string' ? known.find((k) => k.name === l)?.id : l)).filter(Boolean) }) });
        }
        if (tail === '/labels' && method === 'POST')
            return send(pathname, { method: 'POST', body: J({ ...body, color: `#${String(body.color ?? 'ededed').replace(/^#/, '')}` }) });
        // ---- access: read, write, admin
        if (/^\/collaborators\/[^/]+$/.test(tail) && method === 'PUT')
            return send(pathname, { method: 'PUT', body: J({ permission: { pull: 'read', triage: 'read', push: 'write', maintain: 'write' }[body?.permission] ?? body?.permission ?? 'write' }) });
        if (tail === '/topics' && method === 'GET')
            return { names: (await send(path, {}))?.topics ?? [] };
        if (tail === '/topics' && method === 'PUT')
            return send(pathname, { method: 'PUT', body: J({ topics: body.names }) });
        // ---- branch protection: GitHub's body, as a rule of the forge
        if ((m = tail.match(/^\/branches\/([^/]+)\/protection$/))) {
            const name = decodeURIComponent(m[1]);
            const rule = `${base}/branch_protections/${enc(name)}`;
            if (method === 'DELETE')
                return send(rule, { method: 'DELETE' });
            if (method === 'GET') {
                const b = await send(rule, {});
                return { url: null, required_pull_request_reviews: { required_approving_review_count: b.required_approvals ?? 0 }, allow_force_pushes: { enabled: Boolean(b.enable_force_push) }, enforce_admins: { enabled: Boolean(b.block_admin_merge_override ?? b.apply_to_admins) }, restrictions: null };
            }
            const checks = body?.required_status_checks?.contexts ?? [];
            const out = { enable_push: !body?.required_pull_request_reviews, enable_force_push: Boolean(body?.allow_force_pushes), required_approvals: body?.required_pull_request_reviews?.required_approving_review_count ?? 0, dismiss_stale_approvals: Boolean(body?.required_pull_request_reviews?.dismiss_stale_reviews), enable_status_check: checks.length > 0, status_check_contexts: checks };
            const exists = await send(rule, {}).then(() => true, (e) => { if (e.status !== 404)
                throw e; return false; });
            await (exists ? send(rule, { method: 'PATCH', body: J(out) }) : send(`${base}/branch_protections`, { method: 'POST', body: J({ rule_name: name, ...out }) }));
            return { protected: true };
        }
        // features Gitea does not have
        if (/^\/(rulesets|autolinks|pages|environments|code-scanning|secret-scanning|dependabot|vulnerability-alerts|automated-security-fixes)\b/.test(tail))
            unsupported(tail.split('/')[1].replace(/-/g, ' '));
        if (/^\/orgs\/[^/]+\/settings\/billing/.test(pathname))
            unsupported('usage billing');
        if (/^\/git\/(commits|trees|blobs|tags)/.test(tail))
            unsupported('low-level git data API');
        return send(path, init);
    }
}
// ============================================================================ GitLab
const GL_STATUS = { success: 'completed', failed: 'completed', canceled: 'completed', skipped: 'completed', manual: 'completed', running: 'in_progress', pending: 'queued', created: 'queued', waiting_for_resource: 'queued', preparing: 'queued', scheduled: 'queued' };
const GL_CONCL = { success: 'success', failed: 'failure', canceled: 'cancelled', skipped: 'skipped', manual: 'action_required' };
const GL_LEVEL = { pull: 20, triage: 20, push: 30, maintain: 40, admin: 50 };
export const glRepo = (p) => ({
    id: p.id,
    name: p.path,
    full_name: p.path_with_namespace,
    description: p.description,
    default_branch: p.default_branch,
    archived: Boolean(p.archived),
    private: p.visibility !== 'public',
    visibility: p.visibility,
    html_url: p.web_url,
    clone_url: p.http_url_to_repo,
    ssh_url: p.ssh_url_to_repo,
    topics: p.topics ?? p.tag_list ?? [],
    open_issues_count: p.open_issues_count ?? 0,
    pushed_at: p.last_activity_at,
    created_at: p.created_at,
    has_issues: p.issues_enabled !== false,
    has_wiki: p.wiki_enabled !== false,
    delete_branch_on_merge: Boolean(p.remove_source_branch_after_merge),
    allow_squash_merge: p.squash_option !== 'never',
    allow_merge_commit: p.merge_method !== 'ff',
    allow_rebase_merge: true,
    owner: { login: p.namespace?.full_path ?? p.namespace?.path },
});
export const glMr = (m) => ({
    number: m.iid,
    id: m.id,
    title: m.title,
    body: m.description ?? '',
    state: stateMap[m.state] ?? m.state,
    merged: m.state === 'merged',
    merged_at: m.merged_at,
    draft: Boolean(m.draft ?? m.work_in_progress),
    mergeable: m.merge_status ? m.merge_status === 'can_be_merged' : null,
    user: { login: m.author?.username },
    head: { ref: m.source_branch, sha: m.sha },
    base: { ref: m.target_branch },
    html_url: m.web_url,
    labels: (m.labels ?? []).map((name) => ({ name })),
    created_at: m.created_at,
    updated_at: m.updated_at,
});
const glRelease = (r) => ({
    id: r.tag_name,
    tag_name: r.tag_name,
    name: r.name,
    body: r.description ?? '',
    draft: false,
    prerelease: Boolean(r.upcoming_release),
    html_url: r._links?.self,
    published_at: r.released_at,
    created_at: r.created_at,
    target_commitish: r.commit?.id,
});
const glPipeline = (p) => ({
    id: p.id,
    name: 'pipeline',
    status: GL_STATUS[p.status] ?? p.status,
    conclusion: p.status in GL_CONCL ? GL_CONCL[p.status] : null,
    head_branch: p.ref,
    head_sha: p.sha,
    event: p.source ?? 'push',
    html_url: p.web_url,
    created_at: p.created_at,
    updated_at: p.updated_at,
    run_number: p.iid ?? p.id,
});
const glRunner = (r) => ({
    id: r.id,
    name: r.description || r.name || `runner-${r.id}`,
    status: r.online === false || r.status === 'offline' || r.status === 'never_contacted' || r.status === 'stale' ? 'offline' : 'online',
    busy: false,
    os: r.platform ?? null,
    labels: (r.tag_list ?? []).map((name) => ({ name })),
    paused: Boolean(r.paused),
});
const glBranch = (b) => ({ name: b.name, protected: Boolean(b.protected), default: Boolean(b.default), commit: { sha: b.commit?.id, url: b.commit?.web_url } });
/** `/repos/<owner…>/<repo>/<tail>` → { owner, repo, tail }. The owner may be a nested group. */
function splitRepoPath(pathname, org) {
    const rest = pathname.replace(/^\/repos\//, '');
    const owner = org && (rest === org || rest.startsWith(`${org}/`)) ? org : rest.split('/')[0];
    const after = rest.slice(owner.length).replace(/^\//, '');
    const i = after.indexOf('/');
    return { owner, repo: i < 0 ? after : after.slice(0, i), tail: i < 0 ? '' : after.slice(i) };
}
const projectPath = (owner, repo) => `/projects/${enc(`${owner}/${repo}`)}`;
const queryString = (q) => { const s = q.toString(); return s ? `?${s}` : ''; };
const pick = (q, keys) => { const o = new URLSearchParams(); for (const k of keys)
    if (q.has(k))
        o.set(k, q.get(k)); return o; };
export class GitLabForge extends Forge {
    id = 'gitlab';
    label = 'GitLab';
    accept = 'application/json';
    extraHeaders = {};
    caps = without('rulesets', 'refUpdate', 'gitData', 'securityAlerts', 'dependencyUpdates', 'autolinks', 'pages', 'teams', 'billing', 'workflows');
    metaDir = '.gitlab';
    workflowsDir = null;
    registry;
    tokenEnv = ['GITLAB_TOKEN', 'GL_TOKEN', 'CI_JOB_TOKEN'];
    cli = 'glab';
    constructor(host, org) {
        super(host, org, `https://${host}/api/v4`);
        this.registry = host === 'gitlab.com' ? 'registry.gitlab.com' : `registry.${host}`;
    }
    auth(t) { return { 'PRIVATE-TOKEN': t }; }
    async call(send, path, init = {}) {
        const unsupported = (what, hint) => { throw new ForgeUnsupported(this.label, what, hint); };
        const split = (p) => splitRepoPath(p, this.org);
        const proj = projectPath;
        const qs = queryString;
        const pass = pick;
        const method = (init.method ?? 'GET').toUpperCase();
        const [pathname, query = ''] = path.split('?');
        const q = new URLSearchParams(query);
        const body = init.body ? JSON.parse(init.body) : undefined;
        const J = (o) => JSON.stringify(o);
        const page = (extra = []) => pass(q, ['per_page', 'page', ...extra]);
        // ---- user, groups ------------------------------------------------------
        if (pathname === '/user') {
            const u = await send('/user', {});
            return { login: u.username, id: u.id, name: u.name, email: u.email, html_url: u.web_url };
        }
        // the organization itself: its display name (the licence holder) — a GitLab group
        let m = pathname.match(/^\/orgs\/([^/]+)$/);
        if (m && method === 'GET') {
            const g = await send(`/groups/${enc(m[1])}`, {});
            return { login: g.path, name: g.name, full_name: g.full_name, html_url: g.web_url };
        }
        m = pathname.match(/^\/orgs\/(.+?)\/repos$/);
        if (m) {
            const g = enc(m[1]);
            if (method === 'GET') {
                const o = page();
                o.set('include_subgroups', 'false');
                return (await send(`/groups/${g}/projects${qs(o)}`, {})).map(glRepo);
            }
            const group = await send(`/groups/${g}`, {});
            const p = await send('/projects', { method: 'POST', body: J({ name: body.name, path: body.name, namespace_id: group.id, description: body.description, visibility: body.private === false ? 'public' : 'private', initialize_with_readme: Boolean(body.auto_init) }) });
            return glRepo(p);
        }
        // group-level CI variables and runners (the "organization" level of GitHub)
        if ((m = pathname.match(/^\/orgs\/(.+?)\/actions\/variables(?:\/(.+))?$/))) {
            const G = `/groups/${enc(m[1])}/variables`;
            if (!m[2]) {
                if (method === 'GET') {
                    const v = await send(`${G}${qs(page())}`, {});
                    return { total_count: v.length, variables: v.map((x) => ({ name: x.key, value: x.value })) };
                }
                await send(G, { method: 'POST', body: J({ key: body.name, value: body.value, masked: body.masked, protected: body.protected, environment_scope: body.environment_scope }) });
                return null;
            }
            const name = decodeURIComponent(m[2]);
            if (method === 'GET') {
                const x = await send(`${G}/${enc(name)}`, {});
                return { name: x.key, value: x.value };
            }
            if (method === 'DELETE')
                return send(`${G}/${enc(name)}`, { method: 'DELETE' });
            await send(`${G}/${enc(name)}`, { method: 'PUT', body: J({ value: body.value }) });
            return null;
        }
        if ((m = pathname.match(/^\/orgs\/(.+?)\/actions\/runners\/registration-token$/))) {
            const g = await send(`/groups/${enc(m[1])}`, {});
            const r = await send('/user/runners', { method: 'POST', body: J({ runner_type: 'group_type', group_id: g.id, description: body?.name, tag_list: body?.labels ?? [], run_untagged: !body?.labels?.length }) });
            return { token: r.token, runner_id: r.id, expires_at: r.token_expires_at ?? null };
        }
        if ((m = pathname.match(/^\/orgs\/(.+?)\/actions\/runners(?:\/(\d+))?$/))) {
            if (m[2] && method === 'DELETE')
                return send(`/runners/${m[2]}`, { method: 'DELETE' });
            const l = await send(`/groups/${enc(m[1])}/runners${qs(page())}`, {});
            return { total_count: l.length, runners: l.map(glRunner) };
        }
        if ((m = pathname.match(/^\/orgs\/(.+?)\/settings\/billing/)))
            unsupported('usage billing');
        if (/^\/orgs\//.test(pathname))
            unsupported('teams', 'use group membership');
        if (!pathname.startsWith('/repos/'))
            return unsupported(`route ${pathname}`);
        const { owner, repo, tail } = split(pathname);
        const P = proj(owner, repo);
        const no = (what, hint) => unsupported(what, hint);
        // ---- repository itself -------------------------------------------------
        if (tail === '') {
            if (method === 'GET')
                return glRepo(await send(P, {}));
            if (method === 'DELETE')
                return send(P, { method: 'DELETE' });
            if (method === 'PATCH') {
                const map = { shared_runners_enabled: 'shared_runners_enabled', description: 'description', default_branch: 'default_branch', archived: 'archived', delete_branch_on_merge: 'remove_source_branch_after_merge', has_issues: 'issues_enabled', has_wiki: 'wiki_enabled', topics: 'topics' };
                const out = {};
                for (const [k, v] of Object.entries(body ?? {})) {
                    if (k in map)
                        out[map[k]] = v;
                    else if (k === 'private')
                        out.visibility = v ? 'private' : 'public';
                    else if (k === 'allow_squash_merge')
                        out.squash_option = v ? 'default_off' : 'never';
                }
                if (out.archived !== undefined) {
                    const a = out.archived;
                    delete out.archived;
                    if (Object.keys(out).length)
                        await send(P, { method: 'PUT', body: J(out) });
                    return glRepo(await send(`${P}/${a ? 'archive' : 'unarchive'}`, { method: 'POST' }));
                }
                return glRepo(await send(P, { method: 'PUT', body: J(out) }));
            }
        }
        // ---- pull requests = merge requests -----------------------------------
        if (tail === '/pulls') {
            if (method === 'GET') {
                const o = page();
                const st = q.get('state') ?? 'open';
                o.set('state', st === 'open' ? 'opened' : st);
                if (q.get('base'))
                    o.set('target_branch', q.get('base'));
                if (q.get('head'))
                    o.set('source_branch', q.get('head').split(':').pop());
                return (await send(`${P}/merge_requests${qs(o)}`, {})).map(glMr);
            }
            return glMr(await send(`${P}/merge_requests`, { method: 'POST', body: J({ source_branch: body.head, target_branch: body.base, title: body.title, description: body.body, draft: body.draft }) }));
        }
        if ((m = tail.match(/^\/pulls\/(\d+)\/merge$/))) {
            const r = await send(`${P}/merge_requests/${m[1]}/merge`, { method: 'PUT', body: J({ squash: body?.merge_method === 'squash', should_remove_source_branch: false, merge_commit_message: body?.commit_message, sha: body?.sha }) });
            return { merged: r.state === 'merged', sha: r.merge_commit_sha ?? r.squash_commit_sha ?? r.sha, message: 'merged' };
        }
        if ((m = tail.match(/^\/pulls\/(\d+)\/(files|commits)$/))) {
            const r = m[2] === 'commits' ? await send(`${P}/merge_requests/${m[1]}/commits`, {}) : (await send(`${P}/merge_requests/${m[1]}/changes`, {})).changes;
            return m[2] === 'commits' ? r.map((x) => ({ sha: x.id, commit: { message: x.message, author: { name: x.author_name, date: x.created_at } } })) : r.map((x) => ({ filename: x.new_path, status: x.new_file ? 'added' : x.deleted_file ? 'removed' : 'modified' }));
        }
        if ((m = tail.match(/^\/pulls\/(\d+)$/))) {
            if (method === 'GET')
                return glMr(await send(`${P}/merge_requests/${m[1]}`, {}));
            const out = {};
            if (body.state === 'closed')
                out.state_event = 'close';
            else if (body.state === 'open')
                out.state_event = 'reopen';
            if (body.title !== undefined)
                out.title = body.title;
            if (body.body !== undefined)
                out.description = body.body;
            if (body.base)
                out.target_branch = body.base;
            return glMr(await send(`${P}/merge_requests/${m[1]}`, { method: 'PUT', body: J(out) }));
        }
        // ---- issues and comments ----------------------------------------------
        if (tail === '/issues') {
            if (method === 'POST') {
                const i = await send(`${P}/issues`, { method: 'POST', body: J({ title: body.title, description: body.body, labels: (body.labels ?? []).join(',') }) });
                return { number: i.iid, html_url: i.web_url, title: i.title };
            }
            const o = page();
            const st = q.get('state');
            if (st)
                o.set('state', st === 'open' ? 'opened' : st);
            return (await send(`${P}/issues${qs(o)}`, {})).map((i) => ({ number: i.iid, title: i.title, state: stateMap[i.state] ?? i.state, html_url: i.web_url, user: { login: i.author?.username } }));
        }
        if ((m = tail.match(/^\/issues\/(\d+)\/comments$/))) {
            // a pull request is also an "issue" on GitHub: `on: 'pr'` tells us which one is meant
            const kind = init.on === 'pr' ? 'merge_requests' : 'issues';
            const r = await send(`${P}/${kind}/${m[1]}/notes`, { method: 'POST', body: J({ body: body.body }) });
            return { id: r.id, body: r.body, html_url: null };
        }
        // ---- branches, protection, refs ---------------------------------------
        if (tail === '/branches')
            return (await send(`${P}/repository/branches${qs(page(['search']))}`, {})).map(glBranch);
        if ((m = tail.match(/^\/branches\/([^/]+)\/protection$/))) {
            const name = decodeURIComponent(m[1]);
            if (method === 'GET') {
                const pb = await send(`${P}/protected_branches/${enc(name)}`, {});
                return { url: null, required_pull_request_reviews: { required_approving_review_count: 0 }, allow_force_pushes: { enabled: Boolean(pb.allow_force_push) }, enforce_admins: { enabled: true }, restrictions: null, _gitlab: pb };
            }
            if (method === 'DELETE')
                return send(`${P}/protected_branches/${enc(name)}`, { method: 'DELETE' });
            await send(`${P}/protected_branches/${enc(name)}`, { method: 'DELETE' }).catch(() => { });
            const needsMr = Boolean(body?.required_pull_request_reviews);
            await send(`${P}/protected_branches`, { method: 'POST', body: J({ name, push_access_level: needsMr ? 0 : 30, merge_access_level: 30, allow_force_push: Boolean(body?.allow_force_pushes) }) });
            return { protected: true };
        }
        if ((m = tail.match(/^\/branches\/(.+)$/)))
            return glBranch(await send(`${P}/repository/branches/${enc(decodeURIComponent(m[1]))}`, {}));
        if ((m = tail.match(/^\/git\/refs?\/heads\/(.+)$/))) {
            const name = decodeURIComponent(m[1]);
            if (method === 'GET') {
                const b = await send(`${P}/repository/branches/${enc(name)}`, {});
                return { ref: `refs/heads/${name}`, object: { sha: b.commit.id, type: 'commit' } };
            }
            if (method === 'DELETE')
                return send(`${P}/repository/branches/${enc(name)}`, { method: 'DELETE' });
            return no('moving a branch through the API', 'merge a request or push with git');
        }
        if ((m = tail.match(/^\/git\/refs?\/tags\/(.+)$/))) {
            const name = decodeURIComponent(m[1]);
            if (method === 'GET') {
                const t = await send(`${P}/repository/tags/${enc(name)}`, {});
                return { ref: `refs/tags/${name}`, object: { sha: t.commit?.id, type: 'commit' } };
            }
            if (method === 'DELETE')
                return send(`${P}/repository/tags/${enc(name)}`, { method: 'DELETE' });
            return no('moving a tag through the API');
        }
        if (tail === '/git/refs' && method === 'POST') {
            const ref = body.ref.replace(/^refs\//, '');
            if (ref.startsWith('heads/')) {
                const b = await send(`${P}/repository/branches?branch=${enc(ref.slice(6))}&ref=${enc(body.sha)}`, { method: 'POST' });
                return { ref: body.ref, object: { sha: b.commit.id } };
            }
            if (ref.startsWith('tags/')) {
                const t = await send(`${P}/repository/tags?tag_name=${enc(ref.slice(5))}&ref=${enc(body.sha)}`, { method: 'POST' });
                return { ref: body.ref, object: { sha: t.commit?.id } };
            }
        }
        // The one use the release engine has of the git data API (a "rescue commit" carrying the pipeline model on top of an old
        // commit) is rebuilt from GitLab's commits API: the "tree" is only a token carrying the parent and the files.
        if ((m = tail.match(/^\/git\/commits\/([0-9a-f]{7,40})$/)) && method === 'GET')
            return { sha: m[1], tree: { sha: `gltree:${m[1]}` } };
        if (tail === '/git/trees' && method === 'POST') {
            const parent = String(body.base_tree ?? '').replace(/^gltree:/, '');
            const files = (body.tree ?? []).filter((x) => x.type === 'blob').map((x) => ({ path: x.path, content: x.content }));
            return { sha: `gltree:${parent}:${Buffer.from(J(files)).toString('base64url')}` };
        }
        if (tail === '/git/commits' && method === 'POST') {
            const [, parent, enc64] = String(body.tree ?? '').split(':');
            if (!parent || !enc64)
                return no('low-level git data API', 'commit through /contents or use git locally');
            const files = JSON.parse(Buffer.from(enc64, 'base64url').toString('utf8'));
            const actions = [];
            for (const f of files) {
                const exists = await send(`${P}/repository/files/${enc(f.path)}?ref=${enc(parent)}`, {}).then(() => true, () => false);
                actions.push({ action: exists ? 'update' : 'create', file_path: f.path, content: f.content });
            }
            const r = await send(`${P}/repository/commits`, { method: 'POST', body: J({ branch: `corral-rescue-${parent.slice(0, 7)}`, start_sha: parent, commit_message: body.message, actions }) });
            return { sha: r.id, html_url: r.web_url };
        }
        if (/^\/git\/(commits|trees|blobs|tags)/.test(tail))
            return no('low-level git data API', 'commit through /contents or use git locally');
        if (tail === '/actions/workflows' && method === 'GET') { // GitLab has one pipeline per project: .gitlab-ci.yml, active unless CI/CD is switched off
            const pr = await send(P, {});
            const on = (pr.builds_access_level ?? (pr.jobs_enabled ? 'enabled' : 'disabled')) !== 'disabled';
            return { total_count: 1, workflows: [{ id: 1, name: 'pipeline', path: '.gitlab-ci.yml', state: on ? 'active' : 'disabled_manually' }] };
        }
        if ((m = tail.match(/^\/actions\/workflows\/[^/]+\/(enable|disable)$/))) {
            await send(P, { method: 'PUT', body: J({ builds_access_level: m[1] === 'enable' ? 'enabled' : 'disabled' }) });
            return null;
        }
        if ((m = tail.match(/^\/actions\/runs\/(\d+)\/jobs$/))) {
            const jobs = await send(`${P}/pipelines/${m[1]}/jobs?per_page=100`, {});
            const conclusion = (st) => ({ success: 'success', failed: 'failure', canceled: 'cancelled', skipped: 'skipped', manual: 'skipped' })[st] ?? null;
            return { total_count: jobs.length, jobs: jobs.map((j) => ({ id: j.id, name: j.name, status: ['success', 'failed', 'canceled', 'skipped', 'manual'].includes(j.status) ? 'completed' : j.status === 'running' ? 'in_progress' : 'queued', conclusion: conclusion(j.status), html_url: j.web_url, steps: [] })) };
        }
        if ((m = tail.match(/^\/compare\/(.+?)\.\.\.(.+)$/))) {
            const [a, b] = [decodeURIComponent(m[1]), decodeURIComponent(m[2])];
            const fwd = await send(`${P}/repository/compare?from=${enc(a)}&to=${enc(b)}`, {});
            const back = await send(`${P}/repository/compare?from=${enc(b)}&to=${enc(a)}`, {}).catch(() => ({ commits: [] }));
            const ahead = fwd.commits?.length ?? 0;
            const behind = back.commits?.length ?? 0;
            return { status: ahead && behind ? 'diverged' : ahead ? 'ahead' : behind ? 'behind' : 'identical', ahead_by: ahead, behind_by: behind, total_commits: ahead, commits: (fwd.commits ?? []).map((x) => ({ sha: x.id, commit: { message: x.message } })), files: (fwd.diffs ?? []).map((d) => ({ filename: d.new_path })) };
        }
        // ---- the combined state of a commit (its pipeline jobs and external statuses)
        if ((m = tail.match(/^\/commits\/([^/]+)\/status$/))) {
            const list = await send(`${P}/repository/commits/${m[1]}/statuses?per_page=100`, {});
            const states = (Array.isArray(list) ? list : []).map((s) => s.status);
            const state = !states.length ? 'pending' : states.some((s) => ['failed', 'canceled'].includes(s)) ? 'failure' : states.every((s) => ['success', 'skipped', 'manual'].includes(s)) ? 'success' : 'pending';
            return { state, total_count: states.length, statuses: (list ?? []).map((s) => ({ context: s.name, state: s.status === 'failed' ? 'failure' : s.status })) };
        }
        if ((m = tail.match(/^\/commits\/([^/]+)\/check-runs$/)))
            {
            const checks = checksOf(await send(`${P}/repository/commits/${m[1]}/statuses?per_page=100`, {}));
            return { total_count: checks.length, check_runs: checks };
        }
        if ((m = tail.match(/^\/commits\/(.+)$/))) {
            const c = await send(`${P}/repository/commits/${enc(decodeURIComponent(m[1]))}`, {});
            return { sha: c.id, html_url: c.web_url, commit: { message: c.message, author: { name: c.author_name, email: c.author_email, date: c.authored_date }, committer: { date: c.committed_date } }, stats: c.stats };
        }
        if (tail === '/tags')
            return (await send(`${P}/repository/tags${qs(page())}`, {})).map((t) => ({ name: t.name, commit: { sha: t.commit?.id }, zipball_url: null }));
        // ---- files -------------------------------------------------------------
        if ((m = tail.match(/^\/contents(?:\/(.*))?$/))) {
            const file = decodeURIComponent(m[1] ?? '');
            const ref = q.get('ref');
            if (method === 'GET') {
                if (file) {
                    try {
                        const f = await send(`${P}/repository/files/${enc(file)}?ref=${enc(ref ?? 'HEAD')}`, {});
                        return { type: 'file', name: f.file_name, path: f.file_path, sha: f.blob_id, size: f.size, encoding: 'base64', content: f.content, last_commit_sha: f.last_commit_id };
                    }
                    catch (e) {
                        if (e.status !== 404)
                            throw e;
                    }
                }
                const o = new URLSearchParams();
                if (file)
                    o.set('path', file);
                if (ref)
                    o.set('ref', ref);
                o.set('per_page', '100');
                const t = await send(`${P}/repository/tree${qs(o)}`, {});
                if (!t.length && file) {
                    throw httpError(`GET ${path} -> 404 Not Found`, 404);
                }
                return t.map((x) => ({ type: x.type === 'tree' ? 'dir' : 'file', name: x.name, path: x.path, sha: x.id }));
            }
            const payload = { branch: body.branch ?? q.get('ref') ?? undefined, commit_message: body.message, encoding: 'base64', content: body.content };
            if (method === 'DELETE') {
                await send(`${P}/repository/files/${enc(file)}`, { method: 'DELETE', body: J({ branch: payload.branch, commit_message: body.message }) });
                return { commit: { sha: null } };
            }
            const exists = body.sha ? true : await send(`${P}/repository/files/${enc(file)}?ref=${enc(payload.branch ?? 'HEAD')}`, {}).then(() => true, () => false);
            const r = await send(`${P}/repository/files/${enc(file)}`, { method: exists ? 'PUT' : 'POST', body: J(payload) });
            return { content: { path: r.file_path, sha: null }, commit: { sha: r.commit_id ?? null } };
        }
        // ---- releases ----------------------------------------------------------
        if (tail === '/releases/latest')
            return glRelease(await send(`${P}/releases/permalink/latest`, {}));
        if (tail === '/releases') {
            if (method === 'GET')
                return (await send(`${P}/releases${qs(page())}`, {})).map(glRelease);
            return glRelease(await send(`${P}/releases`, { method: 'POST', body: J({ tag_name: body.tag_name, name: body.name, description: body.body, ref: body.target_commitish }) }));
        }
        if ((m = tail.match(/^\/releases\/tags\/(.+)$/)))
            return glRelease(await send(`${P}/releases/${enc(decodeURIComponent(m[1]))}`, {}));
        if ((m = tail.match(/^\/releases\/([^/]+)$/))) {
            const tag = decodeURIComponent(m[1]);
            if (method === 'DELETE')
                return send(`${P}/releases/${enc(tag)}`, { method: 'DELETE' });
            if (method === 'PATCH')
                return glRelease(await send(`${P}/releases/${enc(tag)}`, { method: 'PUT', body: J({ name: body.name, description: body.body }) }));
            return glRelease(await send(`${P}/releases/${enc(tag)}`, {}));
        }
        // ---- CI: pipelines, variables -----------------------------------------
        if ((m = tail.match(/^\/actions\/workflows\/[^/]+\/runs$/)) || tail === '/actions/runs') {
            const o = page();
            if (q.get('branch'))
                o.set('ref', q.get('branch'));
            if (/^<\d{4}-\d{2}-\d{2}/.test(q.get('created') ?? ''))
                o.set('created_before', q.get('created').slice(1));
            if (q.get('status'))
                o.set('status', q.get('status') === 'in_progress' ? 'running' : q.get('status'));
            const list = await send(`${P}/pipelines${qs(o)}`, {});
            return { total_count: list.length, workflow_runs: list.map(glPipeline) };
        }
        if ((m = tail.match(/^\/actions\/runs\/(\d+)\/(rerun|rerun-failed-jobs|cancel)$/)) && method === 'POST') // GitLab retries the failed jobs of a pipeline
            return send(`${P}/pipelines/${m[1]}/${m[2] === 'cancel' ? 'cancel' : 'retry'}`, { method: 'POST' });
        if ((m = tail.match(/^\/actions\/runs\/(\d+)$/)) && method === 'DELETE')
            return send(`${P}/pipelines/${m[1]}`, { method: 'DELETE' });
        if ((m = tail.match(/^\/actions\/runs\/(\d+)$/)))
            return glPipeline(await send(`${P}/pipelines/${m[1]}`, {}));
        if ((m = tail.match(/^\/actions\/workflows\/[^/]+\/dispatches$/))) {
            const variables = Object.entries(body.inputs ?? {}).map(([key, value]) => ({ key, value: String(value) }));
            await send(`${P}/pipeline`, { method: 'POST', body: J({ ref: body.ref, variables }) });
            return null;
        }
        if (tail === '/actions/runners/registration-token') {
            const pr = await send(P, {});
            const r = await send('/user/runners', { method: 'POST', body: J({ runner_type: 'project_type', project_id: pr.id, description: body?.name, tag_list: body?.labels ?? [], run_untagged: false }) });
            return { token: r.token, runner_id: r.id, expires_at: r.token_expires_at ?? null };
        }
        if ((m = tail.match(/^\/actions\/runners(?:\/(\d+))?$/))) {
            if (m[1] && method === 'DELETE')
                return send(`/runners/${m[1]}`, { method: 'DELETE' });
            const l = await send(`${P}/runners${qs(page())}`, {});
            return { total_count: l.length, runners: l.map(glRunner) };
        }
        if (tail === '/actions/variables') {
            if (method === 'GET') {
                const v = await send(`${P}/variables${qs(page())}`, {});
                return { total_count: v.length, variables: v.map((x) => ({ name: x.key, value: x.value })) };
            }
            await send(`${P}/variables`, { method: 'POST', body: J({ key: body.name, value: body.value, environment_scope: body.environment_scope, masked: body.masked, protected: body.protected }) });
            return null;
        }
        if ((m = tail.match(/^\/actions\/variables\/(.+)$/))) {
            const name = decodeURIComponent(m[1]);
            if (method === 'GET') {
                const x = await send(`${P}/variables/${enc(name)}`, {});
                return { name: x.key, value: x.value };
            }
            if (method === 'DELETE')
                return send(`${P}/variables/${enc(name)}`, { method: 'DELETE' });
            const scope = body.environment_scope ? `?filter%5Benvironment_scope%5D=${enc(body.environment_scope)}` : '';
            await send(`${P}/variables/${enc(name)}${scope}`, { method: 'PUT', body: J({ value: body.value, environment_scope: body.environment_scope, masked: body.masked }) });
            return null;
        }
        if (tail === '/actions/permissions' || tail.startsWith('/actions/permissions/'))
            return no('Actions permissions');
        // ---- hooks, collaborators ---------------------------------------------
        if (tail === '/hooks') {
            if (method === 'GET')
                return (await send(`${P}/hooks`, {})).map((h) => ({ id: h.id, config: { url: h.url }, active: true }));
            const ev = new Set(body.events ?? ['push']);
            const h = await send(`${P}/hooks`, { method: 'POST', body: J({ url: body.config?.url, push_events: ev.has('push'), issues_events: ev.has('issues'), merge_requests_events: ev.has('pull_request'), releases_events: ev.has('release'), token: body.config?.secret }) });
            return { id: h.id, config: { url: h.url } };
        }
        if (tail === '/collaborators')
            return (await send(`${P}/members/all${qs(page())}`, {})).map((u) => ({ login: u.username, id: u.id, permissions: { admin: u.access_level >= 50, maintain: u.access_level >= 40, push: u.access_level >= 30, pull: true } }));
        if ((m = tail.match(/^\/collaborators\/(.+)$/))) {
            const user = decodeURIComponent(m[1]);
            const found = await send(`/users?username=${enc(user)}`, {});
            if (!found.length) {
                throw httpError(`${method} ${path} -> 404 user not found`, 404);
            }
            if (method === 'GET') {
                await send(`${P}/members/all/${found[0].id}`, {});
                return null;
            }
            if (method === 'DELETE')
                return send(`${P}/members/${found[0].id}`, { method: 'DELETE' });
            await send(`${P}/members`, { method: 'POST', body: J({ user_id: found[0].id, access_level: GL_LEVEL[body?.permission ?? 'push'] ?? 30 }) }).catch(async (e) => {
                if (e.status !== 409)
                    throw e;
                await send(`${P}/members/${found[0].id}`, { method: 'PUT', body: J({ access_level: GL_LEVEL[body?.permission ?? 'push'] ?? 30 }) });
            });
            return null;
        }
        if (tail === '/teams')
            return no('teams', 'use group membership');
        // ---- labels, milestones, topics ---------------------------------------
        if (tail === '/labels') {
            if (method === 'GET')
                return (await send(`${P}/labels${qs(page())}`, {})).map((l) => ({ name: l.name, color: String(l.color).replace(/^#/, ''), description: l.description }));
            const l = await send(`${P}/labels`, { method: 'POST', body: J({ name: body.name, color: `#${String(body.color ?? 'ededed').replace(/^#/, '')}`, description: body.description }) });
            return { name: l.name };
        }
        if (tail === '/milestones') {
            if (method === 'GET')
                return (await send(`${P}/milestones${qs(page())}`, {})).map((x) => ({ title: x.title, number: x.iid, state: x.state === 'active' ? 'open' : x.state }));
            const x = await send(`${P}/milestones`, { method: 'POST', body: J({ title: body.title, description: body.description }) });
            return { title: x.title, number: x.iid };
        }
        if (tail === '/topics') {
            if (method === 'GET')
                return { names: (await send(P, {})).topics ?? [] };
            await send(P, { method: 'PUT', body: J({ topics: body.names }) });
            return { names: body.names };
        }
        // ---- what GitLab has no counterpart for -------------------------------
        // ---- environments: GitLab has them (deployment environments), without GitHub's protection rules on the free tier
        if ((m = tail.match(/^\/environments\/([^/?]+)$/))) {
            const envs = await send(`${P}/environments?name=${m[1]}`, {});
            const hit = (Array.isArray(envs) ? envs : []).find((e) => e.name === decodeURIComponent(m[1]));
            if (method === 'GET') {
                if (!hit)
                    throw httpError(`GET ${path} -> 404 environment not found`, 404);
                return { name: hit.name, id: hit.id, protection_rules: [] };
            }
            if (method === 'PUT')
                return hit ? { name: hit.name, id: hit.id } : send(`${P}/environments`, { method: 'POST', body: J({ name: decodeURIComponent(m[1]) }) });
        }
        // ---- approving a merge request (a review with event APPROVE)
        if ((m = tail.match(/^\/pulls\/(\d+)\/reviews$/)) && method === 'POST') {
            if (body?.event === 'APPROVE') {
                await send(`${P}/merge_requests/${m[1]}/approve`, { method: 'POST', body: J({}) });
                return { state: 'APPROVED' };
            }
            return send(`${P}/merge_requests/${m[1]}/notes`, { method: 'POST', body: J({ body: body?.body ?? '' }) });
        }
        // ---- protected tags: what a GitHub tag ruleset does (`v*` cannot be moved or deleted)
        if (tail === '/protected-tags') {
            if (method === 'GET')
                return send(`${P}/protected_tags`, {});
            return send(`${P}/protected_tags`, { method: 'POST', body: J({ name: body?.name, create_access_level: body?.create_access_level ?? 40 }) });
        }
        if (/^\/rulesets\b/.test(tail))
            return no('repository rulesets', 'protect branches instead (corral forge rulesets is GitHub-only)');
        if (/^\/(automated-security-fixes|vulnerability-alerts|dependabot|code-scanning|secret-scanning)\b/.test(tail))
            return no(tail.split('/')[1].replace(/-/g, ' '), 'GitLab security scanning is part of the CI pipeline (Ultimate tier for the dashboards)');
        if (/^\/(autolinks|pages|environments)\b/.test(tail))
            return no(tail.split('/')[1]);
        return no(`route ${method} ${tail || '/'}`);
    }
}
// ============================================================================ selection
/** forge id from CORRAL_FORGE, else from the host name. */
export function detectForge(host, explicit) {
    const e = (explicit || '').toLowerCase();
    if (['github', 'gitlab', 'gitea', 'forgejo'].includes(e))
        return e;
    if (host === 'github.com' || /(^|\.)github\./.test(host))
        return 'github';
    if (/gitlab/.test(host))
        return 'gitlab';
    if (/forgejo|codeberg/.test(host))
        return 'forgejo';
    if (/gitea/.test(host))
        return 'gitea';
    return host === 'github.com' ? 'github' : 'gitea'; // unknown self-hosted host: the GitHub-compatible one
}
/** Builds the adapter. `apiUrl` (CORRAL_API_URL) overrides the API base. */
export function createForge({ host = 'github.com', org = '', explicit = '', apiUrl = '' } = {}) {
    const id = detectForge(host, explicit);
    const f = id === 'gitlab' ? new GitLabForge(host, org) : id === 'github' ? new GitHubForge(host, org) : new GiteaForge(host, org, id === 'forgejo' ? 'forgejo' : 'gitea');
    if (apiUrl)
        f.api = apiUrl.replace(/\/$/, '');
    return f;
}
