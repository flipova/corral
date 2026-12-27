'use strict';
/**
 * The forge of the fleet, whatever it is: GitHub (github.com or Enterprise), GitLab (gitlab.com or self-managed), Gitea,
 * Forgejo (Codeberg…). Built on services/forge.mjs, the adapters of the CLI.
 *
 *  - which forge: CORRAL_HOST (else the host of the starter's origin, else github.com), CORRAL_FORGE or the setting
 *    corral.forgeTypes for a self-hosted host, CORRAL_API_URL when the API lives elsewhere;
 *  - which namespace: CORRAL_ORG (else the owner of the starter's origin);
 *  - which token, first found: CORRAL_TOKEN, then the forge's own variable (GITHUB_TOKEN, GH_TOKEN, GITLAB_TOKEN,
 *    GITEA_TOKEN, FORGEJO_TOKEN…), in the environment of VS Code then in corral.env; then the token stored in VS Code's
 *    secret storage (shared with the repository screens); for GitHub only, last, `gh auth token`;
 *  - how to clone: CORRAL_GIT_PROTOCOL https (default) or ssh. Git authenticates by itself (credential helper, ssh agent):
 *    the token is never written in a URL or a remote.
 * Everything goes through the forge's HTTP API: no forge CLI is required.
 */
const { scopedKey, unscoped } = require('./vaultplan.cjs');
const { seal } = require('./sealedbox.cjs');
const { createGitHubRateGuard } = require('./github-rate.cjs');

const PROTOCOLS = ['https', 'ssh'];
const environments = require('./environments.cjs');

