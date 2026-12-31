'use strict';
const { execFile } = require('node:child_process');
const fs = require('node:fs/promises');
const path = require('node:path');
const { promisify } = require('node:util');
const exec = promisify(execFile);
const { splitTag } = require('./project.cjs');
function commandEnvironment(environment = process.env) {
  const env = { ...environment, GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0' };
  const count = Number(env.GIT_CONFIG_COUNT || 0);
  // Some extension hosts drop empty values from the inherited Git configuration.
  // Git refuses to run if any entry in a numbered configuration block is absent.
  if (Number.isSafeInteger(count) && count > 0) {
    const keys = Object.keys(env).filter(key => /^GIT_CONFIG_KEY_\d+$/.test(key))
      .map(key => Number(key.slice('GIT_CONFIG_KEY_'.length)))
      .filter(index => index < count)
      .sort((a, b) => a - b);
    const entries = keys.map(index => [env['GIT_CONFIG_KEY_' + index], env['GIT_CONFIG_VALUE_' + index] ?? '']);
    if (keys.length !== count || keys.some(index => !Object.hasOwn(env, 'GIT_CONFIG_VALUE_' + index))) {
      for (const key of Object.keys(env)) {
        if (/^GIT_CONFIG_(?:KEY|VALUE)_\d+$/.test(key)) delete env[key];
      }
      env.GIT_CONFIG_COUNT = String(entries.length);
      entries.forEach(([key, value], index) => {
        env['GIT_CONFIG_KEY_' + index] = key;
        env['GIT_CONFIG_VALUE_' + index] = value;
      });
    }
  }
  return env;
}

async function command(bin, cwd, args, stdin, extraEnv) {
  try {
    const operation = exec(bin, args, { cwd, windowsHide: true, timeout: 60000, maxBuffer: 8 * 1024 * 1024, env: { ...commandEnvironment(), ...extraEnv } });
    if (stdin !== undefined && operation.child.stdin) {
      operation.child.stdin.on('error', () => {});
      operation.child.stdin.end(stdin);
    }
    const { stdout } = await operation;
    return stdout.endsWith('\0') ? stdout : stdout.trimEnd();
  } catch (e) {
    if (e.code === 'ENOENT') throw Object.assign(new Error('Executable or working directory not found.'), {code:e.code});
    if (/gh auth login|not logged into any github/i.test(e.stderr || ''))
      throw Object.assign(new Error('Sign in to GitHub CLI before continuing.'), {code:'GH_LOGIN'});
    if (stdin !== undefined) throw new Error('GitHub CLI could not complete the request. Check authentication and permissions.');
    const message = String(e.stderr || e.message).trim();
    const status = /\bHTTP (\d{3})\b/.exec(message)?.[1];
    throw Object.assign(new Error(message), status ? { status: Number(status) } : {});
  }
}
function parseStatus(raw) {
  const rows = raw.split('\0').filter(Boolean);
  const state = { branch: '', upstream: '', ahead: 0, behind: 0, files: [], conflict: false };
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    if (row.startsWith('# branch.head ')) state.branch = row.slice(14);
    else if (row.startsWith('# branch.upstream ')) state.upstream = row.slice(18);
    else if (row.startsWith('# branch.ab ')) { const m = /\+(\d+) -(\d+)/.exec(row); if (m) { state.ahead = +m[1]; state.behind = +m[2]; } }
    else if (row.startsWith('? ')) state.files.push({ path: row.slice(2), code: '??' });
    else if (row.startsWith('1 ') || row.startsWith('2 ') || row.startsWith('u ')) {
      const n = row[0] === '1' ? 8 : row[0] === '2' ? 9 : 10;
      const parts = row.split(' '); const path = parts.slice(n).join(' ');
      const file = { path, code: parts[1] };
      if (row[0] === '2') file.original = rows[++i];
      if (row[0] === 'u') state.conflict = true;
      state.files.push(file);
    }
  }
  return state;
}
function numeric(id) { const s = String(id); if (!/^\d+$/.test(s)) throw new Error('Invalid identifier'); return s; }
const { createQueue, retryGitLock } = require('./queue.cjs');

