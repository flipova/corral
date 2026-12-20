/**
 * The command layout: ONE table says which commands exist at the top level and what lives under each.
 * registry.mjs holds the specification of every action (arguments, options, checks, run); this file only arranges them.
 *   members: [formerName, prefix] : the former command becomes a sub-command (`prefix`), or, when it had sub-commands of its own,
 *   `prefix <sub>` (two words: `corral forge visibility private`). An empty prefix keeps the sub-command names as they were.
 * Nothing here is an alias: the former spellings are not accepted, they get an error that names the new place (see MOVED).
 */
export const LAYOUT = [
    { name: 'repos', group: 'workspace', emoji: '📋', summary: 'The repositories: list, add, clone, create, migrate, rename, status, report, per-repo .gitignore.', defaultSub: 'list',
        description: 'repos.txt is the list of repositories the fleet commands act on. One name per line; a leading # disables a repository without forgetting it. Everything about WHICH repositories exist and what is on disk lives here: `clone` (what is missing), `create` (a new repository, private by default), `status` (what the workspace really contains), `report` (Markdown overview), `ignore` (what a repository git-ignores).',
        members: [['repos', ''], ['bootstrap', 'clone'], ['init', 'create'], ['migrate', 'migrate'], ['workspace', 'status'], ['report', 'report'], ['ignore', 'ignore']] },
    { name: 'git', group: 'git', emoji: '🌿', summary: 'Git, fleet-wide: status, branch, fetch, pull, ls, grep, checkout, commit, push, exec, doctor.',
        description: 'Run git (or any command) in every selected repository at once, with the same --repo / --skip / --limit selection everywhere.',
        members: [['status', 'status'], ['branch', 'branch'], ['fetch', 'fetch'], ['pull', 'pull'], ['ls', 'ls'], ['grep', 'grep'], ['checkout', 'checkout'], ['commit', 'commit'], ['push', 'push'], ['exec', 'exec'], ['doctor', 'doctor']] },
    { name: 'branches', group: 'git', emoji: '🪢', summary: 'Branches: keep local and remote identical (sync), clean a repository, prune the merged ones.',
        description: 'The invariant is simple: what exists on the forge exists locally and the other way round. `sync` reports every difference (a branch only on one side, a branch behind or ahead, a local branch whose remote is gone) and, with --confirm <repo>, fixes it without losing anything. `clean` returns a repository to a clean base and `clean --restore` puts it back; `prune` removes the merged branches.',
        members: [['branch-sync', 'sync'], ['branch-review', 'review'], ['clean', 'clean'], ['prune', 'prune']] },
    { name: 'work', group: 'github', emoji: '🧑‍💻', summary: 'The work: branches to start and finish, pull requests, issues.',
        description: 'A work branch from the default branch, its checks, its pull request, its end. `pr` is the pull-request side of the fleet; `issue` lists and opens issues.',
        members: [['work', ''], ['prs', 'pr'], ['issue', 'issue']] },
    { name: 'release', group: 'release', emoji: '🚀', summary: 'Versions and deliveries: plan, ship, run, promote, roll back, doctor, console, and the version of each repository.',
        description: 'One branch (the default one), a version is a tag, promoting is a new tag on the same commit. `version` reads and writes the version files of each repository.',
        members: [['release', ''], ['version', 'version']] },
    { name: 'vault', group: 'secrets', emoji: '🔑', summary: 'Encrypted per-repo env + secrets, and `run` to inject them.',
        description: 'One encrypted file, outside every repository and git-ignored, holds the environment variables of every repo for dev/staging/prod, plus values shared by all. A repo entry always wins over a shared one. Nothing is ever written inside a repository: use `corral vault run --env` to inject, or `vault gen` to write files in the workspace root. The passphrase comes from CORRAL_VAULT_KEY (CI), ~/.corral/key, or a hidden prompt.',
        members: [['vault', ''], ['run', 'run']] },
    { name: 'docs', group: 'docs', emoji: '📄', summary: 'Documentation, product facts, legal drafts, SBOM, licenses.',
        description: 'Generate and edit the documentation, and the documents derived from the code: `product` (stack, catalog), `legal`, `sbom`, `licenses`.',
        members: [['docs', ''], ['product', 'product'], ['legal', 'legal'], ['sbom', 'sbom'], ['license', 'license'], ['licenses', 'licenses']] },
    { name: 'security', group: 'security', emoji: '🛡️', summary: 'Alerts, scans, hardening, the local guard, Dependabot.',
        description: 'Everything about the security posture of a repository: alerts, scans, hardening through a pull request, the local `guard` hook, and `dependabot`.',
        members: [['security', ''], ['alerts', 'overview'], ['guard', 'guard'], ['dependabot', 'dependabot']] },
    { name: 'forge', group: 'github', emoji: '🏛️', summary: 'The forge itself: settings, organization, visibility, rulesets, actions, workflows, runners, analytics, freeze.',
        description: 'What lives on GitHub, GitLab or Gitea rather than in a clone: repository settings, the organization, visibility, rulesets, the Actions allow-list, workflow files, self-hosted runners, traffic analytics, and the freeze switch.',
        members: [['forge', ''], ['settings', 'settings'], ['org', 'org'], ['visibility', 'visibility'], ['rulesets', 'rulesets'], ['actions', 'actions'], ['workflows', 'workflows'], ['runner', 'runner'], ['analytics', 'analytics'], ['freeze', 'freeze']] },
    { name: 'team', group: 'startup', emoji: '👥', summary: 'People and activity: access, inventory, stale work, DORA, usage, audit pack.',
        description: 'Who can do what and what happened: `access`, `inventory`, `stale`, `dora`, `usage`, `audit`.',
        members: [['access', 'access'], ['inventory', 'inventory'], ['stale', 'stale'], ['dora', 'dora'], ['usage', 'usage'], ['audit', 'audit']] },
    { name: 'code', group: 'node', emoji: '🧪', summary: 'The code of each repository: dependencies, fixes, engines, tests.',
        description: 'Run on the clones: `deps` (outdated, audit), `fix` (the automatic corrections), `engines` (runtime versions) and `test`.',
        members: [['deps', 'deps'], ['fix', 'fix'], ['engines', 'engines'], ['test', 'test']] },
    { name: 'tools', group: 'tools', emoji: '🧰', summary: 'Corral itself: policy, output folder, lock, skills, MCP, assistant (AI), issue tracker, terminal interface, completion, schema, public export.',
        description: 'Team policy, the central output folder, the lock, the skills, the MCP server, the terminal interface, shell completion and the JSON schema of the registry.',
        members: [['policy', 'policy'], ['out', 'out'], ['lock', 'lock'], ['skills', 'skills'], ['mcp', 'mcp'], ['ui', 'ui'], ['completion', 'completion'], ['schema', 'schema'], ['export', 'export'], ['ai', 'ai'], ['tracker', 'tracker'], ['intro', 'intro']] },
];
/** Commands that stay at the top level, as they are. */
export const KEEP = ['setup', 'upgrade', 'env', 'ci', 'history', 'script', 'gui', 'vscode', 'help'];
/**
 * Former spellings → where it is now (the new words, as typed). Not accepted as commands: the dispatcher answers with this.
 * Removed one-off commands point to the command that reaches the wanted state whatever the starting point.
 */
export const MOVED = {};
const move = (old, to) => { MOVED[old] = to; };
for (const g of LAYOUT)
    for (const [former, prefix] of g.members)
        if (former !== g.name || prefix)
            move(former, `${g.name} ${prefix}`.trim());
Object.assign(MOVED, {
    sync: 'repos sync',
    conform: 'setup --only compliance',
    align: 'upgrade',
    promote: 'release ship / release promote',
    'release conform': 'upgrade --repo <repo> --confirm <repo>',
    'release migrate': 'upgrade --repo <repo> --confirm <repo>',
    'out migrate': '(removed: nothing older to migrate)',
    releases: 'release list',
});
/** A path written with former names (`prs closeall`, `visibility public`) → the same action under the current layout. */
export function translatePath(path) {
    const w = path.split(' ');
    const to = MOVED[`${w[0]} ${w[1] ?? ''}`.trim()] ?? MOVED[w[0]];
    return to && !/[<(/]/.test(to) ? [to, ...w.slice(1)].join(' ') : path;
}
