[![Translate](https://img.shields.io/badge/translate-this_page-555?style=flat-square&logo=googletranslate&logoColor=white)](https://translate.google.com/translate?sl=auto&u=https%3A%2F%2Fgithub.com%2Fflipova%2Fcorral%2Fblob%2Fmain%2Fdocs%2Fflotte.md)

# The fleet and repos.txt

## The format

```
# The apps
flipova.app
flipova.api

# paused
# flipova.labs
```

- One line = the name of a repository of the `CORRAL_ORG` namespace on the forge (letters, digits, `.`, `_`, `-`). Clones use https or ssh (`CORRAL_GIT_PROTOCOL`), git authenticates on its own (credential manager or ssh key).
- `# name` (no space after the name) disables the repository: it stays listed but is neither cloned nor updated. This is the convention of the CLI.
- A comment line with spaces (`# The apps`) stays a comment.
- The order of the lines is the order of the fleet.

Corral rewrites the file line by line: comments, empty lines and line endings are kept. A watcher reads `repos.txt`, `corral.env` and `corral.vault` again as soon as they change, including when they are edited by hand or by the CLI.

## The Repositories screen

| Action | Effect |
|---|---|
| **Add** | adds the name to `repos.txt` and clones it |
| **Create on the forge** | creates the repository in the organization, the group or your namespace (private by default), adds it, clones it and offers its base files |
| **From the forge** | lists the repositories of the namespace missing from `repos.txt`, added with one click |
| **Clone what is missing** | clones every active missing repository; offers to import an existing local folder |
| **Fetch / Pull everywhere** | `git fetch --prune --force` and `git pull --ff-only --force` on each clone (a tag moved on the forge replaces the local one: no `would clobber existing tag`); a quiet fetch also runs every `corral.fetchMinutes` minutes (setting of the extension, default 15, 0: never) |
| **All on main** | every enabled clone back on its default branch and forward to origin; a clone with local changes is left as it is and said (`corral main`) |
| **Branches waiting** | the branches not merged into main, per repository: local, on the forge (◦) or both, the update bots counted apart; a click opens the Branches screen |
| Menu of a repository | open in Source, add to the VS Code workspace, open in a new window, show the folder, enable or disable, move up, move down, remove from `repos.txt`, delete |
| **Workspace file** | writes `<CORRAL_ORG>.code-workspace` in the folder of the clones, with the starter folder and the active clones; then it follows on its own (see below) |

The filters (*To clone*, *Changed*, *Behind*, *Disabled*) and the search apply to the list. The **clones missing from repos.txt** (git folders of the parent folder that are not listed) are added with one click.

### Import a local folder

If `<workspace>/<repository>` already exists without Git metadata, **Import local folder** (or **Add**, **Create on the forge**, **Clone what is missing**, `corral clone <name>`) adopts it in place. Corral first checks Git access to the configured forge. If the authenticated API returns 404, it offers to create a private, empty repository; permission or network errors never trigger creation. Git still uses your credentials/SSH agent independently of the forge API token.

The staged file list is printed before confirmation; your `.gitignore` is respected and obvious secret-file names are blocked. Review the complete list and content yourself: this is not a full secret scan. A temporary clone is prepared without checkout; cancellation before approval leaves the source untouched (an already-created empty remote remains). After approval:

- For an empty remote, the first commit is published and the branch tracks origin.
- For a remote with history, Corral preserves the default branch and remote-only files, imports changes onto a new `corral/import-…` branch, and publishes it with upstream tracking. Open a pull request to merge it. Identical files attach without a new commit.
- No forced push, reset of local files, or deletion of remote files occurs. A file/directory collision or nested repository is reported for manual resolution. If a push fails, the local Git metadata and commit remain; retry **Publish Branch** in Source Control.

Existing Git repositories are not reinitialised or retargeted. The import action does not change repository visibility. New repositories are private by default; change visibility on the forge after review if desired.

Removing a repository from `repos.txt` never deletes its clone. The starter folder is never listed as a repository.

### Delete a repository

The menu of a repository, the selection bar and the menu of the screen have **Delete…**; as a command, `corral repos delete`. A repository that `repos.txt` does not list is deleted from **From the forge**, on its line. Without a name, the list gathers the repositories of `repos.txt`, the clones of the computer and those of the forge, archived ones included. Your choice: the folder of this computer, the repository on the forge, or both.

Each repository is deleted **where it lives**: the origin of its clone gives the forge and the organization; without a clone, it is the forge of `corral.env`. GitHub, GitLab, Gitea and Forgejo can be mixed in one deletion, each with its own token. **From the forge** also lists the other forges of the clones and of the work accounts. A whole address aims at one repository: `corral repos delete codeberg.org/acme/labs`. A refusal on one forge does not stop the others.

1. **What would be lost is shown**: files not committed, commits that are only here, stashes, open pull requests, repositories of the fleet that still need it.
2. **The name is typed again**: `<organization>/<repository>` for one, `delete <number>` for several.
3. **The history is archived**, then read again: branches and tags in `.corral/out/backups/repos/<repository>-<date>.bundle`. An archive that fails stops the deletion of that repository. `git clone <file> <folder>` opens it again. `--no-archive` does without.
4. The forge deletes, then the folder goes to the **trash** of the computer, and `repos.txt` follows.

| Forge | Right needed | Way back |
|---|---|---|
| GitHub | administrator, token with `delete_repo` (`gh auth refresh -s delete_repo`) or a fine-grained one with *Administration* | most repositories, 90 days, in the settings of the organization |
| GitLab | owner, token `api` | depends on the instance, a few days |
| Gitea, Forgejo | owner, token that writes the repositories | none: the archive is what is left |

A GitHub token without this right is said before anything is archived, with the token really in use and how to fix it. A window gives the command, `gh auth refresh -h github.com -s delete_repo`, and **Give the right** runs it in a terminal; the deletion then goes on.

The archive has no issues, pull requests, releases or wiki. A repository whose big files are in Git LFS is not deleted unless you add `--no-archive`. A repository another one needs in `repos.deps.txt` stays on the forge: update the map first. The starter folder is never deleted, and a renamed repository only under its present name. The values of the vault stay.

The menu of the screen also offers **Set up another workspace**.

## As commands

```
corral repos list
corral repos add flipova.labs [--no-clone]
corral repos off flipova.labs
corral repos up flipova.api
corral repos strays
corral repos delete flipova.labs [--local | --remote] # folder, forge, or both
corral repos remote [--all] # the repositories of the forge missing from repos.txt
corral repos pick         # tick the repositories of the forge to add
corral bootstrap          # clones what is missing and writes the workspace file
corral fetch [--repo …]
corral pull [--repo …]
corral main [--repo …]
corral exec -- status -sb # a git command on each clone
corral init flipova.labs [--public]
```

When the workspace is open, Corral changes its folders one by one, waiting for VS Code to finish each change: two changes at once make VS Code fail ("Unable to write into the file"). When the `.code-workspace` file cannot be read (syntax error), Corral says so with the error.

## Actions on several repositories

The boxes appear only after **Select** (a second click hides them and clears the selection). Two filters combine with the search: the scope (**Fleet**, **Enabled**, **Cloned**) and the state (**All**, **To clone**, **Changed**, **Behind**, **Disabled**). **Select what is shown** ticks exactly what passes these filters, for example every cloned and changed repository.

Tick repositories (a click on the line is enough): a bar offers **Enable**, **Disable**, **Clone**, **Fetch**, **Pull**, **Check** (conformity), **Add to VS Code**, **Overwrite…** (below), **Clean up branches** (merged branches, local and on the forge; an unmerged branch stays and is reported), **Remove from repos.txt** (one confirmation, one write of `repos.txt`) and **Delete…**. Long actions go from one repository to the next; a failure does not stop the next ones. As a command: `corral repos bulk <on|off|remove|clone|fetch|pull|check|folder|prune|overwrite> <repository>…`.

**Overwrite all…** (toolbar), **Overwrite…** (selection) or `corral repos overwrite [name]… [--with origin|local]` put one side in place of the other on every repository that differs from origin, for example after a history was rewritten:

- **the local with origin**: each local branch becomes origin's; its commits stay in `corral-backup/<branch>`, the files in progress in a stash;
- **origin with the local**: origin gets each local branch (force-with-lease: refused if someone pushed meanwhile); the replaced tip stays in `corral-backup/origin-<branch>`. Default branches are left alone unless you ask for them (`--default-branch`), and a protected branch refuses.

Corral reads everything first and says, for each repository, how many commits go away and how many of them hold a change the other side does not have (none after a rewritten history). One confirmation for all; to overwrite origin, a word is typed as well.

## The workspace file follows the fleet

Once written, `<CORRAL_ORG>.code-workspace` is kept up to date without asking anything:

- an enabled repository whose folder is there (cloned, or a plain folder), and the **assets pack found** (local or cloned, listed or not) are always in it; a disabled repository or one removed from `repos.txt` leaves it;
- when it is **open**, Corral goes through VS Code (which writes its file itself) and applies only what changed in the fleet: a folder you closed by hand is not opened again;
- when it is not open, it is merged on disk: your settings (`settings`, `extensions`, `launch`, `tasks`), the order and the names of the folders, and the folders that are not repositories of the fleet are kept; a folder added in another VS Code window is added to it;
- an unreadable file (invalid JSON) is never rewritten: Corral reports it.

## The starter in the Repositories screen

At the top of the Repositories screen, the **Starter** banner shows the git state of the starter folder (branch, changed files, commits to publish or behind) and its operations: **Fetch**, **Sync** (gets the branch from origin), **Publish** and **Changes**, which opens the Changes screen on the starter to save and commit its files. The starter is also the first entry of the repository selector ("Starter · name").

## Update bots that do not pile up

`corral deps bots` writes a `.github/dependabot.yml` that does not pile up: every week, the minor versions and patches of a folder arrive grouped in a single pull request, a major version arrives alone, 3 open pull requests at most, 3 days of waiting after a release, `build(deps)` messages. When the project reads private packages (a scope on GitHub Packages, git dependencies), the registries are declared with **Dependabot** secrets (`CORRAL_PACKAGES_TOKEN`, `ORG_READ_TOKEN`): without them, each Dependabot run fails.

**Tidy the bots** (selection of the fleet, Pull requests screen, or `corral deps tidy`) closes the pull requests replaced by a newer one for the same dependency, closes those whose CI has been failing for more than 7 days (`--days`) with a comment, and deletes bot branches without an open pull request (merged or closed). Nothing is started again and nothing is lost: the next version comes back as a new pull request, and `@dependabot reopen` reopens a closed pull request. A recent failing pull request stays open.