function createGit({ git = 'git', gh = 'gh', run = command } = {}) {
  const invoke = run;
  run = async (bin, dir, ...args) => {
    try { return await invoke(bin, dir, ...args); }
    catch (error) {
      if (error.code !== 'ENOENT') throw error;
      if (dir && !(await fs.stat(dir).catch(()=>null))?.isDirectory()) throw Error('Repository directory not found. Refresh projects.');
      if (bin === gh) throw Object.assign(Error('GitHub CLI not found. Install gh or correct corral.githubCliPath.'),{code:'GH_MISSING'});
      throw Error('Git not found. Check corral.gitPath.');
    }
  };
  const g = (dir, ...args) => retryGitLock(() => run(git, dir, args));
  const githubRepository = async dir => {
    const origin = await g(dir, 'remote', 'get-url', 'origin');
    const match = /^(?:https:\/\/github\.com\/|ssh:\/\/git@github\.com\/|git@github\.com:)([\w.-]+\/[\w.-]+?)(?:\.git)?\/?$/i.exec(origin);
    if (!match) throw new Error('This operation goes through the GitHub CLI: it needs a github.com origin.');
    return match[1];
  };
  const h = async (dir, ...args) => run(gh, dir, [...args, '--repo', await githubRepository(dir)]);
  const queue = createQueue();
  async function status(dir) {
    const s = parseStatus(await g(dir, 'status', '--porcelain=v2', '--branch', '-z'));
    for (const ref of ['MERGE_HEAD', 'CHERRY_PICK_HEAD', 'REVERT_HEAD', 'REBASE_HEAD']) {
      if (await g(dir, 'rev-parse', '--verify', '--quiet', ref).then(() => true, () => false)) s.conflict = true;
    }
    return s;
  }
  async function defaultBranch(dir) {
    const ref = await g(dir, 'symbolic-ref', '--short', 'refs/remotes/origin/HEAD').catch(() => '');
    if (ref.startsWith('origin/')) return ref.slice(7);
    throw new Error('Default branch unknown. Run git remote set-head origin -a before publishing.');
  }
  async function protect(dir, branch) {
    if (['main', 'master'].includes(branch) || branch === await defaultBranch(dir)) throw new Error('Create a work branch first.');
  }
  function guard(s, clean = false) {
    if (!s.branch || s.branch === '(detached)' || s.conflict) throw new Error('Resolve the active Git operation or switch to a branch first.');
    if (clean && s.files.length) throw new Error('Commit the local changes first (Changes: Save, then Commit), or stash them.');
  }
  /** On the default branch, a work branch first: the one given, or one named from the message (feat(x): y → feat/y). */
  async function workBranch(dir, s, message, branch) {
    const main = await defaultBranch(dir).catch(() => 'main');
    if (s.branch !== main && !['main', 'master'].includes(s.branch) && !branch) return;
    let name = branch;
    if (!name) {
      const m = /^(\w+)(?:\([^)]*\))?!?:\s*(.+)$/.exec(message.split('\n')[0].trim());
      const slug = (m ? m[2] : message).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'work';
      name = (m ? m[1] : 'feat') + '/' + slug;
    }
    await g(dir, 'check-ref-format', '--branch', name);
    if (name === s.branch) return;
    await g(dir, 'switch', '-c', name);
  }
  /** Operations that change a repository run one after the other (they wait, they never fail for being second). */
  function exclusive(dir, task) {
    return queue.run(dir, task);
  }
  /** How far both sides are, and how many commits bring a change the other side lacks: a rewritten history has none. */
  async function sides(dir, remote) {
    const count = (...a) => g(dir, 'rev-list', '--count', ...a).then(Number, () => 0);
    const [ahead, behind, onlyHere, onlyThere] = [await count(remote + '..HEAD'), await count('HEAD..' + remote),
      await count('--cherry-pick', '--right-only', '--no-merges', remote + '...HEAD'), await count('--cherry-pick', '--left-only', '--no-merges', remote + '...HEAD')];
    return { ahead, behind, onlyHere, onlyThere };
  }
  return {
    remoteProjects: async (dir, owner) => {
      if (!/^[a-zA-Z0-9][a-zA-Z0-9-]{0,38}$/.test(owner)) throw new Error('Invalid GitHub owner.');
      return JSON.parse(await run(gh, dir, [
        'repo', 'list', owner, '--limit', '200', '--json', 'nameWithOwner,url,visibility,isArchived',
      ])).map(repo => ({
        name: repo.nameWithOwner,
        url: repo.url,
        detail: repo.visibility + (repo.isArchived ? ' · Archived' : ''),
      }));
    },
    createRemoteProject: async (dir, repository) => {
      if (!/^[a-zA-Z0-9][a-zA-Z0-9-]{0,38}\/[a-zA-Z0-9_.-]{1,100}$/.test(repository)) {
        throw new Error('Enter a GitHub repository as owner/name.');
      }
      return run(gh, dir, ['repo', 'create', repository, '--private']);
    },
    status,
    githubIdentity: async dir => JSON.parse(await run(gh, dir, ['api', '--hostname', 'github.com', 'user'])).login,
    githubPermission: async (dir, login) => {
      const repository = await githubRepository(dir);
      return JSON.parse(await run(gh, dir, [
        'api', '--hostname', 'github.com', 'repos/' + repository + '/collaborators/' + encodeURIComponent(login) + '/permission',
      ])).permission;
    },
    origin: dir => g(dir, 'remote', 'get-url', 'origin'),
    trackedFiles: async dir => (await g(dir, 'ls-files', '-z')).split('\0').filter(Boolean),
    githubApi: async (dir, subpath = '', options = {}) => {
      const repository = await githubRepository(dir);
      const args = ['api', '--hostname', 'github.com', 'repos/' + repository + subpath];
      if (options.paginate) args.push('--paginate', '--jq', '.[] | @json');
      if (options.method || options.body) args.push('--method', options.method || 'POST');
      if (options.body) args.push('--input', '-');
      const output = await run(gh, dir, args, options.body && JSON.stringify(options.body));
      if (options.paginate) return output ? output.split('\n').map(line => JSON.parse(line)) : [];
      return output ? JSON.parse(output) : null;
    },
    setGithubVariable: async (dir, name, value) => {
      const repo = await githubRepository(dir);
      return run(gh, dir, ['variable', 'set', name, '--repo', repo, '--body', value]);
    },
    setGithubTeamPermission: async (dir, team, permission) => {
      if (!/^[a-zA-Z0-9][a-zA-Z0-9-]*$/.test(team) || !['pull', 'triage', 'push', 'maintain', 'admin'].includes(permission)) {
        throw Error('Invalid GitHub team or permission.');
      }
      const repository = await githubRepository(dir);
      const org = repository.split('/')[0];
      await run(gh, dir, ['api', '--hostname', 'github.com',
        'orgs/' + org + '/teams/' + team + '/repos/' + repository, '--method', 'PUT', '--input', '-'],
      JSON.stringify({ permission }));
    },
    githubCollaboration: async dir => {
      const repo = await githubRepository(dir);
      const request = async resource => JSON.parse(await run(gh, dir, [
        'api', '--hostname', 'github.com', 'repos/' + repo + '/' + resource + '?per_page=50',
      ]));
      const [rules, teams] = await Promise.allSettled([request('rulesets'), request('teams')]);
      return [
        ...(rules.status === 'fulfilled' && Array.isArray(rules.value)
          ? rules.value.map(rule => ({ name: rule.name, detail: 'Ruleset · ' + rule.enforcement }))
          : [{ name: 'Rulesets', detail: 'Unavailable with the connected GitHub account' }]),
        ...(teams.status === 'fulfilled' && Array.isArray(teams.value)
          ? teams.value.map(team => ({ name: team.name, detail: 'Team · ' + team.permission }))
          : [{ name: 'Teams', detail: 'Unavailable with the connected GitHub account' }]),
      ];
    },
    setGithubSecret: (dir, name, value, environment) => exclusive(dir, async () => {
      if (!/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(name) || typeof value !== 'string' || !value) {
        throw new Error('Invalid secret.');
      }
      const repository = await githubRepository(dir);
      const args = ['secret', 'set', name, '--repo', repository];
      if (environment) args.push('--env', environment);
      await run(gh, dir, args, value);
    }),
    branches: dir => g(dir, 'for-each-ref', '--format=%(refname:short)', 'refs/heads'),
    switchBranch: (dir, name) => exclusive(dir, async () => {
      // local changes go along when they do not touch the files that differ; git refuses (and says which) otherwise
      guard(await status(dir));
      await g(dir, 'check-ref-format', '--branch', name);
      await g(dir, 'show-ref', '--verify', 'refs/heads/' + name);
      await g(dir, 'switch', name); return status(dir);
    }),
    createBackup: (dir, destination) => exclusive(dir, async () => {
      const parent = path.dirname(destination);
      const temporary = await fs.mkdtemp(path.join(parent, '.corral-backup-'));
      try {
        const bundle = path.join(temporary, 'repository.bundle');
        await g(dir, 'bundle', 'create', bundle, '--all');
        await g(dir, 'bundle', 'verify', bundle);
        await fs.link(bundle, destination);
      } finally {
        await fs.rm(temporary, { recursive: true, force: true });
      }
    }),
    restoreBackup: (bundle, parent, name, mirror = false) => exclusive(parent, async () => {
      if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,80}$/.test(name)) throw new Error('Invalid folder name.');
      const source = await fs.realpath(bundle);
      if (!(await fs.stat(source)).isFile()) throw new Error('Select a Git bundle file.');
      await g(parent, 'bundle', 'list-heads', source);
      const destination = await fs.mkdtemp(path.join(await fs.realpath(parent), name + '-'));
      try {
        await g(parent, 'clone', mirror ? '--mirror' : '--no-local', '--', source, destination);
        await g(destination, 'config', '--local', '--remove-section', 'remote.origin');
        return destination;
      } catch (error) {
        await fs.rm(destination, { recursive: true, force: true });
        throw error;
      }
    }),
    initialize: dir => exclusive(dir, async () => {
      await g(dir, 'init', '--initial-branch=main', '--', '.');
    }),
    clone: (dir, url, name) => exclusive(dir, async () => {
      if (!/^(https:\/\/[^\s]+|ssh:\/\/[^\s]+|git@[^\s:]+:[^\s]+)$/.test(url) || !/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(name)) throw new Error('Invalid repository URL or folder name.');
      await g(dir, 'clone', '--', url, name);
    }),
    diff: async (dir, file) => {
      const s = await status(dir);
      if (!s.files.some(f => f.path === file)) throw new Error('Select a changed file.');
      return g(dir, '--literal-pathspecs', 'diff', 'HEAD', '--', file);
    },
    diagnostics: async dir => {
      const s = await status(dir);
      const remote = await g(dir, 'remote', 'get-url', 'origin').then(() => true, () => false);
      const checks = [{name:'Git operation',ok:!s.conflict},{name:'Attached branch',ok:s.branch !== '(detached)'},{name:'Origin configured',ok:remote},{name:'Working tree clean',ok:!s.files.length},{name:'Upstream not diverged',ok:!(s.ahead && s.behind)}];
      return checks;
    },
    sync: dir => exclusive(dir, async () => {
      guard(await status(dir));
      await g(dir, 'fetch', '--prune', '--force', 'origin');
      const s = await status(dir); guard(s);
      if (!s.upstream || !s.upstream.startsWith('origin/')) throw new Error('No origin upstream. Publish the work branch first.');
      if (s.ahead && s.behind) throw new Error('Branches diverged. Review the differences in VS Code; no automatic merge.');
      if (s.behind) await g(dir, 'merge', '--ff-only', s.upstream);
      return status(dir);
    }),
    /**
     * What a forced operation would throw away, after a fetch: the local commits not on origin, the commits of origin
     * not here, the local changes. Read before asking for the confirmation.
     */
    forcePreview: dir => exclusive(dir, async () => {
      guard(await status(dir));
      await g(dir, 'fetch', '--prune', '--force', 'origin');
      const s = await status(dir); guard(s);
      const remote = 'refs/remotes/origin/' + s.branch;
      const has = await g(dir, 'show-ref', '--verify', '--quiet', remote).then(() => true, () => false);
      const log = range => g(dir, 'log', '--format=%h %s', '-n', '20', range).then(t => t.split('\n').filter(Boolean), () => []);
      return { branch: s.branch, published: has, isDefault: s.branch === await defaultBranch(dir).catch(() => 'main'), files: s.files.length,
        localOnly: has ? await log(remote + '..HEAD') : [], remoteOnly: has ? await log('HEAD..' + remote) : [],
        ...(has ? await sides(dir, remote) : { ahead: 0, behind: 0, onlyHere: 0, onlyThere: 0 }) };
    }),
    /**
     * The local branch becomes origin's (git reset --hard). Kept first: the current commit in the branch
     * corral-backup/<branch>, and the local changes, untracked files included, in a stash.
     */
    overwriteLocal: dir => exclusive(dir, async () => {
      const s = await status(dir); guard(s);
      await g(dir, 'fetch', '--prune', '--force', 'origin');
      const remote = 'refs/remotes/origin/' + s.branch;
      if (!await g(dir, 'show-ref', '--verify', '--quiet', remote).then(() => true, () => false)) throw new Error(s.branch + ' is not on origin: nothing to take from it.');
      const backup = 'corral-backup/' + s.branch;
      await g(dir, 'branch', '-f', backup, 'HEAD');
      let stashed = false;
      if (s.files.length) { await g(dir, 'stash', 'push', '--include-untracked', '-m', 'corral: before taking origin/' + s.branch); stashed = true; }
      await g(dir, 'reset', '--hard', remote);
      return { ...(await status(dir)), backup, stashed };
    }),
    /**
     * origin's branch becomes the local one (push --force-with-lease against the tip just fetched: refused if someone
     * pushed meanwhile). Never on the default branch, unless `defaultBranch` says it was asked for. The tip replaced is
     * kept locally in corral-backup/origin-<branch>.
     */
    overwriteRemote: (dir, { defaultBranch: allowed = false } = {}) => exclusive(dir, async () => {
      const s = await status(dir); guard(s);
      if (!allowed && (['main', 'master'].includes(s.branch) || s.branch === await defaultBranch(dir).catch(() => 'main'))) throw new Error('Never forced on the default branch: its history is shared. Work on a branch, then a pull request.');
      await g(dir, 'fetch', '--prune', '--force', 'origin');
      const remote = 'refs/remotes/origin/' + s.branch;
      const tip = await g(dir, 'rev-parse', '--verify', '--quiet', remote).catch(() => '');
      let backup = '';
      if (tip) { backup = 'corral-backup/origin-' + s.branch; await g(dir, 'branch', '-f', backup, tip); }
      await g(dir, 'push', '--force-with-lease=refs/heads/' + s.branch + ':' + (tip || ''), '--set-upstream', 'origin', 'HEAD:refs/heads/' + s.branch);
      return { ...(await status(dir)), backup, replaced: tip.slice(0, 7) };
    }),
    start: (dir, name) => exclusive(dir, async () => {
      guard(await status(dir));
      if (!/^(feat|fix|docs|chore|refactor|test)\/[a-zA-Z0-9][a-zA-Z0-9._/-]*$/.test(name)) throw new Error('Use a work branch such as feat/my-feature.');
      await g(dir, 'check-ref-format', '--branch', name);
      await g(dir, 'switch', '-c', name); return status(dir);
    }),
    /** Save the work: the files go to the index (git add), ready to be committed; nothing is committed yet. */
    stage: (dir, paths) => exclusive(dir, async () => {
      const s = await status(dir); guard(s);
      const allowed = new Set(s.files.flatMap(f => [f.path, f.original].filter(Boolean)));
      const list = Array.isArray(paths) && paths.length ? paths : [...allowed];
      if (list.some(p => typeof p !== 'string' || !allowed.has(p))) throw new Error('File selection changed. Refresh first.');
      if (list.length) await g(dir, '--literal-pathspecs', 'add', '-A', '--', ...list);
      return status(dir);
    }),
    unstage: (dir, paths) => exclusive(dir, async () => {
      const s = await status(dir); guard(s);
      const list = Array.isArray(paths) && paths.length ? paths : s.files.filter(f => f.code[0] !== '.' && f.code !== '??').map(f => f.path);
      if (list.length) await g(dir, '--literal-pathspecs', 'restore', '--staged', '--', ...list).catch(() => g(dir, '--literal-pathspecs', 'reset', '-q', '--', ...list));
      return status(dir);
    }),
    /**
     * Commit: the files picked (added first) and what is already saved in the index. On the default branch, a work branch
     * is created first (`branch`, or one named from the message: feat: x → feat/x), so main is never committed to.
     */
    save: (dir, message, paths, { branch } = {}) => exclusive(dir, async () => {
      const s = await status(dir); guard(s);
      if (!message.trim()) throw new Error('Enter a commit message.');
      const allowed = new Set(s.files.flatMap(f => [f.path, f.original].filter(Boolean)));
      const list = Array.isArray(paths) ? paths : [];
      if (list.some(p => typeof p !== 'string' || !allowed.has(p))) throw new Error('File selection changed. Refresh first.');
      const staged = s.files.some(f => f.code[0] !== '.' && f.code !== '??');
      if (!list.length && !staged) throw new Error('Nothing to commit: pick files or save them first.');
      await workBranch(dir, s, message, branch);
      if (list.length) await g(dir, '--literal-pathspecs', 'add', '-A', '--', ...list);
      await g(dir, 'commit', '-m', message);
      return status(dir);
    }),
    /** Quick push: commit (as above) then publish the branch, in one action. */
    quickPush: (dir, message, paths, { branch } = {}) => exclusive(dir, async () => {
      const s0 = await status(dir); guard(s0);
      const list = Array.isArray(paths) ? paths : [];
      const staged = s0.files.some(f => f.code[0] !== '.' && f.code !== '??');
      if (list.length || staged) {
        if (!message.trim()) throw new Error('Enter a commit message.');
        await workBranch(dir, s0, message, branch);
        if (list.length) await g(dir, '--literal-pathspecs', 'add', '-A', '--', ...list);
        await g(dir, 'commit', '-m', message);
      }
      const s = await status(dir);
      await protect(dir, s.branch);
      await g(dir, 'push', '--set-upstream', 'origin', 'HEAD:refs/heads/' + s.branch);
      return status(dir);
    }),
    /**
     * An urgent fix: one commit on the default branch, pushed straight to it (no work branch, no pull request). It starts
     * from the tip of origin, so nothing else leaves with it: from another branch, the picked files are carried over and
     * the branch is taken back afterwards. The rights are those of the account: a protected branch takes the push of an
     * account allowed to bypass it, else the forge refuses and the changes come back as they were. Never forced.
     */
    hotfix: (dir, message, paths) => exclusive(dir, async () => {
      const s = await status(dir); guard(s);
      if (!message.trim()) throw new Error('Enter a commit message.');
      const allowed = new Set(s.files.flatMap(f => [f.path, f.original].filter(Boolean)));
      const list = Array.isArray(paths) ? paths : [];
      if (list.some(p => typeof p !== 'string' || !allowed.has(p))) throw new Error('File selection changed. Refresh first.');
      const staged = s.files.filter(f => f.code[0] !== '.' && f.code !== '??').flatMap(f => [f.path, f.original].filter(Boolean));
      if (!list.length && !staged.length) throw new Error('Nothing to commit: pick files or save them first.');
      const base = await defaultBranch(dir);
      const ref = 'refs/remotes/origin/' + base;
      await g(dir, 'fetch', '--prune', '--force', 'origin');
      const ahead = await g(dir, 'log', '--format=%h %s', '-n', '10', ref + '..refs/heads/' + base).catch(() => '');
      if (ahead) throw new Error(base + ' has local commits that would leave with the hotfix. Publish them through a pull request, or take origin again, first:\n' + ahead);
      // no review follows: the credentials are looked for now
      const { findings } = await require('./security.cjs').scanTrackedFiles(dir, [...new Set([...list, ...staged])]);
      if (findings.length) throw new Error('Possible credentials in ' + findings.map(f => f.name).join(', ') + '. Nothing was committed.');
      const moved = s.branch !== base;
      const back = async () => { if (moved) await g(dir, 'switch', s.branch); };
      if (moved) await g(dir, 'switch', base).catch(e => { throw new Error('These files differ between ' + s.branch + ' and ' + base + ': the hotfix cannot be carried over. ' + e.message); });
      try { await g(dir, 'merge', '--ff-only', ref); }
      catch (e) { await back(); throw new Error('The changes touch files that moved on origin/' + base + ': synchronize first. ' + e.message); }
      const tip = await g(dir, 'rev-parse', 'HEAD');
      try {
        if (list.length) await g(dir, '--literal-pathspecs', 'add', '-A', '--', ...list);
        // the guard hook of Corral lets this commit through on the default branch; its other checks (.env, keys) still run
        await run(git, dir, ['commit', '-m', message], undefined, { CORRAL_ALLOW_DEFAULT: '1' });
        await g(dir, 'push', 'origin', 'HEAD:refs/heads/' + base);
      } catch (e) {
        await g(dir, 'reset', '--soft', tip);
        await back().catch(() => {});
        const refused = /GH006|GH013|protected branch|rule violations|not allowed to push|pre-receive hook declined/i.test(e.message);
        throw new Error((refused ? 'origin refuses a direct push to ' + base + ': this account may not bypass its protection (bypass list of the ruleset, on the forge). ' : '') + 'Nothing was published; the changes are still here. ' + e.message);
      }
      const sha = await g(dir, 'rev-parse', '--short', 'HEAD');
      await back().catch(() => {});
      return { ...(await status(dir)), base, sha };
    }),
    publish: dir => exclusive(dir, async () => {
      const s = await status(dir); guard(s);
      await protect(dir, s.branch);
      await g(dir, 'push', '--set-upstream', 'origin', 'HEAD:refs/heads/' + s.branch);
      return status(dir);
    }),
    /** A pull request from `head` (default: the current branch) into `base` (default: the default branch). */
    review: (dir, forge, { head, base } = {}) => exclusive(dir, async () => {
      const s = await status(dir); guard(s);
      const from = head || s.branch;
      const into = base || await defaultBranch(dir);
      if (from === into) throw new Error('Choose two different branches.');
      for (const b of [from, into]) await g(dir, 'check-ref-format', '--branch', b);
      if (from === s.branch) {
        if (!s.upstream || s.ahead) throw new Error('Publish the branch first.');
        if (s.upstream !== 'origin/' + s.branch) throw new Error('Publish to the matching origin branch first.');
      } else if (!await g(dir, 'show-ref', '--verify', '--quiet', 'refs/remotes/origin/' + from).then(() => true, () => false)) throw new Error(from + ' is not published.');
      const subject = await g(dir, 'log', '-1', '--pretty=%s', 'refs/remotes/origin/' + from).catch(() => from);
      if (forge) return forge.openReview(from, subject, into);
      const existing = JSON.parse(await h(dir, 'pr', 'list', '--head', from, '--base', into, '--state', 'open', '--json', 'url'));
      return existing[0]?.url || await h(dir, 'pr', 'create', '--head', from, '--base', into, '--fill');
    }),
    /**
     * After a merge on the forge: the published branch is gone and its work is in the default branch. The repository
     * goes back to the default branch (fast-forward), and the local branch is marked "to delete" (git config
     * branch.<name>.corralDelete), deleted only when the user says so.
     */
    afterMerge: dir => exclusive(dir, async () => {
      const s = await status(dir); guard(s);
      await g(dir, 'fetch', '--prune', '--force', 'origin');
      const main = await defaultBranch(dir);
      const marked = [];
      const rows = (await g(dir, 'for-each-ref', '--format=%(refname:short)%00%(upstream:track)%00%(upstream)', 'refs/heads')).split('\n').filter(Boolean).map(l => l.split('\0'));
      for (const [name, track, upstream] of rows) {
        if (name === main || !upstream || !/\[gone\]/.test(track)) continue;
        // merged: reachable from the default branch, or its changes are all in it (squash merge)
        const merged = await g(dir, 'merge-base', '--is-ancestor', name, 'origin/' + main).then(() => true, () => false)
          || !(await g(dir, 'diff', '--name-only', 'origin/' + main + '...' + name).catch(() => 'x')).trim()
          || !(await g(dir, 'cherry', 'origin/' + main, name).catch(() => '+')).split('\n').some(l => l.startsWith('+'));
        if (!merged) continue;
        await g(dir, 'config', 'branch.' + name + '.corralDelete', 'true');
        marked.push(name);
      }
      const now = await status(dir);
      if (marked.includes(now.branch)) {
        await g(dir, 'switch', main);
        await g(dir, 'merge', '--ff-only', 'origin/' + main).catch(() => {});
      }
      return { status: await status(dir), marked };
    }),
    deleteMarked: (dir, name) => exclusive(dir, async () => {
      await g(dir, 'check-ref-format', '--branch', name);
      if ((await g(dir, 'config', '--get', 'branch.' + name + '.corralDelete').catch(() => '')).trim() !== 'true') throw new Error(name + ' is not marked to delete.');
      if ((await status(dir)).branch === name) throw new Error('Switch to another branch first.');
      await g(dir, 'branch', '-D', name);
      return status(dir);
    }),
    /** Prepare a release from local work; only merge the reviewed GitHub head, never bypass protection.
     * Pending checks, review requirements and conflicts leave the branch and PR intact for a retry.
     */
    prepareDelivery: (dir, { message, expected, forge = null, authorize = async () => {}, report = () => {}, wait = async () => false } = {}) => exclusive(dir, async () => {
      if (!forge) await githubRepository(dir); // fail before changing anything
      let s = await status(dir); guard(s);
      if (expected && (s.branch !== expected.branch || JSON.stringify(s.files) !== JSON.stringify(expected.files)))
        throw Error('Local changes changed since confirmation. Review and retry.');
      const base = await defaultBranch(dir);
      await g(dir, 'fetch', '--prune', 'origin');
      const baseRef = 'refs/remotes/origin/' + base;
      const baseTip = await g(dir, 'rev-parse', baseRef);
      const localBase = await g(dir, 'rev-parse', 'refs/heads/' + base);
      const ancestor = (a,b) => g(dir, 'merge-base', '--is-ancestor', a,b).then(() => true, () => false);
      if (!await ancestor(localBase, baseTip)) throw Error('Local default branch contains unpublished commits or diverges. Resolve it first; no reset was performed.');
      if (s.branch === base && localBase !== baseTip) throw Error('Default branch is behind origin. Synchronize before preparing local changes.');
      if (s.files.length) {
        if (!message?.trim()) throw Error('A commit message is required.');
        await authorize('save', [s.branch, message, s.files.map(f => f.path)]);
        if (s.branch === base) await authorize('start', [base, message]);
        await workBranch(dir, s, message);
        const paths = [...new Set(s.files.flatMap(f => [f.path, f.original].filter(Boolean)))];
        await g(dir, '--literal-pathspecs', 'add', '-A', '--', ...paths);
        await g(dir, 'commit', '-m', message);
        report({ name: 'Commit', ok: true, detail: message });
      }
      s = await status(dir); guard(s, true);
      if (s.branch === base) return { ready: true, detail: 'Default branch is clean and synchronized.' };
      await protect(dir, s.branch);
      const branch = s.branch;
      const sha = await g(dir, 'rev-parse', 'HEAD');
      const fields = 'number,url,state,headRefOid,headRefName,baseRefName,isCrossRepository,mergeStateStatus,reviewDecision,statusCheckRollup';
      // the pull requests through `gh` on github.com, through the API of the forge elsewhere: the same fields
      const reviews = forge ? forge.delivery(branch, base) : {
        list: async state => JSON.parse(await h(dir, 'pr', 'list', '--head', branch, '--base', base, '--state', state, '--json', fields)),
        create: () => h(dir, 'pr', 'create', '--head', branch, '--base', base, '--fill'),
        view: async number => JSON.parse(await h(dir, 'pr', 'view', numeric(number), '--json', fields)),
        merge: (number, sha) => h(dir, 'pr', 'merge', numeric(number), '--merge', '--match-head-commit', sha),
      };
      const list = reviews.list;
      const matches = prs => prs.filter(p => !p.isCrossRepository && p.headRefName === branch && p.baseRefName === base);
      let pr = matches(await list('merged')).find(p => p.headRefOid === sha);
      if (!pr) {
        if (await ancestor(sha, baseTip)) throw Error('Branch already belongs to default history but no matching merged PR was found; clean it up from Branches.');
        const files = (await g(dir, 'diff', '--name-only', '-z', baseRef + '...HEAD')).split('\0').filter(Boolean);
        const scan = await require('./security.cjs').scanTrackedFiles(dir, files);
        if (scan.findings.length) throw Error('Possible credentials in changed files: ' + scan.findings.map(f=>f.name).join(', ') + '. Review before publishing.');
        report({name:'Credential scan',ok:true,detail:scan.checked+' scanned · '+scan.skipped+' skipped (heuristic only)'});
        await authorize('publish', [branch, sha]);
        await g(dir, 'push', '--set-upstream', 'origin', 'HEAD:refs/heads/' + branch);
        report({ name: 'Push', ok: true, detail: branch });
        pr = matches(await list('open'))[0];
        if (!pr) {
          await authorize('review', [branch, base, sha]);
          await reviews.create(await g(dir, 'log', '-1', '--pretty=%s'));
          pr = matches(await list('open'))[0];
        }
        if (!pr || pr.headRefOid !== sha) throw Error('Pull request head differs from the local commit; no merge performed.');
        report({ name: 'Pull request #' + pr.number, ok: true, url: pr.url, detail: branch + ' → ' + base });
        for (;;) {
          pr = await reviews.view(pr.number);
          if (pr.headRefOid !== sha || pr.headRefName !== branch || pr.baseRefName !== base || pr.isCrossRepository)
            throw Error('Pull request changed during preparation.');
          if (pr.state === 'MERGED') break;
          if (pr.state !== 'OPEN') throw Error('Pull request was closed without merging.');
          const checks = pr.statusCheckRollup || [];
          const failed = checks.some(c => c.state === 'FAILURE' || c.state === 'ERROR' || (c.status === 'COMPLETED' && !['SUCCESS','NEUTRAL','SKIPPED'].includes(c.conclusion)));
          const pending = checks.some(c => c.status && c.status !== 'COMPLETED' || c.state && c.state !== 'SUCCESS');
          const names = async where => (await fs.readdir(path.join(dir, where)).catch(e => { if (e.code === 'ENOENT') return []; throw e; }));
          const expectsChecks = forge?.id === 'gitlab' ? (await names('.')).includes('.gitlab-ci.yml')
            : (await Promise.all((forge ? forge.workflowDirs : ['.github/workflows']).map(names))).flat().some(n => /\.ya?ml$/i.test(n));
          if (failed || ['DIRTY','BEHIND','DRAFT'].includes(pr.mergeStateStatus) || ['CHANGES_REQUESTED','REVIEW_REQUIRED'].includes(pr.reviewDecision))
            return { ready: false, url: pr.url, detail: 'Checks, required review or branch update blocking PR #' + pr.number + ' (' + pr.mergeStateStatus + '). Resolve and retry.' };
          if (pr.mergeStateStatus === 'CLEAN' && !pending && (!expectsChecks || checks.length)) {
            await authorize('mergeDelivery', [pr.number, branch, base, sha]);
            await reviews.merge(pr.number, sha);
            pr = await reviews.view(pr.number);
            if (pr.state !== 'MERGED' || pr.headRefOid !== sha) throw Error('Merge not confirmed; branch retained.');
            break;
          }
          if (!await wait()) return { ready: false, url: pr.url, detail: 'PR #' + pr.number + ' is waiting for checks / merge eligibility. Retry after CI or review; nothing deleted.' };
        }
      }
      report({ name: 'Merged PR #' + pr.number, ok: true, url: pr.url });
      await g(dir, 'fetch', '--prune', 'origin');
      if (!await ancestor(sha, baseRef)) throw Error('Merged work is not an ancestor of the default branch (e.g. squash merge). Branch retained for manual verification.');
      s = await status(dir); guard(s, true);
      if (s.branch !== branch || await g(dir, 'rev-parse', 'HEAD') !== sha) throw Error('Local branch changed during delivery; cleanup stopped.');
      await authorize('deleteDelivery', [branch, sha, base]);
      if ((await status(dir)).files.length || await g(dir, 'rev-parse', 'HEAD') !== sha) throw Error('Working tree changed; cleanup stopped.');
      const remoteTip = await g(dir, 'rev-parse', '--verify', 'refs/remotes/origin/' + branch).catch(() => '');
      if (remoteTip && remoteTip !== sha) throw Error('Remote branch changed after merging; nothing deleted.');
      if (remoteTip) await g(dir, 'push', '--force-with-lease=refs/heads/' + branch + ':' + sha, 'origin', ':refs/heads/' + branch);
      await g(dir, 'switch', base);
      await g(dir, 'merge', '--ff-only', baseRef);
      await g(dir, 'branch', '-d', branch);
      report({ name: 'Cleanup', ok: true, detail: branch + ' → ' + base });
      return { ready: true, url: pr.url, detail: 'Merged, branch removed and default branch synchronized. Ready to prepare release.' };
    }),
    runnerInventory: async dir => {
      const repository = await githubRepository(dir);
      const scopes = ['repos/' + repository, 'orgs/' + repository.split('/')[0]];
      const settled = await Promise.allSettled(scopes.map(scope => run(gh, dir, ['api', '--paginate', scope + '/actions/runners', '--jq', '.runners[] | @json'])));
      const seen = new Set(), rows = [];
      for (const x of settled) if (x.status === 'fulfilled') for (const line of x.value.split('\n').filter(Boolean)) {
        const r = JSON.parse(line); if (seen.has(r.id)) continue; seen.add(r.id);
        rows.push({ name:r.name, id:r.id, labels:r.labels.map(l=>l.name), status:r.status, detail:[r.os,r.busy?'Busy':'Idle',...r.labels.map(l=>l.name)].join(' · ') });
      }
      return { rows, errors: settled.flatMap((x,i) => x.status === 'rejected' ? [(i ? 'Organization' : 'Repository') + ': ' + x.reason.message] : []) };
    },
    runners: async dir => {
      const inventory = await createGit({git,gh,run:invoke}).runnerInventory(dir);
      if (inventory.errors.length === 2) throw Error(inventory.errors.join(' · '));
      return inventory.rows;
    },
    pullRequests: dir => h(dir, 'pr', 'list', '--limit', '30', '--json', 'number,title,url,state,isDraft'),
    workflows: dir => h(dir, 'workflow', 'list', '--json', 'id,name,state'),
    pipelineLog: (dir, id) => h(dir, 'run', 'view', numeric(id), '--log-failed'),
    dispatch: (dir, id) => exclusive(dir, async () => h(dir, 'workflow', 'run', numeric(id))),
    createIssue: (dir, title, body) => exclusive(dir, async () => h(dir, 'issue', 'create', '--title', title, '--body', body)),
    createRelease: (dir, tag, notes) => exclusive(dir, async () => {
      const s = await status(dir); guard(s, true);
      if (!splitTag(tag)) throw new Error('Use a release tag: SemVer, with an optional prefix (v1.2.0, app@1.2.0).');
      await g(dir, 'fetch', 'origin', '--tags', '--force');
      if (await g(dir, 'show-ref', '--verify', 'refs/tags/' + tag).then(() => true, () => false)) throw new Error('Tag already exists. Choose a new version.');
      const base = await defaultBranch(dir);
      const sha = await g(dir, 'rev-parse', 'refs/remotes/origin/' + base);
      return h(dir, 'release', 'create', tag, '--target', sha, '--title', tag, '--notes', notes, '--draft', ...(splitTag(tag).pre ? ['--prerelease'] : []));
    }),
    recoverRelease: (dir, tag, notes) => exclusive(dir, async () => {
      if (!splitTag(tag)) throw new Error('Use a release tag: SemVer, with an optional prefix (v1.2.0, app@1.2.0).');
      const ref = 'refs/tags/' + tag;
      const tags = await g(dir, 'ls-remote', '--tags', 'origin', ref);
      if (!tags.split('\n').some(line => line.split('\t')[1] === ref)) {
        throw new Error('The tag does not exist on origin.');
      }
      try {
        const release = JSON.parse(await h(dir, 'release', 'view', tag, '--json', 'tagName,isDraft,url'));
        if (release.tagName !== tag) throw new Error('GitHub returned a different release tag.');
        return { url: release.url, created: false, draft: release.isDraft };
      } catch (error) {
        if (!/^release not found$/i.test(error.message.trim())) throw error;
      }
      const url = await h(dir, 'release', 'create', tag, '--verify-tag', '--title', tag,
        '--notes', notes, '--draft', ...(splitTag(tag).pre ? ['--prerelease'] : []));
      return { url, created: true, draft: true };
    }),
    publishRelease: (dir, tag) => exclusive(dir, async () => {
      if (!splitTag(tag)) throw new Error('Use a release tag: SemVer, with an optional prefix (v1.2.0, app@1.2.0).');
      const release = JSON.parse(await h(dir, 'release', 'view', tag, '--json', 'tagName,isDraft'));
      if (release.tagName !== tag || !release.isDraft) {
        throw new Error('Choose an existing draft release.');
      }
      return h(dir, 'release', 'edit', tag, '--draft=false');
    }),
    pipelines: dir => h(dir, 'run', 'list', '--limit', '15', '--json', 'databaseId,displayTitle,status,conclusion,url'),
    releases: dir => h(dir, 'release', 'list', '--limit', '15', '--json', 'name,tagName,isDraft,isPrerelease'),
    issues: dir => h(dir, 'issue', 'list', '--limit', '30', '--json', 'number,title,url'),
  };
}
module.exports = { createGit, parseStatus, command, commandEnvironment };