const enc = encodeURIComponent;
const parseRemote = origin => {
  const scp = /^[\w.-]+@([a-z0-9.-]+):(.+?)(?:\.git)?\/?$/i.exec(origin || '');
  let host, parts;
  if (scp) { host = scp[1]; parts = scp[2].split('/'); } else {
    try { const u = new URL(origin); host = u.host; parts = u.pathname.replace(/^\//, '').replace(/\.git$/, '').replace(/\/$/, '').split('/'); } catch { return null; }
  }
  if (parts.length < 2 || parts.some(p => !p)) return null;
  return { host, org: parts.slice(0, -1).join('/'), repo: parts[parts.length - 1] };
};

/**
 * `deps`: { env() → parsed corral.env, processEnv, forgeTypes() → { host: kind }, secrets (VS Code SecretStorage),
 *   starterOrigin() → origin URL of the starter or '', gh(args) → stdout (GitHub CLI, optional), request (fetch) }
 */
function createFleetForge(deps) {
  const request = deps.request || fetch;
  const githubRate = createGitHubRateGuard(deps.githubRateOptions);
  const processEnv = deps.processEnv || process.env;
  let mod;
  const load = async () => (mod ||= await import('../services/forge.mjs'));

  /** Where the fleet lives. */
  async function describe() {
    const env = deps.env();
    const origin = parseRemote(await deps.starterOrigin().catch(() => ''));
    const host = (env.CORRAL_HOST || processEnv.CORRAL_HOST || origin?.host || 'github.com').trim();
    const org = (env.CORRAL_ORG || processEnv.CORRAL_ORG || (origin && origin.host === host ? origin.org : '') || '').trim();
    const protocol = PROTOCOLS.includes(env.CORRAL_GIT_PROTOCOL) ? env.CORRAL_GIT_PROTOCOL : 'https';
    return { ...(await adapter(host, org)), protocol };
  }

  async function adapter(host, org = '') {
    const { createForge } = await load();
    const env = deps.env();
    const types = deps.forgeTypes?.() || {};
    const origin = parseRemote(await deps.starterOrigin().catch(() => ''));
    const primaryHost = env.CORRAL_HOST || processEnv.CORRAL_HOST || origin?.host || 'github.com';
    const sameHost = host.toLowerCase() === primaryHost.toLowerCase();
    const explicit = (sameHost ? env.CORRAL_FORGE || processEnv.CORRAL_FORGE : '') || (Object.hasOwn(types, host) ? types[host] : '');
    const forge = createForge({ host, org, explicit, apiUrl: sameHost ? env.CORRAL_API_URL || '' : '' });
    return { forge, kind: forge.id, label: forge.label, host, org, web: forge.web, api: forge.api };
  }

  /** The token for a host and where it came from (never its value in messages). */
  async function token(where) {
    const selected = await deps.workAccount?.(where);
    if (selected) return selected;
    const env = deps.env();
    const origin = parseRemote(await deps.starterOrigin().catch(() => ''));
    const primaryHost = env.CORRAL_HOST || processEnv.CORRAL_HOST || origin?.host || 'github.com';
    // Unscoped environment credentials belong to the primary forge only. Never reuse them on another host.
    const names = where.host.toLowerCase() === primaryHost.toLowerCase() ? ['CORRAL_TOKEN', ...where.forge.tokenEnv.filter(n => n !== 'CI_JOB_TOKEN')] : [];
    for (const n of names) if (processEnv[n]) return { token: processEnv[n], source: n + ' (environment)' };
    for (const n of names) if (env[n]) return { token: env[n], source: n + ' (corral.env)' };
    const stored = await deps.secrets?.get('corral:forge-token:' + where.host);
    if (stored) return { token: stored, source: 'VS Code secret storage' };
    if (where.kind === 'github' && deps.gh) {
      const out = await deps.gh(['auth', 'token', '--hostname', where.host]).catch(() => '');
      if (out.trim()) return { token: out.trim(), source: 'GitHub CLI' };
    }
    return null;
  }

  /** An API client for a host: `call` speaks GitHub-shaped routes (translated), `raw` the forge's own. */
  async function client(where, override) {
    const auth = override || await token(where);
    if (!auth) throw Object.assign(Error(noToken(where)), { code: 'NO_TOKEN' });
    const api = new URL(where.forge.api);
    const root = api.href.replace(/\/+$/, '');
    const prefix = api.pathname.replace(/\/+$/, '') + '/';
    const send = async (route, options = {}) => {
      if (!route.startsWith('/') || route.startsWith('//')) throw Error('Invalid API path for ' + where.host);
      const url = new URL(root + route);
      if (url.origin !== api.origin || !url.pathname.startsWith(prefix)) throw Error('Invalid API path for ' + where.host);
      const sendRequest = extra => request(url, {
        method: options.method || 'GET',
        body: options.body,
        headers: { Accept: where.forge.accept, ...where.forge.extraHeaders, ...where.forge.auth(auth.token), ...(options.body ? { 'Content-Type': 'application/json' } : {}), ...extra },
        redirect: 'error',
        signal: AbortSignal.timeout(20000),
      });
      const decode = (response, text) => {
        if (!response.ok) {
        let detail = '';
        try { const j = JSON.parse(text); detail = j.message || j.error || (j.errors && JSON.stringify(j.errors)) || ''; if (typeof detail !== 'string') detail = JSON.stringify(detail); } catch { detail = ''; }
        throw Object.assign(Error(where.label + ' : HTTP ' + response.status + (detail ? ' · ' + String(detail).slice(0, 200) : '')), { status: response.status, detail: String(detail) });
      }
        return text ? JSON.parse(text) : null;
      };
      if (where.kind === 'github') return githubRate.run(api.origin, auth.token, url.href, options.method || 'GET', sendRequest, decode);
      const response = await sendRequest({});
      return decode(response, await response.text());
    };
    return { send, call: (path, init) => where.forge.call(send, path, init), source: auth.source };
  }

  const noToken = where => 'No token for ' + where.label + ' (' + where.host + '). Corral : Forge, or CORRAL_TOKEN in corral.env.';

  /** Connected or not, as whom. Never throws. */
  async function status() {
    let where;
    try { where = await describe(); } catch (e) { return { state: 'error', error: e.message }; }
    const base = { kind: where.kind, label: where.label, host: where.host, org: where.org, protocol: where.protocol };
    let c;
    try { c = await client(where); } catch (e) {
      const ghMissing = where.kind === 'github' && deps.gh ? await deps.gh(['--version']).then(() => false, err => err.code === 'ENOENT') : true;
      return { ...base, state: 'login', ghAvailable: where.kind === 'github' && !ghMissing };
    }
    try {
      const me = await c.call('/user');
      return { ...base, state: 'connected', login: me?.login || '', source: c.source };
    } catch (e) {
      return { ...base, state: e.code === 'GITHUB_RATE_LIMIT' ? 'unreachable' : e.status === 401 || e.status === 403 ? 'login' : 'unreachable', source: c.source, error: e.message };
    }
  }

  /** Where to create a token on this forge, with the scopes Corral uses. */
  function tokenPage(where, more = []) {
    if (where.kind === 'github') return where.web + '/settings/tokens/new?scopes=' + ['repo', 'workflow', 'read:org', ...more].join(',') + '&description=Corral';
    if (where.kind === 'gitlab') return where.web + '/-/user_settings/personal_access_tokens?name=Corral&scopes=api';
    return where.web + '/user/settings/applications';
  }

  async function storeToken(host, value) { await deps.secrets.store('corral:forge-token:' + host, value); }
  async function forgetToken(host) { await deps.secrets.delete('corral:forge-token:' + host); }

  /** The URL git clones from. */
  function cloneUrl(where, name) {
    if (!where.org) throw Object.assign(Error('CORRAL_ORG'), { code: 'NO_ORG' });
    return where.protocol === 'ssh' ? 'git@' + where.host.replace(/:\d+$/, '') + ':' + where.org + '/' + name + '.git' : where.web + '/' + where.org + '/' + name + '.git';
  }

  /** Creates a repository in the namespace (organization, group, or the user's own). Returns its web URL. */
  async function createRepo(where, name, { isPrivate = true, description = '', initialize = true } = {}) {
    const c = await client(where);
    if (where.kind === 'gitlab') {
      try {
        await c.call('/orgs/' + where.org + '/repos', { method: 'POST', body: JSON.stringify({ name, private: isPrivate, description, auto_init: initialize }) });
      } catch (e) {
        if (e.status !== 404) throw e;
        const me = await c.call('/user');
        if (String(me?.login || me?.username).toLowerCase() !== where.org.toLowerCase()) throw e;
        await c.send('/projects', { method: 'POST', body: JSON.stringify({ name, path: name, visibility: isPrivate ? 'private' : 'public', description, initialize_with_readme: initialize }) });
      }
      return where.web + '/' + where.org + '/' + name;
    }
    const body = JSON.stringify({ name, private: isPrivate, description, auto_init: initialize });
    try {
      await c.send('/orgs/' + enc(where.org) + '/repos', { method: 'POST', body });
    } catch (e) {
      if (e.status !== 404) throw e;
      const me = await c.call('/user');
      if (String(me?.login).toLowerCase() !== where.org.toLowerCase()) throw Error(where.org + ' : ' + (e.message || 'not found'));
      await c.send('/user/repos', { method: 'POST', body });
    }
    return where.web + '/' + where.org + '/' + name;
  }

  /** Return null only for an authenticated 404. Permission/network failures propagate. */
  async function lookupRepo(where, name) {
    const c = await client(where);
    try { return await c.call('/repos/' + where.org + '/' + name); }
    catch (e) { if (e.status === 404) return null; throw e; }
  }

  /**
   * What a repository of the forge holds, before it is deleted: null when it is not there. A repository that was renamed
   * answers under its new name: it is refused, so that an old name never deletes the repository that took over.
   */
  async function repoFacts(where, name) {
    const c = await client(where);
    const base = '/repos/' + where.org + '/' + name;
    const renamed = to => Object.assign(Error(name + ' was renamed' + (to ? ' ' + to : '') + ' on ' + where.label + '. Use its present name.'), { code: 'RENAMED', to });
    let r;
    try { r = await c.call(base); } catch (e) {
      if (e.status === 404) return null;
      // redirections are never followed (see client): a renamed repository answers with one
      if (/redirect/i.test(e.message + ' ' + (e.cause?.message || '')) || [301, 307, 308].includes(e.status)) throw renamed('');
      throw e;
    }
    if (r.name && r.name.toLowerCase() !== name.toLowerCase()) throw renamed(r.name);
    const pulls = await c.call(base + '/pulls?state=open&per_page=50').then(x => (Array.isArray(x) ? x.length : 0), () => 0);
    return { name: r.name || name, private: !!r.private, archived: !!r.archived, pushed: r.pushed_at || r.updated_at || r.last_activity_at || '', stars: r.stargazers_count ?? r.stars_count ?? r.star_count ?? 0, forks: r.forks_count ?? 0, pulls, admin: r.permissions ? r.permissions.admin !== false : true };
  }

  /**
   * Whether the token in use may delete repositories, asked before anything is archived: { ok: true | false | null, source }.
   * GitHub says the scopes of a classic token and of its CLI in a header; a fine-grained token and the other forges say
   * nothing (null): the deletion itself will tell.
   */
  async function mayDelete(where) {
    const auth = await token(where);
    if (!auth) return { ok: false, source: '' };
    if (where.kind !== 'github') return { ok: null, source: auth.source };
    const r = await request(new URL(where.forge.api.replace(/\/+$/, '') + '/user'), { method: 'GET', headers: { Accept: where.forge.accept, ...where.forge.extraHeaders, ...where.forge.auth(auth.token) }, redirect: 'error', signal: AbortSignal.timeout(20000) }).catch(() => null);
    const scopes = r?.headers?.get?.('x-oauth-scopes');
    return { ok: scopes ? scopes.split(',').map(x => x.trim()).includes('delete_repo') : null, source: auth.source };
  }

  /** Deletes a repository of the forge. A token without the right to do it says so with code NO_DELETE. */
  async function deleteRepo(where, name) {
    const c = await client(where);
    try { await c.call('/repos/' + where.org + '/' + name, { method: 'DELETE' }); } catch (e) {
      if (e.status === 401 || e.status === 403) throw Object.assign(e, { code: 'NO_DELETE' });
      throw e;
    }
  }

  /** The repositories of the namespace on the forge: [{ name, private, archived, url }]. */
  async function listRepos(where) {
    const c = await client(where);
    const all = [];
    for (let page = 1; page <= 10; page++) {
      let rows;
      try { rows = await c.call('/orgs/' + where.org + '/repos?per_page=100&page=' + page); } catch (e) {
        if (e.status !== 404 || where.kind === 'gitlab') throw e;
        rows = await c.call('/users/' + where.org + '/repos?per_page=100&page=' + page);
      }
      if (!Array.isArray(rows) || !rows.length) break;
      all.push(...rows.map(r => ({ name: r.name, private: !!r.private, archived: !!r.archived, url: r.html_url || r.web_url || '', ...(r.permissions?.admin === false ? { admin: false } : {}) })));
      if (rows.length < 100) break;
    }
    return all;
  }

  /**
   * Publishes resolved vault rows ({ key, value, secret }) to the CI of one repository, for one stage (dev, staging,
   * prod). `remote` is { host, org, repo } (from the clone's origin). Returns [{ key, kind, scope, note }].
   * GitHub: repository level for dev, deployment environments `staging` / `production` otherwise; secrets sealed
   * with the repository key. GitLab: CI/CD variables, environment_scope, secrets masked. Gitea / Forgejo: Actions
   * secrets and variables of the repository; they have no environments, so the value of one is KEY__STAGING or KEY__PRODUCTION.
   */
  async function publish(remote, rows, stage) { for (const x of gone.keys()) if (rows.some(r => x.includes(' ' + r.key + ' '))) gone.delete(x); try { return await send(remote, rows, stage); } finally { forgetKeys(remote, rows.some(r => r.level === 'organization')); } }
  async function send(remote, rows, stage) {
    const where = await adapter(remote.host, remote.org);
    const c = await client(where);
    const target = environments.forgeName(stage) ?? '';
    const results = [];
    if (where.kind === 'github') {
      // each row at its own level (core/vaultplan.cjs): repository, environment `target`, organization; Dependabot as well
      const base = '/repos/' + enc(remote.org) + '/' + enc(remote.repo);
      const keys = new Map();
      const keyOf = async route => { if (!keys.has(route)) keys.set(route, await c.send(route + '/secrets/public-key')); return keys.get(route); };
      let envMade = false, repoId = null;
      for (const r of rows) {
        const level = r.level || (target ? 'environment' : 'repository');
        let scope, label;
        if (level === 'environment' && target) {
          if (!envMade) { await c.send(base + '/environments/' + enc(target), { method: 'PUT', body: '{}' }); envMade = true; }
          scope = base + '/environments/' + enc(target); label = target;
        } else if (level === 'organization') {
          scope = '/orgs/' + enc(remote.org) + '/actions'; label = 'organization (selected repositories)';
          repoId ??= (await c.send(base)).id;
        } else { scope = base + '/actions'; label = 'repository'; }
        if (r.secret) {
          const key = await keyOf(scope);
          const sealed = { encrypted_value: seal(r.value, key.key).toString('base64'), key_id: key.key_id };
          if (level === 'organization') {
            const ids = await c.send(scope + '/secrets/' + enc(r.key) + '/repositories').then(x => (x.repositories || []).map(y => y.id), () => []);
            await c.send(scope + '/secrets/' + enc(r.key), { method: 'PUT', body: JSON.stringify({ ...sealed, visibility: 'selected', selected_repository_ids: [...new Set([...ids, repoId])] }) });
          } else await c.send(scope + '/secrets/' + enc(r.key), { method: 'PUT', body: JSON.stringify(sealed) });
          results.push({ key: r.key, kind: 'secret', scope: label });
          if (r.dependabot) {
            const dScope = level === 'organization' ? '/orgs/' + enc(remote.org) + '/dependabot' : base + '/dependabot';
            const dKey = await keyOf(dScope);
            const body = { encrypted_value: seal(r.value, dKey.key).toString('base64'), key_id: dKey.key_id, ...(level === 'organization' ? { visibility: 'selected', selected_repository_ids: [repoId] } : {}) };
            await c.send(dScope + '/secrets/' + enc(r.key), { method: 'PUT', body: JSON.stringify(body) });
            results.push({ key: r.key, kind: 'secret', scope: 'Dependabot' + (level === 'organization' ? ' (organization)' : '') });
          }
        } else {
          const ids = level === 'organization' ? await c.send(scope + '/variables/' + enc(r.key) + '/repositories').then(x => (x.repositories || []).map(y => y.id), () => []) : [];
          const body = { name: r.key, value: r.value, ...(level === 'organization' ? { visibility: 'selected', selected_repository_ids: [...new Set([...ids, repoId])] } : {}) };
          try { await c.send(scope + '/variables', { method: 'POST', body: JSON.stringify(body) }); } catch (e) {
            if (e.status !== 409 && e.status !== 422) throw e;
            await c.send(scope + '/variables/' + enc(r.key), { method: 'PATCH', body: JSON.stringify(body) });
          }
          results.push({ key: r.key, kind: 'variable', scope: label });
        }
      }
      return results;
    }
    if (where.kind === 'gitlab') {
      const project = '/projects/' + enc(remote.org + '/' + remote.repo), group = '/groups/' + enc(remote.org);
      for (const r of rows) {
        const P = r.level === 'organization' ? group : project;
        // the level of the plan: '*' is read in every environment, a scope of its own comes first
        const scope = ['repository', 'organization'].includes(r.level) ? '*' : target || '*';
        let masked = !!r.secret, note = '';
        const body = () => JSON.stringify({ key: r.key, value: r.value, masked, protected: false, raw: true, variable_type: 'env_var', environment_scope: scope });
        const put = () => c.send(P + '/variables/' + enc(r.key) + '?filter%5Benvironment_scope%5D=' + enc(scope), { method: 'PUT', body: body() });
        const write = async () => {
          try { await c.send(P + '/variables', { method: 'POST', body: body() }); } catch (e) {
            if (e.status === 400 && /taken|exists/i.test(e.detail || e.message)) return put();
            throw e;
          }
        };
        try { await write(); } catch (e) {
          if (!(masked && e.status === 400 && /mask|value.*invalid/i.test(e.detail || e.message))) throw e;
          masked = false;
          note = 'not masked: GitLab masks values of 8+ characters without spaces';
          await write();
        }
        results.push({ key: r.key, kind: r.secret ? 'secret' : 'variable', scope: r.level === 'organization' ? 'group' : scope, note });
      }
      return results;
    }
    for (const row of rows) {
      const base = (row.level === 'organization' ? '/orgs/' + enc(remote.org) : '/repos/' + enc(remote.org) + '/' + enc(remote.repo)) + '/actions';
      // no environments here: the value of one is kept beside the others as KEY__STAGING, which the pipeline reads first
      const scoped = !!target && row.level === 'environment';
      const r = { ...row, key: scopedKey(row.key, scoped ? target : '') };
      const note = scoped ? 'kept as ' + r.key + ': ' + where.label + ' has no deployment environments' : target && row.level === undefined ? where.label + ' has no deployment environments: published at the repository level' : '';
      if (r.secret) await c.send(base + '/secrets/' + enc(r.key), { method: 'PUT', body: JSON.stringify({ data: r.value }) });
      else {
        try { await c.send(base + '/variables/' + enc(r.key), { method: 'POST', body: JSON.stringify({ value: r.value }) }); } catch (e) {
          if (![400, 409, 422].includes(e.status)) throw e;
          await c.send(base + '/variables/' + enc(r.key), { method: 'PUT', body: JSON.stringify({ value: r.value }) });
        }
      }
      results.push({ key: row.key, kind: r.secret ? 'secret' : 'variable', scope: scoped ? target : row.level === 'organization' ? 'organization' : 'repository', note });
    }
    return results;
  }

  /**
   * The CI secrets and variables one repository sees, names and dates only (a variable with its value, a secret never):
   * [{ level: repository | environment | dependabot | organization, environment, key, kind: secret | variable, updated, value? }].
   * GitHub: repository, each deployment environment, Dependabot, organization (shared with it). GitLab: project
   * variables (environment_scope '*' is the repository level, any other scope an environment; masked ones are the
   * secrets) and those of the group. Gitea / Forgejo: repository and organization. { keys, problems }.
   */
  const kept = new Map(), gone = new Map(), goneId = e => [e.level, e.environment || '', e.key, e.kind].join(' ');
  const placeOfKeys = remote => [remote.host, remote.org, remote.repo || ''].join('/').toLowerCase();
  /** As readKeys, or what was read less than `maxAge` seconds ago. Publishing or deleting from here forgets it. */
  async function ciKeys(remote, { maxAge = 0 } = {}) {
    const id = placeOfKeys(remote), old = kept.get(id);
    if (old && Date.now() - old.at < maxAge * 1000) return structuredClone({ ...old.value, at: new Date(old.at).toISOString() });
    const at = Date.now(), value = await readKeys(remote);
    // a forge can still list, for a moment, what was just deleted: left out for a minute, unless it was written since
    value.keys = value.keys.filter(k => { const t = gone.get(id + ' ' + goneId(k)); return !t || at - t > 60000 || Date.parse(k.updated) > t; });
    if (!value.problems.length) kept.set(id, { at, value }); else kept.delete(id);
    return structuredClone({ ...value, at: new Date(at).toISOString() });
  }
  /** `all`: a key of the organization moved, every repository may read it. */
  const forgetKeys = (remote, all = !remote.repo) => { const own = placeOfKeys(remote), org = own.slice(0, own.lastIndexOf('/') + 1); for (const id of [...kept.keys()]) if (all ? id.startsWith(org) : id === own) kept.delete(id); };
  async function readKeys(remote) {
    const where = await adapter(remote.host, remote.org);
    const c = await client(where);
    const keys = [], problems = [];
    let rateLimited = false;
    const problem = (route, e) => { if (e.code === 'GITHUB_RATE_LIMIT') { if (!rateLimited) problems.push(e.message); rateLimited = true; } else if (e.status !== 404) problems.push(route.split('?')[0] + ': ' + e.message); };
    const add = (level, environment, list, kind) => { for (const x of list || []) keys.push({ level, environment, key: x.name || x.key, kind, updated: x.updated_at || x.created_at || '', ...(kind === 'variable' ? { value: x.value ?? x.data ?? '' } : {}) }); };
    const read = async (route, field, level, environment, kind, pages = 1) => {
      if (rateLimited) return;
      try {
        for (let page = 1; page <= pages; page++) {
          const v = await c.send(route + (route.includes('?') ? '&' : '?') + 'page=' + page);
          const list = field ? v?.[field] : v;
          add(level, environment, list, kind);
          if (!Array.isArray(list) || list.length < (pages > 1 ? 30 : 100)) break;
        }
      } catch (e) { problem(route, e); }
    };
    if (where.kind === 'gitlab') {
      const P = '/projects/' + enc(remote.org + '/' + remote.repo);
      const scoped = async (route, level) => {
        try {
          for (let page = 1; page <= 10; page++) {
            const v = await c.send(route + '?per_page=100&page=' + page);
            for (const x of v || []) {
              const env = level === 'organization' || !x.environment_scope || x.environment_scope === '*' ? '' : x.environment_scope;
              const secret = !!(x.masked || x.hidden);
              keys.push({ level: env ? 'environment' : level, environment: env, key: x.key, kind: secret ? 'secret' : 'variable', updated: '', ...(secret ? {} : { value: x.value ?? '' }) });
            }
            if (!Array.isArray(v) || v.length < 100) break;
          }
        } catch (e) { if (e.status !== 404 && e.status !== 403) problems.push(route + ': ' + e.message); }
      };
      await Promise.all([scoped(P + '/variables', 'repository'), scoped('/groups/' + enc(remote.org) + '/variables', 'organization')]);
      return { keys, problems };
    }
    const base = '/repos/' + enc(remote.org) + '/' + enc(remote.repo);
    if (where.kind === 'github') {
      const envs = await c.send(base + '/environments?per_page=100').then(x => (x?.environments || []).map(e => e.name), e => { problem('environments', e); return []; });
      const routes = [
        [base + '/actions/secrets?per_page=100', 'secrets', 'repository', '', 'secret'],
        [base + '/actions/variables?per_page=30', 'variables', 'repository', '', 'variable', 10],
        [base + '/dependabot/secrets?per_page=100', 'secrets', 'dependabot', '', 'secret'],
        [base + '/actions/organization-secrets?per_page=100', 'secrets', 'organization', '', 'secret'],
        [base + '/actions/organization-variables?per_page=30', 'variables', 'organization', '', 'variable', 10],
        ...envs.flatMap(e => [
          [base + '/environments/' + enc(e) + '/secrets?per_page=100', 'secrets', 'environment', e, 'secret'],
          [base + '/environments/' + enc(e) + '/variables?per_page=30', 'variables', 'environment', e, 'variable', 10],
        ]),
      ];
      for (const route of routes) { if (rateLimited) break; await read(...route); }
      return { keys, problems };
    }
    // Gitea / Forgejo: plain arrays, the value of a variable in `data`
    await Promise.all([
      read(base + '/actions/secrets?limit=50', '', 'repository', '', 'secret'),
      read(base + '/actions/variables?limit=50', '', 'repository', '', 'variable'),
      read('/orgs/' + enc(remote.org) + '/actions/secrets?limit=50', '', 'organization', '', 'secret'),
      read('/orgs/' + enc(remote.org) + '/actions/variables?limit=50', '', 'organization', '', 'variable'),
    ]);
    // KEY__STAGING: the key of the environment `staging` (publish)
    for (const k of keys.filter(k => k.level === 'repository')) { const u = unscoped(k.key); if (u.environment) Object.assign(k, { level: 'environment', ...u }); }
    return { keys, problems };
  }

  /** Deletes one secret or variable of a repository ({ level, environment, key, kind }); never the organization level. */
  async function ciRemove(remote, e) { try { const r = await removeKey(remote, e); gone.set(placeOfKeys(remote) + ' ' + goneId(e), Date.now()); return r; } finally { forgetKeys(remote); } }
  async function removeKey(remote, e) {
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(String(e.key || ''))) throw Error('Not a key name: ' + e.key);
    if (e.level === 'organization') throw Error('The organization level is shared by every repository: not deleted from here');
    const where = await adapter(remote.host, remote.org);
    const c = await client(where);
    if (where.kind === 'gitlab') {
      const P = '/projects/' + enc(remote.org + '/' + remote.repo);
      return c.send(P + '/variables/' + enc(e.key) + '?filter%5Benvironment_scope%5D=' + enc(e.level === 'environment' ? e.environment : '*'), { method: 'DELETE' });
    }
    const base = '/repos/' + enc(remote.org) + '/' + enc(remote.repo);
    const what = e.kind === 'variable' ? 'variables' : 'secrets';
    if (e.level === 'dependabot') return c.send(base + '/dependabot/secrets/' + enc(e.key), { method: 'DELETE' });
    if (e.level === 'environment' && where.kind !== 'github') return c.send(base + '/actions/' + what + '/' + enc(scopedKey(e.key, e.environment)), { method: 'DELETE' });
    if (e.level === 'environment') return c.send(base + '/environments/' + enc(e.environment) + '/' + what + '/' + enc(e.key), { method: 'DELETE' });
    return c.send(base + '/actions/' + what + '/' + enc(e.key), { method: 'DELETE' });
  }

  /**
   * The CI routes a plugin may use on one repository, GitHub-shaped and translated for each forge: reading runs,
   * workflows, runners and variables; starting a workflow, rerunning, cancelling and deleting a run, enabling or
   * disabling a workflow. Anything else is refused.
   */
  async function ciCall(remote, route, { method = 'GET', body } = {}) {
    const r = String(route || '');
    const read = method === 'GET' && /^\/(actions\/(runs|workflows|runners|variables)\b|org\/actions\/(runners|variables)\b|$)/.test(r) && !/\.\./.test(r);
    const start = method === 'POST' && /^\/actions\/(workflows\/[\w.-]+\/dispatches|runs\/\d+\/(rerun|rerun-failed-jobs|cancel))$/.test(r);
    const toggle = method === 'PUT' && /^\/actions\/workflows\/[\w.-]+\/(enable|disable)$/.test(r);
    const remove = method === 'DELETE' && /^\/actions\/runs\/\d+$/.test(r);
    if (!read && !start && !toggle && !remove) throw Error('Not a CI route a plugin may use: ' + method + ' ' + r);
    const where = await adapter(remote.host, remote.org);
    const c = await client(where);
    const path = r.startsWith('/org/') ? '/orgs/' + enc(remote.org) + r.slice(4) : '/repos/' + enc(remote.org) + '/' + enc(remote.repo) + r;
    return c.call(path.replace(/\/$/, ''), { method, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
  }

  /** The routes of one repository of the fleet the update bots need (core/bots.cjs), whatever the forge. */
  async function repoApi(where, repo) {
    const c = await client(where);
    const base = '/repos/' + where.org + '/' + repo;
    const list = async (route, field) => { const v = await c.call(base + route); return (field ? v?.[field] : v) || []; };
    return {
      botReviews: async () => (await list('/pulls?state=open&per_page=100'))
        .filter(r => /^(dependabot|renovate)\//.test(r.head?.ref || ''))
        .map(r => ({ number: r.number, branch: r.head.ref, sha: r.head.sha, created: r.created_at, updated: r.updated_at, title: r.title })),
      checkRuns: sha => list('/commits/' + encodeURIComponent(sha) + '/check-runs?per_page=100', 'check_runs'),
      branchNames: async () => (await list('/branches?per_page=100')).map(b => b.name),
      closeReview: async (number, comment) => {
        if (comment) await c.call(base + '/issues/' + number + '/comments', { method: 'POST', body: JSON.stringify({ body: comment }) });
        return c.call(base + '/pulls/' + number, { method: 'PATCH', body: JSON.stringify({ state: 'closed' }) });
      },
      deleteBranch: name => c.call(base + '/git/refs/heads/' + String(name).split('/').map(encodeURIComponent).join('/'), { method: 'DELETE' }),
    };
  }
  /** Visibility of a repository, plan of its organization (read only by its administrators: '' otherwise) and who owns it: user, organization, '' when it cannot be told. */
  async function repoInfo(where, remote) {
    const c = await client(where);
    const r = await c.call('/repos/' + remote.org + '/' + remote.repo);
    let refused = 0;
    const read = route => c.send(route).catch(e => { if (e.code === 'GITHUB_RATE_LIMIT') throw e; refused = e.status || Number(/\b(4\d\d)\b/.exec(e.message)?.[1]) || 1; return null; });
    const o = where.kind === 'gitlab' ? (await read('/projects/' + enc(remote.org + '/' + remote.repo)))?.namespace : await read('/orgs/' + enc(remote.org));
    const owner = where.kind === 'gitlab' ? { user: 'user', group: 'organization' }[o?.kind] : r.owner?.type ? (r.owner.type === 'User' ? 'user' : 'organization') : o ? 'organization' : refused === 404 ? 'user' : '';
    return { visibility: r.visibility || (r.private ? 'private' : 'public'), plan: where.kind === 'github' ? o?.plan?.name || '' : '', owner: owner || '' };
  }
  return { describe, adapter, token, client, status, tokenPage, storeToken, forgetToken, cloneUrl, createRepo, lookupRepo, repoFacts, mayDelete, deleteRepo, listRepos, publish, parseRemote, repoApi, repoInfo, ciKeys, forgetKeys, ciRemove, ciCall };
}

module.exports = { createFleetForge, parseRemote, PROTOCOLS };
