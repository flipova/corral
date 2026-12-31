[![Translate](https://img.shields.io/badge/translate-this_page-555?style=flat-square&logo=googletranslate&logoColor=white)](https://translate.google.com/translate?sl=auto&u=https%3A%2F%2Fgithub.com%2Fflipova%2Fcorral%2Fblob%2Fmain%2Fdocs%2Fplugins.md)

# Plugins

Plugins add commands to Corral through its API. The **Plugins** screen (Tools group) lists them, enables them and runs their commands; the terminal does the same (`corral plugin …`). The plugins of Flipova live in the [corral.plugins](https://github.com/flipova/corral.plugins) library, with the tools to create, check and contribute new ones.

## Where they live

| Origin | Folder | Sharing |
|---|---|---|
| Library | `plugins/<id>/` of the corral.plugins clone of the workspace, else of the public repository cached by Corral (`corral.pluginsRepository`, `corral.pluginsFolder`) | every installation |
| Starter folder | `plugins/<id>/` of the starter folder | versioned with it: the whole fleet has the same plugins |

A plugin of the starter folder that carries the id of a library plugin replaces it (to adapt it without waiting for a new version).

## Reproducible: `corral.plugins.json`

The `corral.plugins.json` file of the starter folder (to commit) records, for each plugin, whether it is enabled, its version, where it comes from (Git repository and commit, or folder) and the **SHA-256 of its files**. A plugin whose files changed since its approval no longer runs: it shows "files changed: to approve", with the reason. One exception: a new version of a plugin of the library whose files are exactly those of its `catalog.json` (as published, so reviewed in the library) and that asks for no new permission stays enabled, and `corral.plugins.json` is updated (a notice says so). `CORRAL_PLUGINS_AUTO_UPDATE=false` in corral.env asks every time. The SHA-256 counts text files with LF line ends, so a Windows checkout gives the same. The fleet therefore runs the same plugins everywhere, or none.

## Permissions

The manifest declares what the plugin needs; Corral shows the permissions before enabling it and checks them on each call:

| Permission | What it allows |
|---|---|
| `process` | run programs, open a VS Code terminal |
| `network` | read JSON on the network (https only) |
| `files` | read and write files of the workspace (each write is confirmed) |
| `corral` | run corral commands |
| `connectors` | use the connectors of the fleet |
| `vault` | read values of the vault (asked to the user each time, with the list of keys) |
| `forge` | use the forge of the fleet (GitHub, GitLab, Gitea, Forgejo): names of the CI secrets and variables, publishing from the vault and deleting (asked each time), CI runs |
| `secrets` | keep its own secrets in VS Code |
| `accounts` | manage workspace-local authenticated work profiles and repository Git identity (confirmed) |
| `organization` | read visible organization members and work; change membership after confirmation |
| `terminals` | read the terminals open in VS Code and type in them; from a phone, agreed on the computer first, once per phone |

Each command runs in **its own process**, with a time limit: a plugin that crashes or loops does not stop VS Code. A plugin is still Node code run on the computer: enable only plugins you trust.

## Write a plugin

**New plugin** (or `corral plugin new my-plugin`) writes `plugins/my-plugin/` with:

```json
{
  "id": "my-plugin",
  "name": "My plugin",
  "version": "0.1.0",
  "main": "index.cjs",
  "engines": { "corral": ">=3.0.0" },
  "permissions": [],
  "contributes": { "commands": [{ "id": "hello", "title": "Say hello", "args": [{ "id": "who", "label": "To whom", "type": "text" }] }] },
  "l10n": { "fr": { "name": "Mon plugin", "commands": { "hello": { "title": "Dire bonjour" } } } }
}
```

```js
module.exports = {
  async hello({ who }, corral) {
    const repos = await corral.fleet();
    corral.out('Hello ' + (who || 'the team'), 'ok');
    return { rows: repos.map(r => ({ name: r.name, detail: r.cloned ? 'cloned' : 'not cloned', state: r.cloned ? 'ok' : 'warn' })) };
  },
};
```

The `corral` API: `out(text, tone)`, `show(view)` (the view as it is known so far, while the command goes on: it opens at once, and what the command returns replaces it), `fleet()`, `env(key)` (never a secret), `os`, `language` (`fr` or `en`), `pick(items, options)`, `input(question)`, `confirm(message, detail)`, `exec(program, args, options)`, `terminal(name, lines)`, `fetchJson(url)`, `readFile(path)`, `list(folder)`, `page(path)` (a Markdown file to show as a page: `{ text, images, modified }`), `terminals.list()`, `text(id)`, `screen(id)`, `type(id, text)`, `key(id, key)`, `create({ name, cwd })`, `show(id)`, `close(id)` (the terminals of VS Code, permission `terminals`), `ci(repository)` (the `ci/ci.yml` contract read and checked by Corral, permission `files`), `writeFile(path, text)`, `run(corral line)`, `ecosystem()` and `release(repository)` (permission `files`), `storage.get(key)`, `storage.set(key, value)`, `secrets.get(key)`, `secrets.set(key, value)`, `vault.resolve(repository, env, reason)`, `vault.environments()` (those of the vault, `[{ id, forge }]`), `vault.keys(repository)`, `vault.inventory()` (names only, with what is still to fill), `vault.declare(entries)` (keys to fill, no value: what has a value is never touched), `vault.fill(entries)` (values typed in a form, written only where the vault has none, an empty one waits as to fill; an entry with `from: { scope, key, env }` copies the value of another entry inside the vault, never handed to the plugin), `vault.place(repository, key, place, from)` (the place chosen for a key, after a confirmation), `vault.targets(repository, env)` (where Publish sends each key: level, environment, Dependabot, and the keys the workflows read that the vault lacks; names only), `vault.compare(entries)` (values read elsewhere, a forge variable or a provider, against the vault: same, different or absent, no value back), `vault.update(entries)` (replaces values that changed on their provider, after a confirmation naming each key; the old ones stay in the backups), `forge.info(repository)` (which forge, where its settings are, environments or not), `forge.keys(repository, { maxAge })` (`maxAge` in seconds: what was read since is enough, unless Corral changed a key; the CI secrets and variables it sees, at each level: names and dates, the value of a variable, never one of a secret), `forge.publish(repository, env, keys, reason)` (these keys sent from the vault to the forge at their planned level, after a confirmation; the values never reach the plugin), `vault.keep(names, { on, why })`, `vault.expect(repository, entries)` and `vault.describe()` (the exceptions, new keys and the places of the template of the vault, written after a confirmation), `forge.check(repository, { maxAge })` (the template, the vault and the forge side by side, no value), `forge.apply(repository, { keys, reset })` (the forge brought to the template after one confirmation; `reset`: everything but the exceptions deleted first, the name of the repository typed), `forge.remove(entries)` (secrets or variables deleted after one confirmation naming each; never at the organization level), `forge.call(repository, route, { method, body })` (CI routes in the GitHub shape, translated for each forge: reading `/actions/runs`, `/actions/workflows`, `/actions/runners`, `/actions/variables`, `/org/actions/runners`, `/org/actions/variables`, starting `/actions/workflows/{file}/dispatches`, `POST /actions/runs/{id}/rerun`, `rerun-failed-jobs`, `cancel`, `DELETE /actions/runs/{id}`, `PUT /actions/workflows/{id}/enable` or `disable`), `connector(id, action, args)`, `fetchRaw(url, { method, headers, body })`, `whereToGet(section, key)`, `offerLink(url, label)`.

A command returns:

- `{ rows: [{ name, detail, state, status }] }` to show a list under the plugin;
- `{ view: { kind: 'graph', title, nodes, edges, groups, actions } }` to open a graph view (movable nodes, arrowed wires, detail on click); a graph can carry `pos` (positions of the nodes), `via` (slots a wire goes through), `actions` (buttons of the header) and `actions` per node; a node can carry a `state` (`ok`: a green check, `run`, `wait`, `bad`), and a graph a `next` (`{ command, args, in }`: called again after `in` seconds while the view is open, its answer takes the place of the view), when `corral.features` includes `graph-live`;
- A table or a graph opens in a tab of its own, named after the plugin and the command: it can be moved, pinned, split, sent to a separate window or dragged to the side bar, and several stay open side by side. Its actions answer in that tab only. The setting `corral.pluginWindows: false` shows them over the Corral panel instead. The side bar of Corral lists quick actions and the commands of the enabled plugins.
- `{ view: { kind: 'table', title, columns, rows, actions, select } }` to open a table in full screen, always fitting the width of the window (a column takes a `width`, its share of the row; a cell `{ text, sub, tone, mono }` a second line; `group` a heading per value of a facet): each row has an `id`, `cells`, a `tone` (ok, bad, warn, run), a `url` and `actions`; an action of the header with `selection: true` receives the `ids` of the selected rows, `danger` and `confirm` (where `{n}` becomes the number) ask for a confirmation, `fields` for values. A cell is a text, or `{ text, tone }` shown as a coloured state (a matrix of states). `layout: 'vault'` with `tabs: '<facet>'` lays the table out as the Vault screen (a tab per value of the facet, with All and the counts, then one panel); its cells can also be `{ text, kind: 'code' | 'tag' | 'dots', sub, action }`, an action opening the form of that cell. A file a plugin keeps in the starter folder (`corral.<name>.json`) says so with `"$plugin": "<id>"`: the Files screen then shows it as kept by that plugin, not as a configuration without consumer. A field `type: 'picker'` is a choice with a search and levels: options `{ value, label, path: [level 1, level 2], hint }`, grouped by their path. `filters: [{ id, label, options: [{ value, label }] }]` adds a list per filter in the header, matched against `row.facets[id]` (a value or a list). The answer of the action replaces the view in place, keeping the search, the filters and the scroll.

- `{ view: { kind: 'pages', title, tabs, open, page, choose } }` to open pages with a tab each. `tabs`: `[{ id, label, title, tone }]`, `open` the id of the one that is open, `page` its content: what `corral.page(file)` gives (`text`, `images`, `modified`), with the `folder` of the file to follow its links. Choosing a tab runs the command of `choose: { command, args }` with `open`. `choice: { id, label, value, options, command }` is a list in the bar; an action with `page: '<name>'` receives the open tab under that name, one with `file` opens a file. The HTML of a text is reduced to what lays it out: no script, no style, nothing fetched. With `live: 'terminals'` the tabs are the terminals of VS Code (`items`: what `terminals.list()` gives) and Corral sends what they write; `input: { command }` and `keys: { command }` receive `terminal` with `text` or `key`.

For a multi-section workspace, include a stable `viewKey` in each table and mark navigation actions `navigation: true` (optionally `active: true`). The host shows these as a separate section navigation, and when the key or repository changes it resets search, filters, scroll and selection instead of carrying picks into unrelated views. On refresh of the same view its context is kept. An action with `inline: true` and a single field of type `select` shows as a list in the bar (the repository a view is about, for example): choosing runs the command at once, with the value under the `id` of the field. An older Corral shows a button that opens the same list. A view that shows something that moves gives `every` (seconds, 30 at least) and `again: { command, args }`: Corral runs that command again while the tab is in view, and leaves it alone while rows are selected, a dialog is open or a field is in use. `labels: false` leaves out the names of the columns when the rows show as cards, for cells that speak for themselves.

Rows that can be put in order by hand: `reorder: { command, place }` in the view, `move: '<key>'` on the rows (those of one key move together), `held: '<why>'` on those that keep their place, which the rows after them cannot pass. Each one gets a handle (mouse, finger, arrow keys) and a **First** button; `place` names the column that shows its number. Nothing is sent before **Apply**: the command then receives `order`, the keys from the first to the last, comma-separated, and its answer replaces the view.

`layout: 'diff'` renders a read-only text patch; use columns with `mono: true, preserve: true` for indentation and row tones `ok`, `bad`, `info` for additions, removals and hunk headers. Patch text is always rendered as text, never HTML. A command returning `refresh: <fleet directory>` or `refreshFleet: true` asks the host to refresh its repository state after an action.

## Buttons in the screens

Everything a plugin adds carries a badge with its name (button, menu entry, row, view, result), to know where it comes from.

A plugin can add buttons elsewhere than in the Plugins screen, through `contributes.actions`: `{ "id": "vault-export", "slot": "vault.publish", "command": "export", "title": "Other destination…" }`. The screen gives the command what it knows; only the other arguments are asked.

| Slot | Where | Arguments given |
|---|---|---|
| `vault.publish` | Vault, next to Publish | `repo`, `env` |
| `fleet` | Repositories, toolbar menu (or direct toolbar button with `placement: 'toolbar'`) | `names` (the ticked repositories) |
| `repo.tools` | Repository tools | `repo` |
| `repo.ci` | Pipelines, Contract and pipeline tab (and Runs tab with `placement: 'runs'`) | `repo` |
| `repo.runners` | Pipelines, Runners tab | `repo` |
| `branches.commit` | Branches, graph: menu of a commit | `repo`, `sha`, `ref` |
| `branches.ref` | Branches, graph: menu of a branch | `repo`, `ref` |
| `branches.drop` | Branches, graph: a branch dropped on another one | `repo`, `source`, `target` |
| `docs` | Documents, toolbar | `repo`, `version` |
| `releases` | Versions, header | `repo`, `tag` |
| `security` | Security, Protection card | `repo` |
| `home` | Home, quick actions | |

## Remove a plugin

A plugin of the starter folder is removed (trash icon, or `corral plugin remove <id>`): its folder goes to the backups of Corral (`.corral/out/backups/plugins/`), it leaves `corral.plugins.json`; commit the change. A library plugin is not removed: it is disabled.

**Install** takes a plugin from a Git repository (clone, commit recorded; for a repository of plugins, `<url>#plugins/<id>` or a choice in its `catalog.json`) or from a folder, into `plugins/` (to commit), disabled until it is approved.

## Public repository of plugins

**Publish the plugins** (Plugins screen, or `corral plugin publish`) writes every plugin, of the library and of the starter folder, into the public repository `corral.plugins` (`CORRAL_PLUGINS_REPO` in corral.env):

- each plugin in `plugins/<id>/`, as it is;
- `catalog.json`: id, name, version, permissions, slots, SHA-256 of the files and history of the versions;
- a table of the plugins in `README.md`, between two markers (the rest of the file is yours).

The **Public repository of plugins** card says whether the repository exists on the forge, whether it is cloned, what is left to write and which versions are not published yet. The button does what is missing: creation of the public repository on the forge (after confirmation), addition to `repos.txt`, clone, write. A plugin of the starter folder whose files changed without a new version gets its patch version raised, if you accept; for a library plugin, Corral reports it. Nothing is committed: the repository is reviewed and published like the other repositories of the fleet. The repository itself has its own tools (`npm run new`, `check`, `sync`, `contribute`), described in its README.

## The plugins of the library

- **`ci-graph`**: shows `ci/ci.yml` of a repository as connected nodes, in the spirit of Node-RED, and edits it (how a step runs, sub-workflow of the `ci/lib` registry with its inputs, steps added, moved or removed, tracks and parallel lanes). Corral checks each change and shows it before writing; the file is written in version 3. A contract in version 1 or 2 is no longer read: the graph offers **Upgrade to version 3** (or `corral ci upgrade`). **Graph view** is in Pipelines, Contract and pipeline tab, and **Pipeline graph** in Repository tools.
- **`github-forge`** (`process`, `vault`): publishes the vault to GitHub through the GitHub CLI, each entry at its level: repository, environment, organization (where GitHub allows it) and Dependabot (see the Vault page). Enabled, it takes the **Publish** button of the Vault screen for GitHub; its **On GitHub…** and **Tidy GitHub** buttons list the remote variables and secrets compared with the vault and delete those no longer used. A secret goes to `gh` through the standard input, never as an argument.
- **`release-graph`**: **Graph view** in Versions: the versions of a repository as a graph, one lane per channel (stable, rc, beta, alpha), a wire to the next version of its channel and from a pre-release to the stable version it became.
- **`release-flow`** (`process`, `files`): **Ecosystem flow** in Versions and **Release flow** in Repositories: the linked repositories of `repos.deps.txt` as a flow, one column per wave, a wire per direct dependency, arrows in the direction of the flow. Each repository shows its last version, the commits since and the version the pipeline will compute for the chosen channel and kind of version (advised per repository, patch, minor, major, next). **Release the ecosystem** runs `release.yml` of each repository wave by wave, waits until the wave is delivered before the next one, stops on a failing pipeline and resumes where it stopped.
- **`forge-settings`** (`process`): **Forge settings** in the Protection card of the Security screen, and in the Repositories menu for the fleet: what conformity cannot see in the files, checked and applied on the forge. On GitHub: a ruleset on the default branch (pull request, approvals), protected version tags, Dependabot alerts and security updates, secret scanning and push protection, private vulnerability reporting, the token of the workflows (read-only, may open pull requests), merge settings, wiki, description and topics. On GitLab: protected default branch, approvals, protected tags, pipeline and threads resolved before merge. Each change is confirmed; `FORGE_POLICY_APPROVALS` and `FORGE_POLICY_SKIP` (corral.env) adjust the policy.
- **`workflow-runs`** (`process`): **Runs on the forge** in Pipelines and Repository tools, and in the Repositories menu. A table of the runs (result, workflow, branch, event, start, duration) with search, filter and selection: rerun (or only the failed jobs), cancel, delete, one by one or in bulk. **Clean up** deletes in bulk the finished runs that failed, were cancelled or are older than N days (the last run of each workflow is kept); a run in progress is never deleted. **Workflows** lists the workflows to run, enable or disable. GitHub through `gh`, GitLab through `glab`.
- **`workflow-files`** (`process`, `forge`): **Workflow files** in Pipelines. The workflow files of the default branch beside what the forge has registered, with the runs of each: a file the forge does not read, a workflow on another branch only, a workflow whose file is gone but that its runs keep in the list. Deletes files (pull request, or commit on the default branch) and their runs, after a confirmation with the exact list; a run in progress is never deleted. GitHub, GitLab, Gitea and Forgejo.
- **`branch-ops`**: acts on the graph of the branches (Branches, Graph tab): menu of a commit, menu of a branch, and a branch dropped on another one to merge it. It brings the `branches.commit`, `branches.ref` and `branches.drop` slots, which other plugins can use too.
- **`oss-tools`** (`network`, `secrets`): reads, for a repository (Repository tools) or the selected repositories (Repositories menu): the open errors of **GlitchTip** or **Sentry**, the availability in an **Uptime Kuma** status page, the quality gate and measures of **SonarQube**, the last pipeline of **Woodpecker CI**. It also declares a release in GlitchTip or Sentry (Versions screen). A tool that does not answer is reported on its row, without stopping the others.
- **`vault-cloud`**: **Hosting platform…** next to Publish, in the Vault screen:

| Platform | Through | Where the values go |
|---|---|---|
| Supabase | Management API | secrets of the Edge Functions (Supabase refuses names starting with `SUPABASE_`) |
| Cloudflare Workers, Pages | API | secrets of the Worker; production or preview variables |
| Vercel, Netlify | API | production, preview or development variables |
| Render, Heroku | API | variables of the service; config vars of the app |
| Fly.io, Railway | GraphQL API | secrets of the app; variables of the environment and the service |
| Doppler | API | secrets of the config (dev, stg, prd) |
| Expo (EAS) | `eas env:push` CLI, installed when missing | production, preview or development variables |

The identifiers are asked once per platform and per repository (`{repo}` and `{env}` replaced), with the link to where to find them; the tokens stay in VS Code; the values leave the vault only after your agreement, at each send. With Expo, they go through a temporary `.env` file readable by you only, deleted at once: never on a command line.

- **`vault-targets`**: **Other destination…** next to Publish, in the Vault screen: the values of a repository and an environment go to OpenBao or HashiCorp Vault (a KV v2 secret, `corral/{repo}/{env}`), Infisical (one secret per key, in the environment of the project), Woodpecker CI (secrets of the repository) or Coolify (variables of an application).
- **`terminals`** (`terminals`): the terminals open in VS Code, a tab each: read, type, press Ctrl+C or an arrow, open, close. Made for the linked phone (see [Corral on the phone](telephone.md#the-terminals-of-the-computer)).
- **`project-pages`** (`files`): the Markdown documents at the root of a project as pages, a tab each, with their images, their diagrams and the links from one to another.
- **`devenv`**: checks and installs what a kind of project needs on the computer, for the detected system (Web and Node.js, React Native, Expo, Python, Java, Android, C and C++, Go, Rust, .NET, PHP, Ruby, Flutter, containers, Deno, Bun, Swift). Windows goes through winget, macOS through Homebrew, Linux through apt, dnf or pacman; a tool without a command for the system gives the page where to get it.

## Tour on enabling

When a plugin is enabled, Corral shows where it added something: a card at the bottom right goes from one place to the next (Next, Back, Done) and the button of the plugin is highlighted when the screen shows it.

## Connectors

The **Connectors** tab of the Plugins screen gathers the open source tools, self-hosted or online, where Corral sends what it produces:

| Category | Tools | What Corral sends there |
|---|---|---|
| Forge | GitHub, GitLab, Gitea, Forgejo | set in Integrations |
| Storage | S3 compatible (MinIO, Garage, SeaweedFS, Ceph, AWS S3, Cloudflare R2, Scaleway, OVHcloud, Backblaze B2), WebDAV (Nextcloud, ownCloud, Seafile) | the consolidated documentation, the reports |
| Messages | Mattermost, Rocket.Chat, Slack, Discord, Microsoft Teams, Matrix | a message |
| Automation | webhook (n8n, Node-RED, Activepieces, Huginn…), signed when a secret is given | a JSON event |
| Documentation | BookStack, Outline | the consolidated documentation of a repository, as a page |
| Logs | Grafana Loki | the history of Corral |

Each connector is set in a detailed form: the steps to follow, and for each field what to put in it and a link to where to find it (everything is in `data/where-to-get.json`, a single file to keep up to date). It is **tested** before use. The settings are in `corral.connectors.json` of the starter folder (to commit: the whole fleet uses the same places); passwords, keys and tokens stay in the secret storage of VS Code. A plugin uses them through `corral.connector(id, action, args)`, with the `connectors` permission. The tools wired by a plugin (GlitchTip or Sentry, Uptime Kuma, SonarQube, Woodpecker CI, OpenBao, Infisical, Coolify, Supabase, Cloudflare, Vercel, Netlify, Expo…) are listed with their plugin: a button enables it, then sets it up.

## Multi-forge work accounts and organization

**Work Accounts** adds profiles for the primary namespace or a cloned repository on another configured GitHub, GitLab, Gitea or Forgejo host. Tokens live in SecretStorage, verified against the exact API endpoint and identity. Activation changes the core client's authentication for that host, namespace and API base only. External CLIs and ordinary Git remain independent. Git profile actions apply local commit identity, restore it, or execute explicit HTTPS verify/fetch/push (no force) as the chosen profile. No automatic account rotation on rate limits; the existing rate guard remains in force. Unscoped environment credentials are restricted to the primary forge host.

**Organization Studio** lists visible organization/group members, teams/subgroups and open assigned work in up to eight repositories. It shows partial results and does not infer productivity or hours. Membership edits are confirmed in the host and subject to provider rights. GitHub organization and team membership, GitLab direct group membership, Gitea/Forgejo existing-team membership and organization removal are supported.

The new host-mediated APIs are `corral.accounts.list(repo)`, `add(repo)`, `select(repo,id)`, `rotate(id)`, `remove(id)`, `check(repo,id)` and `git(repo,id,operation)` (accounts permission), and `corral.organization.overview(repo,names,refresh)`, `team(repo,id)` and `change(repo,change)` (organization permission). Tokens never cross plugin IPC. A blank repository targets the primary namespace. A blank account ID resets activation to primary when selecting; it uses the active profile when checking. Approval is required for the new permissions.
