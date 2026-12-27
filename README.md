[![Translate](https://img.shields.io/badge/translate-this_page-555?style=flat-square&logo=googletranslate&logoColor=white)](https://translate.google.com/translate?sl=auto&u=https%3A%2F%2Fgithub.com%2Fflipova%2Fcorral%2Fblob%2Fmain%2FREADME.md)

# Corral 3 for VS Code

Corral runs a **fleet of repositories** from VS Code: the list of projects (`repos.txt`), cloning and updating them, their conformity with a shared baseline, the configuration of the workspace (`corral.env`), the encrypted secrets of each repository (`corral.vault`), then, repository by repository, the source code, pull requests, issues, pipelines, versions and documentation.

Documentation: **[flipova.github.io/corral](https://flipova.github.io/corral/)**. Extension: **[Corral on Open VSX](https://open-vsx.org/extension/Flipova/corral)**.

The extension stands alone: no CLI to install, no npm dependency at run time. It reads and writes the same files as the former `corral` CLI, which can still be used alongside.

## What Corral is for

An organization that grows ends up with dozens of repositories: a component library, an API, a backend, apps, sites, documentation, internal tools. Each one has its pipeline copied and then changed, its secrets scattered between the forge, `.env` files and messages, its branch rules more or less applied, its own way of releasing. Nobody has the full picture, and every cross-cutting change (a new security check, a renamed variable, a dependency update) turns into a tour from repository to repository.

Corral gives that full picture, and the means to act on the whole fleet from one place: VS Code.

### What changes, concretely

| Without Corral | With Corral |
|---|---|
| Cloning repositories one by one, finding out which ones exist | `repos.txt` describes the fleet; one click clones it, updates it and writes the VS Code workspace |
| Pipelines that drift from one repository to the next | one `ci/ci.yml` contract per repository, shared building blocks (secret scan, Semgrep, CodeQL, audit, deployments), a generated and checked pipeline; automatic repairs (formatting, audit) arrive as pull requests |
| Secrets in files and messages | an encrypted vault per repository and per environment, published to the forge at the right level (repository, environment, organization) |
| "Does this repository have a README, a license, Dependabot, branch protection?" | a conformity matrix of the whole fleet, with a preview of each fix; the settings of the forge (branch rules, alerts, secret scanning) with the *forge-settings* plugin |
| Releasing in the right order by hand | the advised version from the commits, the channels (latest, rc, beta, alpha), the dependency map of the ecosystem and a release flow wave by wave (*release-flow* plugin) |
| Documents in separate tools | versioned documents from the templates of the organization, exportable, consolidated for an audit |
| Joining the team and looking for how everything works | the home screen shows the setup steps and the next action; a guided tour walks through it |

### Day to day, by role

- **Technical lead**: the state of the fleet at a glance (conformity, pipelines, pending versions), the shared rules applied everywhere, the release order of the ecosystem.
- **Developer**: branches, pull requests, issues, pipelines and versions of each repository without leaving the editor; the secrets of the right environment injected to run a service locally.
- **DevOps and security**: one place for CI contracts, runners, published secrets, branch and tag protection, credential scanning, dependency audit.
- **Product and documentation**: documents kept up to date with the code, documentation consolidated by audience (team, customer, audit).
- **Newcomer**: the URL of a starter repository is enough, and without one Corral starts from scratch; it clones, configures and explains.

### An example

A typical organization: a design system, a few shared libraries, a backend and its API, a mobile and web app, sites, a developer portal. `repos.deps.txt` describes who depends on whom; Corral derives the release order by waves and a map (kept in the starter repository, private if that one is). Each repository has its CI contract with the same building blocks (gitleaks secret scan, Semgrep, dependency audit repaired through a pull request, deployment), the same vault and the same forge settings. An update of these building blocks spreads to the whole fleet by regenerating the pipelines.

### Extensible

What Corral does not do itself, a plugin can: the [corral.plugins library](https://github.com/flipova/corral.plugins) offers a dozen (pipeline graph and editor, runs of the forge and bulk cleanup, release flow, forge settings, publishing the vault to hosting platforms…), and explains how to write and host your own.

## In short

| | |
|---|---|
| **Where** | The Corral icon in the activity bar opens Corral in the center, in a tab (Ctrl+Alt+C), which can be moved to a separate window. |
| **Guided** | The home screen shows the ten setup steps and the next action. The guided tour *Run your fleet with Corral* walks through it step by step. |
| **Keyboard** | Ctrl+K searches a screen, a repository or a command. Ctrl+\` opens the mini terminal at the bottom of each screen. |
| **On the phone** | The same screens on a phone linked to the computer; on Android, the whole workspace on the phone, synchronized. See `docs/telephone.md`. |
| **Command line** | Every action of the screens exists as a `corral …` command, in the panel or in a *Corral* VS Code terminal (Ctrl+Alt+T). |

## Requirements

- VS Code 1.85 or later, Git.
- A forge among **GitHub** (github.com, Enterprise), **GitLab** (gitlab.com, self-hosted), **Gitea** or **Forgejo** (Codeberg included), and an access token. Corral goes through the API of the forge: no forge CLI is needed. On GitHub, an existing GitHub CLI login is reused when there is one. Details: `docs/forges.md`.

## Screenshots

| Home | Repositories |
|---|---|
| ![Home](https://raw.githubusercontent.com/flipova/corral/main/media/screens/home-light.png) | ![Repositories](https://raw.githubusercontent.com/flipova/corral/main/media/screens/fleet-light.png) |
| ![Branches](https://raw.githubusercontent.com/flipova/corral/main/media/screens/branches-graph-dark.png) | ![Document editor](https://raw.githubusercontent.com/flipova/corral/main/media/screens/documents-editor-light.png) |

![Consolidated documentation, audit audience](https://raw.githubusercontent.com/flipova/corral/main/media/screens/consolidated-audit.png)

## The starter folder

**Nothing yet, neither here nor on a forge**: **Start from scratch** (home) asks for the folder, the forge and the organization, creates the starter folder, and can put it on the forge as a private repository. **Your team already has one**: **I already have a starter repository (URL)** clones it, clones the fleet next to it, writes the `.code-workspace` file and opens it.

```
workspace/               ← the clones go here
├── starter/             ← the starter folder
│   ├── repos.txt        ← one repository per line, "# name" disables it
│   ├── corral.env       ← configuration (ignored by git)
│   └── corral.vault     ← encrypted secrets (ignored by git)
├── flipova.app/
└── flipova.api/
```

Corral finds `repos.txt` in the open folders, their subfolders and their parents (setting `corral.starter` to force a path, variable `CORRAL_WORKSPACE` to move the clones). `corral.env`, `corral.vault` and `.corral/` are in its `.gitignore` and never leave the computer.

## The screens

**Start**
- **Home**: progress of the setup, state of the forge (which one, signed in as whom), of `corral.env`, the vault, the clones and the conformity, quick actions.

**Fleet**
- **Repositories**: each line of `repos.txt` with its state (not cloned, branch, changes, ahead, behind, conflict), filters and search. Clone or import existing local folders (review before publication), fetch, pull (fast-forward only), enable, disable, reorder, remove, open in the VS Code workspace or a new window, create a repository on the forge, list the repositories of the forge missing from `repos.txt`, spot the clones missing from `repos.txt`, write the `.code-workspace` file. Details: `docs/flotte.md`.
- **Conformity**: a repositories × checks matrix (README, LICENSE, `.env` ignored and untracked, ENVIRONMENT.md, Dependabot, CODEOWNERS, CI contract, pipeline, pre-commit guard, up to date). Fixes go through a preview of each file. Details: `docs/conformite.md`.

**Configuration**
- **Environment**: the known keys of `corral.env`, grouped, with their source, their default value and their help. Sensitive keys are typed hidden. Details: `docs/environnement.md`.
- **Vault**: shared scope and per-repository scope, dev, staging and prod values, temporary display, copy, import of a `.env`, resolution of what a repository sees, running a command with the env injected, publishing to the CI of the forge (GitHub, GitLab, Gitea, Forgejo secrets and variables), `ENVIRONMENT.md`, backup, passphrase change. Details: `docs/coffre.md`.
- **Style**: a form that dresses Corral with the themes, colors, fonts and logos of the assets pack (references, nothing is copied).
- **Project files**: those of the starter folder (the whole fleet) and those of the current repository, checked, created from a template.

**Repository** (the current repository is chosen at the top of each screen; details: `docs/depot.md`)
- **Changes**: state of the branch, changed files, commit.
- **Branches**: list with tracking, position and actions (switch, publish, compare, rename, delete, clean up), history graph.
- **Pull requests**, **Issues**: lists and creation, on every forge.
- **Pipelines**: runs and failure logs, runners, CI contract and pipeline generation.
- **Versions**: current version, changes since, advised next version, drafts, tags.
- **Documents**: documents from the templates of the assets pack, fields to fill, diagrams, versions, export; creation of the pack when it is missing. Details: `docs/documents.md`.
- **Flows**, **Security**, **Repository tools**.

**Tools**
- **Assistant**: questions and tasks handed to a model (Anthropic, Gemini, OpenAI, Mistral…) that acts with the commands of Corral, attachments, project files, skills of the repositories. Details: `docs/assistant.md`.
- **Plugins**: what extends Corral ([corral.plugins](https://github.com/flipova/corral.plugins) library), enabled for the whole fleet and locked by fingerprint; connectors to open source tools (S3 and WebDAV storage, messaging, webhooks, BookStack, Outline, Loki). Details: `docs/plugins.md`.
- **Appearance**: light theme, dark theme or the one of VS Code; style of the organization (colors, name, symbol and font of its assets pack, refined by `corral/theme.json`) or the one of Corral.
- **Outputs**: what Corral generates in `.corral/out` (consolidated documentation, reports, backups).
- **Terminal**: the `corral` mini terminal, also docked under each screen. Reference: `docs/terminal.md`.
- **Commands**: the catalog of every command, with its screen.
- **Scripts**: sequences of commands recorded and replayed, plus a starter library. Details: `docs/scripts.md`.
- **History**: what Corral did in this workspace (without commit messages, paths or values).
- **Integrations**: forges, access rules, backups, runners, audit log.

## Concurrent runs

A command started twice (double click, panel and terminal, side view, CLI alongside) no longer blocks anything: operations on the same repository wait for their turn instead of failing, an identical request already running is not started again, and `repos.txt`, `corral.env` and `corral.vault` are protected by a lock shared with the CLI, taken back automatically when stale. When git refuses because another git holds `.git/index.lock` (the Git extension of VS Code refreshes often), Corral retries for a few seconds; a lock left by an interrupted git is removed with `corral unlock --repo <name>`.

## Security

- Secret values never go through the command line, the logs, the terminal history or the VS Code settings: they are asked in a hidden input.
- The vault is encrypted with AES-256-GCM and a key derived by scrypt. The passphrase comes from `CORRAL_VAULT_KEY`, from `~/.corral/key` (mode 600) or from an input; it stays in memory and the vault locks again after `corral.vault.lockMinutes` minutes.
- Each write of the vault is atomic and keeps the last ten backups.
- Nothing is committed or pushed without an explicit action. Conformity fixes show each file before writing.
- Processes are started without a shell, with a timeout and cancellation. Forge tokens are never written in a URL or in a git remote.

See `docs/securite.md`.

## VS Code commands

| Command | Shortcut |
|---|---|
| Corral: Open Corral | Ctrl+Alt+C |
| Corral: Open the Corral terminal | Ctrl+Alt+T |
| Corral: Fleet repositories, Fleet conformity, Environment, Vault, Command catalog, Mini terminal in the panel | |
| Corral: Clone the missing repositories, Fetch all repositories, Pull all repositories, Check the whole fleet | |
| Corral: Sign in to the forge, Unlock the vault, Lock the vault, Edit repos.txt, Edit corral.env, Add a repository to repos.txt | |
| Corral: Documentation, Guided setup, Refresh, Settings | |

## Settings

| Setting | Role | Default |
|---|---|---|
| `corral.mode` | `full` or `simple`; empty: asked at the start | asked |
| `corral.starter` | folder of `repos.txt`, when Corral does not find it | automatic |
| `corral.language` | `auto`, `en`, `fr` | `auto` |
| `corral.theme`, `corral.style` | light or dark; style of the organization or of Corral | `auto`, `organization` |
| `corral.fetchMinutes` | minutes between two quiet fetches of the fleet, `0`: never | `15` |
| `corral.vault.lockMinutes` | minutes before the vault locks again | `15` |
| `corral.gitPath`, `corral.githubCliPath` | where git and the GitHub CLI are | `git`, `gh` |
| `corral.forgeTypes` | software of a self-hosted forge, by host | empty |
| `corral.workspaceRoot` | another folder of repositories | empty |
| `corral.pluginsFolder`, `corral.pluginsRepository` | where the library of plugins comes from | automatic, the public library |
| `corral.pluginWindows` | tables of the plugins in tabs of their own | `true` |
| `corral.skillFolders` | other folders of skills for the assistant | empty |
| `corral.runnerLabels`, `corral.hostedRunnerLabel`, `corral.localRunnerUnits` | routing of the jobs, services of the runners on this computer | `corral`, `ubuntu-latest`, empty |
| `corral.docsAssets`, `corral.docsLanguage` | look and source language of the documentation | automatic, `fr` |
| `corral.auditEndpoint` | https address that receives the audit log | empty |

What to set elsewhere (tokens, starter folder, variables and secrets of the forge): `docs/reglages.md`.

## Documentation

The guides ship with the extension, in the `docs/` folder. The **Corral: Documentation** command opens them in the Markdown preview.

- `docs/demarrage.md`: Getting started
- `docs/reglages.md`: Settings checklist (computer, starter folder, forge, VS Code)
- `docs/concepts.md`: Concepts (workspace, starter and repository files, outputs)
- `docs/telephone.md`: Corral on the phone (linked to the computer, or installed on it), synchronization
- `docs/plugins.md`: Plugins (system, API, work environments)
- `docs/assistant.md`: Assistant and skills
- `docs/forges.md`: The forges (GitHub, GitLab, Gitea, Forgejo)
- `docs/flotte.md`: The fleet and repos.txt
- `docs/conformite.md`: Conformity
- `docs/environnement.md`: corral.env
- `docs/coffre.md`: The vault
- `docs/terminal.md`: Terminal and command reference
- `docs/scripts.md`: Scripts
- `docs/depot.md`: Repository screens
- `docs/documents.md`: Documents and assets pack
- `docs/migration.md`: Coming from the former CLI
- `docs/securite.md`: Security principles
- `docs/faq.md`: Questions and troubleshooting
- `docs/notes-de-version.md`: Release notes

## Build and validate

In this folder: `npm test`, then `npm run package`. Install the resulting VSIX in a separate VS Code profile and check the activation, the screens and the operations on a throwaway project before replacing an existing installation. `npm run font` regenerates the font of the status bar icon (dependencies to install separately, see the header of the script).

## Install a version

From **[Open VSX](https://open-vsx.org/extension/Flipova/corral)** (VSCodium, Cursor, Windsurf: search for `Flipova.corral` in the Extensions view), or download `corral-<version>.vsix` from that page or from the Releases, then **Extensions: Install from VSIX** or `code --install-extension corral-<version>.vsix`. The source archive and the SHA-256 sums are attached to the same version.

## Publish a version

From Corral (Releases), or from GitHub Actions on the default branch: **Run workflow**, then the version. The pipeline tests, writes the version into `package.json`, and publishes the VSIX, the source archive and `SHA256SUMS`, then the registries that are set up.

Corral is distributed under the MIT license. See the LICENSE file.
