[![Translate](https://img.shields.io/badge/translate-this_page-555?style=flat-square&logo=googletranslate&logoColor=white)](https://translate.google.com/translate?sl=auto&u=https%3A%2F%2Fgithub.com%2Fflipova%2Fcorral%2Fblob%2Fmain%2Fdocs%2Fmigration.md)

# Coming from the former CLI

## What does not change

Corral 3 reads and writes **the same files** as the `corral` CLI: `repos.txt`, `corral.env`, `corral.vault` (same encryption, same structure), `ci/ci.yml`, the `corral.*.json` files. Both can live side by side: a change made by one shows in the other.

## Mapping

| CLI | Extension |
|---|---|
| `corral bootstrap`, `clone`, `fetch`, `pull`, `exec` | Repositories screen, or the same commands in the Corral terminal |
| `corral init`, `setup` | Create on the forge, Conformity screen |
| `corral forge` | Home (Forge card), `corral forge login` |
| `corral doctor`, `conform` | Conformity screen |
| `corral env …` | Environment screen |
| `corral vault …` | Vault screen |
| `corral ci …` | Pipelines screen |
| `corral release …` | Versions screen |
| `corral docs …` | Documentation screen |
| GUI: Overview, Work | Home, Repositories, Changes |
| GUI: BranchMap | Branches (list, actions, graph) |
| GUI: Release | Versions |
| `corral docs create`, `fill`, `fields`, `docs edit` | Documents (templates of the pack, fields to fill) |
| GUI: Conformity, Settings, Runners | Conformity, Environment, Pipelines |
| GUI: Terminal, Commands, Scripts, History, Log | Terminal, Commands, Scripts, History |
| GUI: Guide, Docs, Assistant | Guided home, guided tour, Documentation |

## What was fixed compared with the former Corral

- **No separate install**: the former extension called a CLI installed separately; everything is now in the VSIX, without npm dependencies.
- **No more secrets on the command line**: the former CLI accepted `vault set KEY value`; the value is now always asked, hidden, and appears neither in the history nor in the logs.
- **No write without a preview**: conformity fixes show each file and wait for an agreement; nothing is committed automatically.
- **No update that merges**: `pull` is fast-forward only.
- **No process through a shell**: git is started directly, with a timeout and cancellation.
- **No more "operation already running"**: commands started twice wait for their turn or merge, instead of failing or leaving a lock.
- **No dependency on the GitHub CLI**: the fleet (cloning, creation, publishing the vault, state) goes through the API of the forge, whichever it is.
- **No vault overwritten by mistake**: atomic write and ten automatic backups.
- **No separate screens to juggle**: one window, one navigation, one repository selector, one search (Ctrl+K), a terminal built into the screens.
- **Theme respected**: the colors of VS Code (light, dark, high contrast) with the Flipova accent, instead of a separate interface.

## Not taken over yet

- On github.com, the repository screens (Source, Pull requests, Issues, Pipelines, Versions…) still use the GitHub CLI; on GitLab, Gitea, Forgejo and GitHub Enterprise, they go through the API with the token of the forge.
- The conversational assistant of the former GUI.
