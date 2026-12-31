[![Translate](https://img.shields.io/badge/translate-this_page-555?style=flat-square&logo=googletranslate&logoColor=white)](https://translate.google.com/translate?sl=auto&u=https%3A%2F%2Fgithub.com%2Fflipova%2Fcorral%2Fblob%2Fmain%2Fdocs%2Fterminal.md)

# Terminal and command reference

The same `corral` interpreter works in the **Terminal** screen, in the dock at the bottom of each screen (Ctrl+`), in the **Corral** VS Code terminal profile (Ctrl+Alt+T), where the `corral` prefix is optional, and **in any terminal of VS Code** (PowerShell, cmd, bash, zsh…) by typing `corral`.

## Usage

- **Tab** completes the command, the subcommand, the name of a repository after `--repo` and the environment after `--env`.
- **Up and down arrows** browse the history (200 lines, kept between sessions).
- **Ctrl+C** cancels the running command (git and gh processes are stopped), **Ctrl+L** clears.
- A repository is always named with `--repo <name>`, an environment with `--env dev|staging|prod`, or any other of the vault (`CORRAL_ENVIRONMENTS`).
- Everything after `--` is passed as is (`exec`, `vault run`, `script save`).
- The values of the vault and the sensitive keys of `corral.env` **are never typed** in the command: they are asked in a hidden input. A value given as an argument for a sensitive key is ignored, with a warning, and the value is asked.
- Commands that write ask for a confirmation in VS Code; file fixes open a preview.

### help

| Command | Role | Screen |
|---|---|---|
| `corral help [command]` | Commands, or the help of one. | commands |

### status

| Command | Role | Screen |
|---|---|---|
| `corral status` | The fleet: every repository of repos.txt, cloned or not, its branch and its state. | fleet |

### repos

| Command | Role | Screen |
|---|---|---|
| `corral repos list` | Same as `corral status`. | fleet |
| `corral repos bulk <on\|off\|remove\|clone\|fetch\|pull\|check\|folder\|prune\|overwrite> <name>…` | One action on several repositories at once. | fleet |
| `corral repos overwrite [name]… [--with origin\|local] [--default-branch]` | One side replaces the other, on the named repositories or on every enabled clone that differs: --with origin (the local branch becomes origin’s) or --with local (origin gets the local branch, force-with-lease). Shown first, confirmed once, the replaced side kept in corral-backup/. The default branch of origin is only replaced with --default-branch. | fleet |
| `corral repos add <name> [--no-clone]` | Add a repository to repos.txt, then clone it or import the existing local folder (review first). | fleet |
| `corral repos rm <name>` | Remove a repository from repos.txt (the folder stays). | fleet |
| `corral repos delete [name \| host/org/name]… [--local \| --remote] [--no-archive]` | Delete repositories: the folder (to the trash), the repository on the forge, or both. The history is archived first, and the name is typed again. Each one where it lives: GitHub, GitLab, Gitea, Forgejo, several at once. Without a name: tick them. | fleet |
| `corral repos on <name>` | Enable a repository. | fleet |
| `corral repos off <name>` | Disable a repository (kept as a comment). | fleet |
| `corral repos up <name>` | Move a repository one line up. | fleet |
| `corral repos down <name>` | Move a repository one line down. | fleet |
| `corral repos edit` | Open repos.txt in the editor. | fleet |
| `corral repos strays` | Clones of the workspace that repos.txt does not list. | fleet |
| `corral repos remote [--all]` | The repositories of the namespace on the forge and of the other forges of the clones, that repos.txt does not list (--all: archived too). | fleet |
| `corral repos pick` | Tick the repositories of the forge to add to repos.txt. | fleet |

### branch

| Command | Role | Screen |
|---|---|---|
| `corral branch list --repo <name>` | Branches of a repository: tracking, position against the default branch, merged or not. | branches |
| `corral branch new <name> --repo <name> [--from <base>]` | Create a branch and switch to it. | branches |
| `corral branch switch <name> --repo <name>` | Switch to a branch (a branch only on the forge is checked out and tracked). | branches |
| `corral branch delete <name> --repo <name>` | Delete a local branch (an unmerged one asks first, with what would be lost). | branches |
| `corral branch prune --repo <name>` | Delete the local branches already merged into the default branch. | branches |

### release

| Command | Role | Screen |
|---|---|---|
| `corral release prepare --repo <name>` | Commit, publish, review, merge and clean up before a release (confirmation required). | releases |
| `corral release info --repo <name>` | Latest version, commits since, the advised next version. | releases |

### docs

| Command | Role | Screen |
|---|---|---|
| `corral docs list --repo <name>` | Documents of a repository, by version, with their zones left to fill. | docs |
| `corral docs new --repo <name> [--template NN\|blank] [--ref PREFIX-NNN] [--title <text>]` | Create a document from a template of the assets pack. | docs |
| `corral docs fields --repo <name> --ref PREFIX-NNN` | The zones left to fill in a document. | docs |
| `corral docs consolidate --repo <name> [--audience internal\|team\|audit\|public] [--pdf]` | Assemble the documents of a repository into .corral/out/docs/<repo> (md, html with the brand, pdf). | docs |
| `corral docs pack` | Where the assets pack is and what it holds. | docs |
| `corral docs pack create` | Create an assets pack the tool accepts (on the forge or locally). | docs |

### out

| Command | Role | Screen |
|---|---|---|
| `corral out` | What the output folder (.corral/out) holds. | outputs |

### new-workspace

| Command | Role | Screen |
|---|---|---|
| `corral new-workspace` | Set up a workspace from nothing: folder, forge, organization, starter folder, then its repositories. | home |

### starter

| Command | Role | Screen |
|---|---|---|
| `corral starter publish` | Put the starter folder on the forge: private repository, first commit, push (corral.env and the vault stay here). | home |

### init-workspace

| Command | Role | Screen |
|---|---|---|
| `corral init-workspace` | Set up a workspace from the URL of a starter repository: clone it, clone the fleet, open the workspace. | home |

### unlock

| Command | Role | Screen |
|---|---|---|
| `corral unlock --repo <name>` | Remove a git index.lock left behind by a crashed git (after a check of its age and a confirmation). | fleet |

### forge

| Command | Role | Screen |
|---|---|---|
| `corral forge` | Which forge (GitHub, GitLab, Gitea, Forgejo), which namespace, connected or not. | home |
| `corral forge login` | Store an access token for the forge (hidden prompt), or sign in with GitHub CLI. | home |
| `corral forge logout` | Forget the token stored for the forge. | home |

### clone

| Command | Role | Screen |
|---|---|---|
| `corral clone <name>` | Clone a repository or attach and publish an existing local folder after review. | fleet |

### bootstrap

| Command | Role | Screen |
|---|---|---|
| `corral bootstrap` | Clone every enabled repository that is missing, and write the VS Code workspace file. | fleet |

### fetch

| Command | Role | Screen |
|---|---|---|
| `corral fetch [--repo <name>]` | git fetch --prune --force, everywhere (a tag moved on the forge replaces the local one). | fleet |

### main

| Command | Role | Screen |
|---|---|---|
| `corral main [--repo <name>] [--yes]` | Every clone back on its default branch (main), forward to origin; a clone with local changes is left as it is. | fleet |

### pull

| Command | Role | Screen |
|---|---|---|
| `corral pull [--repo <name>]` | git pull --ff-only, everywhere (never a merge). | fleet |

### exec

| Command | Role | Screen |
|---|---|---|
| `corral exec -- <git arguments>` | Run `git <arguments>` in every cloned repository (read-only commands run at once, others ask). | fleet |

### init

| Command | Role | Screen |
|---|---|---|
| `corral init <name> [--public]` | Create a repository on the forge (private unless --public), list it, clone it, add the starter files. | fleet |

### setup

| Command | Role | Screen |
|---|---|---|
| `corral setup [--repo <name>]` | The guided setup: workspace, clones, then the conformity of each repository. | guide |

### doctor

| Command | Role | Screen |
|---|---|---|
| `corral doctor` | Conformity of the whole fleet, one line per repository. | conformity |

### conform

| Command | Role | Screen |
|---|---|---|
| `corral conform --repo <name> [--fix]` | The checklist of one repository; --fix proposes the missing files (preview first). | conformity |

### env

| Command | Role | Screen |
|---|---|---|
| `corral env` | corral.env: every key, its value (masked when secret) and where it comes from. | env |
| `corral env state` | Same as `corral env`. | env |
| `corral env detect` | Write in corral.env what nothing else holds (the owner, from the forge account); never overwrites a value. | env |
| `corral env scan [--repo <name>]` | Search the code of the cloned repositories for the keys it reads (every language), with their place and whether the vault has them; then the keys of the vault found nowhere. | env |
| `corral env clean` | Take out of corral.env what is there for nothing: unused keys, values the git remote or the default already give, values whose place is another file (moved there). Shown first. | env |
| `corral env set <KEY> [value]` | Set a key in corral.env (a secret key is always asked, hidden). | env |
| `corral env unset <KEY>` | Remove a key from corral.env. | env |
| `corral env edit` | Open corral.env in the editor. | env |
| `corral env path` | Where the starter, corral.env, the vault and the clones are. | env |

### ai

| Command | Role | Screen |
|---|---|---|
| `corral ai <question>` | Ask the assistant (it can run corral commands; those that change something are confirmed). | assistant |

### skill

| Command | Role | Screen |
|---|---|---|
| `corral skill list` | The skills for language models found in the starter folder and the repositories. | assistant |
| `corral skill new <name> [--repo name] [--place folder] [--description text]` | Write a new skill in the folder you choose (suggested: .claude/skills/<name>/SKILL.md). | assistant |

### deps

| Command | Role | Screen |
|---|---|---|
| `corral deps registry [--repo <name>] [--scope @org]` | Packages of the organization from the npm registry of the forge (GitHub Packages, GitLab, Gitea, Forgejo): git dependencies become versions, their git URLs kept in corral.gitFallback (the pipeline falls back to them), .npmrc reads NODE_AUTH_TOKEN. | fleet |
| `corral deps git [--repo <name>]` | The dependencies of corral.gitFallback back on their git URL. | fleet |
| `corral deps bots [--repo <name>] [--scope @org]` | A .github/dependabot.yml that does not pile up: weekly, minor and patch grouped, 3 open pull requests, a cooldown, the private registries. | fleet |
| `corral deps tidy [--repo <name>] [--days 7]` | The update bot pull requests: superseded ones closed, ones failing for more than N days closed (the next version comes back), branches of merged or closed ones deleted. | fleet |
| `corral deps publish [--repo <name>] [--scope @org]` | The fields that publish a library of the scope to the npm registry of the forge (publishConfig, repository). | fleet |

### ci

| Command | Role | Screen |
|---|---|---|
| `corral ci upgrade [--repo <name>]` | Rewrite ci/ci.yml of version 1 or 2 in version 3 (tracks): the change is shown first; every cloned repository without --repo. | ci |

### plugin

| Command | Role | Screen |
|---|---|---|
| `corral plugin list` | The plugins: built-in and of the starter folder, their state. | plugins |
| `corral plugin enable <id>` | Enable a plugin (or approve its new files): its permissions are shown first. | plugins |
| `corral plugin remove <id>` | Remove a plugin of the starter folder (its folder goes to the backups). | plugins |
| `corral plugin disable <id>` | Disable a plugin. | plugins |
| `corral plugin run <id> <command> [--arg value]` | Run a command of a plugin. | plugins |
| `corral plugin new <id> [--name text]` | Write a new plugin in plugins/ of the starter folder. | plugins |
| `corral plugin library` | Fetch (or update) the library of plugins, the public repository corral.pluginsRepository (default flipova/corral.plugins), into the storage of VS Code. Used when no corral.plugins folder is in the workspace or set in corral.pluginsFolder. Plugins are no longer shipped inside the extension. | plugins |
| `corral plugin publish [--repo <name>] [--only id,id]` | Write every plugin (built-in and of the starter) into the public repository of plugins (CORRAL_PLUGINS_REPO, default corral.plugins): plugins/<id>/, catalog.json with versions and SHA-256. Created on the forge and cloned if needed; nothing is committed. | plugins |
| `corral plugin install <git-url[#plugins/<id>]\|folder>` | Install a plugin from a Git repository (a repository of plugins: #plugins/<id>, or chosen from its catalog) or a folder, into plugins/ (to commit). | plugins |

### ecosystem

| Command | Role | Screen |
|---|---|---|
| `corral ecosystem [--fix] [--no-open]` | The map of the ecosystem from repos.deps.txt (one repository per line, [deps=a, b] [kind=…]): checked against repos.txt (same repositories, known dependencies, no cycle), --fix adds missing repositories without dependencies and puts both files in release order; writes ECOSYSTEM.md (Mermaid, release waves) and ecosystem/index.html (mind map, each repository opens on its forge in a new tab) and opens it. | fleet |

### theme

| Command | Role | Screen |
|---|---|---|
| `corral theme [auto\|light\|dark]` | The theme of the Corral tab: follow VS Code, light or dark. | home |

### style

| Command | Role | Screen |
|---|---|---|
| `corral style [organization\|corral]` | Wear the style of the organization (its assets pack) or the style of Corral. | home |

### vault

| Command | Role | Screen |
|---|---|---|
| `corral vault` | What the vault holds, per scope (names only). | vault |
| `corral vault list` | Same as `corral vault`. | vault |
| `corral vault init` | Create the vault (the passphrase is asked twice). | vault |
| `corral vault set <KEY> [--env <env>[,<env>…] \| all] [--repo <name> \| --shared] [--plain]` | Set a key; its value is asked, hidden (never on the command line). Without --env, the environments are asked. | vault |
| `corral vault undefined <KEY> --env <env>[,<env>…] [--repo <name> \| --shared] [--off]` | Leave a key without a value on purpose in an environment: nobody asks for it any more (--off: expected again). | vault |
| `corral vault unset <KEY> [--env <env>[,<env>…]] [--repo <name> \| --shared]` | Remove a key (one environment, several with commas, or all). | vault |
| `corral vault get <KEY> [--env <env>] [--repo <name> \| --shared] [--reveal]` | Read one key (masked unless --reveal). | vault |
| `corral vault resolve [--env <env>] --repo <name>` | What a repository sees in an environment, and where each value comes from. | vault |
| `corral vault import <file> [--env <env>[,<env>…] \| all] [--repo <name> \| --shared] [--keep]` | Import a .env file into the vault, in one or several environments (asked without --env). --keep: a value already there stays. The Vault screen also chooses key by key. | vault |
| `corral vault export [--env <env>] --repo <name>` | Copy `export KEY=…` lines for one repository to the clipboard. | vault |
| `corral vault run --env <env> --repo <name> -- <command>` | Run a command in the repository with its environment injected (a VS Code terminal). | vault |
| `corral vault doc --repo <name>` | Write the ENVIRONMENT.md of a repository from the vault (names only). | vault |
| `corral vault publish --repo <name> [--env <env>] [--only KEY,KEY]` | Send the resolved entries to the CI of the forge (GitHub, GitLab, Gitea, Forgejo: secrets and variables), after a review. | vault |
| `corral vault export-file [<file>]` | Export the whole vault to a file protected by a password chosen now (to carry it to another computer). | vault |
| `corral vault import-file [<file>] [--mode keep\|theirs\|replace]` | Import a vault export (its password is asked): keep (a value already here stays, default), theirs (the file wins) or replace. | vault |
| `corral vault backup` | Copy the vault to .corral/out/backups/vault. | vault |
| `corral vault rekey` | Change the passphrase. | vault |
| `corral vault lock` | Forget the passphrase kept for this session. | vault |
| `corral vault key-status` | Where the passphrase would come from (CORRAL_VAULT_KEY, ~/.corral/key, a prompt). | vault |
| `corral vault key-set` | Write the passphrase to ~/.corral/key (read by the CLI too). | vault |
| `corral vault key-unset` | Delete ~/.corral/key. | vault |

### open

| Command | Role | Screen |
|---|---|---|
| `corral open <screen>` | Open a screen: home, fleet, conformity, env, vault, terminal, scripts, history, source, ci, releases, docs… | home |

### repo

| Command | Role | Screen |
|---|---|---|
| `corral repo <name>` | Make a repository the current one (the repository screens follow). | source |

### script

| Command | Role | Screen |
|---|---|---|
| `corral script list` | The saved scripts. | scripts |
| `corral script save <name> -- <command> ; <command> …` | Save a sequence of corral commands, separated by `;`. | scripts |
| `corral script run <name>` | Replay a script, step by step (each step asks what it asks). | scripts |
| `corral script rm <name>` | Delete a script. | scripts |

### history

| Command | Role | Screen |
|---|---|---|
| `corral history` | What Corral did recently in this workspace. | history |

### clear

| Command | Role | Screen |
|---|---|---|
| `corral clear` | Clear the terminal. | terminal |

## Reference

### help

| Command | Role | Screen |
|---|---|---|
| `corral help [command]` | Commands, or the help of one. | commands |

### status

| Command | Role | Screen |
|---|---|---|
| `corral status` | The fleet: every repository of repos.txt, cloned or not, its branch and its state. | fleet |

### repos

| Command | Role | Screen |
|---|---|---|
| `corral repos list` | Same as `corral status`. | fleet |
| `corral repos bulk <on\|off\|remove\|clone\|fetch\|pull\|check\|folder\|prune> <name>…` | One action on several repositories at once. | fleet |
| `corral repos add <name> [--no-clone]` | Add a repository to repos.txt, then clone it or import the existing local folder (review first). | fleet |
| `corral repos rm <name>` | Remove a repository from repos.txt (the folder stays). | fleet |
| `corral repos delete [name \| host/org/name]… [--local \| --remote] [--no-archive]` | Delete repositories: the folder (to the trash), the repository on the forge, or both. The history is archived first, and the name is typed again. Each one where it lives: GitHub, GitLab, Gitea, Forgejo, several at once. Without a name: tick them. | fleet |
| `corral repos on <name>` | Enable a repository. | fleet |
| `corral repos off <name>` | Disable a repository (kept as a comment). | fleet |
| `corral repos up <name>` | Move a repository one line up. | fleet |
| `corral repos down <name>` | Move a repository one line down. | fleet |
| `corral repos edit` | Open repos.txt in the editor. | fleet |
| `corral repos strays` | Clones of the workspace that repos.txt does not list. | fleet |
| `corral repos remote [--all]` | The repositories of the namespace on the forge and of the other forges of the clones, that repos.txt does not list (--all: archived too). | fleet |
| `corral repos pick` | Tick the repositories of the forge to add to repos.txt. | fleet |

### branch

| Command | Role | Screen |
|---|---|---|
| `corral branch list --repo <name>` | Branches of a repository: tracking, position against the default branch, merged or not. | branches |
| `corral branch new <name> --repo <name> [--from <base>]` | Create a branch and switch to it. | branches |
| `corral branch switch <name> --repo <name>` | Switch to a branch (a branch only on the forge is checked out and tracked). | branches |
| `corral branch delete <name> --repo <name>` | Delete a local branch (an unmerged one asks first, with what would be lost). | branches |
| `corral branch prune --repo <name>` | Delete the local branches already merged into the default branch. | branches |

### release

| Command | Role | Screen |
|---|---|---|
| `corral release prepare --repo <name>` | Commit, publish, review, merge and clean up before a release (confirmation required). | releases |
| `corral release info --repo <name>` | Latest version, commits since, the advised next version. | releases |

### docs

| Command | Role | Screen |
|---|---|---|
| `corral docs list --repo <name>` | Documents of a repository, by version, with their zones left to fill. | docs |
| `corral docs new --repo <name> [--template NN\|blank] [--ref PREFIX-NNN] [--title <text>]` | Create a document from a template of the assets pack. | docs |
| `corral docs fields --repo <name> --ref PREFIX-NNN` | The zones left to fill in a document. | docs |
| `corral docs consolidate --repo <name> [--audience internal\|team\|audit\|public] [--pdf]` | Assemble the documents of a repository into .corral/out/docs/<repo> (md, html with the brand, pdf). | docs |
| `corral docs pack` | Where the assets pack is and what it holds. | docs |
| `corral docs pack create` | Create an assets pack the tool accepts (on the forge or locally). | docs |

### out

| Command | Role | Screen |
|---|---|---|
| `corral out` | What the output folder (.corral/out) holds. | outputs |

### new-workspace

| Command | Role | Screen |
|---|---|---|
| `corral new-workspace` | Set up a workspace from nothing: folder, forge, organization, starter folder, then its repositories. | home |

### starter

| Command | Role | Screen |
|---|---|---|
| `corral starter publish` | Put the starter folder on the forge: private repository, first commit, push (corral.env and the vault stay here). | home |

### init-workspace

| Command | Role | Screen |
|---|---|---|
| `corral init-workspace` | Set up a workspace from the URL of a starter repository: clone it, clone the fleet, open the workspace. | home |

### unlock

| Command | Role | Screen |
|---|---|---|
| `corral unlock --repo <name>` | Remove a git index.lock left behind by a crashed git (after a check of its age and a confirmation). | fleet |

### forge

| Command | Role | Screen |
|---|---|---|
| `corral forge` | Which forge (GitHub, GitLab, Gitea, Forgejo), which namespace, connected or not. | home |
| `corral forge login` | Store an access token for the forge (hidden prompt), or sign in with GitHub CLI. | home |
| `corral forge logout` | Forget the token stored for the forge. | home |

### clone

| Command | Role | Screen |
|---|---|---|
| `corral clone <name>` | Clone a repository or attach and publish an existing local folder after review. | fleet |

### bootstrap

| Command | Role | Screen |
|---|---|---|
| `corral bootstrap` | Clone every enabled repository that is missing, and write the VS Code workspace file. | fleet |

### fetch

| Command | Role | Screen |
|---|---|---|
| `corral fetch [--repo <name>]` | git fetch --prune --force, everywhere (a tag moved on the forge replaces the local one). | fleet |

### main

| Command | Role | Screen |
|---|---|---|
| `corral main [--repo <name>] [--yes]` | Every clone back on its default branch (main), forward to origin; a clone with local changes is left as it is. | fleet |

### pull

| Command | Role | Screen |
|---|---|---|
| `corral pull [--repo <name>]` | git pull --ff-only, everywhere (never a merge). | fleet |

### exec

| Command | Role | Screen |
|---|---|---|
| `corral exec -- <git arguments>` | Run `git <arguments>` in every cloned repository (read-only commands run at once, others ask). | fleet |

### init

| Command | Role | Screen |
|---|---|---|
| `corral init <name> [--public]` | Create a repository on the forge (private unless --public), list it, clone it, add the starter files. | fleet |

### setup

| Command | Role | Screen |
|---|---|---|
| `corral setup [--repo <name>]` | The guided setup: workspace, clones, then the conformity of each repository. | guide |

### doctor

| Command | Role | Screen |
|---|---|---|
| `corral doctor` | Conformity of the whole fleet, one line per repository. | conformity |

### conform

| Command | Role | Screen |
|---|---|---|
| `corral conform --repo <name> [--fix]` | The checklist of one repository; --fix proposes the missing files (preview first). | conformity |

### env

| Command | Role | Screen |
|---|---|---|
| `corral env` | corral.env: every key, its value (masked when secret) and where it comes from. | env |
| `corral env state` | Same as `corral env`. | env |
| `corral env detect` | Write in corral.env what nothing else holds (the owner, from the forge account); never overwrites a value. | env |
| `corral env scan [--repo <name>]` | Search the code of the cloned repositories for the keys it reads (every language), with their place and whether the vault has them; then the keys of the vault found nowhere. | env |
| `corral env clean` | Take out of corral.env what is there for nothing: unused keys, values the git remote or the default already give, values whose place is another file (moved there). Shown first. | env |
| `corral env set <KEY> [value]` | Set a key in corral.env (a secret key is always asked, hidden). | env |
| `corral env unset <KEY>` | Remove a key from corral.env. | env |
| `corral env edit` | Open corral.env in the editor. | env |
| `corral env path` | Where the starter, corral.env, the vault and the clones are. | env |

### ai

| Command | Role | Screen |
|---|---|---|
| `corral ai <question>` | Ask the assistant (it can run corral commands; those that change something are confirmed). | assistant |

### skill

| Command | Role | Screen |
|---|---|---|
| `corral skill list` | The skills for language models found in the starter folder and the repositories. | assistant |
| `corral skill new <name> [--repo name] [--place folder] [--description text]` | Write a new skill in the folder you choose (suggested: .claude/skills/<name>/SKILL.md). | assistant |

### deps

| Command | Role | Screen |
|---|---|---|
| `corral deps registry [--repo <name>] [--scope @org]` | Packages of the organization from the npm registry of the forge (GitHub Packages, GitLab, Gitea, Forgejo): git dependencies become versions, their git URLs kept in corral.gitFallback (the pipeline falls back to them), .npmrc reads NODE_AUTH_TOKEN. | fleet |
| `corral deps git [--repo <name>]` | The dependencies of corral.gitFallback back on their git URL. | fleet |
| `corral deps bots [--repo <name>] [--scope @org]` | A .github/dependabot.yml that does not pile up: weekly, minor and patch grouped, 3 open pull requests, a cooldown, the private registries. | fleet |
| `corral deps tidy [--repo <name>] [--days 7]` | The update bot pull requests: superseded ones closed, ones failing for more than N days closed (the next version comes back), branches of merged or closed ones deleted. | fleet |
| `corral deps publish [--repo <name>] [--scope @org]` | The fields that publish a library of the scope to the npm registry of the forge (publishConfig, repository). | fleet |

### ci

| Command | Role | Screen |
|---|---|---|
| `corral ci upgrade [--repo <name>]` | Rewrite ci/ci.yml of version 1 or 2 in version 3 (tracks): the change is shown first; every cloned repository without --repo. | ci |

### plugin

| Command | Role | Screen |
|---|---|---|
| `corral plugin list` | The plugins: built-in and of the starter folder, their state. | plugins |
| `corral plugin enable <id>` | Enable a plugin (or approve its new files): its permissions are shown first. | plugins |
| `corral plugin remove <id>` | Remove a plugin of the starter folder (its folder goes to the backups). | plugins |
| `corral plugin disable <id>` | Disable a plugin. | plugins |
| `corral plugin run <id> <command> [--arg value]` | Run a command of a plugin. | plugins |
| `corral plugin new <id> [--name text]` | Write a new plugin in plugins/ of the starter folder. | plugins |
| `corral plugin library` | Fetch (or update) the library of plugins, the public repository corral.pluginsRepository (default flipova/corral.plugins), into the storage of VS Code. Used when no corral.plugins folder is in the workspace or set in corral.pluginsFolder. Plugins are no longer shipped inside the extension. | plugins |
| `corral plugin publish [--repo <name>] [--only id,id]` | Write every plugin (built-in and of the starter) into the public repository of plugins (CORRAL_PLUGINS_REPO, default corral.plugins): plugins/<id>/, catalog.json with versions and SHA-256. Created on the forge and cloned if needed; nothing is committed. | plugins |
| `corral plugin install <git-url[#plugins/<id>]\|folder>` | Install a plugin from a Git repository (a repository of plugins: #plugins/<id>, or chosen from its catalog) or a folder, into plugins/ (to commit). | plugins |

### ecosystem

| Command | Role | Screen |
|---|---|---|
| `corral ecosystem [--fix] [--no-open]` | The map of the ecosystem from repos.deps.txt (one repository per line, [deps=a, b] [kind=…]): checked against repos.txt (same repositories, known dependencies, no cycle), --fix adds missing repositories without dependencies and puts both files in release order; writes ECOSYSTEM.md (Mermaid, release waves) and ecosystem/index.html (mind map, each repository opens on its forge in a new tab) and opens it. | fleet |

### theme

| Command | Role | Screen |
|---|---|---|
| `corral theme [auto\|light\|dark]` | The theme of the Corral tab: follow VS Code, light or dark. | home |

### style

| Command | Role | Screen |
|---|---|---|
| `corral style [organization\|corral]` | Wear the style of the organization (its assets pack) or the style of Corral. | home |

### vault

| Command | Role | Screen |
|---|---|---|
| `corral vault` | What the vault holds, per scope (names only). | vault |
| `corral vault list` | Same as `corral vault`. | vault |
| `corral vault init` | Create the vault (the passphrase is asked twice). | vault |
| `corral vault set <KEY> [--env dev\|staging\|prod\|all] [--repo <name> \| --shared] [--plain]` | Set a key; its value is asked, hidden (never on the command line). | vault |
| `corral vault unset <KEY> [--env <env>] [--repo <name> \| --shared]` | Remove a key (one environment, several with commas, or all). | vault |
| `corral vault get <KEY> [--env <env>] [--repo <name> \| --shared] [--reveal]` | Read one key (masked unless --reveal). | vault |
| `corral vault resolve [--env <env>] --repo <name>` | What a repository sees in an environment, and where each value comes from. | vault |
| `corral vault import <file> [--env <env>] [--repo <name> \| --shared]` | Import a .env file into the vault. | vault |
| `corral vault export [--env <env>] --repo <name>` | Copy `export KEY=…` lines for one repository to the clipboard. | vault |
| `corral vault run --env <env> --repo <name> -- <command>` | Run a command in the repository with its environment injected (a VS Code terminal). | vault |
| `corral vault doc --repo <name>` | Write the ENVIRONMENT.md of a repository from the vault (names only). | vault |
| `corral vault publish --repo <name> [--env <env>] [--only KEY,KEY]` | Send the resolved entries to the CI of the forge (GitHub, GitLab, Gitea, Forgejo: secrets and variables), after a review. | vault |
| `corral vault export-file [<file>]` | Export the whole vault to a file protected by a password chosen now (to carry it to another computer). | vault |
| `corral vault import-file [<file>] [--mode keep\|theirs\|replace]` | Import a vault export (its password is asked): keep (a value already here stays, default), theirs (the file wins) or replace. | vault |
| `corral vault backup` | Copy the vault to .corral/out/backups/vault. | vault |
| `corral vault rekey` | Change the passphrase. | vault |
| `corral vault lock` | Forget the passphrase kept for this session. | vault |
| `corral vault key-status` | Where the passphrase would come from (CORRAL_VAULT_KEY, ~/.corral/key, a prompt). | vault |
| `corral vault key-set` | Write the passphrase to ~/.corral/key (read by the CLI too). | vault |
| `corral vault key-unset` | Delete ~/.corral/key. | vault |

### open

| Command | Role | Screen |
|---|---|---|
| `corral open <screen>` | Open a screen: home, fleet, conformity, env, vault, terminal, scripts, history, source, ci, releases, docs… | home |

### repo

| Command | Role | Screen |
|---|---|---|
| `corral repo <name>` | Make a repository the current one (the repository screens follow). | source |

### script

| Command | Role | Screen |
|---|---|---|
| `corral script list` | The saved scripts. | scripts |
| `corral script save <name> -- <command> ; <command> …` | Save a sequence of corral commands, separated by `;`. | scripts |
| `corral script run <name>` | Replay a script, step by step (each step asks what it asks). | scripts |
| `corral script rm <name>` | Delete a script. | scripts |

### history

| Command | Role | Screen |
|---|---|---|
| `corral history` | What Corral did recently in this workspace. | history |

### clear

| Command | Role | Screen |
|---|---|---|
| `corral clear` | Clear the terminal. | terminal |
