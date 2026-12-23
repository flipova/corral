[![Translate](https://img.shields.io/badge/translate-this_page-555?style=flat-square&logo=googletranslate&logoColor=white)](https://translate.google.com/translate?sl=auto&u=https%3A%2F%2Fgithub.com%2Fflipova%2Fcorral%2Fblob%2Fmain%2Fdocs%2Fdemarrage.md)

# Getting started

## 1. Install

Install the extension from its page, [Corral on Open VSX](https://open-vsx.org/extension/Flipova/corral), In VSCodium, Cursor or Windsurf (connected to Open VSX), search for **Flipova.corral** in the Extensions view. In VS Code, download the VSIX from that page or from the [GitHub releases](https://github.com/flipova/corral/releases), then **Extensions: Install from VSIX**. The Corral icon appears in the activity bar, on the left: it opens quick actions and the commands of the enabled plugins; Corral itself opens in the center, in a tab that can move to a window of its own (Window button, at the top).

## 2. Choose the mode

On first launch, without a starter folder, Corral asks how to use it (`corral.mode` setting, which can be changed later from the home screen):

- **Simple**: Corral manages the git repositories open in VS Code (a git folder, or a folder that holds some). Nothing is added to the repositories or next to them: `repos.txt` and `corral.env` are kept by VS Code, the organization comes from the origin of the first repository. Changes, branches, pull requests, issues, pipelines, versions, security, actions on several repositories, terminal, assistant and plugins are there; conformity, vault, style, project files, documents and flows, which live on the files of a starter folder, are hidden. Repositories stored in another parent folder than most are reported and left aside.
- **Full**: a fleet described by a starter folder (below).

## 3. Set up the workspace (full mode)

- **Extension installed alone**: **Set up from a URL** asks for the URL of your starter repository, then the folder of the workspace. Corral clones the starter folder there, offers to clone the whole fleet next to it, writes the `.code-workspace` file and opens it.
- **Folder already there**: open in VS Code the folder that holds `repos.txt`, or its parent folder.
- **New**: **Create repos.txt here** writes an empty `repos.txt` and adds `corral.env`, `corral.vault` and `.corral/` to `.gitignore`.

## 4. Follow the home screen

The home screen shows eight steps and highlights the next one:

| Step | What Corral checks | The action offered |
|---|---|---|
| Starter folder | `repos.txt` found | Create repos.txt |
| Forge | GitHub, GitLab, Gitea or Forgejo reachable with a token | Sign in (token, token creation page, or GitHub CLI) |
| corral.env | `CORRAL_ORG` set | Open Environment |
| Vault | `corral.vault` exists and is open | Create or unlock |
| Clones | each active repository is cloned | Clone what is missing |
| Conformity | each repository passes the baseline | Check the fleet |
| Pipelines | each repository has a Corral pipeline | Open Pipelines |
| Version | a first version exists | Open Versions |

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
