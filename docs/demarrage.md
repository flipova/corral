[![Translate](https://img.shields.io/badge/translate-this_page-555?style=flat-square&logo=googletranslate&logoColor=white)](https://translate.google.com/translate?sl=auto&u=https%3A%2F%2Fgithub.com%2Fflipova%2Fcorral%2Fblob%2Fmain%2Fdocs%2Fdemarrage.md)

# Getting started

## 1. Install

Install the extension from its page, [Corral on Open VSX](https://open-vsx.org/extension/Flipova/corral). In VSCodium, Cursor or Windsurf (connected to Open VSX), search for **Flipova.corral** in the Extensions view. In VS Code, download the VSIX from that page or from the [GitHub releases](https://github.com/flipova/corral/releases), then **Extensions: Install from VSIX**. The Corral icon appears in the activity bar, on the left: it opens quick actions and the commands of the enabled plugins; Corral itself opens in the center, in a tab that can move to a window of its own (Window button, at the top).

## 2. Choose the mode

On first launch, without a starter folder, Corral asks how to use it (`corral.mode` setting, which can be changed later from the home screen):

- **Simple**: Corral manages the git repositories open in VS Code (a git folder, or a folder that holds some). Nothing is added to the repositories or next to them: `repos.txt` and `corral.env` are kept by VS Code, the organization comes from the origin of the first repository. Changes, branches, pull requests, issues, pipelines, versions, security, actions on several repositories, terminal, assistant and plugins are there; conformity, vault, style, project files, documents and flows, which live on the files of a starter folder, are hidden. Repositories stored in another parent folder than most are reported and left aside.
- **Full**: a fleet described by a starter folder (below).

## 3. Set up the workspace (full mode)

Three situations, three buttons on the home screen:

| You have | Choose |
|---|---|
| Nothing yet, neither on this computer nor on a forge | **Start from scratch** |
| A starter repository on a forge (your team already uses Corral) | **I already have a starter repository (URL)** |
| The folder on this computer | **Open a folder**: the one that holds `repos.txt`, or its parent |

### Start from scratch

Corral asks five things, then writes everything after one confirmation (also **Corral: Set up a workspace from scratch**, or `corral new-workspace`):

1. **The folder of the workspace**, where the starter folder and the clones go. A git repository can be chosen too: it becomes the starter folder, or the starter folder is created beside it.
2. **The forge**: GitHub, GitLab, Codeberg, or your own server (GitHub Enterprise, GitLab, Gitea, Forgejo). When clones are already in the folder, the forge and organization they come from are offered first. **No forge for now** is a choice: everything stays on the computer.
3. **The organization**, group or account that owns the repositories.
4. **The name of the starter folder**, and the clones already there that join the fleet.
5. **The forge again**: put the starter folder there (private repository), then tick the repositories of the organization that make the fleet.

What is written: `repos.txt`, `corral.env`, `README.md` (how a colleague joins), `.gitignore`, and a git repository. A file already there is kept. `corral.env`, `corral.vault` and `.corral/` never leave the computer: Corral refuses to send the folder when git already follows one of them.

Step 5 can wait or fail (no token yet, a name already taken): the folder works as it is, and the home screen offers **Put it on the forge** (`corral starter publish`) and **Choose the repositories** (`corral repos pick`) when you want them. Once the folder is on the forge, the organization and the host leave `corral.env`: the git remote says them.

If the forge already has a repository of that name with content, nothing is overwritten: it is probably your starter repository, to set up from its URL.

### From the URL of a starter repository

Corral asks the URL, then the folder of the workspace. It clones the starter folder there, offers to clone the whole fleet beside it, writes the `.code-workspace` file and opens it. The vault is not in git: ask a colleague for a protected export (`docs/coffre.md`).

## 4. Follow the home screen

The home screen shows ten steps and highlights the next one:

| Step | What Corral checks | The action offered |
|---|---|---|
| Starter folder | `repos.txt` found | Set up from scratch |
| Forge | GitHub, GitLab, Gitea or Forgejo reachable with a token | Sign in (token, token creation page, or GitHub CLI) |
| corral.env | the organization is known (git remote or `CORRAL_ORG`) | Open Environment |
| Starter folder on the forge | it has a remote that received it | Put it on the forge |
| Repositories | `repos.txt` lists at least one | Choose the repositories |
| Vault | `corral.vault` exists and is open | Create or unlock |
| Clones | each active repository is cloned | Clone what is missing |
| Conformity | each repository passes the baseline | Check the fleet |
| Pipelines | each repository has a Corral pipeline | Open Pipelines |
| Version | a first version exists | Open Versions |

What to set besides (tokens, variables of the forge, settings of VS Code) is in `docs/reglages.md`.

The same progress appears in the *Fleet* view and in the guided tour **Corral: Guided setup**.

## 5. Work

- **Ctrl+K**: go to a screen, a repository or a command.
- The selector at the top of each screen chooses the **current repository** of the Source, Pull requests, Issues, Pipelines, Versions, Documentation, Flows and Security screens.
- **Ctrl+\`**: the `corral` mini terminal under the current screen.
- The status bar shows the number of repositories to clone and whether the vault is open.

## Shortcuts

| Shortcut | Action |
|---|---|
| Ctrl+Alt+C (Cmd+Alt+C) | Open Corral |
| Ctrl+Alt+T (Cmd+Alt+T) | Corral VS Code terminal |
| Ctrl+K | Quick search in the panel |
| Ctrl+\` | Mini terminal dock |
