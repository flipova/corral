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
| Menu of a repository | open in Source, add to the VS Code workspace, open in a new window, show the folder, enable or disable, move up, move down, remove from `repos.txt` |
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

The menu of the screen also offers **Write the public version of Corral** (see `docs/concepts.md`) and **Set up another workspace**.

## As commands

```
corral repos list
corral repos add flipova.labs [--no-clone]
corral repos off flipova.labs
corral repos up flipova.api
corral repos strays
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

## Public version of Corral

When the starter folder holds the extension (`corral/`, or `CORRAL_PUBLIC_SOURCE`), the Repositories screen shows at the top the **Public version of Corral** card: the version and the commit of the source, the public repository (`CORRAL_PUBLIC_REPO`, `corral` by default) on the forge (present, missing or private), its clone, and whether both are level. The main button does what is missing: create the public repository on the forge (after confirmation), add it to `repos.txt`, clone it, write the public version from the last commit, then keep both level; nothing is committed. As commands: `corral public state`, `corral public`.

The public repository also moves on its own: its pull requests, its hotfixes, the version its release writes. **Align both versions** compares the last commit of the source with the default branch on origin, file by file, and goes both ways:

- changed on one side only: the other side gets it, the version of `package.json` included (the highest wins);
- changed on both sides, on different lines: merged into both;
- changed on both sides, on the same lines: named, and you choose the side to keep.

What stays internal never leaves the source. With `corral.publicAlign` at `auto` (the default), this happens after each quiet fetch (`corral.fetchMinutes`) when nothing has to be decided, and the files wait in Changes. Files that have local changes, a starter folder behind its origin, or a public clone that is not on its default branch are left alone. `manual` leaves only the button.

**Without pressing anything.** At the end of each public release, the track `source` of the public pipeline (`scripts/align-source.mjs`) brings the released files and version back into the repository Corral is developed in: a commit when nothing is in conflict, a pull request otherwise. Set the variable `CORRAL_SOURCE_REPO` (owner/name) and the secret `CORRAL_SOURCE_TOKEN` (contents and pull requests: write) on the public repository; `CORRAL_SOURCE_MODE=pr` always asks for a pull request.

## Actions on several repositories

The boxes appear only after **Select** (a second click hides them and clears the selection). Two filters combine with the search: the scope (**Fleet**, **Enabled**, **Cloned**) and the state (**All**, **To clone**, **Changed**, **Behind**, **Disabled**). **Select what is shown** ticks exactly what passes these filters, for example every cloned and changed repository.

Tick repositories (a click on the line is enough): a bar offers **Enable**, **Disable**, **Clone**, **Fetch**, **Pull**, **Check** (conformity), **Add to VS Code**, **Clean up branches** (merged branches, local and on the forge; an unmerged branch stays and is reported) and **Remove from repos.txt** (one confirmation, one write of `repos.txt`). Long actions go from one repository to the next; a failure does not stop the next ones. As a command: `corral repos bulk <on|off|remove|clone|fetch|pull|check|folder|prune> <repository>…`.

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
