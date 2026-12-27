[![Translate](https://img.shields.io/badge/translate-this_page-555?style=flat-square&logo=googletranslate&logoColor=white)](https://translate.google.com/translate?sl=auto&u=https%3A%2F%2Fgithub.com%2Fflipova%2Fcorral%2Fblob%2Fmain%2Fdocs%2Fdepot.md)

# Repository screens

These screens work on the **current repository**, chosen in the selector at the top, from the Repositories screen or with Ctrl+K. They all follow the same layout: toolbar, tabs, panels of rows, action menus (⋯).

## Changes

The current branch, its state in one sentence (up to date, local changes, commits to publish, updates available, diverged, git operation in progress), ↑ ahead and ↓ behind. **Sync** (fast-forward), **Publish**, **Pull request**, **Resolve** in case of conflict. Local changes block neither syncing, nor publishing, nor switching branches: git refuses only when it would overwrite a file, and says so.

At the top, before the list of files, the **Save and commit** box:

- the **type** (the types of `corral.work.json`: feat, fix, chore…), an optional **scope** and the message: the title of the commit follows (`feat(search): filters`). Next to the type, a sentence says when to use it: the one of `typeDescriptions` in `corral.work.json` (a text, or `{ "en": …, "fr": … }`), else the one of Corral for the common types (feat, fix, docs, refactor, test, chore, ci, perf, build, style, revert);
- **Save**: `git add` of the ticked files (or of all); they are marked "saved" and go into the next commit, nothing is committed yet;
- **Commit**: the ticked files and what is saved;
- **Commit and publish** (quick send): commit then publish the branch, at once;
- on the default branch, the **work branch to create** (proposed from the message: `feat/filters`): commits never go on main, except a hotfix;
- the type **hotfix** is for an urgent fix: **Push to main** makes one commit (`hotfix: …`) on the tip of origin and pushes it straight to the default branch, without a work branch nor a pull request. From another branch, only the picked files are carried over, and the branch is taken back afterwards.

A hotfix is confirmed first, never forced, and never takes along other local commits of the default branch. Credentials are looked for in its files before the commit. The checks of a pull request do not run. When the default branch is protected on the forge, the push passes only if the account is in the bypass list of the ruleset; otherwise the forge refuses, nothing is published and the changes come back. In `corral.policy.json` it asks for the `admin` role, and `deny: ["git push"]` forbids it. It releases as a patch version.

**Pull request** asks for the source branch and the target branch. When the published branch was deleted on the forge after a merge, Corral offers to **go back to the default branch** (fast-forward) and marks the local branch "to delete"; it is deleted when you decide.

### Forced operations

The ⋯ menu of the header of Changes (and the one of the **Starter** banner of the Repositories screen) offers, after a fetch:

| Operation | Effect | What is kept |
|---|---|---|
| **Overwrite local with origin** | the local branch becomes exactly the one of origin (`git reset --hard origin/<branch>`) | the current commit in the `corral-backup/<branch>` branch, the changes in progress (untracked files included) in a stash: `git stash pop` brings them back |
| **Overwrite origin with local** | origin receives the local branch (`git push --force-with-lease`), refused when someone pushed in the meantime; never on the default branch | the replaced tip of origin in `corral-backup/origin-<branch>` |

Before acting, Corral shows what goes away: the local commits missing from origin, or those of origin that will be replaced, and the changed files. To overwrite origin, you also have to type the name of the branch again.

## Branches

- **List**: each local branch with its tracking (published, up to date, ↑/↓, published branch deleted), its position compared with the default branch (+ahead / −behind), merged or not, its last commit. Actions: **Switch**, **Publish**, and in the menu: compare with the default branch (commits on each side, files), new branch from here, pull request, sync, rename, delete, delete on the forge.
- **New branch**: type proposed by `corral.work.json` (with its description), name, starting branch.
- **Clean up branches**: merged branches, local (including those marked after a merge on the forge) and on the forge, ticked; unmerged branches of the forge are offered without being ticked. Only the default branch stays. For several repositories: selection in Repositories, **Clean up branches**.
- An unmerged branch is deleted only after a confirmation that shows the commits that would be lost.
- Branches **only on the forge** are fetched with one click.
- **Graph**: the history of every branch (last 150 commits), in colored lanes, with branches and tags. With the **Branch operations** plugin: right click or ⋯ on a commit (switch, new branch, cherry-pick, revert, tag), click on a branch (switch, merge, rebase, publish, delete), and a branch dropped on another one merges it. Each operation is described and confirmed; a conflict stops it, nothing is forced.

Writes go through the same governance checks (`corral.policy.json`) as the rest of Corral.

## Pull requests and Issues

Lists of the forge (GitHub, GitLab, Gitea, Forgejo), opening a pull request from the current branch, creating an issue. When the forge is not connected, the screen says so and offers to sign in.

## Pipelines

- **Runs**: the last runs with their state, the log of the failing step, running a workflow.
- **Runners**: self-hosted runners, management, availability monitoring, local service.
- **Contract and pipeline**: checking `ci/ci.yml`, editing, generating the pipeline files (preview before writing). `.github/workflows/release.yml` is managed by Corral: do not edit it by hand.
- **`ci/CI.md`** is written with the pipeline: how the contracts of Corral work, then what this repository does step by step (commands, inputs, secrets and variables it reads, where each channel delivers), then the graph of its jobs. It comes from the contract itself; a `CI.md` written by hand is never replaced.
- **Installed environments** (`ci/lib/node-install`): the `node_modules` of the last pipeline are put back in seconds when nothing changed, and npm installs only the difference otherwise. On your own runners they stay on disk; on GitHub's machines they go through the cache of the repository. `[fresh install]` in the commit message installs from nothing.
- **Versions by channel** (`ci/lib/npm-update-scoped`): a tag `-alpha`, `-beta`, `-rc` or stable takes the packages published for its channel or a more stable one. `tags` aims one package elsewhere: `@org/lib=rc` always, `@org/lib:latest=latest` in stable runs only, `@org/*:alpha=beta+` for a whole scope.
- **Tools**: VS Code tasks of the folder.

### Training a model

A repository that trains models declares it once, in the first track of `ci/ci.yml` (`corral ci add model-train` proposes it):

```yaml
      train:
        use: ci/lib/model-train
        with:
          setup: bash scripts/train-setup.sh        # what the training needs
          run: my-tool make "$TRAIN_MODEL"          # trains; TRAIN_MINUTES when a time was given
          output: runs                              # what comes back
          publish: my-tool publish "$TRAIN_MODEL"   # on the runner, with HF_TOKEN; TRAIN_PUBLISH: private or public
          hf-token: ${{ secrets.HF_TOKEN }}
```

The pipeline then has a job of its own, never started by a tag nor a pull request: **Models** (the *models* plugin), or Run workflow with the name of a model. The checks run first. **Where is chosen at each start:**

| `where` | What happens | Needs |
|---|---|---|
| `runner` | trains on the runner of the pipelines, or the one of `CORRAL_TRAIN_RUNS_ON` (a machine with a graphics card) | nothing |
| `server` | the committed files go to your machine over SSH; the training goes on there even if the job ends; the next start of the same commit takes it up and brings the model back | `TRAIN_SSH_HOST`, `TRAIN_SSH_KEY`, `TRAIN_SSH_KNOWN_HOSTS` (`TRAIN_SSH_PORT`) |
| `colab` | a machine of Google Colab, with the command line of Google (`google-colab-cli`), given back at the end | `COLAB_CREDENTIALS` |
| `kaggle` | a private script on Kaggle, with its graphics card | `KAGGLE_USERNAME`, `KAGGLE_API_TOKEN` |

- *Models* connects each place in a click: the page of Google, a key made for the server and tried, the token of Kaggle. The vault keeps them, Publish sends them.
- **No secret leaves the runner.** The other machines get the committed files; the model comes back, and the runner publishes it.
- Six hours at most on the machines of GitHub. `with: { hours: 48 }` for a longer job on a runner of yours.
- `ci/lib/hf-publish` publishes any folder on Hugging Face at a release (a model, a dataset, a space), with the tag of the version.

## Versions

The current version, the number of commits since and the **advised next version** from the commits (breaking change → major, feature → minor, else patch). A click on a proposal (patch, minor, major, alpha, beta, rc, move to stable) prepares a **draft** with that tag. The changes since the last version are grouped by type; the versions of the forge (publish a draft, fetch from a tag) and the tags are next to them. **Manifests** updates the manifests (package.json…) for a version; since the pipelines write them themselves (below), it is only needed for a branch the pipeline cannot push to.

**Prepare delivery.** The Releases screen can prepare your current local changes with a single confirmed operation: create a work branch from the synchronized default branch, commit the displayed changed files, scan for potential credentials, push, open or reuse the pull request, and wait up to 90 seconds for its checks. Corral merges only the exact reviewed commit when the PR is eligible, without administrative bypass. It then verifies that the commit belongs to the default branch, deletes only the merged branch (remote and local), and fast-forwards the local default branch. The operation does not create or publish a release or tag; select the release version separately. If checks or reviews are pending, retry the same action once they pass; failures, conflicts, diverged default branches, permissions or changed heads stop preparation and preserve the work. The automatic cleanup currently supports merge commits, not squash/rebase. The same action is available as `corral release prepare --repo <name>`.

**The manifests follow each release by themselves.** The `new version` job of the generated pipeline (Run workflow, or a release from Corral) writes the version it computed into every file of the project that declares it, then commits that (`chore(release): <tag> [skip ci]`) on the branch and tags that commit, so the head of the branch and the tag say the same version. It runs `ci/lib/version-sync/version-sync.bundle`, which Corral writes beside the pipeline: a plain file, read and written in the runner, so the same whatever the forge. Inside, Corral's own version-sync for the manifests whose versions hang together (`package.json` of the root and of each workspace with the ranges between them and the npm lock, `Cargo.toml` and `Cargo.lock`, `pyproject.toml` in PEP 440 spelling, `setup.cfg`, `uv.lock`, `VERSION`), and the updaters of [release-please](https://github.com/googleapis/release-please) (Google, Apache-2.0) for the others, wherever they are in the tree: Maven `pom.xml`, .NET project files and `Directory.Build.props`, `composer.json`, `pubspec.yaml` (build number raised), Helm `Chart.yaml`, Expo `app.json`, `mix.exs`, R `DESCRIPTION`, `MODULE.bazel`, Ruby `lib/**/version.rb`, `setup.py`, `deno.json`, `jsr.json`, a browser extension `manifest.json` (stable versions only); Gradle by its `version` line. Any other file is named in `corral.release.json`: `"versionFiles": [{ "path": "docs/install.md", "type": "generic" }]` (lines marked `x-release-please-version`), or `"type": "json" | "yaml" | "toml"` with a `jsonpath`, `"xml"` with an `xpath`. Only the updaters of release-please are used, not its versioning: the version stays the one of Corral's channels and tag series. A protected branch that refuses the commit keeps it: the tag is made on the commit as before, a warning says so, and `deliver` still stamps the version into what it builds. On GitLab the same `new-version` job runs when the pipeline is started with the variable `release` (Run pipeline, or a release from Corral); the job token cannot push there, so it needs `CORRAL_PUSH_TOKEN`, a project access token with `write_repository`, as a masked CI/CD variable. The **Manifests** action of Corral proposes the same edits, from the same code, for a review before writing.

**One source of truth for the version.**

| Type of project | Source of truth |
|---|---|
| node, python, rust | the manifest (`package.json`, `pyproject.toml`, `Cargo.toml`), written by the `new version` job of the pipeline at each release; **Manifests** aligns it with the published tag by hand when needed, writing the files directly (a file changed locally, unsaved or uncommitted asks first whether to overwrite it) |
| go, docker, generic | the version tag of the repository; a `VERSION` file at the root, when there is one, follows it |
| generic without any tag | `version` of `corral.product.json`, starting version |

`corral.product.json` never copies a version that another file carries: a copy is reported (**Remove the copy**), and the documents read the version at its source. The source of truth is shown under the version, in the header of the screen.

**Series of the tags.** Corral recognizes `v1.2.0`, `1.2.0`, `api-v1.2.0`, `api/v1.2.0` and `@org/package@1.2.0` (the form of npm workspaces and changesets). The series of the repository is, in order: `tagPrefix` of `corral.release.json`, else `<name of package.json>@` when such tags exist, else the series of the most recent version tag. Older `v…` tags count in the same series (the history before a change of naming); the other series are reported separately, and the next versions are offered in the series of the repository.

**Everything is compared**, and each disagreement is stated with its solution:

| Finding | Solution offered |
|---|---|
| the forge has tags this clone does not have | **Fetch the tags** (`git fetch --tags`) |
| the last version is not in this clone | the count of commits starts from the last local version |
| the manifest is behind the last tag | **Align the manifests** |
| the manifest is ahead (version not tagged yet) | **Prepare** the draft of that version |
| the last version has no published version on the forge | **Fetch from the tag** (draft) |

### Start a version from GitHub Actions

Without going through the extension: **Actions > pipeline > Run workflow**, on the default branch.

| Field | Choices |
|---|---|
| `release` | `patch`, `minor`, `major` (version bump), `next` (the next pre-release of the same channel, or its stable version on `latest`), `checks only` (the checks only, nothing is published) |
| `channel` | `latest` (stable), `rc`, `beta`, `alpha` |
| `version` | an exact version (`1.4.0`, `2.0.0-rc.1`) instead of the computation |

The **new version** job reads the tags of the series of the repository (`tagPrefix` of `corral.release.json`, else `@org/repository@`, else the most recent series), puts the tag on the commit it ran on, then starts the pipeline again on that tag: the checks, the delivery of the environment of the channel and the GitHub release follow, exactly as for a tag created from the Versions screen. A tag that already exists is refused. A tag pushed by the token of the workflow starts no workflow by itself: the explicit new run does. When a tag protection rule forbids their creation by GitHub Actions, the job fails with the rule at fault: create the version from the Versions screen.

## Documents

See `docs/documents.md`.

## Flows

**Automation workspace.** Run checks executes only ready read steps, while Run automation also includes the confirmed delivery preparation. Manual and other write steps remain explicit gates. The progress bar and step results track completions; a failed check or cancelled action does not unlock dependent steps. Reset progress to rerun an existing flow. Add a Corral command step to use a command from the existing command catalog that supports `--repo` (for example `conform`, `docs list`, `release info`): Corral supplies the selected repository, confirms the exact command and displays the output. Read-only commands (conform, branch list, release info, docs list and docs fields) can be included in the automatic plan. Review the output and manually mark other commands complete before continuing. The execution list is the default view; switch to the graph to edit dependencies. Use the Scripts screen for fleet-wide sequences.

A canvas of steps per repository: templates (overview, local audit, delivering a feature, preparing a version), reading steps (checked automatically), action steps and manual steps. Links are drawn from the dot on the right of a step to the next one; a link is selected with a click and deleted with Delete. The background moves with the mouse, Ctrl + wheel zooms, **Fit** frames everything, **Arrange** places the steps in columns with the fewest crossings. Links leave and enter at different heights and go around the steps on their way: they do not overlap. The pipeline graph (ci-graph plugin) routes its links the same way. **Run the checks** runs the ready steps in order and stops at the first failure. **Save** keeps the flow in the state of the workspace.

## Security

Health of the repository (git diagnostics), local search for credentials in the tracked files (the values are never shown), protection of the default branch and of the release branches and tags. Plugins can add rows to the Protection card: the *forge-settings* plugin checks and applies the settings of the forge (rulesets, Dependabot, secret scanning, workflow token, merging).

## Project files

Two panels: the files of the **starter folder**, which apply to the whole fleet (`corral.policy.json`, `corral.work.json`, `corral.licenses.json`, `corral.ecosystems.json`, `corral.ai.json`, `product.organization.json`, `legal/profile.json`), and those of the **current repository** (`corral.product.json`, `corral.release.json`). For each one: state, summary, creation from a template or editing; license checker; base files of the repository and inventory.

**Every key, explained in the file.** A file created by Corral holds all its keys, with neutral values (they change nothing as long as you do not edit them), and a `"$doc"` block that explains each key; optional keys without a neutral value are described there with an example. `$doc` is read by no tool: you can delete it. The first administrator of `corral.policy.json` is the account signed in to the forge, the name of `product.organization.json` comes from `CORRAL_ORG`.

**Missing keys.** Each file shows the keys it misses; **Complete** opens a form with, for each key, a proposed value and its explanation next to it. Only missing keys are added: an existing value is never changed, and the file is written directly. In the VS Code editor, the same explanations appear on hover over the keys, with completion (JSON schemas of the extension).

## Repository tools and Integrations

- **Repository tools**: clone, find repositories, import a `repos.txt`, restore a bundle, initialize, starter files, inventory.
- **Integrations**: token and administration of the forge, teams and rules, backup of the git history, activity, audit, settings.
